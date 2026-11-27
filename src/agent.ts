/**
 * The rex-docx skill, and installing it where each coding agent on this machine reads skills.
 *
 * Codex's own skill-installer writes to `$CODEX_HOME/skills`, by default `~/.codex/skills`. The Agent
 * Skills format leaves the front matter's `metadata` free for additions, so an installed copy carries its
 * stamp there: the SHA-256 of the skill text it was written with.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { skillSource } from "./embedded.ts" with { type: "macro" };

const SKILL: string = skillSource();

const AGENTS = [
  { name: "Claude Code", folder: ".claude" },
  { name: "Codex", folder: ".codex" },
] as const;

const SKILL_PATH = join("skills", "rex-docx", "SKILL.md");

const STAMP = /^metadata:\n {2}rex-docx-sha256: ([0-9a-f]{64})\n/m;

type CopyState = "missing" | "current" | "older" | "edited" | "foreign";

const SETUP = {
  missing: { write: true, report: (path: string) => `installed ${path}` },
  older: { write: true, report: (path: string) => `updated ${path}` },
  current: { write: false, report: (path: string) => `${path} is already current` },
  edited: { write: false, report: (path: string) => `left ${path} alone: it was edited after rex-docx wrote it` },
  foreign: { write: false, report: (path: string) => `left ${path} alone: rex-docx did not write it` },
} as const satisfies Record<CopyState, { readonly write: boolean; readonly report: (path: string) => string }>;

export function skillText(): string {
  return SKILL;
}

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

function stamped(skill: string): string {
  const end = skill.indexOf("\n---\n", "---".length);
  if (!skill.startsWith("---\n") || end === -1) throw new Error("the rex-docx skill has no front matter");
  const at = end + 1;
  return `${skill.slice(0, at)}metadata:\n  rex-docx-sha256: ${sha256(skill)}\n${skill.slice(at)}`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
