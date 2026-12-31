import {
  refreshBrowserSession,
  signInWithBrowser,
  type BrowserSession,
  type SignInWithBrowserOptions,
} from './browser-sign-in';
import { io } from 'socket.io-client';
import { ProjectDocuments } from './documents';
import { ProjectHistory } from './history';
import { Recipes } from './recipes';
import {
  ExecutionEntity,
  ExecutionSuscriptionReturnType,
} from '../types/execution';
import { UpdateItemDto, UpdateItemFolderDto } from '../types/item.dto';
import {
  AppVersionProps,
  ComponentVersionProps,
  ComponentItem,
  AppItem,
  Item,
  ItemFolder,
  ItemType,
  ItemVersion,
  ItemWithVersions,
} from '../types/items';
import { CreateItemResponse, UpdateItemResponse } from '../types/response';
import {
  CreateHiddenItemResult,
  CreateHiddenItemsBatchResult,
  HiddenFileEntity,
  Metadata,
} from '../types/files';
import {
  HiddenFileSignedUrlBatchEntry,
  ItemFoldersBatchEntry,
  ItemVersionsBatchEntry,
  STORAGE_BATCH_MAX,
  VersionMetadataBatchEntry,
  VersionMetadataBatchRequest,
} from '../types/batch';
import { ThatOpenContext } from '../types/context';
import { NpmCredentials } from '../types/npm';
import { RequestError } from './request-error';
import { AppCache } from './app-cache';
// TEMPORARY (until the public engine libraries stream): see streaming-runtime.ts.
import { withStreamingRuntime } from './streaming-runtime';

declare global {
  interface Window {
    __THATOPEN_CONTEXT__?: ThatOpenContext;
    ThatOpenCompany?: Record<string, unknown>;
  }
}

const FOLDER_PATH = 'item/folder';
const ITEM_PATH = 'item';
/** By when an app says it is loaded, held or not: before the platform's 15 s «never_ready». */
const LOADED_AT_THE_LATEST_MS = 12_000;

/** What `GET /item/documents` answers: every document descriptor of a project. */
type DocumentDescriptors = {
  documents: {
    folderId: string;
    fileId: string;
    versionTag: string | null;
    descriptor: Record<string, unknown>;
  }[];
  unread: number;
};
const PROCESS_PATH = 'processor';
const NPM_REGISTRY_PATH = 'npm-registry';
const HIDDEN_PATH = 'hidden';
const ITEM_TYPE_FILE = 'FILE';
const ITEM_TYPE_COMPONENT = 'TOOL';
const ITEM_TYPE_APP = 'APP';

const RETRY_BASE_DELAY_MS = 500;
const RETRY_MAX_DELAY_MS = 30_000;

/** How long a read's answer is given again to the same read (see `#requestApi`). */
const READ_SHARED_MS = 2000;
/**
 * The same for the project's listings and its data, which every component of an app reads as it starts, seconds
 * apart: the Coordinator's start, after the 2 s above, still listed the folders and the files twice and read the
 * project's data three times, 3 to 5 s apart (Antonio 24-10: «reducir las llamadas al máximo»). Any write of this
 * page forgets them all as well, so what this page changed is never read stale.
 */
const LISTING_SHARED_MS = 15_000;
/** Routes that are POSTed to but change nothing. */
const isAsking = (path: string) => /^\/?project\/permissions\/check/.test(path);
const isListing = (path: string) =>
  /^\/?(item\/folder\/?$|item\/?$|item\/folder\/[^/]+\/items\/?$|project\/[^/]+\/data\/?$)/.test(path);
/**
 * The reads on their way or just answered, by who asks and their URL: shared by every client of the same token. The
 * token is part of it because a server holds clients of several people at once, and one must never be given what
 * another was answered.
 */
const sharedReads = new Map<string, { at: number; pending: boolean; answer: Promise<unknown> }>();
const RETRY_JITTER_RATIO = 0.25;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Reads `Retry-After` (seconds, or an HTTP date) from a response. Returns
 * `undefined` when the header is absent, unparseable, or when the runtime
 * hands over a response-like object without headers.
 */
function parseRetryAfter(response: Response): number | undefined {
  const raw = response.headers?.get?.('Retry-After');
  if (!raw) return undefined;
  const seconds = Number(raw);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const timestamp = Date.parse(raw);
  if (Number.isNaN(timestamp)) return undefined;
  return Math.max(0, (timestamp - Date.now()) / 1000);
}

/**
 * The tag the version after `versions` gets (the rule of {@link EngineServicesClient.nextVersionTag}): one more than
 * the highest `v<n>`, and never less than their number plus one.
 */
export function versionTagAfter(
  versions: readonly { tag?: unknown; versionTag?: unknown }[],
): string {
  let highest = 0;
  for (const v of versions) {
    const m = /^v(\d{1,6})$/.exec(String(v.tag ?? v.versionTag ?? ''));
    if (m) highest = Math.max(highest, Number(m[1]));
  }
  return `v${Math.max(highest, versions.length) + 1}`;
}

/**
 * Only network failures, rate limits and server errors are worth repeating.
 * Retrying a 400/401/403/404 burns quota on a request that cannot succeed —
 * and on 429 it is what turns a rate limit into an outage.
 */
function isRetryable(error: unknown): boolean {
  if (!(error instanceof RequestError)) return true;
  return error.status === 429 || error.status >= 500;
}

/**
 * Exponential backoff with jitter, overridden by the server's `Retry-After`
 * when it sent one. Capped at {@link RETRY_MAX_DELAY_MS} so a long server-side
 * window never parks a request for minutes.
 */
function retryDelayMs(error: unknown, attempt: number): number {
  const backoff = Math.min(
    RETRY_BASE_DELAY_MS * 2 ** attempt,
    RETRY_MAX_DELAY_MS,
  );
  const jitter = backoff * RETRY_JITTER_RATIO * Math.random();
  const serverDelay =
    error instanceof RequestError && error.retryAfter != null
      ? error.retryAfter * 1000
      : undefined;
  if (serverDelay != null) {
    return Math.min(serverDelay, RETRY_MAX_DELAY_MS) + jitter;
  }
  return backoff + jitter;
}

/**
 * Minimal shape of an OBC.Components-like object.
 * Avoids hard-coupling to `@thatopen/components` at the public API level.
 */
export interface ComponentsLike {
  // A method, not a property, so OBC.Components' own `get<U extends Component>` fits it: with a generic `<T>` here the
  // public engine's Components (3.6) failed `setup<OBC.Components>` with TS2344.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- any engine's constructors
  get(c: new (...args: any[]) => any): any;
  init(): void;
}

/** Properties for creating a new item (file, component, or app). */
export type CreateItemProps = {
  /** The file to upload (File in browsers, Blob in Node.js). */
  file: File | Blob;
  /** Display name of the item. */
  name: string;
  /** Semantic version tag (e.g. "v1", "v1.0.0"). */
  versionTag: string;
  /** Optional folder ID to place the item in. */
  parentFolderId?: string;
  /** Optional project ID to associate the item with. */
  projectId?: string;
  /** Optional free-JSON metadata stored on the first version. */
  metadata?: Metadata;
};

/** Properties for updating an existing item. Combines rename/move with optional new version upload. */
export type UpdateItemProps = {
  /** New display name. */
  name?: string;
  /** New parent folder ID (moves the item). */
  parentFolderId?: string;
  /** New file to upload as a new version (File in browsers, Blob in Node.js). */
  file?: File | Blob;
  /** Version tag for the new file version. */
  versionTag?: string;
  /** Optional free-JSON metadata stored on the new version. */
  metadata?: Metadata;
};

/** Properties for creating an app. Extends {@link CreateItemProps} with app-specific version props. */
export type CreateAppProps = CreateItemProps & {
  /** App version properties (isOnline, url). */
  appProps?: AppVersionProps;
};

/** Properties for creating a component. Extends {@link CreateItemProps} with component-specific version props. */
export type CreateComponentProps = CreateItemProps & {
  /** Component version properties (type, tier, isPublic, etc.). Required. */
  componentProps: ComponentVersionProps;
};

/** Properties for updating a component. Extends {@link UpdateItemProps} with component-specific version props. */
export type UpdateComponentProps = UpdateItemProps & {
  /** Component version properties for the new version. */
  componentProps?: ComponentVersionProps;
};

/** Options for retrieving a single item. */
export type GetItemProps = {
  /** If true, includes the item's version history. */
  showVersions?: boolean;
};

/** Filter/query params for listing items. */
export type GetItemsParams = {
  /** Filter by folder. */
  folderId?: string;
  /** If true, includes version history for each item. */
  ShowVersions?: boolean;
};

/** Parameters for downloading a specific item version. */
export type DownloadItemFileParams = {
  /** Download a specific version by tag instead of the latest. */
  versionTag?: string;
  /** If true, includes draft versions in resolution. */
  withDraft?: boolean;
};

/** Configuration options for the {@link EngineServicesClient} constructor. */
export type EngineServicesClientProps = {
  /**
   * Number of automatic retries on request failure. Default: 0.
   *
   * Retries are spaced with exponential backoff plus jitter, and honour the
   * server's `Retry-After` when it sends one. Only network failures, 429s and
   * 5xx are retried — other 4xx fail immediately.
   */
  retries?: number;
  /**
   * If true, sends the token as an `Authorization: Bearer` header instead of
   * an `accessToken` query parameter. Use this when authenticating with an
   * Auth0 JWT (e.g. inside platform apps) rather than a platform API token.
   */
  useBearer?: boolean;
  /**
   * URL of a local execution server started with `thatopen local-server`.
   * When set, execution methods (executeComponent, onExecutionProgress,
   * listExecutions, getExecution, abortExecution) are routed to this server
   * instead of the cloud API. All other methods remain unchanged.
   *
   * @example
   * ```ts
   * const client = new EngineServicesClient(token, apiUrl, {
   *   localServerUrl: 'http://localhost:4001',
   * });
   * ```
   */
  localServerUrl?: string;
};

/**
 * Client for the That Open Engine Services API.
 *
 * Provides methods for managing files, folders, components, apps,
 * executions, hidden files, projects, and permissions.
 *
 * @example
 * ```ts
 * import { EngineServicesClient } from '@thatopen/services';
 *
 * const client = new EngineServicesClient('my-access-token', 'https://api.thatopen.com');
 * const files = await client.listFiles();
 * ```
 */
/**
 * The platform takes a file's extension from the upload's filename, and a bare
 * Blob is sent as "blob". Give it the item's name so `fileExtension` is set.
 */
function namedFile(file: File | Blob, name: string): File | Blob {
  return file instanceof File ? file : new File([file], name, { type: file.type });
}

export class EngineServicesClient {
  private apiUrl: string;
  private accessToken: string;
  private wsUrl: string;
  private retries: number;
  private useBearer: boolean;
  private builtInGlobals: Record<string, unknown> | null = null;

  /**
   * URL of a local execution server (e.g. `http://localhost:4001`).
   * When set, execution methods are routed to this server instead of the cloud API.
   * Set to `null` to disable local routing and use the cloud API.
   */
  localServerUrl: string | null = null;

  /**
   * The platform context this client was created with.
   * Contains `appId`, `projectId`, `accessToken`, and `apiUrl`.
   * Populated automatically when using {@link fromPlatformContext}.
   */
  readonly context: ThatOpenContext;

  /**
   * What this app saw last time, to open on at once and correct afterwards
   * ({@link AppCache}): kept by the platform page, or in memory outside it. The
   * project's listings (`documents`, `files`, `projectData`) are kept here
   * whenever a fresh answer arrives; an app keeps its own under `app:` keys.
   */
  readonly cache = new AppCache();

  /**
   * Creates a client from the platform context injected into
   * `window.__THATOPEN_CONTEXT__` by the That Open Platform.
   *
   * This is the recommended way to create a client inside platform apps.
   * It automatically reads the auth context and sets `useBearer: true`.
   *
   * @param props - Optional configuration (retry count, local server URL, etc.).
   * @returns A new EngineServicesClient instance.
   *
   * @example
   * ```ts
   * const client = EngineServicesClient.fromPlatformContext();
   * console.log(client.context.projectId);
   * ```
   */
  static fromPlatformContext(
    props?: Omit<EngineServicesClientProps, 'useBearer'>,
  ): EngineServicesClient {
    const ctx: ThatOpenContext = (typeof window !== 'undefined'
      ? window.__THATOPEN_CONTEXT__
      : null) || { appId: '', projectId: '', accessToken: '', apiUrl: '' };
    const client = new EngineServicesClient(ctx.accessToken, ctx.apiUrl, {
      ...props,
      useBearer: true,
    });
    (client as { context: ThatOpenContext }).context = ctx;
    return client;
  }

  /**
   * Creates a new EngineServicesClient instance.
   * @param accessToken - API access token (obtained from the platform dashboard)
   *   or an Auth0 JWT (when using `useBearer: true`).
   * @param apiUrl - Base URL of the API (e.g. "https://api.thatopen.com").
   * @param props - Optional configuration (retry count, auth mode, etc.).
   */
  constructor(
    accessToken: string,
    apiUrl: string,
    props?: EngineServicesClientProps,
  ) {
    const { retries = 0, useBearer = false, localServerUrl } = props || {};
    let url = apiUrl;
    if (url.charAt(url.length - 1) === '/') {
      url = url.slice(0, -1);
    }
    this.apiUrl = `${url}/api`;
    this.accessToken = accessToken;
    // Origin only. The credential travels in the Socket.IO auth payload at
    // connect time, never in the URL: a failing handshake prints its URL in
    // consoles and proxy logs, token included.
    this.wsUrl = url;
    this.retries = retries;
    this.useBearer = useBearer;
    this.context = { appId: '', projectId: '', accessToken, apiUrl };
    if (localServerUrl) {
      let lsUrl = localServerUrl;
      if (lsUrl.charAt(lsUrl.length - 1) === '/') {
        lsUrl = lsUrl.slice(0, -1);
      }
      this.localServerUrl = lsUrl;
    }
  }

  /**
   * Signs in through the browser, as the plugins do, and returns a client
   * that keeps its access token fresh while the process lives. For a program
   * outside the platform; an app inside it uses {@link fromPlatformContext}.
   *
   * Keep the session given to `onSession` to start again without asking the
   * person, with {@link fromBrowserSession}. Its refresh token rotates, so each
   * one replaces the last.
   *
   * @example
   * ```ts
   * const client = await EngineServicesClient.signInWithBrowser({
   *   apiUrl: 'https://platform.thatopen.com',
   *   application: 'My tool',
   *   machine: os.hostname(),
   *   version: '1.0.0',
   *   onVerification: ({ url, userCode }) => {
   *     console.log(`Confirm ${userCode} at ${url}`);
   *   },
   *   onSession: (session) => save(session),
   * });
   * ```
   */
  static async signInWithBrowser(
    options: SignInWithBrowserOptions & {
      onSession?: (session: BrowserSession) => void;
    },
  ): Promise<EngineServicesClient> {
    const session = await signInWithBrowser(options);
    options.onSession?.(session);
    return EngineServicesClient.fromBrowserSession(session, options);
  }

  /**
   * A client from a session kept earlier. It renews the access token shortly
   * before it expires, without keeping the process alive for it; call
   * {@link stopRenewing} when done with a client in a process that goes on.
   */
  static fromBrowserSession(
    session: BrowserSession,
    options?: { onSession?: (session: BrowserSession) => void },
  ): EngineServicesClient {
    const client = new EngineServicesClient(
      session.accessToken,
      session.apiUrl,
      { useBearer: true },
    );
    client.renewFrom(session, options?.onSession);
    return client;
  }

  private renewal: ReturnType<typeof setTimeout> | null = null;

  private renewFrom(
    session: BrowserSession,
    onSession?: (session: BrowserSession) => void,
  ) {
    const renewBefore = 60_000;
    const delay = Math.max(session.expiresAt - Date.now() - renewBefore, 0);
    this.renewal = setTimeout(async () => {
      try {
        const next = await refreshBrowserSession(session);
        this.setAccessToken(next.accessToken);
        onSession?.(next);
        this.renewFrom(next, onSession);
      } catch {
        /* Tried again in a minute, keeping the same session: the platform
           answers a refresh token just rotated with a fresh pair, and a cut
           session goes on failing in the calls that use it, which is where
           somebody will read why. */
        this.renewFrom(
          { ...session, expiresAt: Date.now() + renewBefore + 60_000 },
          onSession,
        );
      }
    }, delay);
    (this.renewal as { unref?: () => void }).unref?.();
  }

  /** Stops renewing the access token of a client from a browser session. */
  stopRenewing() {
    if (this.renewal) clearTimeout(this.renewal);
    this.renewal = null;
  }

  /**
   * Replaces the access token used by every call from now on.
   * @param accessToken - The new token.
   */
  setAccessToken(accessToken: string) {
    this.accessToken = accessToken;
    (this as { context: ThatOpenContext }).context = {
      ...this.context,
      accessToken,
    };
  }

  /**
   * Sets the number of automatic retries for failed requests. Retries use
   * exponential backoff with jitter and honour `Retry-After`; only network
   * failures, 429s and 5xx are retried.
   * @param retries - Number of retries (0 = no retries).
   */
  setRetries(retries: number) {
    this.retries = retries;
  }

  /**
   * Registers the global libraries that built-in components need at runtime.
   *
   * Call this once after importing your libraries. Then every subsequent
   * {@link initBuiltInComponent} call will use these globals automatically
   * — you no longer need to pass a `globals` argument to each one.
   *
   * @param globals - Map of global names to module namespaces. The FULL set
   *   a built-in may ask for: `OBC`, `OBF`, `BUI`, `THREE`, `FRAGS`,
   *   `MARKERJS` (plus `CUI` only if the app still uses the deprecated
   *   `@thatopen/ui-obc`). Only `OBC` and `BUI` are strictly required by
   *   `setup()`; passing everything you import is the safe default, because
   *   a built-in that needs a missing one fails at init.
   *
   * @example
   * ```ts
   * import * as OBC from "@thatopen/components";
   * import * as OBF from "@thatopen/components-front";
   * import * as BUI from "@thatopen/ui";
   * import * as THREE from "three";
   * import * as FRAGS from "@thatopen/fragments";
   * import * as MARKERJS from "@markerjs/markerjs3";
   *
   * client.setBuiltInGlobals({ OBC, OBF, BUI, THREE, FRAGS, MARKERJS });
   *
   * // Now just pass the component — no globals needed:
   * await client.initBuiltInComponent(AppManager, components);
   * await client.initBuiltInComponent(ViewerToolbar, components);
   * await client.initBuiltInComponent(ModelsPanel, components);
   * ```
   */
  setBuiltInGlobals(globals: Record<string, unknown>) {
    this.builtInGlobals = globals;
  }

  #buildUrl(path: string) {
    return `${this.apiUrl}/${path}`;
  }

  /**
   * Protected extension point for subclasses that need dynamic tokens
   * (e.g. `PlatformClient` with an auth provider callback). The default
   * returns the static token captured at construction time.
   *
   * When a subclass overrides this to call an async refresh function,
   * the new token is picked up on every request — expired tokens no
   * longer stick around.
   */
  /**
   * Socket origin without namespace or query, for gateways other than the
   * execution one. Callers pass their own credential in the Socket.IO auth
   * payload, resolved at connect time so a provider-backed client is current.
   */
  protected get socketOrigin(): string {
    return this.wsUrl.split('?')[0];
  }

  protected async resolveAccessToken(): Promise<string> {
    return this.accessToken;
  }

  async #requestApi<T = object>(
    method: string,
    path: string,
    requestData?: {
      body?: BodyInit;
      query?: object;
      contentType?:
        | 'application/json'
        | 'multipart/form-data'
        | 'application/x-www-form-urlencoded';
      retries?: number;
      responseType?: 'json' | 'blob';
      retryAttempt?: number;
    },
  ): Promise<T> {
    // 🔴 ONE READ, HOWEVER MANY ASK (Antonio 23-10: «las llamadas deberían estar controladas para ser siempre lo mínimo
    // posible», for the apps and the built-in components): a read asked again while the same one is on its way, or
    // within READ_SHARED_MS of its answer, is given that answer (a copy), not sent again. Measured on the Coordinator's
    // start: the project's files listed 14 times, its folders 12, its data 6, past the platform's 100 a minute. Any
    // write forgets them all, so nothing read after a write is from before it.
    if (method === 'GET' && requestData?.responseType !== 'blob' && !requestData?.retryAttempt) {
      const token = await this.resolveAccessToken();
      const key = `${token} ${this.#buildUrl(path)}?${new URLSearchParams(this.#cleanData(requestData?.query) as Record<string, string>).toString()}`;
      const now = Date.now();
      const kept = sharedReads.get(key);
      if (kept && (kept.pending || now - kept.at < (isListing(path) ? LISTING_SHARED_MS : READ_SHARED_MS))) {
        return kept.answer.then((data) => (data === undefined ? data : structuredClone(data))) as Promise<T>;
      }
      const entry = { at: now, pending: true, answer: this.#requestApiOnce<T>(method, path, requestData, token) as Promise<unknown> };
      sharedReads.set(key, entry);
      entry.answer.then(
        () => {
          entry.pending = false;
          entry.at = Date.now();
        },
        () => {
          if (sharedReads.get(key) === entry) sharedReads.delete(key);
        },
      );
      return entry.answer.then((data) => (data === undefined ? data : structuredClone(data))) as Promise<T>;
    }
    // (A POST that only asks, such as the permission checks, writes nothing: it sent at the same moment as the
    // project's data made that read go twice, 24-10.)
    if (method !== 'GET' && !isAsking(path)) sharedReads.clear();
    return this.#requestApiOnce<T>(method, path, requestData);
  }

  async #requestApiOnce<T = object>(
    method: string,
    path: string,
    requestData?: {
      body?: BodyInit;
      query?: object;
      contentType?:
        | 'application/json'
        | 'multipart/form-data'
        | 'application/x-www-form-urlencoded';
      retries?: number;
      responseType?: 'json' | 'blob';
      retryAttempt?: number;
    },
    knownToken?: string,
  ): Promise<T> {
    const { body, query, contentType, retries, responseType, retryAttempt } =
      requestData || {};
    const url = this.#buildUrl(path);

    const cleanQuery = this.#cleanData(query);
    const token = knownToken ?? (await this.resolveAccessToken());

    const params = {
      ...cleanQuery,
      ...(this.useBearer ? {} : { accessToken: token }),
    };

    try {
      const response = await fetch(
        url + '?' + new URLSearchParams(params).toString(),
        {
          method,
          headers: {
            Accept: 'application/json',
            ...(contentType && { 'Content-Type': contentType }),
            ...(this.useBearer && { Authorization: `Bearer ${token}` }),
          },
          ...(body && { body }),
        },
      );
      if (!response.ok) {
        const textResponse = await response
          .text()
          .then((text) => text)
          .catch(() => '');
        throw new RequestError(
          response.status,
          response.statusText,
          textResponse,
          parseRetryAfter(response),
        );
      }

      if (responseType === 'blob') {
        return (await response.blob()) as T;
      }

      return response
        .json()
        .then((data) => data as T)
        .catch(() => undefined as T);
    } catch (e) {
      const retriesLeft = retries != null ? retries : this.retries;
      if (retriesLeft > 0 && isRetryable(e)) {
        const attempt = retryAttempt ?? 0;
        await sleep(retryDelayMs(e, attempt));
        return await this.#requestApi(method, path, {
          ...requestData,
          retries: retriesLeft - 1,
          retryAttempt: attempt + 1,
        });
      }
      throw e;
    }
  }

  /**
   * Protected extension hook for subclasses (e.g. `PlatformClient`) that
   * need to add HTTP methods against additional backend routes. Delegates
   * to the private `#requestApi` implementation so retry / auth / query-
   * cleaning logic is applied identically.
   */
  protected async request<T = object>(
    method: string,
    path: string,
    requestData?: {
      body?: BodyInit;
      query?: object;
      contentType?:
        | 'application/json'
        | 'multipart/form-data'
        | 'application/x-www-form-urlencoded';
      retries?: number;
      responseType?: 'json' | 'blob';
    },
  ): Promise<T> {
    return this.#requestApi<T>(method, path, requestData);
  }

  async #requestFile(path: string, requestData?: { query?: object }) {
    const { query } = requestData || {};
    const url = this.#buildUrl(path);
    const token = await this.resolveAccessToken();
    const params = {
      ...query,
      ...(this.useBearer ? {} : { accessToken: token }),
    };
    const response = await fetch(
      url + '?' + new URLSearchParams(params).toString(),
      {
        method: 'GET',
        ...(this.useBearer && {
          headers: { Authorization: `Bearer ${token}` },
        }),
      },
    );

    return response;
  }

  // ─── Files ───────────────────────────────────────────────────────

  /**
   * Lists all files accessible by the current token.
   * @param filters - Optional filters for folder and archive status.
   * @returns Array of file items.
   */
  async listFiles(filters?: {
    folderId?: string;
    archived?: boolean;
    /**
     * Scope the listing to a project. Requires the token owner to have
     * `STORAGE:READ` role in that project; otherwise the backend returns
     * 403. Per-entity permission overrides are applied server-side.
     */
    projectId?: string;
    /**
     * With a `folderId`: each file with its `versions`, as the project's
     * listing has them. A folder's listing leaves them out unless asked.
     */
    versions?: boolean;
  }) {
    const { folderId, archived, projectId, versions } = filters || {};
    if (folderId) {
      return await this.#requestApi<Item[]>(
        'GET',
        `${FOLDER_PATH}/${folderId}/items`,
        {
          query: {
            itemType: ITEM_TYPE_FILE,
            archived,
            ...(versions && { showVersions: true }),
          },
        },
      );
    }
    const files = await this.#requestApi<Item[]>('GET', `${ITEM_PATH}`, {
      query: {
        itemType: ITEM_TYPE_FILE,
        archived,
        ...(projectId && { projectId }),
      },
    });
    // (A project's live files, for the next opening: `cache.answer('files', projectId)`.)
    if (projectId && !archived) this.cache.keepAnswer('files', projectId, files);
    return files;
  }

  /**
   * Every document descriptor of a project in one request, read by the
   * platform (`GET /item/documents`). Throws a {@link RequestError} like any
   * request; a platform from before the route answers 404 (or 400, taking
   * `documents` for an item id), which `documents.list()` reads as "ask one
   * by one".
   */
  async listDocumentDescriptors(projectId: string): Promise<DocumentDescriptors> {
    // One request for the readers that ask at the same time, nothing kept once it answers: a Coordinator
    // start asked twice together, ~4.8 s each (the Hub's documents and the issues' inbox, 4-11).
    const asked = this.#descriptorsAsked.get(projectId);
    if (asked) return await asked;
    const request = this.#listDocumentDescriptors(projectId);
    this.#descriptorsAsked.set(projectId, request);
    try {
      return await request;
    } finally {
      this.#descriptorsAsked.delete(projectId);
    }
  }

  #descriptorsAsked = new Map<string, Promise<DocumentDescriptors>>();

  async #listDocumentDescriptors(projectId: string): Promise<DocumentDescriptors> {
    const answer = await this.#requestApi<DocumentDescriptors>('GET', `${ITEM_PATH}/documents`, {
      query: { projectId },
    });
    // (For the next opening: `cache.answer('documents', projectId)`.)
    this.cache.keepAnswer('documents', projectId, answer);
    return answer;
  }

  /**
   * A project's documents as one flat table, for BI and spreadsheets
   * (`GET /item/export`): a row per file with its folder path, its live
   * version and every metadata field of that version as a `meta.<key>`
   * column. Only what the caller may read. As JSON rows by default; as CSV
   * text (RFC 4180) with `format: 'csv'`, ready for BI and spreadsheet tools. A
   * platform from before the route answers 404.
   *
   * @example
   * ```ts
   * const { columns, value } = await client.exportProjectDocuments(projectId);
   * const csv = await client.exportProjectDocuments(projectId, { format: 'csv' });
   * ```
   */
  async exportProjectDocuments(
    projectId: string,
  ): Promise<{ columns: string[]; value: Record<string, string | number | boolean | null>[] }>;
  async exportProjectDocuments(
    projectId: string,
    options: { format: 'csv' },
  ): Promise<string>;
  async exportProjectDocuments(projectId: string, options?: { format?: 'csv' | 'json' }) {
    if (options?.format === 'csv') {
      const blob = await this.#requestApi<Blob>('GET', `${ITEM_PATH}/export`, {
        query: { projectId, format: 'csv' },
        responseType: 'blob',
      });
      // (The platform starts it with a BOM for spreadsheet tools; a string has no use for it.)
      return (await blob.text()).replace(/^﻿/, '');
    }
    return await this.#requestApi<{
      columns: string[];
      value: Record<string, string | number | boolean | null>[];
    }>('GET', `${ITEM_PATH}/export`, { query: { projectId } });
  }

  /**
   * Gets a single file by ID, optionally including version history.
   * @param fileId - The file's unique identifier.
   * @param props - Options such as whether to include versions.
   * @returns The file item, optionally with version history.
   */
  async getFile(fileId: string, props?: GetItemProps) {
    return await this.#getItem<ItemWithVersions<Item>>(fileId, props);
  }

  /**
   * Uploads a new file.
   * @param fileData - File content, name, and version tag.
   * @returns The created item and its first version.
   */
  async createFile(fileData: CreateItemProps) {
    return await this.#createItem(
      { ...fileData, file: namedFile(fileData.file, fileData.name) },
      ITEM_TYPE_FILE,
    );
  }

  /**
   * Updates an existing file. Can rename, move to a different folder,
   * and/or upload a new version — all in a single call.
   * @param fileId - The file's unique identifier.
   * @param fileData - Properties to update (name, folderId, file, versionTag).
   * @returns The updated item and/or the new version.
   */
  async updateFile(
    fileId: string,
    fileData: UpdateItemProps,
  ): Promise<UpdateItemResponse> {
    const { file, name } = fileData;
    return await this.#updateItem(
      fileId,
      file && name ? { ...fileData, file: namedFile(file, name) } : fileData,
    );
  }

  /**
   * Archives (soft-deletes) a file. Can be recovered with {@link recoverFile}.
   * @param fileId - The file's unique identifier.
   */
  async archiveFile(fileId: string) {
    return await this.#requestApi<Item>('DELETE', `${ITEM_PATH}/${fileId}`);
  }

  /**
   * Recovers a previously archived file.
   * @param fileId - The file's unique identifier.
   */
  async recoverFile(fileId: string) {
    return await this.#requestApi<Item>(
      'PUT',
      `${ITEM_PATH}/${fileId}/recover`,
    );
  }

  /**
   * Deletes an ARCHIVED file for good, with all its versions and the files
   * made from it: it cannot be recovered, and the storage it took is freed at
   * once (archived files count towards the quota until they are purged).
   * Refused (400) for a file that is not archived.
   * @param fileId - The file's unique identifier.
   */
  async deleteFilePermanently(fileId: string) {
    return await this.#requestApi<{ success: boolean }>(
      'DELETE',
      `${ITEM_PATH}/${fileId}/permanent`,
    );
  }

  /**
   * Downloads a file's content. Returns the raw fetch Response.
   * @param fileId - The file's unique identifier.
   * @param params - Optional version selection parameters.
   * @returns A fetch Response containing the file data.
   */
  async downloadFile(fileId: string, params?: DownloadItemFileParams) {
    return await this.#downloadItem(fileId, params);
  }

  /**
   * Retrieves the free-JSON metadata for a specific file version.
   * Returns `{}` when the version exists but has no metadata.
   * @param fileId - The file's unique identifier.
   * @param versionTag - The version tag (e.g. "v1").
   * @param params - Optional flags such as `withDraft`.
   */
  async getFileVersionMetadata(
    fileId: string,
    versionTag: string,
    params?: { withDraft?: boolean },
  ) {
    const { withDraft } = params || {};
    return await this.#requestApi<Metadata>(
      'GET',
      `${ITEM_PATH}/${encodeURIComponent(fileId)}/version/${encodeURIComponent(versionTag)}/metadata`,
      {
        query: {
          ...(withDraft && { withDraft: 'true' }),
        },
      },
    );
  }

  /**
   * Replaces the metadata of a specific file version with the provided object.
   * @param fileId - The file's unique identifier.
   * @param versionTag - The version tag.
   * @param metadata - Free-JSON object (max 200 fields, 50-char keys/values).
   */
  async updateFileVersionMetadata(
    fileId: string,
    versionTag: string,
    metadata: Metadata,
  ) {
    return await this.#requestApi<Metadata>(
      'PUT',
      `${ITEM_PATH}/${encodeURIComponent(fileId)}/version/${encodeURIComponent(versionTag)}/metadata`,
      {
        body: JSON.stringify({ metadata }),
        contentType: 'application/json',
      },
    );
  }

  /**
   * Clears all metadata from a specific file version.
   * @param fileId - The file's unique identifier.
   * @param versionTag - The version tag.
   */
  async deleteFileVersionMetadata(fileId: string, versionTag: string) {
    return await this.#requestApi<{ success: boolean }>(
      'DELETE',
      `${ITEM_PATH}/${encodeURIComponent(fileId)}/version/${encodeURIComponent(versionTag)}/metadata`,
    );
  }

  /**
   * Batch variant of {@link getFileVersionMetadata}. Reads the metadata of
   * many (file, version) pairs in one request instead of one request per pair,
   * which is what a file list needs when it hydrates a whole page at once.
   *
   * Inputs longer than {@link STORAGE_BATCH_MAX} are split into several
   * requests automatically. Entries come back in the order they were asked
   * for; a pair the caller cannot read carries an `error` instead of
   * `metadata`, so one bad id does not lose the whole page.
   *
   * @param entries - The `{ itemId, versionTag }` pairs to read.
   * @param params - Optional flags such as `withDraft`.
   */
  async getFileVersionMetadataBatch(
    entries: VersionMetadataBatchRequest[],
    params?: { withDraft?: boolean },
  ): Promise<VersionMetadataBatchEntry[]> {
    const { withDraft } = params || {};
    return await this.#requestBatches(
      entries,
      async (chunk) =>
        (
          await this.#requestApi<{ results: VersionMetadataBatchEntry[] }>(
            'POST',
            `${ITEM_PATH}/batch/version-metadata`,
            {
              body: JSON.stringify({
                entries: chunk,
                ...(withDraft !== undefined && { withDraft }),
              }),
              contentType: 'application/json',
            },
          )
        ).results,
    );
  }

  // ─── Folders ─────────────────────────────────────────────────────

  /**
   * Lists all folders accessible by the current token.
   * @param params - Optional filters for parent folder and archive status.
   * @returns Array of folder items.
   */
  async listFolders(params?: {
    parentFolderId?: string;
    archived?: boolean;
    /**
     * Scope the listing to a project. Requires the token owner to have
     * `STORAGE:READ` in that project; returns 403 otherwise.
     */
    projectId?: string;
  }) {
    const { archived, parentFolderId, projectId } = params || {};
    return await this.#requestApi<ItemFolder[]>('GET', FOLDER_PATH, {
      query: {
        parentFolderId,
        archived,
        ...(projectId && { projectId }),
      },
    });
  }

  /**
   * Gets a single folder by ID.
   * @param folderId - The folder's unique identifier.
   */
  async getFolder(folderId: string) {
    return await this.#requestApi<ItemFolder>(
      'GET',
      `${FOLDER_PATH}/${folderId}`,
    );
  }

  /**
   * Batch variant of {@link getFolder}. Resolves a known set of folder ids in
   * one request — for example the parents behind a file list's breadcrumbs.
   *
   * Reach for {@link listFolders} instead when the whole (project) tree is
   * wanted; this is for the case where the ids are already known.
   *
   * Inputs longer than {@link STORAGE_BATCH_MAX} are split into several
   * requests automatically. A folder the caller cannot read carries an
   * `error` instead of `folder`.
   *
   * @param folderIds - The folder ids to resolve.
   */
  async getFoldersBatch(folderIds: string[]): Promise<ItemFoldersBatchEntry[]> {
    return await this.#requestBatches(
      folderIds,
      async (chunk) =>
        (
          await this.#requestApi<{ results: ItemFoldersBatchEntry[] }>(
            'POST',
            `${ITEM_PATH}/batch/folders`,
            {
              body: JSON.stringify({ folderIds: chunk }),
              contentType: 'application/json',
            },
          )
        ).results,
    );
  }

  /**
   * Creates a new folder.
   * @param name - Display name for the folder.
   * @param parentId - Optional parent folder ID for nesting.
   * @returns The created folder.
   */
  async createFolder(name: string, parentId?: string, projectId?: string) {
    return await this.#requestApi<ItemFolder>('POST', FOLDER_PATH, {
      body: JSON.stringify({
        name,
        ...(parentId && { parentId }),
        ...(projectId && { projectId }),
      }),
      contentType: 'application/json',
    });
  }

  /**
   * Renames a folder.
   * @param folderId - The folder's unique identifier.
   * @param updateFolderParams - New name for the folder.
   * @returns The updated folder.
   */
  async updateFolder(folderId: string, updateFolderParams: { name?: string }) {
    const { name } = updateFolderParams;
    return await this.#requestApi<ItemFolder>(
      'PUT',
      `${FOLDER_PATH}/${folderId}`,
      {
        body: JSON.stringify({ name } as UpdateItemFolderDto),
        contentType: 'application/json',
      },
    );
  }

  /**
   * Archives (soft-deletes) a folder. Can be recovered with {@link recoverFolder}.
   * @param folderId - The folder's unique identifier.
   */
  async archiveFolder(folderId: string) {
    return await this.#requestApi<ItemFolder>(
      'DELETE',
      `${FOLDER_PATH}/${folderId}`,
    );
  }

  /**
   * Recovers a previously archived folder.
   * @param folderId - The folder's unique identifier.
   */
  async recoverFolder(folderId: string) {
    return await this.#requestApi<ItemFolder>(
      'PUT',
      `${FOLDER_PATH}/${folderId}/recover`,
    );
  }

  /**
   * Deletes an ARCHIVED folder for good, with everything in it: it cannot be
   * recovered, and the storage it took is freed at once (archived files count
   * towards the quota until they are purged). Refused (400) for a folder that
   * is not archived.
   * @param folderId - The folder's unique identifier.
   */
  async deleteFolderPermanently(folderId: string) {
    return await this.#requestApi<{ success: boolean }>(
      'DELETE',
      `${FOLDER_PATH}/${folderId}/permanent`,
    );
  }

  /**
   * Downloads an entire folder as a ZIP archive.
   * @param folderId - The folder's unique identifier.
   * @returns A fetch Response containing the ZIP data.
   */
  async downloadFolder(folderId: string) {
    return await this.#requestFile(`${FOLDER_PATH}/${folderId}/download`);
  }

  // ─── Components ──────────────────────────────────────────────────

  /**
   * Lists all components (tools) accessible by the current token.
   * @param params - Optional filters for folder and version inclusion.
   * @returns Array of component items.
   */
  async listComponents(params?: GetItemsParams & { projectId?: string }) {
    const { folderId, ShowVersions, projectId } = params || {};
    if (folderId) {
      return await this.#requestApi<ComponentItem[]>(
        'GET',
        `${FOLDER_PATH}/${folderId}/items`,
        {
          query: {
            itemType: ITEM_TYPE_COMPONENT,
            ...(ShowVersions && { ShowVersions }),
          },
        },
      );
    }
    return await this.#requestApi<ComponentItem[]>('GET', `${ITEM_PATH}`, {
      query: {
        itemType: ITEM_TYPE_COMPONENT,
        ...(ShowVersions && { ShowVersions }),
        ...(projectId && { projectId }),
      },
    });
  }

  /**
   * Gets a single component by ID, optionally including version history.
   * @param componentId - The component's unique identifier.
   * @param props - Options such as whether to include versions.
   */
  async getComponent(componentId: string, props?: GetItemProps) {
    return await this.#getItem<ItemWithVersions<ComponentItem>>(
      componentId,
      props,
    );
  }

  /**
   * Creates a new component with the given file and version properties.
   * @param componentData - File content, name, version tag, and component-specific props.
   * @returns The created component item and its first version.
   */
  async createComponent(componentData: CreateComponentProps) {
    const { componentProps } = componentData;
    return await this.#createItem<ComponentItem, ComponentVersionProps>(
      componentData,
      ITEM_TYPE_COMPONENT,
      componentProps,
    );
  }

  /**
   * Updates an existing component. Can rename, move, and/or upload a new version.
   * @param componentId - The component's unique identifier.
   * @param componentData - Properties to update, including optional new componentProps.
   * @returns The updated item and/or new version.
   */
  async updateComponent(
    componentId: string,
    componentData: UpdateComponentProps,
  ): Promise<UpdateItemResponse<ComponentItem>> {
    const { componentProps } = componentData;
    return await this.#updateItem<ComponentItem, ComponentVersionProps>(
      componentId,
      componentData,
      componentProps,
    );
  }

  /**
   * Downloads a component's full ZIP file. Returns the raw fetch Response.
   * @param componentId - The component's unique identifier.
   * @param params - Optional version selection parameters.
   * @returns A fetch Response containing the ZIP data.
   */
  async downloadComponent(
    componentId: string,
    params?: DownloadItemFileParams,
  ) {
    return await this.#downloadItem(componentId, params);
  }

  /**
   * Downloads only the JavaScript bundle from a component's ZIP.
   * This is the extracted `bundle` entry, returned as text.
   * @param componentId - The component's unique identifier.
   * @param params - Optional version selection parameters.
   * @returns A fetch Response containing the bundle JavaScript text.
   */
  async downloadComponentBundle(
    componentId: string,
    params?: DownloadItemFileParams,
  ) {
    const { versionTag, withDraft } = params || {};
    return await this.#requestFile(
      `${ITEM_PATH}/${componentId}/download/bundle`,
      {
        query: {
          ...(versionTag && { versionTag }),
          ...(withDraft && { withDraft }),
        },
      },
    );
  }

  /**
   * Archives (soft-deletes) a component. Can be recovered with {@link recoverComponent}.
   * @param componentId - The component's unique identifier.
   */
  async archiveComponent(componentId: string) {
    return await this.#requestApi<ComponentItem>(
      'DELETE',
      `${ITEM_PATH}/${componentId}`,
    );
  }

  /**
   * Recovers a previously archived component.
   * @param componentId - The component's unique identifier.
   */
  async recoverComponent(componentId: string) {
    return await this.#requestApi<ComponentItem>(
      'PUT',
      `${ITEM_PATH}/${componentId}/recover`,
    );
  }

  // ─── Built-in Components ─────────────────────────────────────────

  /**
   * Fetches a built-in component's JavaScript bundle by name.
   * @param name - The built-in component name (e.g. "hello-world").
   * @returns The component's JavaScript source code as a string.
   */
  async getBuiltInComponent(name: string): Promise<string> {
    const response = await this.#requestFile(`built-in/${name}/bundle`);
    return await response.text();
  }

  /**
   * Fetches a built-in component bundle, evaluates it, and registers it
   * with the given `components` instance via `components.get()`.
   *
   * After calling this, retrieve the singleton instance with
   * `components.get(ComponentClass)`.
   *
   * @param component - The component class stub (must have a static `uuid`).
   * @param components - The OBC `Components` instance used to register the
   *   component (must expose a `.get()` method).
   * @param globals - Map of global names to values that the component source
   *   expects in scope (e.g. `{ OBC, BUI }`). If omitted, falls back to
   *   globals registered via {@link setBuiltInGlobals}, then to
   *   `window.ThatOpenCompany`.
   *
   * @example
   * ```ts
   * // Option 1: register globals once, then init without passing them
   * client.setBuiltInGlobals({ OBC, OBF, BUI, CUI, THREE, FRAGS });
   * await client.initBuiltInComponent(AppManager, components);
   * await client.initBuiltInComponent(ViewerToolbar, components);
   *
   * // Option 2: pass globals per component (still works)
   * await client.initBuiltInComponent(HelloWorld, components, { OBC, BUI });
   * ```
   */
  async initBuiltInComponent(
    component: { uuid: string },
    components: ComponentsLike,
    globals?: Record<string, unknown>,
  ): Promise<void> {
    const source = await this.getBuiltInComponent(component.uuid);
    // (Libraries that cannot stream are replaced by the streaming runtime's: see streaming-runtime.ts.)
    const resolvedGlobals = await withStreamingRuntime(
      globals ??
        this.builtInGlobals ??
        (typeof window !== 'undefined' ? window.ThatOpenCompany : {}) ??
        {},
      (id) => this.getBuiltInComponent(id),
    );

    const keys = Object.keys(resolvedGlobals);
    const values = keys.map((k) => resolvedGlobals[k]);

    const factory = new Function(...keys, `${source}\nreturn main;`);
    const main = factory(...values);

    const componentDefinition = main?.componentDefinition ?? main;
    components.get(componentDefinition);
  }

  /**
   * Loads multiple built-in components in parallel.
   *
   * Convenience wrapper around {@link initBuiltInComponent} that fetches
   * and registers all given component stubs concurrently.
   *
   * @param components - The OBC `Components` instance.
   * @param stubs - One or more component stubs (e.g. `AppManager`, `ViewportManager`).
   *
   * @example
   * ```ts
   * await client.initBuiltInComponents(components, AppManager, ViewportManager);
   * ```
   */
  async initBuiltInComponents(
    components: ComponentsLike,
    ...stubs: { uuid: string }[]
  ): Promise<void> {
    await Promise.all(
      stubs.map((s) => this.initBuiltInComponent(s, components)),
    );
  }

  /**
   * High-level helper that creates an OBC component system, initialises BUI,
   * loads built-in components, and starts the engine — all in one call.
   *
   * @param globals - Map of global names to module namespaces
   *   (must include at least `OBC` and `BUI`). Until the public engine
   *   libraries stream, an `OBC`/`OBF`/`FRAGS`/`THREE` that cannot open the
   *   platform's streamed models is replaced, for the built-ins and for the
   *   returned `components`, by the platform's streaming runtime; take the 3D
   *   world and `FragmentsManager` from the platform's viewer then, never make
   *   them with your own copy (the app template shows how).
   * @param builtIns - Built-in component stubs to load (e.g. `AppManager`, `ViewportManager`).
   * @returns An object containing the initialised `components` instance.
   *
   * @example
   * ```ts
   * const { components } = await client.setup(
   *   { OBC, OBF, BUI, CUI, THREE, FRAGS },
   *   AppManager, ViewportManager,
   * );
   *
   * const viewports = components.get(ViewportManager);
   * const { element, world } = await viewports.create();
   * ```
   */
  async setup<TComponents extends ComponentsLike = ComponentsLike>(
    globals: Record<string, unknown>,
    ...builtIns: { uuid: string }[]
  ): Promise<{ components: TComponents }> {
    const OBC = globals.OBC as
      { Components?: new () => TComponents } | undefined;
    const BUI = globals.BUI as { Manager?: { init(): void } } | undefined;
    if (!OBC?.Components)
      throw new Error('globals.OBC must include Components');
    if (!BUI?.Manager) throw new Error('globals.BUI must include Manager');

    // The components are made with the engine the built-ins get: the app's, or, when the app's cannot stream, the
    // streaming runtime's (see streaming-runtime.ts), so the 3D world and the models' engine the built-ins make are
    // all of one engine and one three.
    const engine = await withStreamingRuntime(globals, (id) =>
      this.getBuiltInComponent(id),
    );
    const Components = (engine.OBC as typeof OBC).Components!;
    const components = new Components();
    BUI.Manager.init();
    this.setBuiltInGlobals(engine);
    await this.initBuiltInComponents(components, ...builtIns);
    components.init();
    // (An app with a shell that says when it is ready — `@thatopen/builtin`'s top-app sets this flag as it loads — is
    // held from here until the shell calls `appReady()`: its components are made long before it can be looked at.)
    if ((globalThis as { __thatOpenShellSaysLoaded?: boolean }).__thatOpenShellSaysLoaded && !this.#shellRelease) {
      this.#shellRelease = this.holdAppLoaded();
    }
    this.#setupDone = true;
    this.#reportLoaded();
    // (Never later than the platform waits: it calls an app that has not said it is loaded 15 s after its bundle ran
    // «never_ready», an error over an app that was only slow. Said by 12 s from the page's start, held or not: from the
    // page's, not this client's, because an app served from source is still loading its modules when that clock runs.)
    if (!this.#loadedReported) {
      const since = typeof performance !== 'undefined' ? performance.now() : Date.now() - this.#bornAt;
      setTimeout(() => {
        this.#loadedHolds = 0;
        this.#reportLoaded();
      }, Math.max(0, LOADED_AT_THE_LATEST_MS - since));
    }
    return { components };
  }

  /**
   * 🔴 ONE LOADING SCREEN (Jesús 4-11: opening an app showed three, one after
   * the other). The platform keeps its own until the app says it is loaded,
   * and `setup` said so as soon as the components were made: the app's own
   * screens (its configuration, its viewer) then showed behind. Whatever is
   * still getting the app ready holds the word back with this, and lets it go
   * once it is: the platform's screen, the only one, stays until then.
   *
   * Returns the release; each is let go once. Held or not, the word goes 12 s
   * after this client was made at the latest, before the platform's own
   * deadline (15 s) calls the app dead.
   */
  holdAppLoaded(maxMs = LOADED_AT_THE_LATEST_MS): () => void {
    if (this.#loadedReported) return () => {};
    this.#loadedHolds++;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      clearTimeout(timer);
      this.#loadedHolds--;
      this.#reportLoaded();
    };
    const timer = setTimeout(release, maxMs);
    return release;
  }

  /**
   * The app's shell saying it is ready to be looked at: the hold `setup` took
   * for it, let go. Nothing if it took none.
   */
  appReady(): void {
    this.#shellRelease?.();
  }

  #shellRelease?: () => void;
  #bornAt = Date.now();
  #setupDone = false;
  #loadedHolds = 0;
  #loadedReported = false;

  #reportLoaded() {
    if (this.#loadedReported || !this.#setupDone || this.#loadedHolds > 0) return;
    this.#loadedReported = true;
    this.context.appEventOrchestrator?.appLoaded?.();
  }

  /**
   * Reports an error to the platform via the {@link AppEventOrchestrator.appError} callback.
   * @param code - Numeric error code.
   * @param data - Arbitrary error data to send to the platform.
   */
  throwError(code: number, data: Record<string, string>): void {
    this.context.appEventOrchestrator?.appError?.(code, data);
  }

  // ─── Apps ────────────────────────────────────────────────────────

  /**
   * Lists all apps accessible by the current token.
   * @param params - Optional filters for folder and version inclusion.
   * @returns Array of app items.
   */
  async listApps(params?: GetItemsParams & { projectId?: string }) {
    const { folderId, ShowVersions, projectId } = params || {};
    if (folderId) {
      return await this.#requestApi<AppItem[]>(
        'GET',
        `${FOLDER_PATH}/${folderId}/items`,
        {
          query: {
            itemType: ITEM_TYPE_APP,
            ...(ShowVersions && { ShowVersions }),
          },
        },
      );
    }
    return await this.#requestApi<AppItem[]>('GET', `${ITEM_PATH}`, {
      query: {
        itemType: ITEM_TYPE_APP,
        ...(ShowVersions && { ShowVersions }),
        ...(projectId && { projectId }),
      },
    });
  }

  /**
   * Creates a new app with the given file and optional version properties.
   * @param appData - File content, name, version tag, and optional app-specific props.
   * @returns The created app item and its first version.
   */
  async createApp(appData: CreateAppProps) {
    const { appProps } = appData;
    return await this.#createItem<AppItem, AppVersionProps>(
      appData,
      ITEM_TYPE_APP,
      appProps,
    );
  }

  /**
   * Downloads an app's full ZIP file. Returns the raw fetch Response.
   * @param appId - The app's unique identifier.
   * @param params - Optional version selection parameters.
   * @returns A fetch Response containing the ZIP data.
   */
  async downloadApp(appId: string, params?: DownloadItemFileParams) {
    return await this.#downloadItem(appId, params);
  }

  /**
   * Downloads only the JavaScript bundle from an app's ZIP.
   * This is the extracted `bundle` entry, returned as text.
   * @param appId - The app's unique identifier.
   * @param params - Optional version selection parameters.
   * @returns A fetch Response containing the bundle JavaScript text.
   */
  async downloadAppBundle(appId: string, params?: DownloadItemFileParams) {
    const { versionTag, withDraft } = params || {};
    return await this.#requestFile(`${ITEM_PATH}/${appId}/download/bundle`, {
      query: {
        ...(versionTag && { versionTag }),
        ...(withDraft && { withDraft }),
      },
    });
  }

  /**
   * Archives (soft-deletes) an app.
   * @param appId - The app's unique identifier.
   */
  async archiveApp(appId: string) {
    return await this.#requestApi<AppItem>('DELETE', `${ITEM_PATH}/${appId}`);
  }

  // ─── NPM Registry ────────────────────────────────────────────────

  /**
   * Fetches read-only npm credentials for the private `@thatopen` Founders
   * beta packages. Gated server-side on the token owner's membership tier:
   * FOUNDING members (and admins) get the token; everyone else gets a 403
   * (`RequestError` with `status === 403`). The returned `npmrc` is a
   * ready-to-write `.npmrc` body the CLI drops into a scaffolded project.
   * @returns The registry, scope, read-only token, and assembled `.npmrc`.
   */
  async getNpmCredentials() {
    return await this.#requestApi<NpmCredentials>(
      'GET',
      `${NPM_REGISTRY_PATH}/credentials`,
    );
  }

  // ─── Execution ───────────────────────────────────────────────────

  /**
   * Triggers server-side execution of a cloud component.
   *
   * Pass `projectId` in `executionParams` when running the component in the
   * context of a specific project. The backend validates that the component
   * is linked to that project AND that the user has execute permission
   * there; a foreign `projectId` is rejected with 403. Omit `projectId` for
   * personal executions (ownership path).
   *
   * @param componentId - The component's unique identifier.
   * @param executionParams - Arbitrary parameters passed to the component's `main()` function. Include `projectId` to scope the execution.
   * @param versionTag - Optional version to execute (defaults to latest).
   * @returns An object containing the `executionId` to track progress.
   */
  async executeComponent(
    componentId: string,
    executionParams: { projectId?: string; [key: string]: unknown },
    versionTag?: string,
  ) {
    if (this.localServerUrl) {
      const url = `${this.localServerUrl}/api/${PROCESS_PATH}/${componentId}/execute`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(executionParams),
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(
          `Local server request failed: ${response.status} - ${text}`,
        );
      }
      return (await response.json()) as { executionId: string };
    }
    return await this.#requestApi<{ executionId: string }>(
      'POST',
      `${PROCESS_PATH}/${componentId}/execute`,
      {
        body: JSON.stringify(executionParams),
        query: { ...(versionTag && { versionTag }) },
        contentType: 'application/json',
      },
    );
  }

  /**
   * Aborts a running execution.
   * @param executionId - The execution's unique identifier.
   */
  async abortExecution(executionId: string) {
    if (this.localServerUrl) {
      const url = `${this.localServerUrl}/api/${PROCESS_PATH}/progress/${executionId}/abort`;
      const response = await fetch(url, { method: 'POST' });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(
          `Local server request failed: ${response.status} - ${text}`,
        );
      }
      return (await response.json()) as ExecutionEntity;
    }
    return await this.#requestApi<ExecutionEntity>(
      'POST',
      `${PROCESS_PATH}/progress/${executionId}/abort`,
    );
  }

  /**
   * Lists all executions for a given component.
   *
   * When `projectId` is supplied, the backend scopes the query to that
   * project — returning only executions launched in that context AND
   * enforcing that the caller has access to the component there. Without
   * `projectId`, the caller's personal executions for the component are
   * returned.
   *
   * @param componentId - The component's unique identifier.
   * @param projectId - Optional project scope.
   * @returns Array of execution entities.
   */
  async listExecutions(componentId: string, projectId?: string) {
    if (this.localServerUrl) {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
      const url = `${this.localServerUrl}/api/${PROCESS_PATH}/${componentId}/progress${qs}`;
      const response = await fetch(url);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(
          `Local server request failed: ${response.status} - ${text}`,
        );
      }
      return (await response.json()) as ExecutionEntity[];
    }
    return await this.#requestApi<ExecutionEntity[]>(
      'GET',
      `${PROCESS_PATH}/${componentId}/progress`,
      { query: { ...(projectId && { projectId }) } },
    );
  }

  /**
   * Gets details of a specific execution, including its messages.
   * @param executionId - The execution's unique identifier.
   * @returns The execution entity with progress and result info.
   */
  async getExecution(executionId: string) {
    if (this.localServerUrl) {
      const url = `${this.localServerUrl}/api/${PROCESS_PATH}/progress/${executionId}`;
      const response = await fetch(url);
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new Error(
          `Local server request failed: ${response.status} - ${text}`,
        );
      }
      return (await response.json()) as ExecutionEntity;
    }
    return await this.#requestApi<ExecutionEntity>(
      'GET',
      `${PROCESS_PATH}/progress/${executionId}`,
    );
  }

  /**
   * Subscribes to real-time execution progress via WebSocket.
   * The callback fires on each progress update until the execution completes.
   * @param executionId - The execution's unique identifier.
   * @param onUpdateCallback - Callback invoked on each progress/result event.
   */
  async onExecutionProgress(
    executionId: string,
    onUpdateCallback: (data: ExecutionSuscriptionReturnType) => void,
  ) {
    const wsUrl = this.localServerUrl ?? this.wsUrl;
    // The token rides the auth payload of the connect packet, not the URL.
    // WebSocket-only: the long-polling handshake makes several HTTP requests,
    // and behind the platform's load balancer (no session affinity) they can
    // land on different backend instances, which kills the session before it
    // upgrades. One WebSocket is one connection, so it cannot hop.
    const socket = await io(wsUrl, {
      auth: { accessToken: this.accessToken },
      transports: ['websocket'],
    });

    socket.on('connect', function () {
      socket.emit('executionSubscription', JSON.stringify({ executionId }));
      socket.on('execution', (data: ExecutionSuscriptionReturnType) => {
        onUpdateCallback(data);
      });
    });

    socket.on('connect_error', function (e: unknown) {
      console.log(e);
    });
  }

  // ─── Documents, History & Recipes ────────────────────────────────

  /**
   * A project's documents. Every document is a FOLDER holding its files plus
   * a `document.json` descriptor naming the document, its native form and its
   * renderable views. See `src/core/documents.ts` for the model and schema.
   */
  documents(projectId: string): ProjectDocuments {
    return new ProjectDocuments(this, projectId);
  }

  /**
   * A project's history of connected documents (authoring-tool models, CAD
   * drawings…): their version timelines and their change requests. See
   * `src/core/history.ts` — this surface is the only supported way to read
   * or write it; the storage underneath is private and will move.
   */
  history(projectId: string): ProjectHistory {
    return new ProjectHistory(this, projectId);
  }

  #recipes?: Recipes;

  /**
   * The recipe registry and runner: scripts that write change requests in a
   * native application's language. See `src/core/recipes.ts`.
   */
  get recipes(): Recipes {
    this.#recipes ??= new Recipes(this);
    return this.#recipes;
  }

  // ─── Hidden Files ────────────────────────────────────────────────

  /**
   * Creates a hidden file attached to a parent item (e.g., dependencies, assets).
   * @param file - The file to upload.
   * @param parentFileId - The parent item's unique identifier.
   * @param tag - Optional label to tell hidden files of the same parent apart;
   *   filter on it with {@link getHiddenFilesByParent}. Up to 50 characters:
   *   letters, digits and `:._-`, starting with a letter or digit.
   * @returns The hidden file ID.
   */
  async createHiddenFile(
    file: File | Blob,
    parentFileId: string,
    tag?: string,
  ) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('parentItemId', parentFileId);
    if (tag != null) formData.append('tag', tag);

    return await this.#requestApi<CreateHiddenItemResult>(
      'POST',
      `${ITEM_PATH}/${HIDDEN_PATH}`,
      {
        body: formData,
      },
    );
  }

  /**
   * Creates many hidden files attached to a parent item in a single request.
   * Use this instead of many `createHiddenFile` calls when uploading large sets
   * (e.g. 3D Tiles); upload in chunks of up to 100 files per call.
   * @param files - The files to upload.
   * @param parentFileId - The parent item's unique identifier.
   * @param tag - Optional label, as in {@link createHiddenFile}. One tag
   *   applies to every file in the batch.
   * @returns One result per uploaded file, in order, each with its hidden file ID.
   */
  async createHiddenFilesBatch(
    files: (File | Blob)[],
    parentFileId: string,
    tag?: string,
  ) {
    const formData = new FormData();
    for (const file of files) {
      formData.append('files', file);
    }
    formData.append('parentItemId', parentFileId);
    if (tag != null) formData.append('tag', tag);

    return await this.#requestApi<CreateHiddenItemsBatchResult>(
      'POST',
      `${ITEM_PATH}/${HIDDEN_PATH}/batch`,
      {
        body: formData,
      },
    );
  }

  /**
   * Deletes a hidden file by its ID.
   * @param hiddenId - The hidden file's unique identifier.
   */
  async deleteHiddenFile(hiddenId: string) {
    return await this.#requestApi<Item>(
      'DELETE',
      `${ITEM_PATH}/${HIDDEN_PATH}/${hiddenId}`,
    );
  }

  /**
   * Gets metadata for a hidden file.
   * @param hiddenId - The hidden file's unique identifier.
   */
  async getHiddenFile(hiddenId: string) {
    return await this.#requestApi<HiddenFileEntity>(
      'GET',
      `${ITEM_PATH}/${HIDDEN_PATH}/${hiddenId}`,
    );
  }

  /**
   * Downloads a hidden file's content. Returns the raw fetch Response.
   * @param hiddenId - The hidden file's unique identifier.
   */
  async downloadHiddenFile(hiddenId: string) {
    return await this.#requestFile(
      `${ITEM_PATH}/${HIDDEN_PATH}/${hiddenId}/download`,
    );
  }

  /**
   * Mints a short-lived presigned URL for a hidden file so the browser can
   * stream it directly from storage with native HTTP `Range` requests (e.g. a
   * point-cloud `octree.bin`), instead of proxying the whole object through the
   * API. Re-call to re-mint when the URL nears/passes `expiresAt`; coalesce
   * concurrent re-mints into a single in-flight call.
   *
   * The storage bucket's CORS must allow the `Range` request header and expose
   * `Content-Range`, `Accept-Ranges` and `Content-Length` for the ranged fetch
   * to succeed cross-origin.
   *
   * @param hiddenId - The hidden file's unique identifier.
   * @param expiresIn - Desired URL lifetime in seconds (60–3600). Defaults to
   *   900 (15 min) server-side; values are clamped to that range.
   * @returns `{ url, expiresAt }` — `url` is the presigned GET URL, `expiresAt`
   *   an ISO timestamp when it stops working.
   */
  async getHiddenFileSignedUrl(hiddenId: string, expiresIn?: number) {
    return await this.#requestApi<{ url: string; expiresAt: string }>(
      'GET',
      `${ITEM_PATH}/${HIDDEN_PATH}/${hiddenId}/signed-url`,
      { ...(expiresIn != null && { query: { expiresIn } }) },
    );
  }

  /**
   * Batch variant of {@link getHiddenFileSignedUrl}. Mints presigned URLs for
   * many hidden files in one request.
   *
   * This is the right call for tile-based viewers (splats, point clouds),
   * which mint a URL per piece as the camera moves. One request here replaces
   * up to {@link STORAGE_BATCH_MAX} single calls, which keeps a busy session
   * well under the per-endpoint rate limit.
   *
   * Inputs longer than {@link STORAGE_BATCH_MAX} are split into several
   * requests automatically. Entries come back in request order; a file that
   * is gone or not accessible carries an `error` instead of a `url`, so the
   * remaining tiles still load. Re-call to re-mint as `expiresAt` approaches.
   *
   * @param hiddenIds - The hidden files to sign.
   * @param expiresIn - Desired URL lifetime in seconds (60–3600). Defaults to
   *   900 (15 min) server-side; values are clamped to that range.
   */
  async getHiddenFileSignedUrlsBatch(
    hiddenIds: string[],
    expiresIn?: number,
  ): Promise<HiddenFileSignedUrlBatchEntry[]> {
    return await this.#requestBatches(
      hiddenIds,
      async (chunk) =>
        (
          await this.#requestApi<{ results: HiddenFileSignedUrlBatchEntry[] }>(
            'POST',
            `${ITEM_PATH}/${HIDDEN_PATH}/signed-url/batch`,
            {
              body: JSON.stringify({
                hiddenFileIds: chunk,
                ...(expiresIn != null && { expiresIn }),
              }),
              contentType: 'application/json',
            },
          )
        ).results,
    );
  }

  /**
   * Lists the hidden files attached to a parent item.
   * @param parentFileId - The parent item's unique identifier.
   * @param tag - Optional filter: only hidden files uploaded with this tag. A
   *   tagged listing comes back in creation order.
   * @returns Array of hidden file entities.
   */
  async getHiddenFilesByParent(parentFileId: string, tag?: string) {
    return await this.#requestApi<HiddenFileEntity[]>(
      'GET',
      `${ITEM_PATH}/${parentFileId}/${HIDDEN_PATH}`,
      { ...(tag != null && { query: { tag } }) },
    );
  }

  /**
   * Deletes all hidden files attached to a parent item.
   * @param parentFileId - The parent item's unique identifier.
   */
  async deleteHiddenFilesByParent(parentFileId: string) {
    return await this.#requestApi<Item[]>(
      'DELETE',
      `${ITEM_PATH}/${parentFileId}/${HIDDEN_PATH}`,
    );
  }

  // ─── Icons ───────────────────────────────────────────────────────

  /**
   * Uploads or replaces the icon for an item (app, component, or file).
   * Accepts PNG, WebP, or ICO images up to 512 KB.
   * @param itemId - The item's unique identifier.
   * @param icon - The icon image file (File in browsers, Blob in Node.js).
   * @returns The updated item with `iconFileId` and `iconMimeType` set.
   */
  async uploadItemIcon(itemId: string, icon: File | Blob) {
    const formData = new FormData();
    formData.append('icon', icon);
    return await this.#requestApi<Item>('PUT', `${ITEM_PATH}/${itemId}/icon`, {
      body: formData,
    });
  }

  /**
   * Downloads the icon for an item as a binary stream.
   * @param itemId - The item's unique identifier.
   * @returns The raw Response (use `.blob()`, `.arrayBuffer()`, or pipe the body).
   */
  async getItemIcon(itemId: string) {
    return await this.#requestFile(`${ITEM_PATH}/${itemId}/icon`);
  }

  /**
   * Removes the icon from an item.
   * @param itemId - The item's unique identifier.
   * @returns The updated item with icon fields removed.
   */
  async removeItemIcon(itemId: string) {
    return await this.#requestApi<Item>(
      'DELETE',
      `${ITEM_PATH}/${itemId}/icon`,
    );
  }

  // ─── General Item Operations ─────────────────────────────────────

  /**
   * Renames or moves an item (file, component, or app) without creating a new version.
   * @param itemId - The item's unique identifier.
   * @param params - New name and/or new folder ID.
   * @returns The updated item.
   */
  async updateItem(
    itemId: string,
    params: { name?: string; folderId?: string },
  ) {
    return await this.#requestApi<Item>('PUT', `${ITEM_PATH}/${itemId}`, {
      body: JSON.stringify(params),
      contentType: 'application/json',
    });
  }

  /**
   * Creates a new version of an item by uploading a new file.
   * For APP and TOOL types, `extraProps` is required by the backend.
   * @param itemId - The item's unique identifier.
   * @param file - The new file to upload.
   * @param versionTag - Version tag for the new version (e.g. "v2").
   * @param extraProps - Version-specific properties (required for APP/TOOL types).
   * @param metadata - Optional free-JSON metadata to store on the new version.
   * @returns The created version.
   */
  async createVersion(
    itemId: string,
    file: File | Blob,
    versionTag: string,
    extraProps?: object,
    metadata?: Metadata,
  ) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('versionTag', versionTag);
    extraProps && formData.append('extraProps', JSON.stringify(extraProps));
    const version = await this.#requestApi<ItemVersion>(
      'POST',
      `${ITEM_PATH}/${itemId}/version`,
      { body: formData },
    );
    // The platform takes no `metadata` with a new version (400, Planner 25-10): it is written after.
    if (metadata) await this.updateFileVersionMetadata(itemId, version?.tag ?? versionTag, metadata);
    return version;
  }

  /**
   * Lists versions of an item. Pass `archived: true` to fetch only archived
   * versions, `false` to fetch only active ones, or omit to receive both.
   * @param itemId - The item's unique identifier.
   * @param params - Optional `{ archived }` filter.
   * @returns Array of versions, sorted by creation date descending.
   */
  /**
   * The tag the next version of a file gets: `v1`, `v2`, `v3`… (Antonio, 20-10: «esas versiones de archivos
   * larguísimas hay que quitarlas: tiene que ser v1, v2, etc»). One more than the highest `v<n>` the file
   * has, and never less than its number of versions plus one, so a file that once got a timestamp tag
   * (`v-1792…`) still moves on to a short one. `v1` for a file that has no version yet (or no id).
   */
  async nextVersionTag(fileId?: string): Promise<string> {
    if (!fileId) return 'v1';
    let versions: { tag?: unknown; versionTag?: unknown }[] = [];
    try {
      versions = (await this.listVersions(fileId)) as typeof versions;
    } catch {
      return `v-${Date.now()}`; // unreadable: unique beats short, never a collision
    }
    return versionTagAfter(versions);
  }

  async listVersions(
    itemId: string,
    params: { archived?: boolean } = {},
  ): Promise<ItemVersion[]> {
    return await this.#requestApi<ItemVersion[]>(
      'GET',
      `${ITEM_PATH}/${encodeURIComponent(itemId)}/versions`,
      { query: params },
    );
  }

  /**
   * Batch variant of {@link listVersions}. Lists the versions of many items in
   * one request, which is what a file panel needs to render a whole page.
   *
   * The returned versions are the full records, metadata included, so a list
   * that only needs version metadata does not need
   * {@link getFileVersionMetadataBatch} on top.
   *
   * Inputs longer than {@link STORAGE_BATCH_MAX} are split into several
   * requests automatically. An item the caller cannot read carries an `error`
   * instead of `versions`.
   *
   * @param itemIds - The items whose versions to list.
   * @param params - Optional `{ archived }` filter, applied to every item.
   */
  async listVersionsBatch(
    itemIds: string[],
    params: { archived?: boolean } = {},
  ): Promise<ItemVersionsBatchEntry[]> {
    const { archived } = params;
    return await this.#requestBatches(
      itemIds,
      async (chunk) =>
        (
          await this.#requestApi<{ results: ItemVersionsBatchEntry[] }>(
            'POST',
            `${ITEM_PATH}/batch/versions`,
            {
              body: JSON.stringify({
                itemIds: chunk,
                ...(archived !== undefined && { archived }),
              }),
              contentType: 'application/json',
            },
          )
        ).results,
    );
  }

  /**
   * Archives a version of an item. Archived versions remain available via
   * `listVersions({ archived: true })` and can be recovered or permanently
   * deleted. Cleanup runs daily and removes archived versions older than the
   * platform retention period.
   * @param itemId - The item's unique identifier.
   * @param versionTag - The version's tag (e.g. "v2").
   * @returns The archived version.
   */
  async archiveVersion(itemId: string, versionTag: string) {
    return await this.#requestApi<ItemVersion>(
      'PUT',
      `${ITEM_PATH}/${encodeURIComponent(itemId)}/version/${encodeURIComponent(versionTag)}/archive`,
    );
  }

  /**
   * Recovers a previously archived version, restoring it to the active list.
   * @param itemId - The item's unique identifier.
   * @param versionTag - The version's tag (e.g. "v2").
   * @returns The recovered version.
   */
  async recoverVersion(itemId: string, versionTag: string) {
    return await this.#requestApi<ItemVersion>(
      'PUT',
      `${ITEM_PATH}/${encodeURIComponent(itemId)}/version/${encodeURIComponent(versionTag)}/recover`,
    );
  }

  /**
   * Permanently deletes a version, including its file in object storage.
   * The version must be archived first; otherwise the call is rejected.
   * @param itemId - The item's unique identifier.
   * @param versionTag - The version's tag (e.g. "v2").
   */
  async deleteVersion(itemId: string, versionTag: string) {
    return await this.#requestApi<{ success: boolean }>(
      'DELETE',
      `${ITEM_PATH}/${encodeURIComponent(itemId)}/version/${encodeURIComponent(versionTag)}`,
    );
  }

  // Project-scoped listings happen via the main list methods — e.g.
  // `listFiles({ projectId })`, `listFolders({ projectId })`,
  // `listApps({ projectId })`, `listComponents({ projectId })`. Those call
  // `GET /item?projectId=...` / `/item/folder?projectId=...`, which accept
  // both API tokens and JWT and apply per-entity permission filtering on
  // the server.
  //
  // Methods that hit the JWT-only `/project/:id/*` and
  // `/project/permissions/check*` routes (getProject, getProjectData,
  // checkPermission, checkPermissionBatch) live on `PlatformClient` — they
  // cannot be called with an access token.

  // ─── Private Helpers ─────────────────────────────────────────────

  /**
   * Splits `inputs` into chunks the API accepts and concatenates the results,
   * so callers never have to think about the batch ceiling. Chunks go out
   * together; an empty input skips the network entirely, since the API
   * rejects an empty batch.
   */
  async #requestBatches<TInput, TEntry>(
    inputs: TInput[],
    requestChunk: (chunk: TInput[]) => Promise<TEntry[]>,
  ): Promise<TEntry[]> {
    if (!inputs.length) return [];

    const chunks: TInput[][] = [];
    for (let start = 0; start < inputs.length; start += STORAGE_BATCH_MAX) {
      chunks.push(inputs.slice(start, start + STORAGE_BATCH_MAX));
    }

    const responses = await Promise.all(chunks.map(requestChunk));
    return responses.flat();
  }

  async #downloadItem(itemId: string, params?: DownloadItemFileParams) {
    const { versionTag, withDraft } = params || {};
    const query = {
      ...(versionTag && { versionTag }),
      ...(withDraft && { withDraft }),
    };
    // 🔴 A LARGE FILE COMES FROM STORAGE, NOT THROUGH THE API (cost audit 26-11): asked with `redirect=storage`, the platform
    // answers a file of 1 MB or more with a redirect to a signed storage URL, which fetch follows. A platform from before ignores
    // it. A redirect that does not end well (a browser that keeps the token on it, a network that refuses it) is asked again
    // the old way, through the API.
    let response: Response | null = null;
    try {
      response = await this.#requestFile(`${ITEM_PATH}/${itemId}/download`, {
        query: { ...query, redirect: 'storage' },
      });
      if (response.redirected && !response.ok) response = null;
    } catch {
      response = null;
    }
    response ??= await this.#requestFile(`${ITEM_PATH}/${itemId}/download`, {
      query,
    });
    // 🔴 A REFUSED OR FAILED READ IS AN ERROR, NEVER THE FILE (23-10, DEV's rate limit): the body of a 429 was read
    // as the file asked for, by every reader that did not check (descriptors, histories, the stores that read, change
    // and write back), so a document vanished from its list, a coordination set was made again, and a history could
    // be written over from nothing. A 404 is still answered: some ask whether a file is there.
    if (response.status === 429 || response.status >= 500) {
      throw new Error(`Downloading ${itemId} answered ${response.status}${response.status === 429 ? ' (rate limited)' : ''}`);
    }
    return response;
  }

  async #createItem<T = Item, P extends object = object>(
    fileData: CreateItemProps,
    itemType: ItemType,
    extraProps?: P,
  ) {
    const { name, versionTag, parentFolderId, projectId, file, metadata } =
      fileData;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('name', name);
    formData.append('versionTag', versionTag);
    formData.append('itemType', itemType);
    parentFolderId && formData.append('folderId', parentFolderId);
    projectId && formData.append('projectId', projectId);

    extraProps && formData.append('extraProps', JSON.stringify(extraProps));
    metadata && formData.append('metadata', JSON.stringify(metadata));
    return await this.#requestApi<CreateItemResponse<T>>('POST', ITEM_PATH, {
      body: formData,
    });
  }

  async #updateItem<T = Item, P extends object = object>(
    itemId: string,
    fileData: UpdateItemProps,
    extraProps?: P,
  ): Promise<UpdateItemResponse<T>> {
    const { name, versionTag, parentFolderId, file, metadata } = fileData;

    let item: T | undefined;
    let version: ItemVersion | undefined;

    if (file) {
      const formData = new FormData();
      formData.append('file', file);
      versionTag && formData.append('versionTag', versionTag);
      extraProps && formData.append('extraProps', JSON.stringify(extraProps));
      version = await this.#requestApi<ItemVersion>(
        'POST',
        `${ITEM_PATH}/${itemId}/version`,
        {
          body: formData,
        },
      );
      // The platform takes no `metadata` with a new version (400, Planner 25-10): it is written after.
      const tag = version?.tag ?? versionTag;
      if (metadata && tag) await this.updateFileVersionMetadata(itemId, tag, metadata);
    }

    if (name || parentFolderId) {
      const body: UpdateItemDto = {
        ...(name && { name }),
        ...(parentFolderId && { folderId: parentFolderId }),
      };

      const parsedBody = JSON.stringify(body);

      item = await this.#requestApi<T>('PUT', `${ITEM_PATH}/${itemId}`, {
        body: parsedBody,
        contentType: 'application/json',
      });
    }

    return { item, version };
  }

  async #getItem<T = Item>(itemId: string, props?: GetItemProps) {
    const { showVersions = false } = props || {};
    return await this.#requestApi<ItemWithVersions<T>>(
      'GET',
      `${ITEM_PATH}/${itemId}`,
      {
        query: { showVersions },
      },
    );
  }

  #cleanData(data?: object) {
    return (
      data &&
      Object.entries(data)
        .filter(([, value]) => value !== undefined)
        .reduce(
          (obj, [key, value]) => {
            obj[key as string] = value;
            return obj;
          },
          {} as { [key: string]: unknown },
        )
    );
  }
}
