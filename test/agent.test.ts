import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "bun:test";
import { rexDocx, tempDirectory } from "./support/files.ts";

const SKILL_SOURCE = fileURLToPath(new URL("../skills/rex-docx/SKILL.md", import.meta.url));

/** A temp home directory holding the given agents' folders. */
function homeWith(...folders: string[]): string {
  const home = tempDirectory();
  for (const folder of folders) mkdirSync(join(home, folder));
  return home;
}

function setup(home: string) {
  return rexDocx(["agent", "setup"], home, { HOME: home });
}

function claudeSkill(home: string): string {
  return join(home, ".claude", "skills", "rex-docx", "SKILL.md");
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

describe("rex-docx agent", () => {
  it("prints the skill", async () => {
    const result = await rexDocx(["agent", "skill"], tempDirectory());

    expect(result).toEqual({ code: 0, stdout: readFileSync(SKILL_SOURCE, "utf8"), stderr: "" });
    expect(result.stdout).toStartWith("---\nname: rex-docx\ndescription: ");
  });

  it("installs the skill for Claude Code, stamped in its front matter", async () => {
    const home = homeWith(".claude");

    const result = await setup(home);

    expect(result).toEqual({ code: 0, stdout: `Claude Code: installed ${claudeSkill(home)}\n`, stderr: "" });
    const installed = readFileSync(claudeSkill(home), "utf8");
    expect(installed).toMatch(/^---\nname: rex-docx\ndescription: .+\nmetadata:\n {2}rex-docx-sha256: [0-9a-f]{64}\n---\n/);
    expect(installed).toContain("Edit the `.tsx`, never the `.docx`.");
  });

  it("installs the skill for Codex in ~/.codex/skills", async () => {
    const home = homeWith(".claude", ".codex");

    const result = await setup(home);

    const codexSkill = join(home, ".codex", "skills", "rex-docx", "SKILL.md");
    expect(result.stdout).toBe(`Claude Code: installed ${claudeSkill(home)}\nCodex: installed ${codexSkill}\n`);
    expect(readFileSync(codexSkill, "utf8")).toBe(readFileSync(claudeSkill(home), "utf8"));
  });

  it("changes nothing on a second run, and says the copy is current", async () => {
    const home = homeWith(".claude");
    await setup(home);
    const first = readFileSync(claudeSkill(home), "utf8");

    const result = await setup(home);

    expect(result).toEqual({ code: 0, stdout: `Claude Code: ${claudeSkill(home)} is already current\n`, stderr: "" });
    expect(readFileSync(claudeSkill(home), "utf8")).toBe(first);
  });

  it("leaves alone a copy edited by hand", async () => {
    const home = homeWith(".claude");
    await setup(home);
    const edited = `${readFileSync(claudeSkill(home), "utf8")}\nAlways use A4 paper.\n`;
    writeFileSync(claudeSkill(home), edited);

    const result = await setup(home);

    expect(result.stdout).toBe(`Claude Code: left ${claudeSkill(home)} alone: it was edited after rex-docx wrote it\n`);
    expect(readFileSync(claudeSkill(home), "utf8")).toBe(edited);
  });

  it("leaves alone a copy rex-docx did not write", async () => {
    const home = homeWith(".claude");
    const own = "---\nname: rex-docx\ndescription: my own notes\n---\n\nMy rules.\n";
    mkdirSync(join(home, ".claude", "skills", "rex-docx"), { recursive: true });
    writeFileSync(claudeSkill(home), own);

    const result = await setup(home);

    expect(result.stdout).toBe(`Claude Code: left ${claudeSkill(home)} alone: rex-docx did not write it\n`);
    expect(readFileSync(claudeSkill(home), "utf8")).toBe(own);
  });

  it("updates an unchanged copy of older content", async () => {
    const fresh = homeWith(".claude");
    await setup(fresh);
    const home = homeWith(".claude");
    const older = "---\nname: rex-docx\ndescription: an older skill\n---\n\nOlder advice.\n";
    const stampedOlder = older.replace("\n---\n", `\nmetadata:\n  rex-docx-sha256: ${sha256(older)}\n---\n`);
    mkdirSync(join(home, ".claude", "skills", "rex-docx"), { recursive: true });
    writeFileSync(claudeSkill(home), stampedOlder);

    const result = await setup(home);

    expect(result).toEqual({ code: 0, stdout: `Claude Code: updated ${claudeSkill(home)}\n`, stderr: "" });
    expect(readFileSync(claudeSkill(home), "utf8")).toBe(readFileSync(claudeSkill(fresh), "utf8"));
  });

  it("says no agent was found when the home has no agent's folder", async () => {
    const home = homeWith();

    const result = await setup(home);

    expect(result).toEqual({
      code: 0,
      stdout: `no coding agent found: there is no ${join(home, ".claude")} or ${join(home, ".codex")}\n`,
      stderr: "",
    });
  });

  it("exits 2 without skill or setup", async () => {
    const result = await rexDocx(["agent"], tempDirectory());

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^rex-docx: missing skill or setup\n/);
  });
});
