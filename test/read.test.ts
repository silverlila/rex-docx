import { describe, expect, it, mock } from "bun:test";
import type * as Evaluate from "../src/evaluate.ts";
import { agentMessage, findPane, formatPages, formatSelection, readPages } from "../src/read.ts";
import { recordPane } from "../src/registry.ts";
import { tempDirectory } from "./support/files.ts";
import { exitedPid, paneEntry } from "./support/panes.ts";

const resume = paneEntry("/docs/resume.tsx", { file: "/docs/resume.docx" });

const evaluateInPage = mock<typeof Evaluate.evaluateInPage>(async () => expect.unreachable("the page was read without an answer set up"));
mock.module("../src/evaluate.ts", () => ({ evaluateInPage }));

describe("finding the pane to read", () => {
  /** A registry of up to two live panes. Entries are keyed by pid, so the second borrows the pid of
   *  another live process: this one's parent. */
  function registry(entries: readonly { tsx: string; session: string; block: string }[]): string {
    const panes = tempDirectory();
    const pids = [process.pid, process.ppid];
    entries.forEach(({ tsx, session, block }, i) => recordPane(panes, paneEntry(tsx, { pid: pids[i], rex: { session, block } })));
    return panes;
  }

  it("takes the pane -b names, in whatever session", () => {
    const panes = registry([
      { tsx: "/docs/a.tsx", session: "session:one", block: "block:a" },
      { tsx: "/docs/b.tsx", session: "session:two", block: "block:b" },
    ]);

    expect(findPane({ panes, block: "block:b", session: "session:one" }).tsx).toBe("/docs/b.tsx");
  });

  it("refuses a block that is not a document pane", () => {
    const panes = registry([{ tsx: "/docs/a.tsx", session: "session:one", block: "block:a" }]);

    expect(() => findPane({ panes, block: "block:agent", session: "session:one" })).toThrow(/block:agent is not a document pane/);
  });

  it("takes the only document pane in the session when no block is given", () => {
    const panes = registry([
      { tsx: "/docs/a.tsx", session: "session:one", block: "block:a" },
      { tsx: "/docs/b.tsx", session: "session:two", block: "block:b" },
    ]);

    expect(findPane({ panes, block: undefined, session: "session:two" }).tsx).toBe("/docs/b.tsx");
  });

  it("asks for -b, listing the blocks, when the session has several document panes", () => {
    const panes = registry([
      { tsx: "/docs/a.tsx", session: "session:one", block: "block:a" },
      { tsx: "/docs/b.tsx", session: "session:one", block: "block:b" },
    ]);

    const ask = () => findPane({ panes, block: undefined, session: "session:one" });

    expect(ask).toThrow(/^several document panes, choose one with -b: /);
    expect(ask).toThrow(/block:a/);
    expect(ask).toThrow(/block:b/);
  });

  it("says so when the session has no document pane, counting a pane that exited as gone", async () => {
    const panes = tempDirectory();
    recordPane(panes, paneEntry("/docs/a.tsx", { pid: await exitedPid(), rex: { session: "session:one", block: "block:a" } }));

    expect(() => findPane({ panes, block: undefined, session: "session:one" })).toThrow(/no document pane in this session/);
    expect(() => findPane({ panes, block: "block:a", session: "session:one" })).toThrow(/block:a is not a document pane/);
  });
});

describe("the message docx_send pastes into the agent's prompt", () => {
  it("names the document, its module and where the selection starts, then quotes each line", () => {
    const message = agentMessage({ pane: resume, selection: { text: "John Doe\nSoftware Engineer", path: "0.2.1" } });

    expect(message).toBe('From "resume.docx" </docs/resume.tsx> at 0.2.1:\n> John Doe\n> Software Engineer\n');
  });

  it("drops the line breaks that end the selection rather than quoting empty lines", () => {
    const message = agentMessage({ pane: resume, selection: { text: "John Doe\n\n", path: "0.2" } });

    expect(message).toBe('From "resume.docx" </docs/resume.tsx> at 0.2:\n> John Doe\n');
  });

  it("strips control characters from the text, keeping tabs, so the paste cannot end early or press Return", () => {
    const text = "Skills:\tTypeScript\u001b[201~\r\nnext\u0007 line\u009b201~";

    const message = agentMessage({ pane: resume, selection: { text, path: "0.4" } });

    expect(message).toBe('From "resume.docx" </docs/resume.tsx> at 0.4:\n> Skills:\tTypeScript[201~\n> next line201~\n');
  });

  it("strips control characters from the file names in the header", () => {
    const pane = paneEntry("/docs/re\nsume\u001b.tsx", { file: "/docs/re\tsume.docx" });

    expect(agentMessage({ pane, selection: null })).toBe('From "resume.docx" </docs/resume.tsx> ');
  });

  it("leaves out where the selection starts when it starts outside the document", () => {
    const message = agentMessage({ pane: resume, selection: { text: "resume.tsx:6:3 Unexpected token", path: null } });

    expect(message).toBe('From "resume.docx" </docs/resume.tsx>:\n> resume.tsx:6:3 Unexpected token\n');
  });

  it("is the header alone, ending in a space for the user's words, when nothing is selected", () => {
    expect(agentMessage({ pane: resume, selection: null })).toBe('From "resume.docx" </docs/resume.tsx> ');
  });
});

describe("what rex-docx text and selection print", () => {
  it("prints the file name and module, then each page's text under its number", () => {
    const view = {
      error: null,
      pages: [
        { label: "1", text: "JOHN DOE\nEngineer\n" },
        { label: "2", text: "References" },
      ],
    };

    expect(formatPages({ pane: resume, view })).toBe(
      "# resume.docx\n/docs/resume.tsx\n\n## Page 1\n\nJOHN DOE\nEngineer\n\n## Page 2\n\nReferences",
    );
  });

  it("puts the error bar's text before the pages, as the page shows it", () => {
    const view = { error: "resume.tsx:6:3 Unexpected token", pages: [{ label: "1", text: "JOHN DOE" }] };

    expect(formatPages({ pane: resume, view })).toBe(
      "# resume.docx\n/docs/resume.tsx\n\nError: resume.tsx:6:3 Unexpected token\n\n## Page 1\n\nJOHN DOE",
    );
  });

  it("counts the pages from 1, adding the number a page shows when that is another", async () => {
    // The pages as the preview marks them: a cover numbered in Roman numerals, then the body from 1.
    evaluateInPage.mockResolvedValueOnce({
      error: null,
      pages: [
        { label: "i", text: "Cover" },
        { label: "1", text: "Body" },
      ],
    });

    const view = await readPages(resume);

    expect(formatPages({ pane: resume, view })).toBe(
      "# resume.docx\n/docs/resume.tsx\n\n## Page 1 (numbered i)\n\nCover\n\n## Page 2 (numbered 1)\n\nBody",
    );
  });

  it("prints the selection's path, or - outside the document, then its text", () => {
    expect(formatSelection({ text: "John Doe", path: "0.2.1" })).toBe("0.2.1\nJohn Doe");
    expect(formatSelection({ text: "Unexpected token", path: null })).toBe("-\nUnexpected token");
  });
});
