// ─────────────────────────────────────────────────────────────────────────────
// lore-fallback.ts — Deterministic fallback lore generation (no LLM).
//
// Pure TypeScript module, no Angular or Node-only dependencies.
// Importable from both the frontend (src/app/services/llm.service.ts) and
// the backend (server/index.ts) so there is a single source of truth.
//
// Determinism guarantee: same seed → same names → same lore, always.
//
// F3: the LLM ADORNS (lore) but does NOT rename. The engine owns the names of
// factions/settlements/figures; the LLM (or this fallback) returns text anchored
// to their IDs: faction names+lore, per-settlement lore, per-figure lore, a set
// of "legends" woven from key events, and the world chronicle.
// ─────────────────────────────────────────────────────────────────────────────

import seedrandom from 'seedrandom';

// ── LLM result shape (what /api/enrich returns) ───────────────────────────────

export interface FactionLlmData {
  factionId: string;
  name: string;
  capitalName: string;
  lore: string;
}

/** Lore anchored to an entity id (settlement or figure). */
export interface LoreEntry {
  id: string;
  lore: string;
}

/** A short epic vignette woven from the event log. */
export interface Legend {
  title: string;
  text: string;
}

/** The four eras of a world's lifespan (mirror of the simulation's eras). */
export type EraKey = 'founding' | 'expansion' | 'conflict' | 'decay';

/** One chapter of the chronicle, scoped to an era. The UI shows the chapter for
 *  the era the time slider is currently in, swapping as the year changes. */
export interface EraChronicle {
  era: EraKey;
  ageName: string; // an evocative "Age of …" title for this era of THIS world
  text: string;    // 2-3 sentences narrating that era, continuous with the others
}

export interface LlmResult {
  factions: FactionLlmData[];
  settlements: LoreEntry[];
  figures: LoreEntry[];
  legends: Legend[];
  chronicle: string;                 // whole-age summary (kept for fallback/back-compat)
  eraChronicles: EraChronicle[];     // one chapter per era (founding→decay)
  // Set ONLY when the user enabled AI flavour but the LLM call failed: the result
  // is the deterministic fallback and this explains why, so the UI can tell the
  // user (instead of silently showing fallback names as if the model had run).
  warning?: string;
}

// ── Era boundaries (fractions of the world's lifespan) ────────────────────────
const ERA_BOUNDS: { era: EraKey; lo: number; hi: number }[] = [
  { era: 'founding', lo: 0, hi: 0.15 },
  { era: 'expansion', lo: 0.15, hi: 0.45 },
  { era: 'conflict', lo: 0.45, hi: 0.75 },
  { era: 'decay', lo: 0.75, hi: 1 },
];

/** Maps a year to its era key (same cutoffs the simulation uses). */
export function eraKeyForYear(year: number, currentYear: number): EraKey {
  const t = currentYear > 0 ? year / currentYear : 1;
  if (t < 0.15) return 'founding';
  if (t < 0.45) return 'expansion';
  if (t < 0.75) return 'conflict';
  return 'decay';
}

// ── Compact DTO used in POST /api/enrich (avoids sending Sets over the wire) ──

export interface FactionDto {
  id: string;
  capitalCellId: number;
  cellCount: number;
}

export interface SettlementDto {
  id: string;
  name: string;          // engine name — LLM anchors lore to it, never renames
  tier: string;
  status: string;
  factionId: string | null;
  foundedYear: number;
  fellYear: number | null;
  biome: string;
}

export interface FigureDto {
  id: string;
  name: string;          // engine name
  role: string;
  factionId: string | null;
  bornYear: number;
  deathYear: number | null;
  deeds: string[];
}

export interface EventDto {
  year: number;
  type: string;
  summary?: string;
}

export interface EnrichDto {
  seed: string;
  currentYear: number;
  factions: FactionDto[];
  settlements: SettlementDto[];
  figures: FigureDto[];
  events: EventDto[];
  /** Optional free-text style hint from the creator (tone only, never overrides facts). */
  description?: string;
}

// ── Name tables ───────────────────────────────────────────────────────────────

const FACTION_NAME_PARTS = {
  prefix: ['Iron', 'Silver', 'Stone', 'Ember', 'Frost', 'Storm', 'Dawn', 'Ash', 'Oak', 'Moon'],
  suffix: ['hold', 'vale', 'reach', 'mark', 'keep', 'haven', 'ford', 'moor', 'fell', 'gate'],
};

const CAPITAL_NAME_PARTS = {
  prefix: ['Ar', 'Vel', 'Tor', 'Nim', 'Eld', 'Gal', 'Bran', 'Kar', 'Mor', 'Thu'],
  suffix: ['eth', 'ath', 'on', 'en', 'iel', 'aer', 'ost', 'wyn', 'dor', 'var'],
};

const LORE_TEMPLATES: Array<(name: string, capital: string) => string> = [
  (name, capital) =>
    `${name} rose from the hills around ${capital}, a proud people who carved their kingdom from stone and shadow. ` +
    `Their warriors are feared, their smiths legendary, and their memory long.`,
  (name, capital) =>
    `${name} first gathered at the crossroads of ${capital}, a merchant culture turned empire. ` +
    `Coin and contract bind their alliance; their libraries hold secrets older than their oldest king.`,
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function deterministicName(
  parts: { prefix: string[]; suffix: string[] },
  rng: () => number,
): string {
  const p = parts.prefix[Math.floor(rng() * parts.prefix.length)];
  const s = parts.suffix[Math.floor(rng() * parts.suffix.length)];
  return p + s;
}

function biomeDesc(biome: string): string {
  const m: Record<string, string> = {
    ocean: 'the open sea', coast: 'a sheltered shore', beach: 'pale sands',
    desert: 'a sea of dunes', savanna: 'golden grasslands', shrubland: 'thorny scrub',
    grassland: 'rolling meadows', forest: 'deep woodland', rainforest: 'steaming jungle',
    taiga: 'cold pine forest', tundra: 'frozen barrens', snow: 'endless snow',
    swamp: 'fetid marshes', mountain: 'high crags', snowcap: 'icebound peaks',
  };
  return m[biome] ?? 'wild country';
}

const ROLE_BLURB: Record<string, string> = {
  ruler: 'ruled with a steady hand',
  warlord: 'led the host to war',
  sage: 'kept the old learning alive',
  hero: 'stood against the dark',
  tyrant: 'bound the people in fear',
};

function settlementLore(s: SettlementDto): string {
  const where = biomeDesc(s.biome);
  if (s.status === 'ruined') {
    return `Once ${s.name} stood proud upon ${where}; in year ${s.fellYear ?? '?'} it was put to the torch, and only blackened stones remain.`;
  }
  if (s.status === 'abandoned') {
    return `${s.name} was raised in year ${s.foundedYear} on ${where}, but its people fled the creeping blight; now silence keeps its empty halls.`;
  }
  if (s.tier === 'capital') {
    return `${s.name}, seat of power since year ${s.foundedYear}, crowns ${where}. Its banners are the first a traveller sees and the last a foe forgets.`;
  }
  if (s.tier === 'city') {
    return `${s.name} swelled from a frontier town into a thriving city upon ${where}, its markets loud and its walls thick.`;
  }
  return `${s.name}, a modest town founded in year ${s.foundedYear} amid ${where}, where life turns with the seasons.`;
}

function figureLore(f: FigureDto): string {
  const blurb = ROLE_BLURB[f.role] ?? 'left a mark on the age';
  const span = f.deathYear !== null
    ? `From year ${f.bornYear} to ${f.deathYear},`
    : `Since year ${f.bornYear},`;
  const deed = f.deeds.length > 0 ? ` Chronicles recall how ${f.deeds[0].replace(/^In year \d+, /, '')}` : '';
  return `${span} ${f.name} ${blurb}.${deed}`;
}

// ── Legends: weave a few epic vignettes from the event log ─────────────────────

const EPIC_TYPES = new Set(['war', 'fall_settlement', 'faction_fall', 'corruption', 'purge', 'figure_death']);

function legendTitle(type: string): string {
  switch (type) {
    case 'war': return 'A Border Drowned in Blood';
    case 'fall_settlement': return 'The Fall of a Hearth';
    case 'faction_fall': return 'The End of a People';
    case 'corruption': return 'The Blight Awakens';
    case 'purge': return 'A Light Against the Dark';
    case 'figure_death': return 'A Legend Laid to Rest';
    default: return 'A Turn of the Age';
  }
}

function buildLegends(events: EventDto[]): Legend[] {
  const epic = events.filter(e => EPIC_TYPES.has(e.type) && e.summary);
  if (epic.length === 0) return [];
  // Pick up to 4 vignettes spread across the timeline (deterministic stride).
  const max = Math.min(4, epic.length);
  const stride = Math.max(1, Math.floor(epic.length / max));
  const picks: EventDto[] = [];
  for (let i = 0; i < epic.length && picks.length < max; i += stride) picks.push(epic[i]);
  return picks.map(e => {
    // Keep faction placeholders intact (resolved to real names downstream) and
    // drop the gamey combat roll from the prose.
    const summary = e.summary!.replace(/\s*\(roll [\d.]+\)/, '');
    return {
      title: legendTitle(e.type),
      text: `In year ${e.year}, ${summary} So the bards still sing of it.`,
    };
  });
}

// ── Era chronicles: a deterministic chapter per era from the event log ─────────

const AGE_NAMES: Record<EraKey, string[]> = {
  founding:  ['The Founding', 'The First Dawn', 'Age of Settling', 'The Dawn of Realms'],
  expansion: ['Age of Banners', 'The Widening Reach', 'Age of Ambition', 'The Spreading'],
  conflict:  ['Age of the Sword', 'The Sundering', 'Age of Blood', 'The Warring Years'],
  decay:     ['Age of the Blight', 'The Long Twilight', 'Age of Rot', 'The Fading'],
};

function eraText(
  era: EraKey,
  c: { expand: number; war: number; found: number; fall: number; corruption: number; figures: number; factionFall: number },
  powers: string,
): string {
  switch (era) {
    case 'founding': {
      let s = `In the founding years, ${powers} took root and raised their first halls.`;
      if (c.found > 0) s += ` Some ${c.found} settlements were established across the young land.`;
      if (c.expand > 0) s += ` Their banners began to creep into the surrounding wilds.`;
      return s;
    }
    case 'expansion': {
      if (c.expand === 0 && c.found === 0 && c.war === 0) {
        return `The realms held their borders through these years, growing inward rather than out.`;
      }
      let s = `As the realms grew bold, ${c.expand} new territories were claimed`;
      s += c.found > 0 ? ` and ${c.found} towns founded.` : `.`;
      s += c.war > 0 ? ` The first true clashes flared along the frontiers.` : ` Peace, for the most part, still held.`;
      return s;
    }
    case 'conflict': {
      if (c.war === 0 && c.fall === 0) {
        return `An uneasy calm lay over the powers, though every court sharpened its knives.`;
      }
      let s = `The age turned to iron: ${c.war} wars were waged`;
      s += c.fall > 0 ? `, and ${c.fall} settlements fell to fire and ruin.` : `.`;
      if (c.figures > 0) s += ` Warlords and heroes rose to meet the hour.`;
      return s;
    }
    case 'decay': {
      if (c.corruption === 0 && c.factionFall === 0 && c.fall === 0) {
        return `The world wound down in quiet — no great rot, no final war, only the slow weight of years.`;
      }
      let s = c.corruption > 0
        ? `In the long twilight a blight crept across the land`
        : `In the long twilight the old powers waned`;
      if (c.factionFall > 0) s += `; ${c.factionFall} powers guttered out`;
      if (c.fall > 0) s += `, and ${c.fall} settlements were left to silence`;
      return s + `.`;
    }
  }
}

function buildEraChronicles(dto: EnrichDto, powers: string, rand: () => number): EraChronicle[] {
  const W = dto.currentYear;
  const ev = dto.events ?? [];
  return ERA_BOUNDS.map((b) => {
    const lo = Math.floor(b.lo * W);
    const hi = b.era === 'decay' ? W + 1 : Math.floor(b.hi * W);
    const inEra = ev.filter((e) => e.year >= lo && e.year < hi);
    const count = (t: string) => inEra.filter((e) => e.type === t).length;
    const c = {
      expand: count('expand'),
      war: count('war'),
      found: count('found_settlement'),
      fall: count('fall_settlement'),
      corruption: count('corruption'),
      figures: count('figure_born'),
      factionFall: count('faction_fall'),
    };
    const ageNames = AGE_NAMES[b.era];
    const ageName = ageNames[Math.floor(rand() * ageNames.length)];
    return { era: b.era, ageName, text: eraText(b.era, c, powers) };
  });
}

// ── Main export ───────────────────────────────────────────────────────────────

/**
 * Generates deterministic names (factions) and lore (everything) from a compact DTO.
 * The LLM path returns the same shape; this is the offline / no-key fallback.
 */
export function buildFallbackResult(dto: EnrichDto): LlmResult {
  const rng = seedrandom(dto.seed + ':llm-fallback');
  const rand = () => rng() as number;

  const factions: FactionLlmData[] = dto.factions.map((f, i) => {
    const name = deterministicName(FACTION_NAME_PARTS, rand);
    const capitalName = deterministicName(CAPITAL_NAME_PARTS, rand);
    const loreTemplate = LORE_TEMPLATES[i % LORE_TEMPLATES.length];
    return { factionId: f.id, name, capitalName, lore: loreTemplate(name, capitalName) };
  });

  const settlements: LoreEntry[] = (dto.settlements ?? []).map(s => ({
    id: s.id, lore: settlementLore(s),
  }));

  const figures: LoreEntry[] = (dto.figures ?? []).map(f => ({
    id: f.id, lore: figureLore(f),
  }));

  const legends = buildLegends(dto.events ?? []);

  const ev = dto.events ?? [];
  const warEvents = ev.filter(e => e.type === 'war').length;
  const expandEvents = ev.filter(e => e.type === 'expand').length;
  const foundedEvents = ev.filter(e => e.type === 'found_settlement').length;
  const fallenEvents = ev.filter(e => e.type === 'fall_settlement').length;
  const blightEvents = ev.filter(e => e.type === 'corruption').length;
  const figureEvents = ev.filter(e => e.type === 'figure_born').length;

  const names = factions.map(f => f.name);
  const powers =
    names.length <= 1 ? (names[0] ?? 'a single power')
      : names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];

  const chronicle =
    `Over ${dto.currentYear} years, ${factions.length} powers rose in this world — ${powers}. ` +
    `Expansion was relentless: ${expandEvents} territories changed hands through settlement, ` +
    `while ${warEvents} battles reshaped borders in blood. ` +
    `${foundedEvents} towns were raised and ${fallenEvents} fell to war or rot. ` +
    (blightEvents > 0 ? `A creeping blight scarred the land. ` : '') +
    (figureEvents > 0 ? `${figureEvents} figures of legend rose to shape the age. ` : '') +
    `The land remembers every footfall, every fire, every treaty broken at dawn.`;

  const eraChronicles = buildEraChronicles(dto, powers, rand);

  return { factions, settlements, figures, legends, chronicle, eraChronicles };
}
