/** The documents `rex-docx new` starts from: each `templates/<name>.tsx` in this repo, built into
 *  rex-docx and copied to wherever the user works. */

import { writeFileSync } from "node:fs";
import { extname } from "node:path";
import { templateSources } from "./embedded.ts" with { type: "macro" };

const TEMPLATES: Record<string, string> = templateSources();

export function templateNames(): string[] {
  return Object.keys(TEMPLATES).sort();
}

/** Copies the template to `file` (default `<template>.tsx`; `.tsx` is added when it has no extension)
 *  and returns that path. Never overwrites a file. */
export function newDocument({ template, file }: { readonly template: string; readonly file: string | undefined }): string {
  const source = TEMPLATES[template];
  if (source === undefined) throw new Error(`no template named ${template}; the templates are ${templateNames().join(", ")}`);
  const path = file === undefined ? `${template}.tsx` : extname(file) === "" ? `${file}.tsx` : file;
  try {
    writeFileSync(path, source, { flag: "wx" });
  } catch (error) {
    if (isCode(error, "EEXIST")) throw new Error(`${path} already exists`);
    throw error;
  }
  return path;
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
