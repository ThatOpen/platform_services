import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  vi,
  type Mock,
} from 'vitest';
import { EngineServicesClient } from './client';

const API = 'https://api.example.com';
// A new one for each test: clients of the same token share what was just read.
let TOKEN = '';
let tests = 0;
beforeEach(() => {
  tests += 1;
  TOKEN = `test-token-${tests}`;
});

function okResponse(data: unknown): Response {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    text: async () => JSON.stringify(data),
    json: async () => data,
  } as unknown as Response;
}

function errorResponse(status: number, message = 'Bad Request'): Response {
  return {
    ok: false,
    status,
    statusText: message,
    text: async () => message,
    json: async () => ({ message }),
  } as unknown as Response;
}

function throttledResponse(retryAfter?: string): Response {
  const body = JSON.stringify({
    message: 'Rate limit exceeded: max 30 requests per 60s for this endpoint.',
    code: 'RATE_LIMITED',
    details: { limit: 30, windowSeconds: 60, retryAfter: 12, scope: 'user' },
  });
  return {
    ok: false,
    status: 429,
    statusText: 'Too Many Requests',
    headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter ?? null : null) },
    text: async () => body,
    json: async () => JSON.parse(body),
  } as unknown as Response;
}

function getCall(
  fetchMock: Mock,
  index = 0,
): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls[index];
  return { url: call[0] as string, init: call[1] as RequestInit };
}

function parseUrl(url: string): { pathname: string; params: URLSearchParams } {
  const u = new URL(url);
  return { pathname: u.pathname, params: u.searchParams };
}

describe('EngineServicesClient — HTTP contract', () => {
  let fetchMock: Mock;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('answers shared between clients', () => {
    const answerWithTheToken = () =>
      fetchMock.mockImplementation(async (url: string, init: RequestInit) => {
        const bearer = (init.headers as Record<string, string>).Authorization;
        const token = bearer ?? new URL(url).searchParams.get('accessToken');
        return okResponse([{ _id: `of ${token}` }]);
      });

    it.each([false, true])('never gives one person what another was answered (bearer: %s)', async (useBearer) => {
      answerWithTheToken();
      const of = async (token: string) =>
        (await new EngineServicesClient(token, API, { useBearer }).listFiles())[0]._id;
      const [ana, ben] = await Promise.all([of('ana'), of('ben')]);
      expect(ana).toContain('ana');
      expect(ben).toContain('ben');
      expect(await of('eve')).toContain('eve');
    });

    it('still asks once for the clients of the same token', async () => {
      answerWithTheToken();
      const token = 'the same person';
      await Promise.all([
        new EngineServicesClient(token, API).listFiles(),
        new EngineServicesClient(token, API).listFiles(),
      ]);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe('auth mode', () => {
    it('access-token mode puts token in query string', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listFiles();
      const { url, init } = getCall(fetchMock);
      const { params } = parseUrl(url);
      expect(params.get('accessToken')).toBe(TOKEN);
      expect(
        (init.headers as Record<string, string>).Authorization,
      ).toBeUndefined();
    });

    it('bearer mode sets Authorization header and omits accessToken query param', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API, { useBearer: true });
      await client.listFiles();
      const { url, init } = getCall(fetchMock);
      const { params } = parseUrl(url);
      expect(params.get('accessToken')).toBeNull();
      expect((init.headers as Record<string, string>).Authorization).toBe(
        `Bearer ${TOKEN}`,
      );
    });
  });

  describe('executeComponent', () => {
    it('POSTs to /processor/:id/execute with JSON body including projectId when supplied', async () => {
      fetchMock.mockResolvedValue(okResponse({ executionId: 'exec-1' }));
      const client = new EngineServicesClient(TOKEN, API);
      const result = await client.executeComponent(
        'comp-42',
        { projectId: 'proj-99', foo: 'bar' },
        'v1',
      );
      expect(result).toEqual({ executionId: 'exec-1' });
      const { url, init } = getCall(fetchMock);
      const { pathname, params } = parseUrl(url);
      expect(pathname).toBe('/api/processor/comp-42/execute');
      expect(init.method).toBe('POST');
      expect(params.get('versionTag')).toBe('v1');
      expect(init.body).toBe(
        JSON.stringify({ projectId: 'proj-99', foo: 'bar' }),
      );
    });

    it('omits versionTag from query when not supplied', async () => {
      fetchMock.mockResolvedValue(okResponse({ executionId: 'exec-2' }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.executeComponent('comp-42', {});
      const { url } = getCall(fetchMock);
      const { params } = parseUrl(url);
      expect(params.get('versionTag')).toBeNull();
    });
  });

  describe('listExecutions', () => {
    it('passes projectId as a query parameter when provided', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listExecutions('comp-1', 'proj-1');
      const { url } = getCall(fetchMock);
      const { pathname, params } = parseUrl(url);
      expect(pathname).toBe('/api/processor/comp-1/progress');
      expect(params.get('projectId')).toBe('proj-1');
    });

    it('omits projectId when not supplied', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listExecutions('comp-1');
      const { url } = getCall(fetchMock);
      const { params } = parseUrl(url);
      expect(params.get('projectId')).toBeNull();
    });
  });

  // `checkPermission` and `checkPermissionBatch` live on `PlatformClient`
  // (JWT-only routes) — their contract tests are in `platform-client.test.ts`.

  describe('project-scoped list methods — via projectId query on /item and /item/folder', () => {
    it('listFiles({ projectId }) forwards projectId on /item', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listFiles({ projectId: 'proj-1', archived: true });
      const { url, init } = getCall(fetchMock);
      const { pathname, params } = parseUrl(url);
      expect(pathname).toBe('/api/item');
      expect(init.method).toBe('GET');
      expect(params.get('itemType')).toBe('FILE');
      expect(params.get('projectId')).toBe('proj-1');
      expect(params.get('archived')).toBe('true');
    });

    it('listFolders({ projectId }) forwards projectId on /item/folder', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listFolders({ projectId: 'proj-1' });
      const { url, init } = getCall(fetchMock);
      const { pathname, params } = parseUrl(url);
      expect(pathname).toBe('/api/item/folder');
      expect(init.method).toBe('GET');
      expect(params.get('projectId')).toBe('proj-1');
    });

    it('listApps({ projectId }) forwards projectId on /item', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listApps({ projectId: 'proj-1' });
      const { url, params } = {
        ...getCall(fetchMock),
        ...parseUrl(getCall(fetchMock).url),
      };
      expect(url).toMatch(/\/api\/item\b/);
      expect(params.get('itemType')).toBe('APP');
      expect(params.get('projectId')).toBe('proj-1');
    });

    it('listComponents({ projectId }) forwards projectId on /item', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listComponents({ projectId: 'proj-1' });
      const { params } = parseUrl(getCall(fetchMock).url);
      expect(params.get('itemType')).toBe('TOOL');
      expect(params.get('projectId')).toBe('proj-1');
    });
  });

  describe('createFile / createFolder / createComponent / createApp pass projectId', () => {
    it('createFolder POSTs projectId in JSON body', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createFolder('My folder', undefined, 'proj-1');
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(pathname).toBe('/api/item/folder');
      expect(init.method).toBe('POST');
      const body = JSON.parse(init.body as string);
      expect(body).toMatchObject({ name: 'My folder', projectId: 'proj-1' });
    });

    it('createFile attaches projectId to the FormData body', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      const file = new Blob(['dummy']) as Blob;
      await client.createFile({
        file,
        name: 'doc.ifc',
        versionTag: 'v1',
        projectId: 'proj-1',
      });
      const { init } = getCall(fetchMock);
      const formData = init.body as FormData;
      expect(formData).toBeInstanceOf(FormData);
      expect(formData.get('projectId')).toBe('proj-1');
      expect(formData.get('itemType')).toBe('FILE');
    });
  });

  describe('upload filename', () => {
    // The platform takes fileExtension from the multipart filename; a bare
    // Blob would be sent as "blob" and stored with fileExtension "".
    it('createFile sends a bare Blob under the item name', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createFile({ file: new Blob(['{}']), name: 'result.json', versionTag: 'v1' });
      const file = (getCall(fetchMock).init.body as FormData).get('file') as File;
      expect(file.name).toBe('result.json');
      expect(await file.text()).toBe('{}');
    });

    it('createFile keeps a File\'s own name', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createFile({ file: new File(['x'], 'model.ifc'), name: 'Model', versionTag: 'v1' });
      const file = (getCall(fetchMock).init.body as FormData).get('file') as File;
      expect(file.name).toBe('model.ifc');
    });

    it('updateFile names a bare Blob when a name is given', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      await client.updateFile('item-1', { file: new Blob(['{}']), name: 'result.json', versionTag: 'v2' });
      const file = (getCall(fetchMock).init.body as FormData).get('file') as File;
      expect(file.name).toBe('result.json');
    });
  });

  describe('error handling', () => {
    it('throws when the server responds with a non-2xx status', async () => {
      fetchMock.mockResolvedValue(errorResponse(403, 'Forbidden'));
      const client = new EngineServicesClient(TOKEN, API);
      await expect(
        client.executeComponent('comp-1', { projectId: 'foreign' }),
      ).rejects.toThrow(/403/);
    });

    it('throws a RequestError exposing status, code and details from the body', async () => {
      const body = JSON.stringify({
        message: 'Components limit reached (10/10).',
        code: 'LIMIT_EXCEEDED',
        details: { limitType: 'componentsPerAccount', current: 10, max: 10 },
      });
      fetchMock.mockResolvedValue({
        ok: false,
        status: 403,
        statusText: 'Forbidden',
        text: async () => body,
        json: async () => JSON.parse(body),
      } as unknown as Response);
      const client = new EngineServicesClient(TOKEN, API);
      await expect(client.executeComponent('comp-1', {})).rejects.toMatchObject(
        {
          name: 'RequestError',
          status: 403,
          code: 'LIMIT_EXCEEDED',
          message: 'Components limit reached (10/10).',
        },
      );
    });
  });

  describe('file version metadata', () => {
    it('GET hits /item/:id/version/:tag/metadata', async () => {
      fetchMock.mockResolvedValue(okResponse({ k: 'v' }));
      const client = new EngineServicesClient(TOKEN, API);
      const result = await client.getFileVersionMetadata('file-1', 'v1');
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(pathname).toBe('/api/item/file-1/version/v1/metadata');
      expect(init.method).toBe('GET');
      expect(result).toEqual({ k: 'v' });
    });

    it('GET forwards withDraft when provided', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      await client.getFileVersionMetadata('file-1', 'draft', {
        withDraft: true,
      });
      const { url } = getCall(fetchMock);
      const { params } = parseUrl(url);
      expect(params.get('withDraft')).toBe('true');
    });

    it('PUT sends the metadata in a JSON body', async () => {
      fetchMock.mockResolvedValue(okResponse({ a: 'b' }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.updateFileVersionMetadata('file-1', 'v1', { a: 'b', n: 1 });
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(pathname).toBe('/api/item/file-1/version/v1/metadata');
      expect(init.method).toBe('PUT');
      expect(JSON.parse(init.body as string)).toEqual({
        metadata: { a: 'b', n: 1 },
      });
      expect((init.headers as Record<string, string>)['Content-Type']).toBe(
        'application/json',
      );
    });

    it('DELETE hits /item/:id/version/:tag/metadata with DELETE method', async () => {
      fetchMock.mockResolvedValue(okResponse({ success: true }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.deleteFileVersionMetadata('file-1', 'v1');
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(pathname).toBe('/api/item/file-1/version/v1/metadata');
      expect(init.method).toBe('DELETE');
    });

    it('createFile attaches metadata to the FormData body when provided', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      const file = new Blob(['x']) as Blob;
      await client.createFile({
        file,
        name: 'doc.ifc',
        versionTag: 'v1',
        metadata: { discipline: 'structural' },
      });
      const { init } = getCall(fetchMock);
      const formData = init.body as FormData;
      expect(JSON.parse(formData.get('metadata') as string)).toEqual({
        discipline: 'structural',
      });
    });

    it('encodes URL-unsafe characters in fileId and versionTag', async () => {
      fetchMock.mockResolvedValue(okResponse({}));
      const client = new EngineServicesClient(TOKEN, API);
      await client.getFileVersionMetadata('file/with slash', 'v1?bug');
      const { url } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(pathname).toBe(
        '/api/item/file%2Fwith%20slash/version/v1%3Fbug/metadata',
      );
    });
  });

  describe('version archive / recover / delete', () => {
    it('listVersions GETs /item/:id/versions and forwards archived filter', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listVersions('item-1', { archived: true });
      const { url, init } = getCall(fetchMock);
      const { pathname, params } = parseUrl(url);
      expect(init.method).toBe('GET');
      expect(pathname).toBe('/api/item/item-1/versions');
      expect(params.get('archived')).toBe('true');
    });

    it('listVersions omits archived param when not provided', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listVersions('item-1');
      const { params } = parseUrl(getCall(fetchMock).url);
      expect(params.get('archived')).toBeNull();
    });

    it('archiveVersion PUTs /item/:id/version/:tag/archive', async () => {
      fetchMock.mockResolvedValue(okResponse({ tag: 'v2', archived: true }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.archiveVersion('item-1', 'v2');
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(init.method).toBe('PUT');
      expect(pathname).toBe('/api/item/item-1/version/v2/archive');
    });

    it('recoverVersion PUTs /item/:id/version/:tag/recover', async () => {
      fetchMock.mockResolvedValue(okResponse({ tag: 'v2', archived: false }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.recoverVersion('item-1', 'v2');
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(init.method).toBe('PUT');
      expect(pathname).toBe('/api/item/item-1/version/v2/recover');
    });

    it('deleteVersion DELETEs /item/:id/version/:tag', async () => {
      fetchMock.mockResolvedValue(okResponse({ success: true }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.deleteVersion('item-1', 'v2');
      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(init.method).toBe('DELETE');
      expect(pathname).toBe('/api/item/item-1/version/v2');
    });

    it('archiveVersion in bearer mode uses Authorization header', async () => {
      fetchMock.mockResolvedValue(okResponse({ tag: 'v2', archived: true }));
      const client = new EngineServicesClient(TOKEN, API, { useBearer: true });
      await client.archiveVersion('item-1', 'v2');
      const { url, init } = getCall(fetchMock);
      const { params } = parseUrl(url);
      expect(params.get('accessToken')).toBeNull();
      expect((init.headers as Record<string, string>).Authorization).toBe(
        `Bearer ${TOKEN}`,
      );
    });

    it('deleteVersion throws when the server responds with a non-2xx', async () => {
      fetchMock.mockResolvedValue(errorResponse(404, 'Not Found'));
      const client = new EngineServicesClient(TOKEN, API);
      await expect(client.deleteVersion('item-1', 'v2')).rejects.toThrow(/404/);
    });

    it('encodes URL-unsafe characters in itemId and versionTag', async () => {
      fetchMock.mockResolvedValue(
        okResponse({ tag: 'v1?bug', archived: true }),
      );
      const client = new EngineServicesClient(TOKEN, API);
      await client.archiveVersion('item/with slash', 'v1?bug');
      const { url } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(pathname).toBe(
        '/api/item/item%2Fwith%20slash/version/v1%3Fbug/archive',
      );
    });
  });

  describe('getNpmCredentials', () => {
    it('GETs /api/npm-registry/credentials with the access token', async () => {
      fetchMock.mockResolvedValue(
        okResponse({
          registry: 'https://registry.npmjs.org/',
          scope: '@thatopen-platform',
          token: 'npm_ro',
          npmrc: '@thatopen-platform:registry=https://registry.npmjs.org/\n',
        }),
      );
      const client = new EngineServicesClient(TOKEN, API);
      const creds = await client.getNpmCredentials();
      const { url } = getCall(fetchMock);
      const { pathname, params } = parseUrl(url);
      expect(pathname).toBe('/api/npm-registry/credentials');
      expect(params.get('accessToken')).toBe(TOKEN);
      expect(creds.scope).toBe('@thatopen-platform');
    });

    it('throws a RequestError with status 403 for non-Founding accounts', async () => {
      fetchMock.mockResolvedValue(
        errorResponse(403, 'Community membership required'),
      );
      const client = new EngineServicesClient(TOKEN, API);
      await expect(client.getNpmCredentials()).rejects.toMatchObject({
        status: 403,
      });
    });
  });

  describe('hidden file tags', () => {
    it('createHiddenFile sends the tag form field when given', async () => {
      fetchMock.mockResolvedValue(okResponse({ hiddenFileId: 'h1' }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createHiddenFile(new Blob(['x']), 'p1', 'queue');
      const body = getCall(fetchMock).init.body as FormData;
      expect(body.get('tag')).toBe('queue');
      expect(body.get('parentItemId')).toBe('p1');
    });

    it('createHiddenFile omits the tag field when not given', async () => {
      fetchMock.mockResolvedValue(okResponse({ hiddenFileId: 'h1' }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createHiddenFile(new Blob(['x']), 'p1');
      const body = getCall(fetchMock).init.body as FormData;
      expect(body.has('tag')).toBe(false);
    });

    it('createHiddenFilesBatch sends one tag for the whole batch', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createHiddenFilesBatch(
        [new Blob(['a']), new Blob(['b'])],
        'p1',
        'bpack:3',
      );
      const body = getCall(fetchMock).init.body as FormData;
      expect(body.getAll('tag')).toEqual(['bpack:3']);
      expect(body.getAll('files')).toHaveLength(2);
    });

    it('createHiddenFilesBatch omits the tag field when not given', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.createHiddenFilesBatch([new Blob(['a'])], 'p1');
      const body = getCall(fetchMock).init.body as FormData;
      expect(body.has('tag')).toBe(false);
    });

    it('getHiddenFilesByParent sends the tag query param when given', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.getHiddenFilesByParent('p1', 'queue');
      const { pathname, params } = parseUrl(getCall(fetchMock).url);
      expect(pathname).toBe('/api/item/p1/hidden');
      expect(params.get('tag')).toBe('queue');
    });

    it('getHiddenFilesByParent omits the tag query param when not given', async () => {
      fetchMock.mockResolvedValue(okResponse([]));
      const client = new EngineServicesClient(TOKEN, API);
      await client.getHiddenFilesByParent('p1');
      const { params } = parseUrl(getCall(fetchMock).url);
      expect(params.has('tag')).toBe(false);
    });
  });

  describe('batch reads', () => {
    it('getHiddenFileSignedUrlsBatch POSTs the ids and unwraps results', async () => {
      const results = [
        { hiddenFileId: 'h1', url: 'https://s3/h1', expiresAt: 'later' },
        { hiddenFileId: 'h2', error: { status: 404, message: 'gone' } },
      ];
      fetchMock.mockResolvedValue(okResponse({ results }));
      const client = new EngineServicesClient(TOKEN, API);

      const entries = await client.getHiddenFileSignedUrlsBatch(
        ['h1', 'h2'],
        1200,
      );

      const { url, init } = getCall(fetchMock);
      const { pathname } = parseUrl(url);
      expect(init.method).toBe('POST');
      expect(pathname).toBe('/api/item/hidden/signed-url/batch');
      expect(JSON.parse(init.body as string)).toEqual({
        hiddenFileIds: ['h1', 'h2'],
        expiresIn: 1200,
      });
      expect(entries).toEqual(results);
    });

    it('getHiddenFileSignedUrlsBatch omits expiresIn when not given', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.getHiddenFileSignedUrlsBatch(['h1']);
      const { init } = getCall(fetchMock);
      expect(JSON.parse(init.body as string)).toEqual({
        hiddenFileIds: ['h1'],
      });
    });

    it('splits inputs above the batch ceiling into several requests', async () => {
      const ids = Array.from({ length: 250 }, (_, index) => `h${index}`);
      fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
        const { hiddenFileIds } = JSON.parse(init.body as string);
        return okResponse({
          results: hiddenFileIds.map((hiddenFileId: string) => ({
            hiddenFileId,
            url: `https://s3/${hiddenFileId}`,
          })),
        });
      });
      const client = new EngineServicesClient(TOKEN, API);

      const entries = await client.getHiddenFileSignedUrlsBatch(ids);

      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(entries).toHaveLength(250);
      expect(entries.map((entry) => entry.hiddenFileId)).toEqual(ids);
      const sizes = fetchMock.mock.calls.map(
        (call) =>
          JSON.parse((call[1] as RequestInit).body as string).hiddenFileIds
            .length,
      );
      expect(sizes).toEqual([100, 100, 50]);
    });

    it('does not call the API for an empty input', async () => {
      const client = new EngineServicesClient(TOKEN, API);
      await expect(client.getHiddenFileSignedUrlsBatch([])).resolves.toEqual(
        [],
      );
      await expect(client.listVersionsBatch([])).resolves.toEqual([]);
      await expect(client.getFileVersionMetadataBatch([])).resolves.toEqual([]);
      await expect(client.getFoldersBatch([])).resolves.toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('listVersionsBatch POSTs /item/batch/versions and forwards archived', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);

      await client.listVersionsBatch(['item-1', 'item-2'], { archived: false });

      const { url, init } = getCall(fetchMock);
      expect(parseUrl(url).pathname).toBe('/api/item/batch/versions');
      expect(JSON.parse(init.body as string)).toEqual({
        itemIds: ['item-1', 'item-2'],
        archived: false,
      });
    });

    it('listVersionsBatch omits archived when not provided', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);
      await client.listVersionsBatch(['item-1']);
      expect(JSON.parse(getCall(fetchMock).init.body as string)).toEqual({
        itemIds: ['item-1'],
      });
    });

    it('getFileVersionMetadataBatch POSTs the pairs', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);

      await client.getFileVersionMetadataBatch(
        [{ itemId: 'item-1', versionTag: 'v1' }],
        { withDraft: true },
      );

      const { url, init } = getCall(fetchMock);
      expect(parseUrl(url).pathname).toBe('/api/item/batch/version-metadata');
      expect(JSON.parse(init.body as string)).toEqual({
        entries: [{ itemId: 'item-1', versionTag: 'v1' }],
        withDraft: true,
      });
    });

    it('getFoldersBatch POSTs the folder ids', async () => {
      fetchMock.mockResolvedValue(okResponse({ results: [] }));
      const client = new EngineServicesClient(TOKEN, API);

      await client.getFoldersBatch(['folder-1']);

      const { url, init } = getCall(fetchMock);
      expect(parseUrl(url).pathname).toBe('/api/item/batch/folders');
      expect(JSON.parse(init.body as string)).toEqual({
        folderIds: ['folder-1'],
      });
    });

    it('propagates a failing chunk as a RequestError', async () => {
      fetchMock.mockResolvedValue(errorResponse(429, 'Too Many Requests'));
      const client = new EngineServicesClient(TOKEN, API);
      await expect(
        client.getHiddenFileSignedUrlsBatch(['h1']),
      ).rejects.toMatchObject({ status: 429 });
    });
  });
});

describe('EngineServicesClient — retry policy', () => {
  let fetchMock: Mock;

  beforeEach(() => {
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  async function runWithTimers<T>(promise: Promise<T>): Promise<T> {
    const settled = promise.then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    await vi.runAllTimersAsync();
    const result = await settled;
    if (!result.ok) throw result.error;
    return result.value;
  }

  it('does not retry a 4xx that is not a rate limit', async () => {
    fetchMock.mockResolvedValue(errorResponse(404, 'Not Found'));
    const client = new EngineServicesClient(TOKEN, API, { retries: 3 });

    await expect(runWithTimers(client.listFiles())).rejects.toMatchObject({
      status: 404,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 429 and succeeds on the next attempt', async () => {
    fetchMock
      .mockResolvedValueOnce(throttledResponse('2'))
      .mockResolvedValueOnce(okResponse([{ _id: 'file-1' }]));
    const client = new EngineServicesClient(TOKEN, API, { retries: 2 });

    const files = await runWithTimers(client.listFiles());

    expect(files).toEqual([{ _id: 'file-1' }]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('waits for the Retry-After window before retrying a 429', async () => {
    fetchMock
      .mockResolvedValueOnce(throttledResponse('2'))
      .mockResolvedValueOnce(okResponse([]));
    const client = new EngineServicesClient(TOKEN, API, { retries: 1 });

    const pending = client.listFiles();
    const settled = pending.then(() => 'done');

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1500);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await expect(settled).resolves.toBe('done');
  });

  it('gives up after the configured number of retries', async () => {
    fetchMock.mockResolvedValue(throttledResponse('1'));
    const client = new EngineServicesClient(TOKEN, API, { retries: 2 });

    await expect(runWithTimers(client.listFiles())).rejects.toMatchObject({
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('retries server errors and network failures', async () => {
    fetchMock
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(errorResponse(503, 'Service Unavailable'))
      .mockResolvedValueOnce(okResponse([]));
    const client = new EngineServicesClient(TOKEN, API, { retries: 3 });

    await expect(runWithTimers(client.listFiles())).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('does not retry when retries are left at the default of 0', async () => {
    fetchMock.mockResolvedValue(throttledResponse('1'));
    const client = new EngineServicesClient(TOKEN, API);

    await expect(runWithTimers(client.listFiles())).rejects.toMatchObject({
      status: 429,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('exposes retryAfter, code and details from a throttled response', async () => {
    fetchMock.mockResolvedValue(throttledResponse('7'));
    const client = new EngineServicesClient(TOKEN, API);

    await expect(runWithTimers(client.listFiles())).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      retryAfter: 7,
      details: { limit: 30, windowSeconds: 60, retryAfter: 12, scope: 'user' },
    });
  });

  it('falls back to details.retryAfter when the header is missing', async () => {
    fetchMock.mockResolvedValue(throttledResponse(undefined));
    const client = new EngineServicesClient(TOKEN, API);

    await expect(runWithTimers(client.listFiles())).rejects.toMatchObject({
      retryAfter: 12,
    });
  });
});
