/** JavaScriptCore reports an error made with `new Error(…)` at the column of the constructor's name. */

import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, spyOn } from "bun:test";
import { DocumentError, loadTree } from "../src/load.ts";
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

async function failure(loading: Promise<unknown>): Promise<Pick<DocumentError, "file" | "line" | "column" | "message">> {
  const error = await loading.then(
    () => expect.unreachable("the load succeeded"),
    (thrown: unknown) => thrown,
  );
  if (!(error instanceof DocumentError)) throw error;
  return { file: error.file, line: error.line, column: error.column, message: error.message };
}

describe("loadTree", () => {
  it("sees the module's current contents on every load", async () => {
    const file = join(tempDirectory(), "doc.tsx");
    writeFileSync(file, documentSaying("First draft"));
    expect(treeText(await loadTree(file))).toBe("First draft");

    writeFileSync(file, documentSaying("Second draft"));

    expect(treeText(await loadTree(file))).toBe("Second draft");
  });

  it("ignores a tsconfig.json above the module that names another JSX runtime", async () => {
    const project = tempDirectory();
    writeFileSync(join(project, "tsconfig.json"), JSON.stringify({ compilerOptions: { jsx: "react-jsx", jsxImportSource: "preact" } }));
    mkdirSync(join(project, "docs"));
    const file = join(project, "docs", "doc.tsx");
    writeFileSync(file, documentSaying("Inside a Preact project"));

    expect(treeText(await loadTree(file))).toBe("Inside a Preact project");
  });

  it("gives each imported file its own import.meta.url", async () => {
    const directory = tempDirectory();
    mkdirSync(join(directory, "parts"));
    writeFileSync(join(directory, "parts", "logo.txt"), "the logo beside the helper");
    writeFileSync(
      join(directory, "parts", "logo.ts"),
      `import { readFileSync } from "node:fs";\nexport const logo = readFileSync(new URL("./logo.txt", import.meta.url), "utf8");\n`,
    );
    writeFileSync(join(directory, "cover.txt"), "the cover beside the module");
    const file = join(directory, "doc.tsx");
    writeFileSync(
      file,
      `import { readFileSync } from "node:fs";
import { Document, Section, Paragraph, TextRun } from "@react-docx/core";
import { logo } from "./parts/logo.ts";

const cover = readFileSync(new URL("./cover.txt", import.meta.url), "utf8");

export default (
  <Document>
    <Section>
      <Paragraph>
        <TextRun text={\`\${cover}; \${logo}\`} />
      </Paragraph>
    </Section>
  </Document>
);
`,
    );

    expect(treeText(await loadTree(file))).toBe("the cover beside the module; the logo beside the helper");
  });

  it.each([".cts", ".cjs"])("gives a %s helper its own import.meta.url too", async (extension) => {
    const directory = tempDirectory();
    writeFileSync(join(directory, `here${extension}`), "export const here = import.meta.url;\n");
    const file = join(directory, "doc.tsx");
    writeFileSync(
      file,
      `import { Document, Section, Paragraph, TextRun } from "@react-docx/core";
import { here } from "./here${extension}";

export default <Document><Section><Paragraph><TextRun text={here} /></Paragraph></Section></Document>;
`,
    );

    expect(treeText(await loadTree(file))).toBe(pathToFileURL(join(directory, `here${extension}`)).href);
  });

  it.each([".ts", ".cts"])("reports a syntax error on the first line of a %s helper at its own column", async (extension) => {
    const directory = tempDirectory();
    const helper = join(directory, `broken${extension}`);
    writeFileSync(helper, "export const x = ;\nexport const here = import.meta.url;\n");
    const file = join(directory, "doc.tsx");
    writeFileSync(file, `import { x } from "./broken${extension}";\n\nexport default x;\n`);

    const error = await failure(loadTree(file));

    expect(error).toEqual({ file: realpathSync(helper), line: 1, column: 18, message: "Unexpected ;" });
  });

  it("reports an error thrown on the module's first line at its own column", async () => {
    const file = join(tempDirectory(), "doc.tsx");
    writeFileSync(file, `throw new Error("boom"); console.log(import.meta.url);\n\nexport default null;\n`);

    const error = await failure(loadTree(file));

    // JavaScriptCore places a `new Error(…)` at the constructor's name.
    expect(error).toEqual({ file, line: 1, column: 11, message: "boom" });
  });

  it(
    "gives up on a module that never finishes rendering after 10 seconds, and loads the next one",
    async () => {
      const directory = tempDirectory();
      const endless = join(directory, "endless.tsx");
      writeFileSync(endless, `while (true) {}\n\nexport default null;\n`);
      const good = join(directory, "good.tsx");
      writeFileSync(good, documentSaying("After the endless one"));

      const error = await failure(loadTree(endless));

      expect(error).toEqual({ file: endless, line: null, column: null, message: "the document did not finish rendering within 10s" });
      expect(treeText(await loadTree(good))).toBe("After the endless one");
    },
    20_000,
  );

  it("passes what the module prints to this program's console, which a pane sends to its log", async () => {
    const file = join(tempDirectory(), "doc.tsx");
    writeFileSync(file, `${documentSaying("Printed")}console.log("rendering", 2, { pages: 1 });\n`);
    const log = spyOn(console, "log").mockImplementation(() => {});
    let printed: unknown[][];
    try {
      await loadTree(file);
    } finally {
      printed = [...log.mock.calls];
      log.mockRestore();
    }

    expect(printed).toEqual([["rendering 2 { pages: 1 }"]]);
  });
});
