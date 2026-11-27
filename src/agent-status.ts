/** Follows what the program in another Rex pane says it is doing. A program reports its status to Rex
 *  with OSC 7501 (https://www.superlogical.com/rex/docs/build/program-status), as Claude Code does, and
 *  a document pane shows the status of the agent it was opened beside while that agent is busy.
 *
 *  Only the pane's root record counts: the one a program writes when it reports its own state. */

import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { AgentStatus } from "./page/state.ts";

export type Watched = {
  /** The `rex` program. */
  readonly rex: string;
  readonly session: string;
  /** The pane whose program is followed. */
  readonly block: string;
};

/** Calls `onChange` with the program's status now and each time it changes, null while it is not busy,
 *  until the returned function is called. When Rex stops sending events, the status goes to null and
 *  the reason is printed to the console. */
export function watchAgentStatus({ rex, session, block }: Watched, onChange: (status: AgentStatus | null) => void): () => void {
  let current: string | null = null;
  let heard = false;
  const update = (status: AgentStatus | null) => {
    const key = JSON.stringify(status);
    if (key === current) return;
    current = key;
    onChange(status);
  };

  // Events first, then the current status, so no change falls between the two.
  const events = spawn(rex, ["events", "-s", session, "--json"], { stdio: ["ignore", "pipe", "pipe"] });
  let stopped = false;
  let stderr = "";
  events.stderr.on("data", (chunk) => (stderr += chunk));
  createInterface({ input: events.stdout }).on("line", (line) => {
    let change: AgentStatus | null | undefined;
    try {
      change = rootChange(line, block);
    } catch (error) {
      console.error(`rex-docx: unreadable line from rex events (${error instanceof Error ? error.message : error}): ${line}`);
      return;
    }
    if (change === undefined) return;
    heard = true;
    update(change);
  });
  events.once("exit", (code) => {
    if (stopped) return;
    console.error(`rex-docx: rex events stopped (status ${code}), so the agent's status is no longer shown: ${stderr.trim()}`);
    update(null);
  });

  promisify(execFile)(rex, ["block", "call", "-s", session, "-b", block, "program_status", "{}"])
    .then(({ stdout }) => {
      if (!heard) update(rootStatus(JSON.parse(stdout)));
    })
    .catch((error: unknown) => console.error(`rex-docx: could not read the agent's status: ${error instanceof Error ? error.message : error}`));

  return () => {
    stopped = true;
    events.kill();
  };
}

/** What one `rex events --json` line says the block's root record now is, or undefined when the line is
 *  about something else. */
function rootChange(line: string, block: string): AgentStatus | null | undefined {
  const event: unknown = JSON.parse(line);
  const blockEvent = at(event, "payload", "event");
  if (at(blockEvent, "type") !== "block_event" || at(blockEvent, "payload", "block_id") !== block) return undefined;
  const name = at(blockEvent, "payload", "name");
  const payload = at(blockEvent, "payload", "payload");
  if (name === "program_status_changed" && at(payload, "id") === "") return statusOf(at(payload, "record"));
  if (name === "program_status_removed") {
    const ids = at(payload, "ids");
    if (Array.isArray(ids) && ids.includes("")) return null;
  }
  return undefined;
}

/** The root record in a `program_status` answer: the record without an id. */
function rootStatus(answer: unknown): AgentStatus | null {
  const records = at(answer, "records");
  if (!Array.isArray(records)) return null;
  return statusOf(records.find((record) => at(record, "id") === undefined) ?? null);
}

function statusOf(record: unknown): AgentStatus | null {
  const state = at(record, "state");
  if (state !== "working" && state !== "blocked") return null;
  return { state, app: text(at(record, "effective_app")), msg: text(at(record, "msg")), kind: state === "blocked" ? text(at(record, "kind")) : null };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

/** The value at a path of keys, or undefined where the path leaves the objects. */
function at(value: unknown, ...keys: string[]): unknown {
  let here = value;
  for (const key of keys) {
    if (typeof here !== "object" || here === null) return undefined;
    here = Reflect.get(here, key);
  }
  return here;
}
