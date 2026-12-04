import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { EngineServicesClient } from './client';
import { ProjectHistory, type FlowVersion } from './history';

const fixture = (name: string) =>
  readFileSync(new URL(`./fixtures/history/${name}`, import.meta.url), 'utf8');

const SINGLE = fixture('single-file.json');
const SPLIT = {
  'revitflow_history.json': fixture('split-head.json'),
  'revitflow_history_part_1.json': fixture('split-part-1.json'),
  'revitflow_changes_a.json': fixture('split-changes-a.json'),
};

let run = 0;

/**
 * A document folder in memory: the calls FlowDoc makes, and a record of them. File ids are unique per
 * folder, so the module's kept JSON reads never cross from one test to another.
 */
function folder(files: Record<string, string>, options?: { hidden?: string[] }) {
  const prefix = `t${++run}-`;
  const stored = new Map<string, { id: string; name: string; text: string; tag: number }>();
  for (const [name, text] of Object.entries(files)) {
    stored.set(name, { id: prefix + name, name, text, tag: 1 });
  }
  const hidden = new Set(options?.hidden ?? []);
  const downloads: string[] = [];
  const updates: string[] = [];
  let listings = 0;
  const byId = (id: string) => [...stored.values()].find((f) => f.id === id)!;
  const client = {
    listFiles: async () => {
      listings++;
      const items = [...stored.values()]
        .filter((f) => !(hidden.has(f.name) && listings === 1))
        .map((f) => ({ _id: f.id, name: f.name, versionTag: `v${f.tag}` }));
      return items;
    },
    downloadFile: async (id: string) => {
      const file = byId(id);
      downloads.push(file.name);
      return new Response(file.text, { status: 200 });
    },
    nextVersionTag: async (id: string) => `v${byId(id).tag + 1}`,
    updateFile: async (id: string, input: { file: Blob }) => {
      const file = byId(id);
      updates.push(file.name);
      file.text = await input.file.text();
      file.tag++;
    },
    createFile: async (input: { file: Blob; name: string }) => {
      const file = { id: prefix + input.name, name: input.name, text: await input.file.text(), tag: 1 };
      stored.set(input.name, file);
      return { item: { _id: file.id } };
    },
  };
  const history = new ProjectHistory(client as unknown as EngineServicesClient, 'p');
  return {
    doc: history.document(`${prefix}folder`),
    downloads,
    updates,
    listings: () => listings,
    text: (name: string) => stored.get(name)!.text,
  };
}

/** A version as it reads, without what only says where it was stored. */
const essence = (v: FlowVersion) => {
  const rest = { ...v };
  delete rest.changesFile;
  return rest;
};

describe('FlowDoc.timeline', () => {
  it('reads a history in one file exactly as stored', async () => {
    const f = folder({ 'revitflow_history.json': SINGLE });
    const timeline = await f.doc.timeline();
    const stored = JSON.parse(SINGLE).commits as FlowVersion[];
    expect(timeline).toEqual(stored.map((v, i) => ({ ...v, ordinal: i })));
    expect(f.downloads).toEqual(['revitflow_history.json']);
  });

  it('puts a history in pieces back together: sealed parts first, change lists from their files', async () => {
    const whole = await folder({ 'revitflow_history.json': SINGLE }).doc.timeline();
    const f = folder(SPLIT);
    const timeline = await f.doc.timeline();
    expect(timeline.map((v) => v.guid)).toEqual(['a', 'b', 'c']);
    expect(timeline.map(essence)).toEqual(whole);
    expect(timeline[0].changesFile).toBe('revitflow_changes_a.json');
    expect([...f.downloads].sort()).toEqual([
      'revitflow_changes_a.json',
      'revitflow_history.json',
      'revitflow_history_part_1.json',
    ]);
  });

  it('leaves the long change lists unread when asked for the versions only', async () => {
    const f = folder(SPLIT);
    const timeline = await f.doc.timeline({ changes: false });
    expect(timeline.map((v) => v.guid)).toEqual(['a', 'b', 'c']);
    expect(timeline[0].changes).toEqual([]);
    expect(timeline[0].counts.added).toBe(3);
    expect(f.downloads).not.toContain('revitflow_changes_a.json');
  });

  it('downloads the sealed pieces once: they are never written again', async () => {
    const f = folder(SPLIT);
    await f.doc.timeline();
    await f.doc.timeline();
    expect(f.downloads.filter((n) => n === 'revitflow_history_part_1.json')).toHaveLength(1);
    expect(f.downloads.filter((n) => n === 'revitflow_changes_a.json')).toHaveLength(1);
  });

  it('lists the folder again when a piece is newer than the listing', async () => {
    const f = folder(SPLIT, { hidden: ['revitflow_history_part_1.json'] });
    const timeline = await f.doc.timeline();
    expect(timeline.map((v) => v.guid)).toEqual(['a', 'b', 'c']);
    expect(f.listings()).toBe(2);
  });

  it('builds the same model recipe from either format', async () => {
    const files = { 'm-1.frag': 'frag' };
    const single = await folder({ ...files, 'revitflow_history.json': SINGLE }).doc.modelParts();
    const split = await folder({ ...files, ...SPLIT }).doc.modelParts();
    const withoutFile = (p: typeof single) => ({ ...p, baseline: { ...p.baseline, fileId: '' } });
    expect(withoutFile(split)).toEqual(withoutFile(single));
    expect(split.baseline.guid).toBe('a');
    expect(split.steps.map((s) => [s.guid, s.removedUniqueIds])).toEqual([
      ['b', ['w2']],
      ['c', []],
    ]);
  });
});

describe('FlowDoc.sync', () => {
  const input = { author: 'Eva', source: 'platform', changes: [{ type: 'update', uniqueId: 'w3' }] };

  it('appends to a history in one file leaving every stored version as it was', async () => {
    const f = folder({ 'revitflow_history.json': SINGLE });
    const added = await f.doc.sync({ ...input, expectedLatestGuid: 'c' });
    const written = JSON.parse(f.text('revitflow_history.json'));
    expect(added.parents).toEqual(['c']);
    expect(JSON.stringify({ ...written, commits: written.commits.slice(0, -1) })).toBe(SINGLE.trim());
  });

  it('appends to a history in pieces keeping its parts and change files intact', async () => {
    const f = folder(SPLIT);
    const added = await f.doc.sync({ ...input, expectedLatestGuid: 'c' });
    expect(added.parents).toEqual(['c']);
    expect(f.updates).toEqual(['revitflow_history.json']);
    const head = JSON.parse(SPLIT['revitflow_history.json']);
    const written = JSON.parse(f.text('revitflow_history.json'));
    expect(written.parts).toEqual(head.parts);
    expect(written.commits.slice(0, -1)).toEqual(head.commits);
    expect(written.commits.at(-1)).not.toHaveProperty('ordinal');
    expect(f.text('revitflow_history_part_1.json')).toBe(SPLIT['revitflow_history_part_1.json']);

    const timeline = await f.doc.timeline();
    expect(timeline.map((v) => v.guid)).toEqual(['a', 'b', 'c', added.guid]);
    expect(timeline[0].changes).toHaveLength(3);
  });
});
