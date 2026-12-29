import { useEffect, useRef } from "react";
import { clamp, isCalm, mix, onFrame, pageTop } from "../lib/motion.ts";

/**
 * The baseball that travels down the front page. It flies between the `BallStop`s in the page, in
 * order: where it is depends only on the scroll position, so it plays backwards too.
 */

interface StopProps {
  /** How high up the window (0 top, 1 bottom) this place is when the ball gets there. */
  at?: number;
  /** In a pinned scene (`data-pin`): from when to when, 0 to 1, the ball rests here. */
  pin?: readonly [number, number];
  /** How high it flies on its way here, in window heights. */
  arc?: number;
  /** How much closer to the viewer it comes on its way here. */
  near?: number;
  /** Its size and position: the ball is as wide as this element looks on screen. */
  className?: string;
}

/** A place the ball passes. Sends a `ball` event when it arrives, scrolling down. */
export function BallStop({ at = 0.55, pin, arc = 0.12, near = 0.4, className }: StopProps) {
  return (
    <span
      aria-hidden
      data-ball={JSON.stringify({ at, pin, arc, near })}
      className={`pointer-events-none aspect-square ${className ?? ""}`}
    />
  );
}

interface Stop {
  element: HTMLElement;
  y: number;
  arc: number;
  near: number;
}

const BOX = 320;

export function Ball() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const root = element?.parentElement;
    const ctx = element?.getContext("2d") ?? null;
    if (element === null || !root || ctx === null || isCalm()) return;

    let stops: Stop[] = [];
    let reached = -1;
    let before: { x: number; y: number } | null = null;
    // Which way the ball is turned: the columns of a rotation matrix.
    let turn = [1, 0, 0, 0, 1, 0, 0, 0, 1];

    const measure = () => {
      stops = [];
      for (const place of root.querySelectorAll<HTMLElement>("[data-ball]")) {
        const { at, pin, arc, near } = JSON.parse(place.dataset.ball ?? "{}");
        const section = place.closest<HTMLElement>("[data-pin]");
        const add = (y: number, lift: number) =>
          stops.push({
            element: place,
            y: Math.max(y, (stops.at(-1)?.y ?? -1) + 1),
            arc: lift,
            near,
          });
        if (pin !== undefined && section !== null) {
          const length = section.offsetHeight - window.innerHeight;
          add(pageTop(section) + pin[0] * length, arc);
          add(pageTop(section) + pin[1] * length, 0);
        } else {
          const box = place.getBoundingClientRect();
          add(box.top + window.scrollY + box.height / 2 - at * window.innerHeight, arc);
        }
      }
    };

    const stop = onFrame((y) => {
      const next = stops.findIndex((s) => s.y > y);
      const to = stops[next === -1 ? stops.length - 1 : Math.max(1, next)];
      const from = stops[next === -1 ? stops.length - 1 : Math.max(1, next) - 1];
      if (to === undefined || from === undefined) return;
      const linear = to === from ? 1 : clamp((y - from.y) / (to.y - from.y));
      const k = linear * linear * (3 - 2 * linear);
      const a = from.element.getBoundingClientRect();
      const b = to.element.getBoundingClientRect();
      const air = 4 * k * (1 - k);
      const x = mix(a.left + a.width / 2, b.left + b.width / 2, k);
      const top =
        mix(a.top + a.height / 2, b.top + b.height / 2, k) - to.arc * air * window.innerHeight;
      const size = mix(a.width, b.width, k) * (1 + to.near * air * (to.arc > 0 ? 1 : 0));

      const arrived = next === -1 ? stops.length - 1 : next - 1;
      if (arrived > reached) {
        for (const s of stops.slice(reached + 1, arrived + 1)) {
          s.element.dispatchEvent(new CustomEvent("ball", { bubbles: true }));
        }
      }
      reached = arrived;

      const seen = size > 3 && top > -size && top < window.innerHeight + size;
      element.style.visibility = seen ? "visible" : "hidden";
      element.style.transform = `translate3d(${x - BOX / 2}px, ${top - BOX / 2}px, 0) scale(${size / (BOX * 0.9)})`;
      if (before !== null && size > 3) {
        turn = roll(turn, (x - before.x) / size, (top - before.y) / size);
      }
      before = { x, y: top };
      if (seen) paintBall(ctx, element.width, turn);
      return undefined;
    });

    const sizes = new ResizeObserver(measure);
    sizes.observe(root);
    window.addEventListener("resize", measure);
    measure();
    return () => {
      stop();
      sizes.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  return (
    <canvas
      ref={canvas}
      width={BOX}
      height={BOX}
      style={{ width: BOX, height: BOX, visibility: "hidden" }}
      className="pointer-events-none fixed top-0 left-0 z-10 will-change-transform"
      aria-hidden
    />
  );
}

/** Rolls the ball as if it moved by (dx, dy) diameters over a table. */
function roll(m: number[], dx: number, dy: number): number[] {
  const angle = Math.min(0.7, Math.hypot(dx, dy) * 1.6);
  if (angle < 1e-4) return m;
  const length = Math.hypot(dx, dy);
  const ax = -dy / length;
  const ay = dx / length;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const t = 1 - c;
  const r = [
    t * ax * ax + c,
    t * ax * ay,
    s * ay,
    t * ax * ay,
    t * ay * ay + c,
    -s * ax,
    -s * ay,
    s * ax,
    c,
  ];
  return m.map((_, i) => {
    const row = Math.floor(i / 3) * 3;
    const column = i % 3;
    return (
      (r[row] ?? 0) * (m[column] ?? 0) +
      (r[row + 1] ?? 0) * (m[column + 3] ?? 0) +
      (r[row + 2] ?? 0) * (m[column + 6] ?? 0)
    );
  });
}

type Vec = readonly [number, number, number];

const SEAM_POINTS = 108;
/** The seam: one closed curve that wraps the sphere the way two leather halves meet. */
const SEAM: Vec[] = Array.from({ length: SEAM_POINTS }, (_, i) => {
  const t = (i / SEAM_POINTS) * Math.PI * 4;
  const bend = 0.44;
  const theta = Math.PI / 2 - (Math.PI / 2 - bend) * Math.cos(t);
  const phi = t / 2 + bend * Math.sin(2 * t);
  return [Math.sin(theta) * Math.cos(phi), Math.sin(theta) * Math.sin(phi), Math.cos(theta)];
});
const unit = ([x, y, z]: Vec): Vec => {
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
};
/** For each point, the two ends of its stitch, one on either side of the seam. */
const STITCHES: [Vec, Vec][] = SEAM.map((p, i) => {
  const n = SEAM[(i + 1) % SEAM_POINTS] as Vec;
  const along: Vec = [n[0] - p[0], n[1] - p[1], n[2] - p[2]];
  const side = unit([
    p[1] * along[2] - p[2] * along[1],
    p[2] * along[0] - p[0] * along[2],
    p[0] * along[1] - p[1] * along[0],
  ]);
  const end = (k: number): Vec =>
    unit([
      p[0] + side[0] * k - along[0] * 0.7,
      p[1] + side[1] * k - along[1] * 0.7,
      p[2] + side[2] * k - along[2] * 0.7,
    ]);
  return [end(0.1), end(-0.1)];
});

function paintBall(ctx: CanvasRenderingContext2D, box: number, m: number[]) {
  const c = box / 2;
  const r = box * 0.45;
  const see = ([x, y, z]: Vec): Vec => [
    c + r * ((m[0] ?? 0) * x + (m[1] ?? 0) * y + (m[2] ?? 0) * z),
    c + r * ((m[3] ?? 0) * x + (m[4] ?? 0) * y + (m[5] ?? 0) * z),
    (m[6] ?? 0) * x + (m[7] ?? 0) * y + (m[8] ?? 0) * z,
  ];
  const disc = (fill: CanvasGradient) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(c, c, r, 0, Math.PI * 2);
    ctx.fill();
  };
  ctx.clearRect(0, 0, box, box);
  const leather = ctx.createRadialGradient(c - r * 0.35, c - r * 0.45, r * 0.1, c, c, r);
  leather.addColorStop(0, "#ffffff");
  leather.addColorStop(0.55, "#f1efe2");
  leather.addColorStop(1, "#c9c7b2");
  disc(leather);

  ctx.lineCap = "round";
  ctx.strokeStyle = "#c33a24";
  ctx.lineWidth = box * 0.013;
  SEAM.forEach((point, i) => {
    const [x, y, z] = see(point);
    if (z < 0.04) return;
    const [one, two] = STITCHES[i] as [Vec, Vec];
    const [ax, ay] = see(one);
    const [bx, by] = see(two);
    ctx.globalAlpha = Math.min(1, z * 3);
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(x, y);
    ctx.lineTo(bx, by);
    ctx.stroke();
  });
  ctx.globalAlpha = 1;

  const shade = ctx.createRadialGradient(c - r * 0.3, c - r * 0.4, r * 0.5, c, c, r);
  shade.addColorStop(0, "rgb(30 26 20 / 0)");
  shade.addColorStop(0.75, "rgb(30 26 20 / 0.16)");
  shade.addColorStop(1, "rgb(20 17 12 / 0.62)");
  disc(shade);
}
