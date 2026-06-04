// ─────────────────────────────────────────────────────────────────────────────
// coastline.ts — organic shoreline geometry from the Voronoi land/water border.
//
// The cells (and which ones are water) are NOT changed: clicking still hits the
// exact Voronoi polygon. We only reshape the DRAWN coast — we chain the boundary
// of every landmass into closed loops, push the SEA-facing parts around with
// deterministic fractal midpoint displacement (multi-scale bays + inlets), and
// smooth them. The map-edge parts of the boundary are kept straight and are NOT
// drawn (they're just the canvas cut, not real shore).
//
// buildCoastline returns two paths built from the SAME points:
//   · clip   — closed loops (fill-rule evenodd → land inside, lakes are holes),
//              used to clip the relief so it's cut exactly along the drawn shore.
//   · stroke — only the sea-facing runs, used to ink the coastline.
// ─────────────────────────────────────────────────────────────────────────────

import seedrandom from 'seedrandom';
import type { Cell } from '../../../engine/types';

type Vert = [number, number];

export interface Coastline {
  clip: string;
  stroke: string;
}

const LEVELS = 4; // fractal subdivision passes along the WHOLE coast chain
const AMP_BASE = 7; // px of wobble at the coarsest level
const FALLOFF = 0.52; // each finer level wobbles a bit over half as much
const SAMPLES = 3; // Catmull-Rom samples per span (smoothing)

export function buildCoastline(cells: Cell[], seed: string): Coastline {
  const loops = chainLandContours(cells);
  let clip = '';
  const strokeParts: string[] = [];

  for (let li = 0; li < loops.length; li++) {
    const loop = loops[li];
    if (loop.length < 2) continue;

    // Base ring of points + per-segment "is real shore" flag.
    const base: Vert[] = loop.map((e) => e.a);
    const baseCoast: boolean[] = loop.map((e) => e.coast);

    // Fractally displace the WHOLE chain (sea segments wobble multi-scale; map-edge
    // segments stay straight), then smooth with sampled Catmull-Rom. Both clip and
    // stroke read from the SAME dense points, so they coincide exactly.
    const { pts, coast } = displaceChain(base, baseCoast, seed, li);
    const { dense, denseCoast } = catmullSample(pts, coast, SAMPLES);
    if (dense.length < 3) continue;

    clip += polylineClosed(dense);
    appendCoastRuns(dense, denseCoast, strokeParts);
  }

  return { clip, stroke: strokeParts.join('') };
}

// ── 1. Chain the boundary of land into closed, typed loops ───────────────────

const KEY = (x: number, y: number) => `${Math.round(x * 2) / 2},${Math.round(y * 2) / 2}`;

interface DEdge {
  a: Vert;
  b: Vert;
  toKey: string;
  coast: boolean; // true = land↔water (real shore); false = land↔map-edge
}

function chainLandContours(cells: Cell[]): DEdge[][] {
  // How many cells touch each edge, and the class of those cells.
  const edgeClasses = new Map<string, string[]>();
  const ekey = (a: Vert, b: Vert) => {
    const pa = KEY(a[0], a[1]);
    const pb = KEY(b[0], b[1]);
    return pa < pb ? `${pa}|${pb}` : `${pb}|${pa}`;
  };
  for (const c of cells) {
    const cls = c.isWater ? 'w' : 'l';
    const v = c.vertices;
    for (let k = 0; k < v.length; k++) {
      const key = ekey(v[k], v[(k + 1) % v.length]);
      (edgeClasses.get(key) ?? edgeClasses.set(key, []).get(key)!).push(cls);
    }
  }

  // Emit the directed boundary of each LAND cell (polygon order → consistent
  // winding so loops chain & close). An edge is on the boundary unless the other
  // side is also land.
  const out = new Map<string, DEdge[]>();
  for (const c of cells) {
    if (c.isWater) continue;
    const v = c.vertices;
    for (let k = 0; k < v.length; k++) {
      const a = v[k];
      const b = v[(k + 1) % v.length];
      const cls = edgeClasses.get(ekey(a, b))!;
      const otherLand = cls.length >= 2 && cls.filter((x) => x === 'l').length >= 2;
      if (otherLand) continue; // interior edge between two land cells
      const coast = cls.includes('w'); // shared with water = real shore; else map edge
      const from = KEY(a[0], a[1]);
      const e: DEdge = { a: [a[0], a[1]], b: [b[0], b[1]], toKey: KEY(b[0], b[1]), coast };
      (out.get(from) ?? out.set(from, []).get(from)!).push(e);
    }
  }

  // Walk from→to consuming edges into closed loops.
  const loops: DEdge[][] = [];
  const consume = (fromKey: string): DEdge | null => {
    const list = out.get(fromKey);
    if (!list || list.length === 0) return null;
    return list.pop()!;
  };
  for (const startKey of [...out.keys()]) {
    let e = consume(startKey);
    while (e) {
      const loop: DEdge[] = [e];
      let guard = 0;
      let next = consume(e.toKey);
      while (next && guard++ < 100000) {
        loop.push(next);
        next = consume(next.toKey);
      }
      loops.push(loop);
      e = consume(startKey);
    }
  }
  return loops;
}

// ── 2. Fractal midpoint displacement along the whole coast chain ─────────────

/** Recursively insert a displaced midpoint into every COAST segment of the cyclic
 *  ring (map-edge segments are left as a single straight segment). Operating on the
 *  whole chain (not per edge) gives the multi-scale bays + inlets. */
function displaceChain(
  base: Vert[],
  baseCoast: boolean[],
  seed: string,
  loopIdx: number,
): { pts: Vert[]; coast: boolean[] } {
  let pts = base;
  let coast = baseCoast;
  for (let lvl = 0; lvl < LEVELS; lvl++) {
    const amp = AMP_BASE * Math.pow(FALLOFF, lvl);
    const nextPts: Vert[] = [];
    const nextCoast: boolean[] = [];
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const t = coast[i];
      nextPts.push(a);
      nextCoast.push(t);
      if (t) {
        nextPts.push(midpointDisplaced(a, b, amp, seed, lvl));
        nextCoast.push(t); // both halves remain coast
      }
    }
    pts = nextPts;
    coast = nextCoast;
  }
  return { pts, coast };
}

function midpointDisplaced(a: Vert, b: Vert, amp: number, seed: string, lvl: number): Vert {
  const mx = (a[0] + b[0]) / 2;
  const my = (a[1] + b[1]) / 2;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const rng = seedrandom(`${seed}:coast:${lvl}:${KEY(mx, my)}`);
  const r = rng() * 2 - 1;
  const d = Math.max(-len * 0.5, Math.min(len * 0.5, r * amp));
  return [mx + nx * d, my + ny * d];
}

// ── 3. Smooth the ring by sampling Catmull-Rom (coast curved, map-edge straight) ─

function catmullSample(
  pts: Vert[],
  coast: boolean[],
  k: number,
): { dense: Vert[]; denseCoast: boolean[] } {
  const n = pts.length;
  const dense: Vert[] = [];
  const denseCoast: boolean[] = [];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    for (let s = 0; s < k; s++) {
      const t = s / k;
      // Map-edge spans stay perfectly straight; coast spans curve smoothly.
      dense.push(coast[i] ? catmull(p0, p1, p2, p3, t) : lerp(p1, p2, t));
      denseCoast.push(coast[i]);
    }
  }
  return { dense, denseCoast };
}

function catmull(p0: Vert, p1: Vert, p2: Vert, p3: Vert, t: number): Vert {
  const t2 = t * t;
  const t3 = t2 * t;
  const c = (a: number, b: number, c2: number, d: number) =>
    0.5 * (2 * b + (-a + c2) * t + (2 * a - 5 * b + 4 * c2 - d) * t2 + (-a + 3 * b - 3 * c2 + d) * t3);
  return [c(p0[0], p1[0], p2[0], p3[0]), c(p0[1], p1[1], p2[1], p3[1])];
}

function lerp(a: Vert, b: Vert, t: number): Vert {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// ── 4. Path emission ─────────────────────────────────────────────────────────

const f = (v: number) => v.toFixed(1);

function polylineClosed(pts: Vert[]): string {
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) d += `L${f(pts[i][0])} ${f(pts[i][1])}`;
  return d + 'Z';
}

/** Emit the sea-facing segments as open polyline subpaths. `coast[i]` = the segment
 *  pts[i]→pts[i+1] is real shore. Islands with no map-edge are one closed loop. */
function appendCoastRuns(pts: Vert[], coast: boolean[], out: string[]): void {
  const n = pts.length;
  // Pure island (no map-edge segment): emit the whole loop, closed.
  const firstBorder = coast.indexOf(false);
  if (firstBorder === -1) {
    let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
    for (let i = 1; i < n; i++) d += `L${f(pts[i][0])} ${f(pts[i][1])}`;
    out.push(d + 'Z');
    return;
  }
  // Start scanning right after a border segment so no run is split by the wrap.
  let d: string | null = null;
  for (let s = 0; s < n; s++) {
    const i = (firstBorder + 1 + s) % n;
    if (coast[i]) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      if (d === null) d = `M${f(a[0])} ${f(a[1])}`;
      d += `L${f(b[0])} ${f(b[1])}`;
    } else if (d !== null) {
      out.push(d);
      d = null;
    }
  }
  if (d !== null) out.push(d);
}
