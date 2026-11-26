/** The skill that teaches a coding agent to use rex-docx (skills/rex-docx/SKILL.md, built into rex-docx),
 *  and installing it where each coding agent on this machine reads skills. */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { skillSource } from "./embedded.ts" with { type: "macro" };

const SKILL: string = skillSource();

/** Each agent's folder in the home directory, and the skill's path inside it. Codex's own skill-installer
 *  writes to `$CODEX_HOME/skills`, by default `~/.codex/skills`. */
const AGENTS = [
  { name: "Claude Code", folder: ".claude" },
  { name: "Codex", folder: ".codex" },
] as const;

const SKILL_PATH = join("skills", "rex-docx", "SKILL.md");

/** The stamp an installed copy carries in its front matter: the SHA-256 of the skill text it was
 *  written with, the copy without these two lines. `metadata` is the front-matter key the Agent Skills
 *  format leaves for additions like this. */
const STAMP = /^metadata:\n {2}rex-docx-sha256: ([0-9a-f]{64})\n/m;

/** An installed copy, as setup finds it. */
type CopyState = "missing" | "current" | "older" | "edited" | "foreign";

/** What setup does with a copy in each state: whether it writes the skill, and how it reports it. */
const SETUP = {
  missing: { write: true, report: (path: string) => `installed ${path}` },
  older: { write: true, report: (path: string) => `updated ${path}` },
  current: { write: false, report: (path: string) => `${path} is already current` },
  edited: { write: false, report: (path: string) => `left ${path} alone: it was edited after rex-docx wrote it` },
  foreign: { write: false, report: (path: string) => `left ${path} alone: rex-docx did not write it` },
} as const satisfies Record<CopyState, { readonly write: boolean; readonly report: (path: string) => string }>;

/** The skill as `rex-docx agent skill` prints it. */
export function skillText(): string {
  return SKILL;
}

/** Installs the skill for each agent whose folder is in `home`, never replacing a copy that was edited or
 *  that rex-docx did not write, and returns one line per agent saying what it did. */
export function setupAgents(home: string): string[] {
  const found = AGENTS.filter((agent) => existsSync(join(home, agent.folder)));
  if (found.length === 0) {
    return [`no coding agent found: there is no ${AGENTS.map((agent) => join(home, agent.folder)).join(" or ")}`];
  }
  return found.map((agent) => `${agent.name}: ${setupCopy(join(home, agent.folder, SKILL_PATH))}`);
}

function setupCopy(path: string): string {
  const step = SETUP[copyState(existsSync(path) ? readFileSync(path, "utf8") : null)];
  if (step.write) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, stamped(SKILL));
  }
  return step.report(path);
}

function copyState(copy: string | null): CopyState {
  if (copy === null) return "missing";
  const stamp = STAMP.exec(copy);
  if (stamp === null) return "foreign";
  if (sha256(copy.replace(STAMP, "")) !== stamp[1]) return "edited";
  return stamp[1] === sha256(SKILL) ? "current" : "older";
}

/** The skill with its stamp added at the end of its front matter. */
function stamped(skill: string): string {
  const end = skill.indexOf("\n---\n", "---".length);
  if (!skill.startsWith("---\n") || end === -1) throw new Error("the rex-docx skill has no front matter");
  const at = end + 1;
  return `${skill.slice(0, at)}metadata:\n  rex-docx-sha256: ${sha256(skill)}\n${skill.slice(at)}`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
