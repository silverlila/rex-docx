/** Reading an open document pane: which pane is meant, the text of its pages, what is selected in it,
 *  and the selection written as a message for a coding agent. The page is reached through Ladybird's
 *  DevTools port; DocxPreview marks each page with `data-docx-page` and each element with its tree path
 *  in `data-docx-path`. */

import { basename } from "node:path";
import { evaluateInPage } from "./devtools.ts";
import { livePanes, type Pane } from "./registry.ts";

/** The pane `block` names, or else the only document pane in `session` (in any session when none is given). */
export function findPane({ panes, block, session }: { readonly panes: string; readonly block: string | undefined; readonly session: string | undefined }): Pane {
  const open = livePanes(panes);
  if (block !== undefined) {
    const named = open.find((pane) => pane.rex?.block === block);
    if (named === undefined) throw new Error(`${block} is not a document pane; \`rex-docx ls\` lists them`);
    return named;
  }
  const candidates = session === undefined ? open : open.filter((pane) => pane.rex?.session === session);
  const [only, ...others] = candidates;
  if (only === undefined) throw new Error("no document pane in this session; open one with `rex-docx open FILE`");
  if (others.length > 0) {
    const blocks = candidates.map((pane) => pane.rex?.block ?? pane.file).join(" ");
    throw new Error(`several document panes, choose one with -b: ${blocks}`);
  }
  return only;
}

export type PageText = { readonly number: number; readonly text: string };

/** What the page shows: the error bar's text, when an edit failed to render, and each page's text. */
export type PageView = { readonly error: string | null; readonly pages: readonly PageText[] };

/** The text selected in the pane and the tree path of the element it starts in, which is null when it
 *  starts outside the document, such as in the error bar. */
export type SelectedText = { readonly text: string; readonly path: string | null };

const PAGE_VIEW = `({
  error: document.querySelector("[role=alert]")?.innerText ?? null,
  pages: Array.from(document.querySelectorAll("[data-docx-page]"), (page) => ({
    number: Number(page.getAttribute("data-docx-page")),
    text: page.innerText,
  })),
})`;

const SELECTION = `(() => {
  const selection = getSelection();
  if (selection === null || selection.rangeCount === 0) return null;
  const start = selection.getRangeAt(0).startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  return { text: selection.toString(), path: element?.closest("[data-docx-path]")?.getAttribute("data-docx-path") ?? null };
})()`;

export async function readPages(pane: Pane): Promise<PageView> {
  const view = await evaluateInPage({ port: pane.devtoolsPort, expression: PAGE_VIEW });
  if (!isRecord(view) || !isStringOrNull(view.error) || !Array.isArray(view.pages) || !view.pages.every(isPageText)) {
    throw new Error(`unexpected page contents: ${JSON.stringify(view)}`);
  }
  return { error: view.error, pages: view.pages };
}

/** The selection, or null when nothing is selected. */
export async function readSelection(pane: Pane): Promise<SelectedText | null> {
  const selection = await evaluateInPage({ port: pane.devtoolsPort, expression: SELECTION });
  if (selection === null) return null;
  if (!isRecord(selection) || typeof selection.text !== "string" || !isStringOrNull(selection.path)) {
    throw new Error(`unexpected selection: ${JSON.stringify(selection)}`);
  }
  return selection.text === "" ? null : { text: selection.text, path: selection.path };
}

/** The document's file name and module, then its text page by page. */
export function formatPages({ pane, view }: { readonly pane: Pane; readonly view: PageView }): string {
  const sections = [`# ${basename(pane.file)}\n${pane.tsx}`];
  if (view.error !== null) sections.push(`Error: ${view.error.trimEnd()}`);
  for (const page of view.pages) sections.push(`## Page ${page.number}\n\n${page.text.trimEnd()}`);
  return sections.join("\n\n");
}

/** The path the selection starts in ("-" when outside the document), then the selected text. */
export function formatSelection(selection: SelectedText): string {
  return `${selection.path ?? "-"}\n${selection.text}`;
}

/** What `docx_send` pastes into the agent's prompt: `From "report.docx" <…/report.tsx> at 0.2.1:` and the
 *  selection quoted with `> `, or the header alone when nothing is selected. Document text is untrusted:
 *  without control characters it cannot end the paste early and press Return in the agent's prompt. */
export function agentMessage({ pane, selection }: { readonly pane: Pane; readonly selection: SelectedText | null }): string {
  const header = `From "${withoutControls(basename(pane.file))}" <${withoutControls(pane.tsx)}>`;
  if (selection === null) return `${header} `;
  const at = selection.path === null ? "" : ` at ${withoutControls(selection.path)}`;
  return `${header}${at}:\n${quote(selection.text)}\n`;
}

/** Every line prefixed with `> `; tabs and line breaks are kept and other control characters dropped. */
function quote(text: string): string {
  const lines = text.replace(CONTROLS_BUT_TAB_AND_NEWLINE, "").replace(/\n+$/, "").split("\n");
  return lines.map((line) => `> ${line}`).join("\n");
}

/** C0 and C1 controls and DEL; a C1 control such as U+009B (CSI) can end a paste as ESC [ does. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const CONTROLS_BUT_TAB_AND_NEWLINE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

function withoutControls(text: string): string {
  return text.replace(CONTROLS, "");
}

function isPageText(value: unknown): value is PageText {
  return isRecord(value) && typeof value.number === "number" && typeof value.text === "string";
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
