import { describe, expect, it } from 'vitest';
import { ProjectDocuments, descriptorSays } from './documents';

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
