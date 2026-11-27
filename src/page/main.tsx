/** The preview page. Each server event says a render finished; the page fetches the state and redraws
 *  in the same React root, so the document's DOM, and with it the scroll position, stays in place.
 *
 *  DocxPreview lays a new document out once without page breaks before measuring them, and that pass
 *  is shorter than the paged result, which would pull the scroll position up. The root holds its old
 *  height through the update and lets go on the next frame, once the breaks are measured. */

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { DocxPreview } from "@react-docx/core/html";
import { decodeState, type PreviewError, type PreviewFiles, type PreviewState, type SaveState } from "./state.ts";
import { selectedText } from "./selection.ts";
import "./agent.tsx";

declare global {
  interface Window {
    rexDocxSelection: typeof selectedText;
  }
}

window.rexDocxSelection = selectedText;

declare global {
  interface Window {
    /** The window helper calls it after Cmd+=, Cmd+- or Cmd+0 with the new page zoom. */
    rexDocxZoomed: (zoom: number) => void;
  }
}

function Preview({ state }: { state: PreviewState }) {
  return (
    <>
      {state.error === null ? null : <ErrorBar error={state.error} />}
      <FileStrip files={state.files} savedAt={state.savedAt} save={state.save} failed={state.error !== null} />
      {state.tree === null ? null : <DocxPreview document={state.tree} />}
    </>
  );
}

/** Above the first page, as wide as it: where the document is from, and whether it is saved. It
 *  scrolls away with the document. */
function FileStrip({ files, savedAt, save, failed }: { files: PreviewFiles; savedAt: number | null; save: SaveState | null; failed: boolean }) {
  return (
    <div className="files">
      <Where files={files} />
      {failed ? <span className="saved failed">Last edit not saved</span> : save === null ? <Written at={savedAt} /> : <Saved save={save} />}
    </div>
  );
}

/** A module outside a workspace is saved where it is, each time its .docx is written. */
function Written({ at }: { at: number | null }) {
  return <span className="saved">{at === null ? "Not saved yet" : `Saved ${clockTime(at)}`}</span>;
}

/** A workspace's document: whether the user has saved it, where, and whether it was edited since. The
 *  folder gives way to the file's name and the time when the strip is too narrow for all three. */
function Saved({ save }: { save: SaveState }) {
  switch (save.kind) {
    case "unsaved":
      return <span className="saved">Not saved</span>;
    case "saved": {
      const slash = save.to.lastIndexOf("/") + 1;
      return (
        <span className="saved to" title={save.to}>
          <span className="folder">Saved to {save.to.slice(0, slash)}</span>
          <span className="file">{save.to.slice(slash)}</span>
          <span className="time">{`\u00a0· ${clockTime(save.at)}`}</span>
        </span>
      );
    }
    case "edited":
      return (
        <span className="saved" title={`Last saved to ${save.to} at ${clockTime(save.at)}`}>
          Edited since saved
        </span>
      );
    default: {
      const unhandled: never = save;
      throw new Error(`unhandled save state ${JSON.stringify(unhandled)}`);
    }
  }
}

function clockTime(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** A module the user named: its folder and name, and the .docx it writes. A workspace's module: the
 *  .docx it was converted from, or the template it was started from. */
function Where({ files }: { files: PreviewFiles }) {
  switch (files.kind) {
    case "module":
      return (
        <span className="where" title={`${files.folder}/${files.tsx}`}>
          <span className="folder">{files.folder}/</span>
          <span className="name">{files.tsx}</span>
          <span className="arrow"> → </span>
          {files.out}
        </span>
      );
    case "converted": {
      // The folder gives way to the file's name when the strip is too narrow for both.
      const slash = files.from.lastIndexOf("/") + 1;
      return (
        <span className="where from" title={files.from}>
          <span className="folder">from {files.from.slice(0, slash)}</span>
          <span className="name">{files.from.slice(slash)}</span>
        </span>
      );
    }
    case "new":
      return (
        <span className="where">
          from the <span className="name">{files.template}</span> template
        </span>
      );
    default: {
      const unhandled: never = files;
      throw new Error(`unhandled files ${JSON.stringify(unhandled)}`);
    }
  }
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

/** The page labels under each page ("Page 1 of 2", drawn by CSS) need the page count, and the file
 *  strip the page's width. DocxPreview repaginates when fonts load, so both are kept current. */
new MutationObserver(() => {
  const pages = container.querySelectorAll("[data-docx-page]");
  const count = JSON.stringify(String(pages.length));
  if (container.style.getPropertyValue("--docx-pages") !== count) container.style.setProperty("--docx-pages", count);
  const width = pages[0] instanceof HTMLElement ? `${pages[0].offsetWidth}px` : "";
  if (container.style.getPropertyValue("--docx-page-width") !== width) container.style.setProperty("--docx-page-width", width);
}).observe(container, { childList: true, subtree: true });

const zoomBadge = document.createElement("div");
zoomBadge.className = "zoom";
document.body.append(zoomBadge);
let hideZoom: ReturnType<typeof setTimeout> | undefined;
window.rexDocxZoomed = (zoom) => {
  zoomBadge.textContent = `${Math.round(zoom * 100)}%`;
  zoomBadge.classList.add("shown");
  clearTimeout(hideZoom);
  hideZoom = setTimeout(() => zoomBadge.classList.remove("shown"), 1200);
};

/** Shows run one after another, so a slow fetch never replaces a newer state with an older one. */
let shown = Promise.resolve();
new EventSource("/events").onmessage = () => {
  shown = shown.then(() => show(container)).catch((error: unknown) => console.error("rex-docx preview:", error));
};
