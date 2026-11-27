/**
 * What is built into rex-docx: the page's script, the skill, the Rex plugin, Rex's default keys, the blank
 * document, the version.
 *
 * These are Bun macros, so they run when rex-docx is built and a compiled binary needs none of their
 * sources on disk. A macro cannot call `Bun.build`, so the page's script is built with the `bun` CLI.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PAGE = fileURLToPath(new URL("./page/main.tsx", import.meta.url));
const BLANK = fileURLToPath(new URL("./blank.tsx", import.meta.url));
const SKILL = fileURLToPath(new URL("../skills/rex-docx/SKILL.md", import.meta.url));
const PLUGIN = fileURLToPath(new URL("../rex/docx.lua", import.meta.url));
const DEFAULT_KEYS = fileURLToPath(new URL("../rex/mac-default-keys.json", import.meta.url));
const PACKAGE = fileURLToPath(new URL("../package.json", import.meta.url));

/** src/page/main.tsx bundled for the browser. A macro cannot call Bun.build, so this runs the CLI. */
export function pageScript(): string {
  const result = Bun.spawnSync([
    process.execPath,
    "build",
    PAGE,
    "--target=browser",
    "--format=esm",
    "--minify",
    "--define",
    'process.env.NODE_ENV="production"',
  ]);
  if (!result.success) throw new Error(`bundling ${PAGE} failed:\n${result.stderr.toString()}`);
  return result.stdout.toString();
}

export function skillSource(): string {
  return readFileSync(SKILL, "utf8");
}

export function pluginSource(): string {
  return readFileSync(PLUGIN, "utf8");
}

export function defaultKeysSource(): string {
  return readFileSync(DEFAULT_KEYS, "utf8");
}

export function packageVersion(): string {
  const manifest: unknown = JSON.parse(readFileSync(PACKAGE, "utf8"));
  if (typeof manifest !== "object" || manifest === null || !("version" in manifest) || typeof manifest.version !== "string") {
    throw new Error(`${PACKAGE} has no version`);
  }
  return manifest.version;
}

export function packageRepository(): string {
  const manifest: unknown = JSON.parse(readFileSync(PACKAGE, "utf8"));
  const repository = typeof manifest === "object" && manifest !== null && "repository" in manifest ? manifest.repository : undefined;
  const match = typeof repository === "string" ? /^github:([\w.-]+\/[\w.-]+)$/.exec(repository) : null;
  if (match === null) throw new Error(`${PACKAGE} has no repository written github:OWNER/REPO`);
  return match[1];
}

export function blankSource(): string {
  return readFileSync(BLANK, "utf8");
}
