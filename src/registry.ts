/** The open document panes. Each `rex-docx pane` records itself as `<pid>.json` in one directory while
 *  it runs and removes the file on exit; a pane killed before it could is recognised by its dead pid. */

import { createHash } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Pane = {
  /** The file the pane was opened with, .docx or .tsx. */
  readonly file: string;
  /** The module it renders: the document's identity. */
  readonly tsx: string;
  /** Where each good render is written. */
  readonly out: string;
  /** The preview page. */
  readonly url: string;
  /** Where the pane evaluates JavaScript in its page (see evaluate.ts). */
  readonly evalPort: number;
  /** Where the pane's server writes its diagnostics, since the preview window covers its terminal. */
  readonly log: string;
  readonly pid: number;
  /** The Rex pane it runs in, or null when it was started outside Rex. */
  readonly rex: { readonly session: string; readonly block: string } | null;
};

/** `$XDG_STATE_HOME/rex-docx`, by default `~/.local/state/rex-docx`: where rex-docx keeps its state. */
export function stateDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "rex-docx");
}

/** `$XDG_STATE_HOME/rex-docx/panes`, by default `~/.local/state/rex-docx/panes`. */
export function panesDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDirectory(env), "panes");
}

export function logPath(directory: string, pid: number): string {
  return join(directory, `${pid}.log`);
}

/** Written whole under a temporary name and renamed, so a reader never sees half an entry. */
export function recordPane(directory: string, pane: Pane): void {
  mkdirSync(directory, { recursive: true });
  const path = entryPath(directory, pane.pid);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(pane, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

/** Removes the pane's entry and its log. */
export function forgetPane(directory: string, pid: number): void {
  rmSync(entryPath(directory, pid), { force: true });
  rmSync(logPath(directory, pid), { force: true });
}

/** The recorded panes whose process is still running, oldest pid first. */
export function livePanes(directory: string): Pane[] {
  let names: string[];
  try {
    names = readdirSync(directory);
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return [];
    throw error;
  }
  return names
    .filter((name) => /^\d+\.json$/.test(name))
    .flatMap((name) => readPane(join(directory, name)))
    .filter((pane) => isRunning(pane.pid))
    .sort((a, b) => a.pid - b.pid);
}

/** A pane that cannot start leaves why, keyed by its Rex block, for the `rex-docx open` waiting on it. */
export function recordPaneFailure(directory: string, block: string, message: string): void {
  mkdirSync(directory, { recursive: true });
  const path = failurePath(directory, block);
  writeFileSync(`${path}.tmp`, message);
  renameSync(`${path}.tmp`, path);
}

/** The failure the pane in `block` recorded, removed as it is read; null when it recorded none. */
export function takePaneFailure(directory: string, block: string): string | null {
  const path = failurePath(directory, block);
  try {
    const message = readFileSync(path, "utf8");
    rmSync(path, { force: true });
    return message;
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return null;
    throw error;
  }
}

/** Claims the opening of a pane for the document `tsx`, so two `rex-docx open`s cannot both split one.
 *  False while another running process holds the claim; a claim left by a dead process is taken over. */
export function claimOpening(directory: string, tsx: string): boolean {
  mkdirSync(directory, { recursive: true });
  const path = openingPath(directory, tsx);
  // Linking a written file into place creates the claim with its pid already in it, or fails.
  const written = `${path}.${process.pid}.tmp`;
  writeFileSync(written, String(process.pid));
  try {
    for (;;) {
      try {
        linkSync(written, path);
        return true;
      } catch (error) {
        if (!isErrorCode(error, "EEXIST")) throw error;
      }
      const owner = readOwner(path);
      if (owner !== null && isRunning(owner)) return false;
      rmSync(path, { force: true });
    }
  } finally {
    rmSync(written, { force: true });
  }
}

export function releaseOpening(directory: string, tsx: string): void {
  rmSync(openingPath(directory, tsx), { force: true });
}

function entryPath(directory: string, pid: number): string {
  return join(directory, `${pid}.json`);
}

function failurePath(directory: string, block: string): string {
  return join(directory, `failed-${block.replace(/[^\w-]/g, "_")}.txt`);
}

function openingPath(directory: string, tsx: string): string {
  return join(directory, `opening-${createHash("sha256").update(tsx).digest("hex").slice(0, 24)}`);
}

/** The pid in a claim file, or null when the file is gone or not yet written. */
function readOwner(path: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(path, "utf8"), 10);
    return Number.isNaN(pid) ? null : pid;
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return null;
    throw error;
  }
}

/** The entry, or none when its pane removed it between listing the directory and reading it. */
function readPane(path: string): Pane[] {
  try {
    return [parsePane(path)];
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return [];
    throw error;
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (isErrorCode(error, "ESRCH")) return false;
    if (isErrorCode(error, "EPERM")) return true;
    throw error;
  }
}

function parsePane(path: string): Pane {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(value)) throw new Error(`${path}: not a pane entry`);
  const { file, tsx, out, url, evalPort, log, pid, rex } = value;
  if (
    typeof file !== "string" ||
    typeof tsx !== "string" ||
    typeof out !== "string" ||
    typeof url !== "string" ||
    typeof evalPort !== "number" ||
    typeof log !== "string" ||
    typeof pid !== "number"
  ) {
    throw new Error(`${path}: not a pane entry`);
  }
  return { file, tsx, out, url, evalPort, log, pid, rex: parseRex(path, rex) };
}

function parseRex(path: string, value: unknown): Pane["rex"] {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.session !== "string" || typeof value.block !== "string") {
    throw new Error(`${path}: \`rex\` is neither null nor { session, block }`);
  }
  return { session: value.session, block: value.block };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
