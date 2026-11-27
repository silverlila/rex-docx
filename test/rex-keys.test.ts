import { readFileSync } from "node:fs";
import { describe, expect, it } from "bun:test";
import { defaultKeys } from "../scripts/rex-keys.ts";

const SNAPSHOT = JSON.parse(readFileSync(new URL("../rex/mac-default-keys.json", import.meta.url), "utf8")) as {
  source: string;
  fetched: string;
  bindings: { action: string; keys: string[]; args?: unknown }[];
};

function row(action: string, shortcuts: string): string {
  const shortcut = shortcuts === "" ? "" : ` <span hidden>Default shortcut:</span>${shortcuts}`;
  return `| <span id="x"></span>Title | \`${action}\` <span hidden>words</span> | ${shortcut} |`;
}

describe("Rex's default keys, from its reference page", () => {
  it("takes each action's shortcuts, a sequence as several keys", () => {
    const page = [row("pane.split.down", "`shift+cmd+d`"), row("pane.zoom", "`ctrl+a z`"), row("client.settings", "")].join("\n");

    expect(defaultKeys(page)).toEqual([
      { action: "pane.split.down", keys: ["shift+cmd+d"] },
      { action: "pane.zoom", keys: ["ctrl+a", "z"] },
    ]);
  });

  it("gives Go to Tab the tab its digit names", () => {
    expect(defaultKeys(row("client.tab.goto", "`cmd+[Digit1]`, `cmd+[Digit9]`"))).toEqual([
      { action: "client.tab.goto", keys: ["cmd+[Digit1]"], args: { index: 1 } },
      { action: "client.tab.goto", keys: ["cmd+[Digit9]"], args: { index: 9 } },
    ]);
  });

  it("leaves out copy mode's keys, which the page lists without their mode", () => {
    expect(defaultKeys(row("pane.copy_mode.move", "`j`, `k`"))).toEqual([]);
  });

  it("are built into rex-docx with Rex's window, tab and pane keys", () => {
    const has = (keys: string, action: string) => SNAPSHOT.bindings.some((binding) => binding.keys.join(" ") === keys && binding.action === action);

    expect(SNAPSHOT.source).toBe("https://www.superlogical.com/rex/docs/reference/mac-actions.md");
    expect(has("shift+cmd+d", "pane.split.down")).toBe(true);
    expect(has("cmd+t", "client.tab.new")).toBe(true);
    expect(has("shift+cmd+p", "client.palette.toggle")).toBe(true);
    expect(SNAPSHOT.bindings.filter((binding) => binding.action.startsWith("pane.copy_mode."))).toEqual([]);
  });
});
