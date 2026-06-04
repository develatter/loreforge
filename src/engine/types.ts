// ─────────────────────────────────────────────────────────────────────────────
// World types — shared between engine, simulation and render layers.
// Pure TypeScript, no Angular dependencies.
// ─────────────────────────────────────────────────────────────────────────────

// Whittaker-style biome set (temperature × moisture), plus water and relief biomes.
export type Biome =
  | 'ocean' | 'coast' | 'beach'           // water + shoreline
  | 'desert' | 'savanna' | 'shrubland'    // hot / dry
  | 'grassland' | 'forest' | 'rainforest' // temperate / warm wet
  | 'taiga' | 'tundra' | 'snow'           // cold
  | 'swamp'                               // wet lowland
  | 'mountain' | 'snowcap';               // relief

export interface Cell {
  id: number;
  name: string;       // deterministic fantasy toponym, built from terrain particles
  x: number;          // centroid X
  y: number;          // centroid Y
  vertices: [number, number][]; // polygon vertices
  neighbors: number[];
  elevation: number;  // 0..1
  temperature: number; // 0..1 (0 = polar/cold, 1 = equatorial/hot)
  moisture: number;    // 0..1 (0 = arid, 1 = wet)
  flux: number;        // accumulated downhill water flow (rivers)
  isWater: boolean;
  isRiver: boolean;
  riverId: number | null;
  biome: Biome;
  ownerFactionId: string | null;
  corruption: number;  // 0..1 — spreading blight (F2)
  settlementId: string | null; // settlement sitting on this cell, if any (F2)
}

/** A traced watercourse, ordered upstream → downstream. */
export interface River {
  id: number;
  cellIds: number[];
  points: [number, number][]; // cell centroids, for drawing
  maxFlux: number;
}

export interface Faction {
  id: string;
  name: string;
  lore: string;
  color: string;
  capitalCellId: number;
  cellIds: Set<number>;
  foundedYear: number;       // F2 — always 0 for starting powers
  status: 'alive' | 'fallen'; // F2 — a faction with no territory has fallen
  fellYear: number | null;   // F2 — year it lost its last cell
}

/** A named place that can be founded and can fall (F2). */
export type SettlementTier = 'capital' | 'city' | 'town';
export type SettlementStatus = 'thriving' | 'declining' | 'ruined' | 'abandoned';

export interface Settlement {
  id: string;
  name: string;
  cellId: number;
  factionId: string | null;   // null once independent/abandoned
  tier: SettlementTier;
  status: SettlementStatus;
  foundedYear: number;
  fellYear: number | null;    // year sacked (ruined) or abandoned
  population: number;         // abstract score, drives tier
  lore?: string;              // LLM adornment (F3), anchored by id
}

/** A legendary person who is born, acts, and dies during the chronicle (F2). */
export type FigureRole = 'ruler' | 'warlord' | 'sage' | 'hero' | 'tyrant';

export interface Figure {
  id: string;
  name: string;
  role: FigureRole;
  factionId: string | null;
  homeCellId: number;
  bornYear: number;
  deathYear: number | null;
  deeds: string[];            // human-readable deed summaries
  lore?: string;              // LLM adornment (F3), anchored by id
}

export interface WorldEvent {
  year: number;
  type:
    | 'expand' | 'war' | 'found'           // F0/F1
    | 'found_settlement' | 'fall_settlement' // F2 settlements
    | 'corruption' | 'purge'                 // F2 blight
    | 'figure_born' | 'figure_death' | 'figure_deed' // F2 figures
    | 'faction_fall';                        // F2 rise & fall
  factionId: string;
  cellId: number;
  summary: string;
  settlementId?: string;
  figureId?: string;
}

/**
 * A lightweight per-year snapshot of the mutable world state (F4 time slider).
 * Only the values that change turn-to-turn and cannot be reconstructed from the
 * event log are stored: per-cell ownership and corruption. Indexed by cell id.
 * `history[year]` holds the state at the end of `year` (year 0 = initial setup).
 */
export interface WorldSnapshot {
  year: number;
  ownerByCell: (string | null)[]; // ownerFactionId per cell index
  corruptionByCell: number[];     // corruption per cell index
}

export interface World {
  seed: string;
  width: number;
  height: number;
  cells: Cell[];
  rivers: River[];
  factions: Faction[];
  settlements: Settlement[];
  figures: Figure[];
  events: WorldEvent[];
  currentYear: number;
  history: WorldSnapshot[]; // F4 — one entry per year (0..currentYear)
}
