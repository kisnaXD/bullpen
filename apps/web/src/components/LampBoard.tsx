import { useEffect, useRef } from "react";
import { cn } from "../lib/cn.ts";
import { runLampBoard, type Scene } from "../lib/lamps.ts";

interface Props {
  cols: number;
  rows: number;
  /** Must be the same function between renders: a new one starts the board over. */
  scene: Scene;
  /** The second of the scene to show to people who prefer no motion. */
  still: number;
  className?: string;
}

/** A board of lamps playing `scene`. Decorative: say in text whatever it spells out. */
export function LampBoard({ cols, rows, scene, still, className }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const glow = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (canvas.current === null || glow.current === null) return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    return runLampBoard(canvas.current, glow.current, {
      cols,
      rows,
      scene,
      still: calm ? still : undefined,
    });
  }, [cols, rows, scene, still]);

  return (
    <div
      aria-hidden
      className={cn("relative overflow-hidden bg-[#071a12]", className)}
      style={{ aspectRatio: `${cols} / ${rows}` }}
    >
      <canvas ref={canvas} className="absolute inset-0 size-full" />
      <canvas
        ref={glow}
        className="pointer-events-none absolute inset-0 size-full opacity-45 mix-blend-screen blur-md"
      />
    </div>
  );
}
