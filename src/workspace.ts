/** Workspaces: where rex-docx keeps the documents it creates, so that opening, converting or starting
 *  one writes nothing into the user's folder. Each document has a directory of its own under the
 *  documents directory, `<stem>-<id>/`, holding `<stem>.tsx`, its images under `assets/`, the rendered
 *  `<stem>.docx`, and `workspace.json`, which records where the document came from and when.
 *
 *  A converted .docx's id comes from its real path, so opening the same file again resumes its
 *  workspace and the edits in it; a new document's id is random, so two documents never share one.
 *  A .tsx the user names is used where it is: a workspace is only for what rex-docx creates. */

import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { stateDirectory } from "./registry.ts";

const RECORD = "workspace.json";
/** Hex digits in a workspace's id. */
const ID_LENGTH = 12;

/** Where a document came from: the real path of the .docx it was converted from, or its template. */
export type Origin = { readonly kind: "docx"; readonly path: string } | { readonly kind: "template"; readonly template: string };

/** What `workspace.json` records. `created` is when the workspace was made, in ISO 8601. */
export type Workspace = { readonly origin: Origin; readonly created: string };

/** `$XDG_STATE_HOME/rex-docx/documents`, by default `~/.local/state/rex-docx/documents`. */
export function documentsDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDirectory(env), "documents");
}

/** The module of the workspace for the .docx whose real path is `docx`. The workspace may not exist yet. */
export function docxModule({ documents, docx }: { readonly documents: string; readonly docx: string }): string {
  const stem = basename(docx).replace(/\.docx$/i, "");
  const id = createHash("sha256").update(docx).digest("hex").slice(0, ID_LENGTH);
  return join(realDocuments(documents), `${stem}-${id}`, `${stem}.tsx`);
}

/** The module of a new workspace, not yet made, for a document named `name`. */
export function newModule({ documents, name }: { readonly documents: string; readonly name: string }): string {
  if (name === "" || name === "." || name === ".." || name.includes("/")) {
    throw new Error(`${JSON.stringify(name)} cannot name a document: give a name, not a path`);
  }
  return join(realDocuments(documents), `${name}-${randomBytes(ID_LENGTH / 2).toString("hex")}`, `${name}.tsx`);
}

/** Makes the workspace that will hold `tsx`, recording where its document came from. */
export function startWorkspace({ tsx, origin }: { readonly tsx: string; readonly origin: Origin }): void {
  const directory = dirname(tsx);
  mkdirSync(directory, { recursive: true });
  const workspace: Workspace = { origin, created: new Date().toISOString() };
  writeFileSync(join(directory, RECORD), `${JSON.stringify(workspace, null, 2)}\n`);
}

/** The workspace the module `tsx` lives in, or null when it lives anywhere else. */
export function workspaceOf({ documents, tsx }: { readonly documents: string; readonly tsx: string }): Workspace | null {
  if (!statSync(documents, { throwIfNoEntry: false })?.isDirectory()) return null;
  const folder = dirname(realpathSync(tsx));
  return dirname(folder) === realpathSync(documents) ? readWorkspace(join(folder, RECORD)) : null;
}

/** The documents directory as a real path, made when missing, so the modules in it have real paths
 *  as the pane registry records them. */
function realDocuments(documents: string): string {
  mkdirSync(documents, { recursive: true });
  return realpathSync(documents);
}

function readWorkspace(path: string): Workspace {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(value) || typeof value.created !== "string") throw new Error(`${path}: not a workspace record`);
  return { origin: parseOrigin(path, value.origin), created: value.created };
}

function parseOrigin(path: string, value: unknown): Origin {
  if (isRecord(value) && value.kind === "docx" && typeof value.path === "string") return { kind: "docx", path: value.path };
  if (isRecord(value) && value.kind === "template" && typeof value.template === "string") return { kind: "template", template: value.template };
  throw new Error(`${path}: \`origin\` is neither a .docx nor a template`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
