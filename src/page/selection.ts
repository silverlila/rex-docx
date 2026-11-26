/** What is selected in the preview: its text, and the tree path of the element it starts in, or null
 *  when it starts outside the document, such as in the error bar. `rex-docx selection` calls it
 *  through the pane's eval port as `rexDocxSelection()`.
 *
 *  The text is built from each innermost block the selection touches (a paragraph, or what the preview
 *  draws in place of one), one line each, rather than taken from Selection.toString(), whose line breaks
 *  follow the page's layout: a paragraph that a page break splits is two elements with one path, and
 *  one line. */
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
