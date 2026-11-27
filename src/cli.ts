import { realpathSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { renderToBuffer } from "@react-docx/core";
import { setupAgents, skillText } from "./agent.ts";
import { changedOriginalMessage, convertDocx, formatDiagnostic } from "./convert.ts";
import { packageRepository, packageVersion } from "./embedded.ts" with { type: "macro" };
import { evaluateInPage } from "./evaluate.ts";
import { DocumentError, formatDocumentError, loadTree } from "./load.ts";
import { documentModule, openDocument } from "./open.ts";
import { outputPath, writeDocument } from "./output.ts";
import { rexPaneOf, showInPane } from "./pane.ts";
import { installPlugin, rexConfigPath, uninstallPlugin } from "./plugin.ts";
import { listDocuments } from "./documents.ts";
import { agentMessage, findPane, formatPages, formatSelection, readPages, readSelection } from "./read.ts";
import { livePanes, panesDirectory, recordPaneFailure, type Pane } from "./registry.ts";
import { saveDocument, saveThroughPane } from "./save.ts";
import { servePreview } from "./serve.ts";
import { newDocument, templateNames } from "./templates.ts";
import { releasesUrl, thisChip, upgrade } from "./upgrade.ts";
import { documentsDirectory, findWorkspace, listWorkspaces, workspaceOf, type Origin } from "./workspace.ts";

const USAGE = `usage:
  rex-docx new TEMPLATE [NAME]           start a document named NAME (default TEMPLATE) from a template, in
                                         a workspace of its own; print its .tsx. Its first save offers to
                                         put it in the current directory.
                                         The templates: ${templateNames().join(", ")}
  rex-docx templates                     list the templates
  rex-docx convert FILE.docx             write FILE.tsx and its assets/ in FILE.docx's workspace, or resume
                                         the .tsx already there; print the .tsx path
  rex-docx render FILE.tsx [--out PATH]  write the document; print its path. The default is FILE.docx, or
                                         FILE.edited.docx when a FILE.docx that rex-docx did not write is there
  rex-docx serve FILE [--port N] [--out PATH]
                                         preview FILE (.docx, converted first, or .tsx) live on 127.0.0.1,
                                         writing the document on every change; print the URL
  rex-docx open FILE [-b BLOCK] [--focus]
                                         show FILE in a Rex pane: focus the pane already showing it, or
                                         split one beside BLOCK (default $REX_BLOCK) and wait for it to
                                         start; print its block, then the .tsx to edit. --focus moves focus
                                         to a new pane
  rex-docx ls [--all]                    list the open document panes: block, file, output, URL. With
                                         --all, list every workspace instead, last edited first: its .tsx,
                                         the .docx it came from or new:TEMPLATE, where it was last saved
                                         or -, and when it was last edited
  rex-docx documents [DIR]               list the documents to offer for opening, one per line: the
                                         workspaces' first, last edited first, by the .docx each came from
                                         or else its .tsx; then the .docx and react-docx .tsx files in DIR
                                         (default the current directory) and two folders down, last
                                         modified first, skipping hidden folders, node_modules, the home
                                         folders macOS guards (Desktop, Documents, …) unless DIR is one, and
                                         /Volumes; a file a workspace was saved to is listed by that workspace
  rex-docx forget DOC                    remove the workspace of DOC, named by its original .docx, its .tsx
                                         or its directory, unsaved edits and all; print its directory.
                                         Refuses while a pane shows it
  rex-docx pane FILE                     what an open pane runs: serve FILE and show it in a WebKit window
                                         over this Rex pane
  rex-docx text [-b BLOCK]               print the document's file name and module, then its text by page
  rex-docx selection [-b BLOCK]          print the tree path the selection starts in, then the selected text
  rex-docx quote [-b BLOCK]              print the selection as docx_send pastes it into an agent's prompt
  rex-docx save [PATH] [--ask] [-b BLOCK]
                                         save the pane's document: to PATH, or into the directory PATH
                                         without replacing a file there, asking nothing; else to where it
                                         was last saved; else, or with --ask, where the user chooses in the
                                         save dialog over the pane. Print where, or nothing when the user
                                         cancels
  rex-docx eval EXPR [-b BLOCK]          evaluate a JavaScript expression in the page; print its value as JSON
  rex-docx agent skill                   print the skill that teaches a coding agent to use rex-docx
  rex-docx agent setup                   install the skill for each coding agent found here (Claude Code in
                                         ~/.claude, Codex in ~/.codex), leaving alone a copy rex-docx did not
                                         write or that was edited since; print what it did for each
  rex-docx rex install                   set up Shift+Cmd+D/N/S/E in Rex: write the plugin beside Rex's
                                         config file, running this rex-docx, and a block in that file that
                                         loads it; check the config, putting it back if Rex finds errors,
                                         and reload it; print what changed
  rex-docx rex uninstall                 remove that block and the plugin, and reload Rex's config
  rex-docx upgrade                       replace this installed rex-docx with the newest release, once it
                                         matches its checksum, then run its rex install; print the version
                                         it moved to, or that this is already the newest

Converted and new documents live in workspaces under $XDG_STATE_HOME/rex-docx/documents (by default
~/.local/state/rex-docx/documents): the .tsx, its assets/, the .docx it renders to, and where it was
last saved. A .tsx given as FILE is used where it is. Nothing removes a workspace but forget; opening
a .docx that changed since it was converted resumes its workspace, and says so on stderr.
The pane is -b BLOCK, or else the only document pane in $REX_SESSION.
  rex-docx --help                        print this help
  rex-docx --version                     print rex-docx's version`;

class UsageError extends Error {}

type OptionName = "out" | "port" | "block" | "focus" | "ask" | "all";

/** The options each command takes; any other given to it is a usage error. */
const COMMAND_OPTIONS = {
  new: [],
  templates: [],
  convert: [],
  render: ["out"],
  serve: ["out", "port"],
  open: ["block", "focus"],
  ls: ["all"],
  documents: [],
  forget: [],
  pane: [],
  text: ["block"],
  selection: ["block"],
  quote: ["block"],
  save: ["block", "ask"],
  eval: ["block"],
  agent: [],
  rex: [],
  upgrade: [],
} as const satisfies Record<string, readonly OptionName[]>;

type Command = keyof typeof COMMAND_OPTIONS;

function isCommand(name: string): name is Command {
  return Object.hasOwn(COMMAND_OPTIONS, name);
}

/** Converts the .docx into its workspace, printing what the conversion could not keep to stderr, or
 *  resumes it, printing there when the .docx changed since; and returns the .tsx. */
function moduleOf(docx: string): string {
  const conversion = convertDocx({ documents: documentsDirectory(), docx });
  if (conversion.kind === "converted") {
    for (const diagnostic of conversion.diagnostics) console.error(formatDiagnostic(docx, diagnostic));
  } else if (conversion.originalChanged) {
    console.error(changedOriginalMessage(docx));
  }
  return conversion.tsx;
}

function convert(docx: string): void {
  console.log(moduleOf(docx));
}

async function render(tsx: string, out: string | undefined): Promise<void> {
  const path = out ?? outputPath(tsx);
  writeDocument(path, await renderToBuffer(await loadTree(tsx)));
  console.log(path);
}

function isDocx(file: string): boolean {
  return extname(file).toLowerCase() === ".docx";
}

/** The module to serve for FILE: a .docx is converted first, or resumed. */
function servedModule(file: string): string {
  return isDocx(file) ? moduleOf(file) : file;
}

async function serve(file: string, port: number, out: string | undefined): Promise<void> {
  const tsx = servedModule(file);
  console.log(await servePreview({ tsx, out: out ?? outputPath(tsx), documents: documentsDirectory(), title: basename(file), port }));
}

/** A pane that cannot start records why for the `rex-docx open` waiting on it, since its terminal closes
 *  with it. The server keeps this process alive, so the pane ends it once the preview window has exited. */
async function pane(file: string): Promise<never> {
  const panes = panesDirectory();
  const status = await showFile(file, panes).catch((error: unknown) => {
    console.error(errorText(error));
    if (process.env.REX_BLOCK !== undefined) recordPaneFailure(panes, process.env.REX_BLOCK, errorMessage(error));
    return 1;
  });
  process.exit(status);
}

async function showFile(file: string, panes: string): Promise<number> {
  const rex = await rexPaneOf(process.env);
  const tsx = realpathSync(servedModule(file));
  const out = outputPath(tsx);
  const documents = documentsDirectory();
  const url = await servePreview({ tsx, out, documents, title: basename(file), port: 0 });
  const document = { file: realpathSync(file), tsx: documentModule({ file, documents }), out, url };
  return showInPane({ document, panes, documents, rex });
}

/** A .docx is converted here, so what the conversion could not keep is printed where `open` was run:
 *  in the pane, the preview window covers it. Prints the pane's block, then the .tsx to edit. */
async function open(file: string, block: string | undefined, focus: boolean): Promise<void> {
  if (isDocx(file)) moduleOf(file);
  const documents = documentsDirectory();
  const anchor = { session: process.env.REX_SESSION, block: block ?? process.env.REX_BLOCK };
  const shown = await openDocument({ file, panes: panesDirectory(), documents, anchor, focus });
  console.log(`${shown}\n${documentModule({ file, documents })}`);
}

function ls(): void {
  for (const pane of livePanes(panesDirectory())) {
    console.log([pane.rex?.block ?? "-", pane.file, pane.out, pane.url].join("\t"));
  }
}

/** Last edited first. A workspace whose conversion stopped before writing its .tsx was never edited. */
function lsAll(): void {
  const listed = listWorkspaces(documentsDirectory()).map((entry) => ({ entry, edited: statSync(entry.tsx, { throwIfNoEntry: false })?.mtime ?? null }));
  listed.sort((a, b) => (b.edited?.getTime() ?? 0) - (a.edited?.getTime() ?? 0));
  for (const { entry, edited } of listed) {
    console.log([entry.tsx, originLabel(entry.workspace.origin), entry.workspace.saved?.path ?? "-", edited?.toISOString() ?? "-"].join("\t"));
  }
}

function originLabel(origin: Origin): string {
  switch (origin.kind) {
    case "docx":
      return origin.path;
    case "template":
      return `new:${origin.template}`;
    default: {
      const unhandled: never = origin;
      throw new Error(`unhandled origin ${JSON.stringify(unhandled)}`);
    }
  }
}

/** Unsaved edits do not stop it: the user asked, and `ls --all` showed them where it was saved. */
function forget(name: string): void {
  const found = findWorkspace({ documents: documentsDirectory(), name });
  if (found === null) throw new Error(`${name}: no workspace holds this document`);
  const pane = livePanes(panesDirectory()).find((entry) => entry.tsx === found.tsx);
  if (pane !== undefined) {
    const where = pane.rex === null ? `the pane with pid ${pane.pid}` : `the pane ${pane.rex.block}`;
    throw new Error(`${name}: ${where} shows this document; close it first`);
  }
  rmSync(found.directory, { recursive: true });
  console.log(found.directory);
}

/** The pane `-b` names, or the only one in this Rex session. */
function documentPane(block: string | undefined): Pane {
  return findPane({ panes: panesDirectory(), block, session: process.env.REX_SESSION });
}

async function text(block: string | undefined): Promise<void> {
  const pane = documentPane(block);
  console.log(formatPages({ pane, view: await readPages(pane) }));
}

async function selection(block: string | undefined): Promise<void> {
  const selected = await readSelection(documentPane(block));
  if (selected === null) throw new Error("nothing is selected in the pane");
  console.log(formatSelection(selected));
}

async function quote(block: string | undefined): Promise<void> {
  const pane = documentPane(block);
  process.stdout.write(agentMessage({ pane, selection: await readSelection(pane) }));
}

/** A PATH is written without asking; else the path the document was last saved to, unless `ask`;
 *  else the pane shows the save dialog. A cancelled dialog saves nothing, and is no failure. */
async function save(given: string | undefined, ask: boolean, block: string | undefined): Promise<void> {
  if (given !== undefined && ask) throw new UsageError("save takes a PATH or --ask, not both");
  const { tsx, out, evalPort } = documentPane(block);
  const workspace = workspaceOf({ documents: documentsDirectory(), tsx });
  let to: string | undefined;
  if (given !== undefined) to = resolve(given);
  else if (!ask) to = workspace?.saved?.path;
  const path = to === undefined ? await saveThroughPane(evalPort) : saveDocument({ tsx, out, to, workspace });
  if (path === null) console.error("rex-docx: not saved: the save dialog was cancelled");
  else console.log(path);
}

async function evaluate(expression: string, block: string | undefined): Promise<void> {
  const { evalPort: port } = documentPane(block);
  console.log(JSON.stringify((await evaluateInPage({ port, expression })) ?? null, null, 2));
}

function agent(positionals: readonly string[]): void {
  const [action, ...rest] = positionals;
  noArguments(rest);
  if (action === "skill") process.stdout.write(skillText());
  else if (action === "setup") console.log(setupAgents(homedir()).join("\n"));
  else throw new UsageError(action === undefined ? "missing skill or setup" : `unknown agent command ${action}`);
}

/** Whether this rex-docx is the compiled binary, whose modules live under /$bunfs/, rather than
 *  bin/rex-docx run from source. */
function isCompiled(): boolean {
  return Bun.main.startsWith("/$bunfs/");
}

/** This rex-docx, as one program: the compiled binary, or else bin/rex-docx. */
function thisProgram(): string {
  return isCompiled() ? process.execPath : Bun.main;
}

async function rex(positionals: readonly string[]): Promise<void> {
  const [action, ...rest] = positionals;
  noArguments(rest);
  const config = rexConfigPath(process.env);
  if (action === "install") console.log((await installPlugin({ config, program: thisProgram() })).join("\n"));
  else if (action === "uninstall") console.log((await uninstallPlugin(config)).join("\n"));
  else throw new UsageError(action === undefined ? "missing install or uninstall" : `unknown rex command ${action}`);
}

/** Only an installed release is upgraded: a checkout is updated from git and built again. */
async function upgradeThis(): Promise<void> {
  if (!isCompiled()) {
    throw new Error("this rex-docx runs from source, and upgrade replaces an installed release; update the checkout and run ./install.sh");
  }
  const releases = releasesUrl({ repository: packageRepository(), env: process.env });
  console.log((await upgrade({ program: process.execPath, current: packageVersion(), releases, arch: thisChip() })).join("\n"));
}

function portNumber(text: string | undefined): number {
  if (text === undefined) return 0;
  const port = Number(text);
  if (!/^\d+$/.test(text) || port > 65535) throw new UsageError(`--port expects a number from 0 to 65535, got ${text}`);
  return port;
}

function oneFile(positionals: readonly string[], name = "FILE"): string {
  const [file, ...rest] = positionals;
  if (file === undefined) throw new UsageError(`missing ${name}`);
  if (rest.length > 0) throw new UsageError(`unexpected argument ${rest[0]}`);
  return file;
}

function atMost(count: number, positionals: readonly string[]): void {
  if (positionals.length > count) throw new UsageError(`unexpected argument ${positionals[count]}`);
}

function noArguments(positionals: readonly string[]): void {
  if (positionals.length > 0) throw new UsageError(`unexpected argument ${positionals[0]}`);
}

async function run(args: readonly string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      out: { type: "string" },
      port: { type: "string" },
      block: { type: "string", short: "b" },
      focus: { type: "boolean" },
      ask: { type: "boolean" },
      all: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean" },
    },
  });
  if (values.help === true) {
    console.log(USAGE);
    return;
  }
  if (values.version === true) {
    console.log(packageVersion());
    return;
  }
  const [command, ...files] = positionals;
  if (command === undefined) throw new UsageError("missing command");
  if (!isCommand(command)) throw new UsageError(`unknown command ${command}`);
  const allowed: readonly OptionName[] = COMMAND_OPTIONS[command];
  for (const name of ["out", "port", "block", "focus", "ask", "all"] as const) {
    if (values[name] !== undefined && !allowed.includes(name)) throw new UsageError(`${command} takes no --${name}`);
  }
  switch (command) {
    case "new": {
      const [template, name] = files;
      if (template === undefined) throw new UsageError("missing TEMPLATE");
      atMost(2, files);
      console.log(newDocument({ template, name, documents: documentsDirectory(), folder: process.cwd() }));
      return;
    }
    case "templates":
      noArguments(files);
      console.log(templateNames().join("\n"));
      return;
    case "convert":
      return convert(oneFile(files));
    case "render":
      return render(oneFile(files), values.out);
    case "serve":
      return serve(oneFile(files), portNumber(values.port), values.out);
    case "open":
      return open(oneFile(files), values.block, values.focus === true);
    case "pane":
      return pane(oneFile(files));
    case "ls":
      noArguments(files);
      return values.all === true ? lsAll() : ls();
    case "documents":
      atMost(1, files);
      for (const path of listDocuments({ documents: documentsDirectory(), folder: files[0] ?? process.cwd() })) console.log(path);
      return;
    case "forget":
      return forget(oneFile(files, "DOC"));
    case "text":
      noArguments(files);
      return text(values.block);
    case "selection":
      noArguments(files);
      return selection(values.block);
    case "quote":
      noArguments(files);
      return quote(values.block);
    case "save":
      atMost(1, files);
      return save(files[0], values.ask === true, values.block);
    case "eval":
      return evaluate(oneFile(files, "EXPR"), values.block);
    case "agent":
      return agent(files);
    case "rex":
      return rex(files);
    case "upgrade":
      noArguments(files);
      return upgradeThis();
    default: {
      const unhandled: never = command;
      throw new Error(`unhandled command ${String(unhandled)}`);
    }
  }
}

/** Runs the CLI and returns its exit code: 0, 1 when the work failed, 2 for a usage error. */
export async function main(args: readonly string[]): Promise<number> {
  try {
    await run(args);
    return 0;
  } catch (error) {
    if (error instanceof UsageError || isParseArgsError(error)) {
      console.error(`rex-docx: ${error.message}\n${USAGE}`);
      return 2;
    }
    console.error(errorText(error));
    return 1;
  }
}

/** The error as the CLI prints it. */
function errorText(error: unknown): string {
  return error instanceof DocumentError ? formatDocumentError(error) : `rex-docx: ${errorMessage(error)}`;
}

/** The error without the CLI's prefix, which the `open` that reports it adds. */
function errorMessage(error: unknown): string {
  if (error instanceof DocumentError) return formatDocumentError(error);
  return error instanceof Error ? error.message : String(error);
}

function isParseArgsError(error: unknown): error is Error {
  return error instanceof TypeError && "code" in error && String(error.code).startsWith("ERR_PARSE_ARGS_");
}
