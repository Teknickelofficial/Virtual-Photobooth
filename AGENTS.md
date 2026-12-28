# Project notes

freecode reads this file before every change. Add anything it should always remember about this project.

## Stack & layout

- Vite + React 19 + TypeScript, Tailwind CSS v4 via `@tailwindcss/vite` (no `tailwind.config.js`; CSS entry is `src/index.css` with `@import "tailwindcss"`).
- shadcn-style structure is configured in `components.json` (style `new-york`, `rsc: false`):
  - UI components: `src/components/ui`
  - `cn` helper: `src/lib/utils.ts` (`clsx` + `tailwind-merge`)
  - Import alias: `@/*` -> `src/*` (set in both `tsconfig.json` and `vite.config.ts`)
- App entry: `src/App.tsx` renders `<Photobooth />` from `src/photobooth/Photobooth.tsx`; see `src/main.tsx`. The old Receipt Printer demo is kept at `src/components/ui/receipt-printer.tsx` (not mounted); its composer font (`src/composer-font.css`) is reused by the kiosk door sign.

## Receipt Printer component

- Source: 21st.dev "Receipt Printer" by Aakash Mehra (MIT), vendored at `src/components/ui/receipt-printer.tsx`.
- Runtime deps: `motion` (imported as `motion/react`) and `lucide-react`.
- Sizing: every dimension is a multiple of the `--u` custom property on the root element; keep using `u(n)` for any new geometry. Sounds are synthesized with WebAudio (no assets).
- Do not regress: `Segment` must keep `natural` as a stable `useMotionValue(0)` and declare `useTransform` BEFORE the measuring `useLayoutEffect`. The original used `motionValue(0)` created per render, which collapses the paper to height 0 on re-render (e.g. when printing finishes) with motion >= 12.4x because `useCombineMotionValues` no longer recomputes after subscribing.

### Message composer, share links & audio (added on top of the upstream component)

- Composer: state lives inside `ReceiptPrinter` (no new props). `rows: Row[]` (`{id,name,cost,qty}`, `cost` = line total as typed), initialised from `rowsFromItems(items)` plus one blank row. `meta` (`store,address,currency,taxRate`) defaults from props.
- Rules: Enter in an ITEM/COST field inserts a blank row below and focuses it; Backspace on an empty field deletes that row (never the last one) and focuses the previous row's COST. Focus is restored via `pendingFocus` + `useEffect([rows])` over an `inputs` Map keyed `${id}:name|cost`. Item names max 24 chars (`ITEM_MAX`), costs are free text max 12 chars (`COST_MAX`) — any characters are allowed. `costNumber` takes the first number in the text ("1,200" → 1200, "$5.50" → 5.5) for the totals; text with no number ("free") adds 0. `costLabel` returns the text as typed unless it is a plain number (then empty, so the receipt formats it with the shop currency as `money(qty*price)`). The receipt prints `item.label || money(...)`, totals/tax are rounded to 2 decimals (`round2` in `paperFor`), and `money` shows up to 2 decimals. Rows without a name are skipped; with none, PRINT and the share button are disabled (`printDisabled`).
- Printing: each `Receipt` stores its own `paper: PaperData` snapshot at print time (`printOne(snapshot?)`), so editing the form never rewrites printed paper. `Strip`/`Segment` take no `paper` prop. `printOneRef` always points at the latest `printOne` (the 160 ms press delay calls it).
- Composer visibility: `showComposer = strip.length === 0 && phase !== "printing" && !flying` (slides away while printing, returns after the strip flies off). Heading is an `<h2>`; font is `.font-composer` from `src/composer-font.css` (embedded "Chewy" WOFF2 data URI, Apache 2.0, works offline).
- Share link: `#r=<base64url(JSON)>`, payload `{s,a,c,t,i:[[name, costText, qty], ...]}` where `costText` is the cost as typed (`toBase64Url`/`fromBase64Url` are UTF-8 safe; `qty` is optional and older links load as 1; `cost` may also be a number in older links). Copy uses `navigator.clipboard.writeText`, falls back to a textarea + `execCommand("copy")`, and if that fails puts the URL in the address bar via `history.replaceState` and shows "Copy the link from the address bar". On load, `readShareUrl` fills rows+meta and auto-prints once after 900 ms through `printOneRef.current(shared)`.
- Audio is gated: `sfx.*` are no-ops until `sfx.unlock()` is called from a user gesture (`print`, `share`, `tear`). This keeps a shared link's auto-print silent instead of tripping the autoplay policy.
- Share button is the lucide `Link` icon, fixed at `right-4 bottom-16 z-40` (cream circle); toast at `right-4 bottom-[6.75rem] z-40`.

## Virtual Photobooth (main app)

- Files in `src/photobooth/`: `Photobooth.tsx` (orchestrator: hash routing, `AnimatePresence` scene shell, toast, sound toggle, global audio unlock, strip state), `Lobby.tsx` (scene 1: teal kiosk, curtain opens + zoom walk-in), `Booth.tsx` (scene 2: invite plaque + booth code, two live screens, red button, 4-photo shoot), `Dispense.tsx` (scene 3: strip feeds out of the brass slot via animated `clip-path`), `Customize.tsx` (scene 4: palette, brush, stickers, RESET, DONE & SHARE), `Ready.tsx` (scene 5: plaque with strip, SHARE PHOTO, DOWNLOAD, gallery, start over / retake), `cameras.ts`, `strip.ts`, `sound.ts`, `ui.tsx`, `photobooth.css`, `photobooth-fonts.css`.
- Styles: all hand-painted with CSS gradients (no image assets). Fonts: `Plaque` (Cinzel) and `Label` (Barlow Condensed) are embedded as WOFF2 data URIs in `photobooth-fonts.css`; strip canvas text uses those family names via `spacedText` in `strip.ts` (avoid `ctx.letterSpacing`). Kiosk internals use `cqw` units inside `.pb-kiosk` (`container-type: size`).
- Routing: `#/` lobby, `#/booth`, `#/dispense`, `#/customize`, `#/ready` (optional `?img=<base64url JPEG>` for shared strips). Scene changes use `history.pushState`; `hashchange`/`popstate` are synced back into state (`routeRef` holds the current route). Prerequisites are enforced by the `visible` memo + an effect that `replaceState`s invalid hashes to `#/booth` (or `#/customize` when a strip exists). Finished strips live only in memory (`base` canvas, `local = {canvas, jpeg}`); the URL never carries the strip except in an explicit share link.
- Cameras (`cameras.ts`): `useCameraFeeds(true)` opens real `videoinput` devices (two → "Live", one → shared on both screens, none/denied → two animated canvas demo feeds + notice + retry). Screens (`FeedView`, 30 fps rAF) and captures use the same `slot.draw(ctx, dx, dy, dw, dh, mirror=true)` cover-crop. Cross-device/cross-tab partner streaming is NOT implemented; the booth code is display + copy only.
- Strip (`strip.ts`): 1200×2542 units, 4 photos of 1080×540 (`captureComposite`: left camera = left half, right camera = right half, edge to edge, one shared light wash), rendered by `renderBaseStrip(photos)` after `document.fonts.ready`. Annotations `{strokes:{color,size,pts}[], stickers:{kind,x,y,size,rot}[]}` in strip units; brush paints only where `isOnPaper(x,y)` (not on photo cells, jumps split into new strokes via midpoint check); stickers (star, heart, camera, smile, crown, sparkle) are placed on pointerdown and dragged while held. `renderFinishedStrip` / `stripToJpegDataUrl(canvas, 720, 0.82)` build the export.
- Shoot pacing in `Booth.tsx`: 4 rounds × (700 ms settle, 5→1 countdown at 1 s ticks, `sfx.shutter`, flash, capture, 520 ms) then `sfx.chime`, 1250 ms, then `onComplete`. A whole session takes ~27 s — longer than one `check_preview` call allows (~30 s total), so verify the later scenes with shortened timings and restore them afterwards.
- Audio (`sound.ts`): WebAudio synth only; everything is a no-op until `sfx.unlock()` (global `pointerdown`/`keydown` listener in `Photobooth.tsx`). Mute is persisted in `localStorage` key `vpb.muted`.
- Ready (`Ready.tsx`): SHARE PHOTO uses `navigator.share({files})` when `canShare({files})`, else copies `origin+pathname+search+#/ready?img=<base64url(jpeg)>`; DOWNLOAD saves PNG via `canvas.toBlob` (JPEG data URL for shared/gallery images). Gallery = up to 6 JPEG data URLs in `localStorage` key `vpb.gallery.v1` (`loadGallery`/`saveToGallery`, newest first); `saved` controls the "Saved to your virtual gallery" note.
- Transition shell: `AnimatePresence custom={dir}` with scale/blur/opacity variants (opacity only under reduced motion); `go()` plays `sfx.whoosh()`.

## Checks

- `npm run build` runs `tsc --noEmit && vite build`. Type-check and production build pass.
- Photobooth preview-verified (desktop, 1365×860): lobby kiosk (curtain closed, call-out + arrow visible, "STEP RIGHT IN" plaque on top), click → booth with invite plaque, generated `BOOTH-####` code, COPY CODE toast, two labelled demo-feed screens with animated sitters, red button; full shoot (plaque swaps to "PHOTO n OF 4", countdown digits + ring, minis, PRINTING YOUR STRIP…) → dispenser scene with the strip feeding out of the slot (header + first composite photo visible mid-print).
- Photobooth NOT browser-verified: scenes 4 (`Customize`) and 5 (`Ready`) visuals, pointer painting/dragging (tool has no drag), real camera feeds (no camera in the headless browser), audio output, phone viewport, shared-link round trip. Verified there by type-check, build and source review only.
- Receipt Printer (old demo, not mounted):
- Preview-verified (desktop + phone viewport): print, multi-receipt strip, sound toggle, keyboard tear-off, composer typing, Enter adds a row, Backspace on an empty field deletes a row, single remaining blank row disables PRINT + share ("Fill in an item to print"), share button shows the copied toast, opening a `#r=...` link (old 2-tuple and new 3-tuple payloads) auto-prints the shared receipt with quantities intact.
- Costs with non-numeric text verified: "free", "$5.50", "1,200" print as typed on the receipt, totals add the numbers (`free` adds 0), and such costs survive share links ("free", "$12.50", "2 x Muffin $1,200" printed from a `#r=` link); legacy numeric share links still print.
- Not verifiable with the browser check tool: pointer-drag tear-off and actual audio output (tool has no drag/hover and no audio capture).
