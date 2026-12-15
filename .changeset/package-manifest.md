---
'@thatopen/services': minor
---

A package can declare what it will do and what it needs, in `manifest.json` at the project root.

Two sections in one file: `permissions`, as `resource:action` keys, and `dependencies`. The file is
optional and an absent one means «declares nothing», so no existing package changes behaviour and
nothing needs migrating.

A permission can be a bare key (`"files:read"`) or an object carrying the author's own words
(`{ "key": "files:write", "label": "Write file versions", "detail": "Saves converted Fragments next
to the source file." }`). The label and the detail are what the person approving an installation
reads, and only the author can write the detail — the platform has a default label per key, and the
author's wins over it.

The shape of a key is checked here; which resources and actions exist is the platform's to decide at
upload, so this does not carry a copy of that list.
