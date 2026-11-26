import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { forgetPane, livePanes, logPath, panesDirectory, recordPane } from "../src/registry.ts";
import { tempDirectory } from "./support/files.ts";
import { exitedPid, paneEntry } from "./support/panes.ts";

describe("the pane registry", () => {
  it("lists a recorded pane while its process runs", () => {
    const panes = join(tempDirectory(), "panes");
    const pane = paneEntry("/docs/report.tsx", { file: "/docs/report.docx", rex: null });

    recordPane(panes, pane);

    expect(livePanes(panes)).toEqual([pane]);
  });

  it("forgets a pane, and its log, when asked", () => {
    const panes = tempDirectory();
    recordPane(panes, paneEntry("/docs/report.tsx"));
    writeFileSync(logPath(panes, process.pid), "report.tsx:3:1: broken\n");

    forgetPane(panes, process.pid);

    expect(livePanes(panes)).toEqual([]);
    expect(existsSync(logPath(panes, process.pid))).toBe(false);
  });

  it("ignores an entry left behind by a process that has exited", async () => {
    const panes = tempDirectory();
    const live = paneEntry("/docs/live.tsx");
    recordPane(panes, live);
    recordPane(panes, paneEntry("/docs/killed.tsx", { pid: await exitedPid() }));

    expect(livePanes(panes)).toEqual([live]);
  });

  it("lists nothing before any pane has been recorded", () => {
    expect(livePanes(join(tempDirectory(), "never-made"))).toEqual([]);
  });

  it("lives under XDG_STATE_HOME, or ~/.local/state", () => {
    expect(panesDirectory({ XDG_STATE_HOME: "/state" })).toBe("/state/rex-docx/panes");
    expect(panesDirectory({})).toMatch(/\/\.local\/state\/rex-docx\/panes$/);
  });
});
