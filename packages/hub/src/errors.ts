/**
 * An error caused by the caller's input, safe to show to the caller verbatim.
 * Agents read these messages, so they say what to do differently.
 */
export class HubError extends Error {
  constructor(
    readonly code: "not_found" | "conflict" | "invalid" | "limited",
    message: string,
  ) {
    super(message);
    this.name = "HubError";
  }
}
