import { execFile } from "node:child_process";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "bun:test";
import { logToStream } from "../src/pane.ts";
import { rexDocx, tempCopy, tempDirectory } from "./support/files.ts";

const run = promisify(execFile);
const RERENDER = join(import.meta.dirname, "support", "rerender-after-log.ts");
const original = globalThis.console;

afterEach(() => {
  globalThis.console = original;
});

describe("a pane's console", () => {
  it("lets a document render again after the console has moved to the pane's log", async () => {
    const file = join(tempDirectory(), "doc.tsx");
    writeFileSync(
      file,
      `import { Document, Section, Paragraph, TextRun } from "@react-docx/core";

export default (
  <Document>
    <Section>
      <Paragraph>
        <TextRun text="Second render" />
      </Paragraph>
    </Section>
  </Document>
);
`,
    );

    const { stdout } = await run(process.execPath, [RERENDER, file]);

    expect(stdout).toBe("Second render");
  });

  it("writes console output to the log", () => {
    const log = new PassThrough();
    logToStream(log);

    console.error("render failed");

    expect(String(log.read())).toBe("render failed\n");
  });
});

describe("rex-docx pane, outside a Rex pane", () => {
  /** An environment whose state lives in a temp directory, with `REX_BLOCK` and `REX_SESSION` unset. */
  function outsideRex(): NodeJS.ProcessEnv {
    const home = tempDirectory();
    return { HOME: home, XDG_STATE_HOME: home, REX_BLOCK: undefined, REX_SESSION: undefined };
  }

  /** A PATH whose `rex` refuses every command, as if Rex were not running. */
  function failingRex(): string {
    const bin = tempDirectory();
    writeFileSync(join(bin, "rex"), "#!/bin/sh\necho 'Rex is not running' >&2\nexit 1\n");
    chmodSync(join(bin, "rex"), 0o755);
    return `${bin}:${process.env.PATH ?? ""}`;
  }

  it("exits 1 at once, saying it runs in a Rex pane, when $REX_BLOCK is not set", async () => {
    const result = await rexDocx(["pane", "resume.docx"], tempCopy("resume.docx"), outsideRex());

    expect(result).toEqual({
      code: 1,
      stdout: "",
      stderr: "rex-docx: `rex-docx pane` runs in a Rex pane, and $REX_BLOCK is not set; `rex-docx open FILE` shows FILE in one\n",
    });
  });

  it("asks Rex for the session when its pane sets only $REX_BLOCK", async () => {
    const env = { ...outsideRex(), REX_BLOCK: "block:only", PATH: failingRex() };

    const result = await rexDocx(["pane", "resume.docx"], tempCopy("resume.docx"), env);

    expect(result.stderr).toBe("rex-docx: rex whoami: Rex is not running\n");
    expect(result.code).toBe(1);
  });
});
