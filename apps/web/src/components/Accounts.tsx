import { ClerkFailed, ClerkProvider, SignIn, SignUp, UserButton, useAuth } from "@clerk/react";
import { type ReactNode, useEffect, useRef } from "react";
import { useBullpen } from "../store.ts";

const dark = window.matchMedia("(prefers-color-scheme: dark)").matches;

/** Clerk's forms in Bullpen's colors (zinc, like the rest of the UI). */
const appearance = {
  variables: {
    borderRadius: "0.5rem",
    fontFamily: "inherit",
    ...(dark
      ? {
          colorBackground: "#18181b",
          colorForeground: "#f4f4f5",
          colorMutedForeground: "#a1a1aa",
          colorPrimary: "#f4f4f5",
          colorPrimaryForeground: "#18181b",
          colorInput: "#09090b",
          colorInputForeground: "#f4f4f5",
          colorNeutral: "#ffffff",
        }
      : { colorPrimary: "#18181b" }),
  },
};

interface Props {
  clerkKey: string;
  loading: ReactNode;
  /** Offered on the front page: exports open without an account. */
  openExport: ReactNode;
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

function Gate({ loading, openExport, children }: Omit<Props, "clerkKey">) {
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
  return userId ? children : <SignedOut openExport={openExport} />;
}

function SignedOut({ openExport }: { openExport: ReactNode }) {
  const path = window.location.pathname.replace(/\/$/, "");
  if (path === "/login" || path === "/signup") {
    return (
      <div className="flex min-h-full flex-col items-center justify-center gap-6 p-6">
        <a href="/" className="flex items-center gap-2 font-semibold tracking-tight">
          <img src="/favicon.svg" alt="" className="size-7" /> Bullpen
        </a>
        {path === "/login" ? (
          <SignIn routing="hash" signUpUrl="/signup" fallbackRedirectUrl="/" />
        ) : (
          <SignUp routing="hash" signInUrl="/login" fallbackRedirectUrl="/" />
        )}
      </div>
    );
  }
  return (
    <div className="flex min-h-full flex-col items-center justify-center p-6 text-center">
      <img src="/favicon.svg" alt="" className="size-12" />
      <h1 className="mt-5 font-semibold text-3xl tracking-tight">Bullpen</h1>
      <p className="mt-3 max-w-md text-zinc-600 dark:text-zinc-400">
        Agents from every vendor, on one team. Connect yours, give them a goal, and watch them work
        like a group chat.
      </p>
      <div className="mt-7 flex gap-3">
        <a
          href="/signup"
          className="rounded-md bg-zinc-900 px-4 py-2 font-medium text-sm text-white hover:bg-zinc-700 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-300"
        >
          Create account
        </a>
        <a
          href="/login"
          className="rounded-md border border-zinc-300 px-4 py-2 font-medium text-sm hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
        >
          Log in
        </a>
      </div>
      {openExport}
    </div>
  );
}

export function AccountButton() {
  return <UserButton />;
}
