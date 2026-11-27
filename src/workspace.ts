import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { stateDirectory } from "./registry.ts";

const RECORD = "workspace.json";
const ID_LENGTH = 12;

const DIRECTORY = new RegExp(`^(.+)-[0-9a-f]{${ID_LENGTH}}$`);

export type Fingerprint = { readonly size: number; readonly mtimeMs: number; readonly sha256: string };

export type Origin =
  | { readonly kind: "docx"; readonly path: string; readonly dropped: number; readonly fingerprint: Fingerprint | null }
  | { readonly kind: "template"; readonly template: string; readonly folder: string };

export type Saved = { readonly path: string; readonly at: string };

export type Workspace = { readonly origin: Origin; readonly created: string; readonly saved: Saved | null };

export function documentsDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDirectory(env), "documents");
}

export function docxModule({ documents, docx }: { readonly documents: string; readonly docx: string }): string {
  const stem = basename(docx).replace(/\.docx$/i, "");
  const id = createHash("sha256").update(docx).digest("hex").slice(0, ID_LENGTH);
  return join(realDocuments(documents), `${stem}-${id}`, `${stem}.tsx`);
}

export function newModule({ documents, name }: { readonly documents: string; readonly name: string }): string {
  if (name === "" || name === "." || name === ".." || name.includes("/")) {
    throw new Error(`${JSON.stringify(name)} cannot name a document: give a name, not a path`);
  }
  return join(realDocuments(documents), `${name}-${randomBytes(ID_LENGTH / 2).toString("hex")}`, `${name}.tsx`);
}

export function startWorkspace({ tsx, origin }: { readonly tsx: string; readonly origin: Origin }): void {
  const directory = dirname(tsx);
  mkdirSync(directory, { recursive: true });
  writeWorkspace(join(directory, RECORD), { origin, created: new Date().toISOString(), saved: null });
}

export function recordSave({ tsx, path }: { readonly tsx: string; readonly path: string }): void {
  const record = workspaceRecord(tsx);
  const workspace = readWorkspace(record);
  const origin = originAfterSave(workspace.origin, path);
  writeWorkspace(record, { ...workspace, origin, saved: { path, at: new Date().toISOString() } });
}

function originAfterSave(origin: Origin, path: string): Origin {
  if (origin.kind !== "docx" || realpathSync(path) !== origin.path) return origin;
  return { ...origin, fingerprint: fingerprint(path) };
}

export function fingerprint(path: string): Fingerprint {
  const { size, mtimeMs } = statSync(path);
  return { size, mtimeMs, sha256: sha256Of(path) };
}

export function originalChanged(tsx: string): boolean {
  const { origin } = readWorkspace(workspaceRecord(tsx));
  if (origin.kind !== "docx" || origin.fingerprint === null) return false;
  const recorded = origin.fingerprint;
  const { size, mtimeMs } = statSync(origin.path);
  if (size !== recorded.size) return true;
  if (mtimeMs === recorded.mtimeMs) return false;
  return sha256Of(origin.path) !== recorded.sha256;
}

function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

export type Listed = { readonly directory: string; readonly tsx: string; readonly workspace: Workspace };

export function listWorkspaces(documents: string): Listed[] {
  if (!existsSync(documents)) return [];
  const real = realpathSync(documents);
  return readdirSync(real, { withFileTypes: true }).flatMap((entry) => {
    const stem = DIRECTORY.exec(entry.name)?.[1];
    if (stem === undefined || !entry.isDirectory()) return [];
    const directory = join(real, entry.name);
    return [{ directory, tsx: join(directory, `${stem}.tsx`), workspace: readWorkspace(join(directory, RECORD)) }];
  });
}

export function workspacesByLastEdit(documents: string): { readonly entry: Listed; readonly edited: Date | null }[] {
  const listed = listWorkspaces(documents).map((entry) => ({ entry, edited: statSync(entry.tsx, { throwIfNoEntry: false })?.mtime ?? null }));
  return listed.sort((a, b) => (b.edited?.getTime() ?? 0) - (a.edited?.getTime() ?? 0));
}

export function findWorkspace({ documents, name }: { readonly documents: string; readonly name: string }): Listed | null {
  const path = existsSync(name) ? realpathSync(name) : resolve(name);
  const names = ({ directory, tsx, workspace: { origin } }: Listed): boolean =>
    path === directory || path === tsx || (origin.kind === "docx" && path === origin.path);
  return listWorkspaces(documents).find(names) ?? null;
}

export function workspaceRecord(tsx: string): string {
  return join(dirname(tsx), RECORD);
}

export function workspaceOf({ documents, tsx }: { readonly documents: string; readonly tsx: string }): Workspace | null {
  if (!statSync(documents, { throwIfNoEntry: false })?.isDirectory()) return null;
  const folder = dirname(realpathSync(tsx));
  return dirname(folder) === realpathSync(documents) ? readWorkspace(join(folder, RECORD)) : null;
}

function realDocuments(documents: string): string {
  mkdirSync(documents, { recursive: true });
  return realpathSync(documents);
}

function writeWorkspace(path: string, workspace: Workspace): void {
  writeFileSync(`${path}.tmp`, `${JSON.stringify(workspace, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

function readWorkspace(path: string): Workspace {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(value) || typeof value.created !== "string") throw new Error(`${path}: not a workspace record`);
  return { origin: parseOrigin(path, value.origin), created: value.created, saved: parseSaved(path, value.saved) };
}

function parseOrigin(path: string, value: unknown): Origin {
  if (isRecord(value) && value.kind === "docx" && typeof value.path === "string") {
    const dropped = value.dropped ?? 0;
    if (typeof dropped === "number") return { kind: "docx", path: value.path, dropped, fingerprint: parseFingerprint(path, value.fingerprint) };
  }
  if (isRecord(value) && value.kind === "template" && typeof value.template === "string") {
    const folder = value.folder ?? homedir();
    if (typeof folder === "string") return { kind: "template", template: value.template, folder };
  }
  throw new Error(`${path}: \`origin\` is neither a .docx nor a template`);
}

function parseFingerprint(path: string, value: unknown): Fingerprint | null {
  if (value === undefined || value === null) return null;
  if (isRecord(value) && typeof value.size === "number" && typeof value.mtimeMs === "number" && typeof value.sha256 === "string") {
    return { size: value.size, mtimeMs: value.mtimeMs, sha256: value.sha256 };
  }
  throw new Error(`${path}: \`origin.fingerprint\` is neither null nor { size, mtimeMs, sha256 }`);
}

function parseSaved(path: string, value: unknown): Saved | null {
  if (value === undefined || value === null) return null;
  if (isRecord(value) && typeof value.path === "string" && typeof value.at === "string") return { path: value.path, at: value.at };
  throw new Error(`${path}: \`saved\` is neither null nor { path, at }`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
