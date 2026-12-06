import { useEffect, useState, type RefObject } from "react";

/**
 * Trial: physics on the homepage project list. Each effect can be switched on
 * and off from the temporary picker (ListFxPicker, dev only) so they can be
 * compared live; what is kept gets fixed in, the rest deleted.
 *
 * One animation loop drives everything through CSS custom properties, so the
 * rows only ever move by transforms. It sleeps once everything has settled
 * and wakes on scroll or pointer movement.
 */
export const LIST_FX = [
  { key: "skew", label: "1. Skew with scroll speed", note: "Rows lean with the scroll, spring back upright." },
  { key: "trail", label: "2. Rows trail the scroll", note: "Lower rows lag behind, the list stretches and settles." },
  { key: "magnet", label: "3. Magnetic title", note: "The hovered title drifts toward the cursor." },
  { key: "follow", label: "4. Preview follows cursor", note: "The preview trails the mouse and tilts as it moves." },
  { key: "glitch", label: "5. Glitch with scroll speed", note: "Fast scrolling splits and tears the titles." },
  { key: "push", label: "6. Neighbors push away", note: "Rows next to the hovered one move aside." },
  { key: "appear", label: "7. Rows tune in", note: "Each row arrives through a glitch, once per visit." },
  { key: "drum", label: "8. Curved drum", note: "Rows tilt back toward the top and bottom of the screen." },
] as const;

export type ListFxKey = (typeof LIST_FX)[number]["key"];

const STORAGE_KEY = "showcase-list-fx";

/** The chosen effects, remembered in this browser. Production gets none until they are fixed in. */
export function useListFx() {
  const [fx, setFx] = useState<ListFxKey[]>(() => {
    if (!import.meta.env.DEV || typeof window === "undefined") return [];
    try {
      const saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? "[]") as string[];
      return LIST_FX.map((f) => f.key).filter((key) => saved.includes(key));
    } catch {
      return [];
    }
  });
  useEffect(() => {
    if (import.meta.env.DEV) window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fx));
  }, [fx]);
  return [fx, setFx] as const;
}

/** A damped spring toward `target`. */
type Spring = { x: number; v: number };
const spring = (s: Spring, target: number, k: number, c: number, dt: number) => {
  s.v += (k * (target - s.x) - c * s.v) * dt;
  s.x += s.v * dt;
};
const settled = (s: Spring) => Math.abs(s.x) < 0.05 && Math.abs(s.v) < 0.05;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

type Row = {
  trail: Spring;
  push: Spring;
  mx: Spring;
  my: Spring;
  jitter: number;
  written: string;
};

export function useListPhysics(listRef: RefObject<HTMLUListElement | null>, fx: readonly ListFxKey[]) {
  const key = fx.join(" ");
  useEffect(() => {
    const list = listRef.current;
    if (!list || !key) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const on = new Set(key.split(" ") as ListFxKey[]);

    const rows = new WeakMap<HTMLElement, Row>();
    const rowOf = (li: HTMLElement) => {
      let row = rows.get(li);
      if (!row) {
        row = { trail: { x: 0, v: 0 }, push: { x: 0, v: 0 }, mx: { x: 0, v: 0 }, my: { x: 0, v: 0 }, jitter: 0, written: "" };
        rows.set(li, row);
      }
      return row;
    };
    const skew: Spring = { x: 0, v: 0 };
    const follow = { x: { x: 0, v: 0 } as Spring, y: { x: 0, v: 0 } as Spring, link: null as HTMLElement | null };
    let speed = 0; // smoothed scroll speed, px/s
    let glitch = 0;
    let lastY = window.scrollY;
    let lastTime = performance.now();
    let pointer: { x: number; y: number } | null = null;
    let frame = 0;
    let awake = false;

    // 7: rows tune in the first time they scroll into view.
    let observer: IntersectionObserver | null = null;
    if (on.has("appear")) {
      observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            const li = entry.target as HTMLElement;
            if (!entry.isIntersecting || li.dataset.lpSeen) continue;
            li.dataset.lpSeen = "new";
            observer?.unobserve(li);
            const link = li.querySelector(".showcase-list__link");
            link?.addEventListener("animationend", () => (li.dataset.lpSeen = "done"), { once: true });
          }
        },
        { rootMargin: "0px 0px -8% 0px" },
      );
      const watch = () => list.querySelectorAll<HTMLElement>(".showcase-list__item:not([data-lp-seen])").forEach((li) => observer?.observe(li));
      watch();
      const mutation = new MutationObserver(watch);
      mutation.observe(list, { childList: true });
      const stopMutation = () => mutation.disconnect();
      list.addEventListener("lp-stop", stopMutation, { once: true });
    }

    const step = (now: number) => {
      const dt = clamp((now - lastTime) / 1000, 1 / 240, 1 / 30);
      lastTime = now;
      const y = window.scrollY;
      const dy = y - lastY;
      lastY = y;
      speed += (dy / dt - speed) * Math.min(1, dt * 10);

      // Reads first, then writes, so the frame lays out once.
      const items = Array.from(list.children) as HTMLElement[];
      const listTop = list.getBoundingClientRect().top;
      const viewH = window.innerHeight;
      const hoverIndex = items.findIndex((li) => li.classList.contains("is-hover"));
      const hoverLink = hoverIndex >= 0 ? items[hoverIndex].querySelector<HTMLElement>(".showcase-list__link") : null;
      const hoverRect = hoverLink?.getBoundingClientRect() ?? null;
      const tops = items.map((li) => listTop + li.offsetTop);

      let moving = Math.abs(speed) > 2;

      // 1: one lean for the whole list.
      if (on.has("skew")) {
        spring(skew, clamp((speed / 2500) * 5, -7, 7), 170, 16, dt);
        list.style.setProperty("--lp-skew", `${skew.x.toFixed(3)}deg`);
        if (!settled(skew)) moving = true;
      }

      // 5: static that rises with speed and falls away.
      if (on.has("glitch")) {
        const target = clamp((Math.abs(speed) - 600) / 3000, 0, 1);
        glitch += (target - glitch) * Math.min(1, dt * (target > glitch ? 14 : 5));
        if (glitch < 0.002) glitch = 0;
        list.style.setProperty("--lp-glitch", glitch.toFixed(3));
        if (glitch > 0) moving = true;
      }

      items.forEach((li, index) => {
        const row = rowOf(li);
        if (on.has("trail")) {
          // Rows lower on the screen hang back more.
          const place = clamp((tops[index] - 0) / viewH, 0, 1);
          row.trail.x = clamp(row.trail.x + dy * (0.12 + 0.38 * place), -70, 70);
          spring(row.trail, 0, 90 - 40 * place, 14 - 3 * place, dt);
          if (!settled(row.trail)) moving = true;
        }
        if (on.has("push")) {
          const d = hoverIndex < 0 || li.classList.contains("is-open") ? 0 : index - hoverIndex;
          const target = d === 0 ? 0 : Math.sign(d) * (Math.abs(d) === 1 ? 14 : Math.abs(d) === 2 ? 6 : 0);
          spring(row.push, target, 220, 18, dt);
          if (!settled(row.push) || Math.abs(row.push.x - target) > 0.05) moving = true;
        }
        if (on.has("magnet")) {
          let tx = 0;
          let ty = 0;
          if (index === hoverIndex && pointer && hoverRect) {
            tx = clamp((pointer.x - (hoverRect.left + hoverRect.width / 2)) * 0.06, -16, 16);
            ty = clamp((pointer.y - (hoverRect.top + hoverRect.height / 2)) * 0.18, -8, 8);
          }
          spring(row.mx, tx, 240, 20, dt);
          spring(row.my, ty, 240, 20, dt);
          if (!settled(row.mx) || !settled(row.my) || tx || ty) moving = true;
        }
        if (on.has("glitch")) {
          // Now and then a row jumps sideways for a frame.
          row.jitter = glitch > 0.05 && Math.random() < glitch * 0.35 ? (Math.random() - 0.5) * glitch * 46 : 0;
        }
        const lean = on.has("skew") ? Math.abs(skew.x) : 0;
        const out = `${(row.trail.x + row.push.x).toFixed(2)}|${(row.mx.x + row.jitter).toFixed(2)}|${row.my.x.toFixed(2)}|${lean}`;
        if (out !== row.written) {
          row.written = out;
          li.style.setProperty("--lp-y", `${(row.trail.x + row.push.x).toFixed(2)}px`);
          li.style.setProperty("--lp-lx", `${(row.mx.x + row.jitter).toFixed(2)}px`);
          li.style.setProperty("--lp-ly", `${row.my.x.toFixed(2)}px`);
        }
      });

      // 4: the preview chases the pointer and tilts with its speed.
      if (on.has("follow") && hoverLink && hoverRect && pointer) {
        const tx = pointer.x - hoverRect.left;
        const ty = pointer.y - hoverRect.top;
        if (follow.link !== hoverLink) {
          follow.link = hoverLink;
          follow.x = { x: tx, v: 0 };
          follow.y = { x: ty, v: 0 };
        }
        spring(follow.x, tx, 110, 15, dt);
        spring(follow.y, ty, 110, 15, dt);
        hoverLink.style.setProperty("--lp-fx", `${follow.x.x.toFixed(1)}px`);
        hoverLink.style.setProperty("--lp-fy", `${follow.y.x.toFixed(1)}px`);
        hoverLink.style.setProperty("--lp-tilt", `${clamp(follow.x.v * 0.012, -14, 14).toFixed(2)}deg`);
        if (Math.abs(follow.x.v) > 0.5 || Math.abs(follow.y.v) > 0.5 || Math.abs(tx - follow.x.x) > 0.5) moving = true;
      } else {
        follow.link = null;
      }

      if (moving) frame = requestAnimationFrame(step);
      else awake = false;
    };

    const wake = () => {
      if (awake) return;
      awake = true;
      lastTime = performance.now();
      lastY = window.scrollY;
      frame = requestAnimationFrame(step);
    };
    const onPointer = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointer = { x: event.clientX, y: event.clientY };
      wake();
    };
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("pointermove", onPointer, { passive: true });
    list.addEventListener("pointerleave", wake);
    wake();

    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", wake);
      window.removeEventListener("pointermove", onPointer);
      list.removeEventListener("pointerleave", wake);
      list.dispatchEvent(new Event("lp-stop"));
      observer?.disconnect();
      for (const li of Array.from(list.children) as HTMLElement[]) {
        ["--lp-y", "--lp-lx", "--lp-ly"].forEach((p) => li.style.removeProperty(p));
        delete li.dataset.lpSeen;
        li.querySelector<HTMLElement>(".showcase-list__link")?.style.removeProperty("--lp-fx");
      }
      ["--lp-skew", "--lp-glitch"].forEach((p) => list.style.removeProperty(p));
    };
  }, [listRef, key]);
}
