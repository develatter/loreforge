// ─────────────────────────────────────────────────────────────────────────────
// Place-name generator — deterministic fantasy toponyms built from particles.
//
// The LLM does NOT name cells (the engine owns the names, like factions and
// settlements). Each cell gets a name composed from predefined morphemes chosen
// by its terrain/biome, so a snowy peak reads "Hoarfrost Spire" and a fen reads
// "Murkmere" — never "cell 331".
//
// Naming is deterministic: a per-cell PRNG seeded from the world seed + cell id
// drives every pick, so the same seed always yields the same map of names.
// ─────────────────────────────────────────────────────────────────────────────

import seedrandom from 'seedrandom';
import type { Biome, Cell } from './types';

// Coarse terrain families that share naming flavor.
type Flavor =
  | 'highland'   // mountain, snowcap
  | 'frozen'     // snow, tundra, taiga
  | 'forest'     // forest, rainforest
  | 'arid'       // desert, savanna, shrubland
  | 'grass'      // grassland
  | 'wet'        // swamp
  | 'coastal'    // coast, beach
  | 'ocean';     // ocean

function flavorOf(biome: Biome): Flavor {
  switch (biome) {
    case 'mountain': case 'snowcap':              return 'highland';
    case 'snow': case 'tundra': case 'taiga':     return 'frozen';
    case 'forest': case 'rainforest':             return 'forest';
    case 'desert': case 'savanna': case 'shrubland': return 'arid';
    case 'grassland':                             return 'grass';
    case 'swamp':                                 return 'wet';
    case 'coast': case 'beach':                   return 'coastal';
    case 'ocean':                                 return 'ocean';
  }
}

// Invented proper-noun roots, assembled from a leading and a trailing morpheme.
// Biome-independent — these give each place a unique fantasy ring.
const ROOT_HEAD = [
  'Ael', 'Bel', 'Cor', 'Dra', 'Eld', 'Fen', 'Gor', 'Hal', 'Ith', 'Kar',
  'Lor', 'Mor', 'Nar', 'Oth', 'Pel', 'Quel', 'Rho', 'Syl', 'Tor', 'Umbr',
  'Vor', 'Wyn', 'Yr', 'Zar', 'Brae', 'Cael', 'Dun', 'Grim', 'Haldr', 'Vael',
];
const ROOT_TAIL = [
  'adan', 'amar', 'andil', 'dun', 'gar', 'loth', 'mir', 'nor', 'rath', 'thas',
  'vain', 'wen', 'dor', 'heim', 'mond', 'reth', 'as', 'oth', 'iel', 'orn',
  'wick', 'ash', 'mar', 'gard', 'wyn', 'val', 'thy', 'ric',
];

// Per-flavor descriptors and generics. `generic` words stand alone after the
// root ("Eldoth Vale"); `suffix` words fuse onto the root ("Eldothfell").
const TABLES: Record<Flavor, { adj: string[]; generic: string[]; suffix: string[] }> = {
  highland: {
    adj:     ['Iron', 'Granite', 'Storm', 'Cloud', 'High', 'Grey', 'Thunder', 'Stone'],
    generic: ['Peak', 'Crag', 'Spire', 'Tor', 'Horn', 'Ridge', 'Fell', 'Pass'],
    suffix:  ['crag', 'fell', 'horn', 'crest', 'spire', 'tor'],
  },
  frozen: {
    adj:     ['Frost', 'Pale', 'Hoar', 'Bitter', 'White', 'Winter', 'Silent', 'Glacier'],
    generic: ['Waste', 'Reach', 'Expanse', 'Hollow', 'Drift', 'Steppe'],
    suffix:  ['frost', 'reach', 'holm', 'drift', 'mark'],
  },
  forest: {
    adj:     ['Green', 'Deep', 'Old', 'Whisper', 'Shadow', 'Elder', 'Wild', 'Moss'],
    generic: ['Wood', 'Thicket', 'Glade', 'Grove', 'Weald', 'Hollow', 'Holt'],
    suffix:  ['wood', 'holt', 'shaw', 'dell', 'grove'],
  },
  arid: {
    adj:     ['Ashen', 'Sun', 'Dust', 'Amber', 'Scorched', 'Burning', 'Dry', 'Gilt'],
    generic: ['Waste', 'Dunes', 'Flats', 'Barrens', 'Sands', 'Reach', 'Wastes'],
    suffix:  ['sand', 'waste', 'barrow', 'dune', 'march'],
  },
  grass: {
    adj:     ['Green', 'Golden', 'Wide', 'Wind', 'Sun', 'Far', 'Long', 'Fair'],
    generic: ['Vale', 'Meadow', 'Downs', 'Field', 'Plain', 'Lea', 'Weald'],
    suffix:  ['vale', 'mead', 'down', 'lea', 'field'],
  },
  wet: {
    adj:     ['Murk', 'Black', 'Sunken', 'Rot', 'Dim', 'Drowned', 'Still', 'Reed'],
    generic: ['Mire', 'Fen', 'Marsh', 'Bog', 'Moor', 'Slough'],
    suffix:  ['mere', 'fen', 'marsh', 'bog', 'moor'],
  },
  coastal: {
    adj:     ['Salt', 'Grey', 'Gull', 'Tide', 'Storm', 'Foam', 'Pale', 'Wind'],
    generic: ['Haven', 'Shore', 'Cove', 'Strand', 'Bay', 'Reach', 'Point'],
    suffix:  ['haven', 'port', 'strand', 'cove', 'bay'],
  },
  ocean: {
    adj:     ['Deep', 'Dark', 'Sunless', 'Cold', 'Grey', 'Endless', 'Drowned', 'Far'],
    generic: ['Deep', 'Sea', 'Reach', 'Sound', 'Gulf', 'Expanse'],
    suffix:  ['deep', 'mere', 'sound'],
  },
};

// River features override the generic with a watercourse word.
const RIVER_GENERIC = ['Ford', 'Crossing', 'Run', 'Bend', 'Reach', 'Mouth'];
const RIVER_SUFFIX = ['ford', 'run', 'bourne', 'water', 'fall'];

function pick<T>(rand: () => number, arr: T[]): T {
  return arr[Math.floor(rand() * arr.length)];
}

/** Builds an invented proper-noun root, e.g. "Eldoth", "Karrath". */
function buildRoot(rand: () => number): string {
  return pick(rand, ROOT_HEAD) + pick(rand, ROOT_TAIL);
}

/**
 * Produces a deterministic place name for a cell, flavored by its terrain.
 * Same `seed` + `cell.id` ⇒ same name, independent of any other RNG stream.
 */
export function nameForCell(cell: Cell, seed: string): string {
  // A stable per-cell stream so successive picks advance deterministically.
  const rng = seedrandom(`${seed}:name:${cell.id}`);
  const draw = () => rng();

  const flavor = flavorOf(cell.biome);
  const table = TABLES[flavor];
  const isRiverLand = cell.isRiver && !cell.isWater;

  const root = buildRoot(draw);
  const adj = pick(draw, table.adj);
  const generic = isRiverLand
    ? pick(draw, RIVER_GENERIC)
    : pick(draw, table.generic);
  const suffix = isRiverLand
    ? pick(draw, RIVER_SUFFIX)
    : pick(draw, table.suffix);

  // Six naming patterns; the draw keeps the choice deterministic per cell.
  const pattern = Math.floor(draw() * 6);
  switch (pattern) {
    case 0: return `${root} ${generic}`;        // "Eldoth Vale"
    case 1: return `${adj} ${generic}`;          // "Hoarfrost Waste"
    case 2: return capitalize(root + suffix);    // "Eldothfell"
    case 3: return `The ${adj} ${generic}`;      // "The Frost Reach"
    case 4: return capitalize(pick(draw, ROOT_HEAD).toLowerCase() + suffix); // "vaelmere"→"Vaelmere"
    default: return root;                         // "Eldoth"
  }
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
