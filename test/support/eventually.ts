import { setTimeout as sleep } from "node:timers/promises";

/** Runs `assertion` until it stops throwing, and throws its last error once `timeoutMs` has passed. */
export async function eventually(assertion: () => void, timeoutMs = 1000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      assertion();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await sleep(50);
    }
  }
}
