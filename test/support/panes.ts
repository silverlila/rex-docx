import { spawn } from "node:child_process";
import { once } from "node:events";
import type { Pane } from "../../src/registry.ts";

/** The pid of a process that has run and exited. */
export async function exitedPid(): Promise<number> {
  const child = spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  if (child.pid === undefined) throw new Error("the probe process never started");
  return child.pid;
}

/** A pane entry for `tsx`, run by this test process inside a Rex pane, unless `overrides` say otherwise. */
export function paneEntry(tsx: string, overrides: Partial<Pane> = {}): Pane {
  return {
    file: tsx,
    tsx,
    out: tsx.replace(/\.tsx$/, ".edited.docx"),
    url: "http://127.0.0.1:4321/",
    devtoolsPort: 6000,
    log: "/dev/null",
    pid: process.pid,
    rex: { session: "session:test", block: "block:shown" },
    ...overrides,
  };
}
