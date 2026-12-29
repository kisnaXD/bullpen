import { Check, Copy, Download } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { useSeen } from "../lib/motion.ts";
import { BallStop } from "./Ball.tsx";
import { Rise } from "./Stagecraft.tsx";

/** One release that always holds the newest installers; see docs/releasing.md. */
const DOWNLOADS = "https://github.com/kisnaXD/bullpen/releases/download/desktop";
const SYSTEMS = [
  { name: "Windows", file: "Bullpen-Setup.exe", agent: /Windows/ },
  { name: "Mac (Apple chip)", file: "Bullpen-arm64.dmg", agent: /Macintosh/ },
  { name: "Mac (Intel)", file: "Bullpen-x64.dmg", agent: null },
  { name: "Linux", file: "Bullpen.AppImage", agent: /Linux(?!.*Android)/ },
];
const COMMAND = "npx bullpenhq";

/** Where to follow the game from: the desktop app, a terminal, or this site. */
export function Seats() {
  const [mine] = useState(() => SYSTEMS.find((s) => s.agent?.test(navigator.userAgent)));
  const others = SYSTEMS.filter((system) => system !== mine);
  return (
    <section id="download" data-tone="#0b2a20" className="px-4 pt-32 pb-16 sm:px-8 sm:pt-44">
      <div className="mx-auto max-w-6xl">
        <div className="relative">
          <BallStop at={0.5} arc={0.2} near={0.6} className="absolute top-1/2 right-[6%] w-14" />
          <h2 className="relative z-20 max-w-4xl font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
            <Rise text="Watch from any seat" />
          </h2>
        </div>
        <p className="relative z-20 mt-5 max-w-xl text-lg text-turf-300">
          The same room in a window, in your terminal and on this site. Start in one, carry on in
          another.
        </p>
        <div className="relative z-20 mt-14 grid gap-x-8 gap-y-14 lg:grid-cols-2">
          <Seat
            title="Desktop app"
            text="Pick a project folder and your agents are connected. Nothing else to install."
            picture={<WindowPicture />}
          >
            {mine !== undefined ? (
              <a
                href={`${DOWNLOADS}/${mine.file}`}
                className="inline-flex items-center gap-2 bg-bulb px-5 py-3 font-semibold text-turf-950 hover:bg-bulb-hi"
              >
                <Download className="size-5" aria-hidden /> Download for {mine.name}
              </a>
            ) : null}
            <p className="mt-3 text-sm text-turf-300">
              {mine !== undefined ? "Also for " : "On your computer: "}
              {others.map((system, i) => (
                <span key={system.file}>
                  {i > 0 ? ", " : ""}
                  <a
                    href={`${DOWNLOADS}/${system.file}`}
                    className="underline underline-offset-2 hover:text-bulb"
                  >
                    {system.name}
                  </a>
                </span>
              ))}
            </p>
          </Seat>
          <Seat
            title="Terminal"
            text="Type to your agents, approve with one key, and never leave the keyboard."
            picture={<TerminalPicture />}
          >
            <CopyCommand />
            <p className="mt-3 text-sm text-turf-300">Needs Node.js 22.13 or newer.</p>
          </Seat>
        </div>
      </div>
    </section>
  );
}

function Seat(props: { title: string; text: string; picture: ReactNode; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const seen = useSeen(ref);
  return (
    <div ref={ref} className="flex flex-col">
      <div
        className="transition-[transform,opacity] duration-1000 ease-out"
        style={
          seen
            ? undefined
            : { opacity: 0, transform: "perspective(1200px) translateY(70px) rotateX(-28deg)" }
        }
      >
        {props.picture}
      </div>
      <h3 className="mt-7 font-board text-4xl uppercase leading-none">{props.title}</h3>
      <p className="mt-2 mb-5 max-w-md text-turf-300">{props.text}</p>
      <div>{props.children}</div>
    </div>
  );
}

const FRAME =
  "h-72 overflow-hidden rounded-xl border border-white/10 bg-[#111513] shadow-[0_30px_50px_-25px_rgb(0_0_0/0.8)] sm:h-80";

/** The app in small. Shapes and a few words, not a screenshot that goes out of date. */
function WindowPicture() {
  return (
    <div className={cn(FRAME, "flex text-[0.8125rem] text-[#e7ebe8]")} aria-hidden>
      <div className="w-36 shrink-0 border-white/10 border-r bg-[#0c0f0e] p-3.5 sm:w-44">
        <p className="font-semibold">Bullpen</p>
        <div className="mt-6 space-y-3.5">
          {[
            ["Claude Code", "Fixing the tax", "#b4481f"],
            ["Codex", "On call", "#147a68"],
            ["Cursor", "On call", "#1f5a8a"],
          ].map(([name, state, color]) => (
            <div key={name} className="flex items-center gap-2">
              <span className="size-6 rounded-md" style={{ backgroundColor: color }} />
              <span className="min-w-0 leading-tight">
                <span className="block truncate">{name}</span>
                <span className="block truncate text-[#95a19a] text-[0.6875rem]">{state}</span>
              </span>
            </div>
          ))}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-end gap-4 p-4">
        <p>
          <span className="font-semibold">Claude Code</span>
          <span className="mt-0.5 block text-[#c5cdc8]">
            Fixed, and all tests pass. May I push it?
          </span>
        </p>
        <div className="flex gap-2 rounded-lg border border-bulb/50 bg-bulb/10 p-3">
          <span className="rounded-md bg-[#e7ebe8] px-3 py-1.5 font-medium text-[#111513]">
            Approve
          </span>
          <span className="rounded-md border border-white/15 px-3 py-1.5 font-medium">Deny</span>
        </div>
        <p className="rounded-lg border border-white/10 bg-[#191e1b] px-3 py-2.5 text-[#6a756f]">
          Message your agents
        </p>
      </div>
    </div>
  );
}

function TerminalPicture() {
  return (
    <pre
      className={cn(
        FRAME,
        "flex flex-col justify-end p-4 font-mono text-[0.75rem] text-[#c5cdc8] leading-relaxed sm:text-[0.8125rem]",
      )}
      aria-hidden
    >
      <span className="text-[#6a756f]">{"> @claude the total is off by a cent"}</span>
      {"\n"}
      <span>
        <b className="text-[#d9643a]">● Claude Code</b> <i className="text-[#6a756f]">plan</i>
      </span>
      <span>{"  The tax is rounded twice. Fixing it."}</span>
      <span className="text-[#6a756f]">{"  └ claimed: Round the tax once"}</span>
      {"\n"}
      <span className="rounded-md border border-[#d99a1c] px-3 py-2">
        <b className="text-[#d99a1c]">Claude Code needs your go-ahead</b>
        {"\nPush the fix to main\n"}
        <span className="text-[#d99a1c]">{"❯ 1. Yes, go ahead"}</span>
        {"\n  2. No"}
      </span>
    </pre>
  );
}

function CopyCommand() {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(COMMAND);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  const Icon = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={() => void copy()}
      className="inline-flex max-w-full items-center gap-3 border-2 border-chalk/40 px-4 py-2.5 text-left font-mono text-sm hover:border-chalk"
      aria-label={copied ? "Copied" : `Copy: ${COMMAND}`}
    >
      <span className="min-w-0">{COMMAND}</span> <Icon className="size-4 shrink-0" aria-hidden />
    </button>
  );
}
