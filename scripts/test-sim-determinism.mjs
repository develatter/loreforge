/**
 * F2 engine determinism test — runs the REAL engine (terrain + simulation) twice
 * with the same seed and verifies that the full living-world output is identical:
 * cell ownership + corruption, settlements, figures (incl. deeds) and the event log.
 *
 * Unlike scripts/test-determinism.mjs (which reimplements a minimal sim inline),
 * this imports the actual TypeScript modules via tsx, so it guards the F2 systems.
 *
 * Run:  npx tsx scripts/test-sim-determinism.mjs
 */

import { generateTerrain } from '../src/engine/terrain.ts';
import { runSimulation } from '../src/engine/simulation.ts';

const SEED = 'f2-determinism-seed';
const TERRAIN = { seed: SEED, width: 800, height: 600, cellCount: 400, seaLevel: 0.4 };
const SIM = { seed: SEED, turns: 20, factionCount: 4 };

function run() {
  const { cells } = generateTerrain(TERRAIN);
  const out = runSimulation(cells, SIM);
  return {
    ownership: cells.map(c => c.ownerFactionId),
    corruption: cells.map(c => +c.corruption.toFixed(8)),
    settlement: cells.map(c => c.settlementId),
    factions: out.factions.map(f => ({ id: f.id, status: f.status, fellYear: f.fellYear, n: f.cellIds.size })),
    settlements: out.settlements,
    figures: out.figures,
    events: out.events,
  };
}

const a = run();
const b = run();

const ja = JSON.stringify(a);
const jb = JSON.stringify(b);

if (ja === jb) {
  console.log(
    `\n✓ F2 DETERMINISM VERIFIED — ${a.factions.length} factions, ` +
    `${a.settlements.length} settlements, ${a.figures.length} figures, ${a.events.length} events.`,
  );
  console.log(`  Both runs with seed "${SEED}" produce an identical history.`);
} else {
  console.error('\n✗ F2 DETERMINISM FAILED — outputs differ between runs.');
  // Find first differing top-level key to aid debugging.
  for (const k of Object.keys(a)) {
    if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) {
      console.error(`  First divergence in: ${k}`);
      break;
    }
  }
  process.exit(1);
}
