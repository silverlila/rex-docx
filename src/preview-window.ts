/** The preview window's program, webkit/preview.swift compiled to dist/rex-docx-preview.bin. It is built
 *  into rex-docx, and macOS runs programs only from real files, so it is written to the user's cache
 *  folder, under a name that changes with its contents, the first time it runs. */

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import embedded from "../dist/rex-docx-preview.bin" with { type: "file" };

const CACHE = join(homedir(), "Library", "Caches", "rex-docx");

/** The path of the preview window's program, written there first when it is not yet. */
export async function previewWindowProgram(): Promise<string> {
  const bytes = await Bun.file(embedded).bytes();
  const path = join(CACHE, `rex-docx-preview-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}`);
  if (existsSync(path)) return path;
  mkdirSync(CACHE, { recursive: true });
  const partial = `${path}.${process.pid}`;
  writeFileSync(partial, bytes);
  chmodSync(partial, 0o755);
  renameSync(partial, path);
  return path;
}
