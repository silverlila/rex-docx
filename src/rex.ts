/** The calls `rex-docx` makes to Rex, through the `rex` CLI. */

import { execFile } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

/** Where a new pane goes: beside `block` in `session`, or wherever Rex chooses for what is not given. */
export type Anchor = { readonly session: string | undefined; readonly block: string | undefined };

/** Focuses the pane, and its window if another window is active. */
export async function focusPane({ session, block }: { readonly session: string; readonly block: string }): Promise<void> {
  await rex(["focus", "-s", session, block]);
}

/** Where Rex installs its CLI. Rex puts it on the PATH of its terminals, but not of the actions it
 *  runs, so the Shift+Cmd+D action's `rex-docx open` finds it here (as rex-browser does). */
const INSTALLED_REX = join(
  homedir(),
  "Library/Application Support/com.superlogical.rex/RexServer/Versions/Current/Rex Server.app/Contents/MacOS/rex",
);

export function rexProgram(): string {
  const onPath = (process.env.PATH ?? "")
    .split(delimiter)
    .filter((directory) => directory !== "")
    .map((directory) => join(directory, "rex"))
    .find((candidate) => isExecutable(candidate));
  return onPath ?? INSTALLED_REX;
}

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** This program, which the new pane runs as `rex-docx pane PATH`: the compiled binary itself, whose
 *  modules live under /$bunfs/, or else Bun running bin/rex-docx. Both are absolute paths, so the
 *  pane's PATH does not matter. */
const REX_DOCX: readonly string[] = Bun.main.startsWith("/$bunfs/")
  ? [process.execPath]
  : [process.execPath, fileURLToPath(new URL("../bin/rex-docx", import.meta.url))];

/** The variable that tells a new pane which block it was opened beside, so it can show what the agent
 *  there is doing. `rex split` passes no variables of its own, so the pane's command sets it with env. */
export const BESIDE = "REX_DOCX_BESIDE";

/** Splits a pane running `rex-docx pane PATH` beside the anchor, labelled with the file's name, and
 *  returns its block id. */
export async function openPane({ path, anchor, focus }: { readonly path: string; readonly anchor: Anchor; readonly focus: boolean }): Promise<string> {
  const stdout = await rex([
    "split",
    ...(anchor.session === undefined ? [] : ["-s", anchor.session]),
    ...(anchor.block === undefined ? [] : ["-b", anchor.block]),
    "--label",
    basename(path),
    `--focus=${focus}`,
    "--json",
    "--",
    ...(anchor.block === undefined ? [] : ["/usr/bin/env", `${BESIDE}=${anchor.block}`]),
    ...REX_DOCX,
    "pane",
    path,
  ]);
  const result: unknown = JSON.parse(stdout);
  if (
    typeof result !== "object" ||
    result === null ||
    !("block_ids" in result) ||
    !Array.isArray(result.block_ids) ||
    typeof result.block_ids[0] !== "string"
  ) {
    throw new Error(`rex split returned no block id: ${stdout.trim()}`);
  }
  return result.block_ids[0];
}

/** The session of the Rex pane this process runs in, which Rex finds from its `REX_BLOCK`. Newer Rex
 *  versions set only `REX_BLOCK` in a pane, not `REX_SESSION`. */
export async function currentSession(): Promise<string> {
  const stdout = await rex(["whoami", "--json"]);
  const result: unknown = JSON.parse(stdout);
  if (typeof result !== "object" || result === null || !("session_id" in result) || typeof result.session_id !== "string") {
    throw new Error(`rex whoami returned no session id: ${stdout.trim()}`);
  }
  return result.session_id;
}

/** Loads the config file as `rex config check` does, with this rex's own Lua, and fails with the errors
 *  Rex found in it. */
export async function checkConfig(path: string): Promise<void> {
  try {
    await promisify(execFile)(rexProgram(), ["config", "check", "--json", path]);
  } catch (error) {
    const errors = configErrors(outputOf(error, "stdout"));
    throw new Error(`rex config check: ${errors.length > 0 ? errors.join("\n") : failure(error)}`);
  }
}

/** The errors in `rex config check --json`'s report, as `source: message` lines. */
function configErrors(report: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(report);
  } catch {
    return [];
  }
  if (typeof parsed !== "object" || parsed === null || !("diagnostics" in parsed) || !Array.isArray(parsed.diagnostics)) return [];
  const diagnostics: unknown[] = parsed.diagnostics;
  return diagnostics.filter(isError).map((diagnostic) => `${diagnostic.source}: ${diagnostic.message}`);
}

function isError(diagnostic: unknown): diagnostic is { severity: "error"; source: string; message: string } {
  return (
    typeof diagnostic === "object" &&
    diagnostic !== null &&
    "severity" in diagnostic &&
    diagnostic.severity === "error" &&
    "source" in diagnostic &&
    typeof diagnostic.source === "string" &&
    "message" in diagnostic &&
    typeof diagnostic.message === "string"
  );
}

/** Makes the Rex server read its config file again. */
export async function reloadConfig(): Promise<void> {
  await rex(["config", "reload"]);
}

async function rex(args: readonly string[]): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(rexProgram(), [...args]);
    return stdout;
  } catch (error) {
    throw new Error(`rex ${args[0]}: ${failure(error)}`);
  }
}

/** What a failed `rex` said on stderr, or else why it could not run. */
function failure(error: unknown): string {
  return outputOf(error, "stderr").trim() || (error instanceof Error ? error.message : String(error));
}

/** What a failed `rex` wrote to the stream, which `execFile` keeps on its error. */
function outputOf(error: unknown, stream: "stdout" | "stderr"): string {
  return typeof error === "object" && error !== null && stream in error ? String(Reflect.get(error, stream)) : "";
}
