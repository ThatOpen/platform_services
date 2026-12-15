import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readManifest } from './manifest';

/**
 * WHAT CAN ACTUALLY GO WRONG HERE, and it is not «does it parse».
 *
 * A manifest is read once at publish and then compared, version against
 * version, for as long as the package exists. The two failures that matter are
 * a key that travels misspelled — the package then asks for less than its
 * author believed, quietly — and a file that refuses to publish something that
 * was always legal, which is every package that has none.
 */
describe('readManifest', () => {
  const dir = () => mkdtempSync(join(tmpdir(), 'thatopen-manifest-'));
  const withManifest = (contents: string) => {
    const d = dir();
    writeFileSync(join(d, 'manifest.json'), contents);
    return d;
  };

  it('🔴 absent is a valid answer, not an error', () => {
    // Every package published before this file existed says exactly this.
    expect(readManifest(dir())).toBeUndefined();
  });

  it('reads permissions and dependencies', () => {
    const d = withManifest(
      JSON.stringify({
        permissions: ['files:read', 'files:write'],
        dependencies: [{ id: 'abc' }],
      }),
    );
    expect(readManifest(d)).toEqual({
      permissions: [{ key: 'files:read' }, { key: 'files:write' }],
      dependencies: [{ id: 'abc' }],
    });
  });

  it('treats either section as optional', () => {
    const d = withManifest(JSON.stringify({ permissions: ['files:read'] }));
    expect(readManifest(d)).toEqual({
      permissions: [{ key: 'files:read' }],
      dependencies: [],
    });
  });

  it("keeps the author's own label and detail, which is the point of allowing an object", () => {
    // These are the two fields the install dialog prints. Only the author can
    // write the detail: «Write file versions» does not say whether it writes
    // one file or rewrites the project.
    const d = withManifest(
      JSON.stringify({
        permissions: [
          {
            key: 'files:write',
            label: 'Write file versions',
            detail: 'Saves converted Fragments next to the source file.',
          },
        ],
      }),
    );
    expect(readManifest(d)?.permissions).toEqual([
      {
        key: 'files:write',
        label: 'Write file versions',
        detail: 'Saves converted Fragments next to the source file.',
      },
    ]);
  });

  it('accepts a bare key and an object with only a key as the same thing', () => {
    const asString = withManifest(
      JSON.stringify({ permissions: ['files:read'] }),
    );
    const asObject = withManifest(
      JSON.stringify({ permissions: [{ key: 'files:read' }] }),
    );
    expect(readManifest(asString)).toEqual(readManifest(asObject));
  });

  it('🔴 refuses a blank label, which would print as a gap instead of falling back', () => {
    // Absent means «use the platform's default». Empty would travel as the
    // author's words and leave the dialog with nothing where the label goes.
    for (const field of ['label', 'detail']) {
      const d = withManifest(
        JSON.stringify({ permissions: [{ key: 'files:read', [field]: '   ' }] }),
      );
      expect(() => readManifest(d), `should refuse a blank ${field}`).toThrow(
        new RegExp(`${field} must be a non-empty string`),
      );
    }
  });

  it('refuses a label or detail that is not text', () => {
    const d = withManifest(
      JSON.stringify({ permissions: [{ key: 'files:read', label: 7 }] }),
    );
    expect(() => readManifest(d)).toThrow(/label must be a non-empty string/);
  });

  it('🔴 refuses a key that is not resource:action, which is the typo that would travel', () => {
    for (const bad of [
      'files',
      'files:',
      ':read',
      'Files:read',
      'files:read:extra',
      'files read',
      '',
    ]) {
      const d = withManifest(JSON.stringify({ permissions: [bad] }));
      expect(() => readManifest(d), `should refuse ${JSON.stringify(bad)}`)
        .toThrow(/resource:action/);
    }
  });

  it('refuses a duplicate key', () => {
    const d = withManifest(
      JSON.stringify({ permissions: ['files:read', 'files:read'] }),
    );
    expect(() => readManifest(d)).toThrow(/duplicate/);
  });

  /* This test used to pass `[{ key: 'x' }]` and assert «not a string». Objects
     are legal now, so that case would still have thrown — on the key regex,
     for a different reason than the name claimed. Split into the two things
     actually worth refusing. */
  it('refuses a permission that is neither a string nor an object', () => {
    for (const bad of [7, null, true, ['files:read']]) {
      const d = withManifest(JSON.stringify({ permissions: [bad] }));
      expect(() => readManifest(d), `should refuse ${JSON.stringify(bad)}`)
        .toThrow(/string or an object with a "key"/);
    }
  });

  it('refuses an object with no key, or a key that is not text', () => {
    expect(() =>
      readManifest(withManifest(JSON.stringify({ permissions: [{}] }))),
    ).toThrow(/key is required/);
    expect(() =>
      readManifest(
        withManifest(JSON.stringify({ permissions: [{ key: 7 }] })),
      ),
    ).toThrow(/key is required/);
  });

  it('refuses an object whose key is not resource:action', () => {
    const d = withManifest(JSON.stringify({ permissions: [{ key: 'x' }] }));
    expect(() => readManifest(d)).toThrow(/resource:action/);
  });

  it('refuses sections that are not arrays', () => {
    expect(() =>
      readManifest(withManifest(JSON.stringify({ permissions: 'files:read' }))),
    ).toThrow(/permissions must be an array/);
    expect(() =>
      readManifest(withManifest(JSON.stringify({ dependencies: {} }))),
    ).toThrow(/dependencies must be an array/);
  });

  it('refuses a top-level array or invalid JSON, naming which', () => {
    expect(() => readManifest(withManifest('[]'))).toThrow(/JSON object/);
    expect(() => readManifest(withManifest('{nope'))).toThrow(
      /not valid JSON/,
    );
  });

  it('does not judge the shape of a dependency, because nobody has agreed one', () => {
    // Deliberate: enforcing a shape here would freeze it by accident, and this
    // is the one decision that cannot be undone once packages carry it.
    const d = withManifest(
      JSON.stringify({ dependencies: ['anything', 7, { whatever: true }] }),
    );
    expect(readManifest(d)?.dependencies).toEqual([
      'anything',
      7,
      { whatever: true },
    ]);
  });
});
