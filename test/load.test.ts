import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadTree } from "../src/load.ts";
import { tempDirectory, treeText } from "./support/files.ts";

function documentSaying(text: string): string {
  return `import { Document, Section, Paragraph, TextRun } from "@react-docx/core";

export default (
  <Document>
    <Section>
      <Paragraph>
        <TextRun text="${text}" />
      </Paragraph>
    </Section>
  </Document>
);
`;
}

describe("loadTree", () => {
  it("sees the module's current contents on every load", async () => {
    const file = join(tempDirectory(), "doc.tsx");
    writeFileSync(file, documentSaying("First draft"));
    expect(treeText(await loadTree(file))).toBe("First draft");

    writeFileSync(file, documentSaying("Second draft"));

    expect(treeText(await loadTree(file))).toBe("Second draft");
  });
});
