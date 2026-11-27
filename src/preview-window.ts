/**
 * The preview window's program and the keymap request it sends Rex, both built into rex-docx. macOS runs
 * programs only from real files, and `rex keymap --request` reads a file, so each is written to the
 * user's cache folder, named by its contents, the first time it is needed.
 *
 * The request carries Rex for Mac's default keys (rex/mac-default-keys.json) as the defaults layer, so
 * that Rex answers with them under the config file's own bindings, as it answers the Rex app.
 */

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import embedded from "../dist/rex-docx-preview.bin" with { type: "file" };
import { defaultKeysSource } from "./embedded.ts" with { type: "macro" };

const CACHE = join(homedir(), "Library", "Caches", "rex-docx");
const DEFAULT_KEYS: string = defaultKeysSource();

export type PreviewWindow = { readonly program: string; readonly keymapRequest: string };

export async function previewWindow(): Promise<PreviewWindow> {
  return {
    program: cached("rex-docx-preview", await Bun.file(embedded).bytes(), 0o755),
    keymapRequest: cached("rex-keymap-request", Buffer.from(keymapRequest(DEFAULT_KEYS)), 0o644, ".json"),
  };
}

export function keymapRequest(defaultKeys: string): string {
  const { bindings } = JSON.parse(defaultKeys) as { bindings: unknown };
  return JSON.stringify({ defaults: [{ name: "default", bindings }] });
}

function cached(name: string, bytes: Uint8Array, mode: number, extension = ""): string {
  const path = join(CACHE, `${name}-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}${extension}`);
  if (existsSync(path)) return path;
  mkdirSync(CACHE, { recursive: true });
  const partial = `${path}.${process.pid}`;
  writeFileSync(partial, bytes);
  chmodSync(partial, mode);
  renameSync(partial, path);
  return path;
}
