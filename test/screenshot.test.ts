import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { panesDirectory, recordPane } from "../src/registry.ts";
import { rexDocx, tempDirectory } from "./support/files.ts";
import { paneEntry } from "./support/panes.ts";

const URL = "http://127.0.0.1:4321/";

function standInCapture(script: string): string {
  const program = join(tempDirectory(), "capture");
  writeFileSync(program, `#!/bin/sh\n${script}\n`);
  chmodSync(program, 0o755);
  return program;
}

const CAPTURES_PAGES = standInCapture(`[ "$1" = --capture ] || exit 9
echo "$2" > "$3/url.txt"
n=1; while [ $n -le "\${PAGES:-2}" ]; do : > "$3/page-$n.png"; echo "$3/page-$n.png"; n=$((n + 1)); done`);

function withPane(program: string): NodeJS.ProcessEnv {
  const home = tempDirectory();
  const rex = { session: "session:test", block: "block:shown" };
  recordPane(panesDirectory({ REX_DOCX_HOME: home }), paneEntry("/docs/report.tsx", { url: URL, rex }));
  return { REX_DOCX_HOME: home, REX_DOCX_PREVIEW_WINDOW: program, REX_SESSION: "session:test" };
}

describe("rex-docx screenshot", () => {
  it("captures the pane's page and prints one PNG per page, in the document's folder under TMPDIR", async () => {
    const env = { ...withPane(CAPTURES_PAGES), TMPDIR: realpathSync(tempDirectory()) };

    const result = await rexDocx(["screenshot", "-b", "block:shown"], tempDirectory(), env);

    const pages = result.stdout.trimEnd().split("\n");
    const folder = dirname(pages[0] ?? "");
    expect(result).toMatchObject({ code: 0, stderr: "" });
    expect(dirname(folder)).toBe(join(env.TMPDIR, "rex-docx-screenshots"));
    expect(basename(folder)).toMatch(/^report-[0-9a-f]{12}$/);
    expect(pages).toEqual([join(folder, "page-1.png"), join(folder, "page-2.png")]);
    expect(pages.every((page) => existsSync(page))).toBe(true);
    expect(readFileSync(join(folder, "url.txt"), "utf8")).toBe(`${URL}\n`);
  });

  it("captures a document into the same folder each time, keeping only its latest pages", async () => {
    const env = { ...withPane(CAPTURES_PAGES), TMPDIR: realpathSync(tempDirectory()) };
    const first = await rexDocx(["screenshot"], tempDirectory(), { ...env, PAGES: "3" });

    const second = await rexDocx(["screenshot"], tempDirectory(), { ...env, PAGES: "2" });

    const folder = dirname(first.stdout.split("\n")[0] ?? "");
    expect(second.stdout).toBe(`${folder}/page-1.png\n${folder}/page-2.png\n`);
    expect(readdirSync(folder).sort()).toEqual(["page-1.png", "page-2.png", "url.txt"]);
  });

  it("writes the pages into --out, replacing only the page files there", async () => {
    const out = join(realpathSync(tempDirectory()), "shots");
    mkdirSync(out);
    writeFileSync(join(out, "page-7.png"), "");
    writeFileSync(join(out, "notes.txt"), "");

    const result = await rexDocx(["screenshot", "--out", out], tempDirectory(), withPane(CAPTURES_PAGES));

    expect(result).toEqual({ code: 0, stdout: `${out}/page-1.png\n${out}/page-2.png\n`, stderr: "" });
    expect(readdirSync(out).sort()).toEqual(["notes.txt", "page-1.png", "page-2.png", "url.txt"]);
  });

  it("passes on a warning the capture gives with its pages", async () => {
    const warns = standInCapture(`: > "$3/page-1.png"; echo "$3/page-1.png"
echo "the last edit did not render, so these pages are the version before it: report.tsx:3:1 Unexpected ;" >&2`);
    const out = join(realpathSync(tempDirectory()), "shots");

    const result = await rexDocx(["screenshot", "--out", out], tempDirectory(), withPane(warns));

    expect(result).toEqual({
      code: 0,
      stdout: `${out}/page-1.png\n`,
      stderr: "the last edit did not render, so these pages are the version before it: report.tsx:3:1 Unexpected ;\n",
    });
  });

  it("exits 1 with what the capture said when it fails", async () => {
    const failing = standInCapture(`echo "the page did not draw within 20s" >&2; exit 1`);

    const result = await rexDocx(["screenshot"], tempDirectory(), withPane(failing));

    expect(result).toEqual({ code: 1, stdout: "", stderr: "rex-docx: the page did not draw within 20s\n" });
  });

  it("exits 1 when no document pane is open", async () => {
    const result = await rexDocx(["screenshot"], tempDirectory(), { REX_DOCX_HOME: tempDirectory(), REX_DOCX_PREVIEW_WINDOW: CAPTURES_PAGES, REX_SESSION: "session:test" });

    expect(result).toEqual({ code: 1, stdout: "", stderr: "rex-docx: no document pane in this session; open one with `rex-docx open FILE`\n" });
  });
});
