const TIMEOUT_MS = 10_000;

export async function evaluateInPage({ port, expression }: { readonly port: number; readonly expression: string }): Promise<unknown> {
  let answer: unknown;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/`, { method: "POST", body: expression, signal: AbortSignal.timeout(TIMEOUT_MS) });
    answer = await response.json();
  } catch (error) {
    throw new Error(`the pane on port ${port}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  if (!isRecord(answer)) throw new Error(`unexpected answer from the pane: ${JSON.stringify(answer)}`);
  if (typeof answer.error === "string") throw new Error(`the page threw: ${answer.error}`);
  return answer.ok;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
