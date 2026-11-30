/**
 * TEMPORARY — THE STREAMING RUNTIME, until the public engine libraries stream (planned for January).
 *
 * The platform's models are streamed, and only the beta engine libraries can open a streamed model. An app built with
 * the public `@thatopen/*` packages hands those to the built-ins (`setup()` / `setBuiltInGlobals()`), and so the
 * platform's own viewer, given them, could not open the project's models. When the libraries an app injects cannot
 * stream, the built-ins are given instead the libraries of a hidden built-in, the streaming runtime: one bundle with the
 * beta engine (`OBC`, `OBF`, `FRAGS` with its inline worker, and the `THREE` they were built with, on WebGPU). The rest
 * of the globals (`BUI`, `MARKERJS`, …) stay the app's. An app whose libraries already stream is left exactly as it is.
 *
 * TO REMOVE once the public libraries stream: delete this file, its test, and the two calls in `client.ts` that name
 * `withStreamingRuntime` (in `setup()` and in `initBuiltInComponent()`). Or set {@link STREAMING_RUNTIME_ENABLED} to
 * `false` to switch it off without removing anything.
 */

/** The one switch: `false` gives the built-ins the app's libraries, whatever they can do. */
export const STREAMING_RUNTIME_ENABLED = true;

/**
 * The runtime's id among the built-in bundles (`GET built-in/<id>/bundle`). The same id is in
 * `platform_builtin-components/src/streaming-runtime/runtime.json`, which names the file the backend serves.
 */
export const STREAMING_RUNTIME_UUID = '7e1c5a90-3b2d-4f68-9a41-5c0d2e8b7f13';

/** The globals the runtime answers. Everything else stays the app's. */
export const STREAMING_RUNTIME_LIBRARIES = ['OBC', 'OBF', 'FRAGS', 'THREE'] as const;

type Globals = Record<string, unknown>;

/** Whether these libraries can open a streamed model (their fragments have `loadStreamedBundle`). */
export function canStream(globals: Globals | null | undefined): boolean {
  const FRAGS = globals?.FRAGS as
    | { FragmentsModels?: { prototype?: { loadStreamedBundle?: unknown } } }
    | undefined;
  return typeof FRAGS?.FragmentsModels?.prototype?.loadStreamedBundle === 'function';
}

/** Whether the app gives the built-ins an engine at all (a bare `{ BUI }` has nothing to replace). */
function hasEngine(globals: Globals) {
  return globals.OBC !== undefined || globals.FRAGS !== undefined;
}

/**
 * The runtime of this page, loaded once whichever client asks: two copies would be two `three` and two engines, whose
 * objects do not mix. Kept on `globalThis` for the same reason (two copies of this module, one page).
 */
const RUNTIME_KEY = '__thatOpenStreamingRuntime';

/** Evaluates the runtime's bundle as the built-ins are (`var main = …`), and checks it can stream. */
export function evaluateRuntime(source: string): Globals {
  const main = new Function(`${source}\nreturn main;`)() as Globals | undefined;
  if (!main || !canStream(main)) {
    throw new Error('the streaming runtime loaded, but its libraries cannot stream');
  }
  return main;
}

function loadRuntime(load: (uuid: string) => Promise<string>): Promise<Globals> {
  const holder = globalThis as unknown as Record<string, Promise<Globals> | undefined>;
  const running = holder[RUNTIME_KEY];
  if (running) return running;
  const loading = load(STREAMING_RUNTIME_UUID).then(evaluateRuntime);
  holder[RUNTIME_KEY] = loading;
  // (A failure is not kept: the next app on the page may try again.)
  loading.catch(() => {
    if (holder[RUNTIME_KEY] === loading) holder[RUNTIME_KEY] = undefined;
  });
  return loading;
}

/**
 * The globals the built-ins are given. The app's own (the same object) when it gives no engine or its engine streams;
 * otherwise a copy with the runtime's {@link STREAMING_RUNTIME_LIBRARIES} in place of the app's. If the runtime cannot be
 * loaded, the app's own, with a warning: the app opens as it did before, without the platform's streamed models.
 *
 * @param load - Fetches a built-in bundle's source by id (the client's `getBuiltInComponent`).
 */
export async function withStreamingRuntime(
  globals: Globals,
  load: (uuid: string) => Promise<string>,
): Promise<Globals> {
  if (!STREAMING_RUNTIME_ENABLED || !hasEngine(globals) || canStream(globals)) return globals;
  try {
    const runtime = await loadRuntime(load);
    const swapped: Globals = { ...globals };
    for (const name of STREAMING_RUNTIME_LIBRARIES) {
      if (runtime[name] !== undefined) swapped[name] = runtime[name];
    }
    return swapped;
  } catch (error) {
    console.warn(
      '[services] the streaming runtime could not be loaded; the built-ins use the app\'s libraries, which cannot open streamed models:',
      error,
    );
    return globals;
  }
}

/** Forgets the runtime this page loaded (tests only). */
export function forgetStreamingRuntime() {
  delete (globalThis as unknown as Record<string, unknown>)[RUNTIME_KEY];
}
