import { cpSync, existsSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it, setDefaultTimeout } from "bun:test";
import { recordPane } from "../src/registry.ts";
import { rexDocx, tempDirectory } from "./support/files.ts";
import { exitedPid, paneEntry } from "./support/panes.ts";

setDefaultTimeout(30_000);

type Machine = { readonly home: string; readonly old: string; readonly env: NodeJS.ProcessEnv };

function machine({ xdgStateHome }: { readonly xdgStateHome: boolean }): Machine {
  const home = realpathSync(tempDirectory());
  const state = xdgStateHome ? join(home, "state") : join(home, ".local", "state");
  return {
    home,
    old: join(state, "rex-docx"),
    env: { HOME: home, XDG_STATE_HOME: xdgStateHome ? state : undefined, REX_DOCX_HOME: undefined },
  };
}

async function startedInOldHome(old: string, name: string): Promise<string> {
  const started = await rexDocx(["new", name], tempDirectory(), { REX_DOCX_HOME: old });
  expect(started.code).toBe(0);
  return started.stdout.trimEnd();
}

function movedTsx(home: string, tsx: string): string {
  return join(home, ".rex-docx", "documents", basename(dirname(tsx)), basename(tsx));
}

describe("workspaces in the folder rex-docx used before ~/.rex-docx", () => {
  it("move from $XDG_STATE_HOME/rex-docx to ~/.rex-docx on the first command, which says so once", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");

    const first = await rexDocx(["ls", "--all"], tempDirectory(), env);
    const second = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(first.stderr).toBe(`rex-docx: moved the workspaces from ${join(old, "documents")} to ${join(home, ".rex-docx", "documents")}\n`);
    expect(first.stdout.split("\t").slice(0, 2)).toEqual([movedTsx(home, tsx), "new"]);
    expect(existsSync(movedTsx(home, tsx))).toBe(true);
    expect(existsSync(old)).toBe(false);
    expect(second).toEqual({ code: 0, stdout: first.stdout, stderr: "" });
  });

  it("move from ~/.local/state/rex-docx when XDG_STATE_HOME is not set", async () => {
    const { home, old, env } = machine({ xdgStateHome: false });
    const tsx = await startedInOldHome(old, "acme");

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.code).toBe(0);
    expect(result.stdout.split("\t")[0]).toBe(movedTsx(home, tsx));
    expect(existsSync(old)).toBe(false);
  });

  it("move once the panes opened from the old folder have ended, leaving their entries behind", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    recordPane(join(old, "panes"), paneEntry(tsx, { pid: await exitedPid() }));

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.code).toBe(0);
    expect(existsSync(movedTsx(home, tsx))).toBe(true);
    expect(existsSync(old)).toBe(false);
  });

  it("stay where they are while a pane opened from the old folder is open, and say why", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    recordPane(join(old, "panes"), paneEntry(tsx, { pid: process.pid }));

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result).toEqual({
      code: 0,
      stdout: "",
      stderr: `rex-docx: the workspaces stay in ${join(old, "documents")} while a document pane opened from there is open; close it, and the next rex-docx command moves them to ${join(home, ".rex-docx", "documents")}\n`,
    });
    expect(existsSync(tsx)).toBe(true);
    expect(existsSync(join(home, ".rex-docx"))).toBe(false);
  });

  it("never move into a home given as REX_DOCX_HOME", async () => {
    const { old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    const given = tempDirectory();

    const result = await rexDocx(["ls", "--all"], tempDirectory(), { ...env, REX_DOCX_HOME: given });

    expect(result).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(existsSync(tsx)).toBe(true);
  });

  it("move in beside the workspaces a command started in ~/.rex-docx while the move waited for a pane", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    const pane = join(old, "panes");
    recordPane(pane, paneEntry(tsx, { pid: process.pid }));
    const other = (await rexDocx(["new", "other"], tempDirectory(), env)).stdout.trimEnd();
    rmSync(pane, { recursive: true });

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.code).toBe(0);
    expect(result.stderr).toStartWith("rex-docx: moved the workspaces from ");
    expect(result.stdout.split("\n").map((line) => line.split("\t")[0]).sort()).toEqual([movedTsx(home, tsx), other, ""].sort());
    expect(existsSync(old)).toBe(false);
  });

  it("leave a workspace whose name ~/.rex-docx already has where it is, and name it", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    const name = basename(dirname(tsx));
    cpSync(dirname(tsx), join(home, ".rex-docx", "documents", name), { recursive: true });

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.stderr).toBe(`rex-docx: ${name} stayed in ${join(old, "documents")}: ${join(home, ".rex-docx", "documents")} already has a workspace by that name\n`);
    expect(existsSync(tsx)).toBe(true);
  });

  it("stay where they are while a pane from ~/.rex-docx shows one of them", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    recordPane(join(home, ".rex-docx", "panes"), paneEntry(tsx, { pid: process.pid }));

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.stderr).toStartWith(`rex-docx: the workspaces stay in ${join(old, "documents")} while a document pane`);
    expect(existsSync(tsx)).toBe(true);
  });

  it("warn when the move fails, and run the command anyway", async () => {
    const { home, old, env } = machine({ xdgStateHome: true });
    const tsx = await startedInOldHome(old, "acme");
    writeFileSync(join(home, ".rex-docx"), "");

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.code).toBe(0);
    expect(result.stderr).toStartWith(`rex-docx: could not move the workspaces from ${join(old, "documents")} to ${join(home, ".rex-docx", "documents")}: `);
    expect(existsSync(tsx)).toBe(true);
  });
});
