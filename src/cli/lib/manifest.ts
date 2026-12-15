import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const MANIFEST_FILENAME = 'manifest.json';

/**
 * What a package declares about itself: what it will do, and what it needs.
 *
 * TWO SECTIONS IN ONE FILE, which is the decision rather than an accident
 * (Antonio, 13-12-2026). Permissions and dependencies are different kinds of
 * declaration — a capability and a reference — but they are declared by the
 * same person, at the same moment, about the same package. Two files would
 * have meant two things to remember and two ways to forget one.
 *
 * NOT `declarations.json`. That one is a cloud component's runtime parameters
 * and is a bare array, so it has nowhere to put a sibling key: extending it
 * would have meant a format migration with a compatibility branch that never
 * fully goes away, and it would have coupled what a component's parameters are
 * to what a package is allowed to do.
 */
/**
 * One permission as the author declares it.
 *
 * 🔴 THE LABEL AND THE DETAIL ARE THE AUTHOR'S WORDS, and that is why they are
 * here rather than only in a table on the platform. The person approving an
 * installation reads them, and «Write file versions» on its own does not say
 * whether the package writes one file or rewrites the project — which is the
 * whole question. «Saves converted Fragments as new versions next to the source
 * file» is something only the author can write.
 *
 * Both are optional. A package that gives a bare key still works: the platform
 * has a default label per key, which is ours and is translated. An author's
 * label wins over it, because they know what their package does with the
 * access and we only know the name of the door.
 */
export interface ManifestPermission {
  key: string;
  label?: string;
  detail?: string;
}

export interface Manifest {
  /**
   * What the package says it will do.
   *
   * 🔴 THE KEY IS THE THING COMPARED FOREVER AFTER, not the label. The
   * platform's rule — a new version asking for more access waits for a human
   * to approve it — is a comparison between what the previous version
   * declared and what this one does. Compared by key, never by text: labels
   * belong to whoever wrote them and get reworded, and comparing prose would
   * stop an update over a comma.
   */
  permissions: ManifestPermission[];
  /**
   * Other items this package needs.
   *
   * 🔴 THE ELEMENT SHAPE IS NOT VALIDATED HERE, ON PURPOSE. It has not been
   * agreed yet, and a CLI that enforces a shape nobody has settled would
   * freeze it by accident — the one thing that cannot be undone later. The
   * array travels as written and the server decides. When the shape is agreed,
   * it gets checked in one place, which is the place that already refuses the
   * rest.
   */
  dependencies: unknown[];
}

export function manifestPath(cwd: string): string {
  return join(cwd, MANIFEST_FILENAME);
}

/**
 * 🔴 `resource:action`, lower case, one colon. Deliberately strict about the
 * SHAPE and deliberately silent about the VOCABULARY: which resources and
 * which actions exist is the platform's to decide, and it decides it at upload
 * where it can refuse. A list of valid keys baked in here would be a second
 * copy of that decision, shipped in whatever CLI version each author happens
 * to have installed — so an author on last month's release would be told a key
 * is invalid that the platform accepts, or worse, the reverse.
 */
const KEY = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/;

function readPermissionObject(value: unknown, i: number): ManifestPermission {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(
      `${MANIFEST_FILENAME}.permissions[${i}] must be a "resource:action" string ` +
        `or an object with a "key". Got ${JSON.stringify(value)}.`,
    );
  }
  const rec = value as Record<string, unknown>;
  if (typeof rec.key !== 'string') {
    throw new Error(
      `${MANIFEST_FILENAME}.permissions[${i}].key is required and must be a string.`,
    );
  }

  const entry: ManifestPermission = { key: rec.key };
  /* An empty label is worse than no label: the platform falls back to its own
     default when the field is absent, but a blank string would travel as the
     author's words and print as a gap on the install dialog. */
  for (const field of ['label', 'detail'] as const) {
    const text = rec[field];
    if (text === undefined) continue;
    if (typeof text !== 'string' || text.trim() === '') {
      throw new Error(
        `${MANIFEST_FILENAME}.permissions[${i}].${field} must be a non-empty string when present.`,
      );
    }
    entry[field] = text;
  }
  return entry;
}

/**
 * Reads `manifest.json` from the project root if it is there.
 *
 * 🔴 ABSENT IS A VALID ANSWER, and it is the answer every package that exists
 * today gives: «declares nothing». That is what makes this additive — nothing
 * published before this file existed needs migrating, and no build starts
 * failing for not having it. A malformed one is a different matter and throws,
 * because a typo in a permission key is the one thing nobody notices: it would
 * publish quietly and the platform would read a package that asks for less
 * than its author believed.
 */
export function readManifest(cwd: string): Manifest | undefined {
  const path = manifestPath(cwd);
  if (!existsSync(path)) return undefined;

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, 'utf-8'));
  } catch (e) {
    throw new Error(
      `${MANIFEST_FILENAME} is not valid JSON: ${(e as Error).message}`,
    );
  }

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`${MANIFEST_FILENAME} must contain a JSON object.`);
  }
  const rec = raw as Record<string, unknown>;

  const permissions: ManifestPermission[] = [];
  if (rec.permissions !== undefined) {
    if (!Array.isArray(rec.permissions)) {
      throw new Error(`${MANIFEST_FILENAME}.permissions must be an array.`);
    }
    const seen = new Set<string>();
    for (const [i, value] of rec.permissions.entries()) {
      /* Two accepted shapes, and the short one is not a legacy leftover: a
         package that has nothing to add beyond the key should not have to
         write an object to say so. `"files:read"` and
         `{ "key": "files:read" }` mean exactly the same thing. */
      const entry: ManifestPermission =
        typeof value === 'string'
          ? { key: value }
          : readPermissionObject(value, i);

      if (!KEY.test(entry.key)) {
        throw new Error(
          `${MANIFEST_FILENAME}.permissions[${i}] must be a "resource:action" ` +
            `key in lower case, for example "files:read". Got ${JSON.stringify(entry.key)}.`,
        );
      }
      if (seen.has(entry.key)) {
        throw new Error(
          `${MANIFEST_FILENAME}.permissions has duplicate key "${entry.key}".`,
        );
      }
      seen.add(entry.key);
      permissions.push(entry);
    }
  }

  let dependencies: unknown[] = [];
  if (rec.dependencies !== undefined) {
    if (!Array.isArray(rec.dependencies)) {
      throw new Error(`${MANIFEST_FILENAME}.dependencies must be an array.`);
    }
    dependencies = rec.dependencies;
  }

  return { permissions, dependencies };
}
