// ─────────────────────────────────────────────────────────────────────────────
// WorldGeneratorService — orchestrates terrain + simulation + LLM enrichment.
// ─────────────────────────────────────────────────────────────────────────────

import { Injectable } from '@angular/core';
import { generateTerrain } from '../../engine/terrain';
import { runSimulation, buildWorld } from '../../engine/simulation';
import type { World } from '../../engine/types';
import { LlmService } from './llm.service';
import type { LlmResult, FlavourConfig } from './llm.service';

export interface GenerationParams {
  seed: string;
  cellCount?: number;
  seaLevel?: number;
  turns?: number;
  factionCount?: number;
  width?: number;
  height?: number;
  /** Optional BYO-key LLM flavour (tone + credentials). Omit for deterministic naming. */
  flavour?: FlavourConfig;
}

@Injectable({ providedIn: 'root' })
export class WorldGeneratorService {
  constructor(private llm: LlmService) {}

  /**
   * Full pipeline: terrain → simulation → LLM enrichment.
   * Returns the enriched World plus raw LlmResult for the UI.
   */
  async generate(params: GenerationParams): Promise<{ world: World; llm: LlmResult }> {
    const {
      seed,
      cellCount = 400,
      seaLevel = 0.4,
      turns = 10,
      factionCount = 3,
      width = 800,
      height = 600,
      flavour,
    } = params;

    // 1. Terrain
    const { cells, rivers } = generateTerrain({ seed, width, height, cellCount, seaLevel });

    // 2. Simulation
    const { factions, settlements, figures, events, history } = runSimulation(cells, {
      seed, turns, factionCount,
    });

    // 3. Build world
    const world = buildWorld(seed, cells, rivers, factions, settlements, figures, events, turns, history);
    world.width = width;
    world.height = height;

    // 4. LLM enrichment (optional BYO-key; deterministic fallback otherwise)
    const llmResult = await this.llm.enrichWorld(world, flavour);

    // The engine names factions with stable placeholders ("Faction A", "Faction B", …)
    // by index. Capture them before overwriting so we can relabel event summaries.
    const placeholders = world.factions.map((_, i) => `Faction ${String.fromCharCode(65 + i)}`);

    // Apply LLM names back to factions
    for (const llmFaction of llmResult.factions) {
      const faction = world.factions.find(f => f.id === llmFaction.factionId);
      if (faction) {
        faction.name = llmFaction.name;
        faction.lore = llmFaction.lore;
      }
    }

    // Sync each faction's capital settlement name with the LLM capital name so the
    // map label and the settlement panel agree.
    for (const llmFaction of llmResult.factions) {
      const cap = world.settlements.find(
        s => s.tier === 'capital' && s.factionId === llmFaction.factionId,
      );
      if (cap) cap.name = llmFaction.capitalName;
    }

    // Replaces every faction placeholder ("Faction A", …) with the real name.
    // Applied to all generated prose so engine-authored text and LLM/fallback
    // text that echoes the event log both read with the proper names.
    const resolve = (text: string): string => {
      let out = text;
      for (let i = 0; i < world.factions.length; i++) {
        out = out.split(placeholders[i]).join(world.factions[i].name);
      }
      return out;
    };

    // Apply LLM lore back onto settlements and figures, anchored by id (F3).
    const settlementLore = new Map(llmResult.settlements?.map(s => [s.id, s.lore]) ?? []);
    for (const s of world.settlements) {
      const lore = settlementLore.get(s.id);
      if (lore) s.lore = resolve(lore);
    }
    const figureLore = new Map(llmResult.figures?.map(f => [f.id, f.lore]) ?? []);
    for (const f of world.figures) {
      const lore = figureLore.get(f.id);
      if (lore) f.lore = resolve(lore);
    }

    // Re-label event summaries, chronicle and legends with the real faction names.
    for (const event of world.events) event.summary = resolve(event.summary);
    llmResult.chronicle = resolve(llmResult.chronicle);
    for (const legend of llmResult.legends ?? []) legend.text = resolve(legend.text);
    for (const era of llmResult.eraChronicles ?? []) {
      era.ageName = resolve(era.ageName);
      era.text = resolve(era.text);
    }

    return { world, llm: llmResult };
  }
}
