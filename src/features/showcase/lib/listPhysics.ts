import { useEffect, type RefObject } from "react";

/**
 * Physics on the homepage project list, picked from a live trial of eight:
 * - the rows next to the hovered one move aside (two each way, fading off);
 * - the hover preview, beside the title, sways after the mouse on a spring
 *   and tilts as it moves, never covering the name.
 *
 * One animation loop drives CSS custom properties, so rows only move by
 * transforms. It sleeps once settled and wakes on pointer movement. Off
 * under reduced motion and without a mouse; the preview then stays in its
 * place beside the name.
 */

type Spring = { x: number; v: number };
const spring = (s: Spring, target: number, k: number, c: number, dt: number) => {
  s.v += (k * (target - s.x) - c * s.v) * dt;
  s.x += s.v * dt;
};
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** How far the first and second neighbors move aside, in px. */
const PUSH = [14, 6];
/** The preview's gap from the end of the title, and how much of the pointer's movement it follows. */
const SWAY_GAP = 24;
const SWAY = 0.18;

export function useListPhysics(listRef: RefObject<HTMLUListElement | null>) {
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    list.dataset.physics = "";

    const pushes = new WeakMap<HTMLElement, Spring & { written: string }>();
    const follow = { x: { x: 0, v: 0 } as Spring, y: { x: 0, v: 0 } as Spring, link: null as HTMLElement | null };
    let pointer: { x: number; y: number } | null = null;
    let lastTime = performance.now();
    let frame = 0;
    let awake = false;

    const step = (now: number) => {
      const dt = clamp((now - lastTime) / 1000, 1 / 240, 1 / 30);
      lastTime = now;

      // Reads first, then writes, so the frame lays out once.
      const items = Array.from(list.children) as HTMLElement[];
      const hoverIndex = items.findIndex((li) => li.classList.contains("is-hover"));
      const hoverLink = hoverIndex >= 0 ? items[hoverIndex].querySelector<HTMLElement>(".showcase-list__link") : null;
      const rect = hoverLink?.getBoundingClientRect() ?? null;
      // Only a pointer over the link leads the preview (not keyboard focus).
      const over =
        pointer && rect && pointer.x >= rect.left && pointer.x <= rect.right && pointer.y >= rect.top && pointer.y <= rect.bottom;

      let moving = false;

      items.forEach((li, index) => {
        let push = pushes.get(li);
        if (!push) {
          push = { x: 0, v: 0, written: "" };
          pushes.set(li, push);
        }
        const d = hoverIndex < 0 || li.classList.contains("is-open") ? 0 : index - hoverIndex;
        const target = d === 0 ? 0 : Math.sign(d) * (PUSH[Math.abs(d) - 1] ?? 0);
        spring(push, target, 220, 18, dt);
        if (Math.abs(push.x - target) < 0.05 && Math.abs(push.v) < 0.05) push.x = target;
        else moving = true;
        const out = `${push.x.toFixed(2)}px`;
        if (out !== push.written) {
          push.written = out;
          li.style.setProperty("--lp-y", out);
        }
      });

      if (follow.link && follow.link !== hoverLink) delete follow.link.dataset.follow;
      if (hoverLink && rect && pointer && over) {
        // Beside the title, never over it: it sways with the pointer, a
        // fraction of its movement, so the name under the cursor stays readable.
        const tx = rect.width + SWAY_GAP + (pointer.x - rect.left) * SWAY;
        const ty = rect.height / 2 + (pointer.y - (rect.top + rect.height / 2)) * SWAY * 2;
        if (follow.link !== hoverLink) {
          // A new row: start under the pointer rather than fly in from the last one.
          follow.link = hoverLink;
          follow.x = { x: tx, v: 0 };
          follow.y = { x: ty, v: 0 };
          hoverLink.dataset.follow = "";
        }
        spring(follow.x, tx, 110, 15, dt);
        spring(follow.y, ty, 110, 15, dt);
        hoverLink.style.setProperty("--lp-fx", `${follow.x.x.toFixed(1)}px`);
        hoverLink.style.setProperty("--lp-fy", `${follow.y.x.toFixed(1)}px`);
        hoverLink.style.setProperty("--lp-tilt", `${clamp(follow.x.v * 0.05, -10, 10).toFixed(2)}deg`);
        if (Math.abs(follow.x.v) > 0.5 || Math.abs(follow.y.v) > 0.5 || Math.abs(tx - follow.x.x) > 0.5 || Math.abs(ty - follow.y.x) > 0.5)
          moving = true;
      } else {
        if (follow.link) delete follow.link.dataset.follow;
        follow.link = null;
      }

      if (moving) frame = requestAnimationFrame(step);
      else awake = false;
    };

    const wake = () => {
      if (awake) return;
      awake = true;
      lastTime = performance.now();
      frame = requestAnimationFrame(step);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointer = { x: event.clientX, y: event.clientY };
      wake();
    };
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", wake, { passive: true });
    list.addEventListener("pointerleave", wake);
    list.addEventListener("focusin", wake);

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", wake);
      list.removeEventListener("pointerleave", wake);
      list.removeEventListener("focusin", wake);
      delete list.dataset.physics;
      for (const li of Array.from(list.children) as HTMLElement[]) {
        li.style.removeProperty("--lp-y");
        const link = li.querySelector<HTMLElement>(".showcase-list__link");
        if (link) delete link.dataset.follow;
      }
    };
  }, [listRef]);
}
