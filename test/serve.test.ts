import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, setDefaultTimeout } from "bun:test";
import type { DocumentNode, Node } from "@react-docx/core";
import { decodeState, type PreviewState } from "../src/page/state.ts";
import { eventually } from "./support/eventually.ts";
import { readDocument, rexDocx, serveDocument, tempCopy, tempDirectory, treeText, workspaces, type Served } from "./support/files.ts";

setDefaultTimeout(20_000);

let served: Served | null = null;
afterEach(() => {
  served?.stop();
  served = null;
});

async function serve(args: readonly string[], cwd: string, env: NodeJS.ProcessEnv = {}): Promise<Served> {
  served = await serveDocument(args, cwd, env);
  return served;
}

/** The only workspace under the state directory `state`. */
function onlyWorkspace(state: string): string {
  const [workspace, ...others] = workspaces(state);
  if (workspace === undefined || others.length > 0) throw new Error(`expected one workspace, found ${workspaces(state).length}`);
  return workspace;
}

async function fetchState(url: string): Promise<PreviewState> {
  const response = await fetch(new URL("state", url));
  expect(response.status).toBe(200);
  return decodeState(await response.text());
}

/** The server's event stream: `next()` resolves with the data of the next event. */
async function openEvents(url: string): Promise<{ next: () => Promise<string>; close: () => Promise<void> }> {
  const response = await fetch(new URL("events", url));
  expect(response.headers.get("content-type")).toBe("text/event-stream");
  if (response.body === null) throw new Error("the event stream has no body");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffered = "";
  return {
    async next() {
      while (!buffered.includes("\n\n")) {
        const { value, done } = await reader.read();
        if (done) throw new Error("the event stream ended");
        buffered += value;
      }
      const end = buffered.indexOf("\n\n");
      const event = buffered.slice(0, end);
      buffered = buffered.slice(end + 2);
      return event.replace(/^data: /, "");
    },
    close: () => reader.cancel(),
  };
}

/** Follows the event stream until the fetched state satisfies `accept`, and returns that state.
 *  Each event must be a new version, and each must be followed by a fetch. */
async function stateAfterEvents(url: string, accept: (state: PreviewState) => boolean, edit: () => void): Promise<PreviewState> {
  const events = await openEvents(url);
  try {
    const initial = Number(await events.next());
    edit();
    for (let last = initial; ; ) {
      const version = Number(await events.next());
      expect(version).toBeGreaterThan(last);
      last = version;
      const state = await fetchState(url);
      if (accept(state)) return state;
    }
  } finally {
    await events.close();
  }
}

function editFile(path: string, from: string, to: string): void {
  const source = readFileSync(path, "utf8");
  expect(source).toContain(from);
  writeFileSync(path, source.replace(from, to));
}

function lineOf(path: string, text: string): number {
  return readFileSync(path, "utf8").split("\n").findIndex((line) => line.includes(text)) + 1;
}

function firstOfKind(node: DocumentNode | Node | string, kind: string): Node | null {
  if (typeof node === "string") return null;
  if (node.type === kind) return node;
  for (const child of node.children) {
    const found = firstOfKind(child, kind);
    if (found !== null) return found;
  }
  return null;
}

describe("rex-docx serve", () => {
  it("prints a 127.0.0.1 URL first and serves the page titled with the document's file name", async () => {
    const { url } = await serve(["resume.docx"], tempCopy("resume.docx"));

    expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await (await fetch(url)).text();
    expect(page).toContain("<title>resume.docx</title>");
    expect(page).toContain('<script type="module" src="/page.js"></script>');
    const script = await fetch(new URL("page.js", url));
    expect(script.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect((await script.text()).length).toBeGreaterThan(0);
  });

  it("converts a .docx and serves its tree", async () => {
    const { url } = await serve(["resume.docx"], tempCopy("resume.docx"));

    const state = await fetchState(url);

    expect(state.error).toBeNull();
    expect(state.tree).not.toBeNull();
    expect(treeText(state.tree ?? "")).toContain("JOHN DOE");
  });

  it("converts a .docx into a workspace holding the .tsx, its assets and the output, leaving the .docx's folder as it was", async () => {
    const directory = tempCopy("newsletter.docx");
    const state = tempDirectory();
    await serve(["newsletter.docx"], directory, { XDG_STATE_HOME: state });

    const workspace = onlyWorkspace(state);

    expect(readdirSync(directory)).toEqual(["newsletter.docx"]);
    expect(readdirSync(workspace).sort()).toEqual(["assets", "newsletter.docx", "newsletter.tsx", "workspace.json"]);
    expect(readdirSync(join(workspace, "assets")).length).toBeGreaterThan(0);
  });

  it("resumes the same workspace, with its edit, when the .docx is served again", async () => {
    const directory = tempCopy("resume.docx");
    const env = { XDG_STATE_HOME: tempDirectory() };
    (await serve(["resume.docx"], directory, env)).stop();
    editFile(join(onlyWorkspace(env.XDG_STATE_HOME), "resume.tsx"), ">JOHN DOE<", ">JANE ROE<");

    const { url } = await serve(["resume.docx"], directory, env);

    expect(treeText((await fetchState(url)).tree ?? "")).toContain("JANE ROE");
    expect(workspaces(env.XDG_STATE_HOME)).toHaveLength(1);
  });

  it("names the .docx a converted document came from, and when its output was written", async () => {
    const directory = tempCopy("resume.docx");
    const before = Date.now();
    const { url } = await serve(["resume.docx"], directory);

    const state = await fetchState(url);

    expect(state.files).toEqual({ kind: "converted", from: realpathSync(join(directory, "resume.docx")) });
    expect(state.savedAt).toBeGreaterThanOrEqual(before);
    expect(state.savedAt).toBeLessThanOrEqual(Date.now());
  });

  it("names the template a new document was started from", async () => {
    const env = { XDG_STATE_HOME: tempDirectory() };
    const tsx = (await rexDocx(["new", "letter", "acme"], tempDirectory(), env)).stdout.trimEnd();
    const { url } = await serve([tsx], tempDirectory(), env);

    expect((await fetchState(url)).files).toEqual({ kind: "new", template: "letter" });
  });

  it("names the folder, the module and the .docx it writes for a .tsx outside a workspace", async () => {
    const directory = tempDirectory();
    writeFileSync(join(directory, "doc.tsx"), "export default 42;\n");
    const { url } = await serve(["doc.tsx", "--out", "elsewhere.docx"], directory);

    expect((await fetchState(url)).files).toEqual({ kind: "module", folder: realpathSync(directory), tsx: "doc.tsx", out: "elsewhere.docx" });
  });

  it("sends an event after the .tsx is saved, and the new tree and the output .docx carry the edit", async () => {
    const directory = tempCopy("resume.docx");
    const state = tempDirectory();
    const { url } = await serve(["resume.docx"], directory, { XDG_STATE_HOME: state });
    const workspace = onlyWorkspace(state);

    const next = await stateAfterEvents(
      url,
      (candidate) => candidate.tree !== null && treeText(candidate.tree).includes("JANE ROE"),
      () => editFile(join(workspace, "resume.tsx"), ">JOHN DOE<", ">JANE ROE<"),
    );

    expect(next.error).toBeNull();
    expect(treeText(next.tree ?? "")).not.toContain("JOHN DOE");
    expect(treeText(readDocument(join(workspace, "resume.docx")))).toContain("JANE ROE");
  });

  it("renders an edit saved while the first render is still running", async () => {
    const directory = tempDirectory();
    const module = join(directory, "doc.tsx");
    // The first version says it has started rendering, then takes a second and a half to finish.
    writeFileSync(
      module,
      `import { writeFileSync } from "node:fs";
import { Document, Section, Paragraph, TextRun } from "@react-docx/core";

writeFileSync(new URL("./rendering", import.meta.url), "");
const until = Date.now() + 1500;
while (Date.now() < until);

export default <Document><Section><Paragraph><TextRun text="First draft" /></Paragraph></Section></Document>;
`,
    );
    const starting = serve(["doc.tsx"], directory);
    while (!existsSync(join(directory, "rendering"))) await sleep(20);

    writeFileSync(
      module,
      `import { Document, Section, Paragraph, TextRun } from "@react-docx/core";

export default <Document><Section><Paragraph><TextRun text="Second draft" /></Paragraph></Section></Document>;
`,
    );
    const { url } = await starting;

    for (const deadline = Date.now() + 5000; ; await sleep(100)) {
      const { tree } = await fetchState(url);
      if (tree !== null && treeText(tree) === "Second draft") break;
      if (Date.now() > deadline) expect.unreachable(`the edit never rendered; the page still shows "${tree === null ? "" : treeText(tree)}"`);
    }
  });

  it("keeps the last good tree and reports a broken edit until the next good one", async () => {
    const directory = tempCopy("resume.docx");
    const state = tempDirectory();
    const served = await serve(["resume.docx"], directory, { XDG_STATE_HOME: state });
    const tsx = join(onlyWorkspace(state), "resume.tsx");
    const brokenLine = lineOf(tsx, ">JOHN DOE<");

    const broken = await stateAfterEvents(
      served.url,
      (next) => next.error !== null,
      () => editFile(tsx, "JOHN DOE</TextRun>", "JOHN DOE</TextRu>"),
    );

    expect(broken.error).toMatchObject({ file: realpathSync(tsx), line: brokenLine });
    expect(treeText(broken.tree ?? "")).toContain("JOHN DOE");
    await eventually(() => expect(served.stderr()).toMatch(new RegExp(`resume\\.tsx:${brokenLine}:\\d+: .+\\n`)));

    const fixed = await stateAfterEvents(
      served.url,
      (next) => next.error === null,
      () => editFile(tsx, "JOHN DOE</TextRu>", "JANE ROE</TextRun>"),
    );

    expect(treeText(fixed.tree ?? "")).toContain("JANE ROE");
  });

  it("serves image bytes that decode to the image files beside the .tsx", async () => {
    const directory = tempCopy("newsletter.docx");
    const stateHome = tempDirectory();
    const { url } = await serve(["newsletter.docx"], directory, { XDG_STATE_HOME: stateHome });

    const state = await fetchState(url);

    const image = firstOfKind(state.tree ?? "", "ImageRun");
    const props: object = image?.props ?? {};
    const data = "data" in props ? props.data : undefined;
    if (!(data instanceof Uint8Array)) throw new Error(`the first ImageRun's data is ${String(data)}`);
    const folder = join(onlyWorkspace(stateHome), "assets");
    const assets = readdirSync(folder).map((name) => readFileSync(join(folder, name)));
    expect(assets.some((bytes) => Buffer.compare(bytes, data) === 0)).toBe(true);
  });

  it("reports a module that fails on the first render, with no tree yet", async () => {
    const directory = tempDirectory();
    writeFileSync(join(directory, "doc.tsx"), "export default 42;\n");
    const served = await serve(["doc.tsx", "--out", "elsewhere.docx"], directory);

    const state = await fetchState(served.url);

    expect(state.tree).toBeNull();
    expect(state.savedAt).toBeNull();
    expect(state.error?.message).toBe("the default export is neither a component nor an element");
    await eventually(() => expect(served.stderr()).toMatch(/doc\.tsx: the default export is neither a component nor an element\n/));
  });

  it("rejects a --port that is not a port number", async () => {
    const result = await rexDocx(["serve", "doc.tsx", "--port", "http"], tempDirectory());

    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/^rex-docx: --port expects a number from 0 to 65535, got http\n/);
  });
});
