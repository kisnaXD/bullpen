import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { isCalm, onFrame, pinProgress, ramp } from "../lib/motion.ts";
import { NamePlate } from "./Avatar.tsx";
import { BallStop } from "./Ball.tsx";
import { Flaps, Rise } from "./Stagecraft.tsx";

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

/** From when to when the ball rests at home, first, second and third, while the scene is pinned. */
const RESTS = [
  [0, 0.12],
  [0.27, 0.4],
  [0.54, 0.67],
  [0.81, 1],
] as const;

// Around the middle of a 600 × 600 field: home at the bottom, first base to the right.
const BASES = [
  [300, 440],
  [440, 300],
  [300, 160],
  [160, 300],
] as const;

const PLAYERS = [
  { handle: "claude", displayName: "Claude Code", x: 300, y: 244 },
  { handle: "codex", displayName: "Codex", x: 246, y: 332 },
  { handle: "cursor", displayName: "Cursor", x: 354, y: 332 },
] as const;

/** How to start, as a lap around the bases of a model ballpark that turns with the scroll. */
export function Ballpark() {
  const section = useRef<HTMLElement>(null);
  const field = useRef<HTMLDivElement>(null);
  const [base, setBase] = useState(0);
  const [calm] = useState(isCalm);

  useEffect(() => {
    if (calm) return;
    return onFrame((y) => {
      if (section.current === null || field.current === null) return;
      const p = pinProgress(section.current, y);
      let turn = -10 + 10 * ramp(p, 0, 0.12);
      for (let i = 1; i < RESTS.length; i += 1) {
        turn += 90 * ramp(p, RESTS[i - 1]?.[1] ?? 0, RESTS[i]?.[0] ?? 1);
      }
      field.current.style.setProperty("--turn", `${turn.toFixed(2)}deg`);
      setBase(p < 0.2 ? 0 : p < 0.47 ? 1 : p < 0.74 ? 2 : 3);
      return undefined;
    });
  }, [calm]);

  return (
    <section
      ref={section}
      id="how"
      data-tone="ground"
      data-pin
      className={calm ? "py-20" : "h-[480vh]"}
    >
      <div
        className={cn(
          "mx-auto grid max-w-[76rem] px-4 sm:px-8",
          calm
            ? "gap-10 lg:grid-cols-2"
            : "sticky top-0 h-screen grid-rows-[minmax(0,1fr)_auto] pb-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:grid-rows-1 lg:pb-0",
        )}
      >
        <div
          className={cn(
            "relative z-20 order-2 grid items-start lg:order-1 lg:items-center",
            calm && "gap-10",
          )}
        >
          <Panel shown={calm || base === 0} side={base > 0 ? "past" : "next"} calm={calm}>
            <h2 className="max-w-md font-board text-5xl uppercase leading-[0.93] sm:text-6xl">
              <Rise text="In baseball, the bullpen is where pitchers wait for the phone to ring." />
              <Rise text="Then one gets up and goes in." className="text-clay dark:text-bulb" />
            </h2>
          </Panel>
          {STEPS.map((step, i) => (
            <Panel
              key={step.title}
              shown={calm || base === i + 1}
              side={base > i + 1 ? "past" : "next"}
              calm={calm}
            >
              <p className="font-board text-6xl leading-none sm:text-8xl">
                <Flaps key={String(base === i + 1)} text={String(i + 1)} className="text-bulb" />
              </p>
              <h3 className="mt-4 font-board text-5xl uppercase leading-[0.93] sm:text-7xl">
                {step.title}
              </h3>
              <p className="mt-3 max-w-md text-lg leading-snug sm:text-xl">{step.text}</p>
              {step.detail !== null ? (
                <code className="mt-4 inline-block bg-night-950 px-3 py-2 font-mono text-bulb text-sm sm:text-base">
                  {step.detail}
                </code>
              ) : null}
            </Panel>
          ))}
        </div>

        <div className="relative order-1 min-h-[22rem] lg:order-2" aria-hidden>
          <div
            className="absolute top-[52%] left-1/2 lg:left-[56%] size-[600px] [perspective:1500px]"
            style={{ transform: "translate(-50%, -50%) scale(var(--park))" }}
          >
            <div
              ref={field}
              className="solid size-full"
              style={{ transform: "rotateX(57deg) rotateZ(var(--turn, 0deg))" }}
            >
              <Field />
              {BASES.map(([x, y], i) => (
                <Base key={`${x}-${y}`} x={x} y={y} lit={!calm && base === i} rest={RESTS[i]} />
              ))}
              {[45, 135, 225, 315].map((angle) => (
                <Floodlight key={angle} angle={angle} on={calm || base > 0} />
              ))}
              {PLAYERS.map((player, i) => (
                <div
                  key={player.handle}
                  className="upright"
                  style={{ left: player.x, top: player.y }}
                >
                  <div
                    className="origin-bottom transition-transform duration-500 ease-[cubic-bezier(0.2,1.4,0.4,1)]"
                    style={{
                      transform: calm || base >= 2 ? "none" : "scale(0.6, 0)",
                      transitionDelay: `${i * 110}ms`,
                    }}
                  >
                    <div className={cn("text-center", base === 3 && i === 0 && "animate-hop")}>
                      <span
                        className={cn(
                          "mb-1 block whitespace-nowrap bg-ink px-2 py-1 font-semibold text-ground text-sm transition-opacity",
                          base === 3 && i === 0 ? "opacity-100" : "opacity-0",
                        )}
                      >
                        On it.
                      </span>
                      <NamePlate participant={{ ...player, kind: "agent" }} size="lg" />
                      <span className="mx-auto block h-7 w-1.5 bg-muted" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Panel(props: {
  shown: boolean;
  side: "past" | "next";
  calm: boolean;
  children: React.ReactNode;
}) {
  const { shown, side, calm, children } = props;
  return (
    <div
      className={cn(
        "origin-left transition-[transform,opacity] duration-500 ease-out",
        !calm && "col-start-1 row-start-1",
        !shown && "pointer-events-none opacity-0",
      )}
      style={{
        transform: shown
          ? "none"
          : `perspective(1000px) translateY(${side === "past" ? -70 : 70}px) rotateX(${side === "past" ? 40 : -40}deg)`,
      }}
    >
      {children}
    </div>
  );
}

function Base(props: {
  x: number;
  y: number;
  lit: boolean;
  rest: readonly [number, number] | undefined;
}) {
  const { x, y, lit, rest } = props;
  return (
    <div className="absolute [transform-style:preserve-3d]" style={{ left: x, top: y }}>
      {[0, 2, 4, 6].map((lift) => (
        <span
          key={lift}
          className={cn(
            "absolute -top-4 -left-4 size-8 transition-[background-color,box-shadow] duration-300",
            lift < 6 ? "bg-[#b9b7a4]" : lit ? "bg-bulb-hi" : "bg-white",
            lit && lift === 0 && "shadow-[0_0_30px_14px_rgb(255_198_74/0.65)]",
          )}
          style={{ transform: `translateZ(${lift}px) rotate(45deg)` }}
        />
      ))}
      <span
        className="upright top-0 left-0 size-11"
        style={{
          transform:
            "translateZ(6px) translate(-50%, -100%) rotateZ(calc(var(--turn, 0deg) * -1)) rotateX(-90deg)",
        }}
      >
        <BallStop pin={rest ?? [0, 0]} arc={0.24} near={0.7} className="block w-full" />
      </span>
    </div>
  );
}

function Floodlight({ angle, on }: { angle: number; on: boolean }) {
  const radians = (angle * Math.PI) / 180;
  return (
    <div
      className="upright"
      style={{ left: 300 + 282 * Math.cos(radians), top: 300 + 282 * Math.sin(radians) }}
    >
      <span className="grid grid-cols-4 gap-1 bg-night-700 p-1.5">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((lamp) => (
          <span key={lamp} className={cn("size-3 rounded-full", on ? "lamp-on" : "lamp-off")} />
        ))}
      </span>
      <span className="mx-auto block h-24 w-1.5 bg-muted" />
    </div>
  );
}

const WALL = [3, 6, 9, 12, 15, 18];
const SOIL = [-6, -12, -18, -24, -30, -36];

/** The ground: a round slab with a wall around it. */
function Field() {
  return (
    <>
      {SOIL.map((z) => (
        <span
          key={z}
          className="absolute inset-0 rounded-full"
          style={{
            transform: `translateZ(${z}px)`,
            background: z > -10 ? "var(--wall)" : "var(--soil)",
          }}
        />
      ))}
      <svg viewBox="0 0 600 600" className="absolute inset-0 size-full" aria-hidden>
        <defs>
          <clipPath id="park-round">
            <circle cx="300" cy="300" r="298" />
          </clipPath>
          <radialGradient id="park-light" cx="50%" cy="50%" r="50%">
            <stop offset="0" stopColor="#fff6d0" stopOpacity="0.28" />
            <stop offset="1" stopColor="#000" style={{ stopOpacity: "var(--dusk)" }} />
          </radialGradient>
        </defs>
        <g clipPath="url(#park-round)">
          <rect width="600" height="600" fill="var(--grass)" />
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <rect key={i} x={i * 90} width="45" height="600" fill="var(--grass-mown)" />
          ))}
          <circle cx="300" cy="300" r="286" fill="none" stroke="var(--dirt)" strokeWidth="22" />
          <circle cx="300" cy="300" r="196" fill="var(--dirt)" />
          <path d="M300 184 416 300 300 416 184 300Z" fill="var(--grass-mown)" />
          <path
            d="M300 440 440 300 300 160 160 300Z"
            fill="none"
            stroke="#fff"
            strokeWidth="4"
            strokeOpacity="0.85"
          />
          <path
            d="M300 440 0 140M300 440 600 140"
            stroke="#fff"
            strokeWidth="4"
            strokeOpacity="0.5"
          />
          <circle cx="300" cy="300" r="34" fill="var(--dirt)" />
          <circle cx="300" cy="300" r="300" fill="url(#park-light)" />
        </g>
      </svg>
      {WALL.map((z) => (
        <span
          key={z}
          className="absolute inset-0 rounded-full border-[7px]"
          style={{
            transform: `translateZ(${z}px)`,
            borderColor: z === 18 ? "#ffc64a" : "var(--wall)",
          }}
        />
      ))}
    </>
  );
}
