import { basename, dirname, extname, join } from "node:path";
import { saveCopy } from "./output.ts";
import { recordSave, type Workspace } from "./workspace.ts";

export type SaveDialog = { readonly directory: string; readonly name: string; readonly message: string | null };

export function saveDialog({ tsx, out, workspace }: { readonly tsx: string; readonly out: string; readonly workspace: Workspace | null }): SaveDialog {
  const message = workspace === null ? null : conversionMessage(workspace);
  const start = startingFile({ tsx, out, workspace });
  return { directory: dirname(start), name: basename(start), message };
}

function startingFile({ tsx, out, workspace }: { readonly tsx: string; readonly out: string; readonly workspace: Workspace | null }): string {
  if (workspace === null) return out;
  if (workspace.saved !== null) return workspace.saved.path;
  const { origin } = workspace;
  switch (origin.kind) {
    case "docx":
      return origin.path;
    case "template":
      return join(origin.folder, `${basename(tsx, extname(tsx))}.docx`);
    default: {
      const unhandled: never = origin;
      throw new Error(`unhandled origin ${JSON.stringify(unhandled)}`);
    }
  }
}

function conversionMessage({ origin }: Workspace): string | null {
  if (origin.kind !== "docx" || origin.dropped === 0) return null;
  const things = origin.dropped === 1 ? "1 thing" : `${origin.dropped} things`;
  return `Converted from ${basename(origin.path)}: ${things} could not be kept`;
}

export function saveDocument({
  tsx,
  out,
  to,
  workspace,
}: {
  readonly tsx: string;
  readonly out: string;
  readonly to: string;
  readonly workspace: Workspace | null;
}): string {
  const path = saveCopy({ from: out, to });
  if (workspace !== null) recordSave({ tsx, path });
  return path;
}

export async function saveThroughPane(port: number): Promise<string | null> {
  let answer: unknown;
  try {
    answer = await (await fetch(`http://127.0.0.1:${port}/save`, { method: "POST" })).json();
  } catch (error) {
    throw new Error(`the pane on port ${port}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (isRecord(answer) && typeof answer.error === "string") throw new Error(`the pane could not save: ${answer.error}`);
  if (isRecord(answer) && (typeof answer.path === "string" || answer.path === null)) return answer.path;
  throw new Error(`unexpected answer from the pane: ${JSON.stringify(answer)}`);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
