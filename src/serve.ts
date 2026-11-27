/** `rex-docx serve`: a live preview of one react-docx module, on 127.0.0.1.
 *
 *  GET /         the page (src/page/main.tsx, bundled when rex-docx is built)
 *  GET /state    the PreviewState as JSON
 *  GET /events   Server-Sent Events; each message is the state's version, sent on connect and after
 *                every render
 *
 *  Each change to the module re-renders it, writes the output .docx when it rendered, and tells the
 *  page. A failed render keeps the last good tree and goes to stderr as well as to the page. A module
 *  in a workspace also tells the page when its workspace records a save, which `rex-docx save` writes. */

import { statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, resolve, sep } from "node:path";
import { renderToBuffer, type DocumentNode } from "@react-docx/core";
import { DocumentError, formatDocumentError, loadTree } from "./load.ts";
import { writeDocument } from "./output.ts";
import { pageScript } from "./embedded.ts" with { type: "macro" };
import { BYTES, type PreviewError, type PreviewFiles, type PreviewState, type SaveState } from "./page/state.ts";
import { watchFile, watchModule } from "./watch.ts";
import { workspaceOf, workspaceRecord, type Origin, type Workspace } from "./workspace.ts";

const PAGE_SCRIPT: string = pageScript();
const HOST = "127.0.0.1";

export type ServeOptions = {
  /** The module to render. */
  readonly tsx: string;
  /** Where each good render is written. */
  readonly out: string;
  /** Where the workspaces live (workspace.ts), the module's among them when it has one. */
  readonly documents: string;
  /** The page's title. */
  readonly title: string;
  /** 0 picks a free port. */
  readonly port: number;
};

type Outcome = { readonly kind: "rendered"; readonly tree: DocumentNode } | { readonly kind: "failed"; readonly error: PreviewError };

/** Renders once, starts serving and watching, and returns the page's URL. The server runs until the
 *  process ends. Watching starts before the first render, so an edit saved while it runs is rendered
 *  after it. */
export async function servePreview({ tsx, out, documents, title, port }: ServeOptions): Promise<string> {
  const subscribers = new Set<ServerResponse>();
  let workspace = workspaceOf({ documents, tsx });
  const files = previewFiles({ tsx, out, origin: workspace?.origin ?? null });
  /** When the module was last edited: before this server started, when its file last changed; after,
   *  when an edit last rendered. Rendering on start is no edit, so reopening a saved document keeps it saved. */
  let editedAt = statSync(tsx).mtimeMs;
  /** Set by the first render; every reader runs after it, since later changes and the server wait on it. */
  let state: PreviewState;
  const publish = (): void => {
    for (const subscriber of subscribers) subscriber.write(versionEvent(state));
  };
  const first = render(tsx, out).then((outcome) => {
    state = nextState(null, outcome, { files, save: saveState(workspace, editedAt) });
  });
  let changing = first;
  watchModule(tsx, () => {
    changing = changing.then(async () => {
      const outcome = await render(tsx, out);
      if (outcome.kind === "rendered") editedAt = Date.now();
      state = nextState(state, outcome, { files, save: saveState(workspace, editedAt) });
      publish();
    });
  });
  if (workspace !== null) {
    watchFile(workspaceRecord(tsx), () => {
      changing = changing.then(() => {
        workspace = workspaceOf({ documents, tsx });
        state = { ...state, version: state.version + 1, save: saveState(workspace, editedAt) };
        publish();
      });
    });
  }
  await first;

  const routes: Record<string, (response: ServerResponse) => void> = {
    "/": (response) => send(response, "text/html; charset=utf-8", pageHtml(title)),
    "/page.js": (response) => send(response, "text/javascript; charset=utf-8", PAGE_SCRIPT),
    "/state": (response) => send(response, "application/json", encodeState(state)),
    "/events": (response) => {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      response.write(versionEvent(state));
      subscribers.add(response);
      response.on("close", () => subscribers.delete(response));
    },
  };

  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const route = routes[new URL(request.url ?? "/", "http://localhost").pathname];
    if (request.method !== "GET" || route === undefined) {
      response.writeHead(404).end();
      return;
    }
    route(response);
  });
  return listen(server, port);
}

/** Never rejects: whatever stops the render is the outcome, and is printed to stderr. */
async function render(tsx: string, out: string): Promise<Outcome> {
  try {
    const tree = await loadTree(tsx);
    writeDocument(out, await renderToBuffer(tree));
    return { kind: "rendered", tree };
  } catch (thrown) {
    const error = previewError(tsx, thrown);
    console.error(formatDocumentError(error));
    return { kind: "failed", error };
  }
}

function previewError(tsx: string, thrown: unknown): PreviewError {
  if (thrown instanceof DocumentError) {
    return { file: thrown.file, line: thrown.line, column: thrown.column, message: thrown.message };
  }
  return { file: tsx, line: null, column: null, message: thrown instanceof Error ? thrown.message : String(thrown) };
}

function nextState(previous: PreviewState | null, outcome: Outcome, about: Pick<PreviewState, "files" | "save">): PreviewState {
  const version = (previous?.version ?? 0) + 1;
  if (outcome.kind === "rendered") return { version, ...about, savedAt: Date.now(), tree: outcome.tree, error: null };
  const savedAt = previous?.savedAt ?? null;
  if (previous === null || previous.tree === null) return { version, ...about, savedAt, tree: null, error: outcome.error };
  return { version, ...about, savedAt, tree: previous.tree, error: outcome.error };
}

/** Whether the document in `workspace` is saved, and whether it was edited at `editedAt` since. */
function saveState(workspace: Workspace | null, editedAt: number): SaveState | null {
  if (workspace === null) return null;
  if (workspace.saved === null) return { kind: "unsaved" };
  const at = Date.parse(workspace.saved.at);
  return { kind: editedAt > at ? "edited" : "saved", to: underHome(workspace.saved.path), at };
}

function previewFiles({ tsx, out, origin }: { readonly tsx: string; readonly out: string; readonly origin: Origin | null }): PreviewFiles {
  if (origin === null) {
    const folder = dirname(resolve(tsx));
    return { kind: "module", folder: underHome(folder), tsx: basename(tsx), out: dirname(resolve(out)) === folder ? basename(out) : resolve(out) };
  }
  switch (origin.kind) {
    case "docx":
      return { kind: "converted", from: underHome(origin.path) };
    case "template":
      return { kind: "new", template: origin.template };
    default: {
      const unhandled: never = origin;
      throw new Error(`unhandled origin ${JSON.stringify(unhandled)}`);
    }
  }
}

/** The path with the home directory written as `~`. */
function underHome(path: string): string {
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? `~${path.slice(home.length)}` : path;
}

/** JSON with every Uint8Array (a Buffer, when an image was read from disk) as base64 under BYTES.
 *  The replacer reads the holder, because JSON.stringify hands it a Buffer already turned by toJSON. */
function encodeState(state: PreviewState): string {
  return JSON.stringify(state, function (this: Record<string, unknown>, key: string, value: unknown) {
    const original = this[key];
    if (!(original instanceof Uint8Array)) return value;
    return { [BYTES]: Buffer.from(original.buffer, original.byteOffset, original.byteLength).toString("base64") };
  });
}

function versionEvent(state: PreviewState): string {
  return `data: ${state.version}\n\n`;
}

function send(response: ServerResponse, contentType: string, body: string): void {
  response.writeHead(200, { "content-type": contentType, "cache-control": "no-cache" }).end(body);
}

async function listen(server: ReturnType<typeof createServer>, port: number): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error(`the server has no TCP address (${address})`);
  return `http://${HOST}:${address.port}/`;
}

const PAGE_CSS = `
html { color-scheme: light; }
body { margin: 0; padding: 24pt 0 0; background: #e4e4e7; -webkit-font-smoothing: antialiased; }
@media (prefers-color-scheme: dark) { body { background: #27272a; } }
.error {
  position: fixed; inset: 0 0 auto; z-index: 1; max-height: 40vh; overflow: auto;
  padding: 8px 16px; background: #fdecea; color: #5f1410; border-bottom: 1px solid rgba(95, 20, 16, 0.2);
  font: 13px/1.5 ui-monospace, Menlo, monospace; white-space: pre-wrap;
}
.error .at { font-weight: 600; }
.files {
  display: flex; gap: 12px; align-items: baseline; box-sizing: border-box;
  width: var(--docx-page-width, 612pt); max-width: calc(100vw - 32px); margin: -12pt auto 10px;
  font: 11px/16px -apple-system, BlinkMacSystemFont, sans-serif; color: #71717a; white-space: nowrap;
}
.files .where { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.files .where.from { display: flex; }
.files .where.from .folder { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.files .where.from .name { flex: none; }
.files .name { color: #3f3f46; font-weight: 600; }
.files .saved { flex: none; }
.files .saved.to { display: flex; flex: 0 1 auto; min-width: 0; max-width: 55%; }
.files .saved.to .folder { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.files .saved.to .file, .files .saved.to .time { flex: none; }
.files .saved .time { font-variant-numeric: tabular-nums; }
.files .saved.failed { color: #b42318; }
[data-docx-page]::after {
  content: "Page " attr(data-docx-page) " of " var(--docx-pages, "1");
  position: absolute; top: 100%; left: 0; right: 0; height: 24pt; line-height: 24pt; text-align: center;
  font: 11px/24pt -apple-system, BlinkMacSystemFont, sans-serif; color: #71717a; pointer-events: none;
}
@media (prefers-color-scheme: dark) {
  .files, [data-docx-page]::after { color: #a1a1aa; }
  .files .name { color: #e4e4e7; }
  .files .saved.failed { color: #f97066; }
}
.zoom {
  position: fixed; right: 16px; bottom: 16px; z-index: 1; padding: 5px 10px; border-radius: 999px;
  background: rgba(24, 24, 27, 0.9); color: #fafafa; font: 600 12px/16px -apple-system, BlinkMacSystemFont, sans-serif;
  font-variant-numeric: tabular-nums; pointer-events: none; opacity: 0; transition: opacity 200ms ease-out;
}
.zoom.shown { opacity: 1; transition-duration: 80ms; }
.agent {
  position: fixed; left: 50%; bottom: 16px; z-index: 1; transform: translateX(-50%);
  display: flex; align-items: center; gap: 8px; max-width: calc(100vw - 48px); box-sizing: border-box;
  padding: 7px 14px 7px 12px; border-radius: 999px; pointer-events: none;
  background: rgba(24, 24, 27, 0.9); color: #fafafa; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.18);
  font: 12px/16px -apple-system, BlinkMacSystemFont, sans-serif; white-space: nowrap;
  animation: agent-in 150ms ease-out;
}
.agent .headline { font-weight: 600; flex: none; }
.agent .msg { color: #a1a1aa; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.agent .mark { flex: none; width: 10px; height: 10px; box-sizing: border-box; border-radius: 50%; }
.agent.working .mark { border: 2px solid rgba(250, 250, 250, 0.25); border-top-color: #fafafa; animation: agent-spin 0.8s linear infinite; }
.agent.blocked .mark { background: #f59e0b; }
@keyframes agent-spin { to { transform: rotate(360deg); } }
@keyframes agent-in { from { opacity: 0; transform: translate(-50%, 4px); } }
@media (prefers-reduced-motion: reduce) {
  .agent { animation: none; }
  .agent.working .mark { animation-duration: 2.4s; }
}
`;

function pageHtml(title: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${PAGE_CSS}</style>
</head>
<body>
<div id="root"></div>
<script type="module" src="/page.js"></script>
</body>
</html>
`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
