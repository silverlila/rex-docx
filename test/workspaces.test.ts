import { copyFileSync, existsSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { rexDocx, startPane, tempCopy, tempDirectory, workspaces, type OpenPane } from "./support/files.ts";

setDefaultTimeout(30_000);

const NEWSLETTER = fileURLToPath(new URL("./fixtures/newsletter.docx", import.meta.url));
const LATER = new Date("2030-01-02T03:04:05.000Z");

const opened: OpenPane[] = [];
afterEach(async () => {
  await Promise.all(opened.splice(0).map((pane) => pane.stop()));
});

function resumeCopy(): { folder: string; docx: string; env: { XDG_STATE_HOME: string } } {
  const folder = realpathSync(tempCopy("resume.docx"));
  return { folder, docx: join(folder, "resume.docx"), env: { XDG_STATE_HOME: tempDirectory() } };
}

async function convert(docx: string, env: { XDG_STATE_HOME: string }): Promise<string> {
  const result = await rexDocx(["convert", docx], dirname(docx), env);
  expect(result.code).toBe(0);
  return result.stdout.trimEnd();
}

async function open(file: string, cwd: string, env: { XDG_STATE_HOME: string }): Promise<OpenPane> {
  const pane = await startPane({ file, cwd, env, savesTo: null });
  opened.push(pane);
  return pane;
}

function changedWarning(docx: string): string {
  return `rex-docx: ${docx} changed since it was converted; this keeps the edits made before. To start over from the new file, run rex-docx forget ${docx} and open it again\n`;
}

describe("reopening a .docx that changed since it was converted", () => {
  it("resumes the workspace with its edit, and says how to start over from the new file", async () => {
    const { docx, env } = resumeCopy();
    const tsx = await convert(docx, env);
    writeFileSync(tsx, "// the edit in progress\n");
    copyFileSync(NEWSLETTER, docx);

    const result = await rexDocx(["convert", docx], tempDirectory(), env);

    expect(result).toEqual({ code: 0, stdout: `${tsx}\n`, stderr: changedWarning(docx) });
    expect(readFileSync(tsx, "utf8")).toBe("// the edit in progress\n");
  });

  it("notices a change that keeps the file's size", async () => {
    const { docx, env } = resumeCopy();
    await convert(docx, env);
    const bytes = readFileSync(docx);
    bytes[100] = (bytes[100] ?? 0) ^ 0xff;
    writeFileSync(docx, bytes);
    utimesSync(docx, LATER, LATER);

    const result = await rexDocx(["convert", docx], tempDirectory(), env);

    expect(result.stderr).toBe(changedWarning(docx));
  });

  it("quotes a path with a space in the command it suggests", async () => {
    const folder = realpathSync(tempDirectory());
    const docx = join(folder, "my resume.docx");
    copyFileSync(fileURLToPath(new URL("./fixtures/resume.docx", import.meta.url)), docx);
    const env = { XDG_STATE_HOME: tempDirectory() };
    await convert(docx, env);
    copyFileSync(NEWSLETTER, docx);

    const result = await rexDocx(["convert", docx], tempDirectory(), env);

    expect(result.stderr).toEndWith(`run rex-docx forget '${docx}' and open it again\n`);
  });

  it("says nothing when the file was only touched", async () => {
    const { docx, env } = resumeCopy();
    await convert(docx, env);
    utimesSync(docx, LATER, LATER);

    const result = await rexDocx(["convert", docx], tempDirectory(), env);

    expect(result.stderr).toBe("");
  });

  it("says nothing when the change is rex-docx saving over the original", async () => {
    const { folder, docx, env } = resumeCopy();
    const pane = await open(docx, folder, env);
    const saved = await rexDocx(["save", docx, "-b", "block:test"], tempDirectory(), env);
    await pane.stop();

    const result = await rexDocx(["convert", docx], tempDirectory(), env);

    expect(saved).toEqual({ code: 0, stdout: `${docx}\n`, stderr: "" });
    expect(result).toEqual({ code: 0, stdout: expect.stringMatching(/resume\.tsx\n$/), stderr: "" });
  });
});

describe("rex-docx ls --all", () => {
  it("lists converted and new workspaces, last edited first, with their origins, save paths and edit times", async () => {
    const { folder, docx, env } = resumeCopy();
    const converted = await convert(docx, env);
    const pane = await open(docx, folder, env);
    const savedTo = join(realpathSync(tempDirectory()), "for-review.docx");
    expect((await rexDocx(["save", savedTo, "-b", "block:test"], tempDirectory(), env)).code).toBe(0);
    await pane.stop();
    const started = (await rexDocx(["new", "acme"], tempDirectory(), env)).stdout.trimEnd();
    const older = new Date("2026-01-02T03:04:05.000Z");
    utimesSync(converted, older, older);
    utimesSync(started, LATER, LATER);

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result).toEqual({
      code: 0,
      stdout: `${started}\tnew\t-\t2030-01-02T03:04:05.000Z\n${converted}\t${docx}\t${savedTo}\t2026-01-02T03:04:05.000Z\n`,
      stderr: "",
    });
  });

  it("lists a document started from a template, before there was only the blank one, as new", async () => {
    const env = { XDG_STATE_HOME: tempDirectory() };
    const started = (await rexDocx(["new", "acme"], tempDirectory(), env)).stdout.trimEnd();
    const record = join(dirname(started), "workspace.json");
    const workspace = JSON.parse(readFileSync(record, "utf8"));
    writeFileSync(record, JSON.stringify({ ...workspace, origin: { kind: "template", template: "letter", folder: workspace.origin.folder } }));

    const result = await rexDocx(["ls", "--all"], tempDirectory(), env);

    expect(result.code).toBe(0);
    expect(result.stdout.split("\t").slice(0, 3)).toEqual([started, "new", "-"]);
  });

  it("prints nothing when there are no workspaces", async () => {
    const result = await rexDocx(["ls", "--all"], tempDirectory(), { XDG_STATE_HOME: tempDirectory() });

    expect(result).toEqual({ code: 0, stdout: "", stderr: "" });
  });
});

describe("rex-docx forget", () => {
  const names = {
    "its original .docx": ({ docx }: { docx: string; tsx: string }) => docx,
    "its .tsx": ({ tsx }: { docx: string; tsx: string }) => tsx,
    "its directory": ({ tsx }: { docx: string; tsx: string }) => dirname(tsx),
  };

  for (const [what, name] of Object.entries(names)) {
    it(`removes the workspace named by ${what}, and prints its directory`, async () => {
      const { docx, env } = resumeCopy();
      const tsx = await convert(docx, env);

      const result = await rexDocx(["forget", name({ docx, tsx })], tempDirectory(), env);

      expect(result).toEqual({ code: 0, stdout: `${dirname(tsx)}\n`, stderr: "" });
      expect(workspaces(env.XDG_STATE_HOME)).toEqual([]);
      expect(existsSync(docx)).toBe(true);
    });
  }

  it("finds the workspace by a .docx named from the current directory, and by one since deleted", async () => {
    const { folder, docx, env } = resumeCopy();
    const first = await convert(docx, env);
    const relative = await rexDocx(["forget", basename(docx)], folder, env);
    await convert(docx, env);
    rmSync(docx);

    const deleted = await rexDocx(["forget", docx], tempDirectory(), env);

    expect(relative.stdout).toBe(`${dirname(first)}\n`);
    expect(deleted.stdout).toBe(`${dirname(first)}\n`);
    expect(workspaces(env.XDG_STATE_HOME)).toEqual([]);
  });

  it("refuses, removing nothing, while a pane shows the document", async () => {
    const { folder, docx, env } = resumeCopy();
    await open(docx, folder, env);

    const result = await rexDocx(["forget", docx], tempDirectory(), env);

    expect(result).toEqual({ code: 1, stdout: "", stderr: `rex-docx: ${docx}: the pane block:test shows this document; close it first\n` });
    expect(workspaces(env.XDG_STATE_HOME)).toHaveLength(1);
  });

  it("exits 1 naming a document no workspace holds", async () => {
    const { docx, env } = resumeCopy();
    await convert(docx, env);

    const result = await rexDocx(["forget", "/nowhere/report.docx"], tempDirectory(), env);

    expect(result).toEqual({ code: 1, stdout: "", stderr: "rex-docx: /nowhere/report.docx: no workspace holds this document\n" });
    expect(workspaces(env.XDG_STATE_HOME)).toHaveLength(1);
  });
});
