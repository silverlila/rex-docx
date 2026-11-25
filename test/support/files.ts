import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs";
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

export async function rexDocx(args: readonly string[], cwd: string): Promise<CliResult> {
  try {
    const { stdout, stderr } = await promisify(execFile)(BIN, [...args], { cwd });
    return { code: 0, stdout, stderr };
  } catch (error) {
    if (!isExecError(error)) throw error;
    return { code: error.code, stdout: error.stdout, stderr: error.stderr };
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

export function readDocument(path: string): DocumentNode {
  return readDocx(new Uint8Array(readFileSync(path))).document;
}
