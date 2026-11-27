/**
 * Moving the workspaces out of the folder rex-docx used before ~/.rex-docx:
 * `$XDG_STATE_HOME/rex-docx`, by default ~/.local/state/rex-docx.
 *
 * A pane holds its .tsx by path, so nothing moves while a pane from the old folder runs, or a pane from
 * either folder shows a workspace in the old one. The command that finds the move waiting still runs
 * and may start workspaces in ~/.rex-docx, so each workspace moves in on its own, beside those; one whose
 * name is already taken there stays where it is. The old folder's panes/ holds only the entries and logs
 * of panes that have ended by then. A move that fails is a warning, never a reason for a command to fail.
 * A home given as REX_DOCX_HOME is never filled from the old folder.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmdirSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { livePanes, panesDirectory } from "./registry.ts";
import { documentsDirectory } from "./workspace.ts";

export function moveOldWorkspaces(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.REX_DOCX_HOME) return null;
  const old = join(env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "rex-docx");
  const from = join(old, "documents");
  const to = documentsDirectory(env);
  try {
    const names = existsSync(from) ? readdirSync(from) : [];
    if (names.length === 0) return null;
    if (paneShowsOldFolder({ old, from, env })) {
      return `rex-docx: the workspaces stay in ${from} while a document pane opened from there is open; close it, and the next rex-docx command moves them to ${to}`;
    }
    mkdirSync(to, { recursive: true });
    const left = names.filter((name) => !moveInto(join(from, name), join(to, name)));
    if (left.length > 0) {
      return `rex-docx: ${left.join(", ")} stayed in ${from}: ${to} already has a workspace by that name`;
    }
    rmSync(join(old, "panes"), { recursive: true, force: true });
    removeIfEmpty(from);
    removeIfEmpty(old);
    return `rex-docx: moved the workspaces from ${from} to ${to}`;
  } catch (error) {
    return `rex-docx: could not move the workspaces from ${from} to ${to}: ${error instanceof Error ? error.message : String(error)}`;
  }
}

function paneShowsOldFolder({ old, from, env }: { readonly old: string; readonly from: string; readonly env: NodeJS.ProcessEnv }): boolean {
  if (livePanes(join(old, "panes")).length > 0) return true;
  const inside = realpathSync(from) + sep;
  return livePanes(panesDirectory(env)).some((pane) => pane.tsx.startsWith(inside));
}

/** Whether the workspace is in `to` now, moved by this call or by another rex-docx at the same time. */
function moveInto(from: string, to: string): boolean {
  try {
    renameSync(from, to);
    return true;
  } catch (error) {
    if (isErrorCode(error, "ENOENT")) return true;
    if (isErrorCode(error, "ENOTEMPTY") || isErrorCode(error, "EEXIST")) return false;
    if (!isErrorCode(error, "EXDEV")) throw error;
  }
  const copy = `${to}.moving-${process.pid}`;
  cpSync(from, copy, { recursive: true, errorOnExist: true, force: false });
  try {
    renameSync(copy, to);
  } catch (error) {
    rmSync(copy, { recursive: true, force: true });
    if (isErrorCode(error, "ENOTEMPTY") || isErrorCode(error, "EEXIST")) return false;
    throw error;
  }
  rmSync(from, { recursive: true, force: true });
  return true;
}

function removeIfEmpty(directory: string): void {
  try {
    rmdirSync(directory);
  } catch (error) {
    if (!isErrorCode(error, "ENOTEMPTY") && !isErrorCode(error, "ENOENT")) throw error;
  }
}

function isErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
