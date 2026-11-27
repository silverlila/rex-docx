/**
 * Pictures of a pane's pages, for an agent to check how the document looks.
 *
 * The pane's own window is hidden whenever its tab is not shown, and a hidden window's page has no
 * size, so the pictures are taken by the preview window's program in capture mode
 * (`--capture URL DIRECTORY`): it loads the pane's page in a window off screen, writes one PNG per page
 * into DIRECTORY, prints each path, and exits non-zero with the reason on stderr when it cannot.
 *
 * Each document has one folder in the system's temporary folder, `rex-docx-screenshots/<stem>-<hash>`,
 * and each capture first removes the `page-N.png` files there, so it holds only the latest pages and
 * never one left from a longer version of the document. macOS clears old files out of that folder itself.
 */

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, extname, join, resolve } from "node:path";
import type { Pane } from "./registry.ts";
import { windowProgram } from "./pane.ts";

export async function capturePages({ pane, out }: { readonly pane: Pane; readonly out: string | undefined }): Promise<string[]> {
  const directory = out === undefined ? documentFolder(pane.tsx) : resolve(out);
  mkdirSync(directory, { recursive: true });
  for (const name of readdirSync(directory)) if (PAGE.test(name)) rmSync(join(directory, name), { force: true });
  const { program } = await windowProgram();
  const capture = spawn(program, ["--capture", pane.url, directory], { stdio: ["ignore", "pipe", "pipe"] });
  let stdout = "";
  let stderr = "";
  capture.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
  capture.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
  const code = await new Promise<number | null>((done, fail) => {
    capture.once("error", fail);
    capture.once("close", done);
  });
  if (code !== 0) throw new Error(stderr.trim() || `the capture exited with status ${code}`);
  if (stderr !== "") process.stderr.write(stderr);
  return stdout.split("\n").filter((line) => line !== "");
}

const PAGE = /^page-\d+\.png$/;

function documentFolder(tsx: string): string {
  const id = createHash("sha256").update(tsx).digest("hex").slice(0, 12);
  return join(tmpdir(), "rex-docx-screenshots", `${basename(tsx, extname(tsx))}-${id}`);
}
