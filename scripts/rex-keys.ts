/**
 * Writes rex/mac-default-keys.json, the keys Rex for Mac binds by default, from Rex's own reference
 * page. Run it with `bun run rex-keys` when Rex changes its defaults.
 *
 * Rex builds its defaults into the app and gives them to no other client, so a document pane's window,
 * which takes the keyboard from Rex while it is focused, needs its own copy to pass Rex's keys on. The
 * page lists each action's default shortcut in its table row; copy mode's keys are listed there too,
 * without the mode they belong to, so they are left out, since they would read as plain typing. The
 * page gives no arguments: Go to Tab's `cmd+[DigitN]` is taken to show tab N.
 */

import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SOURCE = "https://www.superlogical.com/rex/docs/reference/mac-actions.md";
const OUT = fileURLToPath(new URL("../rex/mac-default-keys.json", import.meta.url));

export type DefaultKey = { readonly action: string; readonly keys: readonly string[]; readonly args?: object };

const ROW = /\| `([a-z0-9_.]+)` .*Default shortcut:<\/span>(.*)\|\s*$/;

export function defaultKeys(page: string): DefaultKey[] {
  return page.split("\n").flatMap((line) => {
    const row = ROW.exec(line);
    if (row === null) return [];
    const [, action = "", shortcuts = ""] = row;
    if (action.startsWith("pane.copy_mode.")) return [];
    return [...shortcuts.matchAll(/`([^`]+)`/g)].map(([, shortcut = ""]) => withArgs({ action, keys: shortcut.split(" ") }));
  });
}

function withArgs(binding: DefaultKey): DefaultKey {
  const digit = /\[Digit(\d)\]$/.exec(binding.keys.at(-1) ?? "");
  return binding.action === "client.tab.goto" && digit !== null ? { ...binding, args: { index: Number(digit[1]) } } : binding;
}

if (import.meta.main) {
  const response = await fetch(SOURCE);
  if (!response.ok) throw new Error(`${SOURCE}: ${response.status} ${response.statusText}`);
  const bindings = defaultKeys(await response.text());
  if (bindings.length === 0) throw new Error(`${SOURCE} lists no default shortcuts; has the page changed shape?`);
  const file = { source: SOURCE, fetched: new Date().toISOString().slice(0, 10), bindings };
  writeFileSync(OUT, `${JSON.stringify(file, null, 2)}\n`);
  console.log(`wrote ${bindings.length} default keys to ${OUT}`);
}
