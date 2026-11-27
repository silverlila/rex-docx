import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it } from "bun:test";
import { cachedFile } from "../src/cache.ts";
import { tempDirectory } from "./support/files.ts";

const bytes = (text: string) => Buffer.from(text);

describe("the cache folder", () => {
  it("writes a file named by its contents, and reuses it for the same contents", () => {
    const folder = tempDirectory();

    const first = cachedFile({ folder, name: "rex-docx-preview", bytes: bytes("build 1"), mode: 0o755 });
    const again = cachedFile({ folder, name: "rex-docx-preview", bytes: bytes("build 1"), mode: 0o755 });

    expect(again).toBe(first);
    expect(basename(first)).toMatch(/^rex-docx-preview-[0-9a-f]{16}$/);
    expect(readFileSync(first, "utf8")).toBe("build 1");
    expect(statSync(first).mode & 0o777).toBe(0o755);
    expect(readdirSync(folder)).toEqual([basename(first)]);
  });

  it("removes the older files of a name when it writes a new one, and nothing else", () => {
    const folder = tempDirectory();
    const request = cachedFile({ folder, name: "rex-keymap-request", bytes: bytes("{}"), mode: 0o644, extension: ".json" });
    cachedFile({ folder, name: "rex-docx-preview", bytes: bytes("build 1"), mode: 0o755 });
    writeFileSync(join(folder, "rex-docx-preview-notes.txt"), "");

    const newer = cachedFile({ folder, name: "rex-docx-preview", bytes: bytes("build 2"), mode: 0o755 });

    expect(readdirSync(folder).sort()).toEqual([basename(newer), "rex-docx-preview-notes.txt", basename(request)].sort());
  });

  it("removes the older files of a name when it reuses the file it already has", () => {
    const folder = tempDirectory();
    const current = cachedFile({ folder, name: "rex-docx-preview", bytes: bytes("build 2"), mode: 0o755 });
    writeFileSync(join(folder, "rex-docx-preview-0123456789abcdef"), "build 1");

    cachedFile({ folder, name: "rex-docx-preview", bytes: bytes("build 2"), mode: 0o755 });

    expect(readdirSync(folder)).toEqual([basename(current)]);
  });
});
