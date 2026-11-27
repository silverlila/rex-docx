import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { readDocument, rexDocx, tempDirectory, treeText, workspaces } from "./support/files.ts";

describe("rex-docx new", () => {
  it("starts a blank document, untitled, in a workspace of its own that renders there, writing nothing in the current directory", async () => {
    const directory = tempDirectory();
    const state = tempDirectory();

    const created = await rexDocx(["new"], directory, { XDG_STATE_HOME: state });
    const tsx = created.stdout.trimEnd();
    const rendered = await rexDocx(["render", tsx], directory);

    expect(created).toMatchObject({ code: 0, stderr: "" });
    expect(workspaces(state)).toEqual([dirname(tsx)]);
    expect(basename(tsx)).toBe("untitled.tsx");
    expect(rendered).toEqual({ code: 0, stdout: `${join(dirname(tsx), "untitled.docx")}\n`, stderr: "" });
    expect(treeText(readDocument(join(dirname(tsx), "untitled.docx")))).toContain("Untitled");
    expect(readdirSync(directory)).toEqual([]);
  });

  it("names the document NAME, dropping a .tsx ending", async () => {
    const named = await rexDocx(["new", "acme-march"], tempDirectory());
    const withEnding = await rexDocx(["new", "acme-april.tsx"], tempDirectory());

    expect(basename(named.stdout.trimEnd())).toBe("acme-march.tsx");
    expect(basename(withEnding.stdout.trimEnd())).toBe("acme-april.tsx");
    expect(existsSync(named.stdout.trimEnd())).toBe(true);
  });

  it("makes a new workspace each time, so two documents never share one", async () => {
    const env = { XDG_STATE_HOME: tempDirectory() };
    const first = (await rexDocx(["new", "letter"], tempDirectory(), env)).stdout.trimEnd();
    writeFileSync(first, "work in progress");

    const second = (await rexDocx(["new", "letter"], tempDirectory(), env)).stdout.trimEnd();

    expect(second).not.toBe(first);
    expect(workspaces(env.XDG_STATE_HOME).sort()).toEqual([dirname(first), dirname(second)].sort());
    expect(readFileSync(first, "utf8")).toBe("work in progress");
  });

  it("exits 1 when NAME is a path rather than a name", async () => {
    const state = tempDirectory();

    const result = await rexDocx(["new", "letters/acme"], tempDirectory(), { XDG_STATE_HOME: state });

    expect(result).toEqual({ code: 1, stdout: "", stderr: 'rex-docx: "letters/acme" cannot name a document: give a name, not a path\n' });
    expect(workspaces(state)).toEqual([]);
  });

  it("exits 2 given more than a NAME, as the old `new TEMPLATE NAME` was", async () => {
    const state = tempDirectory();

    const result = await rexDocx(["new", "letter", "acme"], tempDirectory(), { XDG_STATE_HOME: state });

    expect(result.code).toBe(2);
    expect(workspaces(state)).toEqual([]);
  });
});
