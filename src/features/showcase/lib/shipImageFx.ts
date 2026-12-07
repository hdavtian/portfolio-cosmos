import { getShipOnScreen, onShipOnScreen, type ShipOnScreen } from "./flybyShip";

/**
 * The fly-by ship disturbing the images it passes: an open project's preview
 * and the screenshots on a project page (never the lightbox). Each pass picks
 * one of three effects from the universe, ported from their shaders:
 *
 * - heat: the hot air its engines leave behind (falconHeatAndRim.ts's haze),
 *   along the trail the engines actually took, spreading and cooling;
 * - lens: the black hole's gravitational lensing (UniverseBackdrop.ts's lens
 *   pass) centered on the ship, so an image it lines up with bends around it;
 * - ripple: the portfolio plates' impact (ResumeSpace3D.tsx): it sheds glowing
 *   particles that sink into the image, each denting the surface and sending
 *   a wave across it.
 *
 * Drawn on a canvas laid exactly over the image while it lasts (the image
 * itself hidden meanwhile), from one shared WebGL context; nothing is
 * created or drawn between passes.
 */

export type ShipImageFxKind = "heat" | "lens" | "ripple";
const KINDS: ShipImageFxKind[] = ["heat", "lens", "ripple"];

/** Images the ship can disturb: drawn again through the effect in WebGL. */
const TARGETS = [
  ".showcase-preview__image canvas",
  ".showcase-preview__image img",
  ".showcase-shot__frame > img",
  ".showcase-feature__image",
  ".showcase-feature.is-running .showcase-feature__canvas",
  // HD-26's alternate homepage: the still, then the loop once it plays over it.
  ".home-alt__still",
  ".home-alt__canvas.is-playing",
].join(", ");
/** Text it disturbs (the feature cards' and the alternate homepage's): bent by an SVG displacement filter, the same three ways. */
const TEXT_TARGETS = [
  ".showcase-feature__title, .showcase-feature__note, .showcase-feature__cta",
  ".home-alt__title, .home-alt__note, .home-alt__enter, .home-alt__browse",
].join(", ");
const SVG_NS = "http://www.w3.org/2000/svg";

const MAX_HEAT = 16;
const MAX_HITS = 6;
/** The engines leave hot air this long, sampled this often (s). */
const HEAT_LIFE = 1.2;
const HEAT_SAMPLE = 0.035;
/** Close enough to an image to shed particles at it (px from its hull's box). */
const SHED_REACH = 180;
/** A ship smaller than this on screen is far off in the scene, not passing the page: it disturbs nothing. */
const MIN_SHIP = 60;
/** The universe plate is 72 units wide: its dent and wave scale to the image by width / 72. */
const PLATE_WIDTH = 72;
const DENT_RADIUS = 22;
const PARTICLE_COLOR = "143, 224, 255";

const VERTEX = `
  attribute vec2 aPosition;
  varying vec2 vUv;
  void main() {
    vUv = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
  }
`;

const FRAGMENT = `
  precision highp float;
  uniform sampler2D uTex;
  uniform vec2 uSize;
  uniform vec2 uOrigin;
  uniform vec2 uViewport;
  uniform vec4 uFit;
  uniform float uTime;
  uniform int uKind;
  uniform vec4 uHeat[${MAX_HEAT}];
  uniform vec3 uLens;
  uniform float uLensStrength;
  uniform vec4 uHit[${MAX_HITS}];
  uniform vec4 uWave[${MAX_HITS}];
  uniform float uScale;
  varying vec2 vUv;

  const float PI = 3.14159265;

  vec4 sampleAt(vec2 p) {
    vec2 q = clamp(p, vec2(0.0), uSize) / uSize;
    return texture2D(uTex, uFit.xy + q * uFit.zw);
  }

  // The plate's surface height (px) at p, and how far its pinch pulls p: the
  // universe's impact, per hit, in image pixels.
  float surface(vec2 p, inout vec2 pinch) {
    float h = 0.0;
    float dentRadius = ${DENT_RADIUS.toFixed(1)} * uScale;
    for (int i = 0; i < ${MAX_HITS}; i++) {
      vec4 hit = uHit[i];
      if (hit.w <= 0.0) continue;
      vec2 d = p - hit.xy;
      float dist = length(d);
      if (dist >= dentRadius) continue;
      float elapsed = hit.z;
      float t = clamp(elapsed / max(0.1, hit.w), 0.0, 1.0);
      float dentPulse = sin(t * PI) * (1.0 - t);
      float falloff = 1.0 - dist / dentRadius;
      pinch += d * dentPulse * 0.16 * falloff;
      h -= dentPulse * 6.8 * uScale * falloff * falloff;
      vec4 wave = uWave[i];
      float wavelength = max(1.0, wave.y);
      float front = min(wave.w, elapsed * wave.z);
      if (dist <= front + wavelength * 1.2) {
        float phase = (dist - front) / wavelength * PI * 2.0;
        float waveFalloff = clamp(1.0 - abs(dist - front) / (wavelength * 1.25), 0.0, 1.0);
        h += sin(phase) * wave.x * waveFalloff * (1.0 - t) * (1.0 - t);
      }
    }
    return h;
  }

  void main() {
    vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uSize;
    vec4 color;

    if (uKind == 1) {
      // Heat: rising, rippling hot air where the engines have been.
      float mask = 0.0;
      float radius = 1.0;
      for (int i = 0; i < ${MAX_HEAT}; i++) {
        vec4 heat = uHeat[i];
        if (heat.w <= 0.0) continue;
        float m = (1.0 - smoothstep(0.35, 1.0, length(p - heat.xy) / heat.z)) * heat.w;
        if (m > mask) {
          mask = m;
          radius = heat.z;
        }
      }
      // Finer waves than the universe's full-screen pass: a shimmer at card size, not a sway.
      vec2 s = (uOrigin + p) / uViewport * vec2(90.0, 60.0) * 2.2;
      vec2 wobble = vec2(
        sin(s.y * 1.3 - uTime * 7.0 + sin(s.x * 0.7 + uTime * 2.1)),
        cos(s.x * 1.1 + uTime * 5.3 + sin(s.y * 0.9 - uTime * 1.7))
      );
      // Hardest right behind the engines (fresh, dense hot air: mask near 1),
      // easing to a gentle shimmer as it cools and spreads.
      float size = clamp(radius / 120.0, 0.5, 1.0);
      color = sampleAt(p + wobble * (mask * 2.5 + mask * mask * 7.5) * size);
      // Scorched: an orange glow where it is hottest, white at the very core,
      // screened over the image so it lights it rather than paints over it.
      vec3 burn = vec3(1.0, 0.5, 0.14) * pow(mask, 1.6) * 0.55 + vec3(1.0, 0.9, 0.75) * pow(mask, 4.0) * 0.35;
      // Flickering as the engines do (in time only: a pattern across it read as stripes).
      burn *= 0.88 + 0.12 * sin(uTime * 23.0) * sin(uTime * 7.3);
      color.rgb = 1.0 - (1.0 - color.rgb) * (1.0 - clamp(burn, 0.0, 1.0) * color.a);
    } else if (uKind == 2) {
      // Lens: pixels near the ship sample from further out, with an Einstein ring.
      vec2 d = p - uLens.xy;
      float r = length(d);
      float R = uLens.z;
      float reach = R * 5.0;
      if (uLensStrength <= 0.0 || r > reach || r < 0.001) {
        color = sampleAt(p);
      } else {
        float deflect = min(R * R * 1.6 / r, r * 0.95);
        deflect *= (1.0 - smoothstep(reach * 0.55, reach, r)) * uLensStrength;
        color = sampleAt(p + d / r * deflect);
        float ring = exp(-pow((r - R * 1.35) / (R * 0.08), 2.0));
        color.rgb += (color.rgb * ring * 0.9 + vec3(0.06, 0.05, 0.04) * ring * color.a) * uLensStrength;
      }
    } else {
      // Ripple: the dent and its wave bend the image like a liquid surface and catch the light.
      vec2 pinch = vec2(0.0);
      vec2 unused = vec2(0.0);
      float h = surface(p, pinch);
      float hx = surface(p + vec2(1.5, 0.0), unused) - surface(p - vec2(1.5, 0.0), unused);
      float hy = surface(p + vec2(0.0, 1.5), unused) - surface(p - vec2(0.0, 1.5), unused);
      vec2 slope = vec2(hx, hy) / 3.0;
      // A surface seen face on: the wave shifts the picture a few pixels and catches the light.
      color = sampleAt(p + pinch * 0.6 + slope * 4.0);
      vec3 normal = normalize(vec3(-slope * 0.9, 1.0));
      vec3 light = normalize(vec3(-0.45, -0.6, 0.66));
      float shade = dot(normal, light) / light.z;
      color.rgb *= clamp(shade, 0.78, 1.3) * (1.0 + clamp(h / max(1.0, uScale), -6.8, 2.0) * 0.018);
      // The particle's glow, sinking in where it struck.
      for (int i = 0; i < ${MAX_HITS}; i++) {
        vec4 hit = uHit[i];
        if (hit.w <= 0.0) continue;
        float glow = exp(-hit.z * 5.0) * exp(-pow(length(p - hit.xy) / (5.5 * uScale), 2.0));
        color.rgb += vec3(0.56, 0.88, 1.0) * glow * 0.9 * color.a;
      }
    }
    gl_FragColor = color;
  }
`;

type Point = { x: number; y: number };
type Rect = { left: number; top: number; right: number; bottom: number; width: number; height: number };

type Hit = { x: number; y: number; at: number; duration: number; amplitude: number; wavelength: number; speed: number; travel: number };
type Particle = { target: Element; from: Point; bend: Point; to: Point; at: number; duration: number; trail: Point[] };

type Target = {
  element: HTMLImageElement | HTMLCanvasElement;
  overlay: HTMLCanvasElement | null;
  context: CanvasRenderingContext2D | null;
  texture: WebGLTexture | null;
  /** For an image: a copy fetched with CORS (the page's own copy can't be read by WebGL). */
  source: HTMLImageElement | null;
  failed: boolean;
  lens: number;
  hits: Hit[];
  shedAt: number;
  shed: number;
  hiddenOpacity: string | null;
};

const rand = (min: number, max: number) => min + Math.random() * (max - min);
const near = (rect: Rect, box: { left: number; top: number; right: number; bottom: number }, margin: number) =>
  box.right > rect.left - margin && box.left < rect.right + margin && box.bottom > rect.top - margin && box.top < rect.bottom + margin;

let forced: ShipImageFxKind | null = null;

/** Starts the effect for the page's lifetime; returns a stop function. */
export function startShipImageFx(): () => void {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return () => {};

  const glCanvas = document.createElement("canvas");
  const gl = glCanvas.getContext("webgl", { premultipliedAlpha: true, alpha: true, preserveDrawingBuffer: true });
  if (!gl) return () => {};
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      if (import.meta.env.DEV) console.warn("[ship image fx]", gl.getShaderInfoLog(shader));
      return null;
    }
    return shader;
  };
  const vertex = compile(gl.VERTEX_SHADER, VERTEX);
  const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vertex || !fragment || !program) return () => {};
  gl.attachShader(program, vertex);
  gl.attachShader(program, fragment);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return () => {};
  gl.useProgram(program);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, "aPosition");
  gl.enableVertexAttribArray(position);
  gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  const u = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = {
    size: u("uSize"),
    origin: u("uOrigin"),
    viewport: u("uViewport"),
    fit: u("uFit"),
    time: u("uTime"),
    kind: u("uKind"),
    heat: u("uHeat"),
    lens: u("uLens"),
    lensStrength: u("uLensStrength"),
    hit: u("uHit"),
    wave: u("uWave"),
    scale: u("uScale"),
  };

  const targets = new Map<Element, Target>();
  const heat: Array<{ x: number; y: number; at: number; radius: number }> = [];
  const particles: Particle[] = [];
  let fxCanvas: HTMLCanvasElement | null = null;
  let fxContext: CanvasRenderingContext2D | null = null;
  let kind: ShipImageFxKind = "heat";
  let hadShip = false;
  let lastHeatAt = 0;
  let frame = 0;
  let stopped = false;

  const targetOf = (element: HTMLImageElement | HTMLCanvasElement) => {
    let target = targets.get(element);
    if (!target) {
      target = { element, overlay: null, context: null, texture: null, source: null, failed: false, lens: 0, hits: [], shedAt: 0, shed: 0, hiddenOpacity: null };
      targets.set(element, target);
    }
    return target;
  };

  /** Ready to draw: a texture, and for an image its CORS copy loaded. */
  const prepare = (target: Target) => {
    if (target.failed) return false;
    if (target.element instanceof HTMLCanvasElement) return true;
    const image = target.element;
    if (!target.source) {
      const copy = new Image();
      copy.crossOrigin = "anonymous";
      copy.decoding = "async";
      copy.onerror = () => {
        target.failed = true;
      };
      copy.src = image.currentSrc || image.src;
      target.source = copy;
    }
    return target.source.complete && target.source.naturalWidth > 0;
  };

  const upload = (target: Target) => {
    if (!target.texture) {
      target.texture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, target.texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      if (target.source) {
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, target.source);
        } catch {
          target.failed = true;
          return false;
        }
      }
    }
    gl.bindTexture(gl.TEXTURE_2D, target.texture);
    // A hologram canvas keeps animating: take its latest frame.
    if (target.element instanceof HTMLCanvasElement) {
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, target.element);
      } catch {
        target.failed = true;
        return false;
      }
    }
    return true;
  };

  /** Where the drawn image's pixels come from: an object-fit: cover image shows part of its source. */
  const fitOf = (target: Target, rect: Rect): [number, number, number, number] => {
    const element = target.element;
    if (!(element instanceof HTMLImageElement) || getComputedStyle(element).objectFit !== "cover") return [0, 0, 1, 1];
    const imageAspect = element.naturalWidth / Math.max(1, element.naturalHeight);
    const boxAspect = rect.width / Math.max(1, rect.height);
    // Where object-position anchors the crop (percentages; "top" computes to "50% 0%").
    const [alongX, alongY] = getComputedStyle(element)
      .objectPosition.split(" ")
      .map((part) => (part.endsWith("%") ? parseFloat(part) / 100 : 0.5));
    if (imageAspect > boxAspect) {
      const share = boxAspect / imageAspect;
      return [(1 - share) * (alongX ?? 0.5), 0, share, 1];
    }
    const share = imageAspect / boxAspect;
    return [0, (1 - share) * (alongY ?? 0.5), 1, share];
  };

  const show = (target: Target) => {
    if (target.overlay) return;
    const element = target.element;
    const parent = element.parentElement;
    if (!parent) return;
    if (getComputedStyle(parent).position === "static") parent.style.position = "relative";
    const overlay = document.createElement("canvas");
    overlay.className = "ship-image-fx";
    overlay.setAttribute("aria-hidden", "true");
    element.after(overlay);
    target.overlay = overlay;
    target.context = overlay.getContext("2d");
    target.hiddenOpacity = element.style.opacity;
    element.style.opacity = "0";
  };

  const hide = (target: Target) => {
    target.overlay?.remove();
    target.overlay = null;
    target.context = null;
    if (target.hiddenOpacity !== null) {
      target.element.style.opacity = target.hiddenOpacity;
      target.hiddenOpacity = null;
    }
  };

  const draw = (target: Target, rect: Rect, now: number, heatHere: number[], lensAt: { x: number; y: number; r: number } | null) => {
    if (!upload(target) || !target.overlay || !target.context) return;
    const element = target.element;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * dpr));
    const height = Math.max(1, Math.round(rect.height * dpr));
    if (glCanvas.width < width || glCanvas.height < height) {
      glCanvas.width = Math.max(glCanvas.width, width);
      glCanvas.height = Math.max(glCanvas.height, height);
    }
    gl.viewport(0, 0, width, height);
    gl.uniform2f(uniforms.size, rect.width, rect.height);
    gl.uniform2f(uniforms.origin, rect.left, rect.top);
    gl.uniform2f(uniforms.viewport, window.innerWidth, window.innerHeight);
    gl.uniform4f(uniforms.fit, ...fitOf(target, rect));
    gl.uniform1f(uniforms.time, now / 1000);
    gl.uniform1i(uniforms.kind, kind === "heat" ? 1 : kind === "lens" ? 2 : 3);
    const heatData = new Float32Array(MAX_HEAT * 4);
    heatHere.slice(0, MAX_HEAT * 4).forEach((value, index) => (heatData[index] = value));
    gl.uniform4fv(uniforms.heat, heatData);
    gl.uniform3f(uniforms.lens, lensAt ? lensAt.x - rect.left : 0, lensAt ? lensAt.y - rect.top : 0, lensAt?.r ?? 1);
    gl.uniform1f(uniforms.lensStrength, target.lens);
    const hitData = new Float32Array(MAX_HITS * 4);
    const waveData = new Float32Array(MAX_HITS * 4);
    target.hits.slice(0, MAX_HITS).forEach((hit, index) => {
      hitData.set([hit.x, hit.y, (now - hit.at) / 1000, hit.duration], index * 4);
      waveData.set([hit.amplitude, hit.wavelength, hit.speed, hit.travel], index * 4);
    });
    gl.uniform4fv(uniforms.hit, hitData);
    gl.uniform4fv(uniforms.wave, waveData);
    gl.uniform1f(uniforms.scale, rect.width / PLATE_WIDTH);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const overlay = target.overlay;
    if (overlay.width !== width || overlay.height !== height) {
      overlay.width = width;
      overlay.height = height;
    }
    Object.assign(overlay.style, {
      left: `${element.offsetLeft}px`,
      top: `${element.offsetTop}px`,
      width: `${element.offsetWidth}px`,
      height: `${element.offsetHeight}px`,
    });
    target.context.clearRect(0, 0, width, height);
    target.context.drawImage(glCanvas, 0, glCanvas.height - height, width, height, 0, 0, width, height);
  };

  // ── Text: an SVG displacement filter per element while it is disturbed ──
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "ship-image-fx-filters");
  let svgAttached = false;
  let filterCount = 0;
  type TextHit = { x: number; y: number; at: number; reach: number };
  type TextTarget = { element: HTMLElement; filter: SVGFilterElement | null; kind: ShipImageFxKind | null; lens: number; hits: TextHit[]; shedAt: number; shed: number; before: string };
  const texts = new Map<Element, TextTarget>();

  /** A displacement map as an image: the lens (pull toward the center) or a ripple ring, around the middle. */
  const mapImage = (field: (r: number) => number) => {
    const size = 256;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const context = canvas.getContext("2d");
    if (!context) return "";
    const data = context.createImageData(size, size);
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const dx = ((x + 0.5) / size) * 2 - 1;
        const dy = ((y + 0.5) / size) * 2 - 1;
        const r = Math.hypot(dx, dy);
        const amount = r > 0.0001 ? field(r) : 0;
        const index = (y * size + x) * 4;
        data.data[index] = Math.round(127.5 + (dx / Math.max(r, 0.0001)) * amount * 127);
        data.data[index + 1] = Math.round(127.5 + (dy / Math.max(r, 0.0001)) * amount * 127);
        data.data[index + 2] = 128;
        data.data[index + 3] = 255;
      }
    }
    context.putImageData(data, 0, 0);
    return canvas.toDataURL("image/png");
  };
  // The lens shader's deflection, R = 1 at a fifth of the map's radius, as a share of its peak (1.25 R).
  const LENS_PEAK = 1.25;
  let lensMap = "";
  let rippleMap = "";
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const lensMapUrl = () =>
    (lensMap ||= mapImage((r) => {
      const R = r * 5;
      return (Math.min(1.6 / R, R * 0.95) * (1 - smooth(2.75, 5, R))) / LENS_PEAK;
    }));
  // Sampling outward then inward across a few crests, strongest at the leading edge.
  const rippleMapUrl = () =>
    (rippleMap ||= mapImage((r) => Math.sin((1 - r) * Math.PI * 2 * 2.5) * (1 - smooth(0.85, 1, r)) * (0.35 + 0.65 * r)));

  const node = (tag: string, attributes: Record<string, string | number>) => {
    const element = document.createElementNS(SVG_NS, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
    return element;
  };

  const buildFilter = (text: TextTarget, rect: Rect) => {
    if (!svgAttached) {
      document.body.appendChild(svg);
      svgAttached = true;
    }
    const pad = 60;
    filterCount += 1;
    const filter = node("filter", {
      id: `ship-fx-text-${filterCount}`,
      filterUnits: "userSpaceOnUse",
      x: -pad,
      y: -pad,
      width: rect.width + pad * 2,
      height: rect.height + pad * 2,
      "color-interpolation-filters": "sRGB",
    }) as SVGFilterElement;
    if (kind === "heat") {
      filter.append(
        node("feTurbulence", { type: "fractalNoise", baseFrequency: "0.03 0.11", numOctaves: 2, seed: Math.floor(rand(1, 999)), result: "noise" }),
        node("feOffset", { in: "noise", dx: 0, dy: 0, result: "rising" }),
        node("feDisplacementMap", { in: "SourceGraphic", in2: "rising", scale: 0, xChannelSelector: "R", yChannelSelector: "G" }),
        // Scorched: an orange glow around the letters while the air is hot.
        node("feDropShadow", { dx: 0, dy: 0, stdDeviation: 3, "flood-color": "rgb(255, 128, 36)", "flood-opacity": 0 }),
      );
    } else {
      filter.append(
        node("feFlood", { "flood-color": "rgb(128,128,128)", result: "flat" }),
        node("feImage", { href: kind === "lens" ? lensMapUrl() : rippleMapUrl(), x: 0, y: 0, width: 0, height: 0, preserveAspectRatio: "none", result: "field" }),
        node("feComposite", { in: "field", in2: "flat", operator: "over", result: "map" }),
        node("feDisplacementMap", { in: "SourceGraphic", in2: "map", scale: 0, xChannelSelector: "R", yChannelSelector: "G" }),
      );
    }
    svg.appendChild(filter);
    text.filter = filter;
    text.kind = kind;
    text.before = text.element.style.filter;
    text.element.style.filter = `url(#${filter.id})`;
  };

  const dropFilter = (text: TextTarget) => {
    if (!text.filter) return;
    text.filter.remove();
    text.filter = null;
    text.kind = null;
    text.element.style.filter = text.before;
  };

  const ensureFxCanvas = () => {
    if (fxCanvas) return;
    fxCanvas = document.createElement("canvas");
    fxCanvas.className = "ship-image-fx-particles";
    fxCanvas.setAttribute("aria-hidden", "true");
    document.body.appendChild(fxCanvas);
    fxContext = fxCanvas.getContext("2d");
  };

  const dropFxCanvas = () => {
    fxCanvas?.remove();
    fxCanvas = null;
    fxContext = null;
  };

  const shipBox = (ship: ShipOnScreen) => {
    const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (const point of ship.hull) {
      box.left = Math.min(box.left, point.x);
      box.right = Math.max(box.right, point.x);
      box.top = Math.min(box.top, point.y);
      box.bottom = Math.max(box.bottom, point.y);
    }
    return box;
  };

  const step = (now: number) => {
    frame = 0;
    if (stopped) return;
    const ship = getShipOnScreen();
    if (ship && !hadShip) {
      // A new pass: one of the three, at random (or the one forced from the console).
      kind = forced ?? KINDS[Math.floor(Math.random() * KINDS.length)];
      heat.length = 0;
      for (const target of targets.values()) {
        target.shed = 0;
        target.lens = 0;
      }
      for (const text of texts.values()) text.shed = 0;
    }
    hadShip = Boolean(ship);
    const fullBox = ship ? shipBox(ship) : null;
    const size = fullBox ? Math.max(fullBox.right - fullBox.left, fullBox.bottom - fullBox.top) : 0;
    const close = ship && size >= MIN_SHIP ? ship : null;
    const box = close ? fullBox : null;

    // Hot air where the engines pass, spreading and cooling.
    if (kind === "heat" && close?.engine && now - lastHeatAt > HEAT_SAMPLE * 1000) {
      lastHeatAt = now;
      heat.unshift({ x: close.engine.x, y: close.engine.y, at: now, radius: Math.min(230, size * 0.34) });
      // And along the exhaust, a little way behind them.
      if (close.tail) {
        const { engine, tail } = close;
        const along = (share: number) => ({ x: engine.x + (tail.x - engine.x) * share, y: engine.y + (tail.y - engine.y) * share });
        const back = along(0.35);
        heat.unshift({ x: back.x, y: back.y, at: now - 120, radius: Math.min(260, size * 0.4) });
        // The plume further out: wider, already cooling.
        const far = along(0.75);
        heat.unshift({ x: far.x, y: far.y, at: now - 300, radius: Math.min(290, size * 0.46) });
      }
    }
    while (heat.length && now - heat[heat.length - 1].at > HEAT_LIFE * 1000) heat.pop();

    const elements = document.querySelectorAll<HTMLImageElement | HTMLCanvasElement>(TARGETS);
    const seen = new Set<Element>();
    let busy = Boolean(ship) || heat.length > 0 || particles.length > 0;
    const lensAt = close ? { x: close.x, y: close.y, r: Math.min(120, size * 0.2) } : null;

    elements.forEach((element) => {
      if (element.closest(".showcase-viewer")) return;
      const rect = element.getBoundingClientRect();
      if (rect.width < 8 || rect.height < 8 || rect.bottom < 0 || rect.top > window.innerHeight) return;
      seen.add(element);
      const target = targetOf(element);

      // What touches this image now.
      const heatHere: number[] = [];
      if (kind === "heat") {
        for (const puff of heat) {
          const age = (now - puff.at) / 1000;
          const radius = puff.radius * (1 + age * 1.2);
          const amount = Math.pow(Math.max(0, 1 - age / HEAT_LIFE), 1.5);
          const puffBox = { left: puff.x - radius, right: puff.x + radius, top: puff.y - radius, bottom: puff.y + radius };
          if (amount > 0.01 && near(rect, puffBox, 0) && heatHere.length < MAX_HEAT * 4) heatHere.push(puff.x - rect.left, puff.y - rect.top, radius, amount);
        }
      }
      const lensWant = kind === "lens" && lensAt && near(rect, { left: lensAt.x, right: lensAt.x, top: lensAt.y, bottom: lensAt.y }, lensAt.r * 3) ? 1 : 0;
      target.lens += (lensWant - target.lens) * (lensWant ? 0.12 : 0.08);
      if (target.lens < 0.005 && !lensWant) target.lens = 0;

      // Ripple: particles shed at an image the ship is near.
      if (kind === "ripple" && close && box && near(rect, box, SHED_REACH) && target.shed < 4 && now > target.shedAt) {
        target.shedAt = now + rand(110, 300);
        target.shed += 1;
        const from = close.engine ?? { x: close.x, y: close.y };
        const to = { x: rand(0.12, 0.88) * rect.width, y: rand(0.15, 0.85) * rect.height };
        const toScreen = { x: rect.left + to.x, y: rect.top + to.y };
        const bendBy = rand(-0.35, 0.35);
        particles.push({
          target: element,
          from: { x: from.x + rand(-10, 10), y: from.y + rand(-10, 10) },
          bend: { x: (from.x + toScreen.x) / 2 - (toScreen.y - from.y) * bendBy, y: (from.y + toScreen.y) / 2 + (toScreen.x - from.x) * bendBy },
          to,
          at: now,
          duration: rand(380, 650),
          trail: [],
        });
      }
      target.hits = target.hits.filter((hit) => now - hit.at < hit.duration * 1000);

      const active = heatHere.length > 0 || target.lens > 0 || target.hits.length > 0;
      if (active && prepare(target)) {
        show(target);
        draw(target, rect, now, heatHere, lensAt);
        busy = true;
      } else {
        if (!active) hide(target);
        else busy = true;
      }
    });
    // Text: how strongly each effect reaches it, as one displacement filter.
    const textElements = document.querySelectorAll<HTMLElement>(TEXT_TARGETS);
    const textSeen = new Set<Element>();
    textElements.forEach((element) => {
      const rect = element.getBoundingClientRect();
      if (rect.width < 4 || rect.height < 4 || rect.bottom < 0 || rect.top > window.innerHeight) return;
      textSeen.add(element);
      let text = texts.get(element);
      if (!text) {
        text = { element, filter: null, kind: null, lens: 0, hits: [], shedAt: 0, shed: 0, before: "" };
        texts.set(element, text);
      }
      let heatAmount = 0;
      if (kind === "heat") {
        for (const puff of heat) {
          const age = (now - puff.at) / 1000;
          const radius = puff.radius * (1 + age * 1.2);
          const amount = Math.pow(Math.max(0, 1 - age / HEAT_LIFE), 1.5);
          if (near(rect, { left: puff.x - radius, right: puff.x + radius, top: puff.y - radius, bottom: puff.y + radius }, 0)) heatAmount = Math.max(heatAmount, amount);
        }
      }
      const lensWant = kind === "lens" && lensAt && near(rect, { left: lensAt.x, right: lensAt.x, top: lensAt.y, bottom: lensAt.y }, lensAt.r * 3) ? 1 : 0;
      text.lens += (lensWant - text.lens) * (lensWant ? 0.12 : 0.08);
      if (text.lens < 0.005 && !lensWant) text.lens = 0;
      if (kind === "ripple" && close && box && near(rect, box, SHED_REACH) && text.shed < 3 && now > text.shedAt) {
        text.shedAt = now + rand(180, 420);
        text.shed += 1;
        const from = close.engine ?? { x: close.x, y: close.y };
        const to = { x: rand(0.1, 0.9) * rect.width, y: rand(0.2, 0.8) * rect.height };
        const toScreen = { x: rect.left + to.x, y: rect.top + to.y };
        const bendBy = rand(-0.35, 0.35);
        particles.push({
          target: element,
          from: { x: from.x + rand(-10, 10), y: from.y + rand(-10, 10) },
          bend: { x: (from.x + toScreen.x) / 2 - (toScreen.y - from.y) * bendBy, y: (from.y + toScreen.y) / 2 + (toScreen.x - from.x) * bendBy },
          to,
          at: now,
          duration: rand(380, 650),
          trail: [],
        });
      }
      const RIPPLE_SECONDS = 1.6;
      text.hits = text.hits.filter((hit) => now - hit.at < RIPPLE_SECONDS * 1000);
      const active = heatAmount > 0.01 || text.lens > 0 || text.hits.length > 0;
      if (!active) {
        dropFilter(text);
        return;
      }
      busy = true;
      if (text.filter && text.kind !== kind) dropFilter(text);
      if (!text.filter) buildFilter(text, rect);
      const filter = text.filter as SVGFilterElement;
      const displace = filter.querySelector("feDisplacementMap");
      if (kind === "heat") {
        // Rising: the noise drifts up past the text.
        const rise = ((now / 1000) * 46) % 600;
        filter.querySelector("feTurbulence")?.setAttribute("y", String(-60 + rise));
        filter.querySelector("feTurbulence")?.setAttribute("height", String(rect.height + 120));
        filter.querySelector("feOffset")?.setAttribute("dy", String(-rise));
        displace?.setAttribute("scale", (heatAmount * 3 + heatAmount * heatAmount * 9).toFixed(2));
        filter.querySelector("feDropShadow")?.setAttribute("flood-opacity", (Math.pow(heatAmount, 1.5) * 0.9).toFixed(3));
      } else if (kind === "lens" && lensAt) {
        const reach = lensAt.r * 5;
        const image = filter.querySelector("feImage");
        image?.setAttribute("x", (lensAt.x - rect.left - reach).toFixed(1));
        image?.setAttribute("y", (lensAt.y - rect.top - reach).toFixed(1));
        image?.setAttribute("width", (reach * 2).toFixed(1));
        image?.setAttribute("height", (reach * 2).toFixed(1));
        displace?.setAttribute("scale", (2 * LENS_PEAK * lensAt.r * text.lens).toFixed(2));
      } else if (kind === "ripple" && text.hits.length) {
        // The latest hit's ring, spreading and settling.
        const hit = text.hits[text.hits.length - 1];
        const t = (now - hit.at) / 1000 / RIPPLE_SECONDS;
        const radius = Math.max(4, hit.reach * Math.min(1, 0.15 + t * 1.3));
        const image = filter.querySelector("feImage");
        image?.setAttribute("x", (hit.x - radius).toFixed(1));
        image?.setAttribute("y", (hit.y - radius).toFixed(1));
        image?.setAttribute("width", (radius * 2).toFixed(1));
        image?.setAttribute("height", (radius * 2).toFixed(1));
        displace?.setAttribute("scale", (Math.min(12, rect.height * 0.3) * (1 - t) * (1 - t)).toFixed(2));
      } else {
        displace?.setAttribute("scale", "0");
      }
    });
    for (const [element, text] of texts) {
      if (textSeen.has(element)) continue;
      dropFilter(text);
      if (!element.isConnected) texts.delete(element);
    }

    // Gone from the page or off screen: put it back as it was.
    for (const [element, target] of targets) {
      if (seen.has(element)) continue;
      hide(target);
      if (!element.isConnected) {
        if (target.texture) gl.deleteTexture(target.texture);
        targets.delete(element);
      }
    }

    // The particles, flying in and sinking into the surface.
    if (particles.length) {
      ensureFxCanvas();
      const canvas = fxCanvas as HTMLCanvasElement;
      const context = fxContext as CanvasRenderingContext2D;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(window.innerWidth * dpr);
      const height = Math.round(window.innerHeight * dpr);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, window.innerWidth, window.innerHeight);
      context.globalCompositeOperation = "lighter";
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        const particle = particles[i];
        const rect = particle.target.isConnected ? particle.target.getBoundingClientRect() : null;
        const t = (now - particle.at) / particle.duration;
        if (!rect || t >= 1) {
          particles.splice(i, 1);
          if (rect && t >= 1) {
            const text = texts.get(particle.target);
            if (text) text.hits.push({ x: particle.to.x, y: particle.to.y, at: now, reach: rand(0.5, 0.8) * Math.max(rect.width, rect.height) });
            const target = targets.get(particle.target);
            target?.hits.push({
              x: particle.to.x,
              y: particle.to.y,
              at: now,
              duration: rand(2.2, 3.4),
              amplitude: rand(0.45, 1.6) * (rect.width / PLATE_WIDTH),
              wavelength: rand(6.5, 12.5) * (rect.width / PLATE_WIDTH),
              speed: rand(26, 70) * (rect.width / PLATE_WIDTH),
              travel: rand(12, 30) * (rect.width / PLATE_WIDTH),
            });
            if (target && target.hits.length > MAX_HITS) target.hits.shift();
          }
          continue;
        }
        // Eased in along a curve, to where it lands on the (possibly scrolled) image.
        const e = t * t * (3 - 2 * t);
        const to = { x: rect.left + particle.to.x, y: rect.top + particle.to.y };
        const a = (1 - e) * (1 - e);
        const b = 2 * (1 - e) * e;
        const c = e * e;
        const at = { x: a * particle.from.x + b * particle.bend.x + c * to.x, y: a * particle.from.y + b * particle.bend.y + c * to.y };
        particle.trail.unshift(at);
        if (particle.trail.length > 9) particle.trail.length = 9;
        // Shrinks into the surface over its last stretch.
        const sink = t > 0.8 ? 1 - (t - 0.8) / 0.2 : 1;
        particle.trail.forEach((point, index) => {
          const fade = (1 - index / particle.trail.length) * sink;
          const radius = (index === 0 ? 7 : 4.5) * fade + 0.5;
          const glow = context.createRadialGradient(point.x, point.y, 0, point.x, point.y, radius * 2.2);
          glow.addColorStop(0, `rgba(255, 255, 255, ${0.95 * fade})`);
          glow.addColorStop(0.35, `rgba(${PARTICLE_COLOR}, ${0.8 * fade})`);
          glow.addColorStop(1, `rgba(${PARTICLE_COLOR}, 0)`);
          context.fillStyle = glow;
          context.beginPath();
          context.arc(point.x, point.y, radius * 2.2, 0, Math.PI * 2);
          context.fill();
        });
      }
    } else if (fxCanvas) {
      dropFxCanvas();
    }

    if (busy) frame = requestAnimationFrame(step);
  };

  const wake = () => {
    if (!frame && !stopped) frame = requestAnimationFrame(step);
  };
  const unsubscribe = onShipOnScreen(wake);
  wake();

  if (import.meta.env.DEV) {
    // __shipImageFx("heat" | "lens" | "ripple") forces that effect on the next passes; () goes back to random.
    // __shipImageFx.state() shows the ship as the effects see it, and the hot air it has left.
    const helper = Object.assign(
      (next?: ShipImageFxKind) => {
        forced = next && KINDS.includes(next) ? next : null;
        return forced ?? "random";
      },
      { state: () => ({ kind, ship: getShipOnScreen(), heat: heat.map((puff) => ({ ...puff, age: performance.now() - puff.at })) }) },
    );
    (window as unknown as { __shipImageFx?: typeof helper }).__shipImageFx = helper;
  }

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    unsubscribe();
    for (const target of targets.values()) {
      hide(target);
      if (target.texture) gl.deleteTexture(target.texture);
    }
    targets.clear();
    texts.forEach(dropFilter);
    texts.clear();
    svg.remove();
    dropFxCanvas();
    gl.deleteBuffer(buffer);
    gl.deleteProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    if (import.meta.env.DEV) delete (window as unknown as { __shipImageFx?: unknown }).__shipImageFx;
  };
}
