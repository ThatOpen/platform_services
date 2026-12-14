import JSZip from 'jszip';
import { readFileSync, writeFileSync } from 'node:fs';

/**
 * Creates a ZIP file with a root-level `bundle` entry and, next to it:
 *
 * - `declarations.json`, for cloud components, describing the runtime
 *   parameters the component accepts;
 * - `manifest.json`, for anything that declares one, saying what the package
 *   will do and what it depends on.
 *
 * Both are optional and absent means absent: the platform reads what is there.
 */
export async function createBundleZip(
  bundleJsPath: string,
  outputZipPath: string,
  declarationsJsonPath?: string,
  manifestJsonPath?: string,
): Promise<void> {
  // BYTES, not text. Reading with 'utf-8' replaced every invalid sequence
  // with U+FFFD - silent corruption for any bundle that embeds binary data
  // (a base64 worker is fine, raw bytes in a string literal are not).
  const bundleCode = readFileSync(bundleJsPath);
  const zip = new JSZip();
  zip.file('bundle', bundleCode);

  if (declarationsJsonPath) {
    const declarations = readFileSync(declarationsJsonPath, 'utf-8');
    zip.file('declarations.json', declarations);
  }

  // The author's bytes, not a re-serialisation of a parsed object: whatever
  // they wrote is what the platform compares against the previous version, and
  // round-tripping through JSON.stringify would reorder keys and change
  // formatting for no reason anybody could see.
  if (manifestJsonPath) {
    const manifest = readFileSync(manifestJsonPath, 'utf-8');
    zip.file('manifest.json', manifest);
  }

  // JSZip defaults to STORE: a 27 MB bundle used to travel as 27 MB.
  // Level 6 on purpose - JSZip's level 9 took tens of seconds per megabyte
  // when this was written, for single-digit percent over level 6.
  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
  writeFileSync(outputZipPath, buffer);
}
