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
      permissions: ['files:read', 'files:write'],
      dependencies: [{ id: 'abc' }],
    });
  });

  it('treats either section as optional', () => {
    const d = withManifest(JSON.stringify({ permissions: ['files:read'] }));
    expect(readManifest(d)).toEqual({
      permissions: ['files:read'],
      dependencies: [],
    });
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

  it('refuses a permission that is not a string', () => {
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
