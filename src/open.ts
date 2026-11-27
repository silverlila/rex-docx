import { realpathSync } from "node:fs";
import { extname } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { modulePath } from "./convert.ts";
import { claimOpening, livePanes, releaseOpening, takePaneFailure } from "./registry.ts";
import { focusPane, openPane, type Anchor } from "./rex.ts";

const START_TIMEOUT_MS = 30_000;
const POLL_MS = 100;

export function documentModule({ file, documents }: { readonly file: string; readonly documents: string }): string {
  const path = realpathSync(file);
  return extname(path).toLowerCase() === ".docx" ? modulePath({ documents, docx: path }) : path;
}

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

async function started(panes: string, block: string, deadline: number): Promise<string> {
  for (;;) {
    if (livePanes(panes).some((pane) => pane.rex?.block === block)) return block;
    const failure = takePaneFailure(panes, block);
    if (failure !== null) throw new Error(failure);
    if (Date.now() > deadline) throw new Error(`the pane ${block} has not started; it may still be loading, or have exited`);
    await sleep(POLL_MS);
  }
}
