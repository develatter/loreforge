// ─────────────────────────────────────────────────────────────────────────────
// Terrain generator — deterministic Voronoi + simplex-noise.
// Pure TypeScript. No Angular.
//
// Pipeline (all steps deterministic from the seed):
//   1. Poisson-ish points (random + 1 Lloyd round) → Voronoi cells + adjacency.
//   2. Elevation: multi-octave simplex noise; adaptive sea-level threshold.
//   3. Temperature: latitude band (warm equator, cold poles) − altitude + noise.
//   4. Moisture: distance-to-water falloff + noise; bumped near rivers.
//   5. Rivers: downhill flow + flux accumulation; traced into polylines.
//   6. Biomes: Whittaker matrix (temperature × moisture) + relief overrides.
// ─────────────────────────────────────────────────────────────────────────────

import seedrandom from 'seedrandom';
import { Delaunay } from 'd3-delaunay';
import { createNoise2D } from 'simplex-noise';
import type { Biome, Cell, River } from './types';
import { nameForCell } from './place-names';

export interface TerrainParams {
  seed: string;
  width: number;
  height: number;
  cellCount: number;  // ~300-600
  seaLevel: number;   // 0..1, fraction of cells that are water
}

export interface TerrainResult {
  cells: Cell[];
  rivers: River[];
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * Creates a seeded PRNG that returns values in [0,1).
 */
function makePrng(seed: string): () => number {
  const rng = seedrandom(seed);
  return () => rng();
}

/**
 * Samples `n` roughly-Poisson-distributed points via random + Lloyd relaxation.
 * Fully deterministic with the given PRNG.
 */
function samplePoints(
  n: number,
  width: number,
  height: number,
  rand: () => number
): [number, number][] {
  // Start with random samples
  const pts: [number, number][] = Array.from({ length: n }, () => [
    rand() * width,
    rand() * height,
  ]);

  // One round of Lloyd relaxation via Voronoi centroids for better distribution
  const delaunay = Delaunay.from(pts);
  const voronoi = delaunay.voronoi([0, 0, width, height]);
  const relaxed: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const polygon = voronoi.cellPolygon(i);
    if (!polygon || polygon.length < 3) {
      relaxed.push(pts[i]);
      continue;
    }
    let cx = 0, cy = 0;
    for (const [px, py] of polygon) { cx += px; cy += py; }
    relaxed.push([cx / polygon.length, cy / polygon.length]);
  }
  return relaxed;
}

/**
 * Whittaker-style biome from normalized temperature × moisture (land only).
 */
function biomeFromClimate(temp: number, moist: number): Biome {
  if (temp < 0.20) {                         // polar
    return moist < 0.4 ? 'snow' : 'tundra';
  }
  if (temp < 0.40) {                         // boreal / cool
    if (moist < 0.30) return 'tundra';
    return 'taiga';
  }
  if (temp < 0.65) {                         // temperate
    if (moist < 0.22) return 'desert';
    if (moist < 0.45) return 'grassland';
    if (moist < 0.70) return 'shrubland';
    return 'forest';
  }
  if (temp < 0.85) {                         // warm
    if (moist < 0.25) return 'desert';
    if (moist < 0.50) return 'savanna';
    if (moist < 0.75) return 'forest';
    return 'rainforest';
  }
  // hot
  if (moist < 0.30) return 'desert';
  if (moist < 0.60) return 'savanna';
  return 'rainforest';
}

/**
 * Generates a full set of Voronoi cells with elevation, climate, rivers and biomes.
 * Deterministic: same params ⇒ same output.
 */
export function generateTerrain(params: TerrainParams): TerrainResult {
  const { seed, width, height, cellCount, seaLevel } = params;
  const rand = makePrng(seed + ':terrain');

  // Noise functions seeded through independent PRNGs.
  const noise2D = createNoise2D(makePrng(seed + ':noise'));
  const tempNoise2D = createNoise2D(makePrng(seed + ':temp'));
  const moistNoise2D = createNoise2D(makePrng(seed + ':moist'));

  // Generate points
  const points = samplePoints(cellCount, width, height, rand);

  // Build Voronoi
  const delaunay = Delaunay.from(points);
  const voronoi = delaunay.voronoi([0, 0, width, height]);

  // ── 2. Elevation via multi-octave simplex noise (unchanged formula) ────────
  const elevations: number[] = points.map(([px, py]) => {
    const nx = px / width;
    const ny = py / height;
    const scale1 = 2.5, scale2 = 5, scale3 = 10;
    const e =
      0.55 * noise2D(nx * scale1, ny * scale1) +
      0.30 * noise2D(nx * scale2, ny * scale2) +
      0.15 * noise2D(nx * scale3, ny * scale3);
    return (e + 1) / 2; // remap [-1,1] -> [0,1]
  });

  // Determine sea level threshold so that ~seaLevel fraction of cells are water
  const sorted = [...elevations].sort((a, b) => a - b);
  const seaThreshold = sorted[Math.floor(seaLevel * sorted.length)];
  const isWater = elevations.map(e => e <= seaThreshold);

  // ── Adjacency from Delaunay half-edges ─────────────────────────────────────
  const neighborSets: Set<number>[] = Array.from({ length: cellCount }, () => new Set<number>());
  for (let e = 0; e < delaunay.halfedges.length; e++) {
    const opposite = delaunay.halfedges[e];
    if (opposite >= 0) {
      const a = delaunay.triangles[e];
      const b = delaunay.triangles[opposite];
      neighborSets[a].add(b);
      neighborSets[b].add(a);
    }
  }
  const neighbors = neighborSets.map(s => [...s]);

  // ── 3. Temperature: warm equator (vertical center), cold poles − altitude ──
  const temperature: number[] = points.map(([, py], i) => {
    const ny = py / height;
    const latBand = 1 - Math.abs((ny - 0.5) * 2);   // 1 at center, 0 at top/bottom
    const altPenalty = 0.55 * Math.max(0, elevations[i] - seaThreshold);
    const n = tempNoise2D((points[i][0] / width) * 3, ny * 3); // [-1,1]
    return clamp01(latBand * 0.9 + 0.08 - altPenalty + 0.07 * n);
  });

  // ── 4. Moisture: BFS distance to water → falloff, + noise ──────────────────
  const DRY_DISTANCE = 7; // hops to reach fully arid inland
  const waterDist = new Array<number>(cellCount).fill(Infinity);
  const queue: number[] = [];
  for (let i = 0; i < cellCount; i++) {
    if (isWater[i]) { waterDist[i] = 0; queue.push(i); }
  }
  for (let head = 0; head < queue.length; head++) {
    const i = queue[head];
    for (const nb of neighbors[i]) {
      if (waterDist[nb] > waterDist[i] + 1) {
        waterDist[nb] = waterDist[i] + 1;
        queue.push(nb);
      }
    }
  }
  const moisture: number[] = points.map(([px, py], i) => {
    const base = 1 - clamp01((waterDist[i] === Infinity ? DRY_DISTANCE : waterDist[i]) / DRY_DISTANCE);
    // Two-octave moisture noise so dry belts cluster into deserts/savannas.
    const n =
      0.7 * moistNoise2D((px / width) * 3, (py / height) * 3) +
      0.3 * moistNoise2D((px / width) * 7, (py / height) * 7); // ~[-1,1]
    return clamp01(0.55 * base + 0.02 + 0.40 * n);
  });

  // ── 5. Rivers: downhill pointers + flux accumulation ───────────────────────
  const flux = new Array<number>(cellCount).fill(0);
  const downhill = new Array<number>(cellCount).fill(-1);
  for (let i = 0; i < cellCount; i++) {
    if (isWater[i]) continue;
    let best = -1, bestElev = elevations[i];
    for (const nb of neighbors[i]) {
      if (elevations[nb] < bestElev) { bestElev = elevations[nb]; best = nb; }
    }
    downhill[i] = best; // -1 = local minimum (sink/lake)
    flux[i] = 0.4 + 0.6 * moisture[i]; // rainfall ∝ moisture
  }
  // Accumulate flux downhill: process land cells from high to low elevation.
  const landOrder = [];
  for (let i = 0; i < cellCount; i++) if (!isWater[i]) landOrder.push(i);
  landOrder.sort((a, b) => elevations[b] - elevations[a]);
  for (const i of landOrder) {
    const d = downhill[i];
    if (d >= 0 && !isWater[d]) flux[d] += flux[i];
  }

  // River threshold: cells in the top flux percentile become rivers.
  const landFlux = landOrder.map(i => flux[i]).sort((a, b) => a - b);
  const riverThreshold = landFlux.length
    ? landFlux[Math.floor(landFlux.length * 0.90)]
    : Infinity;
  const isRiver = new Array<boolean>(cellCount).fill(false);
  for (let i = 0; i < cellCount; i++) {
    if (!isWater[i] && flux[i] >= riverThreshold && downhill[i] >= 0) isRiver[i] = true;
  }

  // Trace river polylines from each source (river cell with no river inflow).
  const inflow = new Array<number>(cellCount).fill(0);
  for (let i = 0; i < cellCount; i++) {
    if (isRiver[i] && downhill[i] >= 0 && isRiver[downhill[i]]) inflow[downhill[i]]++;
  }
  const riverId = new Array<number | null>(cellCount).fill(null);
  const rivers: River[] = [];
  for (let i = 0; i < cellCount; i++) {
    if (!isRiver[i] || inflow[i] > 0) continue; // only true sources start a polyline
    const cellIds: number[] = [];
    const pts: [number, number][] = [];
    let cur = i;
    let maxFlux = 0;
    const guard = new Set<number>();
    while (cur >= 0 && !guard.has(cur)) {
      guard.add(cur);
      cellIds.push(cur);
      pts.push([points[cur][0], points[cur][1]]);
      maxFlux = Math.max(maxFlux, flux[cur]);
      if (riverId[cur] === null) riverId[cur] = rivers.length;
      const d = downhill[cur];
      if (d < 0) break;
      if (isWater[d]) {
        // Reaches the sea: stop at the shoreline rather than the water cell's
        // centroid (which sits in open ocean). Interpolate 45% toward the water
        // cell — just shy of the shared Voronoi edge, so the river meets the
        // coast and stays land-side even after the render's displacement wobble.
        const t = 0.45;
        pts.push([
          points[cur][0] + (points[d][0] - points[cur][0]) * t,
          points[cur][1] + (points[d][1] - points[cur][1]) * t,
        ]);
        break;
      }
      if (!isRiver[d]) {
        // Flows into a non-river land sink (lake/basin): reach its centroid.
        pts.push([points[d][0], points[d][1]]);
        break;
      }
      cur = d; // continue downstream; d's centroid is pushed at the top next loop
    }
    if (pts.length >= 2) rivers.push({ id: rivers.length, cellIds, points: pts, maxFlux });
  }

  // River banks are wetter → bump moisture of river cells and their neighbors.
  for (let i = 0; i < cellCount; i++) {
    if (!isRiver[i]) continue;
    moisture[i] = clamp01(moisture[i] + 0.20);
    for (const nb of neighbors[i]) {
      if (!isWater[nb]) moisture[nb] = clamp01(moisture[nb] + 0.10);
    }
  }

  // ── 6. Biome classification ────────────────────────────────────────────────
  function classify(i: number): Biome {
    if (isWater[i]) {
      // shallow (near land) → coast, deeper → ocean
      return waterDist[i] === 0 && neighbors[i].some(n => !isWater[n]) ? 'coast' : 'ocean';
    }
    const elev = elevations[i];
    if (elev > 0.86) return 'snowcap';
    if (elev > 0.72) return temperature[i] < 0.25 ? 'snowcap' : 'mountain';
    // beach: low land touching water
    if (elev <= seaThreshold + 0.04 && neighbors[i].some(n => isWater[n])) return 'beach';
    // swamp: warm, very wet lowland
    if (elev <= seaThreshold + 0.10 && moisture[i] > 0.78 && temperature[i] > 0.45) return 'swamp';
    return biomeFromClimate(temperature[i], moisture[i]);
  }

  // ── Build cells ────────────────────────────────────────────────────────────
  const cells: Cell[] = points.map(([px, py], i) => {
    const polygon = voronoi.cellPolygon(i) ?? [];
    const cell: Cell = {
      id: i,
      name: '', // assigned below, once biome/river fields are set
      x: px,
      y: py,
      vertices: polygon as [number, number][],
      neighbors: neighbors[i],
      elevation: elevations[i],
      temperature: temperature[i],
      moisture: moisture[i],
      flux: flux[i],
      isWater: isWater[i],
      isRiver: isRiver[i],
      riverId: riverId[i],
      biome: classify(i),
      ownerFactionId: null,
      corruption: 0,
      settlementId: null,
    };
    cell.name = nameForCell(cell, seed);
    return cell;
  });

  return { cells, rivers };
}
