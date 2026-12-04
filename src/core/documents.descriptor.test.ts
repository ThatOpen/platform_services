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
