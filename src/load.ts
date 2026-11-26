/** Loads a react-docx module (.tsx, .jsx or .ts) and renders it to a canonical document tree.
 *
 *  Each load runs in a Worker of its own (load-worker.ts) that ends with it: Bun keeps every module it
 *  has loaded, with all it imports, until its Worker ends, so a new Worker is what sees the files'
 *  current contents. Bun gives each file its own `import.meta.url`, so `new URL("./assets/…",
 *  import.meta.url)` finds the files beside it, and it names the source's own lines in errors. */

import { resolve } from "node:path";
import type { DocumentNode } from "@react-docx/core";
import type { Reply } from "./load-worker.ts";

const WORKER = new URL("./load-worker.ts", import.meta.url);

/** A module that failed to compile, evaluate or render. `line` and `column` are 1-based positions in
 *  `file`, or null when neither Bun nor the stack trace named one. */
export class DocumentError extends Error {
  readonly file: string;
  readonly line: number | null;
  readonly column: number | null;

  constructor(options: { file: string; line: number | null; column: number | null; message: string }) {
    super(options.message);
    this.name = "DocumentError";
    this.file = options.file;
    this.line = options.line;
    this.column = options.column;
  }
}

/** `file:line:column: message`, the shape compilers print. */
export function formatDocumentError(error: Pick<DocumentError, "file" | "line" | "column" | "message">): string {
  const at = error.line === null ? error.file : `${error.file}:${error.line}:${error.column ?? 1}`;
  return `${at}: ${error.message}`;
}

/** How long a render may take before its Worker is ended, so a module that loops forever or awaits a
 *  promise that never settles cannot hang a pane or `rex-docx render`. */
const RENDER_LIMIT_SECONDS = 10;

export async function loadTree(file: string): Promise<DocumentNode> {
  const source = resolve(file);
  const worker = new Worker(WORKER);
  let limit: Timer | undefined;
  try {
    return await new Promise<DocumentNode>((resolveTree, reject) => {
      worker.onmessage = (event: MessageEvent<Reply>) => {
        const reply = event.data;
        if (reply.kind === "console") console[reply.method](reply.text);
        else if (reply.kind === "rendered") resolveTree(reply.tree);
        else reject(new DocumentError(reply.failure));
      };
      worker.onerror = (event) => reject(new DocumentError({ file: source, line: null, column: null, message: event.message }));
      limit = setTimeout(() => {
        const message = `the document did not finish rendering within ${RENDER_LIMIT_SECONDS}s`;
        reject(new DocumentError({ file: source, line: null, column: null, message }));
      }, RENDER_LIMIT_SECONDS * 1000);
      worker.postMessage(source);
    });
  } finally {
    clearTimeout(limit);
    worker.terminate();
  }
}
