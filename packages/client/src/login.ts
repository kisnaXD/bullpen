import type { LoginRequest } from "./api.ts";

/** Signing in didn't work, with a message for the person. */
export class LoginError extends Error {}

export interface SignInOptions {
  url: string;
  app: LoginRequest["app"];
  /** What the approval page calls this computer. */
  computer: string;
  /** Called once with the code to compare and the page that approves it. */
  onCode: (code: string, page: string) => void;
  signal?: AbortSignal;
  fetch?: typeof fetch;
  pollMs?: number;
}

/** Asks a hosted hub for a token of our own; its owner approves the code in the browser. */
export async function requestLogin(options: SignInOptions): Promise<string> {
  const { url, app, computer, onCode, signal, pollMs = 2000 } = options;
  const send = options.fetch ?? fetch;
  const post = async (path: string, body: unknown) => {
    const response = await send(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])]),
    });
    const reply = (await response.json().catch(() => null)) as { error?: string } | null;
    return { status: response.status, reply };
  };

  let started: Awaited<ReturnType<typeof post>>;
  try {
    started = await post("/runner/login", { computer, app });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new LoginError(`Can't reach ${url}. Check the address and your connection.`);
  }
  if (started.status !== 201 || started.reply === null) {
    // A hub from before `bullpen login` asks for a token here.
    const old = started.status === 401 || started.status === 404;
    throw new LoginError(
      (old ? undefined : started.reply?.error) ??
        `${url} doesn't support signing in from here. Is it a Bullpen hub, and up to date?`,
    );
  }
  const { code, secret, expiresInSeconds } = started.reply as unknown as {
    code: string;
    secret: string;
    expiresInSeconds: number;
  };
  onCode(code, `${url}/?login=${code}`);

  const deadline = Date.now() + expiresInSeconds * 1000;
  while (Date.now() < deadline) {
    await sleep(pollMs, signal);
    let polled: Awaited<ReturnType<typeof post>>;
    try {
      polled = await post("/runner/login/collect", { secret });
    } catch (error) {
      if (signal?.aborted) throw error;
      // A dropped connection; the code is still good.
      continue;
    }
    if (polled.status >= 500 || polled.status === 429) continue;
    if (polled.status !== 200) throw new LoginError(polled.reply?.error ?? "Signing in failed.");
    const { answer } = polled.reply as { answer: { token: string | null } | null };
    if (answer === null) continue;
    if (answer.token === null) throw new LoginError("Not approved. You aren't signed in.");
    return answer.token;
  }
  throw new LoginError("Nobody approved this in time. Try again.");
}

/** Rejects when `signal` aborts. */
function sleep(ms: number, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}
