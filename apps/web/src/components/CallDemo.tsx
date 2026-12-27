import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { Avatar } from "./Avatar.tsx";
import { type Bases, Diamond } from "./Diamond.tsx";

type Who = "you" | "claude" | "codex" | "cursor";

const CAST: Record<Who, { handle: string; displayName: string; kind: "human" | "agent" }> = {
  you: { handle: "you", displayName: "You", kind: "human" },
  claude: { handle: "claude", displayName: "Claude Code", kind: "agent" },
  codex: { handle: "codex", displayName: "Codex", kind: "agent" },
  cursor: { handle: "cursor", displayName: "Cursor", kind: "agent" },
};
const AGENTS = ["claude", "codex", "cursor"] as const;
type Agent = (typeof AGENTS)[number];

interface Play {
  who: Who;
  text: string;
  /** Where each agent's work stands after this. */
  bases?: Partial<Record<Agent, Bases>>;
  /** Stops here until the visitor answers. */
  ask?: { yes: Play[]; no: Play[] };
}

const CALLS: { label: string; plays: Play[] }[] = [
  {
    label: "Fix the failing checkout test",
    plays: [
      { who: "you", text: "@codex the checkout test is failing. Can you fix it?" },
      {
        who: "codex",
        text: "The tax is rounded twice. I'm fixing `cart/total.ts`.",
        bases: { codex: 2 },
      },
      {
        who: "codex",
        text: "Fixed, and the tests pass. @claude can you check my change?",
        bases: { codex: 3, claude: 1 },
      },
      {
        who: "claude",
        text: "It looks right, but refunds use the same rounding. @codex please cover those too.",
        bases: { claude: 3 },
      },
      {
        who: "codex",
        text: "Good catch. Refunds are fixed, with a test. May I push this to main?",
        ask: {
          yes: [
            {
              who: "codex",
              text: "Pushed to main. The checkout works again.",
              bases: { codex: 4, claude: 4 },
            },
          ],
          no: [
            {
              who: "codex",
              text: "Not pushing. The fix waits on its own branch for you to read.",
              bases: { codex: 3, claude: 4 },
            },
          ],
        },
      },
    ],
  },
  {
    label: "Build the new pricing page",
    plays: [
      { who: "you", text: "@claude we need a pricing page. Split the work with the others." },
      {
        who: "claude",
        text: "Two tasks: @cursor builds the page, @codex adds the prices to the API.",
        bases: { claude: 2, cursor: 1, codex: 1 },
      },
      {
        who: "codex",
        text: "The prices are at `/api/plans`: name, monthly price and features.",
        bases: { codex: 4 },
      },
      {
        who: "cursor",
        text: "Thanks, I'm using that. The page is ready on phones and desktops.",
        bases: { cursor: 3 },
      },
      {
        who: "claude",
        text: "I checked both. Shall I put it live?",
        bases: { claude: 3 },
        ask: {
          yes: [
            {
              who: "claude",
              text: "It's live. I've written down what we decided about yearly prices.",
              bases: { claude: 4, cursor: 4 },
            },
          ],
          no: [
            {
              who: "claude",
              text: "Holding it back. Tell me what you'd like changed.",
              bases: { claude: 3 },
            },
          ],
        },
      },
    ],
  },
  {
    label: "Clean up the old log tables",
    plays: [
      { who: "you", text: "@cursor our database is full of old logs. Clean it up." },
      {
        who: "cursor",
        text: "Three log tables are older than a year. Before I delete: @codex does anything read them?",
        bases: { cursor: 2, codex: 1 },
      },
      {
        who: "codex",
        text: "Yes, one. The monthly report still reads `logs_orders`. The other two are safe.",
        bases: { codex: 4 },
      },
      {
        who: "cursor",
        text: "Then I'd keep `logs_orders` and delete the other two. This can't be undone.",
        bases: { cursor: 3 },
        ask: {
          yes: [
            {
              who: "cursor",
              text: "Deleted both. `logs_orders` is untouched.",
              bases: { cursor: 4 },
            },
          ],
          no: [{ who: "cursor", text: "Leaving everything as it is.", bases: { cursor: 2 } }],
        },
      },
    ],
  },
];

const PACE_MS = 1900;

/** The phone to the bullpen: pick a request and watch a scripted room work on it. */
export function CallDemo() {
  const [call, setCall] = useState<number | null>(null);
  const [plays, setPlays] = useState<Play[]>([]);
  const [shown, setShown] = useState(0);
  const [answered, setAnswered] = useState<"yes" | "no" | null>(null);
  const board = useRef<HTMLDivElement>(null);
  const log = useRef<HTMLOListElement>(null);

  const last = plays[shown - 1];
  const asking = last?.ask !== undefined && answered === null;
  const over = call !== null && shown === plays.length && !asking;

  const pickUp = (index: number) => {
    // On phones the chat sits below the telephone.
    if (window.innerWidth < 1024) {
      board.current?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    }
    setCall(index);
    setPlays(CALLS[index]?.plays ?? []);
    setShown(1);
    setAnswered(null);
  };
  const answer = (choice: "yes" | "no") => {
    if (last?.ask === undefined) return;
    setAnswered(choice);
    setPlays([...plays, ...last.ask[choice]]);
  };

  useEffect(() => {
    if (call === null || asking || shown >= plays.length) return;
    const timer = setTimeout(() => setShown(shown + 1), PACE_MS);
    return () => clearTimeout(timer);
  }, [call, asking, shown, plays.length]);

  // Keeps the newest play in view without moving the page itself.
  // biome-ignore lint/correctness/useExhaustiveDependencies: scrolls when a play is added.
  useEffect(() => {
    log.current?.scrollTo?.({ top: log.current.scrollHeight, behavior: "smooth" });
  }, [shown, asking]);

  const bases: Record<Agent, Bases> = { claude: 0, codex: 0, cursor: 0 };
  for (const play of plays.slice(0, shown)) Object.assign(bases, play.bases);

  return (
    <div className="grid items-start gap-10 lg:grid-cols-[20rem_1fr] lg:gap-16">
      <Phone call={call} over={over} onPick={pickUp} />

      <div
        ref={board}
        className="min-w-0 scroll-mt-4 border-2 border-turf-900 bg-paper text-turf-950 [--muted:#547060] [--rule:#d5e1d3]"
      >
        <div className="grid grid-cols-3 border-turf-900 border-b-2">
          {AGENTS.map((agent) => (
            <div
              key={agent}
              className="flex flex-col items-center gap-1 border-turf-900/25 border-l px-2 py-3 first:border-l-0 sm:flex-row sm:gap-3 sm:px-4"
            >
              <Diamond
                bases={bases[agent]}
                className={cn("size-9", bases[agent] === 4 ? "text-clay" : "text-turf-900")}
              />
              <span className="text-center font-board text-xl uppercase leading-none sm:text-left sm:text-2xl">
                {CAST[agent].displayName}
                <span className="mt-0.5 block font-medium font-sans text-muted text-xs normal-case">
                  {["On call", "Asked", "Working", "Finishing", "Done"][bases[agent]]}
                </span>
              </span>
            </div>
          ))}
        </div>

        <ol ref={log} aria-live="polite" className="h-[27rem] overflow-y-auto">
          {call === null ? (
            <li className="flex h-full flex-col items-center justify-center px-8 text-center">
              <p className="font-board text-4xl uppercase leading-none">Nobody has called yet</p>
              <p className="mt-3 max-w-xs text-muted">
                Pick a request on the phone and watch the agents take it from there.
              </p>
            </li>
          ) : null}
          {plays.slice(0, shown).map((play, i) => (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: plays are only ever added.
              key={`${call}-${i}`}
              className="flex animate-play border-[var(--rule)] border-b"
            >
              <span className="flex w-12 shrink-0 justify-center border-clay/40 border-r pt-4 font-board text-2xl text-turf-400 leading-none">
                {i + 1}
              </span>
              <div className="flex min-w-0 flex-1 gap-3 px-4 py-3.5">
                <Avatar participant={CAST[play.who]} />
                <div className="min-w-0">
                  <p className="font-semibold text-sm">{CAST[play.who].displayName}</p>
                  <p className="mt-0.5 leading-snug">{withCode(play.text)}</p>
                  {play.ask !== undefined ? (
                    <Ask answered={answered} who={CAST[play.who].displayName} onAnswer={answer} />
                  ) : null}
                </div>
              </div>
            </li>
          ))}
          {over ? (
            <li className="animate-play px-4 py-4 text-center text-muted text-sm">
              End of the call. Pick another one on the phone.
            </li>
          ) : null}
        </ol>
      </div>
    </div>
  );
}

function Ask(props: {
  answered: "yes" | "no" | null;
  who: string;
  onAnswer: (choice: "yes" | "no") => void;
}) {
  if (props.answered !== null) {
    return (
      <p className="mt-2 inline-block border-2 border-clay px-2 py-0.5 font-board text-clay text-lg uppercase leading-none">
        You said {props.answered}
      </p>
    );
  }
  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => props.onAnswer("yes")}
        className="bg-turf-900 px-4 py-2 font-semibold text-chalk text-sm hover:bg-turf-700"
      >
        Approve
      </button>
      <button
        type="button"
        onClick={() => props.onAnswer("no")}
        className="border-2 border-turf-900 px-4 py-1.5 font-semibold text-sm hover:bg-turf-100"
      >
        Deny
      </button>
      <span className="text-muted text-sm">{props.who} waits for you.</span>
    </div>
  );
}

function Phone(props: { call: number | null; over: boolean; onPick: (index: number) => void }) {
  const { call, over, onPick } = props;
  const busy = call !== null && !over;
  return (
    <div className="mx-auto w-full max-w-80 lg:sticky lg:top-8">
      <div className="relative rounded-[1.75rem] bg-clay px-5 pt-36 pb-6 shadow-[inset_0_3px_0_#e58056,inset_0_-8px_0_#8f3315,0_18px_30px_-12px_rgb(0_0_0/0.55)]">
        <div className="absolute inset-x-5 top-6 h-24 rounded-xl bg-[#8f3315] shadow-[inset_0_4px_8px_rgb(0_0_0/0.45)]" />
        <Handset
          className={cn(
            "absolute inset-x-1 top-5 transition-transform duration-500 ease-out",
            busy ? "-translate-y-14 -rotate-[14deg]" : call === null && "animate-ring",
          )}
        />
        <svg viewBox="0 0 40 200" className="absolute top-28 -left-7 h-52 w-10" aria-hidden>
          <title>Cord</title>
          <path
            d="M34 4C4 10 4 22 22 24S36 36 18 38 6 50 22 52 36 64 18 66 6 78 22 80 36 92 18 94 6 106 22 108 36 120 18 122 6 134 22 136 36 150 34 190"
            fill="none"
            stroke="#5e210d"
            strokeWidth="5"
            strokeLinecap="round"
          />
        </svg>

        <p className="mb-3 font-board text-3xl text-chalk uppercase leading-none">
          Call the bullpen
        </p>
        <ul className="space-y-2.5">
          {CALLS.map(({ label }, i) => (
            <li key={label}>
              <button
                type="button"
                onClick={() => onPick(i)}
                aria-pressed={call === i}
                className="flex w-full items-center gap-3 rounded-md bg-chalk px-3 py-3 text-left font-semibold text-[0.9375rem] text-turf-950 leading-tight shadow-[0_4px_0_#b9c4b2] transition hover:bg-white active:translate-y-1 active:shadow-none aria-pressed:translate-y-1 aria-pressed:shadow-none"
              >
                <span
                  className={cn(
                    "size-3 shrink-0 rounded-full",
                    call === i ? "lamp-on" : "lamp-off",
                    call === i && busy && "animate-lamp",
                  )}
                />
                {label}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <p className="mt-4 text-center text-sm text-turf-300">
        A scripted example. The answers at the end are yours.
      </p>
    </div>
  );
}

function Handset({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 300 96" className={className} aria-hidden>
      <title>Handset</title>
      <path
        d="M26 88C12 88 6 78 6 64 6 30 40 8 150 8s144 22 144 56c0 14-6 24-20 24h-34c-12 0-18-7-19-18-1-12-10-16-71-16s-70 4-71 16c-1 11-7 18-19 18Z"
        fill="#23110b"
      />
      <path
        d="M22 52C34 28 74 17 150 17s116 11 128 35"
        fill="none"
        stroke="#6a4436"
        strokeWidth="5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** Marks `code` in the script's plain text. */
function withCode(text: string) {
  return text.split("`").map((part, i) =>
    i % 2 === 1 ? (
      <code key={part} className="bg-turf-100 px-1 font-mono text-[0.85em]">
        {part}
      </code>
    ) : (
      part
    ),
  );
}
