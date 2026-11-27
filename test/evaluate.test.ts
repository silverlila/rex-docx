import { afterEach, describe, expect, it } from "bun:test";
import { panesDirectory, recordPane } from "../src/registry.ts";
import { rexDocx, tempDirectory } from "./support/files.ts";
import { paneEntry } from "./support/panes.ts";


type Answer = { readonly ok: unknown } | { readonly error: string };

const servers: Bun.Server<undefined>[] = [];

afterEach(() => {
  for (const server of servers.splice(0)) server.stop(true);
});

function standInPane(answer: (expression: string) => Answer): Bun.Server<undefined> {
  return Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => Response.json(answer(await request.text())),
  });
}

function portOf(server: Bun.Server<undefined>): number {
  if (server.port === undefined) throw new Error("the stand-in pane has no port");
  return server.port;
}

function serving(answer: (expression: string) => Answer): number {
  const server = standInPane(answer);
  servers.push(server);
  return portOf(server);
}

async function evaluate(expression: string, port: number): Promise<{ code: number; stdout: string; stderr: string }> {
  const state = tempDirectory();
  const rex = { session: "session:test", block: "block:stand-in" };
  recordPane(panesDirectory({ XDG_STATE_HOME: state }), paneEntry("/docs/resume.tsx", { evalPort: port, rex }));
  return rexDocx(["eval", expression, "-b", "block:stand-in"], state, { XDG_STATE_HOME: state });
}

describe("evaluating in a pane's page", () => {
  it("returns the value the page gave the expression", async () => {
    const port = serving((expression) => ({ ok: { evaluated: expression, pages: [1, 2] } }));

    const result = await evaluate("document.title", port);

    expect(result).toEqual({
      code: 0,
      stdout: '{\n  "evaluated": "document.title",\n  "pages": [\n    1,\n    2\n  ]\n}\n',
      stderr: "",
    });
  });

  it("throws what the page threw, with the page's message", async () => {
    const port = serving(() => ({ error: "ReferenceError: Can't find variable: nope" }));

    const result = await evaluate("nope", port);

    expect(result).toEqual({ code: 1, stdout: "", stderr: "rex-docx: the page threw: ReferenceError: Can't find variable: nope\n" });
  });

  it("fails naming the port when no pane listens there", async () => {
    const server = standInPane(() => ({ ok: null }));
    const port = portOf(server);
    await server.stop(true);

    const result = await evaluate("1", port);

    expect(result.stderr).toStartWith(`rex-docx: the pane on port ${port}: `);
    expect(result.code).toBe(1);
  });
});
