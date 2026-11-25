import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rexDocx, tempCopy } from "./support/files.ts";

describe("rex-docx convert", () => {
  it("writes the .tsx and its images beside a .docx outside the repo and prints the .tsx path", async () => {
    const directory = tempCopy("newsletter.docx");

    const result = await rexDocx(["convert", "newsletter.docx"], directory);

    expect(result).toMatchObject({ code: 0, stdout: "newsletter.tsx\n" });
    expect(readFileSync(join(directory, "newsletter.tsx"), "utf8")).toContain(
      'readFileSync(new URL("./assets/image1.png", import.meta.url))',
    );
    expect(existsSync(join(directory, "assets", "image1.png"))).toBe(true);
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
