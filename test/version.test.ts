import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";
import { rexDocx, tempDirectory } from "./support/files.ts";

const PACKAGE = new URL("../package.json", import.meta.url);

describe("rex-docx --version", () => {
  it("prints the version in package.json", async () => {
    const { version } = JSON.parse(readFileSync(PACKAGE, "utf8"));

    const result = await rexDocx(["--version"], tempDirectory());

    expect(result).toEqual({ code: 0, stdout: `${version}\n`, stderr: "" });
  });
});
