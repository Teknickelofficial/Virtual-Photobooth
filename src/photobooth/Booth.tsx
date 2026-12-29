import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, Check, Copy, RefreshCw, Users } from "lucide-react";
import type { BoothLink } from "./boothLink";
import { useBoothLink } from "./boothLink";
import type { CameraFeeds, FeedSlot } from "./cameras";
import { createDemoSlot, createStreamSlot, useCameraFeeds } from "./cameras";
import { sfx } from "./sound";
import {
  PHOTO_COUNT,
  captureComposite,
  copyText,
  loadStripImage,
  renderBaseStrip,
  stripToJpegDataUrl,
} from "./strip";
import { FeedView } from "./ui";
import { anchorStyle, useStage, useStageFallback } from "../three/Stage";
import type { BoothMode } from "../three/engine";

type Phase = "idle" | "shooting" | "finishing";
type CopyState = "idle" | "copied" | "failed";

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

/* Shoot timeline (ms from the session start). Both paired devices run the exact same timeline
 * from the same epoch-ms timestamp (host clock, offset-corrected on the guest), so countdowns,
 * flashes and shutters stay in step on both screens. */
const SETTLE_MS = 700;
const TICK_MS = 1000;
const PAUSE_MS = 520;
const ROUND_MS = SETTLE_MS + 5 * TICK_MS + PAUSE_MS; // 6220
const SHOT_AT_MS = SETTLE_MS + 5 * TICK_MS; // 5700 into each round
const OUTRO_MS = 1250;
/** How long the guest waits for the host's finished base strip before using its own copy. */
const GUEST_RESULT_WAIT_MS = 7000;
/** How long a guest waits for the host to answer a start request. */
const REQUEST_TIMEOUT_MS = 6500;
/** Lead time so both devices are ready before the first countdown tick. */
const HOST_LEAD_MS = 1150;

const newSessionId = () =>
  `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** A tiny thumbnail of a photo already taken, shown in the film strip beside the counter. */
function MiniShot({ photo }: { photo: HTMLCanvasElement }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    c.width = 216;
    c.height = 108;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(photo, 0, 0, c.width, c.height);
  }, [photo]);
  return <canvas ref={ref} aria-hidden="true" />;
}

function chipClass(kind: FeedSlot["kind"] | undefined) {
  if (kind === "camera" || kind === "partner") return " real";
  if (kind === "shared") return " shared";
  return "";
}

type Overlay = { local?: FeedSlot; localDemo?: FeedSlot; remote?: FeedSlot; remoteDemo?: FeedSlot };

/**
 * The two feeds shown in the booth. Solo, these are the local camera feeds from `useCameraFeeds`.
 * While paired, the host always fills the left screen (camera 1) and the guest the right screen
 * (camera 2) on BOTH devices, so the photos are identical on either side.
 */
function useBoothSlots(cams: CameraFeeds, link: BoothLink): [FeedSlot, FeedSlot] | null {
  const paired = link.connected;
  const role = link.role;
  const { slots: base, localStream } = cams;
  const remote = link.remoteStream;
  const [overlay, setOverlay] = useState<Overlay | null>(null);

  useEffect(() => {
    if (!paired) {
      setOverlay(null);
      return;
    }
    const disposers: (() => void)[] = [];
    const onDispose = (fn: () => void) => {
      disposers.push(fn);
    };
    const localIdx: 0 | 1 = role === "host" ? 0 : 1;
    const remoteIdx: 0 | 1 = role === "host" ? 1 : 0;
    const next: Overlay = {};
    if (localStream) {
      const made = createStreamSlot(localStream, localIdx, "partner", "Live · you");
      next.local = made.slot;
      disposers.push(made.dispose);
    } else {
      next.localDemo = createDemoSlot(localIdx, onDispose);
    }
    if (remote) {
      const made = createStreamSlot(remote, remoteIdx, "partner", "Live · partner");
      next.remote = made.slot;
      disposers.push(made.dispose);
    } else {
      // no video from the partner (no camera there, or the call is still connecting)
      next.remoteDemo = createDemoSlot(remoteIdx, onDispose, "Partner · demo");
    }
    setOverlay(next);
    return () => {
      while (disposers.length) disposers.pop()!();
    };
  }, [paired, role, localStream, remote]);

  return useMemo(() => {
    if (!paired) return base;
    if (!overlay) return null;
    const localIdx: 0 | 1 = role === "host" ? 0 : 1;
    const remoteIdx: 0 | 1 = role === "host" ? 1 : 0;
    const arr: [FeedSlot, FeedSlot] = [null as unknown as FeedSlot, null as unknown as FeedSlot];
    arr[localIdx] = (overlay.local ?? overlay.localDemo)!;
    arr[remoteIdx] = (overlay.remote ?? overlay.remoteDemo)!;
    return arr;
  }, [paired, base, overlay, role]);
}

/**
 * Scene 2 — inside the booth. The 3D stage draws the room, the two screens (fed by the live
 * camera textures) and the big red dome; this component overlays the invite plaque (booth code +
 * join form), the live status chips, the countdown and the real, accessible controls.
 *
 * Paired play is host-authoritative: either side may ask to start, but the host decides the
 * shared start time and sends the finished base strip to the guest. The guest also captures
 * locally as a backup and falls back to its own copy if the partner's strip doesn't arrive.
 */
export function Booth({
  onComplete,
  notify,
  boothMode,
  setBoothMode,
}: {
  onComplete: (base: HTMLCanvasElement) => void;
  notify: (message: string) => void;
  boothMode: BoothMode;
  setBoothMode: (mode: BoothMode) => void;
}) {
  const { engine, anchors } = useStage();
  // WebGL off / stage never came up → one plain HTML booth (feeds + red button + pairing)
  const fallback = useStageFallback(!!anchors.plaque || !!anchors.button);
  const cams = useCameraFeeds(true);
  const { loading, notice, retry, localStream } = cams;
  const alive = useRef(true);
  const slotsRef = useRef<[FeedSlot, FeedSlot] | null>(null);

  const startRef = useRef<(localAt: number, session: string, fromPartner: boolean) => void>(() => {});
  const requestRef = useRef<(session: string) => void>(() => {});
  const resultRef = useRef<(session: string, image: string) => void>(() => {});
  const runSessionRef = useRef<(startAt: number, session: string, isHost: boolean) => Promise<void>>(
    async () => {},
  );
  const link = useBoothLink(localStream, {
    onStart: (at, session) => startRef.current(at, session, true),
    onStartRequest: (session) => requestRef.current(session),
    onResult: (session, image) => resultRef.current(session, image),
  });
  const linkRef = useRef(link);
  linkRef.current = link;
  const slots = useBoothSlots(cams, link);

  const [copied, setCopied] = useState<CopyState>("idle");
  const [phase, setPhaseState] = useState<Phase>("idle");
  const phaseRef = useRef<Phase>("idle");
  const [round, setRound] = useState(0);
  const [countdown, setCountdown] = useState<number | null>(null);
  const [shots, setShots] = useState<HTMLCanvasElement[]>([]);
  const [flashAt, setFlashAt] = useState(0);
  const [joinText, setJoinText] = useState("");
  const [joinError, setJoinError] = useState("");
  const [waitingHost, setWaitingHost] = useState(false);
  const [finishingNote, setFinishingNote] = useState("");
  const copyTimer = useRef(0);
  const waitTimer = useRef(0);
  const runningRef = useRef(false);
  const waitingRef = useRef<string | null>(null);
  const pendingResultRef = useRef<{ session: string; resolve: (image: string) => void } | null>(null);
  const lastResultRef = useRef<{ session: string; image: string } | null>(null);
  const pendingRequestRef = useRef<{ session: string; at: number } | null>(null);
  const reduced = useReducedMotion() ?? false;
  const joinId = useId();

  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    setPhaseState(next);
  }, []);

  useEffect(() => {
    alive.current = true;
    setBoothMode("invite");
    return () => {
      alive.current = false;
      window.clearTimeout(copyTimer.current);
      window.clearTimeout(waitTimer.current);
    };
  }, [setBoothMode]);

  useEffect(() => {
    slotsRef.current = slots;
  }, [slots]);

  /* keep the 3D screens fed with the live textures */
  useEffect(() => {
    engine?.setFeeds(slots);
  }, [engine, slots]);
  useEffect(
    () => () => {
      engine?.setFeeds(null);
    },
    [engine],
  );

  /* result from the host (guest only) — may arrive slightly before we start waiting */
  resultRef.current = (session, image) => {
    lastResultRef.current = { session, image };
    const pending = pendingResultRef.current;
    if (pending && pending.session === session) {
      pendingResultRef.current = null;
      pending.resolve(image);
    }
  };

  const copyCode = async () => {
    sfx.unlock();
    sfx.click();
    const ok = await copyText(linkRef.current.code);
    window.clearTimeout(copyTimer.current);
    if (ok) {
      setCopied("copied");
      notify(`Booth code ${linkRef.current.code} copied — send it to your partner!`);
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2200);
    } else {
      setCopied("failed");
      notify("Couldn't copy automatically — select the code and copy it.");
      copyTimer.current = window.setTimeout(() => setCopied("idle"), 2600);
    }
  };

  const submitJoin = (e: FormEvent) => {
    e.preventDefault();
    if (link.status === "joining" || phaseRef.current !== "idle") return;
    sfx.unlock();
    sfx.click();
    const err = link.join(joinText);
    setJoinError(err ?? "");
    if (!err) setJoinText("");
  };

  const leavePartner = () => {
    sfx.click();
    setJoinError("");
    setJoinText("");
    link.leave();
  };

  const waitForResult = (session: string): Promise<string | null> =>
    new Promise((resolve) => {
      const early = lastResultRef.current;
      if (early && early.session === session) {
        lastResultRef.current = null;
        resolve(early.image);
        return;
      }
      if (!linkRef.current.connected) {
        resolve(null);
        return;
      }
      let done = false;
      const finish = (value: string | null) => {
        if (done) return;
        done = true;
        window.clearTimeout(timeout);
        window.clearInterval(poll);
        if (pendingResultRef.current?.session === session) pendingResultRef.current = null;
        resolve(value);
      };
      pendingResultRef.current = { session, resolve: (image) => finish(image) };
      const timeout = window.setTimeout(() => finish(null), GUEST_RESULT_WAIT_MS);
      // if the partner disconnects mid-wait there is no point waiting out the full timeout
      const poll = window.setInterval(() => {
        if (!linkRef.current.connected) finish(null);
      }, 400);
    });

  /** Runs the whole photo session on an absolute timeline anchored at `startAt` (local epoch ms). */
  const runSession = async (startAt: number, session: string, isHost: boolean) => {
    setPhase("shooting");
    setFinishingNote("");
    setRound(0);
    setCountdown(null);
    setShots([]);
    const taken: HTMLCanvasElement[] = [];
    const waitUntil = async (at: number) => {
      const d = at - Date.now();
      if (d > 0) await sleep(d);
    };

    for (let i = 0; i < PHOTO_COUNT; i++) {
      const roundStart = startAt + i * ROUND_MS;
      await waitUntil(roundStart);
      if (!alive.current) return;
      setRound(i);

      // 5-second countdown, one tick per second, the last tick a little higher
      for (let n = 5; n >= 1; n--) {
        await waitUntil(roundStart + SETTLE_MS + (5 - n) * TICK_MS);
        if (!alive.current) return;
        setCountdown(n);
        sfx.tick(n === 1);
      }

      await waitUntil(roundStart + SHOT_AT_MS);
      if (!alive.current) return;
      setCountdown(null);
      sfx.shutter();
      setFlashAt(performance.now());
      const current = slotsRef.current;
      if (current) taken.push(captureComposite(current));
      setShots([...taken]);

      await waitUntil(roundStart + ROUND_MS);
      if (!alive.current) return;
    }

    setPhase("finishing");
    sfx.chime();
    const finishAt = startAt + PHOTO_COUNT * ROUND_MS + OUTRO_MS;
    await waitUntil(finishAt);
    if (!alive.current) return;
    try {
      await document.fonts.ready;
    } catch {
      /* fonts unavailable: fall back to system serif */
    }
    if (!alive.current) return;

    if (taken.length !== PHOTO_COUNT) {
      // the feeds weren't ready on every shot (e.g. a partner joined mid-session): let them retry
      runningRef.current = false;
      setPhase("idle");
      setRound(0);
      setCountdown(null);
      setShots([]);
      setBoothMode("invite");
      notify("The camera feeds weren't ready for every photo — let's try that again.");
      return;
    }

    const own = renderBaseStrip(taken);
    const paired = linkRef.current.connected;

    if (isHost) {
      if (paired) {
        // the host owns the strip: send the same base strip the host keeps
        const sent = linkRef.current.sendResult(session, stripToJpegDataUrl(own, 960, 0.86));
        if (!sent) notify("Your partner's connection dropped — they'll use their own copy of the photos.");
      }
      onComplete(own);
      return;
    }

    // Guest: prefer the host's composited strip; fall back to the locally captured copy.
    if (!paired) {
      onComplete(own);
      return;
    }
    setFinishingNote("Waiting for your partner's strip…");
    const image = await waitForResult(session);
    if (!alive.current) return;
    if (image) {
      try {
        const decoded = await loadStripImage(image);
        if (!alive.current) return;
        onComplete(decoded);
        return;
      } catch {
        /* fall through to our own copy */
      }
    }
    notify("Your partner's strip didn't arrive in time, so yours was printed from your own cameras.");
    onComplete(own);
  };

  runSessionRef.current = runSession;

  /** Latest values for the async-safe start helpers. */
  const canStart = useCallback((): boolean => {
    const l = linkRef.current;
    return (
      !runningRef.current &&
      waitingRef.current === null &&
      phaseRef.current === "idle" &&
      !!slotsRef.current &&
      l.status !== "joining" &&
      l.partnerResolved
    );
  }, []);

  const beginHostSession = useCallback(
    (session: string) => {
      if (runningRef.current || phaseRef.current !== "idle" || !slotsRef.current) return false;
      sfx.unlock();
      const l = linkRef.current;
      const startAt = Date.now() + (l.connected ? HOST_LEAD_MS : 140);
      if (l.connected) l.broadcastStart(startAt, session);
      runningRef.current = true;
      // step from the invite plaque into the booth interior (3D camera pulls back to the screens)
      setBoothMode("interior");
      engine?.pressButton();
      void runSessionRef.current(startAt, session, true);
      return true;
    },
    [engine, setBoothMode],
  );

  /* a pending guest start request is honoured as soon as this device can start */
  const tryStartPending = useCallback(() => {
    const pending = pendingRequestRef.current;
    if (!pending) return;
    if (Date.now() - pending.at > REQUEST_TIMEOUT_MS) {
      pendingRequestRef.current = null;
      return;
    }
    if (!canStart()) return;
    pendingRequestRef.current = null;
    sfx.click();
    beginHostSession(pending.session);
  }, [canStart, beginHostSession]);

  useEffect(() => {
    if (phase === "idle") tryStartPending();
  }, [phase, link.partnerResolved, link.connected, slots, tryStartPending]);

  requestRef.current = (session) => {
    if (linkRef.current.role !== "host") return;
    pendingRequestRef.current = { session, at: Date.now() };
    tryStartPending();
  };

  startRef.current = (localAt, session, fromPartner) => {
    if (!fromPartner || linkRef.current.role !== "guest") return;
    if (waitingRef.current !== session && runningRef.current) return;
    window.clearTimeout(waitTimer.current);
    waitingRef.current = null;
    setWaitingHost(false);
    if (runningRef.current || !slotsRef.current) return;
    runningRef.current = true;
    setBoothMode("interior");
    engine?.pressButton();
    const startAt = Math.max(localAt, Date.now() + 80);
    void runSessionRef.current(startAt, session, false);
  };

  const onGo = () => {
    if (!canStart()) {
      sfx.error();
      return;
    }
    sfx.unlock();
    sfx.click();
    const session = newSessionId();
    const l = linkRef.current;
    if (!l.connected || l.role === "host") {
      beginHostSession(session);
      return;
    }
    // Guest: ask the host to start; the host answers with the authoritative start time.
    engine?.pressButton();
    waitingRef.current = session;
    setWaitingHost(true);
    const sent = l.requestStart(session);
    if (!sent) {
      waitingRef.current = null;
      setWaitingHost(false);
      notify("Couldn't reach your partner — playing solo for this strip.");
      beginHostSession(session);
      return;
    }
    window.clearTimeout(waitTimer.current);
    waitTimer.current = window.setTimeout(() => {
      if (waitingRef.current !== session) return;
      waitingRef.current = null;
      setWaitingHost(false);
      sfx.error();
      notify("Your partner didn't start the session. Press GO to try again.");
    }, REQUEST_TIMEOUT_MS);
  };

  const roundText = `PHOTO ${Math.min(round + 1, PHOTO_COUNT)} OF ${PHOTO_COUNT}`;
  const counterLabel =
    phase === "idle"
      ? waitingHost
        ? "ASKING YOUR PARTNER…"
        : !slots
          ? loading
            ? "WAKING UP THE CAMERAS…"
            : "CAMERAS UNAVAILABLE"
          : !link.partnerResolved
            ? "CONNECTING YOUR PARTNER…"
            : link.connected
              ? "PRESS GO WHEN YOU ARE BOTH READY"
              : "PRESS THE RED BUTTON WHEN YOU ARE READY"
      : phase === "shooting"
        ? `HOLD STILL — ${roundText}`
        : finishingNote || "ALL FOUR PHOTOS TAKEN — PRINTING…";

  const feedNote: ReactNode = loading ? (
    <span>Waking up the cameras…</span>
  ) : notice ? (
    <>
      <span>{notice}</span>
      <button
        type="button"
        className="pb-retry"
        onClick={() => {
          sfx.click();
          retry();
        }}
      >
        <RefreshCw size={12} strokeWidth={2.8} aria-hidden="true" style={{ display: "inline", verticalAlign: "-1px", marginRight: 4 }} />
        Try cameras again
      </button>
    </>
  ) : slots ? (
    link.connected ? (
      <span>
        {link.role === "host"
          ? "Partner connected — you fill camera 1 (left), your partner fills camera 2 (right)."
          : "Partner connected — you fill camera 2 (right), your partner fills camera 1 (left)."}
      </span>
    ) : slots[0].kind === "shared" ? (
      <span>One camera found — both screens share it: camera 1 fills the left half of each photo, camera 2 the right.</span>
    ) : (
      <span>Both cameras are live: camera 1 fills the left half of every photo, camera 2 the right.</span>
    )
  ) : null;

  /* ---- invite plaque wording ---- */
  const isGuest = link.role === "guest";
  const joining = isGuest && link.status === "joining";
  const inviteTitle = link.connected
    ? "PARTNER CONNECTED"
    : joining
      ? "JOINING BOOTH…"
      : isGuest
        ? "JOIN YOUR PARTNER"
        : "INVITE YOUR PARTNER";
  const inviteSub = link.connected
    ? isGuest
      ? "YOU JOINED THIS BOOTH"
      : "YOUR PARTNER JOINED"
    : isGuest
      ? "ENTER BOOTH CODE"
      : "SHARE BOOTH CODE";
  const inviteNote = link.connected
    ? isGuest
      ? "You're in your partner's booth — say hi to each other!"
      : "You're both in the same booth now — say hi!"
    : joining
      ? "Looking for your partner's booth…"
      : isGuest
        ? "Enter your partner's code to join their booth"
        : copied === "failed"
          ? "Copy didn't work — select the code and copy it."
          : "Send this code to join the same booth";

  const connectedGap = !link.connected && link.partnerState === "pending";
  const statusNode = link.message ? (
    <p className="pb-invite-warn" role="status">
      {link.message}
    </p>
  ) : link.connected && connectedGap ? (
    <p className="pb-invite-wait" role="status">
      <i aria-hidden="true" />
      Connecting your cameras…
    </p>
  ) : link.connected && link.partnerState === "demo" && !link.message ? (
    <p className="pb-invite-wait soft" role="status">
      Demo feed standing in for your partner
    </p>
  ) : link.status === "waiting" ? (
    <p className="pb-invite-wait" role="status">
      <i aria-hidden="true" />
      Waiting for your partner to join…
    </p>
  ) : joining ? (
    <p className="pb-invite-wait" role="status">
      <i aria-hidden="true" />
      Looking for BOOTH-{link.shortCode}…
    </p>
  ) : null;

  const copyButton = !link.connected && !isGuest ? (
    <button type="button" className="pb-btn-gold pb-code-copy" onClick={() => void copyCode()}>
      {copied === "copied" ? (
        <Check size={16} strokeWidth={3} aria-hidden="true" />
      ) : (
        <Copy size={15} strokeWidth={2.8} aria-hidden="true" />
      )}
      {copied === "copied" ? "COPIED!" : "COPY CODE"}
    </button>
  ) : null;

  const joinForm =
    link.connected ? (
      <button type="button" className="pb-link-leave" onClick={leavePartner} disabled={phase !== "idle"}>
        LEAVE BOOTH
      </button>
    ) : (
      <form className="pb-join" onSubmit={submitJoin}>
        <label className="pb-join-label" htmlFor={joinId}>
          GOT YOUR PARTNER&apos;S CODE?
        </label>
        <div className="pb-join-row">
          <input
            id={joinId}
            className="pb-join-input"
            value={joinText}
            onChange={(e) => {
              setJoinText(e.target.value);
              if (joinError) setJoinError("");
            }}
            placeholder="BOOTH-K7M2QP"
            autoComplete="off"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            maxLength={16}
            enterKeyHint="go"
            disabled={joining || phase !== "idle"}
          />
          <button type="submit" className="pb-btn-gold pb-join-btn" disabled={joining || phase !== "idle"}>
            {joining ? "JOINING…" : "JOIN"}
          </button>
        </div>
        {joinError ? (
          <p className="pb-join-error" role="alert">
            {joinError}
          </p>
        ) : null}
      </form>
    );

  /* leave the invite plaque and step up to the counter (where the big red button waits) */
  const enterBooth = () => {
    if (phaseRef.current !== "idle" || runningRef.current) return;
    sfx.unlock();
    sfx.click();
    engine?.pressButton();
    setBoothMode("interior");
  };
  const enterCta = (
    <button
      type="button"
      className={`pb-btn-${link.connected ? "red" : "gold"} pb-enter-booth`}
      onClick={enterBooth}
      disabled={joining || phase !== "idle"}
    >
      {link.connected ? "START — STEP UP TO THE RED BUTTON" : "NO PARTNER YET? GO SOLO"}
      <ArrowRight size={15} strokeWidth={2.8} aria-hidden="true" />
    </button>
  );

  const plaque = anchors.plaque;
  const compactInvite = !!plaque && plaque.h < 300;

  /* ---- interior (shooting) overlay pieces ---- */
  const btnAnchor = anchors.button;
  const dockMode = !!btnAnchor && btnAnchor.w < 70;
  const tinyScreens = !!anchors.screen0 && anchors.screen0.w < 140;
  const showInterior = phase !== "idle" || boothMode === "interior";
  const plaqueText =
    phase === "shooting"
      ? countdown
        ? `PHOTO ${Math.min(round + 1, PHOTO_COUNT)} OF ${PHOTO_COUNT} · SMILE IN ${countdown}`
        : `PHOTO ${Math.min(round + 1, PHOTO_COUNT)} OF ${PHOTO_COUNT} · LOOK AT THE LENS`
      : finishingNote
        ? "WAITING FOR YOUR PARTNER'S STRIP…"
        : "ALL FOUR PHOTOS TAKEN — PRINTING…";

  const bigButton = (
    <button
      type="button"
      className={`pb-redbutton pb-redbutton-css${canStart() ? " ready" : ""}`}
      disabled={!canStart()}
      onClick={onGo}
      aria-label={
        waitingHost
          ? "Waiting for your partner to start"
          : canStart()
            ? "Start the photo session"
            : phase === "idle"
              ? "Waiting for cameras and partner"
              : "Photo session in progress"
      }
    >
      <span className="well" aria-hidden="true" />
      <span className="dome" aria-hidden="true">
        {phase === "idle" ? (waitingHost ? "…" : "GO") : "…"}
      </span>
    </button>
  );

  const screenOverlays = (
    <>
      {[0, 1].map((i) => {
        const a = anchors[`screen${i}`];
        if (!a) return null;
        const slot = slots?.[i];
        const label = slot ? slot.status : loading ? "Starting" : "No feed";
        return (
          <div key={i} className="pb-screen-hit" style={anchorStyle(anchors, `screen${i}`)} aria-hidden="true">
            {tinyScreens ? (
              <span className={`pb-screen-dot${chipClass(slot?.kind)}`} />
            ) : (
              <>
                <span className={`pb-screen-chip${chipClass(slot?.kind)}`}>
                  <i aria-hidden="true" />
                  {label}
                </span>
                <span className="pb-screen-tag">CAMERA {i + 1}</span>
              </>
            )}
          </div>
        );
      })}
      {!tinyScreens && anchors.smallPlaque && (
        <div className="pb-small-plaque-txt" style={anchorStyle(anchors, "smallPlaque")} aria-hidden="true">
          {plaqueText}
        </div>
      )}
    </>
  );

  /* ---- overlays shared by the 3D layout and the no-WebGL fallback layout ---- */
  const overlays = (
    <>
      {/* film strip of photos taken so far (only once shooting) */}
      <AnimatePresence>
        {shots.length > 0 && (
          <motion.div
            className="pb-mini-strip"
            initial={{ opacity: 0, x: 24, rotate: 8 }}
            animate={{ opacity: 1, x: 0, rotate: 2 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ type: "spring", stiffness: 260, damping: 24 }}
            aria-hidden="true"
          >
            {Array.from({ length: PHOTO_COUNT }, (_, i) =>
              shots[i] ? <MiniShot key={i} photo={shots[i]} /> : <span key={i} className="slot-empty" />,
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* 5 → 1 countdown */}
      <AnimatePresence>
        {countdown !== null && (
          <motion.div
            className="pb-countdown"
            key={countdown}
            role="timer"
            aria-label={`Photo in ${countdown}`}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
          >
            <motion.div
              className="pb-countdown-ring"
              aria-hidden="true"
              initial={reduced ? { scale: 1, opacity: 1 } : { scale: 0.72, opacity: 0 }}
              animate={reduced ? { scale: 1, opacity: 1 } : { scale: 1.14, opacity: 1 }}
              exit={reduced ? { opacity: 0 } : { scale: 1.34, opacity: 0 }}
              transition={{ duration: 0.9, ease: "easeOut" }}
            />
            <motion.span
              className={`pb-countdown-num${countdown === 1 ? " last" : ""}`}
              aria-hidden="true"
              initial={reduced ? { opacity: 0 } : { scale: 1.75, opacity: 0 }}
              animate={reduced ? { opacity: 1 } : { scale: 1, opacity: 1 }}
              exit={reduced ? { opacity: 0 } : { scale: 0.5, opacity: 0 }}
              transition={{ type: "spring", stiffness: 430, damping: 20, mass: 0.7 }}
            >
              {countdown}
            </motion.span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* white flash */}
      {flashAt > 0 && <div key={flashAt} className="pb-flash" aria-hidden="true" />}
    </>
  );

  /* ---- no 3D (WebGL off): one plain HTML booth with live feeds, red button and pairing ---- */
  if (fallback) {
    return (
      <div className="pb-booth pb-booth-fallback">
        <div className="pb-fallback-scroll">
          <div className="pb-brass pb-interior-frame">
            <div className="pb-enamel pb-interior-body">
              <div className="pb-interior-screens">
                {[0, 1].map((i) => {
                  const slot = slots?.[i];
                  return (
                    <div key={i} className="pb-interior-screen">
                      <div className="pb-interior-feed">
                        {slot ? (
                          <FeedView slot={slot} />
                        ) : (
                          <span className="pb-interior-nofeed">
                            {loading ? "Waking up the camera…" : "No camera"}
                          </span>
                        )}
                      </div>
                      <span className="pb-interior-cam">CAMERA {i + 1}</span>
                    </div>
                  );
                })}
              </div>

              <div className="pb-interior-dock-row pb-fallback-controls">
                {bigButton}
                <div className="pb-interior-dock-text">
                  <div className="pb-counter-label">{counterLabel}</div>
                  <div className="pb-feed-note" role="status">
                    {feedNote}
                  </div>
                </div>
              </div>
            </div>
          </div>

          {phase === "idle" && (
            <div className="pb-brass pb-invite-fallback">
              <div className="pb-enamel">
                <h1 className="pb-plaque-title">{inviteTitle}</h1>
                <div className="pb-plaque-sub">{inviteSub}</div>
                <div className="pb-code-row">
                  <div className="pb-code-plate" aria-label={`Booth code ${link.code}`}>
                    {link.code}
                  </div>
                  {copyButton}
                </div>
                <p className="pb-invite-note">{inviteNote}</p>
                {statusNode}
                {joinForm}
              </div>
            </div>
          )}

          {/* accessible progress for assistive tech */}
          <p className="sr-only" role="status" aria-live="polite">
            {phase === "shooting"
              ? `${roundText}. ${countdown ? `Photo in ${countdown}` : "Smile!"}`
              : counterLabel}
          </p>
        </div>
        {overlays}
      </div>
    );
  }

  /* ---- 3D stage: sparse HTML controls laid over their 3D counterparts ---- */
  return (
    <div className="pb-booth">
      {phase === "idle" && (
        <>
          {plaque && !compactInvite && (
            <div className="pb-invite-wide" style={anchorStyle(anchors, "plaque", { pad: 1 })}>
              <div className="pb-invite-inner">
                <h1 className="pb-plaque-title">{inviteTitle}</h1>
                <div className="pb-plaque-sub">{inviteSub}</div>
                <div className="pb-code-row">
                  <div className="pb-code-plate" aria-label={`Booth code ${link.code}`}>
                    {link.code}
                  </div>
                  {copyButton}
                </div>
                <p className="pb-invite-note">{inviteNote}</p>
                {statusNode}
                {joinForm}
                <div className="pb-invite-cta">{enterCta}</div>
              </div>
            </div>
          )}

          {plaque && compactInvite && (
            <>
              <div
                className="pb-invite-compact"
                style={{
                  ...anchorStyle(anchors, "plaque", { pad: 1 }),
                  fontSize: `${Math.max(12, Math.min(24, plaque.h * 0.135))}px`,
                }}
              >
                <h1 className="pb-plaque-title">{inviteTitle}</h1>
                <div className="pb-plaque-sub">{inviteSub}</div>
                <div className="pb-code-plate pb-code-plate-compact" aria-label={`Booth code ${link.code}`}>
                  {link.code}
                </div>
              </div>
              <div
                className="pb-booth-sheet"
                style={{ top: `${Math.round(plaque.y + plaque.h + 14)}px` }}
              >
                {copyButton}
                <p className="pb-invite-note">{inviteNote}</p>
                {statusNode}
                {joinForm}
                {enterCta}
              </div>
            </>
          )}
        </>
      )}

      {showInterior && (
        <>
          {screenOverlays}

          {phase === "idle" && !link.connected && (
            <button
              type="button"
              className="pb-btn-ghost pb-interior-back"
              onClick={() => {
                sfx.unlock();
                sfx.click();
                setBoothMode("invite");
              }}
            >
              <Users size={14} strokeWidth={2.6} aria-hidden="true" />
              PAIR WITH A PARTNER
            </button>
          )}

          {anchors.feedNote && !dockMode && (
            <div className="pb-feed-note pb-feed-note-anchored" style={anchorStyle(anchors, "feedNote")} role="status">
              {feedNote}
            </div>
          )}

          {btnAnchor && !dockMode && (
            <>
              <button
                type="button"
                className={`pb-redbutton pb-redbutton-hit${canStart() ? " ready" : ""}`}
                style={anchorStyle(anchors, "button", { pad: 2, minW: 48, minH: 48 })}
                disabled={!canStart()}
                onClick={onGo}
                aria-label={
                  waitingHost
                    ? "Waiting for your partner to start"
                    : canStart()
                      ? "Start the photo session"
                      : phase === "idle"
                        ? "Waiting for cameras and partner"
                        : "Photo session in progress"
                }
              >
                {!canStart() && <span className="pb-redbutton-dim" aria-hidden="true" />}
                <span className="pb-redbutton-label" aria-hidden="true">
                  {phase === "idle" ? (waitingHost ? "…" : "GO") : "…"}
                </span>
              </button>
              <div
                className="pb-counter-label pb-counter-label-anchored"
                style={{
                  left: `${Math.round(btnAnchor.x + btnAnchor.w / 2)}px`,
                  top: `${Math.round(btnAnchor.y + btnAnchor.h + 10)}px`,
                }}
              >
                {counterLabel}
              </div>
            </>
          )}

          {dockMode && (
            <div className="pb-interior-dock">
              <div className="pb-interior-dock-row">
                {bigButton}
                <div className="pb-interior-dock-text">
                  <div className="pb-counter-label">{counterLabel}</div>
                  <div className="pb-feed-note" role="status">
                    {feedNote}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* accessible progress for assistive tech */}
          <p className="sr-only" role="status" aria-live="polite">
            {phase === "shooting" ? `${roundText}. ${countdown ? `Photo in ${countdown}` : "Smile!"}` : counterLabel}
          </p>
        </>
      )}

      {overlays}
    </div>
  );
}
