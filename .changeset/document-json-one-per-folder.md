---
'@thatopen/services': patch
---

documents: a folder with two `document.json` (two first writes at once) reads the same everywhere — the one with the smallest id, plus the views only the other has — and a first write that finds a second one right after creating merges it into the first and archives it. New helpers: `descriptorFilesInOrder`, `mergeDescriptors`.
