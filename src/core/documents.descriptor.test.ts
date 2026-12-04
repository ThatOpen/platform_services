import { afterAll, describe, expect, it } from 'vitest';
import { ProjectDocuments, descriptorSays, rebaseDescriptor, stampOf } from './documents';

describe('stampOf: which version a listed file is at', () => {
  const at = (n: number) => new Date(n).toISOString();
  it('is the same whether the listing brought every version or only the newest live one', () => {
    const every = { versions: [{ tag: 'v3', createdAt: at(3), archived: true }, { tag: 'v2', createdAt: at(2) }, { tag: 'v1', createdAt: at(1) }] };
    const latest = { versions: [{ tag: 'v2', createdAt: at(2) }] };
    expect(stampOf(every)).toBe('v2');
    expect(stampOf(latest)).toBe('v2');
  });
  it('falls back to the newest when every version is archived, and to versionTag without versions', () => {
    expect(stampOf({ versions: [{ tag: 'v1', createdAt: at(1), archived: true }, { tag: 'v2', createdAt: at(2), archived: true }] })).toBe('v2');
    expect(stampOf({ versionTag: 'v7' })).toBe('v7');
  });
});

/** A project with one document folder and its `document.json`, kept in memory: every version written is counted. */
function project(initial: object) {
  const versions: { tag: string; text: string; createdAt: string }[] = [
    { tag: 'v1', text: JSON.stringify(initial), createdAt: new Date(1).toISOString() },
  ];
  let downloads = 0;
  const client = {
    async listFiles() {
      return [{ _id: 'doc', name: 'document.json', folderId: 'f', versions: versions.map(({ tag, createdAt }) => ({ tag, createdAt })) }];
    },
    async downloadFile() {
      downloads++;
      const text = versions[versions.length - 1].text;
      return { ok: true, status: 200, text: async () => text };
    },
    async nextVersionTag() {
      return `v${versions.length + 1}`;
    },
    async updateFile(_id: string, { file, versionTag }: { file: Blob; versionTag: string }) {
      versions.push({ tag: versionTag, text: await file.text(), createdAt: new Date(versions.length + 1).toISOString() });
    },
  };
  const documents = new ProjectDocuments(client as never, `p${Math.random()}`);
  return { documents, versions, downloads: () => downloads };
}

const base = {
  schema: 'thatopen/document@1',
  name: 'House',
  native: { fileId: 'ifc', format: 'ifc' },
  views: [
    { fileId: 'ifc', format: 'tostrm', hiddenId: 'h1', versionTag: 'v3' },
    { fileId: 'ifc', format: 'record', hiddenId: 'r1', versionTag: 'v3' },
  ],
};

describe('document.json is written only when what it says changes', () => {
  it('says the same whatever the order of keys and views', () => {
    const shuffled = {
      views: [
        { versionTag: 'v3', hiddenId: 'r1', format: 'record', fileId: 'ifc' },
        { format: 'tostrm', fileId: 'ifc', versionTag: 'v3', hiddenId: 'h1' },
      ],
      native: { format: 'ifc', fileId: 'ifc' },
      name: 'House',
      schema: 'thatopen/document@1',
    };
    expect(descriptorSays(shuffled)).toBe(descriptorSays(base));
    expect(descriptorSays({ ...base, name: 'Other' })).not.toBe(descriptorSays(base));
  });

  it('adds no version for the same view added again, nor for the same descriptor set again', async () => {
    const { documents, versions } = project(base);
    for (let i = 0; i < 5; i++) {
      await documents.addView('f', { fileId: 'ifc', format: 'tostrm', hiddenId: 'h1', versionTag: 'v3' } as never);
      await documents.setDescriptor('f', JSON.parse(JSON.stringify(base)));
    }
    expect(versions.length).toBe(1);
  });

  it('adds exactly one version for a view that changes, and none when it is added again', async () => {
    const { documents, versions } = project(base);
    await documents.addView('f', { fileId: 'ifc', format: 'record', hiddenId: 'r2', versionTag: 'v3' } as never);
    expect(versions.length).toBe(2);
    await documents.addView('f', { fileId: 'ifc', format: 'record', hiddenId: 'r2', versionTag: 'v3' } as never);
    expect(versions.length).toBe(2);
    const written = JSON.parse(versions[1].text);
    expect(written.views.map((v: { format: string }) => v.format)).toEqual(['tostrm', 'record']);
    expect(written.views[1].hiddenId).toBe('r2');
  });

  it('a descriptor a caller changed after reading it is still written', async () => {
    const { documents, versions } = project(base);
    const read = await documents.descriptor('f');
    read!.name = 'Renamed';
    await documents.setDescriptor('f', read!);
    expect(versions.length).toBe(2);
    expect(JSON.parse(versions[1].text).name).toBe('Renamed');
  });
});

/** A storage in memory for several `document.json` in one folder: files by id (ids grow), versions, archived. */
function storage() {
  let next = 0x100;
  const files = new Map<string, { name: string; folderId: string; archived: boolean; texts: string[] }>();
  let gate: Promise<void> = Promise.resolve();
  const client = {
    hold(until: Promise<void>) {
      gate = until;
    },
    async listFiles({ folderId }: { folderId?: string } = {}) {
      return [...files.entries()]
        .filter(([, f]) => !folderId || f.folderId === folderId)
        .map(([_id, f]) => ({ _id, name: f.name, folderId: f.folderId, archived: f.archived, versions: f.texts.map((_, i) => ({ tag: `v${i + 1}`, createdAt: new Date(i).toISOString() })) }));
    },
    async listDocumentDescriptors() {
      throw Object.assign(new Error('no route'), { status: 404 });
    },
    async downloadFile(id: string) {
      const f = files.get(id)!;
      const text = f.texts[f.texts.length - 1];
      return { ok: true, status: 200, text: async () => text };
    },
    async createFile({ file, name, parentFolderId }: { file: Blob; name: string; parentFolderId: string }) {
      // Both writers create before either lists again: the race of two first writes.
      const id = `id${(next++).toString(16)}`;
      files.set(id, { name, folderId: parentFolderId, archived: false, texts: [await file.text()] });
      await gate;
      return { item: { _id: id } };
    },
    async nextVersionTag(id: string) {
      return `v${files.get(id)!.texts.length + 1}`;
    },
    async updateFile(id: string, { file }: { file: Blob }) {
      files.get(id)!.texts.push(await file.text());
    },
    async archiveFile(id: string) {
      files.get(id)!.archived = true;
    },
  };
  return { client, files, live: () => [...files.values()].filter((f) => f.name === 'document.json' && !f.archived) };
}

describe('a folder has one document.json, and readers agree when it has two', () => {
  const ifc = { fileId: 'ifc', format: 'ifc' };
  const stream = { fileId: 'ifc', format: 'tostrm', hiddenId: 'h1', versionTag: 'v1' };

  it('two first writes at once leave one, saying what both said', async () => {
    const { client, live } = storage();
    let open!: () => void;
    client.hold(new Promise<void>((resolve) => (open = resolve)));
    const a = new ProjectDocuments(client as never, `p${Math.random()}`);
    const b = new ProjectDocuments(client as never, `p${Math.random()}`);
    const writing = Promise.all([
      a.setDescriptor('f', { name: 'House', native: ifc, views: [] }),
      b.setDescriptor('f', { name: 'House', native: ifc, views: [stream] }),
    ]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    open();
    await writing;
    expect(live().length).toBe(1);
    const said = JSON.parse(live()[0].texts.at(-1)!);
    expect(said.views.map((v: { format: string }) => v.format)).toEqual(['tostrm']);
  });

  it('every reader takes the same one, the first one, with what only the other says', async () => {
    const { client, files } = storage();
    // As on DEV: the first one with every later write, the other with what the second first write said.
    files.set('id100', { name: 'document.json', folderId: 'f', archived: false, texts: [JSON.stringify({ ...base, views: [base.views[0]] })] });
    files.set('id101', { name: 'document.json', folderId: 'f', archived: false, texts: [JSON.stringify({ ...base, name: 'Other', views: [{ fileId: 'pdf', format: 'pdf' }, { fileId: 'x', format: 'tostrm', hiddenId: 'old' }] })] });
    const documents = new ProjectDocuments(client as never, `p${Math.random()}`);
    const one = await documents.descriptor('f');
    const listed = await documents.list();
    expect(listed.length).toBe(1);
    expect(listed[0].descriptor).toEqual(one);
    expect(one!.name).toBe('House');
    expect(one!.views.map((v) => `${v.format}:${v.hiddenId ?? v.fileId}`)).toEqual(['tostrm:h1', 'pdf:pdf']);
    // Written to the first one only.
    await documents.addView('f', { fileId: 'ifc', format: 'record', hiddenId: 'r9' } as never);
    expect(files.get('id100')!.texts.length).toBe(2);
    expect(files.get('id101')!.texts.length).toBe(1);
  });
});

/**
 * One `document.json` kept as the platform keeps it, for writers at once: every call takes a turn (so writers
 * interleave), versions are listed with the folder and apart, and a version tag it already has answers 409 (`racy`:
 * only when it had it before the write arrived, as DEV, which keeps two arriving together under the same tag).
 */
function sharedDocument(initial: object, racy = false) {
  const versions: { tag: string; text: string; createdAt: string }[] = [
    { tag: 'v1', text: JSON.stringify(initial), createdAt: new Date(1).toISOString() },
  ];
  let conflicts = 0;
  const turn = () => new Promise((done) => setTimeout(done, Math.random() * 3));
  const listed = () => versions.map(({ tag, createdAt }) => ({ tag, createdAt }));
  const client = {
    // (Not a turn: every writer's first listing is before any write, as writers that read the same version.)
    async listFiles() {
      return [{ _id: 'doc', name: 'document.json', folderId: 'f', versions: listed() }];
    },
    async listDocumentDescriptors() {
      throw Object.assign(new Error('no route'), { status: 404 });
    },
    async downloadFile() {
      await turn();
      const text = versions[versions.length - 1].text;
      return { ok: true, status: 200, text: async () => text };
    },
    async listVersions() {
      await turn();
      return listed();
    },
    async nextVersionTag() {
      return `v${versions.length + 1}`;
    },
    async updateFile(_id: string, { file, versionTag }: { file: Blob; versionTag: string }) {
      await turn();
      const text = await file.text();
      if (versions.some((v) => v.tag === versionTag)) {
        conflicts++;
        throw Object.assign(new Error('Duplicated entry'), { status: 409 });
      }
      // (As DEV: the tag checked, then the version kept a moment later; two arriving together are both kept, same tag.)
      if (racy) await turn();
      versions.push({ tag: versionTag, text, createdAt: new Date(versions.length + 1).toISOString() });
    },
  };
  // (Each writer its own page: its own client, a project id of its own so no read is shared through the kept reads.)
  const writer = () => new ProjectDocuments(client as never, `p${Math.random()}`);
  const said = () => JSON.parse(versions[versions.length - 1].text) as { name: string; type?: string; views: { format: string; hiddenId?: string }[] };
  return { writer, versions, said, conflicts: () => conflicts };
}

describe('writers updating the same document.json at once', () => {
  const start = { schema: 'thatopen/document@1', name: 'House', native: { fileId: 'ifc', format: 'ifc' }, views: [{ fileId: 'ifc', format: 'base' }] };
  const formats = (views: { format: string }[]) => views.map((v) => v.format).sort();
  const was = { ...ProjectDocuments.writeRetry };
  Object.assign(ProjectDocuments.writeRetry, { waitMs: 1, settleMs: 5 });
  afterAll(() => {
    Object.assign(ProjectDocuments.writeRetry, was);
  });

  it('every addView lands, none fails, one version each', async () => {
    const doc = sharedDocument(start);
    const writers = Array.from({ length: 5 }, () => doc.writer());
    const results = await Promise.allSettled(writers.map((w, i) => w.addView('f', { fileId: `f${i}`, format: `w${i}` })));
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect(formats(doc.said().views)).toEqual(['base', 'w0', 'w1', 'w2', 'w3', 'w4']);
    expect(doc.versions.length).toBe(6);
  });

  it('read → change → setDescriptor by several at once keeps every change', async () => {
    const doc = sharedDocument(start);
    const writers = await Promise.all(
      Array.from({ length: 4 }, async (_, i) => {
        const w = doc.writer();
        return { w, read: (await w.descriptor('f'))!, i };
      }),
    );
    const results = await Promise.allSettled(
      writers.map(({ w, read, i }) => w.setDescriptor('f', { ...read, views: [...read.views, { fileId: `f${i}`, format: `w${i}` }] })),
    );
    expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
    expect(formats(doc.said().views)).toEqual(['base', 'w0', 'w1', 'w2', 'w3']);
    expect(doc.versions.length).toBe(5);
  });

  it('every addView lands even when the platform keeps two writes under the same tag', async () => {
    for (let round = 0; round < 5; round++) {
      const doc = sharedDocument(start, true);
      const writers = Array.from({ length: 5 }, () => doc.writer());
      const results = await Promise.allSettled(writers.map((w, i) => w.addView('f', { fileId: `f${i}`, format: `w${i}` })));
      expect(results.filter((r) => r.status === 'rejected')).toEqual([]);
      expect(formats(doc.said().views)).toEqual(['base', 'w0', 'w1', 'w2', 'w3', 'w4']);
    }
  });

  it('the same view added by several at once is one version, and again none', async () => {
    const doc = sharedDocument(start);
    const view = { fileId: 'ifc', format: 'tostrm', hiddenId: 'h1' };
    await Promise.all(Array.from({ length: 4 }, () => doc.writer().addView('f', view)));
    expect(doc.versions.length).toBe(2);
    await doc.writer().addView('f', view);
    expect(doc.versions.length).toBe(2);
  });

  it('a name, a type and a view changed at once by three writers all stay', async () => {
    const doc = sharedDocument(start);
    const [a, b, c] = [doc.writer(), doc.writer(), doc.writer()];
    const read = (await a.descriptor('f'))!;
    await Promise.all([
      a.setDescriptor('f', { ...read, name: 'Renamed' }),
      b.setType('f', 'bim'),
      c.updateDescriptor('f', (now) => ({ ...now, views: [...now.views, { fileId: 'pdf', format: 'pdf' }] })),
    ]);
    const said = doc.said();
    expect(said.name).toBe('Renamed');
    expect(said.type).toBe('bim');
    expect(formats(said.views)).toEqual(['base', 'pdf']);
  });

  it('gives up after its tries when every write meets another, with the 409', async () => {
    const doc = sharedDocument(start);
    const w = doc.writer();
    const client = (w as unknown as { client: { updateFile: unknown } }).client;
    client.updateFile = async () => {
      throw Object.assign(new Error('Duplicated entry'), { status: 409 });
    };
    await expect(w.addView('f', { fileId: 'x', format: 'x' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('rebaseDescriptor: what a writer changed, over what is there now', () => {
  const v = (format: string, hiddenId = 'a') => ({ fileId: 'ifc', format, hiddenId });
  const d = (views: ReturnType<typeof v>[], extra: object = {}) => ({ schema: 'thatopen/document@1' as const, name: 'House', views, ...extra });

  it('keeps another writer view and applies its own', () => {
    const out = rebaseDescriptor(d([v('base'), v('mine')]), d([v('base')]), d([v('base'), v('theirs')]));
    expect(out.views.map((x) => x.format).sort()).toEqual(['base', 'mine', 'theirs']);
  });

  it('its change of a view wins; a view it removed goes, unless another changed it meanwhile', () => {
    const base = d([v('a'), v('b'), v('c')]);
    const mine = d([v('a', 'new'), v('c')]); // changed a, removed b
    expect(rebaseDescriptor(mine, base, d([v('a'), v('b'), v('c')])).views.map((x) => x.format)).toEqual(['a', 'c']);
    const theirs = rebaseDescriptor(mine, base, d([v('a'), v('b', 'theirs'), v('c', 'theirs')]));
    expect(theirs.views).toEqual([v('a', 'new'), v('b', 'theirs'), v('c', 'theirs')]);
  });

  it('fields: its own change, the others as they are now', () => {
    const out = rebaseDescriptor(d([], { name: 'Mine' }), d([]), d([], { name: 'House', type: 'bim' }));
    expect(out).toMatchObject({ name: 'Mine', type: 'bim' });
  });

  it('without a base, lays its views over what is there, removing nothing', () => {
    const out = rebaseDescriptor(d([v('a', 'mine')]), null, d([v('a'), v('b')]));
    expect(out.views).toEqual([v('a', 'mine'), v('b')]);
  });
});
