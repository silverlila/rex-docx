import { execFile, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { DocumentNode, Node } from "@react-docx/core";
import { readDocx } from "@react-docx/core/reader";

const BIN = fileURLToPath(new URL("../../bin/rex-docx", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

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
