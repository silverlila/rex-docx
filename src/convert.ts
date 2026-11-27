import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { componentName, printJsx } from "@react-docx/core/codegen";
import { NotADocxError, readDocx, type Diagnostic } from "@react-docx/core/reader";
import { docxModule, fingerprint, originalChanged, startWorkspace } from "./workspace.ts";

const DOCX = /\.docx$/i;

export type Conversion =
  | { readonly kind: "resumed"; readonly tsx: string; readonly originalChanged: boolean }
  | { readonly kind: "converted"; readonly tsx: string; readonly diagnostics: readonly Diagnostic[] };

export function modulePath({ documents, docx }: { readonly documents: string; readonly docx: string }): string {
  if (!DOCX.test(docx)) throw new Error(`${docx}: expected a .docx file`);
  return docxModule({ documents, docx: realpathSync(docx) });
}

export function convertDocx({ documents, docx }: { readonly documents: string; readonly docx: string }): Conversion {
  const tsx = modulePath({ documents, docx });
  if (existsSync(tsx)) return { kind: "resumed", tsx, originalChanged: originalChanged(tsx) };

  const original = fingerprint(docx);
  const { document, diagnostics } = read(docx);
  const module = printJsx(document, { componentName: componentName(basename(docx)) });
  const dropped = diagnostics.filter((diagnostic) => diagnostic.kind === "dropped").length;
  startWorkspace({ tsx, origin: { kind: "docx", path: realpathSync(docx), dropped, fingerprint: original } });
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

export function changedOriginalMessage(docx: string): string {
  return `rex-docx: ${docx} changed since it was converted; this keeps the edits made before. To start over from the new file, run rex-docx forget ${shellWord(docx)} and open it again`;
}

function shellWord(path: string): string {
  return /^[\w@%+=:,./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
}

export function formatDiagnostic(docx: string, diagnostic: Diagnostic): string {
  if (diagnostic.kind === "ignored") return `${docx}: ignored ${diagnostic.element} (${diagnostic.count}×)`;
  return `${docx}: ${diagnostic.kind} ${diagnostic.element} in ${diagnostic.part}: ${diagnostic.detail}`;
}
