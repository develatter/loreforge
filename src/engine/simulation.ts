// ─────────────────────────────────────────────────────────────────────────────
// Simulation engine (F2) — deterministic "living world" simulation.
//
// Systems, all driven by a single seeded RNG stream (`seed + ':sim'`) so the
// same seed always replays the exact same history:
//   · N factions with greedy, spread-out capital placement
//   · territorial expansion + war (cells change hands)
//   · settlements: founded over time, can fall (sacked in war / abandoned to blight)
//   · corruption: a blight that ignites mid-history and spreads cell-to-cell
//   · notable figures: rulers, warlords, sages, heroes and tyrants who are born,
//     act (modifying their faction / the blight) and die
//   · rise & fall: a faction that loses all its territory is marked fallen
//
// DETERMINISM CONTRACT: every random draw happens in a fixed, documented order.
// Per turn:  figure deaths → figure births → faction loop (expand → found → war)
//            → corruption spread → corruption effects → figure deeds → fall check.
// Iteration is always over deterministic orders (factions by id, figures/cells by
// array index, Sets in insertion order). Pure TypeScript, no Angular.
// ─────────────────────────────────────────────────────────────────────────────

import seedrandom from 'seedrandom';
import type {
  Cell, Faction, Figure, FigureRole, River, Settlement, World, WorldEvent, WorldSnapshot,
} from './types';

const FACTION_COLORS = ['#c0392b', '#2980b9', '#27ae60', '#8e44ad', '#e67e22', '#16a085'];

// ── Tunables ──────────────────────────────────────────────────────────────────
// Each tick is ONE real year and a world can span up to ~300 of them, so all
// per-year rates are deliberately low: the world should evolve gradually over
// centuries, not transform every year. Rates are further modulated by the ERA
// (see ERA_RATES / eraOf) and by per-world traits rolled from the seed.
const INIT_SIZE = 16;            // starting cells flood-filled per faction
const MIN_SETTLEMENT_DIST = 55;  // px; how far a new town must sit from existing ones
const FOUND_MIN_TERRITORY = 8;   // cells required before a faction founds towns
const WAR_BASE_THRESHOLD = 0.45; // attacker wins if roll > threshold (lower = stronger)
const CORRUPTION_SPREAD = 0.035; // blight creep per year — a slow, encroaching front
const FIGURE_BIRTH_PROB = 0.05;  // per alive faction per year (~1 new figure / 20 yr)
const FIGURE_LIFESPAN_MIN = 40;  // years
const FIGURE_LIFESPAN_SPAN = 36; // + [0, span) → 40..75 year lives
const BLIGHT_START_FRAC = 0.75;  // blight ignites at 75% of the world's lifespan
const HERO_ACT_PROB = 0.2;       // chance an alive hero purges blight this year
const TYRANT_ACT_PROB = 0.25;    // chance an alive tyrant feeds blight this year

// ── Eras ────────────────────────────────────────────────────────────────────
// The world's lifespan is divided into four eras (fractions of the total span).
// Each era sets the baseline yearly probabilities for the faction systems, so the
// history has a narrative arc: settle → grow → fight → rot.
type Era = 'founding' | 'expansion' | 'conflict' | 'decay';
interface EraRates {
  expand: number; // yearly chance a faction claims wild border land
  war: number;    // yearly chance a faction attempts war on a neighbour
  found: number;  // yearly chance a faction founds a town
}
const ERA_RATES: Record<Era, EraRates> = {
  founding:  { expand: 0.25, war: 0.0,  found: 0.03 },
  expansion: { expand: 0.45, war: 0.04, found: 0.06 },
  conflict:  { expand: 0.12, war: 0.14, found: 0.03 },
  decay:     { expand: 0.06, war: 0.08, found: 0.015 },
};
/** Maps a year to its era as a fraction of the world's lifespan `span`. */
function eraOf(year: number, span: number): Era {
  const t = span > 0 ? year / span : 1;
  if (t < 0.15) return 'founding';
  if (t < 0.45) return 'expansion';
  if (t < 0.75) return 'conflict';
  return 'decay';
}

// ── Name tables (deterministic fallback names; LLM can adorn later in F3) ───────
const SETTLEMENT_NAME_PARTS = {
  prefix: ['Black', 'High', 'Green', 'Red', 'White', 'Grey', 'Wic', 'Bram', 'Dun', 'Caer', 'Aber', 'Holt'],
  suffix: ['bridge', 'wick', 'ton', 'bury', 'mere', 'thorpe', 'crag', 'hollow', 'watch', 'ridge', 'bay', 'fen'],
};
const FIGURE_GIVEN = [
  'Aldric', 'Bryn', 'Cael', 'Doryn', 'Eira', 'Faelan', 'Gwyn', 'Haldor', 'Ilse', 'Joran',
  'Kara', 'Lyra', 'Maelor', 'Nessa', 'Orin', 'Perrin', 'Riona', 'Sular', 'Tamsin', 'Ulric',
  'Vetra', 'Wyl', 'Yara', 'Zorn',
];
const FIGURE_EPITHETS: Record<FigureRole, string[]> = {
  ruler:   ['the Wise', 'the Crowned', 'the Just', 'the Builder'],
  warlord: ['the Bold', 'Ironhand', 'the Conqueror', 'Bloodbanner'],
  sage:    ['the Learned', 'the Seer', 'Starwatcher', 'the Grey'],
  hero:    ['the Brave', 'Lightbringer', 'the Pure', 'Dawnblade'],
  tyrant:  ['the Cruel', 'the Blighted', 'Darkheart', 'the Vile'],
};
// Weighted role pool (rulers/warlords common; tyrants/heroes rarer & pivotal).
const ROLE_POOL: FigureRole[] = [
  'ruler', 'ruler', 'warlord', 'warlord', 'warlord', 'sage', 'sage', 'hero', 'tyrant',
];

export interface SimulationParams {
  seed: string;
  turns: number;        // world lifespan in years (1 tick = 1 year); up to ~300
  factionCount?: number; // 2..6, default 3
}

interface SimModifiers {
  expandBonus: number;     // added expansion probability (ruler)
  foundBonus: number;      // added founding probability (ruler/sage)
  warProb: number;         // added war-attempt probability (warlord/tyrant)
  warThreshold: number;    // win threshold (lower = more wins)
  corruptionResist: number; // 0..1 multiplier on incoming blight (sage)
}

/** Seeded random integer in [0, max). */
function randInt(rng: () => number, max: number): number {
  return Math.floor(rng() * max);
}

function pick<T>(rng: () => number, arr: T[]): T {
  return arr[randInt(rng, arr.length)];
}

/** Placeholder faction display name; resolved to LLM names downstream. */
function placeholderName(index: number): string {
  return `Faction ${String.fromCharCode(65 + index)}`;
}

/**
 * Picks N land cells spread apart as starting capitals (greedy max–min distance,
 * each step jittered by picking from the farthest quarter).
 */
function pickCapitals(cells: Cell[], n: number, rng: () => number): number[] {
  const land = cells.filter(c => !c.isWater);
  if (land.length < n) throw new Error('Not enough land cells for capitals');

  const chosen: Cell[] = [land[randInt(rng, land.length)]];
  while (chosen.length < n) {
    const ranked = land
      .filter(c => !chosen.some(ch => ch.id === c.id))
      .map(c => ({ c, d: Math.min(...chosen.map(ch => Math.hypot(c.x - ch.x, c.y - ch.y))) }))
      .sort((a, b) => b.d - a.d);
    const topQuarter = Math.max(1, Math.floor(ranked.length * 0.25));
    chosen.push(ranked[randInt(rng, topQuarter)].c);
  }
  return chosen.map(c => c.id);
}

/** Flood-fill initial territory from a capital (BFS, up to `size` land cells). */
function floodFillTerritory(
  startId: number, size: number, cells: Cell[], occupied: Set<number>,
): number[] {
  const territory: number[] = [];
  const queue: number[] = [startId];
  const visited = new Set<number>([startId]);
  while (queue.length > 0 && territory.length < size) {
    const id = queue.shift()!;
    if (!cells[id].isWater && !occupied.has(id)) {
      territory.push(id);
      occupied.add(id);
      for (const nb of cells[id].neighbors) {
        if (!visited.has(nb)) { visited.add(nb); queue.push(nb); }
      }
    }
  }
  return territory;
}

/** Unclaimed land neighbours of a faction's territory. */
function freeBorderCells(faction: Faction, cells: Cell[]): number[] {
  const result: number[] = [];
  for (const cellId of faction.cellIds) {
    for (const n of cells[cellId].neighbors) {
      if (!cells[n].isWater && cells[n].ownerFactionId === null) result.push(n);
    }
  }
  return [...new Set(result)];
}

/** Cells bordering the faction that belong to another faction. */
function enemyBorderCells(
  faction: Faction, cells: Cell[],
): { cellId: number; enemyFactionId: string }[] {
  const result: { cellId: number; enemyFactionId: string }[] = [];
  for (const cellId of faction.cellIds) {
    for (const n of cells[cellId].neighbors) {
      const owner = cells[n].ownerFactionId;
      if (owner !== null && owner !== faction.id) result.push({ cellId: n, enemyFactionId: owner });
    }
  }
  return [...new Map(result.map(r => [r.cellId, r])).values()];
}

/**
 * Main simulation runner. Mutates `cells` in place for ownership / corruption /
 * settlement links; returns factions, settlements, figures and the event log.
 */
export function runSimulation(
  cells: Cell[],
  params: SimulationParams,
): {
  factions: Faction[];
  settlements: Settlement[];
  figures: Figure[];
  events: WorldEvent[];
  history: WorldSnapshot[];
} {
  const { seed, turns } = params;
  const factionCount = Math.max(2, Math.min(6, params.factionCount ?? 3));
  const rng = seedrandom(seed + ':sim');
  const rand = () => rng() as number;

  const events: WorldEvent[] = [];
  const settlements: Settlement[] = [];
  const figures: Figure[] = [];
  const history: WorldSnapshot[] = [];
  let settlementCounter = 0;
  let figureCounter = 0;

  // Captures the current mutable cell state (ownership + corruption) for `year`.
  // Reads no RNG, so it never affects the determinism contract.
  const snapshot = (year: number): void => {
    history.push({
      year,
      ownerByCell: cells.map(c => c.ownerFactionId),
      corruptionByCell: cells.map(c => c.corruption),
    });
  };

  // ── Init factions + capitals ──────────────────────────────────────────────
  const capIds = pickCapitals(cells, factionCount, rand);
  const occupied = new Set<number>();
  const factions: Faction[] = capIds.map((capId, i) => ({
    id: `f${i}`,
    name: placeholderName(i),
    lore: '',
    color: FACTION_COLORS[i % FACTION_COLORS.length],
    capitalCellId: capId,
    cellIds: new Set<number>(),
    foundedYear: 0,
    status: 'alive',
    fellYear: null,
  }));

  for (const faction of factions) {
    for (const id of floodFillTerritory(faction.capitalCellId, INIT_SIZE, cells, occupied)) {
      faction.cellIds.add(id);
      cells[id].ownerFactionId = faction.id;
    }
    // Each faction's seat of power is a capital settlement.
    const cap = createSettlement(faction.capitalCellId, faction.id, 'capital', 0);
    events.push({
      year: 0, type: 'found', factionId: faction.id, cellId: faction.capitalCellId,
      settlementId: cap.id, summary: `${faction.name} establishes its capital.`,
    });
  }

  // ── Per-faction character (rolled from the seed) ───────────────────────────
  // Each realm gets an expansionism and a belligerence multiplier on the era
  // rates, so some seeds yield sprawling/warlike worlds and others stay sparse
  // and peaceful — the end-state density varies by seed, as designed.
  const traits = new Map<string, { expansion: number; war: number }>();
  for (const faction of factions) {
    traits.set(faction.id, {
      expansion: 0.65 + rand() * 0.8, // 0.65 .. 1.45
      war: 0.6 + rand() * 0.9,        // 0.60 .. 1.50
    });
  }

  // ── Corruption origins: dormant until they ignite mid-history ──────────────
  const land = cells.filter(c => !c.isWater);
  const originCount = Math.max(1, Math.min(3, Math.round(land.length / 250)));
  // Blight stays dormant until the world's twilight (decay era).
  const corruptionStartYear = Math.max(1, Math.floor(turns * BLIGHT_START_FRAC));
  // Prefer eerie ground (swamp / high mountains) for the first blight.
  const originPool = land
    .filter(c => c.biome === 'swamp' || c.biome === 'mountain' || c.biome === 'snowcap')
    .sort((a, b) => a.id - b.id);
  const origins: number[] = [];
  for (let k = 0; k < originCount; k++) {
    const poolFrom = originPool.length > 0 ? originPool : land;
    origins.push(pick(rand, poolFrom).id);
  }

  // Initial state (year 0): capitals founded + flood-filled territory, no blight.
  snapshot(0);

  // ── Turn loop ──────────────────────────────────────────────────────────────
  for (let year = 1; year <= turns; year++) {
    // (1) Figure deaths scheduled for this year.
    for (const fig of figures) {
      if (fig.deathYear === year) {
        events.push({
          year, type: 'figure_death', factionId: fig.factionId ?? 'f0', cellId: fig.homeCellId,
          figureId: fig.id, summary: `${fig.name}, ${roleNoun(fig.role)}, passes into legend.`,
        });
      }
    }

    // (2) Figure births (one chance per living faction).
    for (const faction of factions) {
      if (faction.status !== 'alive') continue;
      if (rand() < FIGURE_BIRTH_PROB) {
        const role = pick(rand, ROLE_POOL);
        const homeCellId = pickOwnedCell(faction, rand) ?? faction.capitalCellId;
        const fig = createFigure(role, faction.id, homeCellId, year);
        events.push({
          year, type: 'figure_born', factionId: faction.id, cellId: homeCellId,
          figureId: fig.id,
          summary: `${fig.name} rises among ${faction.name} as ${roleNoun(role)}.`,
        });
      }
    }

    // (3) Per-faction modifiers from living figures this turn.
    const mods = computeModifiers(factions, figures, year);
    const era = eraOf(year, turns);
    const rates = ERA_RATES[era];

    // (4) Faction systems.
    for (const faction of factions) {
      if (faction.status !== 'alive') continue;
      const m = mods.get(faction.id)!;
      const t = traits.get(faction.id)!;

      // --- Expansion --- (one cell most years; occasionally two while expanding)
      const free = freeBorderCells(faction, cells);
      if (free.length > 0 && rand() < rates.expand * t.expansion + m.expandBonus) {
        let claimCount = 1;
        if (era === 'expansion' && free.length > 1 && rand() < 0.25) claimCount = 2;
        for (let k = 0; k < claimCount && free.length > 0; k++) {
          const idx = randInt(rand, free.length);
          const [picked] = free.splice(idx, 1);
          faction.cellIds.add(picked);
          cells[picked].ownerFactionId = faction.id;
          events.push({
            year, type: 'expand', factionId: faction.id, cellId: picked,
            summary: `${faction.name} expands into ${cells[picked].name}.`,
          });
        }
      }

      // --- Settlement founding ---
      if (faction.cellIds.size >= FOUND_MIN_TERRITORY && rand() < rates.found + m.foundBonus) {
        const site = chooseSettlementSite(faction, cells, settlements, rand);
        if (site !== null) {
          const town = createSettlement(site, faction.id, 'town', year);
          events.push({
            year, type: 'found_settlement', factionId: faction.id, cellId: site,
            settlementId: town.id,
            summary: `${faction.name} founds the town of ${town.name}.`,
          });
        }
      }

      // --- War ---
      const borders = enemyBorderCells(faction, cells);
      if (borders.length > 0 && rand() < rates.war * t.war + m.warProb) {
        const target = borders[randInt(rand, borders.length)];
        const roll = rand();
        if (roll > m.warThreshold) {
          const loser = factions.find(f => f.id === target.enemyFactionId)!;
          loser.cellIds.delete(target.cellId);
          faction.cellIds.add(target.cellId);
          cells[target.cellId].ownerFactionId = faction.id;
          let summary = `${faction.name} conquers ${cells[target.cellId].name} from ${loser.name} (roll ${roll.toFixed(2)}).`;
          // A settlement on the conquered cell is sacked.
          const sack = settlements.find(
            s => s.cellId === target.cellId && (s.status === 'thriving' || s.status === 'declining'),
          );
          if (sack) {
            sack.status = 'ruined';
            sack.fellYear = year;
            sack.population = 0;
            summary += ` ${sack.name} is put to the torch.`;
            events.push({
              year, type: 'fall_settlement', factionId: faction.id, cellId: target.cellId,
              settlementId: sack.id,
              summary: `${sack.name} is sacked by ${faction.name} and left in ruin.`,
            });
          }
          events.push({
            year, type: 'war', factionId: faction.id, cellId: target.cellId, summary,
          });
        }
      }
    }

    // (5) Corruption: ignite origins, then spread one ring.
    if (year >= corruptionStartYear) {
      for (const o of origins) {
        if (cells[o].corruption === 0) {
          cells[o].corruption = 1;
          events.push({
            year, type: 'corruption', factionId: cells[o].ownerFactionId ?? 'f0', cellId: o,
            summary: `A blight wells up at ${cells[o].name}, and the land begins to rot.`,
          });
        }
      }
      spreadCorruption(cells, mods, rand);
    }

    // (6) Corruption effects: settlements abandoned to the blight.
    for (const s of settlements) {
      if ((s.status === 'thriving' || s.status === 'declining') &&
          cells[s.cellId].corruption > 0.55 && rand() < 0.5) {
        s.status = 'abandoned';
        s.fellYear = year;
        s.population = 0;
        events.push({
          year, type: 'fall_settlement', factionId: s.factionId ?? 'f0', cellId: s.cellId,
          settlementId: s.id,
          summary: `${s.name} is abandoned, swallowed by the creeping blight.`,
        });
      }
    }
    growSettlements(settlements, cells);

    // (7) Figure deeds: heroes cleanse, tyrants spread the blight. Gated per
    // year so a long-lived figure acts a handful of times, not every single year.
    for (const fig of figures) {
      if (!isAlive(fig, year)) continue;
      if (fig.role === 'hero' && rand() < HERO_ACT_PROB) heroPurge(fig, cells, events, year);
      // Tyrants only feed the blight once it has woken (decay era), so it stays a
      // late-history menace rather than rotting the world from the start.
      else if (fig.role === 'tyrant' && year >= corruptionStartYear && rand() < TYRANT_ACT_PROB) {
        tyrantBlight(fig, cells, events, year);
      }
    }

    // (8) Rise & fall: a faction with no territory has fallen.
    for (const faction of factions) {
      if (faction.status === 'alive' && faction.cellIds.size === 0) {
        faction.status = 'fallen';
        faction.fellYear = year;
        const cap = settlements.find(s => s.cellId === faction.capitalCellId && s.factionId === faction.id);
        if (cap && cap.status !== 'ruined') { cap.status = 'ruined'; cap.fellYear = year; cap.population = 0; }
        events.push({
          year, type: 'faction_fall', factionId: faction.id, cellId: faction.capitalCellId,
          summary: `${faction.name} is no more; its last holdings have fallen.`,
        });
      }
    }

    // (9) Seal this year's state for the time slider (F4).
    snapshot(year);
  }

  return { factions, settlements, figures, events, history };

  // ── Closures (share counters/tables; all draws stay in the documented order) ─

  function createSettlement(
    cellId: number, factionId: string, tier: Settlement['tier'], year: number,
  ): Settlement {
    const name = pick(rand, SETTLEMENT_NAME_PARTS.prefix) + pick(rand, SETTLEMENT_NAME_PARTS.suffix);
    const s: Settlement = {
      id: `s${settlementCounter++}`,
      name, cellId, factionId, tier, status: 'thriving', foundedYear: year,
      fellYear: null, population: tier === 'capital' ? 120 : 25,
    };
    settlements.push(s);
    cells[cellId].settlementId = s.id;
    return s;
  }

  function createFigure(
    role: FigureRole, factionId: string, homeCellId: number, year: number,
  ): Figure {
    const name = `${pick(rand, FIGURE_GIVEN)} ${pick(rand, FIGURE_EPITHETS[role])}`;
    const lifespan = FIGURE_LIFESPAN_MIN + randInt(rand, FIGURE_LIFESPAN_SPAN); // 40..75 years
    const fig: Figure = {
      id: `fig${figureCounter++}`,
      name, role, factionId, homeCellId, bornYear: year,
      deathYear: year + lifespan, deeds: [],
    };
    figures.push(fig);
    return fig;
  }
}

// ── System helpers (pure, deterministic given their rng argument) ───────────────

function roleNoun(role: FigureRole): string {
  return { ruler: 'a ruler', warlord: 'a warlord', sage: 'a sage', hero: 'a hero', tyrant: 'a tyrant' }[role];
}

function isAlive(fig: Figure, year: number): boolean {
  return year >= fig.bornYear && (fig.deathYear === null || year < fig.deathYear);
}

/** Picks an owned land cell for a faction (capital biased), or null. */
function pickOwnedCell(faction: Faction, rng: () => number): number | null {
  const ids = [...faction.cellIds];
  if (ids.length === 0) return null;
  // 40% of the time, anchor on the capital for narrative weight.
  if (rng() < 0.4) return faction.capitalCellId;
  return ids[Math.floor(rng() * ids.length)];
}

/** Aggregates living-figure effects into per-faction modifiers for this turn. */
function computeModifiers(
  factions: Faction[], figures: Figure[], year: number,
): Map<string, SimModifiers> {
  const mods = new Map<string, SimModifiers>();
  for (const f of factions) {
    // All four bonuses start neutral; living figures add to them. War/expand
    // probabilities are now additive bonuses on top of the era baseline rates.
    mods.set(f.id, {
      expandBonus: 0, foundBonus: 0,
      warProb: 0, warThreshold: WAR_BASE_THRESHOLD, corruptionResist: 1,
    });
  }
  for (const fig of figures) {
    if (!isAlive(fig, year) || !fig.factionId) continue;
    const m = mods.get(fig.factionId);
    if (!m) continue;
    switch (fig.role) {
      case 'ruler':   m.expandBonus += 0.08; m.foundBonus += 0.05; break;
      case 'warlord': m.warProb += 0.12; m.warThreshold = Math.max(0.25, m.warThreshold - 0.15); break;
      case 'sage':    m.foundBonus += 0.04; m.corruptionResist = Math.min(m.corruptionResist, 0.6); break;
      case 'tyrant':  m.warProb += 0.08; break;
      case 'hero':    break; // hero acts directly in the corruption phase
    }
  }
  return mods;
}

/** Chooses a buildable site: owned, low-corruption land far from other settlements. */
function chooseSettlementSite(
  faction: Faction, cells: Cell[], settlements: Settlement[], rng: () => number,
): number | null {
  const candidates = [...faction.cellIds].filter(id => {
    const c = cells[id];
    if (c.settlementId !== null || c.corruption > 0.3) return false;
    return settlements.every(s => Math.hypot(c.x - cells[s.cellId].x, c.y - cells[s.cellId].y) >= MIN_SETTLEMENT_DIST);
  });
  if (candidates.length === 0) return null;
  return candidates[Math.floor(rng() * candidates.length)];
}

/** Spreads corruption one ring outward (snapshot → deltas → apply, deterministic). */
function spreadCorruption(cells: Cell[], mods: Map<string, SimModifiers>, rng: () => number): void {
  const snapshot = cells.map(c => c.corruption);
  const delta = new Array<number>(cells.length).fill(0);
  for (let i = 0; i < cells.length; i++) {
    if (snapshot[i] < 0.15) continue;
    for (const n of cells[i].neighbors) {
      if (cells[n].isWater) continue;
      const resist = cells[n].ownerFactionId ? (mods.get(cells[n].ownerFactionId)!.corruptionResist) : 1;
      delta[n] += snapshot[i] * CORRUPTION_SPREAD * (0.6 + 0.8 * rng()) * resist;
    }
  }
  for (let i = 0; i < cells.length; i++) {
    if (delta[i] > 0) cells[i].corruption = Math.min(1, cells[i].corruption + delta[i]);
  }
}

/** A hero cleanses corrupted cells near home, logging a deed. (Gating is external.) */
function heroPurge(
  fig: Figure, cells: Cell[], events: WorldEvent[], year: number,
): void {
  const home = cells[fig.homeCellId];
  const targets = cells
    .filter(c => c.corruption > 0.3 && Math.hypot(c.x - home.x, c.y - home.y) < 90)
    .sort((a, b) => a.id - b.id)
    .slice(0, 4);
  if (targets.length === 0) return;
  for (const c of targets) c.corruption = Math.max(0, c.corruption - 0.4);
  const deed = `In year ${year}, ${fig.name} drove back the blight near ${home.name}.`;
  fig.deeds.push(deed);
  events.push({
    year, type: 'purge', factionId: fig.factionId ?? 'f0', cellId: fig.homeCellId,
    figureId: fig.id, summary: deed,
  });
}

/** A tyrant seeds fresh blight around their seat of power. (Gating is external.) */
function tyrantBlight(
  fig: Figure, cells: Cell[], events: WorldEvent[], year: number,
): void {
  const home = cells[fig.homeCellId];
  home.corruption = Math.min(1, home.corruption + 0.4);
  for (const n of home.neighbors) {
    if (!cells[n].isWater) cells[n].corruption = Math.min(1, cells[n].corruption + 0.2);
  }
  const deed = `In year ${year}, ${fig.name} fed the blight at ${home.name}.`;
  fig.deeds.push(deed);
  events.push({
    year, type: 'corruption', factionId: fig.factionId ?? 'f0', cellId: fig.homeCellId,
    figureId: fig.id, summary: deed,
  });
}

/** Settlements grow while healthy; corruption stunts them and can demote tiers. */
function growSettlements(settlements: Settlement[], cells: Cell[]): void {
  for (const s of settlements) {
    if (s.status !== 'thriving' && s.status !== 'declining') continue;
    const corruption = cells[s.cellId].corruption;
    s.status = corruption > 0.35 ? 'declining' : 'thriving';
    // Slow growth — a town needs decades of peace to rise to a city.
    s.population = Math.max(0, s.population + (s.status === 'thriving' ? 2 : -2));
    if (s.tier === 'town' && s.population >= 60) s.tier = 'city';
  }
}

/**
 * Builds a complete World object from terrain cells and simulation output.
 */
export function buildWorld(
  seed: string,
  cells: Cell[],
  rivers: River[],
  factions: Faction[],
  settlements: Settlement[],
  figures: Figure[],
  events: WorldEvent[],
  turns: number,
  history: WorldSnapshot[] = [],
): World {
  return {
    seed,
    width: 0,
    height: 0,
    cells,
    rivers,
    factions,
    settlements,
    figures,
    events,
    currentYear: turns,
    history,
  };
}
