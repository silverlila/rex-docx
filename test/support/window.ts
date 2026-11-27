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
