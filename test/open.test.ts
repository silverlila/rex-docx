import { realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openDocument } from "../src/open.ts";
import { recordPane } from "../src/registry.ts";
import { focusPane, openPane } from "../src/rex.ts";
import { tempDirectory } from "./support/files.ts";
import { exitedPid, paneEntry } from "./support/panes.ts";

vi.mock("../src/rex.ts", () => ({
  focusPane: vi.fn(async () => {}),
  openPane: vi.fn(async () => "block:new"),
}));

const anchor = { session: "session:test", block: "block:agent" };

/** A folder holding report.docx and the report.tsx converted from it. */
function documentFolder(): string {
  const folder = realpathSync(tempDirectory());
  writeFileSync(join(folder, "report.docx"), "");
  writeFileSync(join(folder, "report.tsx"), "");
  return folder;
}

beforeEach(() => {
  vi.mocked(focusPane).mockClear();
  vi.mocked(openPane).mockClear();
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

  it("opens a new pane beside the anchor for a document no pane shows", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "other.tsx")));

    const block = await openDocument({ file: join(folder, "report.docx"), panes, anchor });

    expect(block).toBe("block:new");
    expect(openPane).toHaveBeenCalledWith({ path: join(folder, "report.docx"), anchor });
    expect(focusPane).not.toHaveBeenCalled();
  });

  it("opens a new pane when the pane that showed the document has exited", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "report.tsx"), { pid: await exitedPid() }));

    expect(await openDocument({ file: join(folder, "report.docx"), panes, anchor })).toBe("block:new");
    expect(focusPane).not.toHaveBeenCalled();
  });

  it("opens a new pane when the document is only shown outside Rex", async () => {
    const folder = documentFolder();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(folder, "report.tsx"), { rex: null }));

    expect(await openDocument({ file: join(folder, "report.docx"), panes, anchor })).toBe("block:new");
  });

  it("refuses a file that does not exist, without touching Rex", async () => {
    await expect(openDocument({ file: join(tempDirectory(), "missing.docx"), panes: tempDirectory(), anchor })).rejects.toThrow(/missing\.docx/);
    expect(openPane).not.toHaveBeenCalled();
  });
});
