// ─────────────────────────────────────────────────────────────────────────────
// relief.ts — Procedural, per-cell relief geometry for the map render.
//
// Every sprite is built from a PRNG seeded with `${seed}:<kind>:${cell.id}` (the
// same determinism scheme as place-names.ts), so the same world always draws the
// same hand-made-looking forests, mountains and farm fields — yet no two cells
// repeat the exact same figure.
//
//   · Forests  → a spongy blob: overlapping, opaque vertical ovals (pines) packed
//                inside the cell, drawn back-to-front like elongated scales.
//   · Mountains→ bare peaks (no base shelf), one slope shaded. The size/number of
//                peaks grows with how many mountain neighbours a cell has, so lone
//                cells get a single peak and massifs become full sierras.
//   · Crops    → plowed terraces: parallel furrows at a per-cell angle, clipped to
//                an inset of the cell, so conquered farmland reads as a patchwork.
// ─────────────────────────────────────────────────────────────────────────────

import seedrandom from 'seedrandom';
import type { Cell } from '../../../engine/types';

type Vert = [number, number];

// ── Forests ──────────────────────────────────────────────────────────────────

/** One little pine: a curved leaf/flame silhouette with a SHARP apex (no straight
 *  sides), drawn pencil-style. */
export interface Pine {
  /** SVG path: curved flanks meeting at a sharp apex, over a softly sagging base. */
  d: string;
  /** base-Y, used to sort so lower pines are drawn IN FRONT (painter's order). */
  baseY: number;
  /** 0/1 tone pick for a subtle two-tone depth. */
  tone: number;
}

// Pencil look: an opaque fill (so lower pines occlude higher ones), darker than the
// parchment so woods read as dense, with a graphite outline. Two close fills = depth.
export const PINE_FILL = ['#8a6f42', '#785f36'];
export const PENCIL = '#33260f'; // dark graphite-sepia stroke, shared by all relief

/**
 * Builds a clump of overlapping pines packed inside the cell. Density scales with
 * the cell area; positions are deterministic from the seed. The caller flattens
 * every cell's pines and sorts them by baseY so lower trees overlap higher ones.
 */
export function buildForest(cell: Cell, seed: string): Pine[] {
  const rng = seedrandom(`${seed}:forest:${cell.id}`);
  const bb = bbox(cell.vertices);
  const area = polyArea(cell.vertices);
  const target = clamp(Math.round(area / 22), 8, 120);

  const pines: Pine[] = [];
  let tries = 0;
  while (pines.length < target && tries < target * 9) {
    tries++;
    const px = bb.minX + rng() * bb.w;
    const py = bb.minY + rng() * bb.h;
    if (!pointInPoly(px, py, cell.vertices)) continue;
    const w = 2.6 + rng() * 1.2; // half-width
    const h = 7 + rng() * 4.5; // height
    pines.push({ d: pineLeaf(px, py, w, h), baseY: py, tone: rng() < 0.5 ? 0 : 1 });
  }
  return pines;
}

/** A pine drawn as two curved flanks meeting at a sharp top, with a rounded base —
 *  all curves, one sharp apex, no straight edges. */
function pineLeaf(px: number, py: number, w: number, h: number): string {
  const ax = px;
  const ay = py - h; // sharp apex
  return (
    `M${f(ax)} ${f(ay)}` +
    `C${f(px - w * 1.15)} ${f(py - h * 0.42)} ${f(px - w)} ${f(py - h * 0.12)} ${f(px - w)} ${f(py)}` +
    `Q${f(px)} ${f(py + h * 0.16)} ${f(px + w)} ${f(py)}` +
    `C${f(px + w)} ${f(py - h * 0.12)} ${f(px + w * 1.15)} ${f(py - h * 0.42)} ${f(ax)} ${f(ay)}Z`
  );
}

// ── Mountains ────────────────────────────────────────────────────────────────

/** One peak: open-base outline (two CURVED slopes meeting at a sharp apex) + a
 *  shaded lee face + optional snow cap. No straight slopes. */
export interface Peak {
  /** curved left slope → sharp apex → curved right slope (no base line). */
  outline: string;
  /** Shaded (lee) face, bounded by the curved right slope. */
  shade: string;
  /** Optional snow cap near the apex. */
  snow: string | null;
  /** base-Y, used to sort so lower peaks are drawn IN FRONT (painter's order). */
  baseY: number;
}

export const PEAK_FILL = '#e7d7b1';
export const PEAK_SHADE = '#a48f63';
export const PEAK_INK = '#43331c';
export const PEAK_SNOW = '#f4eedd';

/**
 * @param cell        a mountain/snowcap cell.
 * @param mtnNeighbors how many of its neighbours are also mountains (0..n) —
 *                     drives whether we draw a lone peak or a crowded sierra.
 */
export function buildMountain(
  cell: Cell,
  mtnNeighbors: number,
  isSnow: boolean,
  seed: string,
): Peak[] {
  const rng = seedrandom(`${seed}:mtn:${cell.id}`);

  // Cluster → more, taller peaks. Lone cells: usually 1, sometimes 2.
  let count: number;
  if (mtnNeighbors >= 4) count = 3 + Math.floor(rng() * 3); // dense massif → sierra
  else if (mtnNeighbors >= 2) count = 2 + Math.floor(rng() * 2);
  else count = rng() < 0.55 ? 1 : 2;

  // Bigger overall in a crowd; elevation nudges height too.
  const bulk = 1 + Math.min(mtnNeighbors, 5) * 0.13 + cell.elevation * 0.5;

  // Ridge axis: peaks march along a gently tilted line through the centroid.
  const axis = (-0.35 + rng() * 0.7); // radians-ish tilt, near-horizontal
  const dx = Math.cos(axis);
  const dy = Math.sin(axis);
  const span = 6.5 * bulk; // spacing between successive peaks

  const peaks: Peak[] = [];
  for (let i = 0; i < count; i++) {
    const t = i - (count - 1) / 2;
    // Central peaks of a sierra stand tallest; ends taper down.
    const taper = count > 1 ? 1 - 0.28 * (Math.abs(t) / ((count - 1) / 2 || 1)) : 1;
    const h = (9 + rng() * 6) * bulk * taper;
    const w = (5 + rng() * 2.5) * bulk * (0.7 + 0.3 * taper);

    const baseX = cell.x + t * span * dx + (rng() - 0.5) * 3;
    const baseY = cell.y + t * span * dy + (rng() - 0.5) * 3 + (1 - taper) * 4;

    peaks.push(makePeak(baseX, baseY, w, h, rng, isSnow));
  }
  // Caller flattens peaks of all cells and sorts by baseY for global front-to-back.
  return peaks;
}

function makePeak(
  bx: number,
  by: number,
  w: number,
  h: number,
  rng: () => number,
  isSnow: boolean,
): Peak {
  const skew = (rng() - 0.5) * w * 0.5; // apex leans a little off-centre
  const ax = bx + skew;
  const ay = by - h;
  const lx = bx - w;
  const rx = bx + w;

  // Curved slopes: a control point on each flank, nudged outward+down so the
  // slope bows into a soft S that sharpens to the apex (no straight edge).
  const clx = lx + (ax - lx) * 0.5 - w * 0.16;
  const cly = by + (ay - by) * 0.5 + h * 0.06;
  const crx = rx + (ax - rx) * 0.5 + w * 0.16;
  const cry = by + (ay - by) * 0.5 + h * 0.06;

  const outline =
    `M${f(lx)} ${f(by)}Q${f(clx)} ${f(cly)} ${f(ax)} ${f(ay)}` +
    `Q${f(crx)} ${f(cry)} ${f(rx)} ${f(by)}`;
  // Lee face: apex → curved right slope → base centre.
  const shade = `M${f(ax)} ${f(ay)}Q${f(crx)} ${f(cry)} ${f(rx)} ${f(by)}L${f(bx)} ${f(by)}Z`;

  let snow: string | null = null;
  if (isSnow) {
    const tSnow = 0.32 + rng() * 0.12; // how far down the slopes the cap reaches
    const slx = ax + (lx - ax) * tSnow;
    const sly = ay + (by - ay) * tSnow;
    const srx = ax + (rx - ax) * tSnow;
    const sry = ay + (by - ay) * tSnow;
    // cap: sharp apex, gently curved underside.
    const mx = (slx + srx) / 2;
    const my = Math.max(sly, sry) + h * 0.07;
    snow = `M${f(slx)} ${f(sly)}L${f(ax)} ${f(ay)}L${f(srx)} ${f(sry)}Q${f(mx)} ${f(my)} ${f(slx)} ${f(sly)}Z`;
  }
  return { outline, shade, snow, baseY: by };
}

// ── Crops (conquered farmland) ───────────────────────────────────────────────

export interface CropSprite {
  cellId: number;
  clipId: string;
  /** Inset polygon, used both as clip and as the faint plot border. */
  plot: string;
  /** Parallel furrow lines (one multi-segment path), clipped to the plot. */
  furrows: string;
}

const CROP_ANGLES = [12, 34, 58, 79, 104, 128, 152];

export function buildCrop(cell: Cell, seed: string): CropSprite {
  const rng = seedrandom(`${seed}:crop:${cell.id}`);
  const inset = insetPoly(cell.vertices, cell.x, cell.y, 0.82);
  const angle = CROP_ANGLES[Math.floor(rng() * CROP_ANGLES.length)];
  const spacing = 2.6 + rng() * 1.6;
  return {
    cellId: cell.id,
    clipId: `crop-clip-${cell.id}`,
    plot: pointsStr(inset),
    furrows: furrowPath(inset, angle, spacing),
  };
}

/** Parallel lines at `angleDeg`, spaced `spacing`, spanning the polygon's bbox. */
function furrowPath(poly: Vert[], angleDeg: number, spacing: number): string {
  const a = (angleDeg * Math.PI) / 180;
  const dir: Vert = [Math.cos(a), Math.sin(a)];
  const nrm: Vert = [-Math.sin(a), Math.cos(a)];
  const bb = bbox(poly);
  const cx = bb.minX + bb.w / 2;
  const cy = bb.minY + bb.h / 2;
  const diag = Math.hypot(bb.w, bb.h);

  let nMin = Infinity;
  let nMax = -Infinity;
  for (const [x, y] of poly) {
    const p = (x - cx) * nrm[0] + (y - cy) * nrm[1];
    if (p < nMin) nMin = p;
    if (p > nMax) nMax = p;
  }

  let d = '';
  for (let n = nMin + spacing / 2; n < nMax; n += spacing) {
    const ox = cx + n * nrm[0];
    const oy = cy + n * nrm[1];
    d += `M${f(ox - dir[0] * diag)} ${f(oy - dir[1] * diag)}`;
    d += `L${f(ox + dir[0] * diag)} ${f(oy + dir[1] * diag)}`;
  }
  return d;
}

// ── Geometry helpers ─────────────────────────────────────────────────────────

function bbox(v: Vert[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of v) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, w: maxX - minX, h: maxY - minY };
}

function polyArea(v: Vert[]): number {
  let s = 0;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    s += (v[j][0] + v[i][0]) * (v[j][1] - v[i][1]);
  }
  return Math.abs(s) / 2;
}

function pointInPoly(px: number, py: number, v: Vert[]): boolean {
  let inside = false;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const xi = v[i][0];
    const yi = v[i][1];
    const xj = v[j][0];
    const yj = v[j][1];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Scale every vertex toward the centroid by factor `f` (0..1) → margin around it. */
function insetPoly(v: Vert[], cx: number, cy: number, factor: number): Vert[] {
  return v.map(([x, y]) => [cx + (x - cx) * factor, cy + (y - cy) * factor] as Vert);
}

function pointsStr(v: Vert[]): string {
  return v.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

function f(n: number): string {
  return n.toFixed(1);
}
