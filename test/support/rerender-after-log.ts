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
