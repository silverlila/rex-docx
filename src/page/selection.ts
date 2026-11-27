/**
 * What is selected in the preview, as `rex-docx selection` reads it.
 *
 * Selection.toString()'s line breaks follow the page layout, and a paragraph a page break splits is two
 * elements with one path, so the text is built from each block the selection touches, one line each.
 */

export function selectedText(): { readonly text: string; readonly path: string | null } | null {
  const selection = getSelection();
  if (selection === null || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  const start = range.startContainer;
  const element = start instanceof Element ? start : start.parentElement;
  const path = element?.closest("[data-docx-path]")?.getAttribute("data-docx-path") ?? null;
  const blocks = Array.from(document.querySelectorAll("[data-docx-path]")).filter(
    (block) => block.querySelector("[data-docx-path]") === null && range.intersectsNode(block),
  );
  if (blocks.length === 0) return { text: selection.toString(), path };
  let text = "";
  let previous: string | null = null;
  for (const block of blocks) {
    const part = document.createRange();
    part.selectNodeContents(block);
    if (block.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
    if (block.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
    const blockPath = block.getAttribute("data-docx-path");
    if (previous !== null && blockPath !== previous) text += "\n";
    text += part.toString();
    previous = blockPath;
  }
  return { text, path };
}
