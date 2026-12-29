import { ArrowRight } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { FINALE_STILL, finaleScene, PITCH_STILL, pitchScene } from "../lib/lamps.ts";
import { clamp, entering, isCalm, mix, onFrame, ramp, useSeen } from "../lib/motion.ts";
import { pendingCode } from "../lib/pair.ts";
import { Ball, BallStop } from "./Ball.tsx";
import { Ballpark } from "./Ballpark.tsx";
import { CallDemo } from "./CallDemo.tsx";
import { Cards } from "./Cards.tsx";
import { LampBoard } from "./LampBoard.tsx";
import { Seats } from "./Seats.tsx";
import { Flaps, Rise, Thick, Tilt } from "./Stagecraft.tsx";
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
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);

  // One backdrop for the whole page, which changes color between scenes instead of ending.
  useEffect(() => {
    const scenes = [...(root.current?.querySelectorAll<HTMLElement>("[data-tone]") ?? [])].map(
      (element) => ({ element, tone: channels(element.dataset.tone ?? "") }),
    );
    return onFrame((y) => {
      if (stage.current === null) return;
      let color = scenes[0]?.tone ?? [];
      for (const { element, tone } of scenes.slice(1)) {
        const k = ramp(entering(element, y, 1), 0.25, 0.85);
        if (k === 0) break;
        // The lights dim between scenes: straight from clay to green would pass through mud.
        const light = 1 - 2.4 * k * (1 - k);
        color = color.map((value, i) => mix(value, tone[i] ?? 0, k) * light);
      }
      stage.current.style.backgroundColor = `rgb(${color.map(Math.round).join(" ")})`;
      return undefined;
    });
  }, []);

  return (
    <div
      ref={root}
      className="relative isolate overflow-x-clip bg-turf-900 text-chalk [--muted:#a3bba9] [&_:focus-visible]:outline-bulb"
    >
      <div ref={stage} className="fixed inset-0 -z-10 bg-turf-900" aria-hidden>
        <div className="absolute inset-0 bg-[radial-gradient(90%_70%_at_50%_-10%,rgb(255_246_208/0.13),transparent)]" />
      </div>
      <Ball />
      <Hero />
      <Demo />
      <Ballpark />
      <Cards />
      <LineUp />
      <Seats />
      <Last openExport={openExport} />
    </div>
  );
}

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));

function Hero() {
  const wide = useWide();
  const sign = useRef<HTMLDivElement>(null);

  // The sign leans back as you walk under it.
  useEffect(() => {
    if (isCalm()) return;
    return onFrame((y) => {
      if (sign.current === null) return;
      const p = clamp(y / window.innerHeight);
      sign.current.style.transform = `rotateX(${(p * 34).toFixed(2)}deg) translateZ(${(-p * 220).toFixed(1)}px)`;
      return undefined;
    });
  }, []);

  return (
    <div data-tone="#123226" className="relative">
      <div className="steel absolute inset-0 -z-10 [mask-image:linear-gradient(#000_55%,transparent)]" />
      <header className="mx-auto flex max-w-[90rem] items-center gap-2 px-4 py-4 sm:gap-4 sm:px-8">
        <Wordmark className="text-3xl sm:text-4xl" />
        <nav className="ml-auto flex items-center gap-1 font-semibold text-sm sm:gap-3">
          <a href="#how" className="hidden px-3 py-2 hover:text-bulb md:block">
            How it works
          </a>
          <a href="#download" className="hidden px-3 py-2 hover:text-bulb md:block">
            Download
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

      {pendingCode("pair") !== null || pendingCode("login") !== null ? (
        <p className="bg-bulb px-4 py-2.5 text-center font-semibold text-sm text-turf-950">
          Log in or create an account to{" "}
          {pendingCode("login") !== null
            ? "finish signing in on your computer."
            : "connect the agents on your computer."}
        </p>
      ) : null}

      <main className="mx-auto max-w-[90rem] px-4 pb-24 sm:px-8 sm:pb-32">
        <h1 className="sr-only">Your agents are on call</h1>
        <div className="relative [perspective:1300px]">
          <div
            ref={sign}
            className="origin-bottom border-[6px] border-[#0a2018] shadow-[0_0_0_1px_rgb(255_255_255/0.1),0_24px_40px_-20px_rgb(0_0_0/0.7)] sm:border-[10px]"
          >
            {wide ? (
              <LampBoard key="wide" cols={154} rows={64} scene={WIDE} still={PITCH_STILL} />
            ) : (
              <LampBoard key="tall" cols={76} rows={92} scene={TALL} still={PITCH_STILL} />
            )}
          </div>
          <BallStop at={0.9} className="absolute top-1/2 right-[8%] w-px" />
        </div>
        <div className="relative mt-8 grid items-end gap-7 lg:mt-10 lg:grid-cols-[1fr_auto] lg:gap-16">
          <BallStop
            at={0.42}
            arc={0.1}
            near={0.2}
            className="absolute right-[4%] -bottom-24 w-28 sm:-bottom-28 sm:left-[57%] sm:w-44"
          />
          <p className="relative z-20 max-w-[46rem] text-pretty text-chalk/90 text-lg leading-snug sm:text-2xl">
            Claude Code, Codex, Cursor and the rest share one group chat. Mention one and it starts
            working. It asks the others for help, and asks you before anything risky.
          </p>
          <div className="relative z-20 flex flex-col gap-3 sm:flex-row">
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
    <section id="call" data-tone="#08201a" className="px-4 pt-20 pb-16 sm:px-8 sm:pt-28">
      <div className="mx-auto max-w-6xl">
        <h2 className="relative z-20 max-w-3xl font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
          <Rise text="Stop carrying messages between your agents" />
        </h2>
        <p className="relative z-20 mt-5 mb-24 max-w-xl text-lg text-turf-300">
          You copy an answer from one, paste it into another, and copy the reply back. Here, they
          talk to each other. Pick up the phone.
        </p>
        <CallDemo />
      </div>
    </section>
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
    <section data-tone="#123226" className="px-4 pt-32 pb-24 sm:px-8 sm:pt-44">
      <div className="mx-auto max-w-6xl">
        <h2 className="relative z-20 font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
          <Rise text="Today's line-up" />
        </h2>
        <ol className="mt-12 space-y-3">
          {ROSTER.map((agent, i) => (
            <RosterRow key={agent.name} agent={agent} left={i % 2 === 0} bounce={i % 3 === 0} />
          ))}
        </ol>
      </div>
    </section>
  );
}

function RosterRow(props: { agent: (typeof ROSTER)[number]; left: boolean; bounce: boolean }) {
  const { agent, left, bounce } = props;
  const row = useRef<HTMLLIElement>(null);
  const seen = useSeen(row);
  return (
    <li ref={row} className="relative">
      {bounce ? (
        <BallStop
          at={0.6}
          arc={0.16}
          near={0.5}
          className={cn(
            "absolute top-1/2 -mt-6 w-12",
            left ? "right-2 sm:right-[34%]" : "right-6 sm:right-[46%]",
          )}
        />
      ) : null}
      <div
        className="relative z-20 flex flex-col gap-x-8 gap-y-2 py-1 transition-[transform,opacity] duration-700 ease-out sm:flex-row sm:items-center"
        style={
          seen
            ? undefined
            : { opacity: 0, transform: "perspective(1200px) translateY(50px) rotateX(-50deg)" }
        }
      >
        <Flaps
          text={agent.name.toUpperCase()}
          className="flex-1 font-board text-[2.6rem] sm:text-7xl"
        />
        <span className="flex w-60 shrink-0 items-center gap-3 text-base leading-tight">
          <span
            className={cn(
              "size-3.5 shrink-0 rounded-full transition-shadow delay-700",
              agent.auto && seen ? "lamp-on" : "lamp-off",
            )}
            aria-hidden
          />
          {agent.how}
        </span>
      </div>
    </li>
  );
}

function Last({ openExport }: { openExport: ReactNode }) {
  const wide = useWide();
  return (
    <footer data-tone="#061811">
      <div className="mx-auto max-w-6xl px-4 pt-24 pb-24 sm:px-8 sm:pt-36">
        <div className="relative">
          <Tilt from={[62, 0]} follow={5}>
            <Thick depth={36} layers={8} className="bg-[#0a2018]" />
            <div className="relative border-[6px] border-[#0a2018] shadow-[0_0_0_1px_rgb(255_255_255/0.1)] sm:border-[10px]">
              <LampBoard
                key={wide ? "wide" : "small"}
                cols={wide ? 128 : 72}
                rows={wide ? 44 : 34}
                scene={finaleScene}
                still={FINALE_STILL}
              />
            </div>
          </Tilt>
          <BallStop at={0.5} arc={0.45} near={2.4} className="absolute top-1/2 left-1/2 w-px" />
        </div>
        <div className="relative z-20 mt-14 text-center">
          <h2 className="font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
            <Rise text="Free, and yours to run" />
          </h2>
          <p className="mx-auto mt-5 max-w-xl text-lg text-turf-300">
            Every feature is free and the code is open. Use this site, or keep the whole thing on
            your own computer.
          </p>
          <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
            <a href="/signup" className={PRIMARY}>
              Create your room <ArrowRight className="size-5" aria-hidden />
            </a>
            <a href={REPOSITORY} className={SECONDARY}>
              Read the code
            </a>
          </div>
        </div>
      </div>
      <div className="relative z-20 border-chalk/15 border-t">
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
