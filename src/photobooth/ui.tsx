import { useEffect, useId, useRef } from "react";
import { Volume2, VolumeX } from "lucide-react";
import type { FeedSlot } from "./cameras";
import type { StickerKind } from "./strip";

/** A live preview of one feed (camera or demo), painted at up to 30 fps from the shared draw call. */
export function FeedView({ slot }: { slot: FeedSlot }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    let last = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      if (now - last < 1000 / 30) return;
      last = now;
      const rect = canvas.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(rect.width * dpr);
      const h = Math.round(rect.height * dpr);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      slot.draw(ctx, 0, 0, w, h, true);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [slot]);
  return <canvas ref={ref} aria-hidden="true" />;
}

/** A curvy wood-engraving style flourish for the "Customize your photo strip" plaque. */
export function ScrollFlourish({ flip = false }: { flip?: boolean }) {
  return (
    <svg
      className="pb-scroll"
      viewBox="0 0 60 22"
      fill="none"
      aria-hidden="true"
      style={flip ? { transform: "scaleX(-1)" } : undefined}
    >
      <path
        d="M2 11 C 10 2, 20 2, 24 11 C 27 17, 22 20, 18 16 C 15 12, 20 8, 27 11 C 34 14, 38 17, 46 15 C 52 13, 56 9, 58 5"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path
        d="M28 11 C 36 8, 44 6, 53 2"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.7"
      />
      <circle cx="55" cy="18" r="2.3" fill="currentColor" />
    </svg>
  );
}

const STAR_POINTS = (() => {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 48 : 21;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push(`${(Math.cos(a) * r).toFixed(1)},${(3 + Math.sin(a) * r).toFixed(1)}`);
  }
  return pts.join(" ");
})();

/** Vector versions of the strip stickers, used on the sticker tray buttons. */
export function StickerIcon({ kind }: { kind: StickerKind }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gold = (
    <linearGradient id={`${uid}g`} x1="0" y1="-48" x2="0" y2="46" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#ffe993" />
      <stop offset="0.5" stopColor="#f3c04a" />
      <stop offset="1" stopColor="#cb8d1d" />
    </linearGradient>
  );
  const red = (
    <linearGradient id={`${uid}r`} x1="0" y1="-38" x2="0" y2="42" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#ff8a83" />
      <stop offset="0.5" stopColor="#e03a40" />
      <stop offset="1" stopColor="#a8161f" />
    </linearGradient>
  );
  const steel = (
    <linearGradient id={`${uid}s`} x1="0" y1="-34" x2="0" y2="36" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#a3a9b1" />
      <stop offset="0.5" stopColor="#666c75" />
      <stop offset="1" stopColor="#33373d" />
    </linearGradient>
  );
  const blue = (
    <radialGradient id={`${uid}b`} cx="-6" cy="-3" r="22" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#9fd4ff" />
      <stop offset="0.5" stopColor="#2e6ca6" />
      <stop offset="1" stopColor="#10233d" />
    </radialGradient>
  );
  const yellow = (
    <radialGradient id={`${uid}y`} cx="-14" cy="-16" r="56" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#fff0a0" />
      <stop offset="0.55" stopColor="#f8cc42" />
      <stop offset="1" stopColor="#d99a16" />
    </radialGradient>
  );
  const pale = (
    <linearGradient id={`${uid}p`} x1="0" y1="-48" x2="0" y2="48" gradientUnits="userSpaceOnUse">
      <stop offset="0" stopColor="#fffbe8" />
      <stop offset="0.55" stopColor="#ffe9a6" />
      <stop offset="1" stopColor="#f0bf52" />
    </linearGradient>
  );

  return (
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <g transform="translate(50 50)">
        {kind === "star" && (
          <>
            <defs>{gold}</defs>
            <polygon points={STAR_POINTS} fill={`url(#${uid}g)`} stroke="#7a4e0a" strokeWidth="3.5" strokeLinejoin="round" />
            <ellipse cx="-11" cy="-17" rx="10" ry="5" fill="rgba(255,255,255,0.5)" />
          </>
        )}
        {kind === "heart" && (
          <>
            <defs>{red}</defs>
            <path
              d="M0 42 C-60 4 -48 -46 -15 -37 C-5 -34 0 -26 0 -21 C0 -26 5 -34 15 -37 C48 -46 60 4 0 42 Z"
              fill={`url(#${uid}r)`}
              stroke="#6e0c12"
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <ellipse cx="-19" cy="-17" rx="10" ry="6" transform="rotate(-28 -19 -17)" fill="rgba(255,255,255,0.55)" />
          </>
        )}
        {kind === "camera" && (
          <>
            <defs>
              {steel}
              {blue}
            </defs>
            <rect x="-20" y="-44" width="40" height="22" rx="7" fill="#4b5057" />
            <rect x="-48" y="-32" width="96" height="66" rx="13" fill={`url(#${uid}s)`} stroke="#14161a" strokeWidth="3.5" />
            <rect x="-39" y="-24" width="20" height="11" rx="3" fill="#ffe08a" />
            <circle cx="34" cy="-19" r="4" fill="#ff5a4d" />
            <circle cx="0" cy="4" r="25" fill="#e3e7ec" stroke="#191c21" strokeWidth="3" />
            <circle cx="0" cy="4" r="17" fill={`url(#${uid}b)`} />
            <ellipse cx="-6" cy="-2" rx="4.5" ry="3.2" fill="rgba(255,255,255,0.7)" />
          </>
        )}
        {kind === "smile" && (
          <>
            <defs>{yellow}</defs>
            <circle cx="0" cy="0" r="47" fill={`url(#${uid}y)`} stroke="#7a4e0a" strokeWidth="3.5" />
            <ellipse cx="-16" cy="-9" rx="6" ry="8.5" fill="#3a2508" />
            <ellipse cx="16" cy="-9" rx="6" ry="8.5" fill="#3a2508" />
            <circle cx="-14" cy="-12" r="2" fill="rgba(255,255,255,0.8)" />
            <circle cx="18" cy="-12" r="2" fill="rgba(255,255,255,0.8)" />
            <ellipse cx="-30" cy="10" rx="8" ry="5.5" fill="rgba(240,110,90,0.4)" />
            <ellipse cx="30" cy="10" rx="8" ry="5.5" fill="rgba(240,110,90,0.4)" />
            <path d="M-21 11 Q0 34 21 11" fill="none" stroke="#3a2508" strokeWidth="6" strokeLinecap="round" />
          </>
        )}
        {kind === "crown" && (
          <>
            <defs>{gold}</defs>
            <path d="M-44 30 L-50 -28 L-24 -8 L0 -44 L24 -8 L50 -28 L44 30 Z" fill={`url(#${uid}g)`} stroke="#7a4e0a" strokeWidth="3.5" strokeLinejoin="round" />
            <rect x="-44" y="24" width="88" height="22" rx="7" fill={`url(#${uid}g)`} stroke="#7a4e0a" strokeWidth="3.5" />
            <circle cx="-50" cy="-32" r="7" fill="#e0484e" />
            <circle cx="0" cy="-48" r="8" fill="#4aa3d8" />
            <circle cx="50" cy="-32" r="7" fill="#e0484e" />
            <circle cx="-17" cy="35" r="6" fill="#4aa3d8" />
            <circle cx="17" cy="35" r="6" fill="#e0484e" />
            <circle cx="-52" cy="-34" r="2" fill="rgba(255,255,255,0.6)" />
            <circle cx="-2" cy="-50" r="2.4" fill="rgba(255,255,255,0.6)" />
          </>
        )}
        {kind === "sparkle" && (
          <>
            <defs>{pale}</defs>
            <path
              d="M0 -48 C6 -18 18 -6 48 0 C18 6 6 18 0 48 C-6 18 -18 6 -48 0 C-18 -6 -6 -18 0 -48 Z"
              fill={`url(#${uid}p)`}
              stroke="#b07c1a"
              strokeWidth="3"
              strokeLinejoin="round"
            />
            <circle cx="0" cy="0" r="7" fill="rgba(255,255,255,0.7)" />
          </>
        )}
      </g>
    </svg>
  );
}

export function SoundToggle({ muted, onToggle }: { muted: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className={`pb-sound${muted ? " off" : ""}`}
      onClick={onToggle}
      aria-label={muted ? "Turn sound on" : "Turn sound off"}
      title={muted ? "Turn sound on" : "Turn sound off"}
    >
      {muted ? <VolumeX size={19} strokeWidth={2.2} /> : <Volume2 size={19} strokeWidth={2.2} />}
    </button>
  );
}
