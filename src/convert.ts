/** Converts a .docx into a react-docx module beside it: `<stem>.tsx` plus its images under
 *  `assets/<stem>/`, so documents converted in one directory keep their images apart.
 *  An existing `<stem>.tsx` is the edit in progress, so it is resumed, never regenerated. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { componentName, printJsx } from "@react-docx/core/codegen";
import { NotADocxError, readDocx, type Diagnostic } from "@react-docx/core/reader";

const DOCX = /\.docx$/i;

export type Conversion =
  | { readonly kind: "resumed"; readonly tsx: string }
  | { readonly kind: "converted"; readonly tsx: string; readonly diagnostics: readonly Diagnostic[] };

export function modulePath(docx: string): string {
  if (!DOCX.test(docx)) throw new Error(`${docx}: expected a .docx file`);
  return join(dirname(docx), `${basename(docx).replace(DOCX, "")}.tsx`);
}

export function convertDocx(docx: string): Conversion {
  const tsx = modulePath(docx);
  if (existsSync(tsx)) return { kind: "resumed", tsx };

  const { document, diagnostics } = read(docx);
  const module = printJsx(document, { componentName: componentName(basename(docx)) });
  const stem = basename(tsx, ".tsx");
  for (const asset of module.assets) {
    const path = join(dirname(tsx), ASSETS, stem, asset.path.slice(ASSETS.length));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, asset.bytes);
  }
  writeFileSync(tsx, module.source.replaceAll(`new URL("./${ASSETS}`, `new URL("./${ASSETS}${encodeURIComponent(stem)}/`));
  return { kind: "converted", tsx, diagnostics };
}

/** Where printJsx puts the images, and where its module reads them from: `./assets/image1.png`. */
const ASSETS = "assets/";

function read(docx: string): ReturnType<typeof readDocx> {
  try {
    return readDocx(new Uint8Array(readFileSync(docx)));
  } catch (error) {
    if (error instanceof NotADocxError) throw new Error(`${docx}: not a Word document (${error.message})`);
    throw error;
  }
}

/** One line per diagnostic, for stderr. */
export function formatDiagnostic(docx: string, diagnostic: Diagnostic): string {
  if (diagnostic.kind === "ignored") return `${docx}: ignored ${diagnostic.element} (${diagnostic.count}×)`;
  return `${docx}: ${diagnostic.kind} ${diagnostic.element} in ${diagnostic.part}: ${diagnostic.detail}`;
}
