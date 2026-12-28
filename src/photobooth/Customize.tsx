import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { sfx } from "./sound";
import {
  BRUSH_SIZE,
  PALETTE,
  STICKER_SIZE,
  STICKERS,
  STRIP_H,
  STRIP_W,
  drawAnnotations,
  emptyAnnotations,
  isOnPaper,
  renderFinishedStrip,
  stripToJpegDataUrl,
  type Annotations,
  type Pt,
  type StickerKind,
} from "./strip";
import { ScrollFlourish, StickerIcon } from "./ui";

type Tool = "brush" | "sticker";

type Drag =
  | { type: "brush"; lifted: boolean }
  | { type: "sticker"; index: number; ox: number; oy: number }
  | null;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const STICKER_ROT = [-7, 6, -11, 9, -4, 12];

/** Stickers may sit anywhere on the strip, but their centre stays fully inside it. */
const stickerBounds = (x: number, y: number): Pt => [
  clamp(x, 46, STRIP_W - 46),
  clamp(y, STICKER_SIZE * 0.42, STRIP_H - STICKER_SIZE * 0.42),
];

/**
 * Scene 4 — the customizing table. The base strip sits on a burlap mat; a brush paints on the
 * white paper only (never across the photos) and 3D stickers can be dropped and dragged around.
 */
export function Customize({
  base,
  onDone,
}: {
  base: HTMLCanvasElement;
  onDone: (finished: HTMLCanvasElement, jpeg: string) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const annRef = useRef<Annotations>(emptyAnnotations());
  const dragRef = useRef<Drag>(null);
  const rafRef = useRef(0);
  const baseRef = useRef(base);
  baseRef.current = base;

  const [tool, setTool] = useState<Tool>("brush");
  const [colorIdx, setColorIdx] = useState(0);
  const [stickerIdx, setStickerIdx] = useState(1);
  const [rev, setRev] = useState(0);
  const doneRef = useRef(false);

  /* ---- painting the preview canvas (strip units → canvas pixels) ---- */
  const paint = useCallback(() => {
    rafRef.current = 0;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(2, Math.round(rect.width * dpr));
    const h = Math.max(2, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const s = w / STRIP_W;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.save();
    ctx.scale(s, s);
    ctx.drawImage(baseRef.current, 0, 0, STRIP_W, STRIP_H);
    drawAnnotations(ctx, annRef.current);
    ctx.restore();
  }, []);

  const schedule = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(paint);
  }, [paint]);

  useEffect(() => {
    schedule();
    const wrap = wrapRef.current;
    if (!wrap) return;
    const ro = new ResizeObserver(() => schedule());
    ro.observe(wrap);
    return () => {
      ro.disconnect();
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    };
  }, [schedule]);

  /* ---- pointer helpers ---- */
  const toStrip = (clientX: number, clientY: number): Pt => {
    const rect = wrapRef.current!.getBoundingClientRect();
    return [
      ((clientX - rect.left) / rect.width) * STRIP_W,
      ((clientY - rect.top) / rect.height) * STRIP_H,
    ];
  };

  const bump = () => setRev((v) => v + 1);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const wrap = wrapRef.current;
    if (!wrap) return;
    e.preventDefault();
    sfx.unlock();
    const [x, y] = toStrip(e.clientX, e.clientY);

    if (tool === "brush") {
      if (!isOnPaper(x, y)) {
        // the brush refuses to mark the photos or the mat
        sfx.error();
        return;
      }
      annRef.current.strokes.push({
        color: PALETTE[colorIdx].value,
        size: BRUSH_SIZE,
        pts: [[x, y]],
      });
      dragRef.current = { type: "brush", lifted: false };
      sfx.brush();
    } else {
      const stickers = annRef.current.stickers;
      let hit = -1;
      for (let i = stickers.length - 1; i >= 0; i--) {
        const s = stickers[i];
        const d = Math.hypot(s.x - x, s.y - y);
        if (d <= s.size * 0.5) {
          hit = i;
          break;
        }
      }
      if (hit >= 0) {
        dragRef.current = {
          type: "sticker",
          index: hit,
          ox: x - stickers[hit].x,
          oy: y - stickers[hit].y,
        };
      } else {
        const kind: StickerKind = STICKERS[stickerIdx].kind;
        const [sx, sy] = stickerBounds(x, y);
        stickers.push({
          kind,
          x: sx,
          y: sy,
          size: STICKER_SIZE,
          rot: STICKER_ROT[stickers.length % STICKER_ROT.length],
        });
        dragRef.current = { type: "sticker", index: stickers.length - 1, ox: 0, oy: 0 };
      }
      sfx.pluck();
    }
    wrap.setPointerCapture(e.pointerId);
    schedule();
    bump();
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const [x, y] = toStrip(e.clientX, e.clientY);
    if (drag.type === "brush") {
      const strokes = annRef.current.strokes;
      const cur = strokes[strokes.length - 1];
      if (!cur) return;
      const onPaper = isOnPaper(x, y);
      if (!onPaper) {
        drag.lifted = true;
        return;
      }
      if (drag.lifted) {
        // re-entered the paper somewhere else: begin a fresh stroke so no line crosses a photo
        strokes.push({ color: cur.color, size: cur.size, pts: [[x, y]] });
        drag.lifted = false;
      } else {
        const last = cur.pts[cur.pts.length - 1];
        if (Math.hypot(x - last[0], y - last[1]) < 7) return;
        if (!isOnPaper((x + last[0]) / 2, (y + last[1]) / 2)) {
          strokes.push({ color: cur.color, size: cur.size, pts: [[x, y]] });
        } else {
          cur.pts.push([x, y]);
        }
      }
    } else {
      const s = annRef.current.stickers[drag.index];
      if (!s) return;
      const [sx, sy] = stickerBounds(x - drag.ox, y - drag.oy);
      s.x = sx;
      s.y = sy;
    }
    schedule();
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    try {
      if (wrapRef.current?.hasPointerCapture(e.pointerId)) {
        wrapRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      /* pointer already released */
    }
    bump();
  };

  /* ---- buttons ---- */
  const chooseColor = (i: number) => {
    sfx.unlock();
    sfx.click();
    setColorIdx(i);
    setTool("brush");
  };
  const chooseSticker = (i: number) => {
    sfx.unlock();
    sfx.click();
    setStickerIdx(i);
    setTool("sticker");
  };
  const reset = () => {
    if (doneRef.current) return;
    annRef.current = emptyAnnotations();
    dragRef.current = null;
    sfx.whoosh();
    schedule();
    bump();
  };
  const done = () => {
    if (doneRef.current) return;
    doneRef.current = true;
    dragRef.current = null;
    sfx.click();
    sfx.chime();
    const finished = renderFinishedStrip(base, annRef.current);
    const jpeg = stripToJpegDataUrl(finished, 720, 0.82);
    onDone(finished, jpeg);
  };

  const hasMarks = rev >= 0 && (annRef.current.strokes.length > 0 || annRef.current.stickers.length > 0);
  const hint =
    tool === "brush"
      ? "Drag the brush over the white paper to paint. It won't mark your photos."
      : "Click the strip to place a sticker, then drag it wherever you like.";

  return (
    <div className="pb-scene pb-table-scene">
      <div className="pb-table-head">
        <div className="pb-brass">
          <div className="pb-enamel">
            <h2 className="pb-table-title">
              <ScrollFlourish />
              <span>CUSTOMIZE YOUR PHOTO STRIP</span>
              <ScrollFlourish flip />
            </h2>
          </div>
        </div>
      </div>

      <div className="pb-table">
        <div className="pb-table-grid">
          {/* COLOR PALETTE + 3D PAINTBRUSH */}
          <div className="pb-tray palette">
            <span className="pb-tray-name">COLOR PALETTE</span>
            <div className="pb-pans" role="group" aria-label="Paint colors">
              {PALETTE.map((p, i) => {
                const active = tool === "brush" && colorIdx === i;
                return (
                  <button
                    key={p.name}
                    type="button"
                    className={`pb-pan${active ? " active" : ""}`}
                    style={{ "--pan": p.value } as CSSProperties}
                    aria-label={`${p.name} brush`}
                    aria-pressed={active}
                    title={`${p.name} brush`}
                    onClick={() => chooseColor(i)}
                  />
                );
              })}
            </div>
            <span className="pb-tag">3D PAINTBRUSH</span>
          </div>

          {/* the strip on its burlap mat */}
          <div className="pb-mat">
            <div
              ref={wrapRef}
              className={`pb-strip-wrap ${tool}`}
              role="img"
              aria-label="Photo strip on the mat. Drag on the white paper with the brush, or place and drag stickers."
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onLostPointerCapture={() => {
                dragRef.current = null;
              }}
            >
              <canvas ref={canvasRef} aria-hidden="true" />
            </div>
            <div className="pb-strip-tools">
              <span className="pb-mat-hint">{hint}</span>
            </div>
          </div>

          {/* 3D STICKERS */}
          <div className="pb-tray stickers">
            <span className="pb-tray-name">3D STICKERS</span>
            <div className="pb-sticker-grid" role="group" aria-label="Stickers">
              {STICKERS.map((s, i) => {
                const active = tool === "sticker" && stickerIdx === i;
                return (
                  <button
                    key={s.kind}
                    type="button"
                    className={`pb-sticker-btn${active ? " active" : ""}`}
                    aria-label={`${s.name} sticker`}
                    aria-pressed={active}
                    title={`${s.name} sticker`}
                    onClick={() => chooseSticker(i)}
                  >
                    <StickerIcon kind={s.kind} />
                  </button>
                );
              })}
            </div>
            <span className="pb-tag">PLACE &amp; DRAG</span>
          </div>
        </div>
      </div>

      <div className="pb-table-lip" aria-hidden="true" />

      <div className="pb-table-actions">
        <button type="button" className="pb-btn-ghost" onClick={reset} disabled={!hasMarks}>
          <RotateCcw size={15} strokeWidth={2.6} aria-hidden="true" />
          RESET
        </button>
        <button type="button" className="pb-btn-red" onClick={done}>
          <Sparkles size={17} strokeWidth={2.6} aria-hidden="true" />
          DONE &amp; SHARE
        </button>
      </div>
    </div>
  );
}
