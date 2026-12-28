import { type RefObject, useEffect, useState } from "react";

/**
 * One clock for everything on the front page that follows the scroll, so it all moves together.
 * It eases the scroll position and stops by itself once nothing is moving.
 */

/** Gets the eased scroll position; returns true while it still needs frames of its own. */
type Frame = (y: number, dt: number) => boolean | undefined;

const frames = new Set<Frame>();
let eased = 0;
let last = 0;
let request = 0;

export const clamp = (value: number, low = 0, high = 1) => Math.min(high, Math.max(low, value));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
/** Eases in and out between `from` and `to`. */
export const ramp = (value: number, from: number, to: number) => {
  const k = clamp((value - from) / (to - from));
  return k * k * (3 - 2 * k);
};
/** Moves `from` toward `to` at the same pace on fast and slow screens. */
export const ease = (from: number, to: number, dt: number, speed = 9) =>
  mix(from, to, 1 - Math.exp(-speed * dt));

/** Whether this visitor asked their system for less motion. */
export function isCalm(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function tick(now: number) {
  const dt = Math.min(0.05, last === 0 ? 0.016 : (now - last) / 1000);
  last = now;
  eased = isCalm() ? window.scrollY : ease(eased, window.scrollY, dt, 11);
  let moving = Math.abs(eased - window.scrollY) > 0.3;
  if (!moving) eased = window.scrollY;
  for (const frame of frames) if (frame(eased, dt) === true) moving = true;
  request = moving ? requestAnimationFrame(tick) : 0;
  if (!moving) last = 0;
}

/** Asks for another frame, for changes that don't come from scrolling. */
export function wake() {
  if (request === 0 && frames.size > 0) request = requestAnimationFrame(tick);
}

export function onFrame(frame: Frame): () => void {
  if (frames.size === 0) {
    eased = window.scrollY;
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", wake);
  }
  frames.add(frame);
  wake();
  return () => {
    frames.delete(frame);
    if (frames.size > 0) return;
    window.removeEventListener("scroll", wake);
    window.removeEventListener("resize", wake);
    cancelAnimationFrame(request);
    request = 0;
    last = 0;
  };
}

/** The top of an element in the page. */
export const pageTop = (element: Element) => element.getBoundingClientRect().top + window.scrollY;

/** How far a tall section with a pinned scene has been scrolled through, from 0 to 1. */
export function pinProgress(section: HTMLElement, y: number): number {
  return clamp((y - pageTop(section)) / Math.max(1, section.offsetHeight - window.innerHeight));
}

/** 0 when the element's top enters at the bottom of the window, 1 once it is `by` of the way up. */
export function entering(element: HTMLElement, y: number, by = 0.6): number {
  const height = window.innerHeight;
  return clamp((y + height - pageTop(element)) / (height * by));
}

/** Turns true, once, when the element comes into view. */
export function useSeen(ref: RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(isCalm);
  useEffect(() => {
    if (seen || ref.current === null) return;
    const views = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setSeen(true);
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    views.observe(ref.current);
    return () => views.disconnect();
  }, [seen, ref]);
  return seen;
}
