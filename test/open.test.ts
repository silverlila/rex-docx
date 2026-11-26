import { chmodSync, existsSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { openDocument } from "../src/open.ts";
import { recordPane, recordPaneFailure } from "../src/registry.ts";
import type * as Rex from "../src/rex.ts";
import { rexDocx, tempCopy, tempDirectory } from "./support/files.ts";
import { exitedPid, paneEntry } from "./support/panes.ts";

const focusPane = mock<typeof Rex.focusPane>(async () => {});
const openPane = mock<typeof Rex.openPane>(async () => expect.unreachable("openPane was called without a pane to start"));
mock.module("../src/rex.ts", () => ({ focusPane, openPane }));

const anchor = { session: "session:test", block: "block:agent" };

/** What the new pane does once it is split: registers itself, or records why it could not start. */
type Startup = { readonly kind: "starts" } | { readonly kind: "fails"; readonly message: string };

/** Makes `openPane` behave like Rex splitting a `rex-docx pane`: each call returns a new block, whose
 *  pane reports in to `panes` a little later. */
function panesStartIn(panes: string, startup: Startup = { kind: "starts" }): void {
  let opened = 0;
  openPane.mockImplementation(async ({ path }) => {
    opened += 1;
    const block = `block:new-${opened}`;
    setTimeout(() => {
      if (startup.kind === "fails") recordPaneFailure(panes, block, startup.message);
      else recordPane(panes, paneEntry(path.replace(/\.docx$/, ".tsx"), { file: path, rex: { session: "session:test", block } }));
    }, 50);
    return block;
  });
}

/** A folder holding report.docx and the report.tsx converted from it. */
function documentFolder(): string {
  const folder = realpathSync(tempDirectory());
  writeFileSync(join(folder, "report.docx"), "");
  writeFileSync(join(folder, "report.tsx"), "");
  return folder;
}

beforeEach(() => {
  focusPane.mockClear();
  openPane.mockReset();
});

describe("rex-docx open", () => {
  it("focuses the pane already showing a .docx's module, and returns its block", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "report.tsx")));

    const block = await openDocument({ file: join(folder, "report.docx"), panes, anchor });

    expect(block).toBe("block:shown");
    expect(focusPane).toHaveBeenCalledWith({ session: "session:test", block: "block:shown" });
    expect(openPane).not.toHaveBeenCalled();
  });

  it("treats the .tsx of a pane opened from its .docx as the same document", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "report.tsx"), { file: join(folder, "report.docx") }));

    const block = await openDocument({ file: join(folder, "report.tsx"), panes, anchor });

    expect(block).toBe("block:shown");
    expect(openPane).not.toHaveBeenCalled();
  });

  it("opens a new pane beside the anchor for a document no pane shows, once that pane has started", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "other.tsx")));
    panesStartIn(panes);

    const block = await openDocument({ file: join(folder, "report.docx"), panes, anchor });

    expect(block).toBe("block:new-1");
    expect(openPane).toHaveBeenCalledWith({ path: join(folder, "report.docx"), anchor, focus: false });
    expect(focusPane).not.toHaveBeenCalled();
  });

  it("asks for the new pane to take focus when told to", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    panesStartIn(panes);

    await openDocument({ file: join(folder, "report.docx"), panes, anchor, focus: true });

    expect(openPane).toHaveBeenCalledWith({ path: join(folder, "report.docx"), anchor, focus: true });
  });

  it("opens a new pane when the pane that showed the document has exited", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "report.tsx"), { pid: await exitedPid() }));
    panesStartIn(panes);

    expect(await openDocument({ file: join(folder, "report.docx"), panes, anchor })).toBe("block:new-1");
    expect(focusPane).not.toHaveBeenCalled();
  });

  it("opens a new pane when the document is only shown outside Rex", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "report.tsx"), { rex: null }));
    panesStartIn(panes);

    expect(await openDocument({ file: join(folder, "report.docx"), panes, anchor })).toBe("block:new-1");
  });

  it("refuses a file that does not exist, without touching Rex", async () => {
    await expect(openDocument({ file: join(tempDirectory(), "missing.docx"), panes: tempDirectory(), anchor })).rejects.toThrow(/missing\.docx/);
    expect(openPane).not.toHaveBeenCalled();
  });

  it("fails with the pane's own error when the new pane cannot start", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    panesStartIn(panes, { kind: "fails", message: "report.docx: not a Word document" });

    await expect(openDocument({ file: join(folder, "report.docx"), panes, anchor })).rejects.toThrow("report.docx: not a Word document");
  });

  it("fails rather than wait forever for a pane that never reports in", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    openPane.mockResolvedValue("block:silent");

    await expect(openDocument({ file: join(folder, "report.docx"), panes, anchor, timeoutMs: 300 })).rejects.toThrow(/block:silent/);
  });

  it("opens one pane when the same document is opened twice at once", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    panesStartIn(panes);

    const blocks = await Promise.all([
      openDocument({ file: join(folder, "report.docx"), panes, anchor }),
      openDocument({ file: join(folder, "report.tsx"), panes, anchor }),
    ]);

    expect(blocks).toEqual(["block:new-1", "block:new-1"]);
    expect(openPane).toHaveBeenCalledTimes(1);
  });

  it("opens the document again after a failed start, rather than waiting on it", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    panesStartIn(panes, { kind: "fails", message: "boom" });
    await expect(openDocument({ file: join(folder, "report.docx"), panes, anchor })).rejects.toThrow("boom");
    panesStartIn(panes);

    expect(await openDocument({ file: join(folder, "report.docx"), panes, anchor })).toBe("block:new-1");
  });
});

describe("rex-docx open, from the command line", () => {
  /** A PATH whose `rex` refuses every command, as if Rex were not running. */
  function withoutRex(): NodeJS.ProcessEnv {
    const bin = tempDirectory();
    writeFileSync(join(bin, "rex"), "#!/bin/sh\necho 'Rex is not running' >&2\nexit 1\n");
    chmodSync(join(bin, "rex"), 0o755);
    return { PATH: `${bin}:${process.env.PATH ?? ""}`, XDG_STATE_HOME: tempDirectory() };
  }

  it("converts a .docx itself, printing what the conversion could not keep, before it starts a pane", async () => {
    const directory = tempCopy("resume.docx");

    const result = await rexDocx(["open", "resume.docx"], directory, withoutRex());

    expect(existsSync(join(directory, "resume.tsx"))).toBe(true);
    const lines = result.stderr.trimEnd().split("\n");
    expect(lines.slice(0, -1).length).toBeGreaterThan(0);
    for (const line of lines.slice(0, -1)) expect(line).toMatch(/^resume\.docx: \w+ /);
    expect(lines.at(-1)).toBe("rex-docx: rex split: Rex is not running");
    expect(result.code).toBe(1);
  });
});
