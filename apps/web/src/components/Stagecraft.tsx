import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { ease, entering, isCalm, onFrame, useSeen, wake } from "../lib/motion.ts";

/** A headline whose words swing up like panels on a board when it comes into view. */
export function Rise({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useSeen(ref);
  return (
    <span ref={ref} data-seen={seen} className={cn("rise", className)}>
      {text.split(" ").map((word, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the words never move.
        <span key={i}>
          <span className="rise-word" style={{ transitionDelay: `${i * 55}ms` }}>
            {word}
          </span>{" "}
        </span>
      ))}
    </span>
  );
}

const LETTERS = "ABCDEFGHIKLMNOPRSTUVY0123456789";

/** Split-flap lettering: every letter flips through others before it settles. */
export function Flaps({ text, className }: { text: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const seen = useSeen(ref);

  useEffect(() => {
    if (ref.current === null || isCalm()) return;
    const cells = [...ref.current.children].filter((c) => c.classList.contains("flap"));
    if (!seen) {
      for (const cell of cells) cell.textContent = "";
      return;
    }
    const timers = cells.flatMap((cell, i) => {
      const final = text[i] ?? "";
      const flips = 3 + (i % 3);
      return Array.from({ length: flips }, (_, flip) =>
        setTimeout(
          () => {
            cell.textContent =
              flip === flips - 1
                ? final
                : (LETTERS[Math.floor(Math.random() * LETTERS.length)] ?? "");
            cell.animate(
              [
                { transform: "rotateX(-85deg)", filter: "brightness(0.5)" },
                { transform: "rotateX(0)", filter: "brightness(1)" },
              ],
              { duration: 110, easing: "ease-out" },
            );
          },
          i * 38 + flip * 105,
        ),
      );
    });
    return () => {
      for (const timer of timers) clearTimeout(timer);
      cells.forEach((cell, i) => {
        cell.textContent = text[i] ?? "";
      });
    };
  }, [text, seen]);

  return (
    <span ref={ref} className={cn("inline-flex flex-wrap gap-[0.05em]", className)}>
      <span className="sr-only">{text}</span>
      {[...text].map((letter, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: cells stay where they are.
        <span key={i} aria-hidden className={letter === " " ? "flap opacity-0" : "flap"}>
          {letter}
        </span>
      ))}
    </span>
  );
}

interface TiltProps {
  children: ReactNode;
  className?: string;
  /** How it leans at rest, in degrees around the x and y axes. */
  rest?: readonly [number, number];
  /** How it leans when it enters at the bottom of the window. */
  from?: readonly [number, number];
  /** How far it follows the mouse, in degrees. */
  follow?: number;
}

/** Something solid that swings into place as it scrolls in, and then leans toward the mouse. */
export function Tilt({ children, className, rest = [0, 0], from = rest, follow = 6 }: TiltProps) {
  const frame = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const [restX, restY] = rest;
  const [fromX, fromY] = from;

  useEffect(() => {
    const outer = frame.current;
    const inner = body.current;
    if (outer === null || inner === null || isCalm()) return;
    let aim = { x: 0, y: 0 };
    const lean = { x: 0, y: 0 };
    const onMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      aim = {
        x: (0.5 - event.clientY / window.innerHeight) * follow,
        y: (event.clientX / window.innerWidth - 0.5) * follow,
      };
      wake();
    };
    const stop = onFrame((y, dt) => {
      lean.x = ease(lean.x, aim.x, dt, 6);
      lean.y = ease(lean.y, aim.y, dt, 6);
      const k = entering(outer, y, 0.8);
      const left = (1 - k) ** 2;
      const rx = restX + (fromX - restX) * left + lean.x;
      const ry = restY + (fromY - restY) * left + lean.y;
      inner.style.transform = `translateY(${left * 90}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
      return Math.abs(lean.x - aim.x) + Math.abs(lean.y - aim.y) > 0.02;
    });
    window.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      stop();
      window.removeEventListener("pointermove", onMove);
    };
  }, [restX, restY, fromX, fromY, follow]);

  return (
    <div ref={frame} className={cn("[perspective:1400px]", className)}>
      <div
        ref={body}
        className="solid"
        style={{ transform: `rotateX(${restX}deg) rotateY(${restY}deg)` }}
      >
        {children}
      </div>
    </div>
  );
}

/** Gives the flat shape in `className` a thickness, by stacking copies of it behind the front. */
export function Thick({
  depth,
  layers = 8,
  className,
}: {
  depth: number;
  layers?: number;
  className: string;
}) {
  return Array.from({ length: layers }, (_, i) => (
    <span
      // biome-ignore lint/suspicious/noArrayIndexKey: identical layers.
      key={i}
      aria-hidden
      className={cn("absolute inset-0", className)}
      style={{ transform: `translateZ(${-((i + 1) / layers) * depth}px)` }}
    />
  ));
}
