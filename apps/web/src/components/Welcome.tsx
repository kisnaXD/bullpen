import { type DesktopBridge, HOSTED_URL } from "@bullpenhq/client";
import { Cloud, Laptop, LoaderCircle, type LucideIcon } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { BUTTON_CLASS, GHOST_BUTTON_CLASS, INPUT_CLASS, QUIET_BUTTON_CLASS } from "./Modal.tsx";

type Step =
  | { at: "choose" }
  | { at: "address" }
  | { at: "opening"; what: string }
  | { at: "code"; code: string };

/** The desktop app's first screen: which room to open. */
export default function Welcome(props: { bridge: DesktopBridge; openExport: ReactNode }) {
  const { bridge, openExport } = props;
  const [step, setStep] = useState<Step>({ at: "choose" });
  const [address, setAddress] = useState("");
  const [message, setMessage] = useState(bridge.notice);

  // On success the app reloads the page into the room.
  const attempt = async (what: string, action: () => Promise<void>) => {
    setMessage(null);
    setStep({ at: "opening", what });
    try {
      await action();
    } catch (cause) {
      setMessage(cause instanceof Error ? cause.message : String(cause));
      setStep({ at: "choose" });
    }
  };
  const resumed = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the app has just started.
  useEffect(() => {
    if (!bridge.resume || resumed.current) return;
    resumed.current = true;
    void attempt("Starting your room", bridge.openLocal);
  }, []);
  const signIn = (url: string) =>
    attempt("Opening your browser", () =>
      bridge.signIn(url, (code) => setStep({ at: "code", code })),
    );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void signIn(/^https?:\/\//.test(address) ? address : `https://${address}`);
  };

  return (
    <div className="flex h-full flex-col items-center justify-center overflow-y-auto p-6">
      <div className="w-full max-w-md">
        <img src="/favicon.svg" alt="" className="size-11" />
        {step.at === "opening" ? (
          <p role="status" className="mt-6 flex items-center gap-2.5 text-muted">
            <LoaderCircle className="size-4 animate-spin" aria-hidden /> {step.what}…
          </p>
        ) : step.at === "code" ? (
          <>
            <h1 className="mt-6 font-semibold text-2xl">Finish in your browser</h1>
            <p className="mt-2 text-muted">
              Sign in there, check that it shows this code, and allow it.
            </p>
            <p className="mt-6 rounded-card bg-soft py-5 text-center font-mono font-semibold text-3xl tracking-widest">
              {step.code}
            </p>
            <button
              type="button"
              onClick={() => {
                bridge.cancelSignIn();
                setStep({ at: "choose" });
              }}
              className={cn(QUIET_BUTTON_CLASS, "mt-6")}
            >
              Cancel
            </button>
          </>
        ) : step.at === "address" ? (
          <form onSubmit={submit}>
            <h1 className="mt-6 font-semibold text-2xl">Your own server</h1>
            <label className="mt-2 block">
              <span className="text-muted">The address where your Bullpen runs.</span>
              <input
                required
                // biome-ignore lint/a11y/noAutofocus: the only field on this screen
                autoFocus
                value={address}
                onChange={(event) => setAddress(event.target.value.trim())}
                placeholder="bullpen.example.com"
                className={cn(INPUT_CLASS, "mt-4")}
              />
            </label>
            <div className="mt-4 flex gap-2">
              <button type="submit" className={BUTTON_CLASS}>
                Sign in
              </button>
              <button
                type="button"
                onClick={() => setStep({ at: "choose" })}
                className={QUIET_BUTTON_CLASS}
              >
                Back
              </button>
            </div>
          </form>
        ) : (
          <>
            <h1 className="mt-6 font-semibold text-2xl">Where is your room?</h1>
            {message !== null ? (
              <p role="alert" className="mt-3 rounded-ui bg-soft px-3 py-2 text-sm">
                {message}
              </p>
            ) : null}
            <div className="mt-6 space-y-2.5">
              {bridge.hosted === null ? (
                <Choice
                  icon={Cloud}
                  title="Sign in"
                  detail="Your hosted room, the same from every computer"
                  onClick={() => void signIn(HOSTED_URL)}
                />
              ) : (
                <Choice
                  icon={Cloud}
                  title="Your hosted room"
                  detail={new URL(bridge.hosted).host}
                  onClick={() => void attempt("Opening your room", bridge.openHosted)}
                />
              )}
              <Choice
                icon={Laptop}
                title="On this computer"
                detail="No account. It runs while this app is open"
                onClick={() => void attempt("Starting your room", bridge.openLocal)}
              />
            </div>
            <div className="-ml-2 mt-4">
              {bridge.hosted === null ? (
                <button
                  type="button"
                  onClick={() => setStep({ at: "address" })}
                  className={GHOST_BUTTON_CLASS}
                >
                  Use your own server
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void attempt("Signing out", bridge.signOut)}
                  className={GHOST_BUTTON_CLASS}
                >
                  Sign out of {new URL(bridge.hosted).host}
                </button>
              )}
            </div>
            <div className="text-muted [&>div]:items-start">{openExport}</div>
          </>
        )}
      </div>
    </div>
  );
}

function Choice(props: { icon: LucideIcon; title: string; detail: string; onClick: () => void }) {
  const { icon: Icon, title, detail, onClick } = props;
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-card border border-line bg-raised p-4 text-left hover:border-faint"
    >
      <Icon className="size-5 shrink-0 text-muted" aria-hidden />
      <span>
        <span className="block font-medium">{title}</span>
        <span className="block text-muted text-sm">{detail}</span>
      </span>
    </button>
  );
}
