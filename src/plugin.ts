/** The Rex plugin (rex/docx.lua, built into rex-docx), and installing it into Rex's config: a file of its
 *  own beside the config file, and a marked block in the config file that loads it. */

import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { pluginSource } from "./embedded.ts" with { type: "macro" };
import { checkConfig, reloadConfig } from "./rex.ts";

const PLUGIN: string = pluginSource();

/** The line in the plugin that names the rex-docx it runs, which install replaces with its own path. */
const PROGRAM_LINE = 'local rex_docx = "rex-docx"';

/** The block install adds to Rex's config file. `require` finds the plugin beside the config file. */
const BLOCK = `-- BEGIN rex-docx: Word document panes (Shift+Cmd+D, N, S, E). \`rex-docx rex uninstall\` removes this block.
require("rex-docx")
-- END rex-docx
`;

const BLOCK_PATTERN = /^-- BEGIN rex-docx\b.*\n[\s\S]*?^-- END rex-docx(?:\n|$)/m;

/** The block with the blank line install put before it, which uninstall removes with it. */
const BLOCK_AND_BLANK_LINE = new RegExp(`(?:^\\n)?${BLOCK_PATTERN.source}`, "m");

/** The lines the old install.sh appended to the config file, which loaded a docx.lua symlinked into a
 *  checkout of rex-docx. */
const OLD_REQUIRE = /^(?:-- Word document panes \(Shift\+Cmd\+D\)\.\n)?require\("docx"\)[ \t]*(?:\n|$)/m;

/** Rex's config file: `$REX_CONFIG`, else `$XDG_CONFIG_HOME/rex/init.lua`, else `~/.config/rex/init.lua`. */
export function rexConfigPath(env: NodeJS.ProcessEnv): string {
  if (env.REX_CONFIG) return env.REX_CONFIG;
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "rex", "init.lua");
}

/** The plugin file, beside the config file, where `require("rex-docx")` finds it. */
function pluginPath(config: string): string {
  return join(dirname(config), "rex-docx.lua");
}

/** Writes the plugin, running `program`, and the block that loads it, and removes the old docx.lua link.
 *  When `rex config check` then finds errors, puts all three back as they were and fails with Rex's
 *  message; otherwise reloads the config.
 *  Returns one line per change, or one saying there was nothing to change. */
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
  // The check must see exactly what Rex will reload, so the old link goes before it, not after.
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

/** Removes the block and the plugin file, then reloads the config. */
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

/** The plugin, set to run `program`. */
function pluginRunning(program: string): string {
  if (!PLUGIN.includes(PROGRAM_LINE)) throw new Error(`the Rex plugin has no line ${PROGRAM_LINE}`);
  return PLUGIN.replace(PROGRAM_LINE, `local rex_docx = ${luaString(program)}`);
}

/** The config with the current block in place of an older block, or of the old `require("docx")`, or
 *  else added at the end; and how install reports that change. */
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

/** The docx.lua the old install.sh linked beside the config file, into a checkout's rex/docx.lua. */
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

/** Puts the file back as it was: `null` means it was not there. */
function restore(path: string, text: string | null): void {
  if (text === null) unlinkSync(path);
  else writeFileSync(path, text);
}

/** A Lua string literal for the text. */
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
