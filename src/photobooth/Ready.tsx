import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Camera, Download, Home, Share2 } from "lucide-react";
import { sfx } from "./sound";
import { b64ToUrl, copyText, dataUrlPayload, loadStripImage } from "./strip";
import { anchorStyle, useStage, useStageFallback } from "../three/Stage";
import { readyWideMetrics } from "../three/sets/ready";

export type LocalStrip = { canvas: HTMLCanvasElement; jpeg: string };

type Props = {
  /** the strip made in this session (absent when someone opens a shared link) */
  local: LocalStrip | null;
  /** a strip opened from a shared link (#/ready?img=…) */
  sharedDataUrl: string | null;
  /** strips saved on this device, newest first */
  gallery: string[];
  /** whether this session's strip made it into the on-device gallery */
  saved: boolean;
  notify: (message: string) => void;
  onStartOver: () => void;
  onRetake: () => void;
};

function ReadyCanvas({ source }: { source: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = source.width;
    c.height = source.height;
    ctx.drawImage(source, 0, 0);
  }, [source]);
  return <canvas ref={ref} role="img" aria-label="Your finished photo strip" />;
}

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

type Pt2 = { x: number; y: number };
type Rect2 = { x: number; y: number; w: number; h: number };

/** Gaussian elimination with partial pivoting for a small dense linear system. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const m = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[piv][col])) piv = r;
    }
    if (Math.abs(m[piv][col]) < 1e-9) return null;
    [m[col], m[piv]] = [m[piv], m[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = m[r][col] / m[col][col];
      if (f === 0) continue;
      for (let c = col; c <= n; c++) m[r][c] -= f * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

/**
 * CSS matrix3d that maps an element laid out as `rect` (local origin at its top-left) onto the
 * projected quad [TL, TR, BR, BL] (same coordinate space as the rect). Lets the crisp HTML strip
 * cover the perspective-projected 3D strip plane pixel-for-pixel.
 */
function quadMatrix3d(rect: Rect2, quad: [Pt2, Pt2, Pt2, Pt2]): string | undefined {
  const src: Pt2[] = [
    { x: 0, y: 0 },
    { x: rect.w, y: 0 },
    { x: rect.w, y: rect.h },
    { x: 0, y: rect.h },
  ];
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const u = quad[i].x - rect.x;
    const v = quad[i].y - rect.y;
    A.push([x, y, 1, 0, 0, 0, -x * u, -y * u]);
    b.push(u);
    A.push([0, 0, 0, x, y, 1, -x * v, -y * v]);
    b.push(v);
  }
  const h = solveLinear(A, b);
  if (!h) return undefined;
  const f = (n: number) => (Math.abs(n) < 1e-12 ? 0 : Number(n.toFixed(9)));
  // column-major matrix3d; h[6], h[7] are the projective (w) terms
  return `matrix3d(${f(h[0])}, ${f(h[3])}, 0, ${f(h[6])}, ${f(h[1])}, ${f(h[4])}, 0, ${f(h[7])}, 0, 0, 1, 0, ${f(h[2])}, ${f(h[5])}, 0, 1)`;
}

/**
 * Scene 5 — "Your photo strip is ready". The 3D stage shows the finished strip on a brass-framed
 * black enamel plaque with the share / download panel on its right. This component overlays the
 * heading, the real share / download buttons, the note and the on-device gallery on top of that
 * plaque. On narrow screens (where the plaque would be tiny) the same content moves into a dock
 * below it, and when 3D is unavailable the whole plaque is drawn in HTML instead.
 */
export function Ready({ local, sharedDataUrl, gallery, saved, notify, onStartOver, onRetake }: Props) {
  const { engine, anchors } = useStage();
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<{ url: string; canvas: HTMLCanvasElement } | null>(null);

  const sharedView = !local && !!sharedDataUrl;
  // what is shown on the plaque: a picked gallery strip, otherwise this session's strip
  const activeUrl = preview ?? (sharedView ? sharedDataUrl : null);
  const activeLocal = activeUrl ? null : local?.canvas ?? null;

  // share/download always act on whatever the plaque is showing
  const activeJpeg = preview ?? (sharedView ? sharedDataUrl : local?.jpeg ?? null);
  const activePng = preview === null && !sharedView ? local?.canvas ?? null : null;

  /* decode a URL-backed strip (gallery preview or shared link) into a canvas for the 3D plaque */
  useEffect(() => {
    if (!activeUrl) return;
    let alive = true;
    loadStripImage(activeUrl)
      .then((canvas) => {
        if (alive) setLoaded({ url: activeUrl, canvas });
      })
      .catch(() => {
        /* couldn't decode: leave the previous picture on the plaque */
      });
    return () => {
      alive = false;
    };
  }, [activeUrl]);

  const activeCanvas = activeLocal ?? (activeUrl && loaded?.url === activeUrl ? loaded.canvas : null);

  useEffect(() => {
    if (engine && activeCanvas) engine.setStripCanvas(activeCanvas);
  }, [engine, activeCanvas]);

  const title = preview
    ? "FROM YOUR VIRTUAL GALLERY"
    : sharedView
      ? "A STRIP SHARED WITH YOU"
      : "YOUR PHOTO STRIP IS READY";

  const note = preview
    ? "Saved on this device — tap the thumbnail again to go back."
    : sharedView
      ? "This strip was shared from another booth."
      : saved
        ? "Saved to your virtual gallery"
        : "Gallery storage is off in this browser, so use DOWNLOAD to keep it.";

  const share = async () => {
    if (busy || !activeJpeg) return;
    sfx.unlock();
    sfx.click();
    const payload = b64ToUrl(dataUrlPayload(activeJpeg));
    const link = `${window.location.origin}${window.location.pathname}${window.location.search}#/ready?img=${payload}`;

    // 1) native share sheet with the image itself, where the device supports it
    try {
      const blob = await (await fetch(activeJpeg)).blob();
      const file = new File([blob], "virtual-photobooth.jpg", { type: "image/jpeg" });
      const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
      if (typeof nav.share === "function" && nav.canShare?.({ files: [file] })) {
        setBusy(true);
        try {
          await nav.share({
            files: [file],
            title: "Our Virtual Photobooth strip",
            text: "Our photo strip from the Virtual Photobooth!",
          });
          notify("Shared!");
        } finally {
          setBusy(false);
        }
        return;
      }
    } catch (err) {
      if ((err as DOMException | undefined)?.name === "AbortError") return; // share sheet dismissed
      /* anything else: fall back to copying a link */
    }

    // 2) otherwise copy a link that opens this strip in the Ready scene
    const ok = await copyText(link);
    if (ok) notify("Link copied — send it to your friends!");
    else {
      sfx.error();
      notify("Couldn't copy the link. Use DOWNLOAD to save the strip instead.");
    }
  };

  const download = () => {
    if (busy) return;
    sfx.unlock();
    sfx.click();
    if (activePng) {
      const canvas = activePng;
      try {
        canvas.toBlob((blob) => {
          if (blob) {
            saveBlob(blob, "virtual-photobooth.png");
            notify("Strip downloaded!");
          } else {
            notify("Couldn't prepare the download.");
          }
        }, "image/png");
      } catch {
        sfx.error();
        notify("Couldn't prepare the download.");
      }
      return;
    }
    if (activeJpeg) {
      const a = document.createElement("a");
      a.href = activeJpeg;
      a.download = "virtual-photobooth.jpg";
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      notify("Strip downloaded!");
    }
  };

  const plaque = anchors.plaque;
  const heading = anchors.heading;
  const shareA = anchors.share;
  const downloadA = anchors.download;
  const hasAnchors = !!plaque && !!anchors.strip && !!heading && !!shareA && !!downloadA;
  const vw = typeof window !== "undefined" ? window.innerWidth : 1440;
  const vh = typeof window !== "undefined" ? window.innerHeight : 900;
  // decide the layout from the regular (wide) camera's framing, never from the live anchors
  const wm = readyWideMetrics(vw, vh);
  const sideGallery = wm.rightSpace >= 180;
  // if the gallery can't sit beside or under the plaque, fall back to the compact dock layout
  // (centred strip, controls + gallery in a dock below) instead of squeezing the shelf into a sliver
  const galleryFits = gallery.length === 0 || sideGallery || wm.shelfRoom >= 190;
  const wide = hasAnchors && wm.plaqueW >= 540 && wm.headingH >= 56 && galleryFits;
  const fallback = useStageFallback(hasAnchors);

  // compact mode hides the plaque's empty right-hand column and centres the strip on the enamel
  useEffect(() => {
    if (engine && hasAnchors) engine.setReadyCompact(!wide);
  }, [engine, hasAnchors, wide]);

  /* which picture sits in the HTML strip slot (plaque overlay, compact dock + fallback) */
  const stripPicture = activeCanvas ? (
    <ReadyCanvas source={activeCanvas} />
  ) : activeUrl ? (
    <img src={activeUrl} alt="Finished photo strip" />
  ) : null;

  /* crisp HTML strip drawn over the 3D plaque's strip plane (wide + compact anchored layouts).
     The 3D mesh is only an unlit backing on the engine's clean layer; this canvas is mapped onto
     the plane's projected quad so it sits exactly on the plaque and is never touched by bloom,
     tone mapping or any other WebGL post-processing. */
  const stripRect = anchors.strip;
  let stripOverlayStyle: CSSProperties | undefined;
  if (stripRect && stripRect.w > 1 && stripRect.h > 1) {
    const tl = anchors.stripTL;
    const tr = anchors.stripTR;
    const br = anchors.stripBR;
    const bl = anchors.stripBL;
    if (tl && tr && br && bl) {
      const m = quadMatrix3d(stripRect, [tl, tr, br, bl]);
      stripOverlayStyle = {
        left: `${stripRect.x}px`,
        top: `${stripRect.y}px`,
        width: `${stripRect.w}px`,
        height: `${stripRect.h}px`,
        ...(m ? { transform: m } : null),
      };
    }
  }
  const stripOverlay =
    stripOverlayStyle && stripPicture ? (
      <div className="pb-ready-strip-3d" style={stripOverlayStyle} aria-hidden="true">
        {stripPicture}
      </div>
    ) : null;

  (window as unknown as { __dbgReady?: unknown }).__dbgReady = { local: !!local, activeCanvas: !!activeCanvas, pic: !!stripPicture, overlay: !!stripOverlay, rect: stripRect, style: stripOverlayStyle, keys: Object.keys(anchors), tl: !!anchors.stripTL, tr: !!anchors.stripTR, br: !!anchors.stripBR, bl: !!anchors.stripBL };
  const galleryNode = gallery.length > 0 && (
    <>
      <div className="pb-gallery-label">YOUR VIRTUAL GALLERY · SAVED ON THIS DEVICE</div>
      <div className="pb-gallery-row">
        {gallery.map((g, i) => {
          const active = preview === g;
          return (
            <button
              key={`${i}-${g.length}`}
              type="button"
              className={`pb-gallery-thumb${active ? " active" : ""}`}
              aria-label={
                active ? `Back to the current strip (saved strip ${i + 1})` : `View saved strip ${i + 1}`
              }
              aria-pressed={active}
              onClick={() => {
                sfx.unlock();
                sfx.click();
                setPreview(active ? null : g);
              }}
            >
              <img src={g} alt="" />
            </button>
          );
        })}
      </div>
    </>
  );

  const bottomButtons = (
    <>
      <button
        type="button"
        className="pb-btn-ghost"
        onClick={() => {
          sfx.unlock();
          sfx.click();
          onStartOver();
        }}
      >
        <Home size={15} strokeWidth={2.6} aria-hidden="true" />
        START OVER
      </button>
      <button
        type="button"
        className="pb-btn-ghost"
        onClick={() => {
          sfx.unlock();
          sfx.click();
          onRetake();
        }}
      >
        <Camera size={15} strokeWidth={2.6} aria-hidden="true" />
        TAKE MORE PHOTOS
      </button>
    </>
  );

  /* the 3D plaque is on its way in (or fading out) — don't flash the HTML plaque over it */
  if (!hasAnchors && !fallback) return <div className="pb-ready" />;

  /* ---- wide: HTML controls anchored onto the 3D plaque ---- */
  if (wide) {
    let galleryStyle: CSSProperties | undefined;
    if (sideGallery) {
      const w = Math.min(250, wm.rightSpace - 18);
      galleryStyle = {
        left: `${Math.round(plaque.x + plaque.w + 18)}px`,
        top: `${Math.round(plaque.y)}px`,
        width: `${Math.round(w)}px`,
        maxHeight: `${Math.round(plaque.h)}px`,
      };
    } else {
      // no room beside the plaque: centre a shrink-wrapped shelf under it (never a wide empty box)
      const belowTop = Math.round(plaque.y + plaque.h + 12);
      galleryStyle = {
        left: "50%",
        top: `${belowTop}px`,
        transform: "translateX(-50%)",
        width: "max-content",
        maxWidth: `min(${Math.round(plaque.w)}px, calc(100vw - 24px))`,
        maxHeight: `calc(100dvh - ${belowTop}px - 62px)`,
      };
    }
    const headingFont = clamp(heading.w / 11.5, 15, 36);
    const btnFont = clamp(Math.min(shareA.h, downloadA.h) / 4.3, 12, 20);
    const noteFont = clamp((anchors.note?.w ?? heading.w) / 25, 10, 14.5);

    return (
      <div className="pb-ready pb-ready-wide">
        {stripOverlay}
        <div
          className="pb-ready-heading"
          style={{ ...anchorStyle(anchors, "heading"), fontSize: `${headingFont.toFixed(1)}px` }}
        >
          <h2 className="pb-ready-title">{title}</h2>
        </div>

        <button
          type="button"
          className="pb-btn-red pb-ready-hit"
          style={{ ...anchorStyle(anchors, "share"), fontSize: `${btnFont.toFixed(1)}px` }}
          onClick={() => void share()}
          disabled={busy}
        >
          <Share2 size={Math.round(btnFont * 1.05)} strokeWidth={2.6} aria-hidden="true" />
          SHARE PHOTO
        </button>
        <button
          type="button"
          className="pb-btn-gold pb-ready-hit"
          style={{ ...anchorStyle(anchors, "download"), fontSize: `${btnFont.toFixed(1)}px` }}
          onClick={download}
          disabled={busy}
        >
          <Download size={Math.round(btnFont * 1.05)} strokeWidth={2.6} aria-hidden="true" />
          DOWNLOAD
        </button>

        <p
          className="pb-ready-note pb-ready-note-anchored"
          style={{ ...anchorStyle(anchors, "note"), fontSize: `${noteFont.toFixed(1)}px` }}
          role="status"
        >
          {note}
        </p>

        {gallery.length > 0 && (
          <div
            className={`pb-gallery pb-gallery-anchored ${sideGallery ? "side" : "below"}`}
            style={galleryStyle}
          >
            {galleryNode}
          </div>
        )}

        <p className="sr-only">
          Your finished photo strip is on display. {note}
        </p>

        <div className="pb-ready-bottom pb-ready-bottom-wide">{bottomButtons}</div>
      </div>
    );
  }

  /* ---- compact: anchors available but the plaque is small (phones, narrow tablets) ---- */
  if (hasAnchors) {
    return (
      <div className="pb-ready pb-ready-compact">
        {stripOverlay}
        <div
          className="pb-ready-kicker"
          style={{
            left: `${Math.round(plaque.x)}px`,
            // the anchor is the enamel interior; the brass frame reaches ~0.079 × its height above it
            top: `${Math.max(8, Math.round(plaque.y - plaque.h * 0.079 - 30))}px`,
            width: `${Math.round(plaque.w)}px`,
          }}
          aria-hidden="true"
        >
          FRESH FROM THE BOOTH
        </div>

        <div
          className="pb-ready-dock"
          style={{
            top: `${Math.round(plaque.y + plaque.h + 14)}px`,
            maxHeight: `calc(100dvh - ${Math.round(plaque.y + plaque.h + 14)}px - 8px)`,
          }}
        >
          <div className="pb-brass pb-ready-card">
            <div className="pb-enamel pb-ready-card-inner">
              <div className="pb-ready-dock-strip">{stripPicture}</div>
              <div className="pb-ready-dock-col">
                <h2 className="pb-ready-title">{title}</h2>
                <div className="pb-ready-dock-actions">
                  <button type="button" className="pb-btn-red" onClick={() => void share()} disabled={busy}>
                    <Share2 size={16} strokeWidth={2.6} aria-hidden="true" />
                    SHARE PHOTO
                  </button>
                  <button type="button" className="pb-btn-gold" onClick={download} disabled={busy}>
                    <Download size={16} strokeWidth={2.6} aria-hidden="true" />
                    DOWNLOAD
                  </button>
                </div>
                <p className="pb-ready-note" role="status">
                  {note}
                </p>
              </div>
            </div>
          </div>

          {gallery.length > 0 && <div className="pb-gallery pb-gallery-compact">{galleryNode}</div>}

          <div className="pb-ready-bottom pb-ready-bottom-compact">{bottomButtons}</div>
        </div>
      </div>
    );
  }

  /* ---- fallback: no 3D anchors (WebGL off) ---- */
  return (
    <div className="pb-ready pb-ready-fallback">
      <div className="pb-ready-plaque">
        <div className="pb-brass">
          <div className="pb-enamel">
            <div className="pb-ready-strip">{stripPicture}</div>

            <div className="pb-ready-col">
              <h2 className="pb-ready-title">{title}</h2>
              <div className="pb-ready-ornament" aria-hidden="true">
                ✦
              </div>

              <div className="pb-ready-actions">
                <button type="button" className="pb-btn-red" onClick={() => void share()} disabled={busy}>
                  <Share2 size={17} strokeWidth={2.6} aria-hidden="true" />
                  SHARE PHOTO
                </button>
                <button type="button" className="pb-btn-gold" onClick={download} disabled={busy}>
                  <Download size={17} strokeWidth={2.6} aria-hidden="true" />
                  DOWNLOAD
                </button>
              </div>

              <p className="pb-ready-note" role="status">
                {note}
              </p>
              <div className="pb-ready-foot">VIRTUAL PHOTOBOOTH</div>
            </div>
          </div>
        </div>
      </div>

      {gallery.length > 0 && <div className="pb-gallery">{galleryNode}</div>}

      <div className="pb-ready-bottom">{bottomButtons}</div>
    </div>
  );
}
