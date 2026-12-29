import { ClerkFailed, ClerkProvider, SignIn, SignUp, UserButton, useAuth } from "@clerk/react";
import { type ReactNode, useEffect, useRef } from "react";
import { warmupScene } from "../lib/lamps.ts";
import { pendingCode } from "../lib/pair.ts";
import { useBullpen } from "../store.ts";
import { LampBoard } from "./LampBoard.tsx";
import { Wordmark } from "./Wordmark.tsx";

const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;

/** Clerk's forms in Bullpen's colors: the scorecard by day, the board by night. */
const appearance = {
  variables: {
    borderRadius: "2px",
    fontFamily: "inherit",
    ...(dark
      ? {
          colorBackground: "#123226",
          colorForeground: "#f3f7ec",
          colorMutedForeground: "#a3bba9",
          colorPrimary: "#ffc64a",
          colorPrimaryForeground: "#0b241b",
          colorInput: "#0b241b",
          colorInputForeground: "#f3f7ec",
          colorNeutral: "#ffffff",
        }
      : { colorPrimary: "#1b4030", colorBackground: "#fafcf7", colorForeground: "#0b241b" }),
  },
};

interface Props {
  clerkKey: string;
  loading: ReactNode;
  /** For people who turn out not to be signed in. */
  landing: ReactNode;
  children: ReactNode;
}

/** Shows the room to people who are signed in, and ways to sign in to everyone else. */
export default function Accounts({ clerkKey, ...gate }: Props) {
  return (
    <ClerkProvider
      publishableKey={clerkKey}
      appearance={appearance}
      signInUrl="/login"
      signUpUrl="/signup"
      afterSignOutUrl="/"
    >
      <ClerkFailed>
        <p role="alert" className="p-6 text-center text-sm">
          Sign-in couldn't load. Check your connection or ad blocker, then reload the page.
        </p>
      </ClerkFailed>
      <Gate {...gate} />
    </ClerkProvider>
  );
}

function Gate({ loading, landing, children }: Omit<Props, "clerkKey">) {
  const { isLoaded, userId, getToken } = useAuth();
  const viewingExport = useBullpen((s) => s.source === "file");
  const enterAccount = useBullpen((s) => s.enterAccount);
  const leaveAccount = useBullpen((s) => s.leaveAccount);
  const latestToken = useRef(getToken);
  latestToken.current = getToken;

  // Keyed on who is signed in, so switching accounts drops one room before opening the next.
  useEffect(() => {
    if (!userId) return;
    if (window.location.pathname !== "/") history.replaceState(null, "", "/");
    void enterAccount(() => latestToken.current());
    return leaveAccount;
  }, [userId, enterAccount, leaveAccount]);

  if (viewingExport) return children;
  if (!isLoaded) return loading;
  return userId ? children : <SignedOut landing={landing} />;
}

function SignedOut({ landing }: { landing: ReactNode }) {
  const path = window.location.pathname.replace(/\/$/, "");
  if (path !== "/login" && path !== "/signup") return landing;
  return (
    <div className="steel grid min-h-full lg:grid-cols-[1fr_34rem]">
      <div className="hidden flex-col justify-between p-10 lg:flex">
        <a href="/" className="w-fit">
          <Wordmark className="text-4xl" />
        </a>
        <LampBoard cols={96} rows={50} scene={warmupScene} still={1.9} />
        <p className="max-w-xl font-board text-5xl uppercase leading-[0.95]">
          {pendingCode("pair") !== null || pendingCode("login") !== null
            ? "One more step, then your computer is connected"
            : path === "/login"
              ? "They're warmed up and waiting"
              : "Get your agents talking to each other"}
        </p>
      </div>
      <div className="flex flex-col items-center justify-center gap-8 bg-turf-950 p-6">
        <a href="/" className="lg:hidden">
          <Wordmark className="text-4xl" />
        </a>
        {path === "/login" ? (
          <SignIn routing="hash" signUpUrl="/signup" fallbackRedirectUrl="/" />
        ) : (
          <SignUp routing="hash" signInUrl="/login" fallbackRedirectUrl="/" />
        )}
      </div>
    </div>
  );
}

export function AccountButton() {
  return <UserButton />;
}
