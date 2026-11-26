/** `rex-docx pane`: the preview page in Ladybird's terminal mode, which draws it into this terminal as
 *  images. Ladybird gets the terminal; this process keeps the preview server and is recorded in the
 *  registry while Ladybird runs. Whichever ends first ends the other. */

import { spawn } from "node:child_process";
import { Console } from "node:console";
import { createWriteStream } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { constants, homedir } from "node:os";
import { join } from "node:path";
import { evaluateInPage } from "./devtools.ts";
import { forgetPane, logPath, recordPane } from "./registry.ts";

const LADYBIRD = "/Applications/Ladybird.app/Contents/MacOS/Ladybird";
/** browser.lua's profile, so document panes and browser panes share settings. */
const PROFILE = join(homedir(), ".local", "share", "rex-browser");
const STOPPING_SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
const DRAW_TIMEOUT_MS = 20_000;

export type PaneDocument = {
  readonly file: string;
  readonly tsx: string;
  readonly out: string;
  /** The preview server's page. */
  readonly url: string;
};

/** Runs Ladybird on the page until it exits and resolves with its exit status. From the moment Ladybird
 *  starts, the console writes to the pane's log, since anything printed would draw over the page. */
export async function showInPane({ document, panes }: { readonly document: PaneDocument; readonly panes: string }): Promise<number> {
  const devtoolsPort = await freePort();
  const ladybird = spawn(
    LADYBIRD,
    ["--headless=terminal", "--device-pixel-ratio=2", `--profile-path=${PROFILE}`, `--devtools=${devtoolsPort}`, document.url],
    { stdio: "inherit" },
  );
  await new Promise<void>((resolve, reject) => {
    ladybird.once("spawn", resolve);
    ladybird.once("error", (error) => reject(new Error(`could not start ${LADYBIRD}: ${error.message}`)));
  });

  process.on("exit", () => {
    ladybird.kill();
    forgetPane(panes, process.pid);
  });
  for (const signal of STOPPING_SIGNALS) process.on(signal, () => process.exit(128 + constants.signals[signal]));

  // Recorded once the page has drawn, so the `rex-docx open` waiting on this pane returns a usable one.
  await drawn(devtoolsPort, DRAW_TIMEOUT_MS);
  const log = logPath(panes, process.pid);
  recordPane(panes, { ...document, devtoolsPort, log, pid: process.pid, rex: rexPane(process.env) });
  logToStream(createWriteStream(log, { flags: "a" }));

  return new Promise((resolve) => {
    ladybird.once("exit", (code, signal) => resolve(code ?? 128 + (signal === null ? 0 : constants.signals[signal])));
  });
}

/** A `Console` built on a stream lacks methods the global one has, such as `timeStamp`, which React calls
 *  on every render once its first render found it. So the real console stays underneath. */
export function logToStream(stream: NodeJS.WritableStream): void {
  globalThis.console = Object.setPrototypeOf(new Console(stream), globalThis.console);
}

function rexPane(env: NodeJS.ProcessEnv): { session: string; block: string } | null {
  const { REX_SESSION: session, REX_BLOCK: block } = env;
  return session === undefined || block === undefined ? null : { session, block };
}

/** A drawn page shows the document's pages, or the error bar when its first render failed. */
const DRAWN = `document.querySelector("[data-docx-page], [role=alert]") !== null`;

/** Resolves once the page in Ladybird has drawn, asking through its DevTools port, which opens a moment
 *  after Ladybird starts; fails after `timeoutMs`. */
async function drawn(port: number, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await evaluateInPage({ port, expression: DRAWN }).catch(() => false)) !== true) {
    if (Date.now() > deadline) throw new Error(`Ladybird did not draw the page within ${timeoutMs / 1000}s`);
    await sleep(100);
  }
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  if (address === null || typeof address === "string") throw new Error(`a probe socket has no TCP address (${address})`);
  return address.port;
}
