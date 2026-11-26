import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { recordPane } from "../src/registry.ts";
import { readDocument, rexDocx, tempDirectory, treeText } from "./support/files.ts";
import { paneEntry } from "./support/panes.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

const LETTER = `import { Document, Section, Paragraph, TextRun } from "@react-docx/core";

export default () => (
  <Document>
    <Section>
      <Paragraph>
        <TextRun text="Dear reader" />
      </Paragraph>
    </Section>
  </Document>
);
`;

function letterIn(directory: string): void {
  writeFileSync(join(directory, "letter.tsx"), LETTER);
}

describe("where a document is written", () => {
  it("writes <stem>.docx beside a .tsx with no .docx of that name", async () => {
    const directory = tempDirectory();
    letterIn(directory);

    const result = await rexDocx(["render", "letter.tsx"], directory);

    expect(result).toEqual({ code: 0, stdout: "letter.docx\n", stderr: "" });
    expect(treeText(readDocument(join(directory, "letter.docx")))).toBe("Dear reader");
  });

  it("writes <stem>.docx again over the one it wrote before", async () => {
    const directory = tempDirectory();
    letterIn(directory);
    await rexDocx(["render", "letter.tsx"], directory);

    const result = await rexDocx(["render", "letter.tsx"], directory);

    expect(result.stdout).toBe("letter.docx\n");
  });

  it("writes <stem>.edited.docx when the <stem>.docx there is not one it wrote", async () => {
    const directory = tempDirectory();
    letterIn(directory);
    copyFileSync(join(FIXTURES, "basic.docx"), join(directory, "letter.docx"));

    const result = await rexDocx(["render", "letter.tsx"], directory);

    expect(result.stdout).toBe("letter.edited.docx\n");
    expect(readFileSync(join(directory, "letter.docx"))).toEqual(readFileSync(join(FIXTURES, "basic.docx")));
    expect(treeText(readDocument(join(directory, "letter.edited.docx")))).toBe("Dear reader");
  });
});

describe("rex-docx save", () => {
  /** A state directory whose registry holds one live pane, in block:shown, whose document is rendered. */
  async function shownDocument(): Promise<{ directory: string; env: NodeJS.ProcessEnv }> {
    const directory = tempDirectory();
    letterIn(directory);
    await rexDocx(["render", "letter.tsx"], directory);
    const state = tempDirectory();
    const panes = join(state, "rex-docx", "panes");
    mkdirSync(panes, { recursive: true });
    recordPane(panes, paneEntry(join(directory, "letter.tsx"), { out: join(directory, "letter.docx") }));
    return { directory, env: { XDG_STATE_HOME: state } };
  }

  it("copies the pane's document to the path given", async () => {
    const { directory, env } = await shownDocument();
    const to = join(tempDirectory(), "for-review.docx");

    const result = await rexDocx(["save", to, "-b", "block:shown"], directory, env);

    expect(result).toEqual({ code: 0, stdout: `${to}\n`, stderr: "" });
    expect(treeText(readDocument(to))).toBe("Dear reader");
  });

  it("copies it into ~/Downloads by default, beside a file of the same name rather than over it", async () => {
    const { directory, env } = await shownDocument();
    const home = tempDirectory();
    mkdirSync(join(home, "Downloads"));
    writeFileSync(join(home, "Downloads", "letter.docx"), "an earlier download");

    const result = await rexDocx(["save", "-b", "block:shown"], directory, { ...env, HOME: home });

    expect(result.stdout).toBe(`${join(home, "Downloads", "letter (1).docx")}\n`);
    expect(readFileSync(join(home, "Downloads", "letter.docx"), "utf8")).toBe("an earlier download");
    expect(treeText(readDocument(join(home, "Downloads", "letter (1).docx")))).toBe("Dear reader");
  });

  it("exits 1 when the block is not a document pane", async () => {
    const { directory, env } = await shownDocument();

    const result = await rexDocx(["save", tempDirectory(), "-b", "block:agent"], directory, env);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/block:agent is not a document pane/);
  });
});
