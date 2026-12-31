import { useCallback, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { PaintBucket, RotateCcw, Sparkles } from "lucide-react";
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
  renderFrameFill,
  renderFinishedStrip,
  stripToJpegDataUrl,
  type Annotations,
  type Pt,
  type StickerKind,
} from "./strip";
import { ScrollFlourish, StickerIcon } from "./ui";
import { getStyle } from "./styles";
import { anchorStyle, useStage, useStageFallback } from "../three/Stage";

type Tool = "brush" | "fill" | "sticker";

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
 * Scene 4 — the customising table. The 3D stage renders the tabletop, the paint pots, the sticker
 * tokens, an upright copy of the strip and a title plaque (its canvas texture is updated on every
 * stroke). On large screens the HTML controls sit transparently over their 3D counterparts
 * (pans, tokens, action bar, title plaque). On phones those 3D objects are too small to be
 * comfortable touch targets, so an opaque "studio dock" below the table offers the live strip,
 * the palette, the stickers and the action buttons at full size.
 */
export function Customize({
  base,
  styleId = "classic",
  onDone,
}: {
  base: HTMLCanvasElement;
  styleId?: string;
  onDone: (finished: HTMLCanvasElement, jpeg: string) => void;
}) {
  const { engine, anchors } = useStage();
  const style = getStyle(styleId);
  // bucket fill recolours the Classic paper frame only — the supplied template designs are fixed art
  const bucketOk = style.bucketFill === true;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const compositeRef = useRef<HTMLCanvasElement | null>(null);
  const annRef = useRef<Annotations>(emptyAnnotations());
  const frameBaseRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<Drag>(null);
  const rafRef = useRef(0);
  const baseRef = useRef(base);
  baseRef.current = base;

  const [tool, setTool] = useState<Tool>("brush");
  const [colorIdx, setColorIdx] = useState(0);
  const [stickerIdx, setStickerIdx] = useState(1);
  const [rev, setRev] = useState(0);
  const doneRef = useRef(false);

  const hasAnchors = !!anchors.strip && !!anchors.mat;
  const compact = hasAnchors && (anchors.mat ? anchors.mat.w < 180 : anchors.strip.w < 100);
  const fallback = useStageFallback(hasAnchors);
  // "pending": 3D is alive and this scene is about to publish its anchors — show nothing over it
  const mode: "wide" | "compact" | "fallback" | "pending" = !hasAnchors
    ? fallback
      ? "fallback"
      : "pending"
    : compact
      ? "compact"
      : "wide";

  /* ---- painting: on-screen canvas (interactive surface) + 3D strip texture ---- */
  const paint = useCallback(() => {
    rafRef.current = 0;
    const displayBase = frameBaseRef.current ?? baseRef.current;
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    const rect = wrap.getBoundingClientRect();
    if (rect.width >= 2 && rect.height >= 2) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round(rect.width * dpr));
      const h = Math.max(2, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const s = w / STRIP_W;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.save();
        ctx.scale(s, s);
        ctx.drawImage(displayBase, 0, 0, STRIP_W, STRIP_H);
        drawAnnotations(ctx, annRef.current);
        ctx.restore();
      }
    }

    // keep the strip on the 3D tabletop in sync (same pixels the finished strip will have)
    if (engine && hasAnchors) {
      let comp = compositeRef.current;
      if (!comp) {
        comp = document.createElement("canvas");
        comp.width = 600;
        comp.height = Math.round((600 * STRIP_H) / STRIP_W);
        compositeRef.current = comp;
      }
      const cctx = comp.getContext("2d");
      if (cctx) {
        cctx.setTransform(1, 0, 0, 1, 0, 0);
        cctx.imageSmoothingEnabled = true;
        cctx.imageSmoothingQuality = "high";
        cctx.drawImage(displayBase, 0, 0, comp.width, comp.height);
        cctx.save();
        cctx.scale(comp.width / STRIP_W, comp.height / STRIP_H);
        drawAnnotations(cctx, annRef.current);
        cctx.restore();
        engine.setStripCanvas(comp);
      }
    }
  }, [engine, hasAnchors]);

  const schedule = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(paint);
  }, [paint]);

  /* initial strip on the 3D table + whenever the base changes */
  useEffect(() => {
    engine?.setStripCanvas(base);
  }, [engine, base]);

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
  }, [schedule, mode]);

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
    if (!wrap || doneRef.current) return;
    e.preventDefault();
    sfx.unlock();
    const [x, y] = toStrip(e.clientX, e.clientY);

    if (tool === "fill" && bucketOk) {
      frameBaseRef.current = renderFrameFill(baseRef.current, PALETTE[colorIdx].value, styleId);
      sfx.click();
      sfx.fill();
      schedule();
      bump();
      return;
    }

    if (tool === "brush" || tool === "fill") {
      if (!isOnPaper(x, y, styleId)) {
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
    try {
      wrap.setPointerCapture(e.pointerId);
    } catch {
      /* pointer capture unavailable */
    }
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
      const onPaper = isOnPaper(x, y, styleId);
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
        if (!isOnPaper((x + last[0]) / 2, (y + last[1]) / 2, styleId)) {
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
    setTool((current) => (current === "fill" && bucketOk ? "fill" : "brush"));
  };
  const chooseSticker = (i: number) => {
    sfx.unlock();
    sfx.click();
    setStickerIdx(i);
    setTool("sticker");
  };
  const chooseFill = () => {
    sfx.unlock();
    sfx.click();
    setTool("fill");
  };
  const reset = () => {
    if (doneRef.current) return;
    annRef.current = emptyAnnotations();
    frameBaseRef.current = null;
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
    const finished = renderFinishedStrip(frameBaseRef.current ?? base, annRef.current);
    const jpeg = stripToJpegDataUrl(finished, 720, 0.82);
    onDone(finished, jpeg);
  };

  void rev; // re-render trigger for `hasMarks`
  const hasMarks =
    frameBaseRef.current !== null ||
    annRef.current.strokes.length > 0 ||
    annRef.current.stickers.length > 0;
  const hint =
    tool === "brush"
      ? bucketOk
        ? `${PALETTE[colorIdx].name} brush · drag on the white paper to paint — it won't mark your photos.`
        : `${PALETTE[colorIdx].name} brush · drag on the open paper to paint — your photos and ${style.name} design stay untouched.`
      : tool === "fill" && bucketOk
        ? `Tap the strip to fill its frame ${PALETTE[colorIdx].name}. The photos and Virtual Photobooth logo stay unchanged.`
        : `${STICKERS[stickerIdx].name} sticker · tap the strip to place it, then drag it wherever you like.`;

  const stripWrapProps = {
    ref: wrapRef,
    className: `pb-strip-wrap ${tool}${mode === "wide" ? " hidden-surface" : mode === "compact" ? " in-dock" : ""}`,
    // wide: the transparent pointer surface sits exactly over the strip lying on the 3D table
    style: mode === "wide" ? anchorStyle(anchors, "strip", { pad: 2 }) : undefined,
    role: "img" as const,
    "aria-label": bucketOk
      ? "Photo strip. Paint the paper, bucket-fill the frame, or place and drag stickers."
      : `Photo strip. Paint the open paper or place and drag stickers — the ${style.name} design stays as supplied.`,
    onPointerDown,
    onPointerMove,
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: () => {
      dragRef.current = null;
    },
  };

  /* ---- control builders ---- */
  const panButton = (i: number, variant: "hit" | "pad") => {
    const p = PALETTE[i];
    const active = (tool === "brush" || tool === "fill") && colorIdx === i;
    if (variant === "hit") {
      return (
        <button
          key={p.name}
          type="button"
          className={`pb-pan-hit${active ? " active" : ""}`}
          style={{ ...anchorStyle(anchors, `pan${i}`, { pad: 2 }), "--pan": p.value } as CSSProperties}
          aria-label={`${p.name} brush`}
          aria-pressed={active}
          title={`${p.name} brush`}
          onClick={() => chooseColor(i)}
        />
      );
    }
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
  };

  const stickerButton = (i: number, variant: "hit" | "pad") => {
    const s = STICKERS[i];
    const active = tool === "sticker" && stickerIdx === i;
    if (variant === "hit") {
      return (
        <button
          key={s.kind}
          type="button"
          className={`pb-sticker-hit${active ? " active" : ""}`}
          style={anchorStyle(anchors, `sticker${i}`, { pad: 2 })}
          aria-label={`${s.name} sticker`}
          aria-pressed={active}
          title={`${s.name} sticker`}
          onClick={() => chooseSticker(i)}
        >
          <StickerIcon kind={s.kind} />
        </button>
      );
    }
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
  };

  /* ---- anchor geometry for the wide (3D) layout ---- */
  const matA = anchors.mat;
  // the live hint sits on the clear tabletop between the mat and the action bar. Its width follows
  // the mat so it always fits between the palette tray and the sticker tray at any aspect ratio.
  const hintW = matA ? Math.round(Math.min(330, matA.w * 1.75)) : 0;
  const hintStyle: CSSProperties | undefined = matA
    ? {
        left: `${Math.round(matA.x + matA.w / 2 - hintW / 2)}px`,
        top: `${Math.round(matA.y + matA.h + 10)}px`,
        width: `${hintW}px`,
      }
    : undefined;

  const actionsNode = (
    <>
      {bucketOk && (
        <button
          type="button"
          className={`pb-btn-ghost pb-fill-tool${tool === "fill" ? " active" : ""}`}
          onClick={chooseFill}
          aria-pressed={tool === "fill"}
          title="Fill the photo strip frame with the selected color"
        >
          <PaintBucket size={15} strokeWidth={2.6} aria-hidden="true" />
          BUCKET FILL
        </button>
      )}
      <button type="button" className="pb-btn-ghost" onClick={reset} disabled={!hasMarks}>
        <RotateCcw size={15} strokeWidth={2.6} aria-hidden="true" />
        RESET
      </button>
      <button type="button" className="pb-btn-red" onClick={done}>
        <Sparkles size={17} strokeWidth={2.6} aria-hidden="true" />
        DONE &amp; SHARE
      </button>
    </>
  );

  return (
    <div className={`pb-customize pb-customize-${mode}`}>
      {/* the 3D plaque above the table carries the engraved title in the anchored layouts */}
      {mode !== "fallback" && <h2 className="sr-only">Customize your photo strip</h2>}

      {mode === "fallback" && (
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
      )}

      {mode === "wide" && (
        <>
          {PALETTE.map((_, i) => panButton(i, "hit"))}
          {STICKERS.map((_, i) => stickerButton(i, "hit"))}
          {hintStyle && (
            <p className="pb-mat-hint pb-mat-hint-anchored" style={hintStyle}>
              {hint}
            </p>
          )}
          <div className="pb-actions-anchored" style={anchorStyle(anchors, "actions")}>
            {actionsNode}
          </div>
          <div {...stripWrapProps}>
            <canvas ref={canvasRef} aria-hidden="true" />
          </div>
        </>
      )}

      {mode === "compact" && (
        <div className="pb-custom-dock">
          <div {...stripWrapProps}>
            <canvas ref={canvasRef} aria-hidden="true" />
          </div>
          <div className="pb-custom-dock-controls">
            <div className="pb-dock-row">
              <span className="pb-dock-label">COLOR PALETTE</span>
              <div className="pb-pans pb-pans-dock" role="group" aria-label="Paint colors">
                {PALETTE.map((_, i) => panButton(i, "pad"))}
              </div>
            </div>
            <div className="pb-dock-row">
              <span className="pb-dock-label">STICKERS</span>
              <div className="pb-sticker-grid pb-sticker-grid-dock" role="group" aria-label="Stickers">
                {STICKERS.map((_, i) => stickerButton(i, "pad"))}
              </div>
            </div>
            <p className="pb-mat-hint">{hint}</p>
            <div className="pb-dock-actions">{actionsNode}</div>
          </div>
        </div>
      )}

      {mode === "fallback" && (
        <div className="pb-fallback-shell pb-customize-fallback">
          <div className="pb-table">
            <div className="pb-table-grid">
              <div className="pb-tray palette">
                <span className="pb-tray-name">COLOR PALETTE</span>
                <div className="pb-pans" role="group" aria-label="Paint colors">
                  {PALETTE.map((_, i) => panButton(i, "pad"))}
                </div>
                <span className="pb-tag">PAINTBRUSH</span>
              </div>

              <div className="pb-mat">
                <div {...stripWrapProps}>
                  <canvas ref={canvasRef} aria-hidden="true" />
                </div>
                <p className="pb-mat-hint">{hint}</p>
              </div>

              <div className="pb-tray stickers">
                <span className="pb-tray-name">STICKERS</span>
                <div className="pb-sticker-grid" role="group" aria-label="Stickers">
                  {STICKERS.map((_, i) => stickerButton(i, "pad"))}
                </div>
                <span className="pb-tag">PLACE &amp; DRAG</span>
              </div>
            </div>
            <div className="pb-table-actions">{actionsNode}</div>
          </div>
        </div>
      )}
    </div>
  );
}
