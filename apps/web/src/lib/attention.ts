import {
  type Approval,
  HUB_AUTHOR,
  type HubEvent,
  type Message,
  needsAttention,
  type Participant,
} from "@bullpenhq/protocol";

/** Something an agent wants from you, worth telling you about while you look elsewhere. */
export interface Alert {
  /** Stable per thing: a second alert with the same key replaces the first notification. */
  key: string;
  title: string;
  body: string;
  target: { kind: "message"; seq: number; thread: number | null } | { kind: "approvals" };
}

/** The slice of the room an alert is judged against, as it was before the event applied. */
export interface AttentionView {
  me: Participant | null;
  participants: readonly Participant[];
  messages: readonly Message[];
  approvals: readonly Approval[];
}

/**
 * Turns a hub event into an alert, or null when it does not need you. Must see the room as it
 * was before the event: a message or approval already there is a replay, not news.
 */
export function alertFor(event: HubEvent, view: AttentionView): Alert | null {
  const me = view.me?.handle;
  if (me === undefined) return null;

  if (event.type === "approval.changed") {
    const { approval } = event;
    if (approval.status !== "pending" || view.approvals.some((a) => a.id === approval.id)) {
      return null;
    }
    return {
      key: `approval:${approval.id}`,
      title: `${nameOf(approval.requester, view)} needs approval`,
      body: approval.action,
      target: { kind: "approvals" },
    };
  }

  if (event.type !== "message.posted") return null;
  const { message } = event;
  if (view.messages.some((m) => m.seq === message.seq)) return null;
  const threadAuthors = new Map(
    view.messages.filter((m) => m.thread === null).map((m) => [m.seq, m.author]),
  );
  if (!needsAttention(message, me, { threadAuthors })) return null;

  const name = nameOf(message.author, view);
  const title =
    message.author === HUB_AUTHOR
      ? "Bullpen"
      : message.kind === "question"
        ? `${name} asks`
        : message.thread !== null && threadAuthors.get(message.thread) === me
          ? `${name} replied`
          : `${name} wrote to you`;
  return {
    key: `message:${message.seq}`,
    title,
    body: message.summary,
    target: { kind: "message", seq: message.seq, thread: message.thread },
  };
}

function nameOf(handle: string, view: AttentionView): string {
  return view.participants.find((p) => p.handle === handle)?.displayName ?? handle;
}

const PREFERENCE_KEY = "bullpen.notify";

export type NotifyState = "on" | "off" | "blocked" | "unsupported";

/** Whether desktop notifications will show: wanted by you and allowed by the browser. */
export function notifyState(): NotifyState {
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const wanted = localStorage.getItem(PREFERENCE_KEY) === "on";
  return wanted && Notification.permission === "granted" ? "on" : "off";
}

/**
 * Turns desktop notifications on or off. Turning them on is the only place Bullpen asks the
 * browser for permission, so the prompt always follows a click.
 */
export async function setNotify(on: boolean): Promise<NotifyState> {
  if (!on) {
    localStorage.removeItem(PREFERENCE_KEY);
    return notifyState();
  }
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "default") await Notification.requestPermission();
  if (Notification.permission === "granted") localStorage.setItem(PREFERENCE_KEY, "on");
  return notifyState();
}

const ICON = "/favicon.svg";
/** A red dot over the top-right corner of the 32×32 icon. */
const BADGE = '<circle cx="25" cy="7" r="6.5" fill="#ef4444" stroke="#fff" stroke-width="1.5"/>';

/**
 * While the tab is in the background, counts alerts in the title ("(2) Bullpen"), puts a dot on
 * the favicon and, when you turned them on, shows desktop notifications. All of it clears the
 * moment you come back.
 */
export class Attention {
  private unseen = 0;
  private baseTitle = "";
  private badgeHref: string | null = null;
  private readonly shown = new Map<string, Notification>();
  private listening = false;

  constructor(private readonly open: (target: Alert["target"]) => void) {}

  /** Records an alert: always counted while you are away, notified when enabled. */
  notify(alert: Alert): void {
    this.listen();
    if (!away()) return;
    this.unseen += 1;
    if (this.unseen === 1) this.baseTitle = document.title;
    document.title = `(${this.unseen}) ${this.baseTitle}`;
    void this.badge(true);
    if (notifyState() === "on") this.show(alert);
  }

  private show(alert: Alert): void {
    try {
      this.shown.get(alert.key)?.close();
      const notification = new Notification(alert.title, {
        body: alert.body,
        tag: alert.key,
        icon: ICON,
      });
      notification.onclick = () => {
        window.focus();
        this.clear();
        this.open(alert.target);
      };
      notification.onclose = () => {
        if (this.shown.get(alert.key) === notification) this.shown.delete(alert.key);
      };
      this.shown.set(alert.key, notification);
    } catch {
      // Some browsers (Android Chrome) only notify from a service worker. The title still counts.
    }
  }

  private readonly clear = (): void => {
    if (away()) return;
    for (const notification of this.shown.values()) notification.close();
    this.shown.clear();
    if (this.unseen === 0) return;
    this.unseen = 0;
    document.title = this.baseTitle;
    void this.badge(false);
  };

  private listen(): void {
    if (this.listening) return;
    this.listening = true;
    document.addEventListener("visibilitychange", this.clear);
    window.addEventListener("focus", this.clear);
  }

  private async badge(on: boolean): Promise<void> {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (link === null) return;
    if (!on) {
      link.href = ICON;
      return;
    }
    try {
      if (this.badgeHref === null) {
        const svg = await fetch(ICON).then((response) => response.text());
        this.badgeHref = `data:image/svg+xml,${encodeURIComponent(svg.replace("</svg>", `${BADGE}</svg>`))}`;
      }
      // You may have come back while the icon loaded.
      if (this.unseen > 0) link.href = this.badgeHref;
    } catch {
      // No dot then; the title still counts.
    }
  }
}

function away(): boolean {
  return document.hidden || !document.hasFocus();
}
