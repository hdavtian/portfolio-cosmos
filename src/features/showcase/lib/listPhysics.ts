import { useEffect, type RefObject } from "react";
import { getShipOnScreen, onShipOnScreen, type ShipOnScreen } from "./flybyShip";

/**
 * Physics on the homepage project list, picked from a live trial of eight:
 * - the rows next to the hovered one move aside (two each way, fading off);
 * - the hover preview, beside the title, sways after the mouse on a spring
 *   and tilts as it moves, never covering the name;
 * - when the fly-by ship passes over the list, the titles it actually touches
 *   (its hull's outline on screen against each title's text box) are
 *   shoved out of its way, carried a little with it and spun by where they
 *   were struck, then spring back into place with a wobble.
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

/*
 * Knocked by the ship. A title is struck when the ship's outline overlaps its
 * text box (separating axis test, which also gives the shortest way out and
 * how deep the ship has cut in). It is pushed out along that way, bounces off
 * the ship's speed into it (the ship is far heavier), is dragged a little
 * along the ship's path, and spins by where it was hit. Springs, a little
 * underdamped, bring it home.
 */
const KNOCK_BOUNCE = 1.25;
const KNOCK_DRAG = 0.22;
/** Share of the overlap corrected at once, so nothing sits inside the hull. */
const KNOCK_SEPARATE = 0.7;
const KNOCK_SPIN = 0.55;
const HOME_K = 36;
const HOME_C = 5.2;
const TURN_K = 30;
const TURN_C = 4.4;
/** A ship this much wider or taller than the screen is passing the viewer, not the page: it knocks nothing yet. */
const TOO_CLOSE = 1.1;

/** What can be knocked: whole titles, single letters, or nothing. */
export type KnockMode = "letters" | "rows" | "off";
export const KNOCK_MODES: KnockMode[] = ["letters", "rows", "off"];
const KNOCK_STORAGE_KEY = "showcase-knock-mode";
export const readKnockMode = (): KnockMode => {
  try {
    const saved = window.localStorage.getItem(KNOCK_STORAGE_KEY) as KnockMode | null;
    return saved && KNOCK_MODES.includes(saved) ? saved : "letters";
  } catch {
    return "letters";
  }
};
export const saveKnockMode = (mode: KnockMode) => {
  try {
    window.localStorage.setItem(KNOCK_STORAGE_KEY, mode);
  } catch {
    // Private mode: the choice lasts for the visit.
  }
};

type Limits = { maxSpeed: number; maxOffset: number; maxTurn: number };
/** A title is heavy: it moves and turns a little. A letter is light: it flies and can spin right round. */
const ROW_LIMITS: Limits = { maxSpeed: 1400, maxOffset: 160, maxTurn: 24 };
const LETTER_LIMITS: Limits = { maxSpeed: 1900, maxOffset: 280, maxTurn: 220 };

type Point = { x: number; y: number };
type Box = { left: number; right: number; top: number; bottom: number; width: number; height: number };
/**
 * A knockable thing. A title is one even body; each letter gets its own
 * character, so a strike scatters them instead of moving them as a block:
 * `mass` (heavier moves less), `scatter` (radians its push is turned off the
 * ship's line), `spin` (an extra twist on every hit, either way) and `home`
 * (how stiffly it springs back, so they return at different speeds).
 */
type Body = { x: Spring; y: Spring; turn: Spring; mass: number; scatter: number; spin: number; home: number };
const newBody = (): Body => ({ x: { x: 0, v: 0 }, y: { x: 0, v: 0 }, turn: { x: 0, v: 0 }, mass: 1, scatter: 0, spin: 0, home: 1 });
const rand = (min: number, max: number) => min + Math.random() * (max - min);
const newLetterBody = (): Body => ({
  ...newBody(),
  mass: rand(0.55, 1.7),
  scatter: rand(-0.9, 0.9),
  spin: rand(-1, 1) * rand(200, 700),
  home: rand(0.65, 1.35),
});

/**
 * Separating axis test between a convex polygon (the ship) and a rectangle.
 * Returns the unit normal pointing from the ship into the box and the depth
 * of overlap along it, or null if they don't touch.
 */
const collide = (hull: Point[], box: Box, center: Point): { nx: number; ny: number; depth: number } | null => {
  const corners: Point[] = [
    { x: box.left, y: box.top },
    { x: box.right, y: box.top },
    { x: box.right, y: box.bottom },
    { x: box.left, y: box.bottom },
  ];
  const axes: Point[] = [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
  ];
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length > 1e-6) axes.push({ x: -(b.y - a.y) / length, y: (b.x - a.x) / length });
  }
  let best: { nx: number; ny: number; depth: number } | null = null;
  for (const axis of axes) {
    let minA = Infinity;
    let maxA = -Infinity;
    for (const point of hull) {
      const d = point.x * axis.x + point.y * axis.y;
      minA = Math.min(minA, d);
      maxA = Math.max(maxA, d);
    }
    let minB = Infinity;
    let maxB = -Infinity;
    for (const point of corners) {
      const d = point.x * axis.x + point.y * axis.y;
      minB = Math.min(minB, d);
      maxB = Math.max(maxB, d);
    }
    const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
    if (overlap <= 0) return null;
    if (!best || overlap < best.depth) best = { nx: axis.x, ny: axis.y, depth: overlap };
  }
  if (!best) return null;
  // Point it from the ship toward the box.
  const toBox = (box.left + box.right) / 2 - center.x;
  const toBoxY = (box.top + box.bottom) / 2 - center.y;
  if (best.nx * toBox + best.ny * toBoxY < 0) {
    best.nx = -best.nx;
    best.ny = -best.ny;
  }
  return best;
};

/** The ship striking a body whose box (as drawn now) it overlaps. True if it touched. */
const strike = (body: Body, box: Box, ship: ShipOnScreen, limits: Limits) => {
  const hit = collide(ship.hull, box, ship);
  if (!hit) return false;
  // Bounce off the ship's speed into it, and get dragged along its path.
  const relX = ship.vx - body.x.v;
  const relY = ship.vy - body.y.v;
  const into = relX * hit.nx + relY * hit.ny;
  // Its own way off the ship's line, and its own weight.
  const cos = Math.cos(body.scatter);
  const sin = Math.sin(body.scatter);
  const nx = hit.nx * cos - hit.ny * sin;
  const ny = hit.nx * sin + hit.ny * cos;
  const strength = into > 0 ? (into * KNOCK_BOUNCE) / body.mass : 0;
  const impulseX = nx * strength;
  const impulseY = ny * strength;
  const along = (relX * -hit.ny + relY * hit.nx) / body.mass;
  body.x.v = clamp(body.x.v + impulseX + -hit.ny * along * KNOCK_DRAG, -limits.maxSpeed, limits.maxSpeed);
  body.y.v = clamp(body.y.v + impulseY + hit.nx * along * KNOCK_DRAG, -limits.maxSpeed, limits.maxSpeed);
  // Out of the hull now, not a frame late.
  body.x.x += hit.nx * hit.depth * KNOCK_SEPARATE;
  body.y.x += hit.ny * hit.depth * KNOCK_SEPARATE;
  // Spun by where it was struck: the ship's center, held inside the box.
  const contactX = clamp(ship.x, box.left, box.right) - (box.left + box.right) / 2;
  const contactY = clamp(ship.y, box.top, box.bottom) - (box.top + box.bottom) / 2;
  const inertia = (box.width * box.width + box.height * box.height) / 12;
  const spin = ((contactX * impulseY - contactY * impulseX) / Math.max(1, inertia)) * KNOCK_SPIN;
  // Its own twist on top, stronger the harder it was hit.
  const twist = into > 0 ? body.spin * Math.min(1, into / 900) : 0;
  body.turn.v = clamp(body.turn.v + (spin * 180) / Math.PI + twist, -limits.maxTurn * 6, limits.maxTurn * 6);
  return true;
};

/** Springs a body home; true once it is at rest there. */
const settle = (body: Body, dt: number, limits: Limits) => {
  const k = HOME_K * body.home;
  const c = HOME_C * Math.sqrt(body.home);
  spring(body.x, 0, k, c, dt);
  spring(body.y, 0, k, c, dt);
  spring(body.turn, 0, TURN_K * body.home, TURN_C * Math.sqrt(body.home), dt);
  body.x.x = clamp(body.x.x, -limits.maxOffset, limits.maxOffset);
  body.y.x = clamp(body.y.x, -limits.maxOffset, limits.maxOffset);
  body.turn.x = clamp(body.turn.x, -limits.maxTurn, limits.maxTurn);
  const resting = [body.x, body.y, body.turn].every((s) => Math.abs(s.x) < 0.05 && Math.abs(s.v) < 0.5);
  if (resting) {
    body.x.x = body.x.v = 0;
    body.y.x = body.y.v = 0;
    body.turn.x = body.turn.v = 0;
  }
  return resting;
};

const overlaps = (a: Box, b: { left: number; right: number; top: number; bottom: number }, margin = 0) =>
  a.right > b.left - margin && a.left < b.right + margin && a.bottom > b.top - margin && a.top < b.bottom + margin;

/**
 * A title broken into loose letters while the ship knocks them about: copies
 * of each letter at exactly the place, font and color the title draws it,
 * over the title (hidden meanwhile). Torn down once every letter is home, so
 * the real title is what is read between passes.
 */
type Letters = {
  overlay: HTMLDivElement;
  title: HTMLElement;
  glyphs: Array<{ span: HTMLSpanElement; left: number; top: number; width: number; height: number; body: Body; written: string }>;
};

const breakIntoLetters = (li: HTMLElement): Letters | null => {
  const title = li.querySelector<HTMLElement>(".showcase-list__title");
  const text = title?.firstChild;
  if (!title || !text || text.nodeType !== Node.TEXT_NODE) return null;
  const liBox = li.getBoundingClientRect();
  const style = getComputedStyle(title);
  // Titles drawn through a gradient have no ink color of their own: use the row's.
  const transparent = style.color === "rgba(0, 0, 0, 0)" || style.webkitTextFillColor === "rgba(0, 0, 0, 0)";
  const color = transparent ? `rgb(${getComputedStyle(li).getPropertyValue("--title-rgb")})` : style.color;
  const overlay = document.createElement("div");
  overlay.className = "lp-letters";
  overlay.setAttribute("aria-hidden", "true");
  Object.assign(overlay.style, {
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    fontStyle: style.fontStyle,
    letterSpacing: style.letterSpacing,
    textTransform: style.textTransform,
    color,
    opacity: style.opacity,
    filter: style.filter,
  });
  const range = document.createRange();
  const content = text.textContent ?? "";
  const glyphs: Letters["glyphs"] = [];
  // A long title is cut short with an ellipsis: only the letters showing come
  // loose, and the ellipsis comes loose as a piece of its own.
  const titleBox = title.getBoundingClientRect();
  const truncated = title.scrollWidth > title.clientWidth + 1;
  let ellipsisWidth = 0;
  if (truncated) {
    const measure = document.createElement("canvas").getContext("2d");
    if (measure) {
      measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ellipsisWidth = measure.measureText("…").width;
    }
  }
  const visibleRight = titleBox.left + title.clientWidth - (truncated ? ellipsisWidth : 0);
  const pieces: Array<{ char: string; box: { left: number; top: number; width: number; height: number } }> = [];
  for (let i = 0; i < content.length; i += 1) {
    if (!content[i].trim()) continue;
    range.setStart(text, i);
    range.setEnd(text, i + 1);
    const box = range.getBoundingClientRect();
    if (box.width === 0) continue;
    if (box.right > visibleRight + 0.5) break;
    pieces.push({ char: content[i], box });
  }
  if (truncated && pieces.length) {
    const last = pieces[pieces.length - 1].box;
    pieces.push({ char: "…", box: { left: last.left + last.width, top: last.top, width: ellipsisWidth, height: last.height } });
  }
  for (const { char, box } of pieces) {
    const span = document.createElement("span");
    span.textContent = char;
    const glyph = { span, left: box.left - liBox.left, top: box.top - liBox.top, width: box.width, height: box.height, body: newLetterBody(), written: "" };
    Object.assign(span.style, {
      left: `${glyph.left}px`,
      top: `${glyph.top}px`,
      width: `${glyph.width}px`,
      height: `${glyph.height}px`,
      lineHeight: `${glyph.height}px`,
    });
    overlay.appendChild(span);
    glyphs.push(glyph);
  }
  if (glyphs.length === 0) return null;
  li.appendChild(overlay);
  title.style.visibility = "hidden";
  return { overlay, title, glyphs };
};

const mendLetters = (letters: Letters) => {
  letters.overlay.remove();
  letters.title.style.removeProperty("visibility");
};

export function useListPhysics(listRef: RefObject<HTMLUListElement | null>, knockMode: KnockMode = "letters") {
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover: hover)").matches) return;
    list.dataset.physics = "";

    const pushes = new WeakMap<HTMLElement, Spring & { written: string }>();
    const knocks = new WeakMap<HTMLElement, Body & { written: string }>();
    const knockOf = (li: HTMLElement) => {
      let knock = knocks.get(li);
      if (!knock) {
        knock = { ...newBody(), written: "" };
        knocks.set(li, knock);
      }
      return knock;
    };
    const broken = new Map<HTMLElement, Letters>();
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

      // The ship, if it is over the text: each title's box as drawn now.
      const ship = getShipOnScreen();
      let striking = knockMode !== "off" && ship && ship.front && ship.hull.length >= 3 ? ship : null;
      let shipBox: { left: number; right: number; top: number; bottom: number } | null = null;
      if (striking) {
        shipBox = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
        for (const point of striking.hull) {
          shipBox.left = Math.min(shipBox.left, point.x);
          shipBox.right = Math.max(shipBox.right, point.x);
          shipBox.top = Math.min(shipBox.top, point.y);
          shipBox.bottom = Math.max(shipBox.bottom, point.y);
        }
        if (
          shipBox.right - shipBox.left > window.innerWidth * TOO_CLOSE ||
          shipBox.bottom - shipBox.top > window.innerHeight * TOO_CLOSE
        ) {
          striking = null;
          shipBox = null;
        }
      }
      const titleBoxes = shipBox && knockMode === "rows"
        ? items.map((li) => (li.classList.contains("is-open") ? null : li.querySelector(".showcase-list__title")?.getBoundingClientRect() ?? null))
        : null;

      let moving = Boolean(striking);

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

        const knock = knockOf(li);
        const box = titleBoxes?.[index];
        if (striking && shipBox && box && overlaps(box, shipBox)) strike(knock, box, striking, ROW_LIMITS);
        if (!settle(knock, dt, ROW_LIMITS)) moving = true;
        const knocked = `${knock.x.x.toFixed(1)}|${knock.y.x.toFixed(1)}|${knock.turn.x.toFixed(2)}`;
        if (knocked !== knock.written) {
          knock.written = knocked;
          const link = li.querySelector<HTMLElement>(".showcase-list__link");
          link?.style.setProperty("--lp-kx", `${knock.x.x.toFixed(1)}px`);
          link?.style.setProperty("--lp-ky", `${knock.y.x.toFixed(1)}px`);
          link?.style.setProperty("--lp-kr", `${knock.turn.x.toFixed(2)}deg`);
        }
      });

      // Letters: break a title up as the ship reaches it, knock its letters
      // one by one, and mend it once they are all home.
      if (knockMode === "letters") {
        if (striking && shipBox) {
          for (const li of items) {
            if (broken.has(li) || li.classList.contains("is-open")) continue;
            const titleBox = li.querySelector(".showcase-list__title")?.getBoundingClientRect();
            if (!titleBox || !overlaps(titleBox, shipBox, 24)) continue;
            const letters = breakIntoLetters(li);
            if (letters) broken.set(li, letters);
          }
        }
        for (const [li, letters] of broken) {
          if (!li.isConnected) {
            broken.delete(li);
            continue;
          }
          const liBox = li.getBoundingClientRect();
          let home = true;
          for (const glyph of letters.glyphs) {
            if (striking && shipBox) {
              const left = liBox.left + glyph.left + glyph.body.x.x;
              const top = liBox.top + glyph.top + glyph.body.y.x;
              const box = { left, top, right: left + glyph.width, bottom: top + glyph.height, width: glyph.width, height: glyph.height };
              if (overlaps(box, shipBox)) strike(glyph.body, box, striking, LETTER_LIMITS);
            }
            if (!settle(glyph.body, dt, LETTER_LIMITS)) home = false;
            const out = `translate(${glyph.body.x.x.toFixed(1)}px, ${glyph.body.y.x.toFixed(1)}px) rotate(${glyph.body.turn.x.toFixed(1)}deg)`;
            if (out !== glyph.written) {
              glyph.written = out;
              glyph.span.style.transform = out;
            }
          }
          if (home && !striking) {
            mendLetters(letters);
            broken.delete(li);
          } else moving = true;
        }
      }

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
    const stopShip = onShipOnScreen(wake);
    window.addEventListener("scroll", wake, { passive: true });
    list.addEventListener("pointerleave", wake);
    list.addEventListener("focusin", wake);

    return () => {
      cancelAnimationFrame(frame);
      stopShip();
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", wake);
      list.removeEventListener("pointerleave", wake);
      list.removeEventListener("focusin", wake);
      delete list.dataset.physics;
      broken.forEach(mendLetters);
      broken.clear();
      for (const li of Array.from(list.children) as HTMLElement[]) {
        li.style.removeProperty("--lp-y");
        const link = li.querySelector<HTMLElement>(".showcase-list__link");
        if (link) {
          delete link.dataset.follow;
          ["--lp-kx", "--lp-ky", "--lp-kr"].forEach((property) => link.style.removeProperty(property));
        }
      }
    };
  }, [listRef, knockMode]);
}
