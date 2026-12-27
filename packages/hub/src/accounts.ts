import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";

/**
 * Lets people sign in with an account instead of the owner link. With one configured, a hub
 * serves many people: each account gets a room of its own that no other account can reach.
 */
export interface AccountProvider {
  /** Public; the web UI needs it to show the sign-in form. */
  readonly clerkKey: string;
  /** The account a session token belongs to, or null when the token isn't valid. */
  verify(token: string): Promise<string | null>;
}

const USER_ID = /^user_[A-Za-z0-9]{1,64}$/;

/** The domain a Clerk publishable key names: `pk_test_` or `pk_live_`, then base64 of `domain$`. */
export function clerkDomain(publishableKey: string): string | null {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey)?.[1];
  if (encoded === undefined) return null;
  const decoded = Buffer.from(encoded, "base64").toString("utf8");
  return /^([a-z0-9-]+(?:\.[a-z0-9-]+)+)\$$/.exec(decoded)?.[1] ?? null;
}

/** Verifies Clerk session tokens with the instance's public keys; no Clerk secret is needed. */
export function clerkAccounts(options: {
  publishableKey: string;
  /** Origins people sign in from. Tokens issued to any other site are refused. */
  origins: () => readonly string[];
  /** Replaces fetching the instance's keys, in tests. */
  keys?: JWTVerifyGetKey;
}): AccountProvider {
  const domain = clerkDomain(options.publishableKey);
  if (domain === null)
    throw new Error("That is not a Clerk publishable key (pk_test_… or pk_live_…).");
  const issuer = `https://${domain}`;
  const keys = options.keys ?? createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  return {
    clerkKey: options.publishableKey,
    async verify(token) {
      try {
        const { payload } = await jwtVerify(token, keys, {
          issuer,
          algorithms: ["RS256"],
          requiredClaims: ["exp", "sub", "azp"],
          clockTolerance: 5,
        });
        if (typeof payload.azp !== "string" || !options.origins().includes(payload.azp))
          return null;
        if (payload.sts === "pending") return null;
        return payload.sub !== undefined && USER_ID.test(payload.sub) ? payload.sub : null;
      } catch (error) {
        // A bad token is the caller's problem; failing to fetch the keys is not.
        const code = (error as { code?: unknown }).code;
        if (typeof code === "string" && /^ERR_(JWT|JWS|JOSE|JWKS_NO_MATCHING_KEY)/.test(code)) {
          return null;
        }
        throw error;
      }
    },
  };
}

/** Bounds what one account can ask of a shared hub: requests per minute, its agents included. */
export class RateLimit {
  readonly #counts = new Map<string, number>();
  #window = 0;

  constructor(
    private readonly perMinute: number,
    private readonly now: () => number = Date.now,
  ) {}

  allow(key: string): boolean {
    const window = Math.floor(this.now() / 60_000);
    if (window !== this.#window) {
      this.#window = window;
      this.#counts.clear();
    }
    const count = (this.#counts.get(key) ?? 0) + 1;
    this.#counts.set(key, count);
    return count <= this.perMinute;
  }
}
