import type { HubEvent } from "@bullpenhq/protocol";

type Listener = (event: HubEvent) => void;

/**
 * In-process fan-out of hub events. Every state change is published here after it is
 * committed, and UIs and long-polling agents subscribe to it.
 */
export class EventBus {
  readonly #listeners = new Set<Listener>();

  publish(event: HubEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (error) {
        // A failing subscriber must never break the publisher or other subscribers.
        console.error("[bullpen] event listener failed", error);
      }
    }
  }

  subscribe(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Resolves `true` when an event matching `predicate` is published, or `false` when the
   * timeout elapses or the signal aborts, whichever comes first.
   */
  waitFor(
    predicate: (event: HubEvent) => boolean,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<boolean> {
    return new Promise((resolve) => {
      if (signal?.aborted) {
        resolve(false);
        return;
      }
      const finish = (matched: boolean) => {
        clearTimeout(timer);
        unsubscribe();
        signal?.removeEventListener("abort", onAbort);
        resolve(matched);
      };
      const onAbort = () => finish(false);
      const timer = setTimeout(() => finish(false), timeoutMs);
      const unsubscribe = this.subscribe((event) => {
        if (predicate(event)) finish(true);
      });
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}
