/** What the preview server sends the page: the last document that rendered and the last error, as JSON.
 *  JSON carries no bytes, so each Uint8Array (image data) travels as `{ "$bytes": "<base64>" }`.
 *  The server encodes; this module decodes, and runs in both the page and Node. */

import type { DocumentNode } from "@react-docx/core";

export const BYTES = "$bytes";

/** Where a render failed: `line` and `column` are 1-based, or null when nothing named them. */
export type PreviewError = {
  readonly file: string;
  readonly line: number | null;
  readonly column: number | null;
  readonly message: string;
};

/** The files a preview is about, for the page to show, with the home directory written as `~`.
 *  A module the user named shows where it lives: `folder` holds it, and `tsx` and `out` are its and the
 *  output's file names. A module in a workspace shows where its document came from instead, since the
 *  workspace's folder means nothing to the user: the .docx it was converted `from`, or its template. */
export type PreviewFiles =
  | { readonly kind: "module"; readonly folder: string; readonly tsx: string; readonly out: string }
  | { readonly kind: "converted"; readonly from: string }
  | { readonly kind: "new"; readonly template: string };

/** `version` counts renders. A failed render keeps the last good tree, so `tree` is null only while
 *  no render has succeeded, and then there is an error. `savedAt` is when the output was last written,
 *  in milliseconds since the epoch, or null before the first good render. */
export type PreviewState = { readonly version: number; readonly files: PreviewFiles; readonly savedAt: number | null } & (
  | { readonly tree: DocumentNode; readonly error: PreviewError | null }
  | { readonly tree: null; readonly error: PreviewError }
);

/** An agent that is busy: `working` on its own, or `blocked` until the person answers it. `kind` is
 *  what a blocked agent waits for ("permission", "question" or "auth"), `msg` its own one-line account. */
export type AgentStatus = {
  readonly state: "working" | "blocked";
  readonly app: string | null;
  readonly msg: string | null;
  readonly kind: string | null;
};

/** Parses the server's JSON. The preview server is its only writer, so the shape is trusted. */
export function decodeState(json: string): PreviewState {
  return JSON.parse(json, (_key, value: unknown) => (isEncodedBytes(value) ? decodeBase64(value[BYTES]) : value));
}

function isEncodedBytes(value: unknown): value is { [BYTES]: string } {
  return typeof value === "object" && value !== null && BYTES in value && typeof value[BYTES] === "string";
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
