/** The open document panes. Each `rex-docx pane` records itself as `<pid>.json` in one directory while
 *  it runs and removes the file on exit; a pane killed before it could is recognised by its dead pid. */

import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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
  /** Ladybird's DevTools port, through which the page can be read. */
  readonly devtoolsPort: number;
  /** Where the pane's server writes its diagnostics, since the terminal belongs to Ladybird. */
  readonly log: string;
  readonly pid: number;
  /** The Rex pane it runs in, or null when it was started outside Rex. */
  readonly rex: { readonly session: string; readonly block: string } | null;
};

/** `$XDG_STATE_HOME/rex-docx/panes`, by default `~/.local/state/rex-docx/panes`. */
export function panesDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "rex-docx", "panes");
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
    .map((name) => parsePane(join(directory, name)))
    .filter((pane) => isRunning(pane.pid))
    .sort((a, b) => a.pid - b.pid);
}

function entryPath(directory: string, pid: number): string {
  return join(directory, `${pid}.json`);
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
  const { file, tsx, out, url, devtoolsPort, log, pid, rex } = value;
  if (
    typeof file !== "string" ||
    typeof tsx !== "string" ||
    typeof out !== "string" ||
    typeof url !== "string" ||
    typeof devtoolsPort !== "number" ||
    typeof log !== "string" ||
    typeof pid !== "number"
  ) {
    throw new Error(`${path}: not a pane entry`);
  }
  return { file, tsx, out, url, devtoolsPort, log, pid, rex: parseRex(path, rex) };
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
