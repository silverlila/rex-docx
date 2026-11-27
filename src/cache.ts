/**
 * Files rex-docx writes into a cache folder, named `<name>-<hash of contents><extension>`, so a file
 * whose contents are already there is reused. Each call removes the other files of that name, so the
 * folder keeps one per name across builds and upgrades. A pane still running an older one is not
 * disturbed: macOS keeps a running program, and a file already read, after its name is removed.
 */

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function cachedFile({ folder, name, bytes, mode, extension = "" }: {
  readonly folder: string;
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly mode: number;
  readonly extension?: string;
}): string {
  const file = `${name}-${createHash("sha256").update(bytes).digest("hex").slice(0, 16)}${extension}`;
  const path = join(folder, file);
  if (!existsSync(path)) {
    mkdirSync(folder, { recursive: true });
    const partial = `${path}.${process.pid}`;
    writeFileSync(partial, bytes);
    chmodSync(partial, mode);
    renameSync(partial, path);
  }
  const older = new RegExp(`^${name}-[0-9a-f]{16}${extension.replace(/\./g, "\\.")}$`);
  for (const other of readdirSync(folder)) {
    if (other !== file && older.test(other)) rmSync(join(folder, other), { force: true });
  }
  return path;
}
