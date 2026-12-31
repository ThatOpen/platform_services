---
'@thatopen/services': patch
---

Security fixes. Please update.

- `EngineServicesClient` and `PlatformClient`: the answer to a read is given again only to clients of the same token. From 0.32.0 to 0.37.7, a server holding clients of several people could give one of them what another had just been answered. Apps in a browser and cloud components, which work for one person, are not affected.
- `thatopen local-server` and `thatopen serve` answer this computer only. They listened on every network it was connected to. `--host <address>` opens them on purpose.
- Both answer the That Open Platform and pages of this computer only. Any site open in the browser could make `local-server` run the component with the developer's token, or read the app that `serve` was building. `--allow-origin <url>` lets another page in. This one and the one above were reported by [kta1kri](https://github.com/kta1kri).
- The temporary file of `thatopen run` and `thatopen local-server`, which carries the token, can be read by its owner only.
