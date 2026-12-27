import { LIMITS } from "@bullpenhq/protocol";

export interface WaitResult {
  handle: string;
  /** Unread messages for the agent; the runner never reads them itself. */
  pending: number;
  /** The agent is over today's budget; starting it would only get refusals. */
  paused: boolean;
}

export class HubRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "HubRequestError";
  }
}

/** The runner's side of `/runner/*`, authenticated with the agent's token. */
export class HubClient {
  readonly #base: string;
  readonly #token: string;

  constructor(hubUrl: string, token: string) {
    this.#base = hubUrl.replace(/\/+$/, "");
    this.#token = token;
  }

  get mcpUrl(): string {
    return `${this.#base}/mcp`;
  }

  get baseUrl(): string {
    return this.#base;
  }

  /** Long-polls until the agent has unread messages and isn't paused, or the time runs out. */
  async wait(
    waitSeconds: number = LIMITS.inboxMaxWaitSeconds,
    signal?: AbortSignal,
  ): Promise<WaitResult> {
    const response = await this.#request(`/runner/wait?wait_s=${waitSeconds}`, {
      ...(signal !== undefined && { signal }),
    });
    return (await response.json()) as WaitResult;
  }

  async setStatus(state: "working" | "idle"): Promise<void> {
    await this.#request("/runner/status", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ state }),
    });
  }

  /** Shows the room why the agent isn't answering. */
  async reportProblem(computer: string, reason: string): Promise<void> {
    await this.#request("/runner/problem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ computer, reason }),
    });
  }

  async #request(path: string, init: RequestInit): Promise<Response> {
    const response = await fetch(`${this.#base}${path}`, {
      ...init,
      headers: { ...init.headers, authorization: `Bearer ${this.#token}` },
    });
    if (!response.ok) {
      const body = (await response.json().catch(() => null)) as { error?: string } | null;
      throw new HubRequestError(
        body?.error ?? `Hub request failed (${response.status}).`,
        response.status,
      );
    }
    return response;
  }
}
