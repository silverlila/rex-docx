/** The documents `rex-docx new` starts from: each `templates/<name>.tsx` in this repo, built into
 *  rex-docx and copied into a new workspace (workspace.ts) for each document started from it. */

import { writeFileSync } from "node:fs";
import { templateSources } from "./embedded.ts" with { type: "macro" };
import { newModule, startWorkspace } from "./workspace.ts";

const TEMPLATES: Record<string, string> = templateSources();

export function templateNames(): string[] {
  return Object.keys(TEMPLATES).sort();
}

/** Copies the template into a new workspace in `documents` as `<name>.tsx` (default the template's
 *  name; a `.tsx` ending is dropped) and returns that path. Each call makes a workspace of its own. */
export function newDocument({
  template,
  name,
  documents,
}: {
  readonly template: string;
  readonly name: string | undefined;
  readonly documents: string;
}): string {
  const source = TEMPLATES[template];
  if (source === undefined) throw new Error(`no template named ${template}; the templates are ${templateNames().join(", ")}`);
  const tsx = newModule({ documents, name: (name ?? template).replace(/\.tsx$/i, "") });
  startWorkspace({ tsx, origin: { kind: "template", template } });
  writeFileSync(tsx, source, { flag: "wx" });
  return tsx;
}
