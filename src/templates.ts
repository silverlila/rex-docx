/** The documents `rex-docx new` starts from: each `templates/<name>.tsx` in this repo, copied to
 *  wherever the user works. */

import { constants, copyFileSync, readdirSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";

const TEMPLATES = fileURLToPath(new URL("../templates/", import.meta.url));

export function templateNames(): string[] {
  return readdirSync(TEMPLATES)
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => name.slice(0, -".tsx".length))
    .sort();
}

/** Copies the template to `file` (default `<template>.tsx`; `.tsx` is added when it has no extension)
 *  and returns that path. Never overwrites a file. */
export function newDocument({ template, file }: { readonly template: string; readonly file: string | undefined }): string {
  const names = templateNames();
  if (!names.includes(template)) throw new Error(`no template named ${template}; the templates are ${names.join(", ")}`);
  const path = file === undefined ? `${template}.tsx` : extname(file) === "" ? `${file}.tsx` : file;
  try {
    copyFileSync(`${TEMPLATES}${template}.tsx`, path, constants.COPYFILE_EXCL);
  } catch (error) {
    if (isCode(error, "EEXIST")) throw new Error(`${path} already exists`);
    throw error;
  }
  return path;
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}
