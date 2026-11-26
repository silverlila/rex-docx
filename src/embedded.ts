/** What is built into rex-docx: the preview page's script, the agent skill, the Rex plugin, the
 *  templates and the version. Imported as macros, so they run when rex-docx is built, or loaded from
 *  source, and a compiled binary needs none of the page's sources, skills/, rex/, templates/ or
 *  package.json on disk. */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PAGE = fileURLToPath(new URL("./page/main.tsx", import.meta.url));
const TEMPLATES = fileURLToPath(new URL("../templates/", import.meta.url));
const SKILL = fileURLToPath(new URL("../skills/rex-docx/SKILL.md", import.meta.url));
const PLUGIN = fileURLToPath(new URL("../rex/docx.lua", import.meta.url));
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

/** skills/rex-docx/SKILL.md, the skill `rex-docx agent setup` installs. */
export function skillSource(): string {
  return readFileSync(SKILL, "utf8");
}

/** rex/docx.lua, the Rex plugin `rex-docx rex install` writes. */
export function pluginSource(): string {
  return readFileSync(PLUGIN, "utf8");
}

/** package.json's `version`, which `rex-docx --version` prints. */
export function packageVersion(): string {
  const manifest: unknown = JSON.parse(readFileSync(PACKAGE, "utf8"));
  if (typeof manifest !== "object" || manifest === null || !("version" in manifest) || typeof manifest.version !== "string") {
    throw new Error(`${PACKAGE} has no version`);
  }
  return manifest.version;
}

/** The GitHub repository releases are published to, as `OWNER/REPO`, from package.json's
 *  `repository`, written `github:OWNER/REPO`. */
export function packageRepository(): string {
  const manifest: unknown = JSON.parse(readFileSync(PACKAGE, "utf8"));
  const repository = typeof manifest === "object" && manifest !== null && "repository" in manifest ? manifest.repository : undefined;
  const match = typeof repository === "string" ? /^github:([\w.-]+\/[\w.-]+)$/.exec(repository) : null;
  if (match === null) throw new Error(`${PACKAGE} has no repository written github:OWNER/REPO`);
  return match[1];
}

/** Each templates/<name>.tsx, by name. */
export function templateSources(): Record<string, string> {
  const names = readdirSync(TEMPLATES).filter((name) => name.endsWith(".tsx"));
  return Object.fromEntries(names.map((name) => [name.slice(0, -".tsx".length), readFileSync(`${TEMPLATES}${name}`, "utf8")]));
}
