/**
 * PhotoboothEngine — the persistent WebGL stage behind the accessible React overlays.
 *
 * It renders six PBR sets (lobby, booth invite, booth interior, dispenser, customise table and
 * ready plaque) with procedural normal/roughness/AO maps, clearcoat, real planar reflections,
 * soft directional shadows, baked contact shadows, GTAO (high tier), thresholded bloom, radial
 * camera-velocity motion blur and ACES filmic tone mapping. Screens and paper strips are live
 * canvas textures. World-space anchor boxes are projected to CSS pixels so HTML controls sit
 * exactly on their 3D counterparts at every viewport size.
 */
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { GTAOPass } from "three/examples/jsm/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { createMaterialLibrary, type MaterialLibrary } from "./materials";
import { disposeObject } from "./geometry";
import {
  CLEAN_LAYER,
  makeBlankStripCanvas,
  type CameraAnim,
  type Quality,
  type StageSet,
} from "./sets/common";
import { buildLobby } from "./sets/lobby";
import { buildBoothInterior, buildBoothInvite } from "./sets/booth";
import { buildDispense } from "./sets/dispense";
import { buildCustomize } from "./sets/customize";
import { buildReady } from "./sets/ready";
import type { FeedSlot, CameraFeeds } from "../photobooth/cameras";

export type StageScene = "lobby" | "booth" | "dispense" | "customize" | "ready";
export type BoothMode = "invite" | "interior";
export type StageQuality = Quality;
export type AnchorRect = { x: number; y: number; w: number; h: number };
export type Anchors = Record<string, AnchorRect>;

type SetKey = "lobby" | "boothInvite" | "boothInterior" | "dispense" | "customize" | "ready";

export type EngineOptions = {
  container: HTMLElement;
  scene: StageScene;
  boothMode: BoothMode;
  reducedMotion: boolean;
  onAnchors?: (anchors: Anchors) => void;
  onQuality?: (quality: StageQuality) => void;
  onFailure?: (message: string) => void;
};

const MOTION_BLUR_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uStrength: { value: 0 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uStrength;
    uniform vec2 uCenter;
    varying vec2 vUv;
    void main() {
      vec2 dir = vUv - uCenter;
      vec3 sum = vec3(0.0);
      const int TAPS = 9;
      float total = 0.0;
      for (int i = 0; i < TAPS; i++) {
        float f = float(i) / float(TAPS - 1);
        float w = 1.0 - f * 0.72;
        // Radial (zoom) blur while the camera dollies/walks into the booth, plus a small
        // lateral smear that follows the camera's horizontal travel direction.
        vec2 uv = vUv + dir * f * uStrength * 0.085 + vec2(uStrength * 0.004 * f, 0.0);
        sum += texture2D(tDiffuse, uv).rgb * w;
        total += w;
      }
      gl_FragColor = vec4(sum / total, 1.0);
    }
  `,
};

function detectQuality(): StageQuality {
  try {
    const params = new URLSearchParams(window.location.search);
    const forced = params.get("quality");
    if (forced === "high" || forced === "medium" || forced === "low") return forced;
  } catch {
    /* ignore */
  }
  const nav = navigator as Navigator & { deviceMemory?: number };
  const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
  const narrow = Math.min(window.innerWidth, window.innerHeight) < 700;
  const weak = (nav.hardwareConcurrency ?? 8) <= 4 || (nav.deviceMemory ?? 8) <= 4;
  if (coarse || narrow || weak) return "medium";
  return "high";
}

export class PhotoboothEngine {
  private readonly container: HTMLElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly mats: MaterialLibrary;
  private readonly sets: Record<SetKey, StageSet>;
  private readonly composer: EffectComposer;
  private readonly gtao: GTAOPass | null;
  private readonly bloom: UnrealBloomPass;
  private readonly blur: ShaderPass;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly stripTexture: THREE.CanvasTexture;
  private readonly stripScratch: HTMLCanvasElement;
  private readonly feedTextures: THREE.CanvasTexture[];
  private readonly feedScratches: HTMLCanvasElement[];
  private readonly feedDisplays: { mat: THREE.MeshBasicMaterial; standby: THREE.Texture | null }[] = [];
  private readonly resizeObserver: ResizeObserver;
  private readonly reducedMotion: boolean;
  private readonly onAnchors?: (anchors: Anchors) => void;
  private readonly onFailure?: (message: string) => void;

  private readonly canvas: HTMLCanvasElement;
  private quality: StageQuality;
  private sceneName: StageScene;
  private boothMode: BoothMode;
  private activeKey!: SetKey;
  private width = 1;
  private height = 1;
  private dpr = 1;
  private raf = 0;
  private lastTime = 0;
  private time = 0;
  private disposed = false;

  private feeds: FeedSlot[] | null = null;

  private anim: CameraAnim = { lobbyEnter: 0, boothIntro: 0 };
  private lobbyPlaying = false;
  private lobbyDuration = 1.45;
  private lobbyComplete: (() => void) | null = null;

  private lastCamPos = new THREE.Vector3();
  private lastCamTarget = new THREE.Vector3();
  private firstFrame = true;
  private blurValue = 0;
  private lastAnchors: Anchors = {};
  private forceAnchors = true;
  private warnedFeed = false;
  private contextLost = false;

  constructor(opts: EngineOptions) {
    this.container = opts.container;
    this.sceneName = opts.scene;
    this.boothMode = opts.boothMode;
    this.reducedMotion = opts.reducedMotion;
    this.onAnchors = opts.onAnchors;
    this.onFailure = opts.onFailure;
    this.quality = opts.reducedMotion ? "low" : detectQuality();
    opts.onQuality?.(this.quality);

    // Renderer (may throw when WebGL is unavailable — Stage catches this and shows its fallback)
    this.renderer = new THREE.WebGLRenderer({
      antialias: this.quality !== "low",
      powerPreference: "high-performance",
      alpha: false,
      stencil: false,
    });
    this.canvas = this.renderer.domElement;
    this.canvas.style.cssText =
      "position:absolute;inset:0;width:100%;height:100%;display:block;outline:none;";
    this.canvas.setAttribute("aria-hidden", "true");
    this.canvas.addEventListener("webglcontextlost", this.handleContextLost, false);
    this.container.appendChild(this.canvas);

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.VSMShadowMap;
    this.renderer.setClearColor(new THREE.Color("#0c1210"), 1);

    this.scene.background = new THREE.Color("#0c1210");
    this.camera = new THREE.PerspectiveCamera(34, 1.6, 0.1, 80);

    // Image-based lighting built from Three's procedural room (no network requests)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.035);
    this.scene.environment = this.envRT.texture;
    this.scene.environmentIntensity = 0.58;
    pmrem.dispose();

    // Every surface material is generated once from seeded procedural noise
    this.mats = createMaterialLibrary();
    const ctx = { mats: this.mats, quality: this.quality };
    this.sets = {
      lobby: buildLobby(ctx),
      boothInvite: buildBoothInvite(ctx),
      boothInterior: buildBoothInterior(ctx),
      dispense: buildDispense(ctx),
      customize: buildCustomize(ctx),
      ready: buildReady(ctx),
    };
    (Object.keys(this.sets) as SetKey[]).forEach((key) => {
      const set = this.sets[key];
      set.group.visible = false;
      this.scene.add(set.group);
    });

    // Shared strip canvas texture (dispenser, customiser and ready plaque all use the same paper)
    this.stripScratch = document.createElement("canvas");
    this.stripScratch.width = 600;
    this.stripScratch.height = 1800;
    this.stripScratch.getContext("2d")?.drawImage(makeBlankStripCanvas(), 0, 0, 600, 1800);
    this.stripTexture = new THREE.CanvasTexture(this.stripScratch);
    this.stripTexture.colorSpace = THREE.SRGBColorSpace;
    this.stripTexture.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    this.stripTexture.needsUpdate = true;
    for (const key of ["dispense", "customize", "ready"] as const) {
      this.sets[key].setStripTexture?.(this.stripTexture);
    }

    // Live screen feed textures for the booth interior
    const blankFeed = () => {
      const c = document.createElement("canvas");
      c.width = 640;
      c.height = 360;
      const g = c.getContext("2d");
      if (g) {
        g.fillStyle = "#0f1b1b";
        g.fillRect(0, 0, 640, 360);
      }
      return c;
    };
    this.feedScratches = [0, 1, 2, 3].map(() => blankFeed());
    this.feedTextures = this.feedScratches.map((c) => {
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
      return tex;
    });
    // Collect the four booth screens in seat order so texture i always feeds screen i.
    const displays: { mesh: THREE.Mesh; idx: number }[] = [];
    this.sets.boothInterior.group.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      const idx = mesh.userData?.feedIndex;
      if (typeof idx === "number" && idx >= 0 && idx < 4 && mesh instanceof THREE.Mesh) {
        displays.push({ mesh, idx });
      }
    });
    displays.sort((a, b) => a.idx - b.idx);
    this.feedDisplays.length = 0;
    for (const { mesh, idx } of displays) {
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map = this.feedTextures[idx];
      mat.needsUpdate = true;
      this.feedDisplays[idx] = {
        mat,
        standby: (mesh.userData.standby as THREE.Texture | undefined) ?? null,
      };
    }

    // Post-processing: render → GTAO (high tier) → thresholded bloom → motion blur → ACES output
    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));

    if (this.quality === "high") {
      const gtao = new GTAOPass(this.scene, this.camera, 1, 1);
      gtao.output = GTAOPass.OUTPUT.Default;
      gtao.blendIntensity = 0.82;
      gtao.updateGtaoMaterial({
        radius: 0.32,
        distanceExponent: 1.4,
        thickness: 1.1,
        scale: 1.1,
        samples: 12,
        distanceFallOff: 0.9,
      });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, radiusExponent: 1.5, rings: 2, samples: 12 });
      this.gtao = gtao;
      this.composer.addPass(gtao);
    } else {
      this.gtao = null;
    }

    // Bloom is reserved for HDR emissive props (lamps, indicator jewels, glowing signs): the
    // threshold sits at 1.0, the ceiling of unlit colours/textures, so paper, photos and screens
    // can never be picked up by it. Screens and strips additionally skip the composer entirely
    // (clean pass in renderCleanPass below).
    this.bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), this.quality === "low" ? 0.16 : 0.26, 0.5, 1.0);
    this.composer.addPass(this.bloom);

    this.blur = new ShaderPass(MOTION_BLUR_SHADER);
    this.blur.enabled = !this.reducedMotion;
    this.composer.addPass(this.blur);

    this.composer.addPass(new OutputPass());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(this.container);
    window.addEventListener("resize", this.resize, { passive: true });

    this.resize();
    this.setScene(opts.scene, opts.boothMode);

    this.lastTime = performance.now();
    this.raf = requestAnimationFrame(this.frame);
  }

  /* ------------------------------------------------------------------------------------------------
   * Public controls
   * ---------------------------------------------------------------------------------------------- */

  getQuality(): StageQuality {
    return this.quality;
  }

  setScene(scene: StageScene, boothMode: BoothMode = this.boothMode) {
    const nextMode = scene === "booth" ? boothMode : "invite";
    const key: SetKey =
      scene === "booth" ? (nextMode === "interior" ? "boothInterior" : "boothInvite") : scene;
    const reenteredInterior = key === "boothInterior" && (this.activeKey !== key || this.sceneName !== scene);
    this.sceneName = scene;
    this.boothMode = nextMode;
    this.activeKey = key;
    (Object.keys(this.sets) as SetKey[]).forEach((k) => {
      this.sets[k].group.visible = k === key;
    });
    if (scene === "lobby") {
      // reset the entrance when arriving back at the lobby
      if (this.anim.lobbyEnter >= 1) this.anim.lobbyEnter = 0;
      this.lobbyPlaying = false;
      this.lobbyComplete = null;
    } else {
      this.anim.lobbyEnter = 0;
    }
    if (key === "boothInterior") {
      if (reenteredInterior) this.anim.boothIntro = this.reducedMotion ? 0 : 1;
    } else {
      this.anim.boothIntro = 0;
    }
    if (key === "dispense") this.sets.dispense.setPrintProgress?.(0, this.time);
    this.firstFrame = true;
    this.forceAnchors = true;
  }

  setBoothMode(mode: BoothMode) {
    if (this.sceneName !== "booth") return;
    this.setScene("booth", mode);
  }

  /** Walk the camera through the lobby curtain; `done` fires when the doorway is reached. */
  playLobbyEnter(durationMs: number, done: () => void) {
    if (this.reducedMotion) {
      this.anim.lobbyEnter = 1;
      this.lobbyComplete = done;
      this.lobbyPlaying = true;
      this.lobbyDuration = 0.12;
      return;
    }
    this.anim.lobbyEnter = 0;
    this.lobbyPlaying = true;
    this.lobbyComplete = done;
    this.lobbyDuration = Math.max(0.4, durationMs / 1000);
  }

  setFeeds(feeds: FeedSlot[] | null) {
    this.feeds = feeds && feeds.length ? feeds.slice(0, 4) : null;
    // the booth camera wall re-lays out for 1 (full), 2–3 (side by side) or 4 (2×2) feeds
    this.sets.boothInterior.setFeedLayout?.(this.feeds ? this.feeds.length : 0);
    if (!this.feeds) {
      this.feedDisplays.forEach((d) => {
        if (d && d.standby) {
          d.mat.map = d.standby;
          d.mat.needsUpdate = true;
        }
      });
    } else {
      // restore live textures if we were showing standby cards
      this.feedDisplays.forEach((d, i) => {
        const tex = this.feedTextures[i];
        if (d && tex && d.mat.map !== tex) {
          d.mat.map = tex;
          d.mat.needsUpdate = true;
        }
      });
    }
  }

  /** Set the live strip shown on the dispenser / customising table / ready plaque. */
  setStripCanvas(canvas: HTMLCanvasElement | null) {
    let source: HTMLCanvasElement = canvas ?? makeBlankStripCanvas();
    if (!canvas) {
      // keep the blank scratch buffer
      source = makeBlankStripCanvas();
    }
    const ctx = this.stripScratch.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, this.stripScratch.width, this.stripScratch.height);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(source, 0, 0, this.stripScratch.width, this.stripScratch.height);
    this.stripTexture.needsUpdate = true;
  }

  setPrintProgress(progress: number) {
    this.sets.dispense.setPrintProgress?.(progress, this.time);
  }

  setActiveTool(tool: "brush" | "sticker") {
    this.sets.customize.setActiveTool?.(tool);
  }

  /** Ready plaque: compact mode centres the strip and hides the right-hand control column. */
  setReadyCompact(compact: boolean) {
    this.sets.ready.setCompact?.(compact);
    this.forceAnchors = true;
  }

  pressButton() {
    this.sets.boothInterior.pressButton?.();
  }

  /* ------------------------------------------------------------------------------------------------
   * Frame loop
   * ---------------------------------------------------------------------------------------------- */

  private handleContextLost = (e: Event) => {
    e.preventDefault();
    this.contextLost = true;
    this.onFailure?.("The 3D view lost its graphics context. Reload to try again.");
  };

  private resize = () => {
    if (this.disposed) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    const maxDpr = this.quality === "high" ? 2 : this.quality === "medium" ? 1.5 : 1;
    const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.composer.setPixelRatio(dpr);
    this.composer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.forceAnchors = true;
  };

  private frame = (now: number) => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    if (this.contextLost) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;
    this.time += dt;

    // Lobby walk-in
    if (this.lobbyPlaying) {
      this.anim.lobbyEnter = Math.min(1, this.anim.lobbyEnter + dt / this.lobbyDuration);
      if (this.anim.lobbyEnter >= 1) {
        this.lobbyPlaying = false;
        const cb = this.lobbyComplete;
        this.lobbyComplete = null;
        cb?.();
      }
    }
    // Booth intro pull-back: starts close on the two screens and settles on the full interior
    if (this.anim.boothIntro > 0) {
      const speed = this.reducedMotion ? 8 : 1;
      this.anim.boothIntro = Math.max(0, this.anim.boothIntro - dt * speed);
    }

    const set = this.sets[this.activeKey];
    set.update?.(this.time, dt);

    // Camera
    const spec = set.camera(this.width / this.height, this.anim);
    const target = new THREE.Vector3(...spec.target);
    this.camera.fov = spec.fov;
    this.camera.near = spec.near ?? 0.1;
    this.camera.far = spec.far ?? 80;
    this.camera.position.set(...spec.position);
    this.camera.lookAt(target);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld(true);

    // Camera-velocity blur (zero while settled, ramps up during dolly moves)
    const moved = this.camera.position.distanceTo(this.lastCamPos) + target.distanceTo(this.lastCamTarget);
    const targetBlur = this.firstFrame || this.reducedMotion ? 0 : Math.min(0.85, moved * 9.0);
    this.blurValue += (targetBlur - this.blurValue) * Math.min(1, dt * 10);
    if (this.blurValue < 0.002) this.blurValue = 0;
    (this.blur.uniforms.uStrength as { value: number }).value = this.blurValue;
    this.lastCamPos.copy(this.camera.position);
    this.lastCamTarget.copy(target);
    this.firstFrame = false;

    // Live screen feeds
    if (this.activeKey === "boothInterior" && this.feeds) {
      for (let i = 0; i < this.feeds.length && i < 4; i++) {
        const slot = this.feeds[i];
        const scratch = this.feedScratches[i];
        const ctx = scratch.getContext("2d");
        if (slot && ctx) {
          try {
            slot.draw(ctx, 0, 0, scratch.width, scratch.height, true);
          } catch (err) {
            if (!this.warnedFeed) {
              this.warnedFeed = true;
              console.warn("Feed draw failed", err);
            }
          }
          this.feedTextures[i].needsUpdate = true;
        }
      }
    }

    // Render
    try {
      if (this.quality === "low" || this.gtao === null) {
        // Low tier keeps the bloom + ACES pipeline but skips GTAO; normal composer render still
        // runs so the look is consistent between quality tiers.
        this.composer.render(dt);
      } else {
        this.composer.render(dt);
      }
      // Clean pass: screens and strips are drawn straight to the canvas after the post-processed
      // frame, so bloom, GTAO, motion blur and tone mapping never touch their pixels.
      this.renderCleanPass();
    } catch (err) {
      console.error("Stage render failed", err);
      this.contextLost = true;
      this.onFailure?.("The 3D view hit a rendering problem. Reload to try again.");
      return;
    }

    this.publishAnchors(set);
  };

  /**
   * Draws the objects on CLEAN_LAYER (camera feeds, unlit strip surfaces) directly to the default
   * framebuffer after the composer's OutputPass. Tone mapping is switched off for this pass, so
   * these surfaces show their exact sRGB texture pixels unbloomed and untouched by any post
   * effect. A depth-only prepass of the regular scene (layer 0) runs first so geometry in front
   * of a clean surface (the dispenser slot lip, the plaque frame…) still occludes it.
   */
  private renderCleanPass() {
    const renderer = this.renderer;
    const background = this.scene.background;
    const toneMapping = renderer.toneMapping;
    const shadowAutoUpdate = renderer.shadowMap.autoUpdate;
    this.scene.background = null;
    renderer.shadowMap.autoUpdate = false;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;
    renderer.setRenderTarget(null);
    // 1) depth prepass of layer 0 with colour writes masked out (the composer's pixels stay)
    const masked: THREE.Material[] = [];
    this.scene.traverse((obj) => {
      const mat = (obj as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!mat) return;
      for (const m of Array.isArray(mat) ? mat : [mat]) {
        if (m.colorWrite) {
          m.colorWrite = false;
          masked.push(m);
        }
      }
    });
    renderer.clearDepth();
    this.camera.layers.set(0);
    renderer.render(this.scene, this.camera);
    for (const m of masked) m.colorWrite = true;
    // 2) clean surfaces over the composer output, depth-tested against the scene prepass
    this.camera.layers.set(CLEAN_LAYER);
    renderer.render(this.scene, this.camera);
    this.camera.layers.set(0);
    renderer.autoClear = true;
    renderer.toneMapping = toneMapping;
    renderer.shadowMap.autoUpdate = shadowAutoUpdate;
    this.scene.background = background;
  }

  private publishAnchors(set: StageSet) {
    if (!this.onAnchors) return;
    const W = this.width;
    const H = this.height;
    const next: Anchors = {};
    const v = new THREE.Vector3();
    for (const [name, b] of Object.entries(set.anchors)) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i < 8; i++) {
        v.set(
          i & 1 ? b.max.x : b.min.x,
          i & 2 ? b.max.y : b.min.y,
          i & 4 ? b.max.z : b.min.z,
        );
        v.project(this.camera);
        const x = (v.x * 0.5 + 0.5) * W;
        const y = (-v.y * 0.5 + 0.5) * H;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      next[name] = {
        x: Math.round(minX * 10) / 10,
        y: Math.round(minY * 10) / 10,
        w: Math.round((maxX - minX) * 10) / 10,
        h: Math.round((maxY - minY) * 10) / 10,
      };
    }
    if (!this.forceAnchors) {
      const prevKeys = Object.keys(this.lastAnchors);
      const nextKeys = Object.keys(next);
      if (prevKeys.length === nextKeys.length) {
        let same = true;
        for (const k of nextKeys) {
          const a = this.lastAnchors[k];
          const b = next[k];
          if (!a || Math.abs(a.x - b.x) > 0.8 || Math.abs(a.y - b.y) > 0.8 || Math.abs(a.w - b.w) > 0.8 || Math.abs(a.h - b.h) > 0.8) {
            same = false;
            break;
          }
        }
        if (same) return;
      }
    }
    this.forceAnchors = false;
    this.lastAnchors = next;
    this.onAnchors(next);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    window.removeEventListener("resize", this.resize);
    this.canvas.removeEventListener("webglcontextlost", this.handleContextLost, false);
    for (const key of Object.keys(this.sets) as SetKey[]) {
      const set = this.sets[key];
      this.scene.remove(set.group);
      disposeObject(set.group);
    }
    this.stripTexture.dispose();
    this.feedTextures.forEach((t) => t.dispose());
    this.envRT.dispose();
    this.gtao?.dispose?.();
    this.bloom.dispose?.();
    this.composer.dispose?.();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.canvas.remove();
  }
}

export type { CameraFeeds };
