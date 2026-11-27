/**
 * The preview window's program and the keymap request it sends Rex, both built into rex-docx. macOS runs
 * programs only from real files, and `rex keymap --request` reads a file, so each is written to the
 * user's cache folder the first time it is needed.
 *
 * The request carries Rex for Mac's default keys (rex/mac-default-keys.json) as the defaults layer, so
 * that Rex answers with them under the config file's own bindings, as it answers the Rex app.
 */

import { homedir } from "node:os";
import { join } from "node:path";
import embedded from "../dist/rex-docx-preview.bin" with { type: "file" };
import { cachedFile } from "./cache.ts";
import { defaultKeysSource } from "./embedded.ts" with { type: "macro" };

const CACHE = join(homedir(), "Library", "Caches", "rex-docx");
const DEFAULT_KEYS: string = defaultKeysSource();

export type PreviewWindow = { readonly program: string; readonly keymapRequest: string };

export async function previewWindow(): Promise<PreviewWindow> {
  return {
    program: cachedFile({ folder: CACHE, name: "rex-docx-preview", bytes: await Bun.file(embedded).bytes(), mode: 0o755 }),
    keymapRequest: cachedFile({
      folder: CACHE,
      name: "rex-keymap-request",
      bytes: Buffer.from(keymapRequest(DEFAULT_KEYS)),
      mode: 0o644,
      extension: ".json",
    }),
  };
}

export function keymapRequest(defaultKeys: string): string {
  const { bindings } = JSON.parse(defaultKeys) as { bindings: unknown };
  return JSON.stringify({ defaults: [{ name: "default", bindings }] });
}
