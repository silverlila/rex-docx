import { chmodSync, existsSync, readdirSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, mock } from "bun:test";
import { convertDocx } from "../src/convert.ts";
import { documentModule, openDocument } from "../src/open.ts";
import { livePanes, panesDirectory, recordPane, recordPaneFailure } from "../src/registry.ts";
import type * as Rex from "../src/rex.ts";
import { rexDocx, tempCopy, tempDirectory, workspaces } from "./support/files.ts";
import { exitedPid, paneEntry } from "./support/panes.ts";

const focusPane = mock<typeof Rex.focusPane>(async () => {});
const openPane = mock<typeof Rex.openPane>(async () => expect.unreachable("openPane was called without a pane to start"));
mock.module("../src/rex.ts", () => ({ focusPane, openPane }));

const anchor = { session: "session:test", block: "block:agent" };

/** What the new pane does once it is split: registers itself, or records why it could not start. */
type Startup = { readonly kind: "starts" } | { readonly kind: "fails"; readonly message: string };

/** Makes `openPane` behave like Rex splitting a `rex-docx pane`: each call returns a new block, whose
 *  pane reports in to `panes` a little later, showing the module the file is shown as. */
function panesStartIn(panes: string, startup: Startup = { kind: "starts" }): void {
  let opened = 0;
  openPane.mockImplementation(async ({ path }) => {
    opened += 1;
    const block = `block:new-${opened}`;
    setTimeout(() => {
      if (startup.kind === "fails") recordPaneFailure(panes, block, startup.message);
      else recordPane(panes, paneEntry(documentModule({ file: path, documents }), { file: path, rex: { session: "session:test", block } }));
    }, 50);
    return block;
  });
}

/** Where the tests' workspaces live. */
const documents = tempDirectory();

/** A folder holding report.docx, converted into its workspace: the `.docx` and the workspace's `.tsx`. */
function convertedDocument(): { readonly docx: string; readonly tsx: string } {
  const docx = join(realpathSync(tempCopy("resume.docx")), "report.docx");
  renameSync(join(dirname(docx), "resume.docx"), docx);
  return { docx, tsx: convertDocx({ documents, docx }).tsx };
}

beforeEach(() => {
  focusPane.mockClear();
  openPane.mockReset();
});

describe("rex-docx open", () => {
  it("focuses the pane already showing the module in a .docx's workspace, and returns its block", async () => {
    const { docx, tsx } = convertedDocument();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(tsx));

    const block = await openDocument({ file: docx, panes, documents, anchor });

    expect(block).toBe("block:shown");
    expect(focusPane).toHaveBeenCalledWith({ session: "session:test", block: "block:shown" });
    expect(openPane).not.toHaveBeenCalled();
  });

  it("treats the .tsx in a .docx's workspace and the .docx as the same document", async () => {
    const { docx, tsx } = convertedDocument();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(tsx, { file: docx }));

    const block = await openDocument({ file: tsx, panes, documents, anchor });

    expect(block).toBe("block:shown");
    expect(openPane).not.toHaveBeenCalled();
  });

  it("opens a new pane beside the anchor for a document no pane shows, once that pane has started", async () => {
    const { docx, tsx } = convertedDocument();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(join(dirname(docx), "other.tsx")));
    panesStartIn(panes);

    const block = await openDocument({ file: docx, panes, documents, anchor });

    expect(block).toBe("block:new-1");
    expect(openPane).toHaveBeenCalledWith({ path: docx, anchor, focus: false });
    expect(focusPane).not.toHaveBeenCalled();
  });

  it("asks for the new pane to take focus when told to", async () => {
    const { docx } = convertedDocument();
    const panes = tempDirectory();
    panesStartIn(panes);

    await openDocument({ file: docx, panes, documents, anchor, focus: true });

    expect(openPane).toHaveBeenCalledWith({ path: docx, anchor, focus: true });
  });

  it("opens a new pane when the pane that showed the document has exited", async () => {
    const { docx, tsx } = convertedDocument();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(tsx, { pid: await exitedPid() }));
    panesStartIn(panes);

    expect(await openDocument({ file: docx, panes, documents, anchor })).toBe("block:new-1");
    expect(focusPane).not.toHaveBeenCalled();
  });

  it("opens a new pane when the document is only shown outside Rex", async () => {
    const { docx, tsx } = convertedDocument();
    const panes = tempDirectory();
    recordPane(panes, paneEntry(tsx, { rex: null }));
    panesStartIn(panes);

    expect(await openDocument({ file: docx, panes, documents, anchor })).toBe("block:new-1");
  });

  it("refuses a file that does not exist, without touching Rex", async () => {
    await expect(openDocument({ file: join(tempDirectory(), "missing.docx"), panes: tempDirectory(), documents, anchor })).rejects.toThrow(/missing\.docx/);
    expect(openPane).not.toHaveBeenCalled();
  });

  it("fails with the pane's own error when the new pane cannot start", async () => {
    const { docx } = convertedDocument();
    const panes = tempDirectory();
    panesStartIn(panes, { kind: "fails", message: "report.docx: not a Word document" });

    await expect(openDocument({ file: docx, panes, documents, anchor })).rejects.toThrow("report.docx: not a Word document");
  });

  it("fails rather than wait forever for a pane that never reports in", async () => {
    const { docx } = convertedDocument();
    const panes = tempDirectory();
    openPane.mockResolvedValue("block:silent");

    await expect(openDocument({ file: docx, panes, documents, anchor, timeoutMs: 300 })).rejects.toThrow(/block:silent/);
  });

  it("opens one pane when the same document is opened twice at once", async () => {
    const { docx, tsx } = convertedDocument();
    const panes = tempDirectory();
    panesStartIn(panes);

    const blocks = await Promise.all([
      openDocument({ file: docx, panes, documents, anchor }),
      openDocument({ file: tsx, panes, documents, anchor }),
    ]);

    expect(blocks).toEqual(["block:new-1", "block:new-1"]);
    expect(openPane).toHaveBeenCalledTimes(1);
  });

  it("opens the document again after a failed start, rather than waiting on it", async () => {
    const { docx } = convertedDocument();
    const panes = tempDirectory();
    panesStartIn(panes, { kind: "fails", message: "boom" });
    await expect(openDocument({ file: docx, panes, documents, anchor })).rejects.toThrow("boom");
    panesStartIn(panes);

    expect(await openDocument({ file: docx, panes, documents, anchor })).toBe("block:new-1");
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

  /** A PATH whose `rex split` starts a stand-in pane, a `sleep` recorded in the registry under
   *  `$XDG_STATE_HOME` as showing `block:new`, as a `rex-docx pane` records itself once it has drawn. */
  function withStandInPanes(): NodeJS.ProcessEnv {
    const bin = tempDirectory();
    writeFileSync(
      join(bin, "rex"),
      `#!/bin/sh
[ "$1" = split ] || { echo "rex $1: not expected" >&2; exit 1; }
sleep 30 </dev/null >/dev/null 2>&1 &
panes="$XDG_STATE_HOME/rex-docx/panes"
mkdir -p "$panes"
printf '{"file":"","tsx":"","out":"","url":"","evalPort":0,"log":"/dev/null","pid":%s,"rex":{"session":"session:test","block":"block:new"}}' "$!" > "$panes/$!.json"
echo '{"block_ids":["block:new"]}'
`,
    );
    chmodSync(join(bin, "rex"), 0o755);
    return { PATH: `${bin}:${process.env.PATH ?? ""}`, XDG_STATE_HOME: tempDirectory() };
  }

  it("converts a .docx into its workspace, printing what the conversion could not keep, before it starts a pane", async () => {
    const directory = tempCopy("resume.docx");
    const env = withoutRex();

    const result = await rexDocx(["open", "resume.docx"], directory, env);

    const [workspace] = workspaces(env.XDG_STATE_HOME ?? "");
    expect(existsSync(join(workspace ?? "", "resume.tsx"))).toBe(true);
    expect(readdirSync(directory)).toEqual(["resume.docx"]);
    const lines = result.stderr.trimEnd().split("\n");
    expect(lines.slice(0, -1).length).toBeGreaterThan(0);
    for (const line of lines.slice(0, -1)) expect(line).toMatch(/^resume\.docx: \w+ /);
    expect(lines.at(-1)).toBe("rex-docx: rex split: Rex is not running");
    expect(result.code).toBe(1);
  });

  it("prints the new pane's block, then the .tsx to edit", async () => {
    const directory = tempCopy("resume.docx");
    const env = withStandInPanes();

    try {
      const result = await rexDocx(["open", "resume.docx"], directory, env);

      const [workspace] = workspaces(env.XDG_STATE_HOME ?? "");
      expect(result.stdout).toBe(`block:new\n${join(workspace ?? "", "resume.tsx")}\n`);
      expect(result.code).toBe(0);
    } finally {
      for (const pane of livePanes(panesDirectory(env))) process.kill(pane.pid);
    }
  });

  it("prints the .tsx itself for a .tsx outside a workspace", async () => {
    const directory = realpathSync(tempDirectory());
    writeFileSync(join(directory, "notes.tsx"), "");
    const env = withStandInPanes();

    try {
      const result = await rexDocx(["open", "notes.tsx"], directory, env);

      expect(result.stdout).toBe(`block:new\n${join(directory, "notes.tsx")}\n`);
    } finally {
      for (const pane of livePanes(panesDirectory(env))) process.kill(pane.pid);
    }
  });
});
