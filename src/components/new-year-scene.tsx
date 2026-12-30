"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ShareNetwork } from "@phosphor-icons/react/ssr";
import { startNewYearSky, type NewYearSky } from "@/lib/new-year-canvas";
import { NEW_YEAR_SEASON } from "@/lib/season";
import { ShareButton } from "@/components/share";

const { year } = NEW_YEAR_SEASON;

/** The logo's four shares, in the order they fill the plate; the last one is the amber share. */
const QUARTERS = [
  "M48 48 L8 48 A40 40 0 0 1 48 8 Z",
  "M48 52 L48 92 A40 40 0 0 1 8 52 Z",
  "M52 52 L92 52 A40 40 0 0 1 52 92 Z",
  "M52 48 L52 8 A40 40 0 0 1 92 48 Z",
];

/** Anything you can press keeps its own tap; only taps on empty page catch a share. */
const PRESSABLE = "a,button,input,select,textarea,label,summary,dialog,[role=button],[role=radio],[contenteditable]";

export function NewYearScene({ onOff }: { onOff: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const plate = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const sky = useRef<NewYearSky | null>(null);
  const caught = useRef(0);
  const [shares, setShares] = useState(0);
  const [plates, setPlates] = useState(0);
  const [hint, setHint] = useState(true);

  const add = useCallback(() => {
    // Shares that land while the plate is full (the show is on) don't count.
    if (caught.current >= 4) return;
    caught.current++;
    setShares(caught.current);
    setHint(false);
    if (caught.current < 4) return;
    setPlates((n) => n + 1);
    sky.current?.show();
    setTimeout(() => dialog.current?.isConnected && !dialog.current.open && dialog.current.showModal(), sky.current ? 3400 : 200);
  }, []);

  useEffect(() => {
    if (!canvas.current || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const s = startNewYearSky(canvas.current, {
      year,
      plate: () => {
        const r = plate.current?.getBoundingClientRect();
        return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: innerWidth, y: innerHeight };
      },
      onCaught: add,
    });
    sky.current = s;
    let from: { x: number; y: number } | null = null;
    const free = (e: PointerEvent) => !(e.target instanceof Element && e.target.closest(PRESSABLE));
    const down = (e: PointerEvent) => {
      from = e.isPrimary && free(e) ? { x: e.clientX, y: e.clientY } : null;
    };
    const up = (e: PointerEvent) => {
      // A scroll or a text selection isn't a tap.
      if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 10) s.tap(e.clientX, e.clientY);
      from = null;
    };
    addEventListener("pointerdown", down, { passive: true });
    addEventListener("pointerup", up, { passive: true });
    return () => {
      removeEventListener("pointerdown", down);
      removeEventListener("pointerup", up);
      s.stop();
      sky.current = null;
    };
  }, [add]);

  const again = () => {
    caught.current = 0;
    setShares(0);
  };

  return (
    <div className="no-print">
      <Lights />
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none fixed inset-0 z-50 h-dvh w-dvw" />

      <div className="pointer-events-none fixed right-4 bottom-36 z-40 flex items-center gap-2 md:right-6 md:bottom-6">
        {hint && (
          <p className="ny-hint max-w-48 rounded-2xl rounded-br-md border border-line bg-surface px-3 py-2 text-xs shadow-[var(--shadow-lift)]">
            <b>Happy New Year!</b> Catch four falling shares to fill the plate.
          </p>
        )}
        <button
          ref={plate}
          type="button"
          onClick={() => (sky.current ? sky.current.send() : add())}
          aria-label={`New Year plate, ${shares} of 4 shares. Add a share`}
          className="ny-plate pointer-events-auto size-14 rounded-full border border-line bg-surface p-1.5 shadow-[var(--shadow-lift)] transition-transform duration-200 ease-(--ease-out-soft) hover:scale-105 active:scale-95"
        >
          <svg viewBox="0 0 100 100" aria-hidden="true">
            {QUARTERS.map((d, i) => (
              <path
                key={d}
                d={d}
                fill={i < shares ? (i === 3 ? "var(--amber)" : "var(--brand)") : "var(--surface-2)"}
                stroke={i < shares ? "none" : "var(--line)"}
                strokeWidth={2}
                className="transition-[fill] duration-300"
              />
            ))}
          </svg>
        </button>
      </div>

      <dialog
        ref={dialog}
        aria-labelledby="new-year-title"
        className="confirm-dialog overflow-hidden p-0 text-center"
        onClose={again}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
      >
        <div className="ny-night relative px-6 pt-9 pb-7">
          <svg viewBox="0 0 100 100" className="ny-whole mx-auto size-20" aria-hidden="true">
            {QUARTERS.map((d, i) => (
              <path key={d} d={d} fill={i === 3 ? "#f2a33a" : "#ffffff"} />
            ))}
          </svg>
          <h2 id="new-year-title" className="mt-5 text-3xl leading-tight font-semibold text-white">
            Happy New Year <span className="text-[#ffd98f]">{year}</span>
          </h2>
        </div>
        <div className="space-y-4 p-6">
          <p className="text-sm text-muted">
            Four shares make a whole plate. Thank you for sharing yours with us. May the year bring good company, full plates
            and zero pending balances.
          </p>
          {plates > 1 && <p className="text-xs text-muted tabular-nums">Plates you filled: {plates}</p>}
          <ShareButton
            className="btn-primary w-full"
            text={`Happy New Year ${year}! May your plates be full and your balances be zero. Share costs with your people on Kotasa: ${typeof location === "undefined" ? "" : location.origin}`}
          >
            <ShareNetwork size={16} aria-hidden="true" /> Send the wish to a friend
          </ShareButton>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost flex-1" onClick={() => dialog.current?.close()}>
              Fill another
            </button>
            <button type="button" className="btn-ghost flex-1" onClick={onOff}>
              Turn this off
            </button>
          </div>
        </div>
      </dialog>
    </div>
  );
}

const BULBS = ["var(--brand)", "var(--amber)", "var(--danger)", "var(--info-ink)"];
const SPAN = 160;

/** A string of lights along the top edge, one repeating swag. */
function Lights() {
  const bulbs = [0.1, 0.3, 0.5, 0.7, 0.9].map((t, i) => ({
    x: t * SPAN,
    y: 1 + 4 * 11 * t * (1 - t),
    color: BULBS[i % BULBS.length],
    delay: `${-i * 0.7}s`,
  }));
  return (
    <svg className="pointer-events-none fixed inset-x-0 top-0 z-30 h-6 w-full" aria-hidden="true">
      <defs>
        <pattern id="ny-lights" width={SPAN} height={24} patternUnits="userSpaceOnUse">
          <path d={`M0 1 Q${SPAN / 2} 23 ${SPAN} 1`} fill="none" stroke="var(--muted)" strokeWidth={1} opacity={0.6} />
          {bulbs.map((b) => (
            <g key={b.x} transform={`translate(${b.x} ${b.y})`}>
              <circle cy={4} r={6} fill={b.color} opacity={0.18} />
              <ellipse cy={4} rx={2.6} ry={3.8} fill={b.color} className="ny-bulb" style={{ animationDelay: b.delay }} />
            </g>
          ))}
        </pattern>
      </defs>
      <rect width="100%" height="24" fill="url(#ny-lights)" />
    </svg>
  );
}
