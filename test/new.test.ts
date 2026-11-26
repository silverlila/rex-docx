import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import { readDocument, rexDocx, tempDirectory, treeText } from "./support/files.ts";

describe("rex-docx new", () => {
  it("lists the templates", async () => {
    const result = await rexDocx(["templates"], tempDirectory());

    expect(result).toEqual({ code: 0, stdout: "blank\ninvoice\nletter\nresume\n", stderr: "" });
  });

  it.each([
    ["blank", "Untitled"],
    ["invoice", "INVOICE"],
    ["letter", "Kind regards,"],
    ["resume", "EXPERIENCE"],
  ])("starts a %s in the current directory that renders", async (template, text) => {
    const directory = tempDirectory();

    const created = await rexDocx(["new", template], directory);
    const rendered = await rexDocx(["render", `${template}.tsx`], directory);

    expect(created).toEqual({ code: 0, stdout: `${template}.tsx\n`, stderr: "" });
    expect(rendered).toEqual({ code: 0, stdout: `${template}.docx\n`, stderr: "" });
    expect(treeText(readDocument(join(directory, `${template}.docx`)))).toContain(text);
  });

  it("names the document FILE, adding .tsx when FILE has no extension", async () => {
    const directory = tempDirectory();

    const result = await rexDocx(["new", "invoice", "acme-march"], directory);

    expect(result.stdout).toBe("acme-march.tsx\n");
    expect(existsSync(join(directory, "acme-march.tsx"))).toBe(true);
  });

  it("exits 1 and leaves the file alone when FILE already exists", async () => {
    const directory = tempDirectory();
    writeFileSync(join(directory, "letter.tsx"), "work in progress");

    const result = await rexDocx(["new", "letter"], directory);

    expect(result).toEqual({ code: 1, stdout: "", stderr: "rex-docx: letter.tsx already exists\n" });
    expect(readFileSync(join(directory, "letter.tsx"), "utf8")).toBe("work in progress");
  });

  it("exits 1 naming the templates when there is no such template", async () => {
    const result = await rexDocx(["new", "memo"], tempDirectory());

    expect(result).toEqual({
      code: 1,
      stdout: "",
      stderr: "rex-docx: no template named memo; the templates are blank, invoice, letter, resume\n",
    });
  });

  it("exits 2 without a template", async () => {
    const result = await rexDocx(["new"], tempDirectory());

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^rex-docx: missing TEMPLATE\n/);
  });
});
