/**
 * Every temporary file a test run makes, its own and those of the rex-docx processes its tests start,
 * goes into one folder, `rex-docx-tests-<pid>-*` in the system's temporary folder, which is removed
 * when the run ends.
 *
 * bunfig.toml preloads this module, because `bun test` runs no exit handlers and an `afterAll` runs once
 * for the whole run only from a preload. TMPDIR points into the folder: processes started through
 * node:child_process inherit it, while `Bun.spawn` keeps the environment the run began with, so every
 * `Bun.spawn` a test reaches passes `env: process.env`. A run that never reaches its end, killed say,
 * leaves its folder behind, so each run first removes the folders of runs whose process is gone.
 *
 * Some tests take the permissions off a folder and put them back afterwards; a run killed in between
 * leaves that folder locked, so removal unlocks first. A folder that still cannot be removed, such as
 * another user's, is left: tidying must never stop a run.
 */

import { afterAll } from "bun:test";
import { chmodSync, lstatSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SYSTEM = tmpdir();
const FOLDER = /^rex-docx-tests-(\d+)-/;

for (const name of readdirSync(SYSTEM)) {
  const pid = FOLDER.exec(name)?.[1];
  if (pid !== undefined && !isRunning(Number(pid))) remove(join(SYSTEM, name));
}

const RUN = mkdtempSync(join(SYSTEM, `rex-docx-tests-${process.pid}-`));
process.env.TMPDIR = RUN;
process.env.REX_DOCX_TEST_RUN = RUN;
afterAll(() => remove(RUN));

function remove(folder: string): void {
  try {
    unlock(folder);
    rmSync(folder, { recursive: true, force: true });
  } catch {}
}

function unlock(folder: string): void {
  chmodSync(folder, 0o700);
  for (const entry of readdirSync(folder)) {
    const path = join(folder, entry);
    if (lstatSync(path).isDirectory()) unlock(path);
  }
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}
