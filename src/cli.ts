import { writeFileSync } from "node:fs";
import { basename, dirname, extname, join } from "node:path";
import { parseArgs } from "node:util";
import { renderToBuffer } from "@react-docx/core";
import { convertDocx, formatDiagnostic } from "./convert.ts";
import { DocumentError, formatDocumentError, loadTree } from "./load.ts";

const USAGE = `usage:
  rex-docx convert FILE.docx             write FILE.tsx and its assets/ beside FILE.docx; print the .tsx path
  rex-docx render FILE.tsx [--out PATH]  write the document (default FILE.edited.docx); print its path
  rex-docx --help                        print this help`;

class UsageError extends Error {}

export function outputPath(tsx: string): string {
  return join(dirname(tsx), `${basename(tsx, extname(tsx))}.edited.docx`);
}

function convert(docx: string): void {
  const conversion = convertDocx(docx);
  if (conversion.kind === "converted") {
    for (const diagnostic of conversion.diagnostics) console.error(formatDiagnostic(docx, diagnostic));
  }
  console.log(conversion.tsx);
}

async function render(tsx: string, out: string | undefined): Promise<void> {
  const path = out ?? outputPath(tsx);
  writeFileSync(path, await renderToBuffer(await loadTree(tsx)));
  console.log(path);
}

function oneFile(positionals: readonly string[]): string {
  const [file, ...rest] = positionals;
  if (file === undefined) throw new UsageError("missing FILE");
  if (rest.length > 0) throw new UsageError(`unexpected argument ${rest[0]}`);
  return file;
}

async function run(args: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: { out: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help === true) {
    console.log(USAGE);
    return;
  }
  const [command, ...files] = positionals;
  if (command === "convert") {
    if (values.out !== undefined) throw new UsageError("convert takes no --out");
    return convert(oneFile(files));
  }
  if (command === "render") return render(oneFile(files), values.out);
  throw new UsageError(command === undefined ? "missing command" : `unknown command ${command}`);
}

/** Runs the CLI and returns its exit code: 0, 1 when the work failed, 2 for a usage error. */
export async function main(args: readonly string[]): Promise<number> {
  try {
    await run(args);
    return 0;
  } catch (error) {
    if (error instanceof DocumentError) {
      console.error(formatDocumentError(error));
      return 1;
    }
    if (error instanceof UsageError || isParseArgsError(error)) {
      console.error(`rex-docx: ${error.message}\n${USAGE}`);
      return 2;
    }
    console.error(`rex-docx: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

function isParseArgsError(error: unknown): error is Error {
  return error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS_");
}
