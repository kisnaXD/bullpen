import { type ReactNode, useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn.ts";
import { ease, isCalm, mix, onFrame, pinProgress, ramp, wake } from "../lib/motion.ts";
import { BallStop } from "./Ball.tsx";
import { Diamond } from "./Diamond.tsx";
import { Rise } from "./Stagecraft.tsx";

const CARDS: { title: string; text: string; art: ReactNode }[] = [
  {
    title: "Risky steps wait for you",
    text: "Agents are told to ask before they push, delete or spend. You answer in the chat, and Claude Code can't go past its own permission checks without you.",
    art: <ApproveArt />,
  },
  {
    title: "A daily limit for each agent",
    text: "Set how much an agent may read and write in the room each day. Past that, it stops and tells you.",
    art: <LimitArt />,
  },
  {
    title: "You decide who can change files",
    text: "When you connect a computer, choose for each agent. The answer starts at no.",
    art: <FilesArt />,
  },
  {
    title: "Everything stays on the record",
    text: "Search it, replay a whole afternoon message by message, or save it as a file.",
    art: <RecordArt />,
  },
];

const GAP = 24;

/** What you control, dealt onto the table like a pack of baseball cards. */
export function Cards() {
  const section = useRef<HTMLElement>(null);
  const table = useRef<HTMLUListElement>(null);
  const [calm] = useState(isCalm);

  useEffect(() => {
    const list = table.current;
    if (calm || list === null) return;
    const cards = [...list.children] as HTMLElement[];
    const lean = cards.map(() => ({ x: 0, y: 0, toX: 0, toY: 0 }));
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      cards.forEach((card, i) => {
        const box = card.getBoundingClientRect();
        const x = (event.clientX - box.left) / box.width - 0.5;
        const y = (event.clientY - box.top) / box.height - 0.5;
        const over = Math.abs(x) < 0.5 && Math.abs(y) < 0.5;
        const l = lean[i];
        if (l !== undefined) [l.toX, l.toY] = over ? [-y * 18, x * 22] : [0, 0];
      });
      wake();
    };
    const stop = onFrame((y, dt) => {
      if (section.current === null) return;
      const p = pinProgress(section.current, y);
      const width = cards[0]?.offsetWidth ?? 0;
      const room = list.offsetWidth;
      // Side by side where they fit; otherwise each new card lands on the last.
      const spread = room >= width * 4 + GAP * 3;
      let moving = false;
      cards.forEach((card, i) => {
        const k = ramp(p, 0.03 + i * 0.19, 0.25 + i * 0.19);
        const l = lean[i];
        if (l === undefined) return;
        l.x = ease(l.x, l.toX, dt, 8);
        l.y = ease(l.y, l.toY, dt, 8);
        if (Math.abs(l.x - l.toX) + Math.abs(l.y - l.toY) > 0.05) moving = true;
        const side = i - 1.5;
        const x = mix(spread ? 0 : room * 0.25, spread ? side * (width + GAP) : side * 7, k);
        const lift = Math.sin(k * Math.PI);
        const down = mix(window.innerHeight * 0.62 - i * 4, spread ? Math.abs(side) * 9 : i * 5, k);
        const z = mix(-i * 3, spread ? 0 : i * 4, k) + lift * 190;
        card.style.transform =
          `translate3d(${x}px, ${down - lift * 60}px, ${z}px) ` +
          `rotateZ(${mix(-14, side * (spread ? 2.2 : 1.8), k)}deg) ` +
          `rotateX(${l.x + lift * 14}deg) rotateY(${mix(180, 0, k) + l.y}deg)`;
      });
      return moving;
    });
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      stop();
      window.removeEventListener("pointermove", onMove);
    };
  }, [calm]);

  return (
    <section
      ref={section}
      data-tone="#a83f1d"
      data-pin
      className={calm ? "px-4 py-20" : "h-[400vh]"}
    >
      <div className={calm ? "" : "sticky top-0 flex h-screen flex-col overflow-clip pt-[7vh]"}>
        <h2 className="relative z-20 px-4 text-center font-board text-6xl uppercase leading-[0.92] sm:text-8xl">
          <Rise text="You run the team" />
        </h2>
        <BallStop
          pin={[0.02, 0.05]}
          arc={0.2}
          near={0.8}
          className="absolute bottom-[8%] left-[12%] w-20"
        />
        <BallStop
          pin={[0.86, 0.97]}
          arc={0.5}
          near={1.2}
          className="absolute right-[6%] bottom-[6%] w-14"
        />
        <ul
          ref={table}
          className={
            calm
              ? "mx-auto mt-10 flex max-w-[80rem] flex-wrap justify-center gap-6"
              : "relative z-20 mx-auto mt-[5vh] w-full max-w-[80rem] flex-1 [perspective:1600px]"
          }
        >
          {CARDS.map((card) => (
            <li
              key={card.title}
              className={cn(
                "h-[min(25rem,66vh)] w-[min(18rem,76vw)] [transform-style:preserve-3d]",
                calm
                  ? "relative"
                  : "absolute top-0 left-1/2 -ml-[min(9rem,38vw)] will-change-transform",
              )}
            >
              <div className="card-face flex flex-col bg-chalk p-3 text-turf-950 shadow-[0_18px_40px_-12px_rgb(0_0_0/0.55)]">
                <div className="card-art relative h-[50%] shrink-0 overflow-hidden rounded-[5px] bg-turf-900">
                  {card.art}
                </div>
                <h3 className="mt-3.5 px-1 font-board text-3xl uppercase leading-[0.95]">
                  {card.title}
                </h3>
                <p className="mt-2 px-1 text-[0.9375rem] leading-snug">{card.text}</p>
              </div>
              <div
                aria-hidden
                className="card-face flex items-center justify-center border-[10px] border-chalk bg-turf-900 text-bulb"
                style={{ transform: "rotateY(180deg)" }}
              >
                <Diamond bases={3} className="size-28" />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ApproveArt() {
  return (
    <div
      aria-hidden
      className="flex h-full items-center justify-center font-semibold text-sm text-turf-950"
    >
      <div className="relative w-48 bg-turf-700 p-3 text-chalk">
        Delete 2 tables?
        <div className="mt-3 flex gap-2">
          <span className="animate-[press_4s_infinite] bg-chalk px-3 py-1.5 text-turf-950">
            Approve
          </span>
          <span className="border border-chalk/40 px-3 py-1.5">Deny</span>
        </div>
        <svg
          viewBox="0 0 24 24"
          aria-hidden
          className="absolute top-14 left-16 size-7 animate-[point_4s_ease-in-out_infinite]"
        >
          <path
            d="M4 2 20 12 12.5 13.5 9 21Z"
            fill="#fff"
            stroke="#0b241b"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </svg>
      </div>
    </div>
  );
}

function LimitArt() {
  return (
    <svg viewBox="0 0 240 150" className="size-full" aria-hidden>
      <path d="M40 122a80 80 0 0 1 160 0" fill="none" stroke="#2a4c3c" strokeWidth="20" />
      <path d="M169 59a80 80 0 0 1 31 63" fill="none" stroke="#d95f38" strokeWidth="20" />
      <g
        className="animate-[needle_5s_ease-in-out_infinite]"
        style={{ transformOrigin: "120px 122px" }}
      >
        <path d="M116 122 120 52 124 122Z" fill="#ffc64a" />
      </g>
      <circle cx="120" cy="122" r="9" fill="#ffc64a" />
    </svg>
  );
}

function FilesArt() {
  return (
    <div
      aria-hidden
      className="flex h-full flex-col justify-center gap-2.5 px-6 font-semibold text-chalk text-sm"
    >
      {["Claude Code", "Codex", "Cursor"].map((name, i) => (
        <div key={name} className="flex items-center justify-between">
          {name}
          <span className="h-6 w-[60px] bg-turf-950 p-1">
            <span
              className={cn(
                "block h-4 w-4 bg-bulb",
                i === 0 ? "animate-[switch_5s_ease-in-out_infinite]" : "bg-turf-600",
              )}
            />
          </span>
        </div>
      ))}
    </div>
  );
}

function RecordArt() {
  return (
    <svg viewBox="0 0 240 150" className="size-full" aria-hidden>
      <rect x="35" y="25" width="170" height="104" rx="6" fill="#2a4c3c" />
      <path d="M85 98H155" stroke="#0b241b" strokeWidth="5" />
      {[85, 155].map((x) => (
        <g
          key={x}
          className="animate-[reel_5s_linear_infinite]"
          style={{ transformOrigin: `${x}px 72px` }}
        >
          <circle cx={x} cy="72" r="27" fill="#0b241b" />
          <path
            d={`M${x} 50V94M${x - 19} 61 ${x + 19} 83M${x - 19} 83 ${x + 19} 61`}
            stroke="#ffc64a"
            strokeWidth="5"
          />
          <circle cx={x} cy="72" r="8" fill="#f3f7ec" />
        </g>
      ))}
    </svg>
  );
}
