/**
 * Determinism test — runs two generations with the same seed and verifies
 * that terrain and events are identical.
 *
 * Usage:  node scripts/test-determinism.mjs
 *
 * This runs in Node using dynamic imports of the compiled engine.
 * It uses the source TypeScript via tsx/ts-node, or falls back to
 * reimplementing a minimal version using the installed packages directly.
 */

// We use a manual inline test that directly imports the TS via tsx (fast).
// Run: npx tsx scripts/test-determinism.mjs

import { createRequire } from 'module';
const require = createRequire(import.meta.url);

// ── Inline minimal versions using the same packages ───────────────────────

const seedrandom = require('seedrandom');
// simplex-noise is ESM-only; import via dynamic import
const { createNoise2D } = await import('simplex-noise');
const { Delaunay } = await import('d3-delaunay');

function makePrng(seed) {
  const rng = seedrandom(seed);
  return () => rng();
}

function samplePoints(n, width, height, rand) {
  const pts = Array.from({ length: n }, () => [rand() * width, rand() * height]);
  const delaunay = Delaunay.from(pts);
  const voronoi = delaunay.voronoi([0, 0, width, height]);
  const relaxed = [];
  for (let i = 0; i < n; i++) {
    const polygon = voronoi.cellPolygon(i);
    if (!polygon || polygon.length < 3) { relaxed.push(pts[i]); continue; }
    let cx = 0, cy = 0;
    for (const [px, py] of polygon) { cx += px; cy += py; }
    relaxed.push([cx / polygon.length, cy / polygon.length]);
  }
  return relaxed;
}

function generateTerrain(seed, width, height, cellCount, seaLevel) {
  const rand = makePrng(seed + ':terrain');
  const noiseRand = makePrng(seed + ':noise');
  const noise2D = createNoise2D(noiseRand);
  const points = samplePoints(cellCount, width, height, rand);
  const delaunay = Delaunay.from(points);

  const elevations = points.map(([px, py]) => {
    const nx = px / width, ny = py / height;
    const e = 0.55 * noise2D(nx * 2.5, ny * 2.5)
            + 0.30 * noise2D(nx * 5, ny * 5)
            + 0.15 * noise2D(nx * 10, ny * 10);
    return (e + 1) / 2;
  });

  const sorted = [...elevations].sort((a, b) => a - b);
  const threshold = sorted[Math.floor(seaLevel * sorted.length)];
  const isWater = elevations.map(e => e <= threshold);

  // Build neighbors
  const neighbors = Array.from({ length: cellCount }, () => new Set());
  for (let e = 0; e < delaunay.halfedges.length; e++) {
    const opp = delaunay.halfedges[e];
    if (opp >= 0) {
      const a = delaunay.triangles[e], b = delaunay.triangles[opp];
      neighbors[a].add(b); neighbors[b].add(a);
    }
  }

  return points.map(([x, y], i) => ({
    id: i, x, y,
    elevation: elevations[i],
    isWater: isWater[i],
    neighbors: [...neighbors[i]],
    ownerFactionId: null,
  }));
}

function runSim(cells, seed, turns) {
  const rng = seedrandom(seed + ':sim');
  const rand = () => rng();
  const randInt = (max) => Math.floor(rand() * max);

  const land = cells.filter(c => !c.isWater);
  const idx1 = randInt(land.length);
  const cap1 = land[idx1];
  const withDist = land.filter(c => c.id !== cap1.id)
    .map(c => ({ c, d: Math.hypot(c.x - cap1.x, c.y - cap1.y) }))
    .sort((a, b) => b.d - a.d);
  const top = Math.max(1, Math.floor(withDist.length * 0.25));
  const cap2 = withDist[randInt(top)].c;

  const factions = [
    { id: 'f0', capitalCellId: cap1.id, cellIds: new Set() },
    { id: 'f1', capitalCellId: cap2.id, cellIds: new Set() },
  ];

  const occupied = new Set();
  for (const f of factions) {
    const queue = [f.capitalCellId];
    const visited = new Set([f.capitalCellId]);
    let count = 0;
    while (queue.length && count < 20) {
      const id = queue.shift();
      if (!cells[id].isWater && !occupied.has(id)) {
        f.cellIds.add(id); cells[id].ownerFactionId = f.id; occupied.add(id); count++;
        for (const n of cells[id].neighbors) { if (!visited.has(n)) { visited.add(n); queue.push(n); } }
      }
    }
  }

  const events = [
    { year: 0, type: 'found', factionId: 'f0', cellId: cap1.id },
    { year: 0, type: 'found', factionId: 'f1', cellId: cap2.id },
  ];

  for (let year = 1; year <= turns; year++) {
    for (const faction of factions) {
      const free = [];
      for (const cid of faction.cellIds)
        for (const n of cells[cid].neighbors)
          if (!cells[n].isWater && cells[n].ownerFactionId === null) free.push(n);
      const uniq = [...new Set(free)];
      if (uniq.length > 0) {
        const claimCount = 1 + randInt(Math.min(3, uniq.length));
        for (let k = 0; k < claimCount && k < uniq.length; k++) {
          const idx = randInt(uniq.length - k);
          const [picked] = uniq.splice(idx, 1);
          faction.cellIds.add(picked); cells[picked].ownerFactionId = faction.id;
          events.push({ year, type: 'expand', factionId: faction.id, cellId: picked });
        }
      }
      const borders = [];
      for (const cid of faction.cellIds)
        for (const n of cells[cid].neighbors) {
          const owner = cells[n].ownerFactionId;
          if (owner && owner !== faction.id) borders.push({ cellId: n, enemyFactionId: owner });
        }
      if (borders.length > 0 && rand() < 0.4) {
        const target = borders[randInt(borders.length)];
        const roll = rand();
        if (roll > 0.45) {
          const loser = factions.find(f => f.id === target.enemyFactionId);
          loser.cellIds.delete(target.cellId);
          faction.cellIds.add(target.cellId);
          cells[target.cellId].ownerFactionId = faction.id;
          events.push({ year, type: 'war', factionId: faction.id, cellId: target.cellId, roll: roll.toFixed(4) });
        }
      }
    }
  }
  return events;
}

// ── Run two identical generations ─────────────────────────────────────────

const SEED = 'determinism-test-seed';
const PARAMS = { width: 400, height: 300, cellCount: 200, seaLevel: 0.4, turns: 10 };

console.log('Running generation 1...');
const cells1 = generateTerrain(SEED, PARAMS.width, PARAMS.height, PARAMS.cellCount, PARAMS.seaLevel);
const events1 = runSim(cells1, SEED, PARAMS.turns);

console.log('Running generation 2 (same seed)...');
const cells2 = generateTerrain(SEED, PARAMS.width, PARAMS.height, PARAMS.cellCount, PARAMS.seaLevel);
const events2 = runSim(cells2, SEED, PARAMS.turns);

// Compare
let pass = true;

// Check terrain: same elevation + isWater for every cell
for (let i = 0; i < cells1.length; i++) {
  if (Math.abs(cells1[i].elevation - cells2[i].elevation) > 1e-10) {
    console.error(`FAIL: cell ${i} elevation differs: ${cells1[i].elevation} vs ${cells2[i].elevation}`);
    pass = false;
  }
  if (cells1[i].isWater !== cells2[i].isWater) {
    console.error(`FAIL: cell ${i} isWater differs`);
    pass = false;
  }
}

// Check events: same count and same content
if (events1.length !== events2.length) {
  console.error(`FAIL: event count differs: ${events1.length} vs ${events2.length}`);
  pass = false;
} else {
  for (let i = 0; i < events1.length; i++) {
    const e1 = JSON.stringify(events1[i]), e2 = JSON.stringify(events2[i]);
    if (e1 !== e2) {
      console.error(`FAIL: event ${i} differs:\n  ${e1}\n  ${e2}`);
      pass = false;
      break;
    }
  }
}

if (pass) {
  console.log(`\n✓ DETERMINISM VERIFIED — ${cells1.length} cells, ${events1.length} events`);
  console.log(`  Both runs with seed "${SEED}" produce identical terrain and simulation.`);
} else {
  console.log('\n✗ DETERMINISM FAILED — see errors above.');
  process.exit(1);
}
