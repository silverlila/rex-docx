import type { DocumentNode } from "@react-docx/core";

export const BYTES = "$bytes";

export type PreviewError = {
  readonly file: string;
  readonly line: number | null;
  readonly column: number | null;
  readonly message: string;
};

export type PreviewFiles =
  | { readonly kind: "module"; readonly folder: string; readonly tsx: string; readonly out: string }
  | { readonly kind: "converted"; readonly from: string }
  | { readonly kind: "new"; readonly template: string };

export type SaveState =
  | { readonly kind: "unsaved" }
  | { readonly kind: "saved"; readonly to: string; readonly at: number }
  | { readonly kind: "edited"; readonly to: string; readonly at: number };

export type PreviewState = {
  readonly version: number;
  readonly files: PreviewFiles;
  readonly savedAt: number | null;
  readonly save: SaveState | null;
} & (
  | { readonly tree: DocumentNode; readonly error: PreviewError | null }
  | { readonly tree: null; readonly error: PreviewError }
);

export type AgentStatus = {
  readonly state: "working" | "blocked";
  readonly app: string | null;
  readonly msg: string | null;
  readonly kind: string | null;
};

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
