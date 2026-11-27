/** `rex-docx open`: one pane per document. A document already shown in a Rex pane is focused there;
 *  any other gets a new pane, and `open` returns once that pane has started, or fails with its error.
 *  Opening a document takes a claim on it first, so two opens at once make one pane. */

import { realpathSync } from "node:fs";
import { extname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { modulePath } from "./convert.ts";
import { claimOpening, livePanes, releaseOpening, takePaneFailure } from "./registry.ts";
import { focusPane, openPane, type Anchor } from "./rex.ts";

/** A pane converts the document, bundles the page, renders and starts its preview window before it reports in. */
const START_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

/** The module a file is shown as, which identifies its document: a .docx and the `.tsx` in its
 *  workspace are one. */
export function documentModule({ file, documents }: { readonly file: string; readonly documents: string }): string {
  const path = realpathSync(file);
  return extname(path).toLowerCase() === ".docx" ? modulePath({ documents, docx: path }) : path;
}

/** Shows the document and returns the block id of the pane showing it. */
export async function openDocument({
  file,
  panes,
  documents,
  anchor,
  focus = false,
  timeoutMs = START_TIMEOUT_MS,
}: {
  readonly file: string;
  readonly panes: string;
  /** Where the workspaces live (workspace.ts), the one for a .docx among them. */
  readonly documents: string;
  readonly anchor: Anchor;
  readonly focus?: boolean;
  readonly timeoutMs?: number;
}): Promise<string> {
  const tsx = documentModule({ file, documents });
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const shown = paneShowing(panes, tsx);
    if (shown !== null) {
      await focusPane(shown);
      return shown.block;
    }
    if (claimOpening(panes, tsx)) {
      try {
        return await started(panes, await openPane({ path: realpathSync(file), anchor, focus }), deadline);
      } finally {
        releaseOpening(panes, tsx);
      }
    }
    // Another open holds the claim: its pane will show up, or its claim will go and this one tries.
    if (Date.now() > deadline) throw new Error(`${file}: another rex-docx open is still starting a pane for it`);
    await sleep(POLL_MS);
  }
}

function paneShowing(panes: string, tsx: string): { session: string; block: string } | null {
  for (const pane of livePanes(panes)) {
    if (pane.tsx === tsx && pane.rex !== null) return pane.rex;
  }
  return null;
}

/** Waits for the pane in `block` to record itself, and fails with the error it recorded if it could not. */
async function started(panes: string, block: string, deadline: number): Promise<string> {
  for (;;) {
    if (livePanes(panes).some((pane) => pane.rex?.block === block)) return block;
    const failure = takePaneFailure(panes, block);
    if (failure !== null) throw new Error(failure);
    if (Date.now() > deadline) throw new Error(`the pane ${block} has not started; it may still be loading, or have exited`);
    await sleep(POLL_MS);
  }
}
