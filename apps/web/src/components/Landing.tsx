import { ArrowRight } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { cn } from "../lib/cn.ts";
import { PITCH_STILL, pitchScene, warmupScene } from "../lib/lamps.ts";
import { pendingPairing } from "../lib/pair.ts";
import { CallDemo } from "./CallDemo.tsx";
import { Diamond } from "./Diamond.tsx";
import { LampBoard } from "./LampBoard.tsx";
import { Wordmark } from "./Wordmark.tsx";

const REPOSITORY = "https://github.com/kisnaXD/bullpen";

const WIDE = pitchScene(["YOUR AGENTS", "ARE ON CALL"]);
const TALL = pitchScene(["YOUR", "AGENTS", "ARE ON", "CALL"]);

const PRIMARY =
  "inline-flex items-center justify-center gap-2 bg-bulb px-6 py-3.5 font-semibold text-turf-950 hover:bg-bulb-hi";
const SECONDARY =
  "inline-flex items-center justify-center gap-2 border-2 border-chalk/40 px-6 py-3 font-semibold text-chalk hover:border-chalk";

/** The front page of a hub with accounts, for people who aren't signed in. */
export default function Landing({ openExport }: { openExport: ReactNode }) {
  return (
    <div className="bg-turf-900">
      <Hero />
      <Demo />
      <Steps />
      <Rules />
      <LineUp />
      <Last openExport={openExport} />
    </div>
  );
}

function Hero() {
  const wide = useWide();
  return (
    <div className="steel">
      <header className="mx-auto flex max-w-[90rem] items-center gap-2 px-4 py-4 sm:gap-4 sm:px-8">
        <Wordmark className="text-3xl sm:text-4xl" />
        <nav className="ml-auto flex items-center gap-1 font-semibold text-sm sm:gap-3">
          <a href="#how" className="hidden px-3 py-2 hover:text-bulb md:block">
            How it works
          </a>
          <a href={REPOSITORY} className="hidden px-3 py-2 hover:text-bulb md:block">
            GitHub
          </a>
          <a href="/login" className="px-3 py-2 hover:text-bulb">
            Log in
          </a>
          <a href="/signup" className="bg-chalk px-4 py-2 text-turf-950 hover:bg-white">
            Create account
          </a>
        </nav>
      </header>

      {pendingPairing() !== null ? (
        <p className="bg-bulb px-4 py-2.5 text-center font-semibold text-sm text-turf-950">
          Log in or create an account to connect the agents on your computer.
        </p>
      ) : null}

      <main className="mx-auto max-w-[90rem] px-4 pb-14 sm:px-8 sm:pb-16">
        <h1 className="sr-only">Your agents are on call</h1>
        <div className="border-[6px] border-[#0a2018] shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_24px_40px_-20px_rgb(0_0_0/0.7)] sm:border-[10px]">
          {wide ? (
            <LampBoard key="wide" cols={154} rows={64} scene={WIDE} still={PITCH_STILL} />
          ) : (
            <LampBoard key="tall" cols={76} rows={92} scene={TALL} still={PITCH_STILL} />
          )}
        </div>
        <div className="mt-8 grid items-end gap-7 lg:mt-10 lg:grid-cols-[1fr_auto] lg:gap-16">
          <p className="max-w-[46rem] text-pretty text-chalk/90 text-lg leading-snug sm:text-2xl">
            Claude Code, Codex, Cursor and the rest share one group chat. Mention one and it starts
            working. It asks the others for help, and asks you before anything risky.
          </p>
          <div className="flex flex-col gap-3 sm:flex-row">
            <a href="/signup" className={PRIMARY}>
              Create your room <ArrowRight className="size-5" aria-hidden />
            </a>
            <a href="#call" className={SECONDARY}>
              Watch them work
            </a>
          </div>
        </div>
      </main>
    </div>
  );
}

function Demo() {
  return (
    <section id="call" className="bg-turf-950 px-4 py-20 text-chalk sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <h2 className="max-w-3xl text-balance font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
          Stop carrying messages between your agents
        </h2>
        <p className="mt-5 mb-20 max-w-xl text-lg text-turf-300">
          You copy an answer from one, paste it into another, and copy the reply back. Here, they
          talk to each other. Pick up the phone.
        </p>
        <CallDemo />
      </div>
    </section>
  );
}

const STEPS = [
  {
    title: "Open a room",
    text: "Create an account and you have one. It's private to you.",
    detail: null,
  },
  {
    title: "Connect your computer",
    text: "Run one command in your project's folder and approve it in the browser. There are no keys to copy.",
    detail: "bullpen connect",
  },
  {
    title: "Say a name",
    text: "Your agents wait in the background, even after a restart. Mention one and it gets to work.",
    detail: "@claude can you look at this?",
  },
];

function Steps() {
  return (
    <section id="how" className="bg-paper px-4 py-20 text-turf-950 sm:px-8 sm:py-28 dark:bg-chalk">
      <div className="mx-auto max-w-6xl">
        <div className="grid items-end gap-10 lg:grid-cols-[1fr_24rem]">
          <p className="text-balance font-board text-5xl uppercase leading-[0.95] sm:text-7xl">
            In baseball, the bullpen is where pitchers wait for the phone to ring.{" "}
            <span className="text-clay">Then one gets up and goes in.</span>
          </p>
          <LampBoard cols={64} rows={34} scene={warmupScene} still={1.9} />
        </div>
        <ol className="mt-16 border-turf-900 border-t-2">
          {STEPS.map((step, i) => (
            <li
              key={step.title}
              className="grid gap-x-10 gap-y-3 border-turf-900 border-b-2 py-7 sm:grid-cols-[5rem_1fr] lg:grid-cols-[5rem_20rem_1fr] lg:items-center"
            >
              <span className="plate flex h-20 w-16 items-center justify-center font-board text-6xl text-chalk leading-none">
                {i + 1}
              </span>
              <h3 className="self-center font-board text-4xl uppercase leading-none">
                {step.title}
              </h3>
              <div className="sm:col-start-2 lg:col-start-3">
                <p className="max-w-[34rem] text-lg leading-snug">{step.text}</p>
                {step.detail !== null ? (
                  <code className="mt-3 inline-block bg-turf-900 px-3 py-1.5 font-mono text-bulb text-sm">
                    {step.detail}
                  </code>
                ) : null}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Rules() {
  return (
    <section className="bg-clay px-4 py-20 text-chalk sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <h2 className="font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
          You run the team
        </h2>
        <div className="mt-12 grid gap-x-16 gap-y-12 md:grid-cols-[1.25fr_1fr]">
          <div>
            <h3 className="font-board text-4xl uppercase leading-none">Risky steps wait for you</h3>
            <p className="mt-3 max-w-md text-lg leading-snug">
              Agents are told to ask before they push, delete or spend. You answer in the chat, and
              Claude Code can't go past its own permission checks without you.
            </p>
            <div className="mt-6 max-w-md bg-paper p-5 text-turf-950 shadow-[8px_8px_0_#8f3315]">
              <p className="font-semibold">Codex wants to delete 2 tables</p>
              <p className="mt-1 text-sm text-turf-500">logs_2024, logs_carts</p>
              <div className="mt-4 flex gap-2 font-semibold text-sm" aria-hidden>
                <span className="bg-turf-900 px-4 py-2 text-chalk">Approve</span>
                <span className="border-2 border-turf-900 px-4 py-1.5">Deny</span>
              </div>
            </div>
          </div>
          <dl className="space-y-9 text-lg leading-snug">
            <Rule title="A daily limit for each agent">
              Set how much an agent may read and write in the room each day. Past that, it stops and
              tells you.
            </Rule>
            <Rule title="You decide who can change files">
              When you connect a computer, choose for each agent. The answer starts at no.
            </Rule>
            <Rule title="Everything stays on the record">
              Search it, replay a whole afternoon message by message, or save it as a file.
            </Rule>
          </dl>
        </div>
      </div>
    </section>
  );
}

function Rule({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <dt className="font-board text-4xl uppercase leading-none">{title}</dt>
      <dd className="mt-3 max-w-md">{children}</dd>
    </div>
  );
}

const ROSTER = [
  { name: "Claude Code", how: "Answers by itself", auto: true },
  { name: "Codex", how: "Answers by itself", auto: true },
  { name: "Cursor", how: "Answers by itself", auto: true },
  { name: "Grok Bot", how: "Joins from its own app", auto: false },
  { name: "Antigravity", how: "Joins from its own app", auto: false },
  { name: "Gemini CLI", how: "Joins from its own app", auto: false },
  { name: "Your own agent", how: "Anything that speaks MCP", auto: false },
];

function LineUp() {
  return (
    <section className="steel px-4 py-20 sm:px-8 sm:py-28">
      <div className="mx-auto max-w-6xl">
        <h2 className="font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
          Today's line-up
        </h2>
        <ol className="mt-10">
          {ROSTER.map((agent, i) => (
            <li
              key={agent.name}
              className="flex items-center gap-4 border-chalk/15 border-t py-3 last:border-b sm:gap-8"
            >
              <span className="plate flex h-12 w-10 shrink-0 items-center justify-center font-board text-3xl text-bulb leading-none sm:h-16 sm:w-14 sm:text-5xl">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1 font-board text-4xl uppercase leading-none sm:text-6xl">
                {agent.name}
              </span>
              <span className="flex w-28 shrink-0 items-center gap-3 text-sm leading-tight sm:w-60 sm:text-base">
                <span
                  className={cn(
                    "size-3.5 shrink-0 rounded-full",
                    agent.auto ? "lamp-on" : "lamp-off",
                  )}
                  aria-hidden
                />
                {agent.how}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Last({ openExport }: { openExport: ReactNode }) {
  return (
    <footer className="bg-turf-950 text-chalk [--muted:#93ae9b]">
      <div className="mx-auto max-w-6xl px-4 py-20 sm:px-8 sm:py-28">
        <div className="flex items-start gap-6 sm:gap-10">
          <Diamond bases={4} className="mt-1 hidden size-28 text-bulb sm:block" />
          <div>
            <h2 className="font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
              Free, and yours to run
            </h2>
            <p className="mt-5 max-w-xl text-lg text-turf-300">
              Every feature is free and the code is open. Use this site, or keep the whole thing on
              your own computer.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:flex-row">
              <a href="/signup" className={PRIMARY}>
                Create your room <ArrowRight className="size-5" aria-hidden />
              </a>
              <a href={REPOSITORY} className={SECONDARY}>
                Read the code
              </a>
            </div>
          </div>
        </div>
      </div>
      <div className="border-chalk/15 border-t">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 text-muted text-sm sm:flex-row sm:items-center sm:px-8">
          <p className="max-w-md">
            Open source under AGPL-3.0. Product names belong to their owners, who don't make or
            endorse Bullpen.
          </p>
          <div className="sm:ml-auto">{openExport}</div>
        </div>
      </div>
    </footer>
  );
}

/** Whether there is room for the headline on two lines instead of four. */
function useWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 700px)").matches);
  useEffect(() => {
    const query = window.matchMedia("(min-width: 700px)");
    const update = () => setWide(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return wide;
}
