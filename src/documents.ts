/**
 * What the Shift+Cmd+D picker offers: the workspaces, then the .docx and react-docx .tsx files in and
 * two folders under the pane's folder.
 *
 * macOS asks the person before Rex reads ~/Desktop, Documents, Downloads, Library, Movies, Music and
 * Pictures, and a scan of /Volumes wakes external and network drives, so the search goes into none of
 * them unless one is the folder searched. Word keeps a lock file `~$name.docx` beside a .docx it has
 * open, which is not a document.
 */

import { closeSync, existsSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { workspacesByLastEdit, type Listed } from "./workspace.ts";

const DEPTH = 2;

const SKIPPED_NAMES = new Set(["node_modules"]);

const SKIPPED_FOLDERS = (() => {
  const home = realPath(process.env.HOME || homedir());
  const guarded = ["Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures"];
  return new Set([...guarded.map((name) => join(home, name)), "/Volumes"]);
})();

const IMPORTS_READ = 8192;

export function listDocuments({ documents, folder }: { readonly documents: string; readonly folder: string }): string[] {
  const workspaces = workspacesByLastEdit(documents).flatMap(({ entry, edited }) => (edited === null ? [] : [entry]));
  const opened = [...new Set(workspaces.map(openedBy))];
  const taken = new Set([...opened, ...workspaces.flatMap(({ workspace: { saved } }) => (saved === null ? [] : [realPath(saved.path)]))]);
  return [...opened, ...documentsUnder(realpathSync(folder)).filter((path) => !taken.has(path))];
}

function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function openedBy({ tsx, workspace: { origin } }: Listed): string {
  return origin.kind === "docx" && existsSync(origin.path) ? origin.path : tsx;
}

function documentsUnder(folder: string): string[] {
  const found = filesUnder(folder, DEPTH)
    .filter(isDocument)
    .flatMap((path) => {
      const stat = unlessUnreadable(() => statSync(path), null);
      return stat === null ? [] : [{ path, modified: stat.mtimeMs }];
    });
  found.sort((a, b) => b.modified - a.modified);
  return found.map(({ path }) => path);
}

function filesUnder(folder: string, depth: number): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      const searched = depth > 0 && !SKIPPED_NAMES.has(entry.name) && !SKIPPED_FOLDERS.has(path);
      return searched ? unlessUnreadable(() => filesUnder(path, depth - 1), []) : [];
    }
    return entry.isFile() ? [path] : [];
  });
}

function isDocument(path: string): boolean {
  const name = basename(path);
  if (name.startsWith("~$")) return false;
  const extension = extname(name).toLowerCase();
  if (extension === ".docx") return true;
  return extension === ".tsx" && unlessUnreadable(() => imports(path).includes("@react-docx/core"), false);
}

function imports(path: string): string {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(IMPORTS_READ);
    return buffer.toString("utf8", 0, readSync(fd, buffer, 0, IMPORTS_READ, 0));
  } finally {
    closeSync(fd);
  }
}

function unlessUnreadable<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch (error) {
    if (error instanceof Error && "code" in error && typeof error.code === "string") return fallback;
    throw error;
  }
}
