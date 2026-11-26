/** Evaluating JavaScript in a Ladybird page through its DevTools server, ported from rex-browser. The server
 *  speaks part of the Firefox Remote Debugging Protocol: packets are `<length>:<json>` over TCP, and the
 *  console actor that runs scripts is reached through listTabs → getWatcher → watchTargets(frame). */

import { connect } from "node:net";

const TIMEOUT_MS = 10_000;

type Packet = Readonly<Record<string, unknown>>;

/** The expression's value, passed through JSON. Throws what the page threw, with the page's message. */
export async function evaluateInPage({ port, expression }: { readonly port: number; readonly expression: string }): Promise<unknown> {
  const socket = connect({ host: "127.0.0.1", port });
  socket.setTimeout(TIMEOUT_MS, () => {
    socket.destroy(new Error(`no answer within ${TIMEOUT_MS / 1000}s; the expression may have a syntax error`));
  });
  try {
    const stream = packets(socket);
    const devtools = { stream, send: (to: string, type: string, fields: object = {}) => send(socket, { to, type, ...fields }) };
    await next(stream); // the server's greeting
    devtools.send(await consoleActor(devtools), "evaluateJSAsync", { text: guarded(expression) });
    const result = await until(stream, (packet) => packet.type === "evaluationResult");
    const answer: unknown = JSON.parse(await longString(devtools, result.result));
    if (!isRecord(answer)) throw new Error(`unexpected answer from the page: ${JSON.stringify(answer)}`);
    if (typeof answer.error === "string") throw new Error(`the page threw: ${answer.error}`);
    return answer.ok;
  } catch (error) {
    throw new Error(`DevTools on port ${port}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally {
    socket.destroy();
  }
}

type DevTools = {
  readonly stream: AsyncGenerator<Packet>;
  readonly send: (to: string, type: string, fields?: object) => void;
};

async function consoleActor(devtools: DevTools): Promise<string> {
  const { tabs } = await request(devtools, "root", "listTabs");
  if (!Array.isArray(tabs) || tabs.length === 0) throw new Error("the browser has no tab");
  const watcher = await request(devtools, stringField(tabs[0], "actor"), "getWatcher");
  devtools.send(stringField(watcher, "actor"), "watchTargets", { targetType: "frame" });
  const available = await until(devtools.stream, (packet) => packet.type === "target-available-form");
  return stringField(available.target, "consoleActor");
}

/** Ladybird sends nothing back for a script that throws, so the script catches its own errors. */
function guarded(expression: string): string {
  return `(() => { try { return JSON.stringify({ ok: (\n${expression}\n) }); } catch (e) { return JSON.stringify({ error: String(e) }); } })()`;
}

/** A string result, which arrives as a longString grip when it is long. */
async function longString(devtools: DevTools, grip: unknown): Promise<string> {
  if (typeof grip === "string") return grip;
  if (isRecord(grip) && grip.type === "longString" && typeof grip.length === "number") {
    const reply = await request(devtools, stringField(grip, "actor"), "substring", { start: 0, end: grip.length });
    if (typeof reply.substring === "string") return reply.substring;
  }
  throw new Error(`unexpected result from the page: ${JSON.stringify(grip)}`);
}

async function request(devtools: DevTools, to: string, type: string, fields: object = {}): Promise<Packet> {
  devtools.send(to, type, fields);
  return until(devtools.stream, (packet) => packet.from === to);
}

async function until(stream: AsyncGenerator<Packet>, matches: (packet: Packet) => boolean): Promise<Packet> {
  for (;;) {
    const packet = await next(stream);
    if ("error" in packet) throw new Error(`${String(packet.error)}: ${String(packet.message ?? "")}`);
    if (matches(packet)) return packet;
  }
}

async function next(stream: AsyncGenerator<Packet>): Promise<Packet> {
  const { value, done } = await stream.next();
  if (done === true) throw new Error("the connection closed");
  return value;
}

function send(socket: NodeJS.WritableStream, packet: object): void {
  const body = Buffer.from(JSON.stringify(packet));
  socket.write(Buffer.concat([Buffer.from(`${body.length}:`), body]));
}

/** The packets arriving on the socket, however its chunks split them. */
async function* packets(socket: AsyncIterable<Buffer>): AsyncGenerator<Packet> {
  let buffer = Buffer.alloc(0);
  for await (const chunk of socket) {
    buffer = Buffer.concat([buffer, chunk]);
    for (;;) {
      const colon = buffer.indexOf(":");
      if (colon === -1) break;
      const prefix = buffer.subarray(0, colon).toString();
      if (!/^\d+$/.test(prefix)) throw new Error(`malformed packet length ${JSON.stringify(prefix)}`);
      const end = colon + 1 + Number(prefix);
      if (buffer.length < end) break;
      const packet: unknown = JSON.parse(buffer.subarray(colon + 1, end).toString());
      if (!isRecord(packet)) throw new Error(`a packet is not an object: ${JSON.stringify(packet)}`);
      yield packet;
      buffer = buffer.subarray(end);
    }
  }
}

function stringField(value: unknown, key: string): string {
  const field = isRecord(value) ? value[key] : undefined;
  if (typeof field !== "string") throw new Error(`expected a string \`${key}\` in ${JSON.stringify(value)}`);
  return field;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
