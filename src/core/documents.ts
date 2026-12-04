/**
 * Documents: the platform's unit of content.
 *
 * EVERY DOCUMENT IS A FOLDER. A "file" a person sees in the CDE — a PDF, a
 * native authoring-tool model, a point cloud — is stored as a folder holding one or more
 * actual files, plus a small descriptor (`document.json`) that says which file
 * is the document's NATIVE form and which files are its VIEWS (the
 * representations a viewer can render). The folder is an internal storage
 * detail: interfaces present the document as a single row and apply move,
 * rename, delete and permissions to the whole folder.
 *
 * READY TO VISUALIZE is the only rule a viewer needs: a document is viewable
 * when its descriptor lists a view in a format the viewer can render. There
 * is no "derived file" or "linked file" concept — a format that cannot be
 * rendered directly gets PROCESSED, and the processor's last act is
 * {@link ProjectDocuments.addView}. A document whose native format views
 * itself (a PDF, an IFC a viewer renders directly) lists the SAME fileId as
 * both `native` and a view; nothing is deduced from extensions.
 *
 * Plain files still exist: anything uploaded outside this shape simply has no
 * descriptor ({@link ProjectDocuments.descriptor} returns null) and is more
 * limited — interfaces may offer to convert it into a document.
 */
import type { EngineServicesClient } from './client';
import { versionTagAfter } from './client';
// (Used inside methods only, so the cycle with history.ts, which imports this module, is harmless.)
import { ProjectHistory } from './history';

/** One renderable representation of a document. */
export interface DocumentView {
  /** The view file's item id — ids survive renames, names do not. */
  fileId: string;
  /** Lowercase format name: 'frag', 'ifc', 'potree', 'pdf', 'tostrm'… */
  format: string;
  /**
   * A view stored as a HIDDEN file of `fileId`'s item, read by pieces with
   * `getHiddenFileSignedUrl`: a streamed model's TOSTRM1 bundle hangs from
   * its .frag (`format: 'tostrm'`).
   */
  hiddenId?: string;
  /**
   * The version of `fileId` the view was made from. A view whose versionTag
   * is not the file's current one is stale: open another view, or remake it.
   */
  versionTag?: string;
}

/**
 * What a document IS, for a person: the first thing every documents menu
 * shows, and what it filters by — each app lists only the types it works
 * with (Antonio, 21-10: «que pueda ser cualquier cosa es confuso»). The
 * format stays a property of the document's files; it is not its type.
 */
export type DocumentType = 'bim' | 'drawings' | 'reality' | 'coordination' | 'generic';

/** Every document type, with the words and the icon every app shows for it. */
export const DOCUMENT_TYPES: Record<
  DocumentType,
  { label: string; icon: string }
> = {
  bim: { label: 'BIM model', icon: 'tabler:building' },
  // «Drawing set» (Antonio 25-10; was «Drawings», and «plan set» in the Planner). The key stays 'drawings'.
  drawings: { label: 'Drawing set', icon: 'tabler:layout-board' },
  reality: { label: 'Reality capture', icon: 'tabler:3d-cube-sphere' },
  // 🔴 The project's coordination record (Antonio, 22-10: «los topics sean su propio documento… no pertenecen a
  // ningún modelo, pueden hablar de varios a la vez»): its topics, as a BCF, with a history of their own. Named as a thing,
  // as a drawing set is («Coordination set», Antonio 22-10).
  coordination: { label: 'Coordination set', icon: 'tabler:messages' },
  generic: { label: 'Generic', icon: 'tabler:file' },
};

/**
 * The type a document without one written is read as, from its formats:
 * documents made before types existed. A document's written type always wins.
 */
const TYPE_OF_FORMAT: Record<string, DocumentType> = {
  rvt: 'bim',
  rfa: 'bim',
  ifc: 'bim',
  frag: 'bim',
  tostrm: 'bim',
  '3dm': 'bim',
  nwd: 'bim',
  dgn: 'bim',
  dwg: 'drawings',
  dxf: 'drawings',
  las: 'reality',
  laz: 'reality',
  e57: 'reality',
  ply: 'reality',
  potree: 'reality',
  splat: 'reality',
  spz: 'reality',
  ksplat: 'reality',
  bcf: 'coordination',
  bcfzip: 'coordination',
};

/** A document's type: the one written in it, else the one its formats say. */
export function documentTypeOf(
  descriptor: Pick<DocumentDescriptor, 'type' | 'native' | 'views'>,
): DocumentType {
  if (descriptor.type && descriptor.type in DOCUMENT_TYPES) {
    return descriptor.type;
  }
  const formats = [
    descriptor.native?.format,
    ...descriptor.views.map((v) => v.format),
  ];
  for (const format of formats) {
    const type = format ? TYPE_OF_FORMAT[format.toLowerCase()] : undefined;
    if (type) return type;
  }
  return 'generic';
}

/** The wire shape of `document.json`, schema `thatopen/document@1`. */
export interface DocumentDescriptor {
  schema: typeof DOCUMENT_SCHEMA;
  /** The document's own name — what a row shows. Not any file's name. */
  name: string;
  /**
   * What the document is ({@link DocumentType}). Written by whoever makes the
   * document; one without it is read by {@link documentTypeOf}.
   */
  type?: DocumentType;
  /**
   * The native form, when the document has one (a .rvt, a .3dm). A document
   * born on the platform (a loose .frag) may not.
   */
  native?: { fileId: string; format: string };
  /** The renderable representations, in no particular order. */
  views: DocumentView[];
  /** The document this one is made from, when it is made from another (a drawing set's PDF). */
  source?: { folderId: string };
}

export const DOCUMENT_SCHEMA = 'thatopen/document@1';
export const DOCUMENT_FILE = 'document.json';

/**
 * Formats whose native file IS its own definitive view (the PDF rule): when
 * {@link ProjectDocuments.fromFile} converts one, the same fileId is written
 * as `native` and as `views[0]`. Deliberately NOT here: 'ifc' — its proper 3D
 * view is the processed frag, so a converted IFC without one shows "Process"
 * instead of opening a worse view.
 */
export const SELF_VIEWING_FORMATS = [
  'pdf',
  'txt',
  'md',
  'json',
  'csv',
  'tsv',
  'frag',
];

/** One listed document: the folder, and what its descriptor says. */
export interface DocumentInfo {
  /** The document folder's item id — the id interfaces know the document by. */
  folderId: string;
  descriptor: DocumentDescriptor;
}


function idOf(item: { _id?: unknown; id?: unknown }): string {
  return String(item._id ?? item.id ?? '');
}

/**
 * Documents of one project. Get it from {@link EngineServicesClient.documents}.
 * Every method takes the document's FOLDER id — the id interfaces know the
 * document by.
 */
/** The descriptors read, by their file: kept while the file's last change is the same (see `#readDescriptor`). */
const descriptorReads = new Map<
  string,
  {
    stamp: string;
    value: Promise<DocumentDescriptor | null>;
    /** A copy taken when it was read: what that version says, whatever a caller does to `value` after. */
    pristine: Promise<DocumentDescriptor | null>;
    said: Promise<string | null>;
  }
>();

/** A plain value with every object's keys in a stable order. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value && typeof value === 'object'
      ? Object.fromEntries(
          Object.keys(value as object)
            .sort()
            .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
        )
      : value;

/** Whether two plain values say the same, whatever the order of their keys. */
const sameValue = (a: unknown, b: unknown) => JSON.stringify(sorted(a ?? null)) === JSON.stringify(sorted(b ?? null));

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * A descriptor as one string that only changes when what it says changes: keys in a stable order and views in a stable
 * order (they are in no particular order), read as any reader reads it (`normalize`). Two descriptors that say the same
 * give the same string, whoever wrote them and in whatever order.
 */
export function descriptorSays(descriptor: unknown): string | null {
  let plain: unknown;
  try {
    plain = JSON.parse(JSON.stringify(descriptor ?? null));
  } catch {
    return null;
  }
  const read = normalize(plain);
  if (!read) return null;
  const views = read.views.map((view) => JSON.stringify(sorted(view))).sort();
  return JSON.stringify(sorted({ ...read, views: [] })) + views.join('\n');
}

/**
 * 🔴 ONE DESCRIPTOR PER FOLDER, THE SAME ONE FOR EVERY READER (04-12, DEV: 8 folders of a project with TWO `document.json`,
 * made in the same millisecond by two first writes at once; each reader took whichever its listing gave first, and one
 * app showed the document without its views). The live `document.json` files of a folder, the FIRST one is the
 * document's: the smallest id (ids grow with time: the oldest, the one the listings give first and every later write
 * went to). Every reader and writer, in every app, picks it the same way; the others only add what it lacks
 * ({@link mergeDescriptors}).
 */
export function descriptorFilesInOrder<T>(items: readonly T[]): T[] {
  const id = (item: T) => idOf(item as never);
  return items
    .filter((item) => {
      const it = item as { name?: unknown; archived?: unknown };
      return String(it.name ?? '') === DOCUMENT_FILE && !it.archived;
    })
    .sort((a, b) => (id(a) < id(b) ? -1 : id(a) > id(b) ? 1 : 0));
}

/**
 * The document a folder with more than one descriptor says: the first one ({@link descriptorFilesInOrder}) as it is,
 * plus what only the others say: a view of a format it has none of, a field it does not have. Never a field or a view
 * of the first one replaced. With no others, the first one itself.
 */
export function mergeDescriptors(first: DocumentDescriptor, ...others: DocumentDescriptor[]): DocumentDescriptor {
  if (!others.length) return first;
  const merged: DocumentDescriptor = { ...first, views: [...first.views] };
  const fields = merged as unknown as Record<string, unknown>;
  for (const other of others) {
    for (const [key, value] of Object.entries(other)) {
      if (key !== 'views' && fields[key] === undefined && value !== undefined) fields[key] = value;
    }
    for (const view of other.views ?? []) {
      if (!merged.views.some((v) => v.format === view.format)) merged.views.push(view);
    }
  }
  return merged;
}

/**
 * 🔴 A WRITE THAT MET ANOTHER'S IS SAID AGAIN OVER WHAT IS THERE NOW, NEVER OVER IT (04-12, DEV: five writers adding a
 * view each to the same document at once, three or four answered 409 on the version tag and lost their view; of the
 * ones that went through, one undid the other's). `mine` is what a writer wants, made from `base` (what it read);
 * `current` is what the document says now. What the writer changed from `base` is applied to `current`: a field it
 * changed, a view of a format it added, changed or removed (views go by format, one per format). Everything else is
 * `current`'s: another writer's view is never dropped, and one the writer removed that the other changed meanwhile
 * stays. Without `base` (unreadable), `mine`'s fields and views are laid over `current`, nothing removed.
 */
export function rebaseDescriptor(
  mine: DocumentDescriptor,
  base: DocumentDescriptor | null | undefined,
  current: DocumentDescriptor | null | undefined,
): DocumentDescriptor {
  if (!current) return mine;
  const fields: Record<string, unknown> = { ...current };
  const own = mine as unknown as Record<string, unknown>;
  const before = (base ?? {}) as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(own), ...Object.keys(before)])) {
    if (key === 'views' || key === 'schema') continue;
    if (base ? sameValue(own[key], before[key]) : own[key] === undefined) continue;
    if (own[key] === undefined) delete fields[key];
    else fields[key] = own[key];
  }
  const byFormat = (views: readonly DocumentView[] | undefined) => {
    const found = new Map<string, DocumentView>();
    for (const view of views ?? []) if (!found.has(view.format)) found.set(view.format, view);
    return found;
  };
  const mineViews = byFormat(mine.views);
  const baseViews = byFormat(base?.views);
  const currentViews = byFormat(current.views);
  const views: DocumentView[] = [];
  for (const format of new Set([...currentViews.keys(), ...mineViews.keys()])) {
    const m = mineViews.get(format);
    const b = baseViews.get(format);
    const c = currentViews.get(format);
    const taken =
      base && sameValue(m, b)
        ? c // (not the writer's change: what is there now, even none)
        : m ?? (base && sameValue(c, b) ? undefined : c); // (removed by the writer: unless another changed it meanwhile)
    if (taken) views.push(taken);
  }
  return { ...(fields as unknown as DocumentDescriptor), schema: DOCUMENT_SCHEMA, views };
}

/** The `document.json` moved on since it was listed: another writer's version came first. Treated as the platform's 409. */
class DescriptorMovedOn extends Error {
  readonly status = 409;
  constructor() {
    super('The document.json has a newer version than the one read');
  }
}

/** A write that met another writer's: the platform's 409 on the version tag (`Duplicated entry`), or {@link DescriptorMovedOn}. */
const metAnotherWrite = (error: unknown) => (error as { status?: unknown } | null)?.status === 409;

/** The tags of the versions a listing gives of a file, the archived ones aside. */
const liveTagsOf = (versions: unknown): string[] | undefined =>
  Array.isArray(versions)
    ? (versions as { tag?: unknown; versionTag?: unknown; archived?: unknown }[])
        .filter((one) => !one.archived)
        .map((one) => String(one.tag ?? one.versionTag ?? ''))
    : undefined;

/** The tags of `now` that are not among `known`, counted (a tag twice where it was once is one more). */
const notAmong = (now: readonly string[], known: readonly string[]): string[] => {
  const left = new Map<string, number>();
  for (const tag of known) left.set(tag, (left.get(tag) ?? 0) + 1);
  return now.filter((tag) => {
    const n = left.get(tag) ?? 0;
    if (n > 0) left.set(tag, n - 1);
    return n === 0;
  });
};

/**
 * One entry per folder from descriptors read one per `document.json`: a folder with several gives what they say
 * together ({@link mergeDescriptors}, the smallest file id first), where its first one was listed.
 */
function oneByFolder(found: readonly (DocumentInfo & { fileId: string })[]): DocumentInfo[] {
  const byFolder = new Map<string, (DocumentInfo & { fileId: string })[]>();
  for (const one of found) byFolder.set(one.folderId, [...(byFolder.get(one.folderId) ?? []), one]);
  return [...byFolder.entries()].map(([folderId, all]) => {
    if (all.length === 1) return { folderId, descriptor: all[0].descriptor };
    const [first, ...others] = descriptorFilesInOrder(
      all.map((one) => ({ _id: one.fileId, name: DOCUMENT_FILE, descriptor: one.descriptor })),
    ).map((one) => one.descriptor);
    return { folderId, descriptor: mergeDescriptors(first, ...others) };
  });
}

/**
 * A kept read: a copy of it and what it says (`descriptorSays`), both taken when it was read, before any caller could
 * change the object it gives.
 */
const keptOf = (stamp: string, value: Promise<DocumentDescriptor | null>) => {
  const pristine = value.then((descriptor) => (descriptor ? (JSON.parse(JSON.stringify(descriptor)) as DocumentDescriptor) : null));
  const said = pristine.then((descriptor) => (descriptor ? descriptorSays(descriptor) : null));
  pristine.catch(() => undefined);
  said.catch(() => undefined);
  return { stamp, value, pristine, said };
};

/** The platform answered that it has no `GET /item/documents`: not asked again in this page. */
let descriptorsRouteMissing = false;

/**
 * Which version a listed file is at, as its listing says: what tells a kept read from a stale one. Its newest
 * non-archived version's tag (the item's `updatedAt` does not move when a version is added, measured on DEV, 23-10):
 * the same whether the listing brought every version or only that one (`listFiles`, 04-12).
 */
export const stampOf = (item: unknown): string | undefined => {
  const it = item as { versions?: { tag?: string; createdAt?: string; archived?: unknown }[]; versionTag?: unknown };
  const all = [...(it.versions ?? [])].sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  const newest = all.find((one) => !one.archived) ?? all[0];
  const stamp = newest?.tag ?? it.versionTag;
  return stamp === undefined || stamp === null ? undefined : String(stamp);
};

/** A folder's `document.json` as listed: its id, its newest version, its versions' tags; and any other a race left. */
interface DescriptorFile {
  id: string;
  stamp?: string;
  tags?: string[];
  others: { id: string; stamp?: string }[];
}

export class ProjectDocuments {
  constructor(
    private readonly client: EngineServicesClient,
    readonly projectId: string,
  ) {}

  /**
   * Every document of the project: the folders that carry a descriptor.
   * Plain folders and loose files simply do not appear. `types` keeps only
   * the documents of those types ({@link documentTypeOf}): what an app's
   * documents menu asks for. One folder listing
   * for the project plus one file listing and one descriptor download per
   * folder, fetched in parallel — the storage offers nothing cheaper yet.
   */
  async list(options?: { types?: DocumentType[] }): Promise<DocumentInfo[]> {
    const all = await this.#listAll();
    const types = options?.types;
    if (!types?.length) return all;
    return all.filter((d) => types.includes(documentTypeOf(d.descriptor)));
  }

  async #listAll(): Promise<DocumentInfo[]> {
    // ONE REQUEST WHEN THE PLATFORM CAN: it reads every descriptor itself
    // (`GET /item/documents`, 23-10). Reading them here was one download per
    // document, 16 of the CDE's 37 requests at start.
    const all = await this.#listAllAtOnce();
    if (all) return all;
    // ONE listing of the project's files finds every descriptor, and each
    // says its folder. Listing each folder's files instead was one request
    // per folder, and the panels of one Coordinator load asked several
    // times: past the platform's 100 a minute with ~30 documents (429s, 13-10).
    const files = await this.client.listFiles({ projectId: this.projectId });
    const descriptors = files.filter((item) => descriptorFilesInOrder([item]).length > 0);
    const found = await Promise.all(
      descriptors.map(async (item) => {
        const where = item as { folderId?: unknown; parentFolderId?: unknown };
        const folderId = String(where.folderId ?? where.parentFolderId ?? '');
        if (!folderId) return null;
        const fileId = idOf(item as never);
        const descriptor = await this.#readDescriptor(fileId, stampOf(item));
        return descriptor ? { folderId, fileId, descriptor } : null;
      }),
    );
    return oneByFolder(found.filter((d) => d !== null));
  }

  /**
   * Converts a loose file into a document: creates the document folder next
   * to the file, moves the file inside (moving preserves its id), and writes
   * the descriptor with the file as `native` — and as `views[0]` too when its
   * format views itself ({@link SELF_VIEWING_FORMATS}; override per call with
   * `selfView`).
   *
   * A file that carries a processed derivative (the old `derivedFileId` link
   * in its version metadata — an IFC's frag, a LAS's potree) brings it along:
   * the derivative moves into the same folder and becomes a view, so the
   * document is born ready to visualize and the link concept retires.
   */
  async fromFile(
    fileId: string,
    options?: {
      name?: string;
      selfView?: boolean;
      author?: string;
      /** What the document is; read from its formats when not said. */
      type?: DocumentType;
    },
  ): Promise<DocumentInfo> {
    const item = await this.client.getFile(fileId);
    const fileName = String(item.name ?? '');
    const format = formatOf(fileName, item.fileExtension);
    const wanted =
      options?.name ?? fileName.replace(/\.[^.]+$/, '') ?? fileName;

    // 🔴 ONE NAME, ONE DOCUMENT IN THE PROJECT (3-11, as other CDEs do): two «Structural» documents broke the clash
    // query, `openNamed` and the changed-model notice, each app taking a different one. A name another document already
    // has gets « (2)», « (3)»… And never into another document's folder: the platform answers a folder of a name that is
    // already there with that folder, and a second upload went into it and overwrote its descriptor.
    const taken = new Set(
      (await this.list().catch(() => [])).map((d) => String(d.descriptor.name ?? '').toLowerCase()),
    );
    const parentId = item.folderId ? String(item.folderId) : undefined;
    let name = wanted;
    let folderId = '';
    for (let n = 1; n < 100; n++) {
      name = n === 1 ? wanted : `${wanted} (${n})`;
      if (taken.has(name.toLowerCase())) continue;
      const folder = await this.client.createFolder(name, parentId, this.projectId);
      folderId = idOf(folder as never);
      if (!(await this.#descriptorFile(folderId))) break;
    }
    await this.client.updateFile(fileId, { parentFolderId: folderId });

    const views: DocumentView[] = [];
    const derivedId = await this.#derivedFileId(item);
    if (derivedId) {
      try {
        const derived = await this.client.getFile(derivedId);
        await this.client.updateFile(derivedId, { parentFolderId: folderId });
        views.push({
          fileId: derivedId,
          format: formatOf(String(derived.name ?? ''), derived.fileExtension),
        });
      } catch {
        // A dangling link names a file that no longer exists; the document is
        // still valid, just not visualizable until somebody processes it.
      }
    }
    const selfViews = options?.selfView ?? SELF_VIEWING_FORMATS.includes(format);
    if (selfViews) views.push({ fileId, format });

    const descriptor: DocumentDescriptor = {
      schema: DOCUMENT_SCHEMA,
      name,
      native: { fileId, format },
      views,
    };
    descriptor.type = options?.type ?? documentTypeOf(descriptor);
    await this.setDescriptor(folderId, descriptor);
    // 🔴 THE HISTORY IS EXPLICIT AND STARTS HERE (Antonio, 18-10): a document made from a file is
    // born with one step, «uploaded to the platform», naming the file. Not derived later from the
    // file's versions: what happened is written when it happens.
    await this.recordUpload(folderId, { fileId, name: fileName, format }, options?.author ?? String(item.createdBy ?? ''));
    return { folderId, descriptor };
  }

  /**
   * Writes the step «uploaded to the platform» in a document's history: the first step of a
   * document made from a file ({@link fromFile} does it), and the step of each new version of the
   * file uploaded later. `author` is who uploaded it (a name, or the platform user id).
   */
  async recordUpload(
    folderId: string,
    file: { fileId: string; name: string; format?: string; versionTag?: string },
    author: string,
  ): Promise<void> {
    const doc = new ProjectHistory(this.client, this.projectId).document(folderId);
    const first = (await doc.timeline({ changes: false })).length === 0;
    await doc.sync({
      author: author || 'unknown',
      source: 'platform',
      kind: 'upload',
      message: first ? 'Uploaded to the platform' : 'New version uploaded',
      file: { ...file, format: file.format ?? formatOf(file.name, undefined) },
      changes: [],
    });
  }

  /**
   * The document's descriptor, read and validated, or null when the folder
   * has none yet (an old folder, or a plain folder that is not a document).
   */
  async descriptor(folderId: string): Promise<DocumentDescriptor | null> {
    const file = await this.#descriptorFile(folderId);
    if (!file) return null;
    const first = this.#readDescriptor(file.id, file.stamp);
    if (!file.others.length) return first;
    // (A folder with more than one: what they say together, the first one's first; see `descriptorFilesInOrder`.)
    const all = await Promise.all([first, ...file.others.map((other) => this.#readDescriptor(other.id, other.stamp))]);
    const [one, ...rest] = all.filter((d): d is DocumentDescriptor => d !== null);
    return one ? mergeDescriptors(one, ...rest) : null;
  }

  /**
   * Every descriptor from the platform in one request, or null when the
   * platform has no such route (one from before it: 404, or 400 taking
   * `documents` for an item id) and they are read one by one. Asked once per
   * page: a platform without it is not asked again. A 429 or a 5xx is an
   * error, never "no documents" (23-10).
   */
  async #listAllAtOnce(): Promise<DocumentInfo[] | null> {
    if (descriptorsRouteMissing) return null;
    let answer: Awaited<ReturnType<EngineServicesClient['listDocumentDescriptors']>>;
    try {
      answer = await this.client.listDocumentDescriptors(this.projectId);
    } catch (error) {
      const status = (error as { status?: number }).status;
      if (status === 404 || status === 400 || status === 405) {
        descriptorsRouteMissing = true;
        return null;
      }
      throw error;
    }
    const found: (DocumentInfo & { fileId: string })[] = [];
    for (const one of answer?.documents ?? []) {
      const descriptor = normalize(one.descriptor);
      if (!descriptor || !one.folderId) continue;
      // Kept by its version, as a download would be: a later read one by one needs no request.
      if (one.fileId && one.versionTag) {
        descriptorReads.set(one.fileId, keptOf(one.versionTag, Promise.resolve(descriptor)));
      }
      found.push({ folderId: String(one.folderId), fileId: String(one.fileId ?? ''), descriptor });
    }
    return oneByFolder(found);
  }

  /**
   * 🔴 EACH DESCRIPTOR READ ONCE A VERSION (Antonio 23-10: the calls «siempre lo mínimo posible»): kept by its file and
   * the moment its listing says it last changed, for every list and panel of the page (the Coordinator's start read
   * the same 16 four times). Written here, it is forgotten.
   */
  #readDescriptor(fileId: string, stamp?: string): Promise<DocumentDescriptor | null> {
    const kept = stamp ? descriptorReads.get(fileId) : undefined;
    if (kept && kept.stamp === stamp) return kept.value;
    const value = this.#downloadDescriptor(fileId);
    if (stamp) {
      descriptorReads.set(fileId, keptOf(stamp, value));
      value.catch(() => {
        if (descriptorReads.get(fileId)?.value === value) descriptorReads.delete(fileId);
      });
    }
    return value;
  }

  async #downloadDescriptor(fileId: string): Promise<DocumentDescriptor | null> {
    const response = await this.client.downloadFile(fileId);
    // 🔴 A FAILED READ IS AN ERROR, NEVER «NO DESCRIPTOR» (23-10, DEV's rate limit): a 429 made every document vanish
    // from the lists, and a coordination set none was listed for was made again.
    if (!response.ok) throw new Error(`Reading a document's descriptor answered ${response.status}`);
    const text = await response.text();
    if (!text.trim()) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return null;
    }
    return normalize(parsed);
  }

  /**
   * The first view whose format appears in `formats` — searched in the ORDER
   * OF THE LIST, so the caller's preference wins (ask `['frag', 'ifc']` and a
   * document carrying both answers the frag). Null when none matches: that is
   * where an interface offers "Process".
   */
  async view(
    folderId: string,
    formats: string[],
  ): Promise<DocumentView | null> {
    const descriptor = await this.descriptor(folderId);
    if (!descriptor) return null;
    for (const format of formats) {
      const match = descriptor.views.find((v) => v.format === format);
      if (match) return match;
    }
    return null;
  }

  /**
   * Registers a renderable representation — a processor's last act. One view
   * per format: an existing view of the same format is replaced (a re-run
   * processor updates, it does not accumulate). The descriptor must exist;
   * create it first with {@link setDescriptor}.
   */
  async addView(folderId: string, view: DocumentView): Promise<void> {
    // (Replaced where it was: the same view added again says the same, and nothing is written. Made again over what the
    // document says now when another writer's version came first: `#change`.)
    await this.#change(folderId, (descriptor) => {
      const at = descriptor.views.findIndex((v) => v.format === view.format);
      const views =
        at < 0
          ? [...descriptor.views, view]
          : descriptor.views
              .map((v, i) => (i === at ? view : v))
              .filter((v, i) => i === at || v.format !== view.format);
      return { ...descriptor, views };
    });
  }

  /** Says what a document is: writes its {@link DocumentType}. */
  async setType(folderId: string, type: DocumentType): Promise<void> {
    await this.#change(folderId, (descriptor) => ({ ...descriptor, type }));
  }

  /**
   * Changes a document's descriptor: `change` gets what it says now and gives what it should say. Written only when that
   * says something else; when another writer's version comes first, `change` is made again of what is there then (a
   * few times, waiting a little more each time), so neither write is lost. What a read → change → {@link setDescriptor}
   * should be when the read may be old: `setDescriptor` takes its change from the version newest when it is called.
   */
  async updateDescriptor(
    folderId: string,
    change: (current: DocumentDescriptor) => DocumentDescriptor,
  ): Promise<void> {
    await this.#change(folderId, (current) => change(current));
  }

  /**
   * How a write that met another writer's (`rebaseDescriptor`) is tried again: this many times in all, waiting
   * `waitMs`, doubled each time (2 s at most), with jitter (two writers waiting the same would meet again). A write is
   * looked at again `settleMs` after it is done (see `#change`).
   */
  static writeRetry = { tries: 8, waitMs: 150, settleMs: 300 };

  /**
   * 🔴 EVERY UPDATE OF A `document.json` SURVIVES ANOTHER AT ONCE (04-12, DEV: 3–4 of 5 writers at once lost their view
   * to a 409 on the version tag, and one that went through undid another's). Reads what the document says now (`file`
   * and `read` as already listed and read, the first time), makes `change` of it and writes it as the next version, only
   * if it says something else. The version is written only over the one read: the versions are listed again right
   * before (one moved on: met) and the tag is the next of those (another writing it first: the platform's 409). Met,
   * it waits, reads again and makes `change` of what is there now.
   */
  async #change(
    folderId: string,
    change: (current: DocumentDescriptor, attempt: number) => DocumentDescriptor,
    first?: { file: DescriptorFile; read: DocumentDescriptor },
  ): Promise<void> {
    const { tries, waitMs, settleMs } = ProjectDocuments.writeRetry;
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms * (0.5 + Math.random())));
    for (let attempt = 1; ; attempt++) {
      const file = attempt === 1 && first ? first.file : await this.#descriptorFile(folderId);
      // (Read again, not kept: after a meeting the kept read of a tag may be this writer's own, another's has it too.)
      if (file && attempt > 1) descriptorReads.delete(file.id);
      const current = attempt === 1 && first ? first.read : file ? await this.#pristineOf(file) : null;
      if (!file || !current) {
        throw new Error(
          'This folder has no document descriptor yet: call setDescriptor first.',
        );
      }
      const changed = change(clone(current), attempt);
      const next: DocumentDescriptor = { ...changed, schema: DOCUMENT_SCHEMA, views: changed.views ?? [] };
      const says = descriptorSays(next);
      if (says !== null && says === descriptorSays(current)) return;
      let written: { before?: string[]; tag: string };
      try {
        written = await this.#writeVersionOf(file.id, next, says, file.tags);
      } catch (error) {
        if (attempt >= tries || !metAnotherWrite(error)) throw error;
        await wait(Math.min(waitMs * 2 ** (attempt - 1), 2000));
        continue;
      }
      // 🔴 AND THEN LOOKED AT AGAIN (DEV 04-12: five writers at once ALL got their version written, five `v2`: the platform's
      // 409 on a tag it has already is not kept between writes that arrive together, and each undid the others). A moment
      // after, its versions should be the ones it wrote after plus its own: any other is a writer that may not have seen
      // this one, and the document is read again and this change made again over it (nothing, if it is there).
      if (!written.before) return;
      await wait(settleMs);
      const after = liveTagsOf(await Promise.resolve().then(() => this.client.listVersions(file.id)).catch(() => undefined));
      if (!after || !notAmong(after, [...written.before, written.tag]).length) return;
      descriptorReads.delete(file.id);
      if (attempt >= tries) {
        console.warn('[documents] a document.json kept being written by others at once; its last write may not be the newest');
        return;
      }
    }
  }

  /** What a listed `document.json` says, as a copy (with what only the folder's others say, `mergeDescriptors`). */
  async #pristineOf(file: DescriptorFile): Promise<DocumentDescriptor | null> {
    const one = async (it: { id: string; stamp?: string }) => {
      const read = this.#readDescriptor(it.id, it.stamp);
      const kept = it.stamp ? descriptorReads.get(it.id) : undefined;
      const said = kept && kept.stamp === it.stamp ? await kept.pristine : await read;
      return said ? clone(said) : null;
    };
    const read = await one(file);
    if (!read || !file.others.length) return read;
    const others = await Promise.all(file.others.map((other) => one(other).catch(() => null)));
    return mergeDescriptors(read, ...others.filter((d): d is DocumentDescriptor => d !== null));
  }

  /**
   * Writes the descriptor, creating or replacing `document.json`. A descriptor that says what the newest version
   * already says ({@link descriptorSays}: same content, whatever the order of its keys and views) is not written:
   * every version of `document.json` is listed with the project's files, and identical ones only make every list
   * slower (DEV 04-12: 3,155 of a project's 3,367 versions were the same descriptors written again on every open).
   */
  async setDescriptor(
    folderId: string,
    descriptor: Omit<DocumentDescriptor, 'schema'> &
      Partial<Pick<DocumentDescriptor, 'schema'>>,
  ): Promise<void> {
    const value: DocumentDescriptor = {
      ...descriptor,
      schema: DOCUMENT_SCHEMA,
      views: descriptor.views ?? [],
    };
    const blob = new Blob([JSON.stringify(value)], {
      type: 'application/json',
    });
    const existing = await this.#descriptorFile(folderId);
    if (existing) {
      // (A read that fails is not «the same»: then it is written, as before.)
      const base = await this.#pristineOf(existing).catch(() => undefined);
      if (!base) {
        await this.#writeVersion(existing.id, value, descriptorSays(value));
        return;
      }
      // (What the caller changed is from the version listed now. Met another writer: said again over what is there then.)
      await this.#change(folderId, (current, attempt) => (attempt === 1 ? value : rebaseDescriptor(value, base, current)), {
        file: existing,
        read: base,
      });
      return;
    }
    await this.client.createFile({
      file: blob,
      name: DOCUMENT_FILE,
      versionTag: 'v1',
      parentFolderId: folderId,
      projectId: this.projectId,
    });
    await this.#leaveOne(folderId);
  }

  /** A new version of a `document.json` saying `value`, kept as read: the next write compares against it without a download. */
  async #writeVersion(fileId: string, value: DocumentDescriptor, says: string | null): Promise<void> {
    await this.#writeVersionOf(fileId, value, says);
  }

  /** `#writeVersion`, saying which versions it wrote after (when they could be listed) and its tag. */
  async #writeVersionOf(
    fileId: string,
    value: DocumentDescriptor,
    says: string | null,
    listed?: string[],
  ): Promise<{ before?: string[]; tag: string }> {
    descriptorReads.delete(fileId);
    // (Its versions now: one that was not listed when it was read is another writer's, and this would undo it. The tag
    // is the next of these, so one written from here on takes it first and this one answers 409.)
    const versions = await Promise.resolve()
      .then(() => this.client.listVersions(fileId))
      .catch(() => undefined);
    const now = liveTagsOf(versions);
    if (now && listed && notAmong(now, listed).length) throw new DescriptorMovedOn();
    const versionTag = versions ? versionTagAfter(versions) : await this.client.nextVersionTag(fileId);
    await this.client.updateFile(fileId, {
      file: new Blob([JSON.stringify(value)], { type: 'application/json' }),
      versionTag,
    });
    const written = Promise.resolve(normalize(JSON.parse(JSON.stringify(value))));
    descriptorReads.set(fileId, { ...keptOf(versionTag, written), said: Promise.resolve(says) });
    return { before: now, tag: versionTag };
  }

  /**
   * 🔴 A FIRST WRITE LEAVES ONE `document.json` (04-12, DEV: two pages making the same document at once each found none
   * and each created one, in the same millisecond). After creating, the folder is listed again: with more than one, the
   * first one ({@link descriptorFilesInOrder}) takes what only the others say ({@link mergeDescriptors}) and the others
   * are archived. Whichever writer lists last sees both, so at least one of them does this, in any page or app; two
   * doing it at once write the same and archive the same. If it fails, nothing is lost: readers read them together.
   */
  async #leaveOne(folderId: string): Promise<void> {
    try {
      const file = await this.#descriptorFile(folderId);
      if (!file?.others.length) return;
      const all = [file, ...file.others];
      const read = await Promise.all(all.map((one) => this.#downloadDescriptor(one.id).catch(() => undefined)));
      const first = read[0];
      // (The first one unreadable: nothing is merged nor archived, rather than lose what the others say.)
      if (!first) return;
      const merged = mergeDescriptors(first, ...read.slice(1).filter((d): d is DocumentDescriptor => !!d));
      const says = descriptorSays(merged);
      if (says !== descriptorSays(first)) {
        // (The other writer doing the same at once takes the version first: 409. Then the first one says it already.)
        const wrote = await this.#writeVersion(file.id, merged, says).then(
          () => true,
          async () => descriptorSays(await this.#downloadDescriptor(file.id).catch(() => null)) === says,
        );
        if (!wrote) return;
      }
      for (let i = 1; i < all.length; i++) {
        // (Only one that was read: an unreadable one may say something not merged.)
        if (!read[i]) continue;
        descriptorReads.delete(all[i].id);
        await this.client.archiveFile(all[i].id).catch(() => undefined);
      }
    } catch (error) {
      console.warn('[documents] a folder was left with more than one document.json', error);
    }
  }

  /**
   * The document's DRAFTS: each user's working copy, kept so that closing the
   * browser never loses work. A draft is not a version — it never enters the
   * history and never shows in the CDE. See {@link DocumentDrafts}.
   */
  drafts(folderId: string): DocumentDrafts {
    return new DocumentDrafts(this.client, () => this.#descriptorFile(folderId));
  }

  /**
   * The legacy `derivedFileId` link, read from the newest version metadata
   * that carries one. Only `fromFile` looks at it, to migrate the link into
   * the folder-document shape; nothing writes it any more.
   */
  async #derivedFileId(item: {
    versions?: { tag: string; createdAt?: unknown }[];
    _id?: unknown;
    id?: unknown;
    name?: unknown;
    folderId?: unknown;
  }): Promise<string | undefined> {
    // DEV's getFile answers with no versions at all (Platform measured it, 17-10: every IFC uploaded
    // there became a document with no view). The file's own versions are its whole history; the project's listing
    // brings only its newest (`listFiles`, 04-12), and is read for them only where those cannot be listed.
    let known = item.versions ?? [];
    let listed: Record<string, unknown>[] | undefined;
    if (known.length === 0) {
      known = ((await this.client.listVersions(idOf(item as never)).catch(() => [])) ?? []) as unknown as typeof known;
    }
    if (known.length === 0) {
      listed = (await this.client.listFiles({ projectId: this.projectId }).catch(() => [])) as Record<string, unknown>[];
      const self = listed.find((one) => idOf(one as never) === idOf(item as never));
      known = (self?.versions as typeof known | undefined) ?? [];
    }
    const found = await this.#derivedFromVersions(item, known);
    if (found) return found;
    // No link at all: the processor writes the derivative beside it, with the same name. A frag of
    // that name, newer than nothing else claiming it, is the IFC's.
    const base = String(item.name ?? '').replace(/\.[^.]+$/, '').toLowerCase();
    if (!base) return undefined;
    listed ??= (await this.client.listFiles({ projectId: this.projectId }).catch(() => [])) as Record<string, unknown>[];
    const folderOf = (one: Record<string, unknown>) => String(one.folderId ?? one.parentFolderId ?? '');
    // 🔴 NOT ANOTHER DOCUMENT'S (3-11): a second upload of «Structural.ifc» took the first one's frag by its name and
    // moved it out of that document. A frag already in a document's folder, or made from another IFC, is not this one's.
    const inDocuments = new Set(
      listed.filter((one) => String(one.name ?? '') === DOCUMENT_FILE).map(folderOf),
    );
    const twins = listed.filter((one) => {
      const name = String(one.name ?? '').toLowerCase();
      return (
        name === `${base}.frag` &&
        !one.archived &&
        idOf(one as never) !== idOf(item as never) &&
        !inDocuments.has(folderOf(one))
      );
    });
    for (const twin of twins) {
      const source = await this.#sourceIfcOf(twin);
      if (source === undefined || source === idOf(item as never)) return idOf(twin as never);
    }
    return undefined;
  }

  /** The IFC a processed frag says it was made from (`sourceIfcId` in its latest version's metadata), if it says. */
  async #sourceIfcOf(file: Record<string, unknown>): Promise<string | undefined> {
    const versions = (file.versions as { tag: string; createdAt?: unknown }[] | undefined) ?? [];
    const latest = [...versions].sort((a, b) =>
      String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
    )[0];
    if (!latest) return undefined;
    try {
      const metadata = (await this.client.getFileVersionMetadata(idOf(file as never), latest.tag)) as Record<string, unknown>;
      return typeof metadata?.sourceIfcId === 'string' && metadata.sourceIfcId ? metadata.sourceIfcId : undefined;
    } catch {
      return undefined;
    }
  }

  async #derivedFromVersions(
    item: { _id?: unknown; id?: unknown },
    known: { tag: string; createdAt?: unknown }[],
  ): Promise<string | undefined> {
    const versions = [...known].sort((a, b) =>
      String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')),
    );
    for (const version of versions) {
      try {
        const metadata = await this.client.getFileVersionMetadata(
          idOf(item),
          version.tag,
        );
        const derived = (metadata as Record<string, unknown>)?.derivedFileId;
        if (typeof derived === 'string' && derived) return derived;
      } catch {
        // A version without metadata answers an error on some backends.
      }
    }
    return undefined;
  }

  async #descriptorFile(folderId: string): Promise<DescriptorFile | undefined> {
    // (Its folder's listing, not the project's: 0.23 s against 3.6 s in DEV's beta project, and the project's was not
    // shared, every reader paid it; Coordinator 4-11.)
    if (!folderId) return undefined;
    const items = await this.client.listFiles({ folderId, versions: true });
    // (The document's one, and any other a race left: `descriptorFilesInOrder`.)
    const [found, ...others] = descriptorFilesInOrder(items).map((item) => ({
      id: idOf(item as never),
      stamp: stampOf(item),
      tags: liveTagsOf((item as { versions?: unknown }).versions),
    }));
    return found ? { ...found, others } : undefined;
  }
}

/** One user's draft of a document, as listed — no download involved. */
export interface DraftInfo {
  userId: string;
  /** When the server stored it: read from the hidden file's own id, not a client clock. */
  savedAt: Date;
}

/** One user's draft, downloaded. */
export interface Draft<Meta = Record<string, unknown>> extends DraftInfo {
  blob: Blob;
  /** Whatever the app put next to the bytes: base version, app, app version… */
  meta: Meta;
}

const DRAFT_TAG = 'draft:';
const DRAFT_MAGIC = 'TODRAFT1';

/**
 * A document's drafts: one working copy per user, stored as a HIDDEN file under
 * the document's `document.json`. Hidden files are what make this possible —
 * a visible file cannot be overwritten without becoming a new version, and a
 * draft written every few seconds must not fill the history or the CDE.
 *
 * Hidden files cannot be edited, so `put` uploads the new draft FIRST and then
 * deletes that user's previous ones: a failure in between leaves two, and
 * reads take the newest, never none. Every project member can read every draft;
 * each app decides whose to offer.
 */
export class DocumentDrafts {
  constructor(
    private readonly client: EngineServicesClient,
    private readonly holder: () => Promise<{ id: string } | undefined>,
  ) {}

  /** Every user's latest draft, without downloading any. Newest first. */
  async list(): Promise<DraftInfo[]> {
    const holder = await this.holder();
    if (!holder) return [];
    const latest = new Map<string, DraftInfo>();
    for (const entry of await this.#entries(holder.id)) {
      const known = latest.get(entry.userId);
      if (!known || entry.savedAt > known.savedAt)
        latest.set(entry.userId, { userId: entry.userId, savedAt: entry.savedAt });
    }
    return [...latest.values()].sort((a, b) => +b.savedAt - +a.savedAt);
  }

  /**
   * One user's draft, downloaded — or, without `userId`, the newest of anyone.
   * Null when there is none.
   */
  async get<Meta = Record<string, unknown>>(options?: {
    userId?: string;
  }): Promise<Draft<Meta> | null> {
    const holder = await this.holder();
    if (!holder) return null;
    const entries = (await this.#entries(holder.id))
      .filter((e) => !options?.userId || e.userId === options.userId)
      .sort((a, b) => +b.savedAt - +a.savedAt);
    const newest = entries[0];
    if (!newest) return null;
    const response = await this.client.downloadHiddenFile(newest.hiddenId);
    const { meta, blob } = await unwrapDraft(await response.blob());
    return { userId: newest.userId, savedAt: newest.savedAt, meta: meta as Meta, blob };
  }

  /**
   * Stores this user's draft, replacing their previous one: only the latest is
   * kept. Needs the document to have a descriptor (convert loose files first
   * with `fromFile`).
   */
  async put(
    blob: Blob,
    options: { userId: string; meta?: Record<string, unknown> },
  ): Promise<DraftInfo> {
    const holder = await this.holder();
    if (!holder) {
      throw new Error('This folder is not a document (no document.json): drafts need one.');
    }
    const tag = draftTag(options.userId);
    const previous = (await this.#entries(holder.id)).filter((e) => e.userId === options.userId);
    const created = await this.client.createHiddenFile(
      await wrapDraft(blob, options.meta ?? {}),
      holder.id,
      tag,
    );
    const hiddenId = (created as { hiddenFileId?: string }).hiddenFileId;
    if (!hiddenId) throw new Error('The draft upload answered without a hiddenFileId.');
    await this.#deleteAll(previous.map((e) => e.hiddenId));
    return { userId: options.userId, savedAt: savedAtOf(hiddenId) };
  }

  /** Deletes every draft of this user (on an explicit save, typically). */
  async delete(options: { userId: string }): Promise<void> {
    const holder = await this.holder();
    if (!holder) return;
    const mine = (await this.#entries(holder.id)).filter((e) => e.userId === options.userId);
    await this.#deleteAll(mine.map((e) => e.hiddenId));
  }

  async #entries(holderId: string) {
    const hidden = await this.client.getHiddenFilesByParent(holderId);
    return hidden
      .filter((h) => typeof h.tag === 'string' && h.tag.startsWith(DRAFT_TAG))
      .map((h) => {
        const hiddenId = String(h._id);
        return {
          hiddenId,
          userId: (h.tag as string).slice(DRAFT_TAG.length),
          savedAt: savedAtOf(hiddenId),
        };
      });
  }

  async #deleteAll(hiddenIds: string[]) {
    for (const id of hiddenIds) {
      try {
        await this.client.deleteHiddenFile(id);
      } catch {
        // A stale draft left behind is harmless: reads take the newest.
      }
    }
  }
}

/** The tag a user's draft carries: `draft:` + their id, within the 50-char tag limit. */
function draftTag(userId: string): string {
  const tag = `${DRAFT_TAG}${userId}`;
  if (!/^[A-Za-z0-9][A-Za-z0-9:._-]{0,49}$/.test(tag)) {
    throw new Error(`A draft cannot be tagged for user "${userId}": ids must be letters, digits or :._- and short.`);
  }
  return tag;
}

/** A Mongo ObjectId's first 4 bytes are its creation time, in seconds. */
function savedAtOf(objectId: string): Date {
  const seconds = parseInt(objectId.slice(0, 8), 16);
  return new Date(Number.isFinite(seconds) ? seconds * 1000 : 0);
}

/** `TODRAFT1` + 4-byte little-endian meta length + meta JSON + the app's bytes. */
async function wrapDraft(blob: Blob, meta: Record<string, unknown>): Promise<Blob> {
  const metaBytes = new TextEncoder().encode(JSON.stringify(meta));
  const length = new Uint8Array(4);
  new DataView(length.buffer).setUint32(0, metaBytes.length, true);
  return new Blob([new TextEncoder().encode(DRAFT_MAGIC), length, metaBytes, blob]);
}

async function unwrapDraft(blob: Blob): Promise<{ meta: unknown; blob: Blob }> {
  const head = new Uint8Array(await blob.slice(0, DRAFT_MAGIC.length + 4).arrayBuffer());
  if (new TextDecoder().decode(head.slice(0, DRAFT_MAGIC.length)) !== DRAFT_MAGIC) {
    return { meta: {}, blob };
  }
  const length = new DataView(head.buffer).getUint32(DRAFT_MAGIC.length, true);
  const start = DRAFT_MAGIC.length + 4;
  const metaText = await blob.slice(start, start + length).text();
  let meta: unknown = {};
  try {
    meta = JSON.parse(metaText);
  } catch {
    // Unreadable meta costs the meta, never the bytes.
  }
  return { meta, blob: blob.slice(start + length) };
}

/** The lowercase, dot-less format a file's name declares. */
function formatOf(fileName: string, extension?: string): string {
  const fromExt = (extension ?? '').replace(/^\./, '').toLowerCase();
  if (fromExt) return fromExt;
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(dot + 1).toLowerCase() : '';
}

/** Accepts only a shape that really is a descriptor; null otherwise. */
function normalize(parsed: unknown): DocumentDescriptor | null {
  if (!parsed || typeof parsed !== 'object') return null;
  const raw = parsed as Record<string, unknown>;
  if (raw.schema !== DOCUMENT_SCHEMA) return null;
  if (typeof raw.name !== 'string') return null;
  const views = Array.isArray(raw.views)
    ? raw.views.filter(
        (v): v is DocumentView =>
          !!v &&
          typeof v === 'object' &&
          typeof (v as DocumentView).fileId === 'string' &&
          typeof (v as DocumentView).format === 'string',
      )
    : [];
  const native = raw.native as DocumentDescriptor['native'];
  const hasNative =
    !!native &&
    typeof native === 'object' &&
    typeof native.fileId === 'string' &&
    typeof native.format === 'string';
  const type =
    typeof raw.type === 'string' && raw.type in DOCUMENT_TYPES
      ? (raw.type as DocumentType)
      : undefined;
  // What it says besides (a PDF's `source`, a writer's own fields) is kept: dropped here, a document written with it
  // came back without it, and the Planner's PDF export could not find its document again (25-10).
  const rest = { ...raw };
  delete rest.type;
  delete rest.native;
  return {
    ...rest,
    schema: DOCUMENT_SCHEMA,
    name: raw.name,
    ...(type ? { type } : {}),
    ...(hasNative ? { native: { fileId: native.fileId, format: native.format } } : {}),
    views,
  };
}
