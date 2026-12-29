export {
  bearer,
  type Client,
  type ClientOptions,
  type Credential,
  createClient,
  type Device,
  type EventStreamOptions,
  type LoginRequest,
  type NewTask,
  type PairingApp,
  type PairingChoice,
  type PairingRequest,
  type RoomSnapshot,
  type TaskAction,
  UnauthorizedError,
} from "./api.ts";
export type { DesktopBridge, DesktopRoom } from "./desktop.ts";
export { HOSTED_URL } from "./hosted.ts";
export { LoginError, requestLogin, type SignInOptions } from "./login.ts";
export { PAIRING_APPS, suggestAgent } from "./pairing.ts";
export { applyEvent, type RoomState, roomState } from "./room.ts";
