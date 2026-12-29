import { createClient, HOSTED_URL, UnauthorizedError } from "@bullpenhq/client";
import { Box, Text, useApp, useInput } from "ink";
import { useCallback, useEffect, useRef, useState } from "react";
import { LOCAL_ROOM } from "../args.ts";
import { resolveDataDir } from "../commands.ts";
import type { ConnectContext } from "../connect.ts";
import { type LocalHub, openLocalHub } from "../local-hub.ts";
import { forgetLogin, readLogins, rememberRoom, saveLogin, signIn, signOut } from "../logins.ts";
import { openBrowser } from "../open-browser.ts";
import { findHub, type HubSession, ownerLink } from "../session.ts";
import { Chat, type ChatProps } from "./Chat.tsx";
import { RoomFeed } from "./room.ts";
import { ACCENT } from "./theme.ts";

type Screen =
  | { at: "pick"; error?: string }
  | { at: "opening"; what: string }
  | { at: "code"; code: string; page: string }
  | ({ at: "chat" } & Pick<ChatProps, "feed" | "place" | "url" | "hosted" | "openPage">);

interface Props {
  /** A hosted room's address, `LOCAL_ROOM`, or undefined to ask. */
  room: string | undefined;
  context: ConnectContext;
}

/** Finds a room to talk in, signing in or starting a hub if needed, and shows it. */
export function App({ room, context }: Props) {
  const { home, version } = context;
  const { exit } = useApp();
  const [screen, setScreen] = useState<Screen>({ at: "pick" });
  const hub = useRef<LocalHub | null>(null);
  const cancel = useRef<AbortController | null>(null);

  const localSession = useCallback(async (): Promise<HubSession> => {
    if (hub.current !== null) return hub.current.session;
    const found = await findHub(resolveDataDir(undefined));
    if (found.state === "running") return found.session;
    setScreen({ at: "opening", what: "Starting your room on this computer" });
    hub.current = await openLocalHub(LOCAL_HUB, { version, onError: () => {} });
    return hub.current.session;
  }, [version]);

  const open = useCallback(
    async (target: string) => {
      cancel.current?.abort();
      const controller = new AbortController();
      cancel.current = controller;
      const show = (next: Screen) => {
        if (!controller.signal.aborted) setScreen(next);
      };
      const enter = async (url: string, token: string, rest: { place: string; page: string }) => {
        const feed = await RoomFeed.open(createClient({ baseUrl: url, credential: token }));
        if (controller.signal.aborted) return feed.close();
        rememberRoom(home, target);
        setScreen({
          at: "chat",
          feed,
          url,
          place: rest.place,
          hosted: target !== LOCAL_ROOM,
          openPage: () => (context.openBrowser ?? openBrowser)(rest.page),
        });
      };
      try {
        if (target === LOCAL_ROOM) {
          show({ at: "opening", what: "Opening your room" });
          const session = await localSession();
          const place = "On this computer";
          return await enter(session.url, session.ownerToken, { place, page: ownerLink(session) });
        }
        const place = new URL(target).host;
        const saved = readLogins(home).logins.find((login) => login.url === target);
        if (saved !== undefined) {
          show({ at: "opening", what: `Opening ${place}` });
          try {
            return await enter(target, saved.token, { place, page: target });
          } catch (error) {
            if (!(error instanceof UnauthorizedError)) throw error;
            // Signed out from the browser: ask again.
            forgetLogin(home, target);
          }
        }
        show({ at: "opening", what: `Signing in to ${place}` });
        const token = await signIn({
          url: target,
          signal: controller.signal,
          onCode: (code, page) => {
            show({ at: "code", code, page });
            (context.openBrowser ?? openBrowser)(page);
          },
        });
        saveLogin(home, target, token);
        await enter(target, token, { place, page: target });
      } catch (error) {
        show({ at: "pick", error: error instanceof Error ? error.message : String(error) });
      }
    },
    [context, home, localSession],
  );

  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const target = room ?? readLogins(home).last;
    if (target !== null) void open(target);
  }, [home, open, room]);

  const leave = async () => {
    cancel.current?.abort();
    if (screen.at === "chat") screen.feed.close();
    setScreen({ at: "opening", what: hub.current === null ? "Leaving" : "Closing your room" });
    await hub.current?.close();
    exit();
  };
  const backToRooms = () => {
    cancel.current?.abort();
    if (screen.at === "chat") screen.feed.close();
    setScreen({ at: "pick" });
  };

  if (screen.at === "chat") {
    const { at: _, ...chat } = screen;
    return (
      <Chat
        {...chat}
        version={version}
        context={context}
        onLeave={(to) => {
          if (to === "exit") return void leave();
          backToRooms();
          if (to === "logout") void signOut(home, chat.url);
        }}
      />
    );
  }
  if (screen.at === "pick") {
    return (
      <Picker home={home} error={screen.error} onPick={(id) => void open(id)} onExit={leave} />
    );
  }
  return <Wait screen={screen} onCancel={backToRooms} onExit={() => void leave()} />;
}

const LOCAL_HUB = {
  port: undefined,
  dataDir: undefined,
  memory: false,
  handle: undefined,
  backup: true,
  uiUrl: undefined,
  allowHosts: [],
  clerkKey: undefined,
  appUrls: [],
};

function Picker(props: {
  home: string;
  error: string | undefined;
  onPick: (room: string) => void;
  onExit: () => void;
}) {
  const { home, error, onPick, onExit } = props;
  const [index, setIndex] = useState(0);
  const saved = readLogins(home).logins.map(({ url }) => url);
  const rooms = [
    ...saved.map((url) => ({ id: url, label: new URL(url).host, help: "Signed in" })),
    {
      id: LOCAL_ROOM,
      label: "On this computer",
      help: "No account. Everything stays here; it closes when you leave",
    },
    ...(saved.includes(HOSTED_URL)
      ? []
      : [{ id: HOSTED_URL, label: "Sign in", help: "Your hosted room, from any computer" }]),
  ];
  useInput((input, key) => {
    if (key.escape || (key.ctrl && input === "c")) onExit();
    else if (key.upArrow) setIndex((index + rooms.length - 1) % rooms.length);
    else if (key.downArrow) setIndex((index + 1) % rooms.length);
    else if (key.return) onPick(rooms[index]?.id ?? LOCAL_ROOM);
    else if (/^\d$/.test(input) && rooms[Number(input) - 1] !== undefined) {
      onPick(rooms[Number(input) - 1]?.id ?? LOCAL_ROOM);
    }
  });
  const width = Math.max(...rooms.map((room) => room.label.length)) + 3;
  return (
    <Box flexDirection="column" marginY={1} paddingX={1}>
      <Text bold color={ACCENT}>
        Which room?
      </Text>
      {error === undefined ? null : <Text color="red">{error}</Text>}
      <Box flexDirection="column" marginY={1}>
        {rooms.map((room, i) => (
          <Text key={room.id} {...(i === index && { color: ACCENT })}>
            {i === index ? "❯" : " "} {i + 1}. {room.label.padEnd(width)}
            <Text dimColor>{room.help}</Text>
          </Text>
        ))}
      </Box>
      <Text dimColor>↑↓ and Enter · Esc to leave</Text>
    </Box>
  );
}

function Wait(props: {
  screen: Extract<Screen, { at: "opening" | "code" }>;
  onCancel: () => void;
  onExit: () => void;
}) {
  const { screen, onCancel, onExit } = props;
  useInput((input, key) => {
    if (key.ctrl && input === "c") onExit();
    else if (key.escape && screen.at === "code") onCancel();
  });
  if (screen.at === "opening") {
    return (
      <Box marginY={1} paddingX={1}>
        <Text dimColor>{screen.what}…</Text>
      </Box>
    );
  }
  return (
    <Box flexDirection="column" marginY={1} paddingX={1}>
      <Text>Approve this terminal in your browser. The code there must be</Text>
      <Box marginY={1} paddingLeft={2}>
        <Text bold color={ACCENT}>
          {screen.code}
        </Text>
      </Box>
      <Text dimColor>No browser opened? Go to {screen.page}</Text>
      <Text dimColor>Waiting for you… Esc to cancel</Text>
    </Box>
  );
}
