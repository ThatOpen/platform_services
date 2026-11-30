---
description: "Scaffold a new app or cloud component project from a template. Covers --template (app for browser BIM apps, cloud-component for server-side components), the public engine libraries used by default, --beta for the private beta engine libraries, --history for the app with the commit history panel, and using '.' as the project name to scaffold into the current directory."
---

## thatopen create

Scaffolds a new ThatOpen project and runs `npm install` automatically.

**Usage:**
```bash
thatopen create <project-name> [flags]
thatopen create .             # scaffold into the current directory
```

**Flags:**

- `--template <template>`, `-t` — Template to use. Default: `app`.
  - `app` — Browser BIM app running inside the platform iframe.
  - `cloud-component` — Server-side component executed by the platform's cloud engine and consumed in apps and/or automations.
- `--beta` — Use the private beta engine libraries (`@thatopen-platform/*-beta`) instead of the public ones (`@thatopen/*`). Sets `beta: true` in `.thatopen` so `serve`, `local-server`, and `vite build` all resolve to beta packages automatically. Requires beta npm access (handled automatically once you `thatopen login`). Optional: without it the project uses the public libraries, which anyone can install.
- `--history` — App only: scaffold the app with the commit history panel of a native model already wired.

**Public libraries and the platform's streamed models.** The platform's models are streamed, and the public engine libraries cannot open a streamed model yet. An app on the public libraries still opens them: its built-ins (the document viewer, the model tree, …) are given the platform's own engine libraries instead of the app's, and the app template takes the 3D world and the `FragmentsManager` from the platform's viewer (`<top-file-viewer starts-fragments>` and `await viewerEl.whenSceneReady()`) instead of making its own. Keep that order in your own code: never call `components.get(FragmentsManager)` or `components.get(Worlds)` before `whenSceneReady()` has answered, or your app makes its own copies, which cannot open streamed models. An app on `--beta` works the same way and is given its own libraries.

**Examples:**
```bash
thatopen create my-app
thatopen create my-app --history
thatopen create my-app -t cloud-component
thatopen create . --beta
```
