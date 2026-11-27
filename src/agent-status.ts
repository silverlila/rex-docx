/**
 * Follows what the program in another Rex pane says it is doing.
 *
 * A program reports its status to Rex with OSC 7501
 * (https://www.superlogical.com/rex/docs/build/program-status), as Claude Code does. Only the pane's root
 * record, the one without an id, is the program's own state. The events subscription starts before the
 * status is asked for, so no change falls between the two.
 */

import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import type { AgentStatus } from "./page/state.ts";

export type Watched = {
  readonly rex: string;
  readonly session: string;
  readonly block: string;
};

export function watchAgentStatus({ rex, session, block }: Watched, onChange: (status: AgentStatus | null) => void): () => void {
  let current: string | null = null;
  let heard = false;
  const update = (status: AgentStatus | null) => {
    const key = JSON.stringify(status);
    if (key === current) return;
    current = key;
    onChange(status);
  };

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

function at(value: unknown, ...keys: string[]): unknown {
  let here = value;
  for (const key of keys) {
    if (typeof here !== "object" || here === null) return undefined;
    here = Reflect.get(here, key);
  }
  return here;
}
