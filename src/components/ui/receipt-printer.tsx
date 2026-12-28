/**
 * Receipt Printer. Designed & built by Aakash Mehra.
 *
 * A thermal printer seen from above, its paper slot facing up the screen. Press the red PRINT
 * button and the feed motor whirs while a receipt rises smoothly out of the slot, header first.
 * The paper is one continuous strip: press PRINT mid-print and it stops where it is; press it again
 * (or after it finishes) and a whole new receipt prints on, joined to what's already out. Pull the
 * strip (up or sideways) and it tears off along a zigzag edge and flies away.
 *
 * Above the printer sits a "Fill out your message" composer: type an item and its cost, press
 * Enter to add another line, Backspace on an empty field to drop the line. PRINT then prints the
 * receipt from whatever is filled in. The chain button copies a share link that carries the
 * message in the URL hash; opening that link fills the composer and prints the receipt by itself.
 *
 * Every size is a multiple of --u, so the whole thing scales with the viewport. Sounds are
 * synthesized with WebAudio, so there are no asset files.
 */
"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  AnimatePresence,
  MotionConfig,
  animate,
  motion,
  motionValue,
  useMotionValue,
  useTransform,
  type MotionValue,
} from "motion/react";
import { Link, Volume2, VolumeX } from "lucide-react";
import { cn } from "@/lib/utils";

export type ReceiptItem = {
  name: string;
  qty: number;
  price: number;
  /**
   * Cost text to print on the receipt in place of a formatted price, e.g. "free" or "$5".
   * Plain numbers get the shop's currency instead, so this is left empty for them.
   */
  label?: string;
};

export type ReceiptPrinterProps = {
  store?: string;
  address?: string;
  items?: ReceiptItem[];
  currency?: string;
  /** 0.1 = 10% */
  taxRate?: number;
  onPrint?: (order: number) => void;
  className?: string;
};

const ITEMS: ReceiptItem[] = [
  { name: "Cola", qty: 2, price: 100 },
  { name: "Melon soda", qty: 1, price: 90 },
  { name: "Peach", qty: 1, price: 120 },
  { name: "Rice crackers", qty: 1, price: 180 },
];

/** One design unit. The stage is 440 x 930 units. */
const u = (n: number) => `calc(var(--u) * ${n})`;
const W = 440;
const H = 930;
const SLOT_Y = 690; // where the paper comes out
const PAPER_W = 300;
const PAPER_X = (W - PAPER_W) / 2;

type Receipt = {
  id: number;
  order: number;
  date: string;
  frac: MotionValue<number>;
  /** what was on the composer when this receipt was printed */
  paper: PaperData;
};
type Phase = "idle" | "printing" | "stopped";

/** The shop details a receipt is printed with. */
type Meta = { store: string; address: string; currency: string; taxRate: number };

/** One line of the message composer. `cost` is the line total, exactly as typed. */
type Row = { id: number; name: string; cost: string; qty: number };

let rowSeq = 0;
const blankRow = (): Row => ({ id: ++rowSeq, name: "", cost: "", qty: 1 });
const rowsFromItems = (items: ReceiptItem[]): Row[] =>
  items.map((it) => ({
    id: ++rowSeq,
    name: it.name,
    cost: String(it.price * it.qty),
    qty: it.qty,
  }));

const ITEM_MAX = 24;
const COST_MAX = 12;

/** A number inside free text: "1,200", "5.50" or ".5". */
const COST_NUMBER = /(?:\d[\d,]*(?:\.\d+)?|\.\d+)/;
const PLAIN_NUMBER = /^(?:\d[\d,]*(?:\.\d+)?|\.\d+)$/;

/**
 * The number a typed cost adds to the total: the first number found in the text, commas allowed
 * ("1,200" → 1200, "$5.50" → 5.5). A cost with no number in it ("free", "a hug") adds nothing.
 */
const costNumber = (raw: string) => {
  const found = raw.match(COST_NUMBER);
  if (!found) return 0;
  const n = parseFloat(found[0].replace(/,/g, ""));
  return Number.isFinite(n) ? Math.min(n, 9_999_999) : 0;
};

/** Cost text is printed as typed, unless it is just a number: that gets the shop's currency. */
const costLabel = (raw: string) => {
  const text = raw.trim().slice(0, COST_MAX);
  return PLAIN_NUMBER.test(text) ? "" : text;
};

/** What the composer currently says, as receipt items. Rows without a name are skipped. */
const itemsFromRows = (rows: Row[]): ReceiptItem[] =>
  rows
    .filter((r) => r.name.trim().length > 0)
    .map((r) => ({
      name: r.name.trim().slice(0, ITEM_MAX),
      qty: r.qty,
      price: costNumber(r.cost) / r.qty,
      label: costLabel(r.cost) || undefined,
    }));

const paperFor = (items: ReceiptItem[], meta: Meta): PaperData => {
  // cents-safe rounding, so decimal costs don't drift (3 × 0.1 etc.)
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const total = round2(items.reduce((t, i) => t + i.qty * i.price, 0));
  return { ...meta, items, total, tax: round2(total * meta.taxRate) };
};

/* ---- share links: the message travels in the URL hash as base64url JSON ---- */

/**
 * `i` entries are [name, cost as typed, quantity]. Older links carry a numeric cost and no
 * quantity; both still load.
 */
type Shared = { s: string; a: string; c: string; t: number; i: [string, string | number, number?][] };

const toBase64Url = (text: string) => {
  let bin = "";
  new TextEncoder().encode(text).forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64Url = (s: string) => {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};

const makeShareUrl = (rows: Row[], meta: Meta) => {
  const payload: Shared = {
    s: meta.store,
    a: meta.address,
    c: meta.currency,
    t: meta.taxRate,
    i: rows
      .filter((r) => r.name.trim())
      .map((r) => [r.name.trim().slice(0, ITEM_MAX), r.cost.trim().slice(0, COST_MAX), r.qty]),
  };
  const url = new URL(window.location.href);
  url.hash = `r=${toBase64Url(JSON.stringify(payload))}`;
  return url.toString();
};

/** Read a shared message back out of the current URL, if there is one. */
const readShareUrl = (fallback: Meta): { rows: Row[]; meta: Meta } | null => {
  try {
    const raw = new URLSearchParams(window.location.hash.slice(1)).get("r");
    if (!raw) return null;
    const data = JSON.parse(fromBase64Url(raw)) as Partial<Shared>;
    if (!data || !Array.isArray(data.i)) return null;
    const rows = data.i
      .filter(
        (x): x is [string, string | number, number?] =>
          Array.isArray(x) &&
          typeof x[0] === "string" &&
          (typeof x[1] === "string" || typeof x[1] === "number"),
      )
      .map(([name, cost, qty]) => ({
        id: ++rowSeq,
        name: String(name).slice(0, ITEM_MAX),
        cost: String(cost).trim().slice(0, COST_MAX),
        qty:
          Number.isInteger(qty) && (qty as number) > 0 && (qty as number) <= 99
            ? (qty as number)
            : 1,
      }));
    if (!rows.length) return null;
    return {
      rows,
      meta: {
        store: typeof data.s === "string" ? data.s.slice(0, 40) : fallback.store,
        address: typeof data.a === "string" ? data.a.slice(0, 60) : fallback.address,
        currency: typeof data.c === "string" ? data.c.slice(0, 4) : fallback.currency,
        taxRate:
          typeof data.t === "number" && data.t >= 0 && data.t < 1 ? data.t : fallback.taxRate,
      },
    };
  } catch {
    return null;
  }
};

/** Clipboard first, then the old textarea trick, for browsers / frames that block the async API. */
const copyText = async (text: string) => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through */
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.top = "-1000px";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  } catch {
    return false;
  }
};

export function ReceiptPrinter({
  store = "Fizz & Co.",
  address = "12 Harbor Street, Lisbon",
  items = ITEMS,
  currency = "¥",
  taxRate = 0.1,
  onPrint,
  className,
}: ReceiptPrinterProps) {
  // The paper is one continuous strip: every print joins a new receipt onto the end of it.
  const [strip, setStrip] = useState([] as Receipt[]);
  const [flying, setFlying] = useState(
    null as null | {
      strip: Receipt[];
      x: number;
      y: number;
      vx: number;
      vy: number;
    },
  );
  const [phase, setPhase] = useState("idle" as Phase);
  const [pressed, setPressed] = useState(false);
  const [soundOff, setSoundOff] = useState(false);

  // The composer. It starts from the `items` prop with one empty line waiting at the end.
  const [meta, setMeta] = useState<Meta>({ store, address, currency, taxRate });
  const [rows, setRows] = useState<Row[]>(() => [...rowsFromItems(items), blankRow()]);
  const [toast, setToast] = useState("");
  const inputs = useRef(new Map<string, HTMLInputElement>());
  const pendingFocus = useRef(null as null | { id: number; field: "name" | "cost" });
  const toastTimer = useRef<number | null>(null);

  const order = useRef(426);
  const nextId = useRef(0);
  const feeding = useRef(null as null | { stop: () => void });

  const pullX = useMotionValue(0);
  const pullY = useMotionValue(0);
  const pullR = useTransform(pullX, (x) => x * 0.04);
  const drag = useRef(
    null as null | {
      x0: number;
      y0: number;
      lx: number;
      ly: number;
      lt: number;
      vx: number;
      vy: number;
    },
  );

  const canPrint = itemsFromRows(rows).length > 0;

  useEffect(() => () => feeding.current?.stop(), []);
  useEffect(
    () => () => {
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
    },
    [],
  );

  /**
   * Print a whole new receipt onto the end of the strip. The receipt keeps its own copy of the
   * composer at this moment, so editing the form afterwards never rewrites paper already out.
   */
  const printOne = (snapshot?: { rows: Row[]; meta: Meta }) => {
    const printed = itemsFromRows(snapshot ? snapshot.rows : rows);
    if (!printed.length) return;
    const shop = snapshot ? snapshot.meta : meta;
    order.current += 1;
    const r: Receipt = {
      id: nextId.current++,
      order: order.current,
      date: new Date().toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
      frac: motionValue(0),
      paper: paperFor(printed, shop),
    };
    setStrip((s) => [...s, r]);
    setPhase("printing");
    onPrint?.(order.current);

    const dur = 0.9 + (16 + printed.length) * 0.1; // roughly how long one receipt takes
    const stopSound = sfx.feed(dur);
    // a steady feed: it eases off the line for a beat, runs at an even speed, then stops
    const a = animate(r.frac, 1, { duration: dur, ease: [0.4, 0, 0.9, 1] });
    feeding.current = {
      stop: () => {
        a.stop();
        stopSound();
      },
    };
    a.then(() => {
      if (r.frac.get() < 0.999) return; // stopped early
      feeding.current = null;
      setPhase("stopped");
      sfx.done();
    });
  };

  // Always call the latest printOne, so the 160 ms press delay sees the composer as it is then.
  const printOneRef = useRef(printOne);
  printOneRef.current = printOne;

  const stopFeed = () => {
    feeding.current?.stop();
    feeding.current = null;
    setPhase("stopped");
  };

  /** Rip the whole strip off at the slot; it flies away with the given velocity. */
  const tear = (vx: number, vy: number) => {
    if (!strip.length) return;
    feeding.current?.stop();
    feeding.current = null;
    sfx.unlock();
    sfx.rip();
    setFlying({ strip, x: pullX.get(), y: pullY.get(), vx, vy });
    setStrip([]);
    setPhase("idle");
    pullX.set(0);
    pullY.set(0);
  };

  // PRINT: stops the feed if it's running, otherwise prints the composer as a new receipt.
  const print = () => {
    if (phase !== "printing" && !canPrint) return;
    sfx.unlock();
    sfx.button();
    setPressed(true);
    setTimeout(() => setPressed(false), 140);
    if (phase === "printing") stopFeed();
    else setTimeout(() => printOneRef.current(), 160);
  };

  /* Pulling the strip: it gives a little (it's still attached), then rips. */
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    sfx.unlock();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      x0: e.clientX,
      y0: e.clientY,
      lx: e.clientX,
      ly: e.clientY,
      lt: e.timeStamp,
      vx: 0,
      vy: 0,
    };
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dt = Math.max(1, e.timeStamp - d.lt);
    d.vx = ((e.clientX - d.lx) / dt) * 1000;
    d.vy = ((e.clientY - d.ly) / dt) * 1000;
    d.lx = e.clientX;
    d.ly = e.clientY;
    d.lt = e.timeStamp;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    // stretch with resistance; pushing it back into the printer does nothing
    pullX.set(dx * 0.3);
    pullY.set(Math.min(0, dy) * 0.3);
    if (Math.hypot(dx, Math.min(0, dy)) > 80) {
      drag.current = null;
      tear(d.vx || dx * 8, Math.min(d.vy, -300));
    }
  };
  const onUp = () => {
    if (!drag.current) return;
    drag.current = null;
    animate(pullX, 0, { type: "spring", stiffness: 500, damping: 22 });
    animate(pullY, 0, { type: "spring", stiffness: 500, damping: 22 });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      tear(0, -900);
    }
  };

  /* ---- filling in the message ---- */
  const updateRow = (id: number, patch: Partial<Pick<Row, "name" | "cost">>) =>
    setRows((rs) => rs.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  /** Enter: drop a fresh line in below this one and start typing in it. */
  const addRowAfter = (id: number) => {
    const fresh = blankRow();
    pendingFocus.current = { id: fresh.id, field: "name" };
    setRows((rs) => {
      const i = rs.findIndex((r) => r.id === id);
      if (i < 0) return [...rs, fresh];
      return [...rs.slice(0, i + 1), fresh, ...rs.slice(i + 1)];
    });
  };

  /** Backspace on an empty field: the whole line goes, and the caret lands on the line above. */
  const removeRow = (id: number) => {
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0 || rows.length <= 1) return;
    const rest = rows.filter((r) => r.id !== id);
    const target = rest[Math.max(0, i - 1)];
    pendingFocus.current = { id: target.id, field: i > 0 ? "cost" : "name" };
    setRows(rest);
  };

  const onRowKey = (e: KeyboardEvent<HTMLInputElement>, row: Row) => {
    if (e.key === "Enter") {
      e.preventDefault();
      addRowAfter(row.id);
    } else if (e.key === "Backspace" && e.currentTarget.value === "") {
      e.preventDefault();
      removeRow(row.id);
    }
  };

  // After the rows change, put the caret where the last Enter / Backspace asked for it.
  useEffect(() => {
    const p = pendingFocus.current;
    if (!p) return;
    pendingFocus.current = null;
    const el = inputs.current.get(`${p.id}:${p.field}`);
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(end, end);
  }, [rows]);

  /* ---- sharing ---- */
  const flash = (text: string) => {
    setToast(text);
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(""), 2600);
  };

  /** Copy a link that carries this message; whoever opens it watches the receipt print. */
  const share = async () => {
    if (!canPrint) return;
    sfx.unlock();
    sfx.button();
    const url = makeShareUrl(rows, meta);
    const ok = await copyText(url);
    if (ok) {
      flash("Link copied — share your receipt!");
      return;
    }
    // No clipboard access (some in-app browsers): put the link in the address bar instead.
    try {
      window.history.replaceState(null, "", url);
      flash("Copy the link from the address bar");
    } catch {
      flash("Couldn't copy the link");
    }
  };

  // Opened from a share link: load the message it carries and print it once, by itself.
  useEffect(() => {
    const shared = readShareUrl({ store, address, currency, taxRate });
    if (!shared) return;
    setRows([...shared.rows, blankRow()]);
    setMeta(shared.meta);
    const t = window.setTimeout(() => printOneRef.current(shared), 900);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showComposer = strip.length === 0 && phase !== "printing" && !flying;
  const printDisabled = !canPrint && phase !== "printing";
  const hint =
    phase === "printing"
      ? "Printing… press print to stop"
      : strip.length
        ? canPrint
          ? "Pull to tear it off, or print another"
          : "Pull to tear it off"
        : canPrint
          ? "Press print"
          : "Fill in an item to print";

  return (
    <MotionConfig reducedMotion="user">
      <div
        className={cn(
          "relative grid min-h-dvh w-full place-items-center overflow-hidden font-sans text-[#2b2a27]",
          className,
        )}
        style={
          {
            "--u": "min((100vw - 32px) / 440, (100dvh - 24px) / 930)",
            background:
              "radial-gradient(80% 70% at 50% 35%, #e9e6df 0%, #dcd8cf 55%, #cdc8bd 100%)",
          } as CSSProperties
        }
      >
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.35] mix-blend-multiply"
          style={{ backgroundImage: GRAIN }}
        />

        {/* sound on / off */}
        <button
          type="button"
          onClick={() => {
            const next = !soundOff;
            setSoundOff(next);
            setMuted(next);
            if (!next) {
              sfx.unlock();
              sfx.button();
            }
          }}
          aria-label={soundOff ? "Turn sound on" : "Turn sound off"}
          aria-pressed={soundOff}
          className="absolute right-4 bottom-4 z-40 grid size-10 cursor-pointer place-items-center rounded-full bg-white/70 text-[#2b2a27] shadow-[0_1px_2px_rgb(0_0_0/0.08),0_6px_16px_-8px_rgb(0_0_0/0.3)] ring-1 ring-black/5 backdrop-blur transition-[transform,background-color] duration-200 hover:bg-white active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4231a]"
        >
          {soundOff ? (
            <VolumeX className="size-[18px]" strokeWidth={2} />
          ) : (
            <Volume2 className="size-[18px]" strokeWidth={2} />
          )}
        </button>

        {/* copy a link to this receipt */}
        <button
          type="button"
          onClick={share}
          disabled={!canPrint}
          aria-label="Copy link to this receipt"
          title={canPrint ? "Copy a link to this receipt" : "Add an item first"}
          className="absolute right-4 bottom-16 z-40 grid size-10 cursor-pointer place-items-center rounded-full bg-[#fbe7c8]/90 text-[#b06f24] shadow-[0_1px_2px_rgb(0_0_0/0.08),0_6px_16px_-8px_rgb(0_0_0/0.3)] ring-1 ring-[#b06f24]/25 backdrop-blur transition-[transform,background-color,opacity] duration-200 hover:bg-[#fbe7c8] active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#d4231a] disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Link className="size-[18px]" strokeWidth={2.4} />
        </button>

        {/* share feedback */}
        <AnimatePresence>
          {toast && (
            <motion.div
              key={toast}
              role="status"
              initial={{ opacity: 0, y: 8, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-none absolute right-4 bottom-[6.75rem] z-40 max-w-[calc(100%-2rem)] rounded-full bg-[#1f1d1a] px-4 py-2 text-xs font-medium text-white shadow-[0_8px_24px_-8px_rgb(0_0_0/0.5)]"
            >
              {toast}
            </motion.div>
          )}
        </AnimatePresence>

        <div className="relative" style={{ width: u(W), height: u(H) }}>
          {/* the message composer, sitting right where the paper will rise */}
          <AnimatePresence>
            {showComposer && (
              <motion.div
                key="composer"
                className="absolute z-20 flex flex-col items-center justify-end"
                style={{ left: u(20), top: u(24), width: u(400), height: u(606) }}
                initial={{ opacity: 0, y: 22, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -30, scale: 0.96, filter: "blur(3px)" }}
                transition={{
                  type: "spring",
                  stiffness: 300,
                  damping: 28,
                  opacity: { duration: 0.25 },
                }}
              >
                <h2
                  className="font-composer text-center leading-none text-[#161513]"
                  style={{ fontSize: u(31), letterSpacing: u(0.2) }}
                >
                  FILL OUT YOUR MESSAGE:
                </h2>
                <p
                  className="text-center text-[#6f6a60]"
                  style={{ fontSize: u(11.5), marginTop: u(8), lineHeight: 1.3 }}
                >
                  Enter: add an item · Backspace on an empty field: delete it · COST: numbers add
                  up, words print as typed
                </p>

                {/* the stitched note card */}
                <div
                  className="relative w-full"
                  style={{
                    marginTop: u(14),
                    borderRadius: u(46),
                    padding: `${u(36)} ${u(40)} ${u(34)}`,
                    background:
                      "linear-gradient(165deg, #fdf2dc 0%, #f8e8ca 48%, #f0dcb8 100%)",
                    boxShadow: `inset 0 ${u(3)} ${u(2)} rgb(255 255 255 / 0.85), inset 0 ${u(-8)} ${u(14)} rgb(150 110 60 / 0.22), 0 ${u(4)} ${u(6)} rgb(80 60 30 / 0.18), ${u(12)} ${u(26)} ${u(36)} ${u(-10)} rgb(70 50 25 / 0.45)`,
                  }}
                >
                  {/* stitched seam running round the card */}
                  <div
                    aria-hidden
                    className="pointer-events-none absolute"
                    style={{
                      inset: u(15),
                      borderRadius: u(32),
                      border: `${u(4.5)} dashed #c2a068`,
                      opacity: 0.85,
                      filter: `drop-shadow(0 ${u(1)} 0 rgb(255 245 225 / 0.7))`,
                    }}
                  />
                  <div className="relative flex flex-col" style={{ gap: u(2) }}>
                    {rows.map((row) => (
                      <div
                        key={row.id}
                        className="flex items-center"
                        style={{ height: u(40), gap: u(8) }}
                      >
                        <label
                          className="font-composer flex flex-1 items-center text-[#141311]"
                          style={{ gap: u(6), fontSize: u(17), lineHeight: 1 }}
                        >
                          <span className="shrink-0">ITEM:</span>
                          <input
                            ref={(el) => {
                              if (el) inputs.current.set(`${row.id}:name`, el);
                              else inputs.current.delete(`${row.id}:name`);
                            }}
                            value={row.name}
                            onChange={(e) =>
                              updateRow(row.id, {
                                name: e.target.value.slice(0, ITEM_MAX),
                              })
                            }
                            onKeyDown={(e) => onRowKey(e, row)}
                            placeholder="type an item"
                            aria-label="Item"
                            autoComplete="off"
                            spellCheck={false}
                            enterKeyHint="next"
                            className="font-composer w-full min-w-0 flex-1 border-b border-transparent bg-transparent px-0.5 text-[#141311] outline-none transition-colors placeholder:text-[#141311]/25 focus:border-[#b06f24]/70"
                            style={{ fontSize: u(17), lineHeight: 1.1 }}
                          />
                        </label>
                        <label
                          className="font-composer flex shrink-0 items-center text-[#141311]"
                          style={{ gap: u(6), fontSize: u(17), lineHeight: 1 }}
                        >
                          <span className="shrink-0">COST:</span>
                          <input
                            ref={(el) => {
                              if (el) inputs.current.set(`${row.id}:cost`, el);
                              else inputs.current.delete(`${row.id}:cost`);
                            }}
                            value={row.cost}
                            onChange={(e) =>
                              updateRow(row.id, {
                                // any characters: numbers add up, words ("free", "$5") print as typed
                                cost: e.target.value.slice(0, COST_MAX),
                              })
                            }
                            onKeyDown={(e) => onRowKey(e, row)}
                            placeholder="0 or free"
                            aria-label="Cost"
                            autoComplete="off"
                            enterKeyHint="next"
                            className="font-composer min-w-0 border-b border-transparent bg-transparent px-0.5 text-[#141311] outline-none transition-colors placeholder:text-[#141311]/25 focus:border-[#b06f24]/70"
                            style={{ fontSize: u(17), lineHeight: 1.1, width: u(84) }}
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* the strip, rising out of the slot; clipped at the slot so it comes from inside, free to run off the top */}
          <div
            className="pointer-events-none absolute z-10 overflow-hidden"
            style={{
              left: u(PAPER_X - 40),
              width: u(PAPER_W + 80),
              top: u(-3000),
              height: u(SLOT_Y + 3000),
            }}
          >
            {strip.length > 0 && (
              <motion.div
                role="button"
                tabIndex={0}
                aria-label="Receipt. Pull it, or press Enter, to tear it off."
                onPointerDown={onDown}
                onPointerMove={onMove}
                onPointerUp={onUp}
                onPointerCancel={onUp}
                onKeyDown={onKey}
                className="pointer-events-auto absolute bottom-0 cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-[#d4231a]/60 active:cursor-grabbing"
                style={{
                  left: u(40),
                  width: u(PAPER_W),
                  x: pullX,
                  y: pullY,
                  rotate: pullR,
                  transformOrigin: "50% 100%",
                }}
              >
                <Strip strip={strip} />
              </motion.div>
            )}
          </div>

          {/* the strip that got torn off */}
          {flying && (
            <motion.div
              className="pointer-events-none absolute z-30"
              style={{
                left: u(PAPER_X),
                width: u(PAPER_W),
                bottom: u(H - SLOT_Y),
                transformOrigin: "50% 100%",
                WebkitMask: ZIGZAG_BOTTOM,
                mask: ZIGZAG_BOTTOM,
              }}
              initial={{
                x: flying.x,
                y: flying.y,
                rotate: flying.x * 0.04,
                opacity: 1,
              }}
              animate={{
                x: flying.x + flying.vx * 0.55,
                y: flying.y + flying.vy * 0.55 - 120,
                rotate:
                  flying.x * 0.04 +
                  flying.vx * 0.03 +
                  (flying.vx >= 0 ? 14 : -14),
                opacity: 0,
              }}
              transition={{
                duration: 0.85,
                ease: [0.2, 0.7, 0.3, 1],
                opacity: { duration: 0.85, ease: "easeIn" },
              }}
              onAnimationComplete={() => setFlying(null)}
            >
              <Strip strip={flying.strip} />
            </motion.div>
          )}

          {/* ---- the printer, from above ---- */}
          <div
            className="absolute"
            style={{ left: u(20), top: u(640), width: u(400), height: u(240) }}
          >
            {/* body */}
            <div
              className="absolute inset-0"
              style={{
                borderRadius: u(40),
                background:
                  "linear-gradient(180deg, #f6f4ef 0%, #ebe8e1 55%, #dedad1 100%)",
                boxShadow: `inset 0 ${u(2)} ${u(1)} rgb(255 255 255 / 0.9), inset 0 ${u(-6)} ${u(10)} rgb(120 110 95 / 0.18), 0 ${u(2)} ${u(3)} rgb(60 50 40 / 0.18), ${u(10)} ${u(26)} ${u(40)} ${u(-8)} rgb(60 50 40 / 0.4)`,
              }}
            />
            {/* lid seam */}
            <div
              className="absolute"
              style={{
                left: u(24),
                right: u(24),
                top: u(92),
                height: u(2),
                borderRadius: u(2),
                background: "rgb(120 110 95 / 0.25)",
                boxShadow: `0 ${u(1)} 0 rgb(255 255 255 / 0.8)`,
              }}
            />
            {/* paper slot */}
            <div
              className="absolute"
              style={{
                left: u(PAPER_X - 20 - 18),
                width: u(PAPER_W + 36),
                top: u(SLOT_Y - 640 - 7),
                height: u(14),
                borderRadius: u(7),
                background: "linear-gradient(180deg, #1b1a18, #3a3833)",
                boxShadow: `inset 0 ${u(2)} ${u(3)} rgb(0 0 0 / 0.8), 0 ${u(1)} 0 rgb(255 255 255 / 0.85)`,
              }}
            />
            {/* paper lip waiting in the slot */}
            {!strip.length && (
              <div
                className="absolute bg-[#fbfaf6]"
                style={{
                  left: u(PAPER_X - 20),
                  width: u(PAPER_W),
                  top: u(SLOT_Y - 640 - 9),
                  height: u(9),
                  WebkitMask: ZIGZAG_TOP,
                  mask: ZIGZAG_TOP,
                }}
              />
            )}
            {/* status light */}
            <div
              className="absolute flex items-center"
              style={{ left: u(250), top: u(132), gap: u(8) }}
            >
              <motion.span
                className="block rounded-full"
                style={{ width: u(9), height: u(9) }}
                animate={
                  phase === "printing"
                    ? {
                        backgroundColor: ["#ffb340", "#7a5310", "#ffb340"],
                        boxShadow: [
                          `0 0 ${u(8)} #ffb340`,
                          "0 0 0px #ffb340",
                          `0 0 ${u(8)} #ffb340`,
                        ],
                      }
                    : {
                        backgroundColor: "#4fd27a",
                        boxShadow: `0 0 ${u(7)} rgb(79 210 122 / 0.8)`,
                      }
                }
                transition={
                  phase === "printing"
                    ? { duration: 0.5, repeat: Infinity }
                    : { duration: 0.3 }
                }
              />
            </div>

            {/* PRINT button */}
            <button
              type="button"
              onClick={print}
              disabled={printDisabled}
              aria-label="Print receipt"
              className="absolute grid cursor-pointer place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#d4231a] disabled:cursor-not-allowed"
              style={{
                left: u(300),
                top: u(104),
                width: u(72),
                height: u(72),
                background:
                  "radial-gradient(circle at 50% 45%, #2f2d29, #1a1917)",
                boxShadow: `inset 0 ${u(2)} ${u(3)} rgb(0 0 0 / 0.6), 0 ${u(1)} 0 rgb(255 255 255 / 0.9)`,
              }}
            >
              <span
                className="grid place-items-center rounded-full font-bold tracking-[0.14em] text-white transition-[transform,box-shadow,filter,opacity] duration-100"
                style={{
                  width: u(60),
                  height: u(60),
                  fontSize: u(11),
                  background:
                    "radial-gradient(circle at 38% 30%, #ff8a7a 0%, #f2392c 38%, #c81d13 75%, #9c140d 100%)",
                  opacity: printDisabled ? 0.55 : 1,
                  boxShadow: pressed
                    ? `inset 0 ${u(3)} ${u(6)} rgb(80 0 0 / 0.55)`
                    : `inset 0 ${u(-3)} ${u(5)} rgb(80 0 0 / 0.45), inset 0 ${u(2)} ${u(2)} rgb(255 200 190 / 0.7), 0 ${u(4)} ${u(6)} rgb(0 0 0 / 0.45)`,
                  transform: pressed ? `translateY(${u(2)}) scale(0.96)` : "none",
                  filter: pressed ? "brightness(0.92)" : "none",
                  textShadow: `0 ${u(1)} ${u(1)} rgb(100 0 0 / 0.6)`,
                }}
              >
                PRINT
              </span>
            </button>

            {/* brand badge */}
            <span
              aria-hidden={true}
              className="absolute bg-clip-text font-bold tracking-[-0.02em] text-transparent"
              style={{
                left: u(34),
                top: u(182),
                fontSize: u(18),
                backgroundImage:
                  "linear-gradient(180deg, #6b6b70 0%, #1c1c1f 42%, #000 50%, #0b0b0d 78%, #2a2a2e 100%)",
                filter: `drop-shadow(0 ${u(1)} 0 rgb(255 255 255 / 0.9)) drop-shadow(0 ${u(1)} ${u(1.5)} rgb(0 0 0 / 0.25))`,
              }}
            >
              skyrmo
            </span>
          </div>

          {/* the serrated cutter bar sitting just above the slot */}
          <div
            className="absolute z-20"
            style={{
              left: u(PAPER_X - 22),
              width: u(PAPER_W + 44),
              top: u(SLOT_Y - 12),
              height: u(7),
              background: "linear-gradient(180deg, #f4f5f7, #a9adb5 60%, #7c8089)",
              WebkitMask: ZIGZAG_BLADE,
              mask: ZIGZAG_BLADE,
              filter: `drop-shadow(0 ${u(1)} ${u(1)} rgb(0 0 0 / 0.35))`,
            }}
          />

          {/* status hint */}
          <motion.p
            aria-live="polite"
            initial={{ opacity: 0, y: 4, filter: "blur(4px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
            className="absolute inset-x-0 text-center text-[#6f6a60]"
            style={{ top: u(898), fontSize: u(13) }}
          >
            {hint}
          </motion.p>
        </div>
      </div>
    </MotionConfig>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Zigzag edges. A conic gradient of hard stops makes the teeth; the mask size decides their pitch.
 * ---------------------------------------------------------------------------------------------- */
const ZIGZAG_TOP =
  "conic-gradient(from 135deg at top, #0000, #000 1deg 89deg, #0000 90deg) 50% / calc(var(--u) * 12) 100%";
const ZIGZAG_BLADE =
  "conic-gradient(from 135deg at top, #0000, #000 1deg 89deg, #0000 90deg) 50% / calc(var(--u) * 6) 100%";
const ZIGZAG_BOTTOM =
  "conic-gradient(from -45deg at bottom, #0000, #000 1deg 89deg, #0000 90deg) 50% / calc(var(--u) * 12) 100%";

/** Fine paper grain, inlined as an SVG turbulence tile. */
const GRAIN = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 .5 0 0 0 0 .45 0 0 0 0 .4 0 0 0 .5 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`;

/* ---- the printed receipt ---- */

type PaperData = {
  store: string;
  address: string;
  items: ReceiptItem[];
  currency: string;
  total: number;
  tax: number;
  taxRate: number;
};

function Row({ l, r, strong }: { l: string; r: string; strong?: boolean }) {
  return (
    <div
      className={cn("flex justify-between gap-3", strong && "font-bold")}
      style={{ fontSize: u(strong ? 14 : 11.5) }}
    >
      <span className="truncate">{l}</span>
      <span className="shrink-0 tabular-nums">{r}</span>
    </div>
  );
}

function Rule() {
  return (
    <div
      className="border-t border-dashed border-[#2a2a2a]/50"
      style={{ margin: `${u(9)} 0` }}
    />
  );
}

/** All the receipts still attached to the printer, oldest (top) to newest (bottom). */
function Strip({ strip }: { strip: Receipt[] }) {
  return (
    <div
      style={{
        boxShadow: `0 ${u(10)} ${u(24)} ${u(-6)} rgb(40 35 25 / 0.35)`,
      }}
    >
      {strip.map((r, i) => (
        <Segment key={r.id} receipt={r} first={i === 0} />
      ))}
    </div>
  );
}

/** One receipt on the strip. Its height is revealed as the feed motor's progress goes 0 → 1. */
function Segment({ receipt, first }: { receipt: Receipt; first: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  // Kept stable across renders: the transform below re-evaluates on every render, so a fresh
  // `motionValue(0)` here would read 0 on any re-render (e.g. when the feed finishes) and
  // collapse the receipt back into the slot.
  const natural = useMotionValue(0);
  // Declared before the measuring effect so the transform is already subscribed when the first
  // measurement lands (matters when a half-printed strip is re-mounted as the torn-off copy).
  const height = useTransform(() => receipt.frac.get() * natural.get());

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    natural.set(el.offsetHeight);
    const ro = new ResizeObserver(() => natural.set(el.offsetHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [natural]);

  return (
    <motion.div className="relative overflow-hidden" style={{ height }}>
      <div ref={ref}>
        <Paper receipt={receipt} first={first} {...receipt.paper} />
      </div>
    </motion.div>
  );
}

/** The full, unrolled face of one receipt. */
function Paper({
  receipt,
  first,
  store,
  address,
  items,
  currency,
  total,
  tax,
  taxRate,
}: PaperData & { receipt: Receipt; first: boolean }) {
  const money = (n: number) =>
    `${currency}${n.toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
  // a deterministic barcode per order number, so it looks the same on every print
  const bars = Array.from(
    { length: 46 },
    (_, i) => ((receipt.order * (i + 7) * 31 + i * i) % 3) + 1,
  );

  return (
    <div
      className="relative font-mono text-[#262624]"
      style={{
        padding: `${u(22)} ${u(22)} ${u(30)}`,
        lineHeight: 1.55,
        background:
          "linear-gradient(90deg, #f1f0eb 0%, #fdfdfa 6%, #fdfdfa 94%, #eeede8 100%)",
      }}
    >
      <div style={{ opacity: 0.88, filter: "blur(0.15px)" }}>
        <div className="text-center">
          <div
            className="font-bold tracking-[0.08em] uppercase"
            style={{ fontSize: u(17) }}
          >
            {store}
          </div>
          <div style={{ fontSize: u(10.5) }}>{address}</div>
        </div>
        <Rule />
        <Row l={`Order #${String(receipt.order).padStart(4, "0")}`} r="" />
        <Row l={receipt.date} r="" />
        <Rule />
        {items.map((it, i) => (
          <Row
            key={`${i}:${it.name}`}
            l={`${it.qty} x ${it.name}`}
            r={it.label || money(it.qty * it.price)}
          />
        ))}
        <Rule />
        <Row l="Subtotal" r={money(total)} />
        <Row l={`Tax ${Math.round(taxRate * 100)}%`} r={money(tax)} />
        <div style={{ height: u(6) }} />
        <Row l="Total" r={money(total + tax)} strong />
        <Rule />
        <div
          className="flex items-stretch justify-center"
          style={{ height: u(46), gap: u(1.5), marginTop: u(6) }}
        >
          {bars.map((w, i) => (
            <span
              key={i}
              className="bg-[#262624]"
              style={{ width: u(w * 1.4), opacity: i % 5 === 0 ? 0.85 : 1 }}
            />
          ))}
        </div>
        <div
          className="text-center tracking-[0.3em]"
          style={{ fontSize: u(9.5), marginTop: u(4) }}
        >
          {String(receipt.order).padStart(4, "0")} 2026 1110
        </div>
        <div
          className="text-center font-bold tracking-[0.2em]"
          style={{ fontSize: u(12), marginTop: u(14) }}
        >
          THANK YOU
        </div>
      </div>
      {/* the first receipt sits in the printer's shadow where it leaves the slot */}
      {first && (
        <div
          className="pointer-events-none absolute inset-x-0 top-0"
          style={{
            height: u(26),
            background: "linear-gradient(180deg, rgb(0 0 0 / 0.07), transparent)",
          }}
        />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------------------------------------
 * Sound. Everything is synthesized with WebAudio: a motor whir made of a low AM-modulated sawtooth
 * plus filtered noise, a tiny click for the button, a soft two-note chime when a receipt finishes,
 * and a burst of high-passed noise for the tear.
 * ---------------------------------------------------------------------------------------------- */
let ctx: AudioContext | null = null;
const audio = () => (ctx ??= new AudioContext());

let out: GainNode | null = null;
let muted = false;
/** Master bus: everything routes through here so the mute toggle can silence it. */
const outNode = () => {
  const ac = audio();
  if (!out) {
    out = ac.createGain();
    out.gain.value = muted ? 0 : 1;
    out.connect(ac.destination);
  }
  return out;
};
const setMuted = (m: boolean) => {
  muted = m;
  if (out) out.gain.value = m ? 0 : 1;
};

type ToneOptions = {
  /** seconds from now */
  at?: number;
  type?: OscillatorType;
  /** glide to this frequency across the note */
  to?: number;
  gain?: number;
};

function tone(freq: number, dur: number, opts: ToneOptions = {}) {
  const ac = audio();
  const t = ac.currentTime + (opts.at ?? 0);
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(freq, t);
  if (opts.to) osc.frequency.exponentialRampToValueAtTime(opts.to, t + dur);
  g.gain.setValueAtTime(1e-4, t);
  g.gain.exponentialRampToValueAtTime(opts.gain ?? 0.15, t + 0.004);
  g.gain.exponentialRampToValueAtTime(1e-4, t + dur);
  osc.connect(g).connect(outNode());
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

type NoiseOptions = {
  at?: number;
  type?: BiquadFilterType;
  freq?: number;
  gain?: number;
};

function noise(dur: number, opts: NoiseOptions = {}) {
  const ac = audio();
  const t = ac.currentTime + (opts.at ?? 0);
  const buf = ac.createBuffer(1, Math.ceil(ac.sampleRate * dur), ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const src = ac.createBufferSource();
  src.buffer = buf;
  const filter = ac.createBiquadFilter();
  filter.type = opts.type ?? "lowpass";
  filter.frequency.value = opts.freq ?? 800;
  const g = ac.createGain();
  g.gain.setValueAtTime(opts.gain ?? 0.3, t);
  g.gain.exponentialRampToValueAtTime(1e-4, t + dur);
  src.connect(filter).connect(g).connect(outNode());
  src.start(t);
}

/**
 * Browsers only allow audio after a gesture, so nothing is synthesized until `unlock()` has been
 * called from one (a click, tap or key press). A share link that prints by itself therefore stays
 * quiet instead of tripping the browser's autoplay policy.
 */
let unlocked = false;

const sfx = {
  /** Call this from the first click / tap / key press. */
  unlock: () => {
    unlocked = true;
    void audio().resume();
  },

  /** Short mechanical click under the PRINT button. */
  button: () => {
    if (!unlocked) return;
    noise(0.02, { freq: 1300, type: "bandpass", gain: 0.6 });
    tone(230, 0.05, { gain: 0.08, to: 160 });
  },

  /** The feed motor. Returns a stop() that cuts the whir short when the print is paused. */
  feed: (dur: number) => {
    if (!unlocked) return () => {};
    const ac = audio();
    const t = ac.currentTime;

    // overall envelope: quick fade in, hold, quick fade out
    const env = ac.createGain();
    env.gain.setValueAtTime(1e-4, t);
    env.gain.exponentialRampToValueAtTime(0.06, t + 0.06);
    env.gain.setValueAtTime(0.06, t + Math.max(0.07, dur - 0.1));
    env.gain.exponentialRampToValueAtTime(1e-4, t + dur);
    env.connect(outNode());

    // stepper-motor buzz: a 34 Hz square wave chops the amplitude
    const am = ac.createGain();
    am.gain.value = 0.58;
    const lfo = ac.createOscillator();
    lfo.type = "square";
    lfo.frequency.value = 34;
    const lfoDepth = ac.createGain();
    lfoDepth.gain.value = 0.42; // 0.58 ± 0.42 → never fully silent
    lfo.connect(lfoDepth).connect(am.gain);
    am.connect(env);

    // the whir itself: a sawtooth that climbs slightly through a band-pass
    const whir = ac.createOscillator();
    whir.type = "sawtooth";
    whir.frequency.setValueAtTime(290, t);
    whir.frequency.linearRampToValueAtTime(320, t + dur);
    const band = ac.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = 1300;
    band.Q.value = 1.4;
    whir.connect(band).connect(am);

    // paper hiss: white noise through a high band-pass
    const buf = ac.createBuffer(
      1,
      Math.ceil(ac.sampleRate * dur),
      ac.sampleRate,
    );
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const src = ac.createBufferSource();
    src.buffer = buf;
    const hissFilter = ac.createBiquadFilter();
    hissFilter.type = "bandpass";
    hissFilter.frequency.value = 5200;
    hissFilter.Q.value = 0.8;
    const hissGain = ac.createGain();
    hissGain.gain.value = 0.35;
    src.connect(hissFilter).connect(hissGain).connect(am);

    for (const node of [lfo, whir, src]) {
      node.start(t);
      node.stop(t + dur + 0.05);
    }

    return () => {
      const now = ac.currentTime;
      env.gain.cancelScheduledValues(now);
      env.gain.setValueAtTime(Math.max(env.gain.value, 1e-4), now);
      env.gain.exponentialRampToValueAtTime(1e-4, now + 0.05);
    };
  },

  /** A soft two-note chime when the receipt has fully come out. */
  done: () => {
    if (!unlocked) return;
    tone(1568, 0.09, { gain: 0.03 });
    tone(2093, 0.14, { at: 0.08, gain: 0.025 });
  },

  /** The tear: a quick flurry of high-passed noise crackles. */
  rip: () => {
    if (!unlocked) return;
    for (let i = 0; i < 12; i++) {
      noise(0.018 + Math.random() * 0.02, {
        at: i * 0.02 + Math.random() * 0.01,
        freq: 2200 + Math.random() * 3000,
        type: "highpass",
        gain: 0.25 + Math.random() * 0.3,
      });
    }
  },

  /** A single snip, for when the paper gives way. */
  cut: () => {
    if (!unlocked) return;
    noise(0.04, { freq: 3000, type: "highpass", gain: 0.5 });
    tone(900, 0.04, { gain: 0.05 });
  },
};
