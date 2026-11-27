/** Converts a .docx into a react-docx module in the workspace for that file (workspace.ts): `<stem>.tsx`
 *  plus its images under `assets/`. Nothing is written beside the .docx.
 *  An existing `<stem>.tsx` is the edit in progress, so it is resumed, never regenerated. */

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { componentName, printJsx } from "@react-docx/core/codegen";
import { NotADocxError, readDocx, type Diagnostic } from "@react-docx/core/reader";
import { docxModule, startWorkspace } from "./workspace.ts";

const DOCX = /\.docx$/i;

export type Conversion =
  | { readonly kind: "resumed"; readonly tsx: string }
  | { readonly kind: "converted"; readonly tsx: string; readonly diagnostics: readonly Diagnostic[] };

/** The module the .docx at `docx` is converted to, in the documents directory `documents`. */
export function modulePath({ documents, docx }: { readonly documents: string; readonly docx: string }): string {
  if (!DOCX.test(docx)) throw new Error(`${docx}: expected a .docx file`);
  return docxModule({ documents, docx: realpathSync(docx) });
}

/** The module is written last, so a conversion that stops part way is done again the next time. */
export function convertDocx({ documents, docx }: { readonly documents: string; readonly docx: string }): Conversion {
  const tsx = modulePath({ documents, docx });
  if (existsSync(tsx)) return { kind: "resumed", tsx };

  const { document, diagnostics } = read(docx);
  const module = printJsx(document, { componentName: componentName(basename(docx)) });
  const dropped = diagnostics.filter((diagnostic) => diagnostic.kind === "dropped").length;
  startWorkspace({ tsx, origin: { kind: "docx", path: realpathSync(docx), dropped } });
  for (const asset of module.assets) {
    const path = join(dirname(tsx), asset.path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, asset.bytes);
  }
  writeFileSync(tsx, module.source);
  return { kind: "converted", tsx, diagnostics };
}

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
