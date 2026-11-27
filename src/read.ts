/**
 * Reading a document pane: its pages, its selection, and the message Send Selection to Agent pastes.
 *
 * A C1 control such as U+009B (CSI) can end a terminal paste as ESC [ does, so document text is
 * stripped of control characters before it is pasted into an agent's prompt.
 *
 * While the pane is off screen its window is hidden and the page's viewport is 0×0, so the error bar,
 * whose height is capped at 40vh, has no room, and WebKit gives it no `innerText`. Its text is read as
 * `textContent`, which does not depend on layout.
 */

import { basename } from "node:path";
import { evaluateInPage } from "./evaluate.ts";
import { livePanes, type Pane } from "./registry.ts";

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

export type PageText = { readonly label: string; readonly text: string };

export type PageView = { readonly error: string | null; readonly pages: readonly PageText[] };

export type SelectedText = { readonly text: string; readonly path: string | null };

const PAGE_VIEW = `({
  error: document.querySelector("[role=alert]")?.textContent ?? null,
  pages: Array.from(document.querySelectorAll("[data-docx-page]"), (page) => ({
    label: page.getAttribute("data-docx-page"),
    text: page.innerText,
  })),
})`;

const SELECTION = "rexDocxSelection()";

export async function readPages(pane: Pane): Promise<PageView> {
  const view = await evaluateInPage({ port: pane.evalPort, expression: PAGE_VIEW });
  if (!isRecord(view) || !isStringOrNull(view.error) || !Array.isArray(view.pages) || !view.pages.every(isPageText)) {
    throw new Error(`unexpected page contents: ${JSON.stringify(view)}`);
  }
  return { error: view.error, pages: view.pages };
}

export async function readSelection(pane: Pane): Promise<SelectedText | null> {
  const selection = await evaluateInPage({ port: pane.evalPort, expression: SELECTION });
  if (selection === null) return null;
  if (!isRecord(selection) || typeof selection.text !== "string" || !isStringOrNull(selection.path)) {
    throw new Error(`unexpected selection: ${JSON.stringify(selection)}`);
  }
  return selection.text === "" ? null : { text: selection.text, path: selection.path };
}

export function formatPages({ pane, view }: { readonly pane: Pane; readonly view: PageView }): string {
  const sections = [`# ${basename(pane.file)}\n${pane.tsx}`];
  if (view.error !== null) sections.push(`Error: ${view.error.trimEnd()}`);
  view.pages.forEach((page, index) => {
    const number = index + 1;
    const shown = page.label === String(number) ? "" : ` (numbered ${page.label})`;
    sections.push(`## Page ${number}${shown}\n\n${page.text.trimEnd()}`);
  });
  return sections.join("\n\n");
}

export function formatSelection(selection: SelectedText): string {
  return `${selection.path ?? "-"}\n${selection.text}`;
}

export function agentMessage({ pane, selection }: { readonly pane: Pane; readonly selection: SelectedText | null }): string {
  const header = `From "${withoutControls(basename(pane.file))}" <${withoutControls(pane.tsx)}>`;
  if (selection === null) return `${header} `;
  const at = selection.path === null ? "" : ` at ${withoutControls(selection.path)}`;
  return `${header}${at}:\n${quote(selection.text)}\n`;
}

function quote(text: string): string {
  const lines = text.replace(CONTROLS_BUT_TAB_AND_NEWLINE, "").replace(/\n+$/, "").split("\n");
  return lines.map((line) => `> ${line}`).join("\n");
}

const CONTROLS = /[\u0000-\u001f\u007f-\u009f]/g;
const CONTROLS_BUT_TAB_AND_NEWLINE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;

function withoutControls(text: string): string {
  return text.replace(CONTROLS, "");
}

function isPageText(value: unknown): value is PageText {
  return isRecord(value) && typeof value.label === "string" && typeof value.text === "string";
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
