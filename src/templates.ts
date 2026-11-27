import { writeFileSync } from "node:fs";
import { templateSources } from "./embedded.ts" with { type: "macro" };
import { newModule, startWorkspace } from "./workspace.ts";

const TEMPLATES: Record<string, string> = templateSources();

export function templateNames(): string[] {
  return Object.keys(TEMPLATES).sort();
}

export function newDocument({
  template,
  name,
  documents,
  folder,
}: {
  readonly template: string;
  readonly name: string | undefined;
  readonly documents: string;
  readonly folder: string;
}): string {
  const source = TEMPLATES[template];
  if (source === undefined) throw new Error(`no template named ${template}; the templates are ${templateNames().join(", ")}`);
  const tsx = newModule({ documents, name: (name ?? template).replace(/\.tsx$/i, "") });
  startWorkspace({ tsx, origin: { kind: "template", template, folder } });
  writeFileSync(tsx, source, { flag: "wx" });
  return tsx;
}
