/** `rex-docx pane`: the preview page in a WebKit window that macOS keeps over this Rex pane
 *  (webkit/preview.swift). This process keeps the preview server, passes the expressions `rex-docx text`
 *  and `selection` send to its eval port on to the window, saves the document where the window's save
 *  dialog answers when `rex-docx save` asks it to, and is recorded in the registry while the window
 *  runs. Whichever ends first ends the other.
 *
 *  The eval port takes POST / with an expression as the body, answered `{ ok }` or `{ error }`, and
 *  POST /save, answered `{ path }` with the path saved to, null when the user cancelled, or `{ error }`. */

import { spawn, type ChildProcess } from "node:child_process";
import { Console } from "node:console";
import { createWriteStream } from "node:fs";
import { createServer } from "node:http";
import { constants } from "node:os";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { watchAgentStatus } from "./agent-status.ts";
import { forgetPane, logPath, recordPane, type Pane } from "./registry.ts";
import { BESIDE, currentSession, rexProgram } from "./rex.ts";
import { saveDialog, saveDocument, type SaveDialog } from "./save.ts";
import { workspaceOf } from "./workspace.ts";

const STOPPING_SIGNALS = ["SIGHUP", "SIGINT", "SIGTERM"] as const;
const DRAW_TIMEOUT_MS = 20_000;
/** Clears the screen and its scrollback and hides the cursor. The window covers this terminal, but it
 *  shows through while the window catches up with the pane, so what is printed before the page draws,
 *  such as React's warnings, would flash there. */
const BLANK_TERMINAL = "\x1b[2J\x1b[3J\x1b[H\x1b[?25l";

export type PaneDocument = {
  readonly file: string;
  readonly tsx: string;
  readonly out: string;
  /** The preview server's page. */
  readonly url: string;
};

/** The Rex pane a `rex-docx pane` runs in. */
type RexPane = NonNullable<Pane["rex"]>;

/** What the page answered: the expression's value, or the message of what it threw. */
type Answer = { readonly ok?: unknown; readonly error?: string };

/** What the pane answers a save with: the path saved to, null when the user cancelled, or why it failed. */
type SaveAnswer = { readonly path: string | null } | { readonly error: string };

/** A line the pane sends the window: an expression to evaluate in the page, or the save dialog to show. */
type WindowRequest = { readonly expression: string } | { readonly save: SaveDialog };

/** Names another program to run as the preview window, speaking its stdin and stdout protocol; the
 *  tests use it to stand in for the window. */
const WINDOW_PROGRAM = "REX_DOCX_PREVIEW_WINDOW";

/** Runs the preview window on the page until it exits and resolves with its exit status. Once the page
 *  has drawn, the console writes to the pane's log, since the window covers this terminal. */
export async function showInPane({
  document,
  panes,
  documents,
  rex,
}: {
  readonly document: PaneDocument;
  readonly panes: string;
  /** Where the workspaces live (workspace.ts), the document's among them when it has one. */
  readonly documents: string;
  readonly rex: RexPane;
}): Promise<number> {
  const program = process.env[WINDOW_PROGRAM] || (await builtWindowProgram());
  const window = spawn(program, [document.url], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, REX_SESSION: rex.session, REX_BLOCK: rex.block, REX_DOCX_REX: rexProgram() },
  });
  await new Promise<void>((resolve, reject) => {
    window.once("spawn", resolve);
    window.once("error", (error) => reject(new Error(`could not start the preview window: ${error.message}`)));
  });

  process.on("exit", () => {
    window.kill();
    forgetPane(panes, process.pid);
  });
  for (const signal of STOPPING_SIGNALS) process.on(signal, () => process.exit(128 + constants.signals[signal]));

  const ask = windowChannel(window);
  const evaluate = evaluator(ask);
  // Recorded once the page has drawn, so the `rex-docx open` waiting on this pane returns a usable one.
  await drawn(window, evaluate, DRAW_TIMEOUT_MS);
  const save = (): Promise<SaveAnswer> => saveThroughDialog({ document, documents, ask });
  const evalPort = await serveRequests({ evaluate, save });
  const log = logPath(panes, process.pid);
  recordPane(panes, { ...document, evalPort, log, pid: process.pid, rex });
  logToStream(createWriteStream(log, { flags: "a" }));
  process.stdout.write(BLANK_TERMINAL);
  showAgentStatus(rex.session, evaluate);

  return new Promise((resolve) => {
    window.once("exit", (code, signal) => resolve(code ?? 128 + (signal === null ? 0 : constants.signals[signal])));
  });
}

/** Shows the page what the agent in `$REX_DOCX_BESIDE`, the pane this one was opened beside, is doing.
 *  A pane opened without one shows nothing. */
function showAgentStatus(session: string, evaluate: (expression: string) => Promise<Answer>): void {
  const block = process.env[BESIDE];
  if (block === undefined || block === "") return;
  const stop = watchAgentStatus({ rex: rexProgram(), session, block }, (status) => {
    void evaluate(`rexDocxAgent(${JSON.stringify(status)})`).then((answer) => {
      if (answer.error !== undefined) console.error(`rex-docx: the page could not show the agent's status: ${answer.error}`);
    });
  });
  process.on("exit", stop);
}

/** The program built from webkit/preview.swift. Imported here, so only a pane needs
 *  dist/rex-docx-preview.bin built. */
async function builtWindowProgram(): Promise<string> {
  const { previewWindowProgram } = await import("./preview-window.ts");
  return previewWindowProgram();
}

/** Sends each request to the window as a JSON line with an id, and resolves with the line it answers
 *  with under that id. */
function windowChannel(window: ChildProcess): (request: WindowRequest) => Promise<Record<string, unknown>> {
  if (window.stdin === null || window.stdout === null) throw new Error("the preview window has no stdin or stdout");
  const stdin = window.stdin;
  const waiting = new Map<number, (reply: Record<string, unknown>) => void>();
  let next = 0;
  createInterface({ input: window.stdout }).on("line", (line) => {
    const reply: unknown = JSON.parse(line);
    if (!isRecord(reply) || typeof reply.id !== "number") throw new Error(`unexpected line from the preview window: ${line}`);
    const answer = waiting.get(reply.id);
    waiting.delete(reply.id);
    answer?.(reply);
  });
  return (request) => {
    const id = ++next;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      stdin.write(`${JSON.stringify({ id, ...request })}\n`);
    });
  };
}

/** The window answers an expression `{ json }` with its value as JSON, `{}` for undefined, or `{ error }`. */
function evaluator(ask: (request: WindowRequest) => Promise<Record<string, unknown>>): (expression: string) => Promise<Answer> {
  return async (expression) => {
    const reply = await ask({ expression });
    if (typeof reply.error === "string") return { error: reply.error };
    return typeof reply.json === "string" ? { ok: JSON.parse(reply.json) } : {};
  };
}

/** Shows the save dialog over the page and saves the document where the user chose. The window answers
 *  `{ path }` with the file chosen, `{}` when the user cancelled, or `{ error }`. */
async function saveThroughDialog({
  document,
  documents,
  ask,
}: {
  readonly document: PaneDocument;
  readonly documents: string;
  readonly ask: (request: WindowRequest) => Promise<Record<string, unknown>>;
}): Promise<SaveAnswer> {
  const { tsx, out } = document;
  const workspace = workspaceOf({ documents, tsx });
  const reply = await ask({ save: saveDialog({ tsx, out, workspace }) });
  if (typeof reply.error === "string") return { error: reply.error };
  if (typeof reply.path !== "string") return { path: null };
  return { path: saveDocument({ tsx, out, to: reply.path, workspace }) };
}

/** Answers each POST on a port of its own: one to / with what the page made of the expression in its
 *  body, one to /save with where the document was saved. */
async function serveRequests({
  evaluate,
  save,
}: {
  readonly evaluate: (expression: string) => Promise<Answer>;
  readonly save: () => Promise<SaveAnswer>;
}): Promise<number> {
  const routes: Record<string, (body: string) => Promise<Answer | SaveAnswer>> = {
    "/": evaluate,
    // A save that throws, such as a copy into a folder that is gone, is the answer, not the pane's end.
    "/save": () => save().catch((error: unknown) => ({ error: errorMessage(error) })),
  };
  const server = createServer(async (request, response) => {
    const route = routes[new URL(request.url ?? "/", "http://localhost").pathname];
    if (route === undefined || request.method !== "POST") {
      response.writeHead(route === undefined ? 404 : 405).end();
      return;
    }
    let body = "";
    for await (const chunk of request) body += chunk;
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(await route(body)));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error(`the eval server has no TCP address (${address})`);
  return address.port;
}

/** React renders in load.ts's Worker, which keeps its own console and passes what it prints here, so
 *  this console needs only what a `Console` built on a stream has, not Bun's extras such as `write`. */
export function logToStream(stream: NodeJS.WritableStream): void {
  globalThis.console = new Console(stream) as typeof globalThis.console;
}

/** The Rex pane this process runs in, from `REX_BLOCK`, failing at once outside Rex, where the window
 *  would exit. A Rex that sets only `REX_BLOCK` is asked for the session. */
export async function rexPaneOf(env: NodeJS.ProcessEnv): Promise<RexPane> {
  const { REX_SESSION: session, REX_BLOCK: block } = env;
  if (block === undefined || block === "") {
    throw new Error("`rex-docx pane` runs in a Rex pane, and $REX_BLOCK is not set; `rex-docx open FILE` shows FILE in one");
  }
  return { session: session === undefined || session === "" ? await currentSession() : session, block };
}

/** A drawn page shows the document's pages, or the error bar when its first render failed. */
const DRAWN = `document.querySelector("[data-docx-page], [role=alert]") !== null`;

/** Resolves once the page in the window has drawn; fails when the window exits first, or after `timeoutMs`. */
async function drawn(window: ChildProcess, evaluate: (expression: string) => Promise<Answer>, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while ((await evaluate(DRAWN)).ok !== true) {
    if (window.exitCode !== null) throw new Error(`the preview window exited with status ${window.exitCode}`);
    if (Date.now() > deadline) throw new Error(`the preview window did not draw the page within ${timeoutMs / 1000}s`);
    await sleep(100);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
