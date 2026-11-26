/** What is built into rex-docx: the preview page's script and the templates. Imported as macros, so
 *  they run when rex-docx is built, or loaded from source, and a compiled binary needs neither the
 *  page's sources nor templates/ on disk. */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PAGE = fileURLToPath(new URL("./page/main.tsx", import.meta.url));
const TEMPLATES = fileURLToPath(new URL("../templates/", import.meta.url));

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

/** Each templates/<name>.tsx, by name. */
export function templateSources(): Record<string, string> {
  const names = readdirSync(TEMPLATES).filter((name) => name.endsWith(".tsx"));
  return Object.fromEntries(names.map((name) => [name.slice(0, -".tsx".length), readFileSync(`${TEMPLATES}${name}`, "utf8")]));
}
