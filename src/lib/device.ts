/**
 * A phone: a touch screen that is small both ways. Tablets and touch laptops
 * are not phones. Used to keep phones out of the 3D-homepage test, and to tell
 * phone visitors the universe and the film are best on a computer.
 *
 * Preview: `?device=phone` makes this tab count as a phone for the rest of the
 * visit (to check the phone notes from a computer); `?device=` with anything
 * else clears it.
 */
const PREVIEW_KEY = "hd-device-preview";

const previewPhone = (): boolean => {
  try {
    const param = new URLSearchParams(window.location.search).get("device");
    if (param !== null) {
      if (param.toLowerCase() === "phone") sessionStorage.setItem(PREVIEW_KEY, "phone");
      else sessionStorage.removeItem(PREVIEW_KEY);
    }
    return sessionStorage.getItem(PREVIEW_KEY) === "phone";
  } catch {
    return false;
  }
};

export const isPhone = (): boolean =>
  typeof window !== "undefined" &&
  (previewPhone() ||
    (window.matchMedia("(pointer: coarse)").matches && Math.min(window.screen.width, window.screen.height) < 600));
