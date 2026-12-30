// The New Year sky, drawn on one canvas over the page (components/new-year-scene.tsx). Shares (the
// quarter plates of the logo) drift down; four of them make a whole plate, and a whole plate sets off
// fireworks that spell the year. Nothing here takes taps: the page underneath keeps working.

type Share = { x: number; y: number; vy: number; sway: number; phase: number; rot: number; spin: number; size: number; color: number; fly: number | null; fx: number; fy: number };
type Spark = { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number; share: boolean; tx?: number; ty?: number };
type Rocket = { x: number; y: number; vy: number; top: number; color: string };

const TAU = Math.PI * 2;
const PARTY = ["#f2a33a", "#35c39f", "#f07a66", "#9dbcf0", "#ffe3a8", "#ffffff"];
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(xs: T[]) => xs[Math.floor(Math.random() * xs.length)];

export type NewYearSky = {
  /** Try to catch the share at this point; else a few sparks. */
  tap: (x: number, y: number) => void;
  /** Send the nearest share to the plate (the plate's own button). */
  send: () => void;
  /** Night falls for a moment and fireworks write the year. */
  show: () => void;
  stop: () => void;
};

export function startNewYearSky(
  canvas: HTMLCanvasElement,
  opts: { year: number; plate: () => { x: number; y: number }; onCaught: () => void },
): NewYearSky {
  const g = canvas.getContext("2d")!;
  let w = 0;
  let h = 0;
  let frame = 0;
  let before = 0;
  let colors: string[] = [];
  let colorsAt = -Infinity;
  let showAt = -Infinity; // when the last show started (ms, animation clock)
  let clock = 0;
  let nextRocket = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const shares: Share[] = [];
  let sparks: Spark[] = [];
  let rockets: Rocket[] = [];

  const resize = () => {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    w = innerWidth;
    h = innerHeight;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const newShare = (anywhere: boolean): Share => ({
    x: rnd(0, w), y: anywhere ? rnd(-h * 0.3, h) : rnd(-80, -20), vy: rnd(18, 42), sway: rnd(8, 26), phase: rnd(0, TAU),
    rot: rnd(0, TAU), spin: rnd(-0.6, 0.6), size: rnd(13, 22), color: Math.random() < 0.4 ? 1 : 0, fly: null, fx: 0, fy: 0,
  });

  /** A quarter plate, like the ones in the logo, centred on 0,0. */
  const quarter = (size: number) => {
    g.beginPath();
    g.moveTo(-size / 2, size / 2);
    g.lineTo(-size / 2, -size / 2);
    g.arc(-size / 2, size / 2, size, -Math.PI / 2, 0);
    g.closePath();
    g.fill();
  };

  const burst = (x: number, y: number, n: number, speed: number, color: string) => {
    for (let i = 0; i < n && sparks.length < 900; i++) {
      const a = (i / n) * TAU + rnd(-0.1, 0.1);
      const v = speed * rnd(0.45, 1);
      const max = rnd(0.8, 1.6);
      sparks.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: max, max, color, size: rnd(1.4, 3), share: i % 6 === 0 });
    }
  };

  /** The year, as the points its sparks fly to. */
  const writeYear = () => {
    const c = document.createElement("canvas");
    const width = Math.min(w * 0.86, 720);
    c.width = Math.round(width);
    c.height = Math.round(width * 0.42);
    const t = c.getContext("2d", { willReadFrequently: true })!;
    t.font = `800 ${c.height * 0.92}px "Geist Variable", system-ui, sans-serif`;
    t.textAlign = "center";
    t.textBaseline = "middle";
    t.fillText(String(opts.year), c.width / 2, c.height / 2, c.width);
    const px = t.getImageData(0, 0, c.width, c.height).data;
    const step = Math.max(5, Math.round(width / 88));
    const x0 = (w - c.width) / 2;
    const y0 = h * 0.36 - c.height / 2;
    for (let y = 0; y < c.height; y += step)
      for (let x = 0; x < c.width; x += step) {
        if (px[(y * c.width + x) * 4 + 3] < 128) continue;
        const a = rnd(0, TAU);
        const v = rnd(120, 420);
        sparks.push({
          x: w / 2, y: h * 0.36, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 3.4, max: 3.4,
          color: Math.random() < 0.72 ? "#ffd98f" : pick(PARTY), size: step * 0.36, share: false, tx: x0 + x, ty: y0 + y,
        });
      }
  };

  const nearest = (x: number, y: number, reach: number) => {
    let best: Share | null = null;
    let d = reach;
    for (const s of shares) {
      if (s.fly !== null || s.y < -10) continue;
      const q = Math.hypot(s.x - x, s.y - y);
      if (q < d) [best, d] = [s, q];
    }
    return best;
  };
  const fly = (s: Share) => {
    s.fly = 0;
    s.fx = s.x;
    s.fy = s.y;
  };

  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    const dt = Math.min((now - before) / 1000, 0.05);
    before = now;
    clock += dt;
    if (clock - colorsAt > 1) {
      // Follows the theme switch.
      const css = getComputedStyle(document.documentElement);
      colors = [css.getPropertyValue("--brand").trim(), css.getPropertyValue("--amber").trim()];
      colorsAt = clock;
    }
    g.clearRect(0, 0, w, h);

    const t = clock - showAt;
    const night = t < 0 || t > 8 ? 0 : Math.min(t / 0.35, 1, (8 - t) / 1.4);
    if (night > 0) {
      g.globalAlpha = 0.93 * night;
      g.fillStyle = "#060f0c";
      g.fillRect(0, 0, w, h);
      if (t < 6.4 && clock > nextRocket) {
        nextRocket = clock + rnd(0.16, 0.42);
        rockets.push({ x: rnd(w * 0.08, w * 0.92), y: h, vy: -rnd(h * 0.9, h * 1.25), top: rnd(h * 0.08, h * 0.55), color: pick(PARTY) });
      }
    }

    for (const s of shares) {
      if (s.fly !== null) {
        s.fly += dt / 0.55;
        const k = Math.min(s.fly, 1);
        const e = 1 - (1 - k) ** 3;
        const to = opts.plate();
        s.x = s.fx + (to.x - s.fx) * e;
        s.y = s.fy + (to.y - s.fy) * e - Math.sin(k * Math.PI) * 60;
        s.rot += dt * 9;
        if (k === 1) {
          burst(to.x, to.y, 14, 130, colors[s.color]);
          Object.assign(s, newShare(false));
          opts.onCaught();
        }
      } else {
        s.y += s.vy * dt;
        s.phase += dt * 0.9;
        s.rot += s.spin * dt;
        if (s.y > h + 30) Object.assign(s, newShare(false));
      }
      g.save();
      g.translate(s.fly === null ? s.x + Math.sin(s.phase) * s.sway : s.x, s.y);
      g.rotate(s.rot);
      g.globalAlpha = s.fly === null ? 0.5 : 1;
      g.fillStyle = colors[s.color];
      quarter(s.size);
      g.restore();
    }

    rockets = rockets.filter((r) => {
      r.y += r.vy * dt;
      g.globalAlpha = 0.9;
      g.fillStyle = r.color;
      g.fillRect(r.x - 1, r.y, 2, 14);
      if (r.y > r.top) return true;
      burst(r.x, r.y, w < 640 ? 30 : 46, rnd(130, 260), r.color);
      return false;
    });

    sparks = sparks.filter((p) => {
      p.life -= dt;
      if (p.life <= 0) return false;
      const age = p.max - p.life;
      if (p.tx !== undefined && p.ty !== undefined && age > 0.25 && p.life > 0.6) {
        // Pull into the letters, and hold them there.
        const k = 1 - Math.exp(-7 * dt);
        p.x += (p.tx - p.x) * k;
        p.y += (p.ty - p.y) * k;
        p.vx = p.vy = 0;
      } else {
        p.vx *= 1 - 1.4 * dt;
        p.vy = p.vy * (1 - 1.4 * dt) + 95 * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      g.globalAlpha = Math.min(1, (p.life / p.max) * 1.8);
      g.fillStyle = p.color;
      if (p.share) {
        g.save();
        g.translate(p.x, p.y);
        g.rotate(p.life * 5);
        quarter(p.size * 2.6);
        g.restore();
      } else {
        g.beginPath();
        g.arc(p.x, p.y, p.size, 0, TAU);
        g.fill();
      }
      return true;
    });
    g.globalAlpha = 1;
  };

  // A hidden tab draws nothing.
  const onVisible = () => {
    cancelAnimationFrame(frame);
    if (document.hidden) return;
    before = performance.now();
    frame = requestAnimationFrame(draw);
  };

  resize();
  const count = w < 640 ? 8 : 16;
  for (let i = 0; i < count; i++) shares.push(newShare(true));
  addEventListener("resize", resize);
  document.addEventListener("visibilitychange", onVisible);
  onVisible();

  return {
    tap(x, y) {
      const s = nearest(x, y, 44);
      if (s) fly(s);
      else burst(x, y, 12, 110, pick(colors.length ? colors : PARTY));
    },
    send() {
      const to = opts.plate();
      const s = nearest(to.x, to.y, Infinity) ?? shares.find((x) => x.fly === null);
      if (s) fly(s);
    },
    show() {
      showAt = clock;
      nextRocket = clock;
      const id = setTimeout(() => {
        timers.delete(id);
        writeYear();
      }, 550);
      timers.add(id);
    },
    stop() {
      cancelAnimationFrame(frame);
      timers.forEach(clearTimeout);
      removeEventListener("resize", resize);
      document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
