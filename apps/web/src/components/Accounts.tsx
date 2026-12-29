import { ClerkFailed, ClerkProvider, SignIn, SignUp, UserButton, useAuth } from "@clerk/react";
import { type ReactNode, useEffect, useRef } from "react";
import { warmupScene } from "../lib/lamps.ts";
import { pendingCode } from "../lib/pair.ts";
import { useDark } from "../lib/theme.ts";
import { useBullpen } from "../store.ts";
import { LampBoard } from "./LampBoard.tsx";
import { ThemeToggle } from "./Theme.tsx";
import { Wordmark } from "./Wordmark.tsx";

/** Clerk's forms in the room's colors. */
const appearance = (dark: boolean) => ({
  variables: {
    borderRadius: "8px",
    fontFamily: "inherit",
    colorBackground: dark ? "#1c1c1c" : "#ffffff",
    colorForeground: dark ? "#ededed" : "#171717",
    colorMutedForeground: dark ? "#a3a3a3" : "#666666",
    colorPrimary: dark ? "#ededed" : "#171717",
    colorPrimaryForeground: dark ? "#141414" : "#ffffff",
    colorInput: dark ? "#141414" : "#ffffff",
    colorInputForeground: dark ? "#ededed" : "#171717",
    colorNeutral: dark ? "#ffffff" : "#000000",
  },
});

interface Props {
  clerkKey: string;
  loading: ReactNode;
  /** For people who turn out not to be signed in. */
  landing: ReactNode;
  children: ReactNode;
}

/** Shows the room to people who are signed in, and ways to sign in to everyone else. */
export default function Accounts({ clerkKey, ...gate }: Props) {
  const dark = useDark();
  return (
    <ClerkProvider
      publishableKey={clerkKey}
      appearance={appearance(dark)}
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
    <div className="grid min-h-full lg:grid-cols-[1fr_34rem]">
      <div className="hidden flex-col justify-between border-line border-r bg-side p-10 lg:flex">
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
      <div className="relative flex flex-col items-center justify-center gap-8 p-6">
        <ThemeToggle className="absolute top-4 right-4" />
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
