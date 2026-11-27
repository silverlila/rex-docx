/** What the agent beside the pane is doing, drawn as a pill at the foot of the preview. The pane watches
 *  that agent's program status in Rex (src/agent-status.ts) and calls `rexDocxAgent(status)` through
 *  the eval port each time it changes; null hides the pill. The pill takes no clicks, so it never
 *  gets in the way of selecting text under it. */

import { createRoot } from "react-dom/client";
import type { AgentStatus } from "./state.ts";

declare global {
  interface Window {
    rexDocxAgent: (status: AgentStatus | null) => void;
  }
}

const NAMES: Record<string, string> = { "claude-code": "Claude Code", codex: "Codex" };

const WAITING_FOR: Record<string, string> = {
  permission: "needs your approval",
  question: "has a question for you",
  auth: "needs you to sign in",
};

function AgentPill({ status }: { status: AgentStatus }) {
  const name = (status.app !== null ? NAMES[status.app] : undefined) ?? status.app ?? "The agent";
  const headline =
    status.state === "working" ? `${name} is working` : `${name} ${WAITING_FOR[status.kind ?? ""] ?? "is waiting for you"}`;
  return (
    <div className={`agent ${status.state}`} role="status">
      <span className="mark" aria-hidden="true" />
      <span className="headline">{headline}</span>
      {status.msg === null ? null : <span className="msg">{status.msg}</span>}
    </div>
  );
}

const container = document.createElement("div");
document.body.append(container);
const root = createRoot(container);

window.rexDocxAgent = (status) => {
  root.render(status === null ? null : <AgentPill status={status} />);
};
