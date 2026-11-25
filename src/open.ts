/** `rex-docx open`: one pane per document. A document already shown in a Rex pane is focused there;
 *  any other gets a new pane. */

import { realpathSync } from "node:fs";
import { extname } from "node:path";
import { modulePath } from "./convert.ts";
import { livePanes } from "./registry.ts";
import { focusPane, openPane, type Anchor } from "./rex.ts";

/** The module a file is shown as, which identifies its document: a .docx and its `<stem>.tsx` are one. */
export function documentModule(file: string): string {
  const path = realpathSync(file);
  return extname(path).toLowerCase() === ".docx" ? modulePath(path) : path;
}

/** Shows the document and returns the block id of the pane showing it. */
export async function openDocument({ file, panes, anchor }: { readonly file: string; readonly panes: string; readonly anchor: Anchor }): Promise<string> {
  const tsx = documentModule(file);
  for (const pane of livePanes(panes)) {
    if (pane.tsx === tsx && pane.rex !== null) {
      await focusPane(pane.rex);
      return pane.rex.block;
    }
  }
  return openPane({ path: realpathSync(file), anchor });
}
