/** The Worker that `loadTree` renders one module in. It imports the module, renders its default export
 *  to a document tree, answers once, and is ended.
 *
 *  `react` and `@react-docx/core` resolve to this program's own copies wherever the module lives, so
 *  nothing needs installing beside it and the hooks and the renderer share one React. What the module
 *  prints is passed to the program's console, which a pane sends to its log. */

import { format } from "node:util";
import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { plugin } from "bun";
import * as React from "react";
import * as jsxRuntime from "react/jsx-runtime";
import * as jsxDevRuntime from "react/jsx-dev-runtime";
import * as core from "@react-docx/core";
import type { DocumentNode } from "@react-docx/core";

/** What went wrong: `line` and `column` are 1-based positions in `file`, or null when nothing named one. */
export type Failure = { readonly file: string; readonly line: number | null; readonly column: number | null; readonly message: string };

export type Reply =
  | { readonly kind: "rendered"; readonly tree: DocumentNode }
  | { readonly kind: "failed"; readonly failure: Failure }
  | { readonly kind: "console"; readonly method: ConsoleMethod; readonly text: string };

type ConsoleMethod = (typeof CONSOLE_METHODS)[number];

const CONSOLE_METHODS = ["log", "info", "warn", "error", "debug"] as const;

const EMBEDDED: Record<string, object> = {
  react: React,
  "react/jsx-runtime": jsxRuntime,
  "react/jsx-dev-runtime": jsxDevRuntime,
  "@react-docx/core": core,
};

plugin({
  name: "embedded-packages",
  setup(build) {
    for (const [name, exports] of Object.entries(EMBEDDED)) {
      build.module(name, () => ({ exports: { ...exports }, loader: "object" }));
    }
  },
});

declare const self: Worker;

for (const method of CONSOLE_METHODS) {
  console[method] = (...args: unknown[]) => reply({ kind: "console", method, text: format(...args) });
}

self.onmessage = async (event: MessageEvent<string>) => {
  reply(await render(event.data));
};

function reply(message: Reply): void {
  self.postMessage(message);
}

async function render(source: string): Promise<Reply> {
  try {
    const module: { default?: unknown } = await import(source);
    const element = toElement(module.default);
    if (element === null) {
      return { kind: "failed", failure: { file: source, line: null, column: null, message: "the default export is neither a component nor an element" } };
    }
    return { kind: "rendered", tree: core.renderToTree(element) };
  } catch (error) {
    return { kind: "failed", failure: failure(source, error) };
  }
}

function toElement(exported: unknown): React.ReactElement | null {
  if (React.isValidElement(exported)) return exported;
  if (typeof exported === "function") return React.createElement(exported as React.ComponentType);
  return null;
}

/** A module that did not compile is located where Bun's first message says, by its real path, since
 *  Bun names it either way; one that threw, at the first frame of its stack inside the source. */
function failure(source: string, error: unknown): Failure {
  const located = buildMessages(error).find((message) => message.position !== null);
  if (located?.position) {
    const { file, line, column } = located.position;
    return { file: realpathSync(file), line, column, message: located.message };
  }
  const at = stackPosition(source, error);
  return { file: source, line: at?.line ?? null, column: at?.column ?? null, message: error instanceof Error ? error.message : String(error) };
}

type BuildMessage = { readonly message: string; readonly position: { readonly file: string; readonly line: number; readonly column: number } | null };

function buildMessages(error: unknown): BuildMessage[] {
  if (error instanceof AggregateError) return error.errors.filter(isBuildMessage);
  return isBuildMessage(error) ? [error] : [];
}

function isBuildMessage(value: unknown): value is BuildMessage {
  return typeof value === "object" && value !== null && "message" in value && "position" in value;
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
