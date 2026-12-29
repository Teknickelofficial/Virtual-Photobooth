import * as THREE from "three";
import { generateMaps, physicalFromMaps } from "./procedural";

export type MaterialLibrary = ReturnType<typeof createMaterialLibrary>;

/**
 * Build every shared material once. Recipes are deterministic, so the booth looks the same on
 * every device and every rebuild.
 */
export function createMaterialLibrary() {
  const tealMaps = generateMaps({
    size: 256,
    seed: 11,
    colorA: "#2d655f",
    colorB: "#3f8078",
    wearColor: "#5c9a90",
    fx: 4,
    fy: 5,
    octaves: 4,
    normalStrength: 1.4,
    roughLo: 0.5,
    roughHi: 0.78,
    clearcoat: 0.32,
    clearcoatRoughness: 0.42,
    repeat: [2, 2],
  });
  const teal = physicalFromMaps(tealMaps, {
    clearcoat: 0.32,
    clearcoatRoughness: 0.38,
    envMapIntensity: 0.7,
  });

  const brassMaps = generateMaps({
    size: 256,
    seed: 23,
    colorA: "#8f6f35",
    colorB: "#d2b066",
    wearColor: "#f3dfa6",
    fx: 90,
    fy: 3,
    octaves: 3,
    gain: 0.5,
    normalStrength: 0.55,
    roughLo: 0.24,
    roughHi: 0.42,
    repeat: [1, 1],
  });
  const brass = physicalFromMaps(brassMaps, {
    metalness: 1,
    clearcoat: 0.28,
    clearcoatRoughness: 0.24,
    clearcoatNormalScale: new THREE.Vector2(0.25, 0.25),
    envMapIntensity: 1.25,
    normalScale: new THREE.Vector2(0.35, 0.35),
  });

  const enamelMaps = generateMaps({
    size: 256,
    seed: 41,
    colorA: "#0d0c0a",
    colorB: "#24201a",
    wearColor: "#3c3428",
    fx: 5,
    fy: 5,
    octaves: 3,
    normalStrength: 0.7,
    roughLo: 0.08,
    roughHi: 0.24,
    repeat: [1, 1],
  });
  const enamel = physicalFromMaps(enamelMaps, {
    clearcoat: 1,
    clearcoatRoughness: 0.06,
    envMapIntensity: 1.1,
    normalScale: new THREE.Vector2(0.35, 0.35),
  });

  const velvetMaps = generateMaps({
    size: 256,
    seed: 53,
    colorA: "#4b070a",
    colorB: "#a51b1b",
    wearColor: "#d2463a",
    fx: 54,
    fy: 3,
    octaves: 4,
    normalStrength: 2.4,
    roughLo: 0.62,
    roughHi: 0.94,
    repeat: [1.5, 1.2],
  });
  const velvet = physicalFromMaps(velvetMaps, {
    roughness: 1,
    sheen: 1,
    sheenColor: new THREE.Color("#ff7562"),
    sheenRoughness: 0.42,
    side: THREE.DoubleSide,
    envMapIntensity: 0.55,
  });

  const creamMaps = generateMaps({
    size: 256,
    seed: 67,
    colorA: "#d8c193",
    colorB: "#efe1c0",
    wearColor: "#f8ecd2",
    fx: 5,
    fy: 5,
    octaves: 4,
    normalStrength: 0.9,
    roughLo: 0.55,
    roughHi: 0.82,
    repeat: [2, 2],
  });
  const cream = physicalFromMaps(creamMaps, {
    clearcoat: 0.15,
    clearcoatRoughness: 0.5,
  });

  const floorMaps = generateMaps({
    size: 256,
    seed: 73,
    colorA: "#d6ccba",
    colorB: "#ebe3d5",
    wearColor: "#f6f0e5",
    fx: 3,
    fy: 3,
    octaves: 4,
    normalStrength: 0.55,
    roughLo: 0.2,
    roughHi: 0.44,
    repeat: [5, 5],
  });
  const floor = physicalFromMaps(floorMaps, {
    clearcoat: 0.55,
    clearcoatRoughness: 0.2,
  });

  const tableMaps = generateMaps({
    size: 256,
    seed: 89,
    colorA: "#dcc9a4",
    colorB: "#f2e6ce",
    wearColor: "#fbf4e6",
    fx: 4,
    fy: 7,
    octaves: 4,
    normalStrength: 0.6,
    roughLo: 0.18,
    roughHi: 0.36,
    repeat: [3, 2],
  });
  const table = physicalFromMaps(tableMaps, {
    clearcoat: 0.85,
    clearcoatRoughness: 0.12,
    envMapIntensity: 0.75,
  });

  const woodMaps = generateMaps({
    size: 256,
    seed: 97,
    colorA: "#4d2612",
    colorB: "#9c5729",
    wearColor: "#c58049",
    fx: 26,
    fy: 2,
    octaves: 4,
    normalStrength: 1.9,
    roughLo: 0.26,
    roughHi: 0.52,
    repeat: [1, 2],
  });
  const wood = physicalFromMaps(woodMaps, {
    clearcoat: 0.62,
    clearcoatRoughness: 0.2,
    envMapIntensity: 0.7,
  });

  const paperMaps = generateMaps({
    size: 256,
    seed: 103,
    colorA: "#e2dccd",
    colorB: "#fffdf6",
    wearColor: "#ffffff",
    fx: 18,
    fy: 18,
    octaves: 3,
    normalStrength: 0.8,
    roughLo: 0.72,
    roughHi: 0.95,
    repeat: [1, 1],
  });
  const paper = physicalFromMaps(paperMaps, {
    roughness: 1,
    envMapIntensity: 0.35,
  });

  const matMaps = generateMaps({
    size: 256,
    seed: 109,
    colorA: "#b7a88d",
    colorB: "#d8cbb3",
    wearColor: "#e8decc",
    fx: 22,
    fy: 30,
    octaves: 3,
    normalStrength: 1.8,
    roughLo: 0.74,
    roughHi: 0.98,
    repeat: [3, 3],
  });
  const mat = physicalFromMaps(matMaps, {
    roughness: 1,
    envMapIntensity: 0.3,
  });

  const redButton = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#c51612"),
    roughness: 0.16,
    metalness: 0.05,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    emissive: new THREE.Color("#430303"),
    emissiveIntensity: 0.45,
    envMapIntensity: 1.2,
  });

  const lamp = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#fff4d4"),
    emissive: new THREE.Color("#ffd58a"),
    emissiveIntensity: 2.7,
    roughness: 0.5,
  });

  const warmGlow = new THREE.MeshBasicMaterial({
    color: new THREE.Color("#ffd69a"),
    toneMapped: true,
  });

  const cherry = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#6a3217"),
    roughness: 0.3,
    clearcoat: 0.72,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.7,
  });

  const cavity = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#1a110c"),
    roughness: 0.82,
    metalness: 0.1,
  });

  const brassDark = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#6e5228"),
    metalness: 1,
    roughness: 0.42,
    clearcoat: 0.2,
    envMapIntensity: 1.05,
  });

  const ceramic = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#f3ead8"),
    roughness: 0.26,
    clearcoat: 0.9,
    clearcoatRoughness: 0.12,
    envMapIntensity: 0.8,
  });

  const stickerTray = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#b68a3c"),
    metalness: 0.92,
    roughness: 0.38,
    clearcoat: 0.4,
    clearcoatRoughness: 0.3,
    envMapIntensity: 1.1,
  });

  const sole = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#17110d"),
    roughness: 0.32,
    clearcoat: 0.6,
    clearcoatRoughness: 0.2,
  });

  const screenDark = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#060909"),
    roughness: 0.06,
    clearcoat: 1,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.2,
  });

  const glass = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#ffffff"),
    transparent: true,
    opacity: 0.09,
    roughness: 0.04,
    clearcoat: 1,
    clearcoatRoughness: 0.02,
    depthWrite: false,
    envMapIntensity: 1.5,
  });

  const handle = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#8b2d1e"),
    roughness: 0.32,
    clearcoat: 0.9,
    clearcoatRoughness: 0.16,
    envMapIntensity: 0.8,
  });

  const bristle = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#e8dfca"),
    roughness: 0.9,
  });

  const bristleTip = new THREE.MeshStandardMaterial({
    color: new THREE.Color("#3a6f6a"),
    roughness: 0.78,
  });

  return {
    teal,
    brass,
    brassDark,
    enamel,
    velvet,
    cream,
    floor,
    table,
    wood,
    paper,
    mat,
    redButton,
    lamp,
    warmGlow,
    cherry,
    cavity,
    ceramic,
    stickerTray,
    sole,
    screenDark,
    glass,
    handle,
    bristle,
    bristleTip,
  };
}
