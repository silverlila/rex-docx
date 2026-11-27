import { readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { decodeState, type PreviewState } from "../src/page/state.ts";
import { saveDialog } from "../src/save.ts";
import { readDocument, rexDocx, startPane, tempCopy, tempDirectory, treeText, workspaces, type OpenPane } from "./support/files.ts";

setDefaultTimeout(30_000);

const opened: OpenPane[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((pane) => pane.stop()));
});

/** A copy of resume.docx in a fresh folder, and a state directory of its own for rex-docx. */
function resumeCopy(): { folder: string; docx: string; env: { XDG_STATE_HOME: string } } {
  const folder = realpathSync(tempCopy("resume.docx"));
  return { folder, docx: join(folder, "resume.docx"), env: { XDG_STATE_HOME: tempDirectory() } };
}

async function open(file: string, cwd: string, env: { XDG_STATE_HOME: string }, savesTo: string | null = null): Promise<OpenPane> {
  const pane = await startPane({ file, cwd, env, savesTo });
  opened.push(pane);
  return pane;
}

function save(args: readonly string[], env: { XDG_STATE_HOME: string }) {
  return rexDocx(["save", ...args, "-b", "block:test"], tempDirectory(), env);
}

/** The only workspace's module, as the pane registry records it. */
function workspaceModule(env: { XDG_STATE_HOME: string }, name: string): string {
  const [workspace] = workspaces(env.XDG_STATE_HOME);
  if (workspace === undefined) throw new Error("no workspace");
  return join(workspace, name);
}

function editFile(path: string, from: string, to: string): void {
  const source = readFileSync(path, "utf8");
  expect(source).toContain(from);
  writeFileSync(path, source.replace(from, to));
}

/** Polls the pane's page state until `accept` takes it. */
async function stateWhen(pane: OpenPane, accept: (state: PreviewState) => boolean): Promise<PreviewState> {
  for (const deadline = Date.now() + 10_000; ; await sleep(50)) {
    const state = decodeState(await (await fetch(new URL("state", pane.pane.url))).text());
    if (accept(state)) return state;
    if (Date.now() > deadline) throw new Error(`the page's state never got there; its save is ${JSON.stringify(state.save)}`);
  }
}

const shows = (text: string) => (state: PreviewState) => state.tree !== null && treeText(state.tree).includes(text);

describe("rex-docx save", () => {
  it("saves to PATH without asking, and later saves write to that file without asking the window", async () => {
    const { folder, docx, env } = resumeCopy();
    const pane = await open(docx, folder, env);
    const to = join(tempDirectory(), "for-review.docx");

    const first = await save([to], env);
    editFile(workspaceModule(env, "resume.tsx"), ">JOHN DOE<", ">JANE ROE<");
    await stateWhen(pane, shows("JANE ROE"));
    const second = await save([], env);

    expect(first).toEqual({ code: 0, stdout: `${to}\n`, stderr: "" });
    expect(second).toEqual({ code: 0, stdout: `${to}\n`, stderr: "" });
    expect(treeText(readDocument(to))).toContain("JANE ROE");
    expect(pane.dialogs()).toEqual([]);
  });

  it("keeps where the document was saved when it is closed and opened again", async () => {
    const { folder, docx, env } = resumeCopy();
    const to = join(tempDirectory(), "for-review.docx");
    const before = await open(docx, folder, env);
    await save([to], env);
    await before.stop();

    const after = await open(docx, folder, env);
    const result = await save([], env);

    expect(result.stdout).toBe(`${to}\n`);
    expect(after.dialogs()).toEqual([]);
  });

  it("asks the window where to save a converted document the first time, starting at the original, and saves there", async () => {
    const { folder, docx, env } = resumeCopy();
    const chosen = join(folder, "resume-final.docx");
    const pane = await open(docx, folder, env, chosen);

    const result = await save([], env);

    expect(result).toEqual({ code: 0, stdout: `${chosen}\n`, stderr: "" });
    expect(pane.dialogs()).toEqual([{ directory: folder, name: "resume.docx", message: null }]);
    expect(treeText(readDocument(chosen))).toContain("JOHN DOE");
  });

  it("writes nothing and exits 0, saying so, when the save dialog is cancelled", async () => {
    const { folder, docx, env } = resumeCopy();
    const pane = await open(docx, folder, env, null);

    const result = await save([], env);

    expect(result).toEqual({ code: 0, stdout: "", stderr: "rex-docx: not saved: the save dialog was cancelled\n" });
    expect(pane.dialogs()).toHaveLength(1);
    expect(readdirSync(folder)).toEqual(["resume.docx"]);
  });

  it("asks again with --ask, starting at the file last saved, and saves there from then on", async () => {
    const { folder, docx, env } = resumeCopy();
    const first = join(tempDirectory(), "draft.docx");
    const chosen = join(folder, "final.docx");
    const pane = await open(docx, folder, env, chosen);
    await save([first], env);

    const asked = await save(["--ask"], env);
    const again = await save([], env);

    expect(asked.stdout).toBe(`${chosen}\n`);
    expect(again.stdout).toBe(`${chosen}\n`);
    expect(pane.dialogs()).toEqual([{ directory: dirname(first), name: basename(first), message: null }]);
  });

  it("starts the dialog for a new document in the folder it was started in, under its name", async () => {
    const started = realpathSync(tempDirectory());
    const env = { XDG_STATE_HOME: tempDirectory() };
    const tsx = (await rexDocx(["new", "letter", "acme"], started, env)).stdout.trimEnd();
    const pane = await open(tsx, started, env, join(started, "acme.docx"));

    await save([], env);

    expect(pane.dialogs()).toEqual([{ directory: started, name: "acme.docx", message: null }]);
    expect(readdirSync(started)).toEqual(["acme.docx"]);
  });

  it("refuses a PATH together with --ask", async () => {
    const result = await save(["out.docx", "--ask"], { XDG_STATE_HOME: tempDirectory() });

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^rex-docx: save takes a PATH or --ask, not both\n/);
  });
});

describe("the save state the page shows", () => {
  it("moves from not saved, to saved, to edited since saved", async () => {
    const { folder, docx, env } = resumeCopy();
    const pane = await open(docx, folder, env);
    const to = join(tempDirectory(), "resume.docx");

    const unsaved = await stateWhen(pane, () => true);
    const before = Date.now();
    await save([to], env);
    const saved = await stateWhen(pane, (state) => state.save?.kind === "saved");
    editFile(workspaceModule(env, "resume.tsx"), ">JOHN DOE<", ">JANE ROE<");
    const edited = await stateWhen(pane, (state) => state.save?.kind === "edited");

    expect(unsaved.save).toEqual({ kind: "unsaved" });
    expect(saved.save).toEqual({ kind: "saved", to, at: expect.any(Number) });
    const at = saved.save?.kind === "saved" ? saved.save.at : 0;
    expect(at).toBeGreaterThanOrEqual(before - 1000);
    expect(at).toBeLessThanOrEqual(Date.now());
    expect(edited.save).toEqual({ kind: "edited", to, at });
    expect(shows("JANE ROE")(edited)).toBe(true);
  });

  it("is still saved when the document is opened again without an edit", async () => {
    const { folder, docx, env } = resumeCopy();
    const to = join(tempDirectory(), "resume.docx");
    const before = await open(docx, folder, env);
    await save([to], env);
    await stateWhen(before, (state) => state.save?.kind === "saved");
    await before.stop();

    const after = await open(docx, folder, env);

    expect((await stateWhen(after, () => true)).save).toMatchObject({ kind: "saved", to });
  });
});

describe("where the save dialog starts", () => {
  const converted = (dropped: number) => ({
    origin: { kind: "docx" as const, path: "/Users/me/Documents/report.docx", dropped, fingerprint: null },
    created: "2026-11-27T10:00:00.000Z",
    saved: null,
  });

  it("says how many things the conversion could not keep, for a user about to replace the original", () => {
    expect(saveDialog({ tsx: "/w/report.tsx", out: "/w/report.docx", workspace: converted(2) })).toEqual({
      directory: "/Users/me/Documents",
      name: "report.docx",
      message: "Converted from report.docx: 2 things could not be kept",
    });
    expect(saveDialog({ tsx: "/w/report.tsx", out: "/w/report.docx", workspace: converted(1) }).message).toBe(
      "Converted from report.docx: 1 thing could not be kept",
    );
  });

  it("starts at the output of a module outside a workspace", () => {
    expect(saveDialog({ tsx: "/docs/letter.tsx", out: "/docs/letter.edited.docx", workspace: null })).toEqual({
      directory: "/docs",
      name: "letter.edited.docx",
      message: null,
    });
  });
});
