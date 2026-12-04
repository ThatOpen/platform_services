---
"@thatopen/services": patch
---

`documents.setDescriptor` (and so `addView`, `setType`, history `addView`) no longer writes a new version of `document.json` when the descriptor says what its newest version already says (same content in any key or view order, `descriptorSays`); `addView` replaces a view where it was instead of moving it last.
