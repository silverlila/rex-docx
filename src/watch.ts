/** Watches a module and everything under its `assets/` and calls back once the files settle: editors save in several
 *  writes, and some replace the file rather than write into it, so the module's directory is watched,
 *  not the file. Other files in that directory (the rendered .docx among them) are ignored. */

import { existsSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, join } from "node:path";

const SETTLE_MS = 150;

export function watchModule(file: string, onChange: () => void): void {
  const name = basename(file);
  const assets = join(dirname(file), "assets");
  let assetWatcher: FSWatcher | null = null;

  const changed = settling(onChange);
  const watchAssets = (): void => {
    if (assetWatcher === null && existsSync(assets)) assetWatcher = watch(assets, { recursive: true }, changed);
  };

  watch(dirname(file), (_event, filename) => {
    if (filename === "assets") watchAssets();
    if (filename === null || filename === name || filename === "assets") changed();
  });
  watchAssets();
}

/** Watches one file the same way, through its directory, ignoring the directory's other files. */
export function watchFile(file: string, onChange: () => void): void {
  const name = basename(file);
  const changed = settling(onChange);
  watch(dirname(file), (_event, filename) => {
    if (filename === null || filename === name) changed();
  });
}

/** Calls `onChange` once the calls to the function it returns have stopped for `SETTLE_MS`. */
function settling(onChange: () => void): () => void {
  let timer: NodeJS.Timeout | undefined;
  return () => {
    clearTimeout(timer);
    timer = setTimeout(onChange, SETTLE_MS);
  };
}
