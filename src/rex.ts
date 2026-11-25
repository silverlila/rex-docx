/** The calls `rex-docx` makes to Rex, through the `rex` CLI. */

import { execFile } from "node:child_process";
import { promisify } from "node:util";

/** Where a new pane goes: beside `block` in `session`, or wherever Rex chooses for what is not given. */
export type Anchor = { readonly session: string | undefined; readonly block: string | undefined };

/** Focuses the pane, and its window if another window is active. */
export async function focusPane({ session, block }: { readonly session: string; readonly block: string }): Promise<void> {
  await rex(["focus", "-s", session, block]);
}

/** Runs the `docx_open` action from docx.lua, which splits a pane running `rex-docx pane PATH` beside
 *  the anchor without taking focus, and returns the new pane's block id. */
export async function openPane({ path, anchor }: { readonly path: string; readonly anchor: Anchor }): Promise<string> {
  const stdout = await rex([
    "do",
    ...(anchor.session === undefined ? [] : ["-s", anchor.session]),
    ...(anchor.block === undefined ? [] : ["-b", anchor.block]),
    "docx_open",
    "--args",
    JSON.stringify({ path, focus: false }),
    "--json",
  ]);
  const result: unknown = JSON.parse(stdout);
  if (typeof result !== "object" || result === null || !("block_id" in result) || typeof result.block_id !== "string") {
    throw new Error(`docx_open returned no block_id: ${stdout.trim()} (is docx.lua loaded? run install.sh)`);
  }
  return result.block_id;
}

async function rex(args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)("rex", [...args]);
    return stdout;
  } catch (error) {
    const stderr = typeof error === "object" && error !== null && "stderr" in error ? String(error.stderr).trim() : "";
    throw new Error(`rex ${args[0]}: ${stderr || (error instanceof Error ? error.message : String(error))}`);
  }
}
