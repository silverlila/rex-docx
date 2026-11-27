import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { watchAgentStatus } from "../src/agent-status.ts";
import type { AgentStatus } from "../src/page/state.ts";
import { eventually } from "./support/eventually.ts";
import { tempDirectory } from "./support/files.ts";

const SESSION = "session:test";
const AGENT = "block:agent";

/** One `rex events --json` line: a block event, as Rex sends it for a session. */
function blockEvent(block: string, name: string, payload: object): string {
  return JSON.stringify({
    type: "session_event",
    payload: { session_id: SESSION, event: { type: "block_event", payload: { block_id: block, creator_name: "com.superlogical.terminal", name, payload } } },
  });
}

function changed(block: string, id: string, record: object): string {
  return blockEvent(block, "program_status_changed", { id, record: id === "" ? record : { id, ...record }, reason: "report" });
}

/** A `rex` whose `block call … program_status` answers `now`, and whose `events` prints `lines` once
 *  the answer is in, then stays open, or exits 1 when `eventsEnd` is "exits". */
function fakeRex({ now, lines, eventsEnd = "stays" }: { now: object; lines: string[]; eventsEnd?: "stays" | "exits" }): string {
  const directory = tempDirectory();
  writeFileSync(join(directory, "now.json"), JSON.stringify(now));
  writeFileSync(join(directory, "events.jsonl"), lines.map((line) => `${line}\n`).join(""));
  const rex = join(directory, "rex");
  const end = eventsEnd === "stays" ? "exec sleep 30" : "echo 'the server went away' >&2; exit 1";
  writeFileSync(
    rex,
    `#!/bin/sh
case "$1" in
  block) cat "${directory}/now.json" ;;
  events) sleep 0.3; cat "${directory}/events.jsonl"; ${end} ;;
esac
`,
  );
  chmodSync(rex, 0o755);
  return rex;
}

const stops: (() => void)[] = [];

afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** Watches the agent through `rex` and returns every status it reported, in order. */
function watch(rex: string): (AgentStatus | null)[] {
  const seen: (AgentStatus | null)[] = [];
  stops.push(watchAgentStatus({ rex, session: SESSION, block: AGENT }, (status) => seen.push(status)));
  return seen;
}

describe("watchAgentStatus", () => {
  it("reports the agent's status now, then each change, and null once its record is removed", async () => {
    const rex = fakeRex({
      now: { records: [{ state: "working", app: "claude-code", effective_app: "claude-code", msg: "Reading the file" }] },
      lines: [
        changed(AGENT, "", { state: "blocked", kind: "permission", app: "claude-code", effective_app: "claude-code", msg: "Allow the edit?" }),
        blockEvent(AGENT, "program_status_removed", { ids: [""], reason: "foreground" }),
      ],
    });

    const seen = watch(rex);

    await eventually(() => expect(seen).toHaveLength(3));
    expect(seen).toEqual([
      { state: "working", app: "claude-code", msg: "Reading the file", kind: null },
      { state: "blocked", app: "claude-code", msg: "Allow the edit?", kind: "permission" },
      null,
    ]);
  });

  it("treats idle and done as not busy, and reports a repeated status once", async () => {
    const working = { state: "working", app: "claude-code", effective_app: "claude-code", msg: "Editing" };
    const rex = fakeRex({
      now: { records: [] },
      lines: [changed(AGENT, "", working), changed(AGENT, "", working), changed(AGENT, "", { state: "done", app: "claude-code" }), changed(AGENT, "", { state: "idle" })],
    });

    const seen = watch(rex);

    await eventually(() => expect(seen).toHaveLength(3));
    await Bun.sleep(200);
    expect(seen).toEqual([null, { state: "working", app: "claude-code", msg: "Editing", kind: null }, null]);
  });

  it("ignores other panes and the agent's child records", async () => {
    const rex = fakeRex({
      now: { records: [{ id: "build", state: "working", app: "make", effective_app: "make" }] },
      lines: [
        changed("block:other", "", { state: "working", app: "cargo", effective_app: "cargo" }),
        changed(AGENT, "build/test", { state: "blocked", kind: "question", effective_app: "make" }),
        blockEvent(AGENT, "program_status_removed", { ids: ["build"], reason: "clear" }),
        changed(AGENT, "", { state: "working", app: "codex", effective_app: "codex" }),
      ],
    });

    const seen = watch(rex);

    await eventually(() => expect(seen).toHaveLength(2));
    await Bun.sleep(200);
    expect(seen).toEqual([null, { state: "working", app: "codex", msg: null, kind: null }]);
  });

  it("clears the status and says why when rex events stops", async () => {
    const error = spyOn(console, "error").mockImplementation(() => {});
    const rex = fakeRex({
      now: { records: [{ state: "working", app: "claude-code", effective_app: "claude-code" }] },
      lines: [],
      eventsEnd: "exits",
    });

    const seen = watch(rex);

    await eventually(() => expect(seen).toEqual([{ state: "working", app: "claude-code", msg: null, kind: null }, null]));
    const messages = error.mock.calls.map((call) => String(call[0]));
    error.mockRestore();
    expect(messages).toEqual(["rex-docx: rex events stopped (status 1), so the agent's status is no longer shown: the server went away"]);
  });
});
