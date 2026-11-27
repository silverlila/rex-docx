import { copyFileSync, existsSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { countKind, readDocument, rexDocx, tempCopy, tempDirectory, treeText } from "./support/files.ts";

const FIXTURES = fileURLToPath(new URL("fixtures/", import.meta.url));

const HOOKED = `import { useState } from "react";
import { Document, Section, Paragraph, TextRun } from "@react-docx/core";

export default function Hooked() {
  const [text] = useState("Text from a hook");
  return (
    <Document>
      <Section>
        <Paragraph>
          <TextRun text={text} />
        </Paragraph>
      </Section>
    </Document>
  );
}
`;

const UNCLOSED = `import { Document, Section } from "@react-docx/core";

export default () => (
  <Document>
    <Section
  </Document>
);
`;

const THROWS = `import { Document, Section } from "@react-docx/core";

function Broken(): never {
  throw new Error("no data for this section");
}

export default () => (
  <Document>
    <Section>
      <Broken />
    </Section>
  </Document>
);
`;

function moduleIn(source: string): string {
  const directory = tempDirectory();
  writeFileSync(join(directory, "doc.tsx"), source);
  return directory;
}

describe("rex-docx render", () => {
  it("renders a converted .docx with images to <stem>.docx in its workspace", async () => {
    const directory = tempCopy("newsletter.docx");
    const tsx = (await rexDocx(["convert", "newsletter.docx"], directory)).stdout.trimEnd();

    const result = await rexDocx(["render", tsx], directory);

    const output = join(dirname(tsx), "newsletter.docx");
    expect(result).toEqual({ code: 0, stdout: `${output}\n`, stderr: "" });
    const document = readDocument(output);
    expect(treeText(document)).toContain("New Baltic routes");
    expect(countKind(document, "ImageRun")).toBe(countKind(readDocument(join(directory, "newsletter.docx")), "ImageRun"));
    expect(countKind(document, "ImageRun")).toBeGreaterThan(0);
    expect(readdirSync(directory)).toEqual(["newsletter.docx"]);
  });

  it("renders a .tsx outside a workspace beside itself, to <stem>.edited.docx when a <stem>.docx it did not write is there", async () => {
    const directory = moduleIn(HOOKED);
    copyFileSync(join(FIXTURES, "resume.docx"), join(directory, "doc.docx"));

    const result = await rexDocx(["render", "doc.tsx"], directory);

    expect(result).toEqual({ code: 0, stdout: "doc.edited.docx\n", stderr: "" });
    expect(treeText(readDocument(join(directory, "doc.edited.docx")))).toBe("Text from a hook");
  });

  it("writes to --out when given", async () => {
    const directory = moduleIn(HOOKED);

    const result = await rexDocx(["render", "doc.tsx", "--out", "elsewhere.docx"], directory);

    expect(result).toMatchObject({ code: 0, stdout: "elsewhere.docx\n" });
    expect(existsSync(join(directory, "elsewhere.docx"))).toBe(true);
    expect(existsSync(join(directory, "doc.docx"))).toBe(false);
  });

  it("renders a component that uses a hook", async () => {
    const directory = moduleIn(HOOKED);

    const result = await rexDocx(["render", "doc.tsx"], directory);

    expect(result.code).toBe(0);
    expect(treeText(readDocument(join(directory, "doc.docx")))).toBe("Text from a hook");
  });

  it("exits 1 on a syntax error, naming the file and line", async () => {
    const directory = moduleIn(UNCLOSED);

    const result = await rexDocx(["render", "doc.tsx"], directory);

    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toMatch(/doc\.tsx:6:\d+: .+\n$/);
    expect(existsSync(join(directory, "doc.docx"))).toBe(false);
  });

  it("exits 1 when a component throws, naming the line that threw", async () => {
    const directory = moduleIn(THROWS);

    const result = await rexDocx(["render", "doc.tsx"], directory);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/doc\.tsx:4:\d+: no data for this section\n$/);
  });

  it("exits 1 when the default export is neither a component nor an element", async () => {
    const directory = moduleIn("export default 42;\n");

    const result = await rexDocx(["render", "doc.tsx"], directory);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/doc\.tsx: the default export is neither a component nor an element\n$/);
  });
});

describe("rex-docx usage", () => {
  it("prints usage on --help", async () => {
    const result = await rexDocx(["--help"], tempDirectory());

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^usage:\n {2}rex-docx new TEMPLATE \[NAME\]/);
  });

  it("prints usage to stderr and exits 2 with no arguments", async () => {
    const result = await rexDocx([], tempDirectory());

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^rex-docx: missing command\nusage:\n/);
  });
});
