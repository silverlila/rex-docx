import { writeFileSync } from "node:fs";
import { blankSource } from "./embedded.ts" with { type: "macro" };
import { newModule, startWorkspace } from "./workspace.ts";

const BLANK: string = blankSource();

export function newDocument({ name, documents, folder }: { readonly name: string | undefined; readonly documents: string; readonly folder: string }): string {
  const tsx = newModule({ documents, name: (name ?? "untitled").replace(/\.tsx$/i, "") });
  startWorkspace({ tsx, origin: { kind: "new", folder } });
  writeFileSync(tsx, BLANK, { flag: "wx" });
  return tsx;
}
