/** The preview page. Each server event says a render finished; the page fetches the state and redraws
 *  in the same React root, so the document's DOM, and with it the scroll position, stays in place.
 *
 *  DocxPreview lays a new document out once without page breaks before measuring them, and that pass
 *  is shorter than the paged result, which would pull the scroll position up. The root holds its old
 *  height through the update and lets go on the next frame, once the breaks are measured. */

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { DocxPreview } from "@react-docx/core/html";
import { decodeState, type PreviewError, type PreviewState } from "./state.ts";
import { selectedText } from "./selection.ts";
import "./agent.tsx";

declare global {
  interface Window {
    rexDocxSelection: typeof selectedText;
  }
}

window.rexDocxSelection = selectedText;

function Preview({ state }: { state: PreviewState }) {
  return (
    <>
      {state.error === null ? null : <ErrorBar error={state.error} />}
      {state.tree === null ? null : <DocxPreview document={state.tree} />}
    </>
  );
}

function ErrorBar({ error }: { error: PreviewError }) {
  const name = error.file.slice(error.file.lastIndexOf("/") + 1);
  const at = error.line === null ? name : `${name}:${error.line}:${error.column ?? 1}`;
  return (
    <div className="error" role="alert">
      <span className="at">{at}</span> {error.message}
    </div>
  );
}

const container = document.getElementById("root");
if (container === null) throw new Error("the preview page has no #root element");
const root = createRoot(container);

async function show(element: HTMLElement): Promise<void> {
  const state = decodeState(await (await fetch("/state")).text());
  element.style.minHeight = `${element.offsetHeight}px`;
  flushSync(() => root.render(<Preview state={state} />));
  requestAnimationFrame(() => {
    element.style.minHeight = "";
  });
}

/** Shows run one after another, so a slow fetch never replaces a newer state with an older one. */
let shown = Promise.resolve();
new EventSource("/events").onmessage = () => {
  shown = shown.then(() => show(container)).catch((error: unknown) => console.error("rex-docx preview:", error));
};
