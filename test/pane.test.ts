import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "bun:test";
import { logToStream } from "../src/pane.ts";
import { tempDirectory } from "./support/files.ts";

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
