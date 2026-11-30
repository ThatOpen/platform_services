import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  canStream,
  forgetStreamingRuntime,
  STREAMING_RUNTIME_UUID,
  withStreamingRuntime,
} from './streaming-runtime';
import { EngineServicesClient } from './client';

/** A fragments library, streaming or not. */
const fragsLib = (streams: boolean) => {
  class FragmentsModels {}
  if (streams) {
    (FragmentsModels.prototype as unknown as Record<string, unknown>).loadStreamedBundle = () => {};
  }
  return { FragmentsModels };
};

const appGlobals = (streams: boolean) => ({
  OBC: {
    name: 'app-OBC',
    Components: class {
      seen?: unknown;
      get(C: { seen?: unknown } & (new () => unknown)) {
        new C();
        this.seen = C.seen;
      }
      init() {}
    },
  },
  OBF: { name: 'app-OBF' },
  FRAGS: fragsLib(streams),
  THREE: { name: 'app-THREE' },
  BUI: { name: 'app-BUI', Manager: { init() {} } },
  MARKERJS: { name: 'app-MARKERJS' },
});

/** The runtime's bundle as the backend serves it: an IIFE that sets `main`. */
const RUNTIME_SOURCE = `var main = (() => {
  class FragmentsModels {}
  FragmentsModels.prototype.loadStreamedBundle = function () {};
  class Components { constructor() { this.engine = "runtime"; this.list = new Map(); } get(C) { if (!this.list.has(C.uuid)) this.list.set(C.uuid, new C(this)); return this.list.get(C.uuid); } init() {} }
  return {
    OBC: { name: "runtime-OBC", Components },
    OBF: { name: "runtime-OBF" },
    FRAGS: { FragmentsModels },
    THREE: { name: "runtime-THREE" },
  };
})();`;

describe('streaming runtime switch', () => {
  beforeEach(() => forgetStreamingRuntime());
  afterEach(() => vi.restoreAllMocks());

  it('tells libraries that stream from those that do not', () => {
    expect(canStream(appGlobals(true))).toBe(true);
    expect(canStream(appGlobals(false))).toBe(false);
    expect(canStream({})).toBe(false);
    expect(canStream(undefined)).toBe(false);
  });

  it('leaves libraries that stream untouched, and loads nothing', async () => {
    const globals = appGlobals(true);
    const load = vi.fn(async () => RUNTIME_SOURCE);
    const result = await withStreamingRuntime(globals, load);
    expect(result).toBe(globals);
    expect(load).not.toHaveBeenCalled();
  });

  it('leaves globals with no engine untouched (a bare BUI)', async () => {
    const globals = { BUI: { name: 'app-BUI' } };
    const load = vi.fn(async () => RUNTIME_SOURCE);
    expect(await withStreamingRuntime(globals, load)).toBe(globals);
    expect(load).not.toHaveBeenCalled();
  });

  it('gives the runtime engine in place of public libraries, the rest kept', async () => {
    const globals = appGlobals(false);
    const load = vi.fn(async () => RUNTIME_SOURCE);
    const result = await withStreamingRuntime(globals, load);
    expect(load).toHaveBeenCalledWith(STREAMING_RUNTIME_UUID);
    expect((result.OBC as { name: string }).name).toBe('runtime-OBC');
    expect((result.OBF as { name: string }).name).toBe('runtime-OBF');
    expect((result.THREE as { name: string }).name).toBe('runtime-THREE');
    expect(canStream(result)).toBe(true);
    expect(result.BUI).toBe(globals.BUI);
    expect(result.MARKERJS).toBe(globals.MARKERJS);
    // The app's object is not changed.
    expect((globals.OBC as { name: string }).name).toBe('app-OBC');
  });

  it('loads the runtime once per page', async () => {
    const load = vi.fn(async () => RUNTIME_SOURCE);
    const [a, b] = await Promise.all([
      withStreamingRuntime(appGlobals(false), load),
      withStreamingRuntime(appGlobals(false), load),
    ]);
    await withStreamingRuntime(appGlobals(false), load);
    expect(load).toHaveBeenCalledTimes(1);
    expect(a.OBC).toBe(b.OBC);
  });

  it('falls back to the app libraries if the runtime cannot be loaded, and tries again later', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const globals = appGlobals(false);
    const failing = vi.fn(async () => {
      throw new Error('404');
    });
    expect(await withStreamingRuntime(globals, failing)).toBe(globals);
    const notStreaming = vi.fn(async () => 'var main = { FRAGS: {} };');
    expect(await withStreamingRuntime(globals, notStreaming)).toBe(globals);
    const working = vi.fn(async () => RUNTIME_SOURCE);
    const result = await withStreamingRuntime(globals, working);
    expect((result.OBC as { name: string }).name).toBe('runtime-OBC');
  });
});

describe('EngineServicesClient built-ins with the streaming runtime', () => {
  const API = 'https://api.example.com';
  /** A built-in bundle that reports which libraries it was given. */
  const BUILT_IN_SOURCE = `var main = (() => {
    class Probe { static uuid = "probe"; constructor() { Probe.seen = { OBC: OBC.name, FRAGS: typeof FRAGS.FragmentsModels.prototype.loadStreamedBundle, BUI: BUI.name }; } }
    return { componentDefinition: Probe };
  })();`;

  let fetchMock: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    forgetStreamingRuntime();
    fetchMock = vi.fn(async (url: string) => {
      const body = String(url).includes(STREAMING_RUNTIME_UUID) ? RUNTIME_SOURCE : BUILT_IN_SOURCE;
      return { ok: true, status: 200, statusText: 'OK', text: async () => body } as unknown as Response;
    });
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const client = () => new EngineServicesClient('token', API);
  const runtimeCalls = () =>
    fetchMock.mock.calls.filter(([url]) => String(url).includes(STREAMING_RUNTIME_UUID)).length;

  it('setup() with stream-capable globals: the app engine, no runtime fetched', async () => {
    const globals = appGlobals(true);
    const { components } = await client().setup(globals, { uuid: 'probe' });
    expect(components).toBeInstanceOf(globals.OBC.Components);
    expect((components as unknown as { seen: unknown }).seen).toEqual({ OBC: 'app-OBC', FRAGS: 'function', BUI: 'app-BUI' });
    expect(runtimeCalls()).toBe(0);
  });

  it('setup() with public globals: components and built-ins on the runtime engine', async () => {
    const seen: { probe?: Record<string, unknown> } = {};
    const globals = appGlobals(false);
    const components = {
      get(C: { seen?: Record<string, unknown> } & (new () => unknown)) {
        new C();
        seen.probe = C.seen;
      },
    };
    const c = client();
    const { components: made } = await c.setup(globals, { uuid: 'probe' });
    expect((made as unknown as { engine: string }).engine).toBe('runtime');
    await c.initBuiltInComponent({ uuid: 'probe' }, components as never);
    expect(seen.probe).toEqual({ OBC: 'runtime-OBC', FRAGS: 'function', BUI: 'app-BUI' });
    expect(runtimeCalls()).toBe(1);
  });
});
