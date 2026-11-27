import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { listWorkspaces, type Listed } from "./workspace.ts";

/** How many folders down from the one searched documents are looked for. */
const DEPTH = 2;

/** Folders never looked in by name: dependencies. Hidden folders are skipped too. */
const SKIPPED_NAMES = new Set(["node_modules"]);

/** Folders never descended into from above: the home folders macOS asks the person about before letting
 *  Rex read them (and ~/Library, parts of which it guards the same way), so that opening the picker in
 *  ~ never raises a privacy prompt; and /Volumes, where a scan would wake external and network drives.
 *  Each is still searched when it is the folder searched. */
function skippedFolders(): Set<string> {
  const home = process.env.HOME || homedir();
  const guarded = ["Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures"];
  return new Set([...guarded.map((name) => join(home, name)), "/Volumes"]);
}

/** The documents a person may want to open, as `rex-docx open` takes them: the workspaces' first, last
 *  edited first, then the .docx and react-docx .tsx files in and under `folder`, last modified first;
 *  each once. A file a workspace was saved to is left to that workspace, so picking it resumes the
 *  edits instead of converting the saved copy into a second workspace. */
export function listDocuments({ documents, folder }: { readonly documents: string; readonly folder: string }): string[] {
  const workspaces = editedWorkspaces(documents);
  const savedTo = new Set(workspaces.flatMap(({ workspace: { saved } }) => (saved === null ? [] : [realPath(saved.path)])));
  const under = documentsUnder(realpathSync(folder)).filter((path) => !savedTo.has(path));
  return [...new Set([...workspaces.map(openedBy), ...under])];
}

function realPath(path: string): string {
  return existsSync(path) ? realpathSync(path) : path;
}

/** The workspaces, last edited first. One whose conversion stopped before writing its .tsx has nothing
 *  to open. */
function editedWorkspaces(documents: string): Listed[] {
  const edited = listWorkspaces(documents).flatMap((entry) => {
    const stat = statSync(entry.tsx, { throwIfNoEntry: false });
    return stat === undefined ? [] : [{ entry, edited: stat.mtimeMs }];
  });
  edited.sort((a, b) => b.edited - a.edited);
  return edited.map(({ entry }) => entry);
}

/** The file that opens a workspace's document: the .docx it came from while that is still there, which
 *  resumes the workspace, or else its .tsx. */
function openedBy({ tsx, workspace: { origin } }: Listed): string {
  return origin.kind === "docx" && existsSync(origin.path) ? origin.path : tsx;
}

/** A file deleted while the search runs, such as a temporary file Word removes, is left out. */
function documentsUnder(folder: string): string[] {
  const found = filesUnder(folder, DEPTH, skippedFolders()).filter(isDocument).flatMap((path) => {
    const stat = statSync(path, { throwIfNoEntry: false });
    return stat === undefined ? [] : [{ path, modified: stat.mtimeMs }];
  });
  found.sort((a, b) => b.modified - a.modified);
  return found.map(({ path }) => path);
}

function filesUnder(folder: string, depth: number, skipped: ReadonlySet<string>): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name.startsWith(".")) return [];
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return depth > 0 && !SKIPPED_NAMES.has(entry.name) && !skipped.has(path) ? filesInSubfolder(path, depth - 1, skipped) : [];
    }
    return entry.isFile() ? [path] : [];
  });
}

/** A subfolder this user may not read, or one deleted while the search runs, holds nothing to list; the
 *  search goes on past it, as find does. */
function filesInSubfolder(folder: string, depth: number, skipped: ReadonlySet<string>): string[] {
  try {
    return filesUnder(folder, depth, skipped);
  } catch (error) {
    if (isUnreadable(error)) return [];
    throw error;
  }
}

function isUnreadable(error: unknown): boolean {
  return error instanceof Error && "code" in error && ["EACCES", "EPERM", "ENOENT", "ENOTDIR"].includes(String(error.code));
}

/** A .docx other than the lock file Word keeps beside one it has open (`~$name.docx`), or a .tsx that
 *  imports react-docx. A .tsx this user may not read, or one deleted since it was found, is not one. */
function isDocument(path: string): boolean {
  const name = basename(path);
  if (name.startsWith("~$")) return false;
  const extension = extname(name).toLowerCase();
  if (extension === ".docx") return true;
  if (extension !== ".tsx") return false;
  try {
    return readFileSync(path, "utf8").includes("@react-docx/core");
  } catch (error) {
    if (isUnreadable(error)) return false;
    throw error;
  }
}
