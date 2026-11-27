import { createHash } from "node:crypto";
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Pane = {
  readonly file: string;
  readonly tsx: string;
  readonly out: string;
  readonly url: string;
  readonly evalPort: number;
  readonly log: string;
  readonly pid: number;
  readonly rex: { readonly session: string; readonly block: string } | null;
};

export function stateDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(env.XDG_STATE_HOME ?? join(homedir(), ".local", "state"), "rex-docx");
}

export function panesDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return join(stateDirectory(env), "panes");
}

export function logPath(directory: string, pid: number): string {
  return join(directory, `${pid}.log`);
}

export function recordPane(directory: string, pane: Pane): void {
  mkdirSync(directory, { recursive: true });
  const path = entryPath(directory, pane.pid);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(pane, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
}

export function forgetPane(directory: string, pid: number): void {
  rmSync(entryPath(directory, pid), { force: true });
  rmSync(logPath(directory, pid), { force: true });
}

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

export function recordPaneFailure(directory: string, block: string, message: string): void {
  mkdirSync(directory, { recursive: true });
  const path = failurePath(directory, block);
  writeFileSync(`${path}.tmp`, message);
  renameSync(`${path}.tmp`, path);
}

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

export function claimOpening(directory: string, tsx: string): boolean {
  mkdirSync(directory, { recursive: true });
  const path = openingPath(directory, tsx);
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

function readOwner(path: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(path, "utf8"), 10);
    return Number.isNaN(pid) ? null : pid;
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return null;
    throw error;
  }
}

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
