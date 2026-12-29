/**
 * A stadium lamp board: a scene is painted, tiny, into a hidden canvas with one pixel per lamp,
 * and the lamps follow it the way filaments do, quick to light and slower to fade.
 */

/** Paints one frame in white on black. `t` is in seconds; `w` × `h` is the size in lamps. */
export type Scene = (ctx: CanvasRenderingContext2D, w: number, h: number, t: number) => void;

const LEVELS = 20;
const FRAME_MS = 1000 / 30;
const RISE = 0.55;
const FALL = 0.2;
const TOUCH_RADIUS = 7;

export interface LampBoardOptions {
  cols: number;
  rows: number;
  scene: Scene;
  /** Shows the scene as it is at this second instead of moving. */
  still?: number | undefined;
}

/** Runs a board on `canvas` until the returned function is called. */
export function runLampBoard(
  canvas: HTMLCanvasElement,
  glow: HTMLCanvasElement,
  { cols, rows, scene, still }: LampBoardOptions,
): () => void {
  const source = document.createElement("canvas");
  source.width = cols;
  source.height = rows;
  const paint = source.getContext("2d", { willReadFrequently: true });
  const ctx = canvas.getContext("2d");
  glow.width = cols;
  glow.height = rows;
  const glowCtx = glow.getContext("2d");
  if (paint === null || ctx === null || glowCtx === null) return () => {};

  const level = new Float32Array(cols * rows);
  const drawn = new Int8Array(cols * rows).fill(-1);
  const glowPixels = glowCtx.createImageData(cols, rows);
  let sprites: HTMLCanvasElement[] = [];
  let pitch = 0;
  let pointer: { x: number; y: number } | null = null;
  let wave: { x: number; y: number; at: number } | null = null;
  let started = 0;
  let last = 0;
  let frame = 0;
  let visible = true;

  const resize = () => {
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const next = Math.max(2, Math.round((canvas.clientWidth * ratio) / cols));
    if (next === pitch) return;
    pitch = next;
    canvas.width = cols * pitch;
    canvas.height = rows * pitch;
    sprites = Array.from({ length: LEVELS + 1 }, (_, i) => lampSprite(pitch, i / LEVELS));
    drawn.fill(-1);
  };

  const draw = (now: number) => {
    const t = still ?? (now - started) / 1000;
    paint.fillStyle = "#000";
    paint.fillRect(0, 0, cols, rows);
    paint.fillStyle = "#fff";
    paint.strokeStyle = "#fff";
    scene(paint, cols, rows, t);
    const { data } = paint.getImageData(0, 0, cols, rows);
    const reach = wave === null ? 0 : (now - wave.at) / 9;
    if (reach > cols * 1.2) wave = null;

    for (let i = 0; i < level.length; i += 1) {
      const x = i % cols;
      const y = (i - x) / cols;
      let target = (data[i * 4] ?? 0) / 255;
      if (pointer !== null) {
        const distance = Math.hypot(x - pointer.x, y - pointer.y);
        if (distance < TOUCH_RADIUS) target = Math.max(target, 0.7 * (1 - distance / TOUCH_RADIUS));
      }
      if (wave !== null) {
        const edge = Math.abs(Math.hypot(x - wave.x, y - wave.y) - reach);
        if (edge < 2.5) target = Math.max(target, 0.9 * (1 - reach / (cols * 1.2)));
      }
      const current = level[i] ?? 0;
      const next =
        still !== undefined
          ? target
          : current + (target - current) * (target > current ? RISE : FALL);
      level[i] = next;
      const step = Math.round(next * LEVELS);
      if (step === drawn[i]) continue;
      drawn[i] = step;
      ctx.drawImage(sprites[step] as HTMLCanvasElement, x * pitch, y * pitch);
      glowPixels.data.set([255, 176, 46, step * 12], i * 4);
    }
    glowCtx.putImageData(glowPixels, 0, 0);
  };

  const tick = (now: number) => {
    frame = visible && still === undefined ? requestAnimationFrame(tick) : 0;
    if (now - last < FRAME_MS - 2) return;
    // Time spent off screen doesn't count: the scene goes on where you left it.
    if (started === 0) started = now;
    else if (now - last > 500) started += now - last;
    last = now;
    draw(now);
  };
  const restart = () => {
    if (frame === 0) frame = requestAnimationFrame(tick);
  };

  const at = (event: PointerEvent) => {
    const box = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - box.left) / box.width) * cols,
      y: ((event.clientY - box.top) / box.height) * rows,
    };
  };
  const onMove = (event: PointerEvent) => {
    if (event.pointerType === "mouse") pointer = at(event);
  };
  const onLeave = () => {
    pointer = null;
  };
  const onDown = (event: PointerEvent) => {
    wave = { ...at(event), at: performance.now() };
  };

  const sizes = new ResizeObserver(() => {
    resize();
    restart();
  });
  const views = new IntersectionObserver(([entry]) => {
    visible = entry?.isIntersecting ?? true;
    if (visible) restart();
  });
  resize();
  sizes.observe(canvas);
  views.observe(canvas);
  if (still === undefined) {
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("pointerdown", onDown);
  }
  restart();
  // Canvas text falls back to another face until the font is there.
  const font = document.fonts?.load('40px "League Gothic"');
  void font?.then(restart, () => {});

  return () => {
    visible = false;
    cancelAnimationFrame(frame);
    sizes.disconnect();
    views.disconnect();
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("pointerdown", onDown);
  };
}

function lampSprite(size: number, brightness: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return canvas;
  const c = size / 2;
  ctx.fillStyle = "#0f0f0f";
  ctx.fillRect(0, 0, size, size);
  const disc = (radius: number, fill: string | CanvasGradient, alpha: number) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(c, c, radius, 0, Math.PI * 2);
    ctx.fill();
  };
  disc(size * 0.36, "#262626", 1);
  if (brightness > 0) {
    const lit = ctx.createRadialGradient(c * 0.9, c * 0.85, 0, c, c, size * 0.46);
    lit.addColorStop(0, brightness > 0.6 ? "#fff7dc" : "#ffd98a");
    lit.addColorStop(0.45, "#ffc64a");
    lit.addColorStop(1, "#c9740f");
    disc(size * (0.34 + 0.1 * brightness), lit, Math.min(1, brightness * 1.1));
  }
  return canvas;
}

// ── Scenes ───────────────────────────────────────────────────────────────────

/** Fits `lines` of scoreboard lettering to the board and paints them. */
export function paintLines(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  lines: readonly string[],
): void {
  ctx.font = '100px "League Gothic", "Arial Narrow", Impact, sans-serif';
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  // League Gothic's capitals are 0.72 em tall.
  const cap = 0.72;
  const gap = Math.max(3, Math.round(h * 0.07));
  const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
  const byHeight = (h - gap * (lines.length + 1)) / lines.length / cap;
  const size = Math.min(byHeight, ((w - gap * 2) / widest) * 100);
  const line = size * cap;
  const top = (h - line * lines.length - gap * (lines.length - 1)) / 2;
  ctx.font = `${size}px "League Gothic", "Arial Narrow", Impact, sans-serif`;
  lines.forEach((text, i) => {
    ctx.fillText(text, gap, Math.round(top + line * (i + 1) + gap * i));
  });
}

type Point = readonly [number, number];
type Pose = Record<
  | "head"
  | "neck"
  | "hip"
  | "kneeL"
  | "footL"
  | "kneeR"
  | "footR"
  | "elbowL"
  | "handL"
  | "elbowR"
  | "handR",
  Point
>;

/** A pitcher facing right, one unit tall, feet at y = 0. */
const SET: Pose = {
  head: [0, 0.9],
  neck: [0, 0.76],
  hip: [0, 0.46],
  kneeL: [0.06, 0.24],
  footL: [0.07, 0],
  kneeR: [-0.05, 0.24],
  footR: [-0.07, 0],
  elbowL: [0.1, 0.58],
  handL: [0.15, 0.68],
  elbowR: [-0.09, 0.58],
  handR: [0.13, 0.66],
};
const LIFT: Pose = {
  ...SET,
  head: [-0.05, 0.9],
  neck: [-0.03, 0.76],
  hip: [-0.02, 0.46],
  kneeL: [0.21, 0.56],
  footL: [0.17, 0.3],
  handL: [0.12, 0.74],
  handR: [0.1, 0.72],
};
const STRIDE: Pose = {
  head: [0.03, 0.82],
  neck: [0.04, 0.68],
  hip: [0.12, 0.4],
  kneeL: [0.38, 0.33],
  footL: [0.54, 0.05],
  kneeR: [-0.07, 0.2],
  footR: [-0.2, 0],
  elbowL: [0.26, 0.7],
  handL: [0.44, 0.73],
  elbowR: [-0.17, 0.7],
  handR: [-0.31, 0.85],
};
const RELEASE: Pose = {
  head: [0.47, 0.8],
  neck: [0.4, 0.66],
  hip: [0.3, 0.39],
  kneeL: [0.53, 0.24],
  footL: [0.54, 0],
  kneeR: [0.08, 0.2],
  footR: [-0.12, 0.05],
  elbowL: [0.27, 0.5],
  handL: [0.36, 0.42],
  elbowR: [0.52, 0.8],
  handR: [0.72, 0.86],
};
const FOLLOW: Pose = {
  head: [0.64, 0.66],
  neck: [0.53, 0.58],
  hip: [0.36, 0.41],
  kneeL: [0.53, 0.22],
  footL: [0.54, 0],
  kneeR: [0.16, 0.28],
  footR: [0, 0.34],
  elbowL: [0.37, 0.46],
  handL: [0.28, 0.4],
  elbowR: [0.68, 0.42],
  handR: [0.6, 0.24],
};
const DELIVERY: readonly [number, Pose][] = [
  [0, SET],
  [0.5, SET],
  [1.1, LIFT],
  [1.4, LIFT],
  [1.8, STRIDE],
  [2, RELEASE],
  [2.25, FOLLOW],
  [9, FOLLOW],
];
/** When the ball leaves the hand, in seconds from the start of the delivery. */
const RELEASE_AT = 2;

function poseAt(t: number): Pose {
  const next = DELIVERY.findIndex(([at]) => at > t);
  if (next <= 0) return next === 0 ? SET : FOLLOW;
  const [from, a] = DELIVERY[next - 1] as [number, Pose];
  const [to, b] = DELIVERY[next] as [number, Pose];
  const linear = (t - from) / (to - from);
  const k = linear * linear * (3 - 2 * linear);
  const pose = {} as Record<keyof Pose, Point>;
  for (const joint of Object.keys(a) as (keyof Pose)[]) {
    const [ax, ay] = a[joint];
    const [bx, by] = b[joint];
    pose[joint] = [ax + (bx - ax) * k, ay + (by - ay) * k];
  }
  return pose;
}

function paintPitcher(
  ctx: CanvasRenderingContext2D,
  x: number,
  ground: number,
  size: number,
  t: number,
): void {
  const pose = poseAt(t);
  const to = ([px, py]: Point): Point => [x + px * size, ground - py * size];
  const limb = (width: number, ...joints: (keyof Pose)[]) => {
    ctx.lineWidth = Math.max(1.6, width * size);
    ctx.beginPath();
    joints.forEach((joint, i) => {
      const [px, py] = to(pose[joint]);
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    });
    ctx.stroke();
  };
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  limb(0.13, "neck", "hip");
  limb(0.075, "hip", "kneeL", "footL");
  limb(0.075, "hip", "kneeR", "footR");
  limb(0.055, "neck", "elbowL", "handL");
  limb(0.055, "neck", "elbowR", "handR");
  const [hx, hy] = to(pose.head);
  const r = size * 0.075;
  ctx.beginPath();
  ctx.arc(hx, hy, r, 0, Math.PI * 2);
  ctx.fill();
  // The cap's brim shows which way they face.
  ctx.fillRect(hx, hy - r, r * 1.9, Math.max(1, r * 0.5));
  if (t < RELEASE_AT) ball(ctx, to(pose.handR), size * 0.05);
}

function ball(ctx: CanvasRenderingContext2D, [x, y]: Point, radius: number): void {
  ctx.beginPath();
  ctx.arc(x, y, Math.max(1.4, radius), 0, Math.PI * 2);
  ctx.fill();
}

const FLIGHT = 0.9;
const HOLD = 8;
const FADE = 0.5;

/** A pitcher throws, and the words light up in the ball's wake. Starts with the ball in the air. */
export function pitchScene(lines: readonly string[]): Scene {
  const windup = FLIGHT + HOLD + FADE;
  const length = windup + RELEASE_AT;
  return (ctx, w, h, elapsed) => {
    const t = elapsed % length;
    const size = h * 0.86;
    const mound = Math.max(size * 0.32, w * 0.06);
    const handX = mound + 0.72 * size;
    const y = h * 0.93 - 0.86 * size;
    if (t < windup) {
      paintLines(ctx, w, h, lines);
      if (t < FLIGHT) {
        const x = handX + (w + 12 - handX) * (t / FLIGHT);
        // Left of the hand, the words follow the ball's own pace a moment later.
        const lit = t / FLIGHT < 0.3 ? handX * (t / FLIGHT / 0.3) : x;
        ctx.fillStyle = "#000";
        ctx.fillRect(lit, 0, w, h);
        ctx.fillStyle = "#fff";
        const height = y + (h * 0.5 - y) * (t / FLIGHT);
        ctx.lineWidth = 1.5;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x - 14, height);
        ctx.lineTo(x, height);
        ctx.stroke();
        ball(ctx, [x, height], h * 0.045);
      } else if (t > FLIGHT + HOLD) {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, w * ((t - FLIGHT - HOLD) / FADE), h);
      }
      return;
    }
    paintPitcher(ctx, mound, h * 0.93, size, t - windup);
  };
}

/** The moment `pitchScene` shows all its words, for people who prefer no motion. */
export const PITCH_STILL = FLIGHT + 1;

/** A pitcher warming up: throw after throw. */
export const warmupScene: Scene = (ctx, w, h, elapsed) => {
  const t = elapsed % 4;
  const size = h * 0.86;
  const mound = size * 0.36;
  const ground = h * 0.94;
  paintPitcher(ctx, mound, ground, size, t);
  if (t >= RELEASE_AT) {
    const x = mound + 0.72 * size + (t - RELEASE_AT) * w * 1.4;
    if (x < w + 4) ball(ctx, [x, ground - 0.8 * size], size * 0.05);
  }
};

const BURSTS = [
  { at: 0.3, x: 0.2, y: 0.34, size: 0.42 },
  { at: 0.9, x: 0.78, y: 0.3, size: 0.5 },
  { at: 1.5, x: 0.48, y: 0.42, size: 0.62 },
  { at: 6.6, x: 0.14, y: 0.4, size: 0.4 },
  { at: 7.2, x: 0.86, y: 0.36, size: 0.45 },
] as const;
const RISING = 0.5;
const SHOW_LENGTH = 9;

/** Fireworks over the outfield, and then the call that starts a game. */
export const finaleScene: Scene = (ctx, w, h, elapsed) => {
  const t = elapsed % SHOW_LENGTH;
  if (t > 2.3) {
    paintLines(ctx, w, h, ["PLAY BALL"]);
    // The words are lit from the middle outward.
    const open = Math.min(1, (t - 2.3) / 0.7) * (w / 2);
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, w / 2 - open, h);
    ctx.fillRect(w / 2 + open, 0, w, h);
    ctx.fillStyle = "#fff";
  }
  for (const burst of BURSTS) {
    const age = t - burst.at;
    if (age < 0 || age > 2) continue;
    const x = burst.x * w;
    const top = burst.y * h;
    if (age < RISING) {
      const y = h + (top - h) * Math.sin(((age / RISING) * Math.PI) / 2);
      ctx.fillRect(Math.round(x), Math.round(y), 1.5, 4);
      continue;
    }
    const life = (age - RISING) / 1.5;
    const reach = burst.size * h * (1 - (1 - life) ** 3);
    ctx.globalAlpha = Math.max(0, 1 - life * life);
    for (let ring = 1; ring <= 3; ring += 1) {
      const sparks = ring * 7;
      for (let i = 0; i < sparks; i += 1) {
        const angle = (i / sparks) * Math.PI * 2 + ring;
        const r = (reach * ring) / 3;
        ctx.fillRect(
          Math.round(x + Math.cos(angle) * r * 1.15),
          Math.round(top + Math.sin(angle) * r + life * life * h * 0.16),
          1.5,
          1.5,
        );
      }
    }
    ctx.globalAlpha = 1;
  }
};

/** `finaleScene` with its words lit, for people who prefer no motion. */
export const FINALE_STILL = 4;
