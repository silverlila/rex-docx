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
const BLANK_TERMINAL = "\x1b[2J\x1b[3J\x1b[H\x1b[?25l";

export type PaneDocument = {
  readonly file: string;
  readonly tsx: string;
  readonly out: string;
  readonly url: string;
};

type RexPane = NonNullable<Pane["rex"]>;

type Answer = { readonly ok?: unknown; readonly error?: string };

type SaveAnswer = { readonly path: string | null } | { readonly error: string };

type WindowRequest = { readonly expression: string } | { readonly save: SaveDialog };

const WINDOW_PROGRAM = "REX_DOCX_PREVIEW_WINDOW";

export async function showInPane({
  document,
  panes,
  documents,
  rex,
}: {
  readonly document: PaneDocument;
  readonly panes: string;
  readonly documents: string;
  readonly rex: RexPane;
}): Promise<number> {
  const { program, env } = await windowProgram();
  const window = spawn(program, [document.url], {
    stdio: ["pipe", "pipe", "inherit"],
    env: { ...process.env, ...env, REX_SESSION: rex.session, REX_BLOCK: rex.block, REX_DOCX_REX: rexProgram() },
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

export async function windowProgram(): Promise<{ readonly program: string; readonly env: NodeJS.ProcessEnv }> {
  const standIn = process.env[WINDOW_PROGRAM];
  if (standIn) return { program: standIn, env: {} };
  const { previewWindow } = await import("./preview-window.ts");
  const { program, keymapRequest } = await previewWindow();
  return { program, env: { REX_DOCX_KEYMAP_REQUEST: keymapRequest } };
}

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

function evaluator(ask: (request: WindowRequest) => Promise<Record<string, unknown>>): (expression: string) => Promise<Answer> {
  return async (expression) => {
    const reply = await ask({ expression });
    if (typeof reply.error === "string") return { error: reply.error };
    return typeof reply.json === "string" ? { ok: JSON.parse(reply.json) } : {};
  };
}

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

async function serveRequests({
  evaluate,
  save,
}: {
  readonly evaluate: (expression: string) => Promise<Answer>;
  readonly save: () => Promise<SaveAnswer>;
}): Promise<number> {
  const routes: Record<string, (body: string) => Promise<Answer | SaveAnswer>> = {
    "/": evaluate,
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

export function logToStream(stream: NodeJS.WritableStream): void {
  globalThis.console = new Console(stream) as typeof globalThis.console;
}

export async function rexPaneOf(env: NodeJS.ProcessEnv): Promise<RexPane> {
  const { REX_SESSION: session, REX_BLOCK: block } = env;
  if (block === undefined || block === "") {
    throw new Error("`rex-docx pane` runs in a Rex pane, and $REX_BLOCK is not set; `rex-docx open FILE` shows FILE in one");
  }
  return { session: session === undefined || session === "" ? await currentSession() : session, block };
}

const DRAWN = `document.querySelector("[data-docx-page], [role=alert]") !== null`;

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
