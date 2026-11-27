/** Stands in for the preview window (webkit/preview.swift), speaking its stdin and stdout protocol.
 *  Every expression evaluates to true, so the pane takes the page as drawn. Each save dialog it is asked
 *  to show is appended to $FAKE_WINDOW_LOG as a JSON line, and answered with $FAKE_WINDOW_SAVES_TO as
 *  the file chosen, or as cancelled when that is empty. */

import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

const log = process.env.FAKE_WINDOW_LOG;
if (log === undefined) throw new Error("FAKE_WINDOW_LOG is not set");
const savesTo = process.env.FAKE_WINDOW_SAVES_TO ?? "";

function reply(line: object): void {
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

const lines = createInterface({ input: process.stdin });
lines.on("line", (line) => {
  const request: { id: number; expression?: string; save?: unknown } = JSON.parse(line);
  if (request.save === undefined) {
    reply({ id: request.id, json: "true" });
    return;
  }
  appendFileSync(log, `${JSON.stringify(request.save)}\n`);
  reply(savesTo === "" ? { id: request.id } : { id: request.id, path: savesTo });
});
lines.on("close", () => process.exit(0));
