/** What a pane does with one document, run in a process of its own, so the console it moves is not the
 *  test runner's: render once, move the console to a log as the pane does when Ladybird starts, render again.
 *  Prints the second render's text, or exits 1 with its error. */

import { PassThrough } from "node:stream";
import { loadTree } from "../../src/load.ts";
import { logToStream } from "../../src/pane.ts";
import { treeText } from "./files.ts";

const [file] = process.argv.slice(2);
if (file === undefined) throw new Error("usage: rerender-after-log.ts FILE.tsx");

await loadTree(file);
const log = new PassThrough();
logToStream(log);

try {
  process.stdout.write(treeText(await loadTree(file)));
} catch (error) {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exitCode = 1;
}
