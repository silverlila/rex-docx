/** Loads a react-docx module (.tsx, .jsx or .ts) and renders it to a canonical document tree.
 *
 *  The module runs in Node, from wherever it lives, so esbuild bundles it first:
 *  - every package import stays external and the bundle is written into this repo's .cache/, so `react`,
 *    `docx` and `@react-docx/core` resolve to this repo's copies: one React for the hooks and the renderer;
 *  - `import.meta.url` in each file is that file's own URL, so `new URL("./assets/…", import.meta.url)`
 *    still finds the files beside it;
 *  - no tsconfig.json is read: one in a project above the module could name another JSX runtime;
 *  - each load writes a bundle under a new name, so Node's module cache never serves a stale module.
 *  The bundle carries an inline source map, and source maps are enabled, so a stack frame inside the
 *  module names the source's own line. */

import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, rmSync } from "node:fs";
import { basename, extname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { build, type Message, type Plugin } from "esbuild";
import React from "react";
import { renderToTree, type DocumentNode } from "@react-docx/core";

const CACHE = fileURLToPath(new URL("../.cache/modules/", import.meta.url));

/** A module that failed to compile, evaluate or render. `line` and `column` are 1-based positions in
 *  `file`, or null when neither esbuild nor the stack trace named one. */
export class DocumentError extends Error {
  readonly file: string;
  readonly line: number | null;
  readonly column: number | null;

  constructor(options: { file: string; line: number | null; column: number | null; message: string }) {
    super(options.message);
    this.name = "DocumentError";
    this.file = options.file;
    this.line = options.line;
    this.column = options.column;
  }
}

/** `file:line:column: message`, the shape compilers print. */
export function formatDocumentError(error: Pick<DocumentError, "file" | "line" | "column" | "message">): string {
  const at = error.line === null ? error.file : `${error.file}:${error.line}:${error.column ?? 1}`;
  return `${at}: ${error.message}`;
}

export async function loadTree(file: string): Promise<DocumentNode> {
  const source = resolve(file);
  const exported = await importDefault(source);
  return attempt(source, () => renderToTree(toElement(source, exported)));
}

async function importDefault(source: string): Promise<unknown> {
  const bundle = await compile(source);
  process.setSourceMapsEnabled(true);
  try {
    const module: { default?: unknown } = await attempt(source, () => import(pathToFileURL(bundle).href));
    return module.default;
  } finally {
    rmSync(bundle, { force: true });
  }
}

async function compile(source: string): Promise<string> {
  mkdirSync(CACHE, { recursive: true });
  const bundle = join(CACHE, `${basename(source, extname(source))}-${randomUUID()}.mjs`);
  try {
    await build({
      entryPoints: [source],
      outfile: bundle,
      bundle: true,
      format: "esm",
      platform: "node",
      packages: "external",
      jsx: "automatic",
      tsconfigRaw: {},
      define: { "import.meta.url": FILE_URL },
      plugins: [importFileUrl],
      sourcemap: "inline",
      logLevel: "silent",
    });
  } catch (error) {
    throw buildError(source, error);
  }
  return bundle;
}

/** The name `import.meta.url` becomes in every bundled file; `importFileUrl` imports it into each. */
const FILE_URL = "__rexDocxFileUrl";
const FILE_URL_NAMESPACE = "rex-docx-file-url";

/** Imports FILE_URL, the file's own URL, from a module made for it. The import goes after the file's
 *  last line, so no line or column moves, and imports are hoisted. esbuild keeps each file's top-level
 *  names apart when it bundles them. */
const importFileUrl: Plugin = {
  name: "import-file-url",
  setup(build) {
    build.onLoad({ filter: /\.(?:[cm]?[jt]s|[jt]sx)$/, namespace: "file" }, async ({ path }) => {
      const from = JSON.stringify(`${FILE_URL_NAMESPACE}:${path}`);
      return { contents: `${await readFile(path, "utf8")}\nimport ${FILE_URL} from ${from};\n`, loader: "default" };
    });
    build.onResolve({ filter: new RegExp(`^${FILE_URL_NAMESPACE}:`) }, ({ path }) => ({
      path: path.slice(FILE_URL_NAMESPACE.length + 1),
      namespace: FILE_URL_NAMESPACE,
    }));
    build.onLoad({ filter: /.*/, namespace: FILE_URL_NAMESPACE }, ({ path }) => ({
      contents: `export default ${JSON.stringify(pathToFileURL(path).href)};`,
      loader: "js",
    }));
  },
};

function buildError(source: string, error: unknown): unknown {
  if (!hasBuildErrors(error)) return error;
  const [first] = error.errors;
  if (first === undefined) return error;
  const location = first.location;
  return new DocumentError({
    file: location === null ? source : resolve(location.file),
    line: location?.line ?? null,
    column: location === null ? null : location.column + 1,
    message: first.text,
  });
}

function hasBuildErrors(error: unknown): error is { errors: Message[] } {
  return typeof error === "object" && error !== null && "errors" in error && Array.isArray(error.errors);
}

function toElement(source: string, exported: unknown): React.ReactElement {
  if (React.isValidElement(exported)) return exported;
  if (typeof exported === "function") return React.createElement(exported as React.ComponentType);
  throw new DocumentError({
    file: source,
    line: null,
    column: null,
    message: "the default export is neither a component nor an element",
  });
}

/** Runs `work`, turning what it throws into a DocumentError located at the source's line in its stack. */
async function attempt<T>(source: string, work: () => T | Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DocumentError) throw error;
    const at = stackPosition(source, error);
    throw new DocumentError({
      file: source,
      line: at?.line ?? null,
      column: at?.column ?? null,
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

/** The first stack frame inside the source. Frames may name it by path or URL, and by its real path
 *  when it sits under a symlink (macOS's /tmp). */
function stackPosition(source: string, error: unknown): { line: number; column: number } | null {
  if (!(error instanceof Error) || error.stack === undefined) return null;
  const names = new Set([source, realpathSync(source)].flatMap((path) => [path, pathToFileURL(path).href]));
  const pattern = new RegExp(`(?:${[...names].map(escapeRegExp).join("|")}):(\\d+):(\\d+)`);
  const match = pattern.exec(error.stack);
  return match === null ? null : { line: Number(match[1]), column: Number(match[2]) };
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
