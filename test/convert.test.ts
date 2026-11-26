import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { DocumentNode, Node } from "@react-docx/core";
import { readDocument, rexDocx, tempCopy } from "./support/files.ts";

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

/** The bytes of every image in the document, in order. */
function images(node: DocumentNode | Node | string): Uint8Array[] {
  if (typeof node === "string") return [];
  const own = node.type === "ImageRun" ? [node.props.data] : [];
  return [...own, ...node.children.flatMap((child) => images(child))];
}

describe("rex-docx convert", () => {
  it("writes the .tsx beside a .docx outside the repo, and its images under assets/<stem>/, and prints the .tsx path", async () => {
    const directory = tempCopy("newsletter.docx");

    const result = await rexDocx(["convert", "newsletter.docx"], directory);

    expect(result).toMatchObject({ code: 0, stdout: "newsletter.tsx\n" });
    expect(readFileSync(join(directory, "newsletter.tsx"), "utf8")).toContain(
      'readFileSync(new URL("./assets/newsletter/image1.png", import.meta.url))',
    );
    expect(existsSync(join(directory, "assets", "newsletter", "image1.png"))).toBe(true);
  });

  it("keeps the images of two documents in one directory apart", async () => {
    // A second document, flyer.docx: the newsletter with another picture in place of its image.
    const directory = tempCopy("newsletter.docx");
    await rexDocx(["convert", "newsletter.docx"], directory);
    const source = readFileSync(join(directory, "newsletter.tsx"), "utf8");
    const image = /new URL\("\.\/([^"]+)"/.exec(source)?.[1];
    if (image === undefined) throw new Error("the newsletter's module reads no image");
    writeFileSync(join(directory, decodeURI(image)), Buffer.from(ONE_PIXEL_PNG, "base64"));
    await rexDocx(["render", "newsletter.tsx", "--out", "flyer.docx"], directory);
    const both = tempCopy("newsletter.docx");
    copyFileSync(join(directory, "flyer.docx"), join(both, "flyer.docx"));

    const originals = ["newsletter", "flyer"].map((stem) => images(readDocument(join(both, `${stem}.docx`))));

    const converted = [await rexDocx(["convert", "newsletter.docx"], both), await rexDocx(["convert", "flyer.docx"], both)];
    const rendered = [await rexDocx(["render", "newsletter.tsx"], both), await rexDocx(["render", "flyer.tsx"], both)];

    expect(converted.map((result) => result.code)).toEqual([0, 0]);
    expect(originals[0]).not.toEqual(originals[1]);
    expect(rendered.map((result) => images(readDocument(join(both, result.stdout.trim()))))).toEqual(originals);
  });

  it("resumes an existing .tsx instead of regenerating it", async () => {
    const directory = tempCopy("resume.docx");
    const tsx = join(directory, "resume.tsx");
    writeFileSync(tsx, "// the edit in progress\n");

    const result = await rexDocx(["convert", "resume.docx"], directory);

    expect(result).toEqual({ code: 0, stdout: "resume.tsx\n", stderr: "" });
    expect(readFileSync(tsx, "utf8")).toBe("// the edit in progress\n");
  });

  it("reports the reader's diagnostics on stderr, one line each, naming the .docx", async () => {
    const directory = tempCopy("resume.docx");

    const result = await rexDocx(["convert", "resume.docx"], directory);

    expect(result.code).toBe(0);
    expect(result.stderr).toContain("resume.docx: ignored word/fontTable.xml (1×)\n");
    for (const line of result.stderr.trimEnd().split("\n")) expect(line).toMatch(/^resume\.docx: \w+ /);
  });

  it("refuses a file that is not a .docx", async () => {
    const directory = tempCopy("resume.docx");

    const result = await rexDocx(["convert", "resume.txt"], directory);

    expect(result).toEqual({ code: 1, stdout: "", stderr: "rex-docx: resume.txt: expected a .docx file\n" });
  });
});
