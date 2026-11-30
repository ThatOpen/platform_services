import * as THREE from "three";
import * as OBC from "@thatopen/components";
import * as OBF from "@thatopen/components-front";
import * as FRAGS from "@thatopen/fragments";
// Inlines the fragments worker so it runs inside the platform's sandboxed iframe.
import "@thatopen/fragments/inline";
import * as BUI from "@thatopen/ui";
import * as MARKERJS from "@markerjs/markerjs3";
import {
  PlatformClient,
  UIManager,
  GitHistoryManager,
} from "@thatopen/services";
import { setAppContext } from "./app";

// The standard app, plus the revit-flow commit history: a History layout with the
// timeline beside the viewer. Scaffolded by `thatopen create <name> --history`.
//
// THE BOOT ORDER IS THE WHOLE TRICK, and it is why this ships as a file rather than
// as instructions. GitHistoryManager reads the commit .frag files and colours the
// elements of a commit, so it reaches for FragmentsManager and for the 3D world the
// moment it starts. FragmentsManager is started by the platform's viewer
// (`startsFragments`), and the world does not exist until <top-app> is in the DOM and
// top-viewer has built it: `viewerEl.whenSceneReady()` answers when both are there. Call `init(client)` where it reads naturally, right after
// `client.setup`, and you get "FragmentsManager not initialized" plus a pair of
// undefined `onHighlight` / `onClear` errors, none of which say "too early".
async function main() {
  const client = PlatformClient.fromPlatformContext();

  // Brand accent: the library's own purple (UI colours only from @thatopen/ui's variables), as the platform's apps.
  document.documentElement.style.setProperty("--bim-ui_accent-base", "var(--bim-ui_main-base)");

  // The dev `thatopen serve` wrapper HTML doesn't zero the UA body margin (8px),
  // which insets the whole app inside the platform iframe. Kill it here so it's
  // fixed in both dev and production regardless of the host page.
  document.body.style.margin = "0";
  // The library's background, set by the app and not by the host page, so it holds inside the platform too.
  document.body.style.background = "var(--bim-ui_bg-base)";

  // 1 ── UIManager registers the platform web components (top-app, top-viewer, …)
  // before the DOM renders. GitHistoryManager is the headless half of the history
  // panel: <top-git-history> is intent-only and asks the registry for it by uuid,
  // so without this registration the panel mounts and stays inert.
  const { components } = await client.setup<OBC.Components>(
    { OBC, OBF, BUI, THREE, FRAGS, MARKERJS },
    { uuid: UIManager.uuid },
    { uuid: GitHistoryManager.uuid },
  );
  components.get(UIManager).init();

  // The platform's document viewer, as the Hub's and the Coordinator's: each file opened with its viewer (3D, PDF,
  // text), the 3D scene kept alive between them. Given no viewers it brings the platform's own: a 3D viewer ready for
  // streamed models, its bar (3D/2D, projection, the colours softened by default), undo of section planes and measures.
  // One STABLE node, returned by reference so re-rendering top-app reuses it instead of rebuilding its world.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const viewerEl = document.createElement("top-file-viewer") as any;
  viewerEl.keepScene = true;
  // 2 ── the 3D world and the models' engine (FragmentsManager and its worker) are the platform viewer's, made with
  // the libraries the platform gives its built-ins: the ones that open the project's streamed models, whichever engine
  // version this app installed. Never `components.get(...)` FragmentsManager or Worlds before `whenSceneReady()` has
  // answered (step 3), or your own copies are made in their place.
  viewerEl.startsFragments = true;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const app = document.createElement("top-app") as any;

  // (A platform viewer older than `startsFragments` has no `whenSceneReady`: this app starts the engine itself then.)
  const viewerStartsTheEngine = typeof viewerEl.whenSceneReady === "function";
  app.setup = (waitUntil: (p: Promise<void>, label?: string) => void) => {
    if (!viewerStartsTheEngine) waitUntil(startFragmentsHere(components), "Fragments Core");
    return { components, client };
  };

  // Mount minimally first (viewer only) so top-viewer creates the world.
  app.elements = { viewer: () => BUI.html`${viewerEl}` };
  app.layouts = {
    Main: {
      label: "Main",
      icon: "solar:3d-square-bold",
      template: `"viewer" 1fr / 1fr`,
    },
  };
  app.layout = "Main";

  const container = document.getElementById("that-open-app") ?? document.body;
  container.appendChild(app);

  // 3 ── the engine and the world are made asynchronously by the viewer. Wait for both.
  if (viewerStartsTheEngine) await viewerEl.whenSceneReady();
  else await firstWorld(components.get(OBC.Worlds));

  // Platform client + project data for the AppManager-shim consumers.
  const projectId: string | undefined = client?.context?.projectId;
  let projectData;
  try {
    if (projectId) projectData = await client.getProjectData(projectId);
  } catch {
    /* dev/no-project → consumers degrade gracefully */
  }
  setAppContext(client, projectData);

  // 4 ── ONLY NOW. Everything above had to have happened first. Read the comment
  // at the top of this file before moving this line.
  await components.get(GitHistoryManager).init(client);

  // The stable viewer + the panels, under named layouts with the activity-bar
  // sidebar. All panels are built-ins that self-wire from top-app's contexts.
  app.elements = {
    viewer: () => BUI.html`${viewerEl}`,
    tree: () => BUI.html`<top-model-tree></top-model-tree>`,
    properties: () => BUI.html`<top-properties-panel></top-properties-panel>`,
    // The project's documents, as every platform app lists them: a click opens one in the viewer.
    files: () => BUI.html`<top-documents-panel reads-project opens-drops></top-documents-panel>`,
    dataTable: () => BUI.html`<top-data-table-panel></top-data-table-panel>`,
    settings: () => BUI.html`<top-settings-panel></top-settings-panel>`,
    history: () => BUI.html`<top-git-history></top-git-history>`,
  };
  app.layouts = {
    Assets: {
      icon: "mdi:folder-multiple-outline",
      template: `"files viewer" 1fr "properties viewer" 1fr / 22rem 1fr`,
    },
    Explorer: {
      icon: "mdi:file-tree",
      template: `"tree viewer" 1fr "properties viewer" 1fr / 22rem 1fr`,
    },
    Data: {
      icon: "mdi:table",
      template: `"dataTable viewer" 1fr / 22rem 1fr`,
    },
    Settings: {
      icon: "mdi:cog",
      template: `"settings viewer" 1fr / 22rem 1fr`,
    },
    // Same side, same width and same shape as the others: this only swaps the panel.
    History: {
      icon: "at-icons:git-branch",
      template: `"history viewer" 1fr / 22rem 1fr`,
    },
  };
  // Opens on History, because that is what this app was scaffolded for.
  app.layout = "History";
  app.sidebar = true;


  // The history panel lights up once a revit-flow model is loaded. Load it from the
  // Assets panel, or auto-load it here if this app only ever shows one model.
}

/** The models' engine started by the app, for a platform viewer that does not start it (older than `startsFragments`). */
async function startFragmentsHere(components: OBC.Components) {
  const fragments = components.get(OBC.FragmentsManager);
  const workerUrl = await FRAGS.FragmentsModels.getWorker();
  fragments.init(await FRAGS.toClassicWorker(workerUrl), { classicWorker: true });
}

/** Resolves with the first world once it exists (top-viewer creates it async). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function firstWorld(worlds: any): Promise<any> {
  const existing = [...worlds.list.values()][0];
  if (existing) return Promise.resolve(existing);
  return new Promise((resolve) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const handler = ({ value }: any) => {
      worlds.list.onItemSet.remove(handler);
      resolve(value);
    };
    worlds.list.onItemSet.add(handler);
  });
}

main().catch(console.error);
