import { copyFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { describe, expect, it } from "bun:test";
import type { DocumentNode, Node } from "@react-docx/core";
import { readDocument, rexDocx, tempCopy, tempDirectory, workspaces } from "./support/files.ts";

const ONE_PIXEL_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==";

/** The bytes of every image in the document, in order. */
function images(node: DocumentNode | Node | string): Uint8Array[] {
  if (typeof node === "string") return [];
  const own = node.type === "ImageRun" ? [node.props.data] : [];
  return [...own, ...node.children.flatMap((child) => images(child))];
}

describe("rex-docx convert", () => {
  it("writes the .tsx and its images under assets/ in the .docx's workspace, leaving its folder as it was, and prints the .tsx path", async () => {
    const directory = tempCopy("newsletter.docx");
    const state = tempDirectory();

    const result = await rexDocx(["convert", "newsletter.docx"], directory, { XDG_STATE_HOME: state });

    expect(result.code).toBe(0);
    const tsx = result.stdout.trimEnd();
    expect(workspaces(state)).toEqual([dirname(tsx)]);
    expect(basename(tsx)).toBe("newsletter.tsx");
    expect(readFileSync(tsx, "utf8")).toContain('readFileSync(new URL("./assets/image1.png", import.meta.url))');
    expect(existsSync(join(dirname(tsx), "assets", "image1.png"))).toBe(true);
    expect(readdirSync(directory)).toEqual(["newsletter.docx"]);
  });

  it("keeps the images of two documents in one directory apart", async () => {
    // A second document, flyer.docx: the newsletter with another picture in place of its image.
    const directory = tempCopy("newsletter.docx");
    const newsletter = (await rexDocx(["convert", "newsletter.docx"], directory)).stdout.trimEnd();
    const image = /new URL\("\.\/([^"]+)"/.exec(readFileSync(newsletter, "utf8"))?.[1];
    if (image === undefined) throw new Error("the newsletter's module reads no image");
    writeFileSync(join(dirname(newsletter), decodeURI(image)), Buffer.from(ONE_PIXEL_PNG, "base64"));
    await rexDocx(["render", newsletter, "--out", join(directory, "flyer.docx")], directory);
    const both = tempCopy("newsletter.docx");
    copyFileSync(join(directory, "flyer.docx"), join(both, "flyer.docx"));

    const originals = ["newsletter", "flyer"].map((stem) => images(readDocument(join(both, `${stem}.docx`))));

    const env = { XDG_STATE_HOME: tempDirectory() };
    const converted = [await rexDocx(["convert", "newsletter.docx"], both, env), await rexDocx(["convert", "flyer.docx"], both, env)];
    const rendered = await Promise.all(converted.map((result) => rexDocx(["render", result.stdout.trimEnd()], both, env)));

    expect(converted.map((result) => result.code)).toEqual([0, 0]);
    expect(originals[0]).not.toEqual(originals[1]);
    expect(rendered.map((result) => images(readDocument(result.stdout.trimEnd())))).toEqual(originals);
  });

  it("resumes the .tsx in the workspace, with its edit, instead of regenerating it", async () => {
    const directory = tempCopy("resume.docx");
    const env = { XDG_STATE_HOME: tempDirectory() };
    const tsx = (await rexDocx(["convert", "resume.docx"], directory, env)).stdout.trimEnd();
    writeFileSync(tsx, "// the edit in progress\n");

    const result = await rexDocx(["convert", "resume.docx"], directory, env);

    expect(result).toEqual({ code: 0, stdout: `${tsx}\n`, stderr: "" });
    expect(readFileSync(tsx, "utf8")).toBe("// the edit in progress\n");
  });

  it("gives two .docx files of the same name in different folders a workspace each", async () => {
    const env = { XDG_STATE_HOME: tempDirectory() };

    const first = await rexDocx(["convert", "resume.docx"], tempCopy("resume.docx"), env);
    const second = await rexDocx(["convert", "resume.docx"], tempCopy("resume.docx"), env);

    expect(first.stdout).not.toBe(second.stdout);
    expect(workspaces(env.XDG_STATE_HOME).sort()).toEqual([dirname(first.stdout.trimEnd()), dirname(second.stdout.trimEnd())].sort());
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
