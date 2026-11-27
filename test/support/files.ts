import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { DocumentNode, Node } from "@react-docx/core";
import { readDocx } from "@react-docx/core/reader";
import { livePanes, type Pane } from "../../src/registry.ts";

const BIN = fileURLToPath(new URL("../../bin/rex-docx", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));
const FAKE_WINDOW = fileURLToPath(new URL("./window.ts", import.meta.url));

/** A fresh directory under the system temp directory, outside this repo. */
export function tempDirectory(): string {
  return mkdtempSync(join(tmpdir(), "rex-docx-test-"));
}

/** Copies a fixture into a fresh temp directory and returns that directory. */
export function tempCopy(fixture: string): string {
  const directory = tempDirectory();
  copyFileSync(join(FIXTURES, fixture), join(directory, fixture));
  return directory;
}

export type CliResult = { readonly code: number; readonly stdout: string; readonly stderr: string };

/** This process's environment with `env` laid over it, and rex-docx's state, its workspaces among it,
 *  in a fresh temp directory unless `env` names one, so a test never writes to the user's. */
function cliEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return { ...process.env, XDG_STATE_HOME: tempDirectory(), ...env };
}

/** Runs the CLI in `cwd`, with `env` laid over this process's environment. */
export async function rexDocx(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<CliResult> {
  try {
    const { stdout, stderr } = await promisify(execFile)(BIN, [...args], { cwd, env: cliEnvironment(env) });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (!isExecError(error)) throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
  }
}

export type Served = {
  readonly url: string;
  /** Everything the server has written to stderr so far. */
  readonly stderr: () => string;
  readonly stop: () => void;
};

/** Starts `rex-docx serve` and resolves with the URL it prints as its first line. */
export async function serveDocument(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<Served> {
  const child = spawn(BIN, ["serve", ...args], { cwd, env: cliEnvironment(env) });
  let stdout = "";
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const url = await new Promise<string>((resolve, reject) => {
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      stdout += chunk;
      const end = stdout.indexOf("\n");
      if (end !== -1) resolve(stdout.slice(0, end));
    });
    child.once("exit", (code) => reject(new Error(`rex-docx serve exited ${code} before printing a URL:\n${stderr}`)));
  });
  return { url, stderr: () => stderr, stop: () => child.kill() };
}

export type OpenPane = {
  /** The pane's registry entry. */
  readonly pane: Pane;
  /** The save dialogs the window was asked to show, in order. */
  readonly dialogs: () => unknown[];
  readonly stop: () => Promise<void>;
};

/** Runs `rex-docx pane FILE` in the Rex block `block:test`, with the preview window stood in for by
 *  test/support/window.ts, which answers each save dialog with `savesTo`, or cancels it when that is
 *  null. Resolves once the pane has recorded itself in the registry under `env.XDG_STATE_HOME`. */
export async function startPane({
  file,
  cwd,
  env,
  savesTo,
}: {
  readonly file: string;
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv & { readonly XDG_STATE_HOME: string };
  readonly savesTo: string | null;
}): Promise<OpenPane> {
  const bin = tempDirectory();
  const window = join(bin, "window");
  writeFileSync(window, `#!/bin/sh\nexec "${process.execPath}" "${FAKE_WINDOW}" "$@"\n`);
  chmodSync(window, 0o755);
  const log = join(bin, "dialogs.jsonl");
  writeFileSync(log, "");
  const child = spawn(BIN, ["pane", file], {
    cwd,
    stdio: ["ignore", "ignore", "pipe"],
    env: {
      ...cliEnvironment(env),
      REX_SESSION: "session:test",
      REX_BLOCK: "block:test",
      REX_DOCX_BESIDE: "",
      REX_DOCX_PREVIEW_WINDOW: window,
      FAKE_WINDOW_LOG: log,
      FAKE_WINDOW_SAVES_TO: savesTo ?? "",
    },
  });
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const panes = join(env.XDG_STATE_HOME, "rex-docx", "panes");
  const stop = async (): Promise<void> => {
    if (child.exitCode !== null) return;
    const exited = once(child, "exit");
    child.kill();
    await exited;
  };
  for (const deadline = Date.now() + 15_000; ; await sleep(50)) {
    const pane = livePanes(panes).find((entry) => entry.pid === child.pid);
    if (pane !== undefined) {
      const dialogs = (): unknown[] => readFileSync(log, "utf8").split("\n").filter((line) => line !== "").map((line) => JSON.parse(line));
      return { pane, dialogs, stop };
    }
    if (child.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(`rex-docx pane did not start:\n${stderr}`);
    }
  }
}

function isExecError(error: unknown): error is { code: number; stdout: string; stderr: string } {
  return typeof error === "object" && error !== null && "code" in error && typeof error.code === "number";
}

/** Every string in the tree, in document order. */
export function treeText(node: DocumentNode | Node | string): string {
  if (typeof node === "string") return node;
  return node.children.map((child) => treeText(child)).join("");
}

export function countKind(node: DocumentNode | Node | string, kind: string): number {
  if (typeof node === "string") return 0;
  return (node.type === kind ? 1 : 0) + node.children.reduce((sum, child) => sum + countKind(child, kind), 0);
}

/** The workspaces rex-docx keeps under the state directory `state` (its `XDG_STATE_HOME`), as real paths. */
export function workspaces(state: string): string[] {
  const documents = join(state, "rex-docx", "documents");
  if (!existsSync(documents)) return [];
  return readdirSync(documents).map((name) => realpathSync(join(documents, name)));
}

export function readDocument(path: string): DocumentNode {
  return readDocx(new Uint8Array(readFileSync(path))).document;
}
