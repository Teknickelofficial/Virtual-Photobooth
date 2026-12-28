import { useEffect, useRef, useState } from "react";
import { Camera, Download, Home, Share2 } from "lucide-react";
import { sfx } from "./sound";
import { b64ToUrl, copyText, dataUrlPayload } from "./strip";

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

/**
 * Scene 5 — "Your photo strip is ready". Shows the finished strip on a brass plaque, offers
 * share / download, and lists the strips kept in this device's virtual gallery.
 */
export function Ready({ local, sharedDataUrl, gallery, saved, notify, onStartOver, onRetake }: Props) {
  const [preview, setPreview] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sharedView = !local && !!sharedDataUrl;
  // what is shown on the plaque: a picked gallery strip, otherwise this session's strip
  const imgSrc = preview ?? (sharedView ? sharedDataUrl : null);
  const showCanvas = !preview && !sharedView && !!local;

  // share/download always act on whatever the plaque is showing
  const activeJpeg = preview ?? (sharedView ? sharedDataUrl : local?.jpeg ?? null);
  const activePng = preview === null && !sharedView ? local?.canvas ?? null : null;

  const title = preview
    ? "FROM YOUR VIRTUAL GALLERY"
    : sharedView
      ? "A STRIP SHARED WITH YOU"
      : "YOUR PHOTO STRIP IS READY";

  const note = preview
    ? "Saved on this device — tap the thumbnail again to go back."
    : sharedView
      ? "This link came from a partner's booth."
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
    if (ok) notify("Link copied — send it to your partner!");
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

  return (
    <div className="pb-scene pb-ready-scene">
      <div className="pb-ready-plaque">
        <div className="pb-brass">
          <div className="pb-enamel">
            <div className="pb-ready-strip">
              {showCanvas && local ? (
                <ReadyCanvas source={local.canvas} />
              ) : imgSrc ? (
                <img src={imgSrc} alt="Finished photo strip" />
              ) : null}
            </div>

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

      {gallery.length > 0 && (
        <div className="pb-gallery">
          <div className="pb-gallery-label">YOUR VIRTUAL GALLERY · SAVED ON THIS DEVICE</div>
          <div className="pb-gallery-row">
            {gallery.map((g, i) => {
              const active = preview === g;
              return (
                <button
                  key={`${i}-${g.length}`}
                  type="button"
                  className={`pb-gallery-thumb${active ? " active" : ""}`}
                  aria-label={active ? `Back to the current strip (saved strip ${i + 1})` : `View saved strip ${i + 1}`}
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
        </div>
      )}

      <div className="pb-ready-bottom">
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
      </div>
    </div>
  );
}
