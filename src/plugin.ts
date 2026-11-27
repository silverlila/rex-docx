import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { pluginSource } from "./embedded.ts" with { type: "macro" };
import { checkConfig, reloadConfig } from "./rex.ts";

const PLUGIN: string = pluginSource();

const PROGRAM_LINE = 'local rex_docx = "rex-docx"';

const BLOCK = `-- BEGIN rex-docx: Word document panes (Docx: … in the command palette). \`rex-docx rex uninstall\` removes this block.
require("rex-docx")
-- END rex-docx
`;

const BLOCK_PATTERN = /^-- BEGIN rex-docx\b.*\n[\s\S]*?^-- END rex-docx(?:\n|$)/m;

const BLOCK_AND_BLANK_LINE = new RegExp(`(?:^\\n)?${BLOCK_PATTERN.source}`, "m");

const OLD_REQUIRE = /^(?:-- Word document panes \(Shift\+Cmd\+D\)\.\n)?require\("docx"\)[ \t]*(?:\n|$)/m;

export function rexConfigPath(env: NodeJS.ProcessEnv): string {
  if (env.REX_CONFIG) return env.REX_CONFIG;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "rex", "init.lua");
}

function pluginPath(config: string): string {
  return join(dirname(config), "rex-docx.lua");
}

export async function installPlugin({ config, program }: { readonly config: string; readonly program: string }): Promise<string[]> {
  const plugin = pluginPath(config);
  const before = { config: contents(config), plugin: contents(plugin) };
  const after = { config: configWithBlock(before.config ?? ""), plugin: pluginRunning(program) };
  const oldLink = oldPluginLink(config);
  const changes = [
    ...(after.plugin === before.plugin ? [] : [`${before.plugin === null ? "wrote" : "updated"} ${plugin}`]),
    ...(after.config.text === before.config ? [] : [`${after.config.change} ${config}`]),
    ...(oldLink === null ? [] : [`removed ${oldLink.path}, the old link to ${oldLink.target}`]),
  ];
  if (changes.length === 0) return [`${config} already loads ${plugin}`];

  mkdirSync(dirname(config), { recursive: true });
  writeFileSync(plugin, after.plugin);
  writeFileSync(config, after.config.text);
  if (oldLink !== null) unlinkSync(oldLink.path);
  try {
    await checkConfig(config);
  } catch (error) {
    restore(config, before.config);
    restore(plugin, before.plugin);
    if (oldLink !== null) symlinkSync(oldLink.target, oldLink.path);
    throw new Error(`${errorMessage(error)}\nput ${config} and ${plugin} back as they were`);
  }
  await reloadConfig();
  return [...changes, "reloaded the Rex config"];
}

export async function uninstallPlugin(config: string): Promise<string[]> {
  const plugin = pluginPath(config);
  const text = contents(config);
  const changes: string[] = [];
  if (text !== null && BLOCK_PATTERN.test(text)) {
    writeFileSync(config, text.replace(BLOCK_AND_BLANK_LINE, ""));
    changes.push(`removed the rex-docx block from ${config}`);
  }
  if (existsSync(plugin)) {
    unlinkSync(plugin);
    changes.push(`removed ${plugin}`);
  }
  if (changes.length === 0) return [`${config} does not load rex-docx`];
  await reloadConfig();
  return [...changes, "reloaded the Rex config"];
}

function pluginRunning(program: string): string {
  if (!PLUGIN.includes(PROGRAM_LINE)) throw new Error(`the Rex plugin has no line ${PROGRAM_LINE}`);
  return PLUGIN.replace(PROGRAM_LINE, `local rex_docx = ${luaString(program)}`);
}

function configWithBlock(config: string): { readonly text: string; readonly change: string } {
  if (BLOCK_PATTERN.test(config)) {
    return { text: config.replace(BLOCK_PATTERN, BLOCK).replace(OLD_REQUIRE, ""), change: "updated the rex-docx block in" };
  }
  if (OLD_REQUIRE.test(config)) {
    return { text: config.replace(OLD_REQUIRE, BLOCK), change: 'replaced require("docx") with the rex-docx block in' };
  }
  const separator = config === "" ? "" : config.endsWith("\n") ? "\n" : "\n\n";
  return { text: `${config}${separator}${BLOCK}`, change: "added the rex-docx block to" };
}

function oldPluginLink(config: string): { readonly path: string; readonly target: string } | null {
  const path = join(dirname(config), "docx.lua");
  if (!isLink(path)) return null;
  const target = readlinkSync(path);
  return target.endsWith(`${sep}rex${sep}docx.lua`) ? { path, target } : null;
}

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function contents(path: string): string | null {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function restore(path: string, text: string | null): void {
  if (text === null) unlinkSync(path);
  else writeFileSync(path, text);
}

function luaString(text: string): string {
  if (/[\0-\x1f]/.test(text)) throw new Error(`can't write a path with control characters into the Rex plugin: ${JSON.stringify(text)}`);
  return `"${text.replace(/[\\"]/g, "\\$&")}"`;
}

function isMissing(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
