import { chmodSync, mkdirSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import { rexDocx, startPane, tempCopy, tempDirectory, type OpenPane } from "./support/files.ts";

setDefaultTimeout(30_000);

const REACT_DOCX = 'import { Document } from "@react-docx/core";\nexport default () => <Document />;\n';

/** Folders a test made unreadable, given back their permissions so the temp directory can be removed. */
const locked: string[] = [];
const opened: OpenPane[] = [];
afterEach(async () => {
  for (const folder of locked.splice(0)) chmodSync(folder, 0o755);
  await Promise.all(opened.splice(0).map((pane) => pane.stop()));
});

/** Root reads what chmod 000 locks away, so a test of an unreadable file proves nothing as root. */
const asRoot = process.getuid?.() === 0;

/** Writes `text` at `path` under `folder`, making its folders, last modified at `modified`. */
function file(folder: string, path: string, { text = "", modified = new Date("2030-01-01T00:00:00Z") } = {}): string {
  const full = join(folder, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
  utimesSync(full, modified, modified);
  return full;
}

async function documents(folder: string, env: NodeJS.ProcessEnv = {}): Promise<string[]> {
  const result = await rexDocx(["documents", folder], tempDirectory(), env);
  expect(result.stderr).toBe("");
  expect(result.code).toBe(0);
  return result.stdout.split("\n").filter((line) => line !== "");
}

describe("rex-docx documents DIR", () => {
  it("lists the .docx and react-docx .tsx files in and under DIR, last modified first", async () => {
    const folder = realpathSync(tempDirectory());
    const report = file(folder, "report.docx", { modified: new Date("2030-01-01T00:00:00Z") });
    const letter = file(folder, "letters/letter.tsx", { text: REACT_DOCX, modified: new Date("2030-01-03T00:00:00Z") });
    const invoice = file(folder, "work/2030/invoice.docx", { modified: new Date("2030-01-02T00:00:00Z") });
    file(folder, "notes.txt");
    file(folder, "app/Button.tsx", { text: 'import React from "react";\n' });

    expect(await documents(folder)).toEqual([letter, invoice, report]);
  });

  it("leaves out hidden folders, node_modules, Word's lock files, and what is more than two folders down", async () => {
    const folder = realpathSync(tempDirectory());
    const kept = file(folder, "kept.docx");
    file(folder, ".git/hidden.docx");
    file(folder, "app/node_modules/dependency.docx");
    file(folder, "~$kept.docx");
    file(folder, "one/two/three/far.docx");

    expect(await documents(folder)).toEqual([kept]);
  });

  it("from the home folder, does not go into the folders macOS guards, such as Documents and Library", async () => {
    const home = realpathSync(tempDirectory());
    const top = file(home, "top.docx", { modified: new Date("2030-01-02T00:00:00Z") });
    const project = file(home, "Projects/plan.docx", { modified: new Date("2030-01-01T00:00:00Z") });
    for (const guarded of ["Desktop", "Documents", "Downloads", "Library", "Movies", "Music", "Pictures"]) file(home, `${guarded}/inside.docx`);

    expect(await documents(home, { HOME: home })).toEqual([top, project]);
  });

  it("searches a guarded folder when it is the folder searched, and a Library folder outside the home folder", async () => {
    const home = realpathSync(tempDirectory());
    const report = file(home, "Documents/school/report.docx", { modified: new Date("2030-01-02T00:00:00Z") });
    const essay = file(home, "Documents/school/Library/essay.docx", { modified: new Date("2030-01-01T00:00:00Z") });

    expect(await documents(join(home, "Documents"), { HOME: home })).toEqual([report, essay]);
  });

  it.skipIf(asRoot)("leaves out a .tsx it may not read, and lists the rest", async () => {
    const folder = realpathSync(tempDirectory());
    const kept = file(folder, "kept.docx");
    const generated = file(folder, "build/generated.tsx", { text: REACT_DOCX });
    chmodSync(generated, 0o000);
    locked.push(generated);

    expect(await documents(folder)).toEqual([kept]);
  });

  it.skipIf(asRoot)("goes on past a folder it may not read", async () => {
    const folder = realpathSync(tempDirectory());
    const kept = file(folder, "kept.docx");
    file(folder, "private/secret.docx");
    chmodSync(join(folder, "private"), 0o000);
    locked.push(join(folder, "private"));

    expect(await documents(folder)).toEqual([kept]);
  });

  it("lists workspaces' documents first, last edited first, by the .docx each came from or else its .tsx, once each", async () => {
    const folder = realpathSync(tempCopy("resume.docx"));
    const docx = join(folder, "resume.docx");
    const env = { XDG_STATE_HOME: tempDirectory() };
    const converted = (await rexDocx(["convert", docx], folder, env)).stdout.trimEnd();
    const started = (await rexDocx(["new", "letter", "cover"], folder, env)).stdout.trimEnd();
    utimesSync(started, new Date("2030-01-01T00:00:00Z"), new Date("2030-01-01T00:00:00Z"));
    utimesSync(converted, new Date("2030-01-02T00:00:00Z"), new Date("2030-01-02T00:00:00Z"));
    const other = file(folder, "other.docx", { modified: new Date("2031-01-01T00:00:00Z") });

    expect(await documents(folder, env)).toEqual([docx, started, other]);
  });

  it("lists a converted document by its .tsx once the .docx it came from is gone", async () => {
    const folder = realpathSync(tempCopy("resume.docx"));
    const docx = join(folder, "resume.docx");
    const env = { XDG_STATE_HOME: tempDirectory() };
    const converted = (await rexDocx(["convert", docx], folder, env)).stdout.trimEnd();
    rmSync(docx);

    expect(await documents(folder, env)).toEqual([converted]);
  });

  it("leaves a file a workspace was saved to to that workspace", async () => {
    const folder = realpathSync(tempDirectory());
    const env = { XDG_STATE_HOME: tempDirectory() };
    const started = (await rexDocx(["new", "letter", "cover"], folder, env)).stdout.trimEnd();
    const pane = await startPane({ file: started, cwd: folder, env, savesTo: null });
    opened.push(pane);
    const saved = await rexDocx(["save", join(folder, "cover.docx"), "-b", "block:test"], tempDirectory(), env);
    expect(saved.code).toBe(0);

    expect(await documents(folder, env)).toEqual([started]);
  });

  it("fails, saying so, when DIR is not there", async () => {
    const missing = join(tempDirectory(), "missing");

    const result = await rexDocx(["documents", missing], tempDirectory());

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(missing);
  });
});
