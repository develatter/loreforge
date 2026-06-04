// ─────────────────────────────────────────────────────────────────────────────
// LLM Service — sends a compact DTO to the backend for naming and lore.
//
// ARCHITECTURE:
//   The Angular frontend calls the local backend (POST /api/enrich) via a
//   proxied fetch. The backend (server/index.ts) holds OPENAI_API_KEY and
//   calls OpenAI server-side — the key NEVER reaches the browser.
//
// HOW TO ACTIVATE OPENAI:
//   1. Copy .env.example → .env at the project root.
//   2. Fill in OPENAI_API_KEY=sk-...
//   3. Start backend + frontend together:  npm run dev
//
// FALLBACK (two layers):
//   1. If the backend returns a successful response using its own fallback
//      (no key on the server), the app still gets deterministic names.
//   2. If the fetch itself fails (backend down), the frontend runs
//      buildFallbackResult() locally so the app works fully offline.
// ─────────────────────────────────────────────────────────────────────────────

import { Injectable } from '@angular/core';
import type { World } from '../../engine/types';
import {
  buildFallbackResult,
  type LlmResult,
  type EnrichDto,
} from '../../engine/lore-fallback';

// Re-export for consumers that import from this service
export type {
  FactionLlmData, LlmResult, LoreEntry, Legend, EraChronicle, EraKey,
} from '../../engine/lore-fallback';
export { eraKeyForYear } from '../../engine/lore-fallback';

/**
 * Optional, user-supplied LLM credentials + tone (BYO-key). When omitted (or no
 * apiKey), the app uses the deterministic fallback and never hits the network.
 * The key is sent to our backend per request only; it is never stored, logged,
 * put in the share URL, or used as part of the lore cache key.
 */
export interface FlavourConfig {
  tone?: string;   // short style hint ("runepunk", "dark elves", "high magic"…)
  baseUrl: string; // OpenAI-compatible base URL (e.g. https://api.openai.com/v1)
  model: string;   // model name (e.g. gpt-4o-mini, deepseek-chat…)
  apiKey: string;  // the user's API key
}

// ── Angular Service ───────────────────────────────────────────────────────────

@Injectable({ providedIn: 'root' })
export class LlmService {
  /**
   * Generates names and lore for all factions in the world.
   *
   * Sends a compact DTO (no Sets, no heavy Cell arrays) to POST /api/enrich.
   * The backend calls OpenAI if it has an API key; otherwise it returns the
   * same deterministic fallback names.
   *
   * If the fetch itself fails (backend unavailable), the frontend falls back
   * to buildFallbackResult() locally, so the app always works end-to-end.
   */
  async enrichWorld(world: World, flavour?: FlavourConfig): Promise<LlmResult> {
    const hint = flavour?.tone?.trim().slice(0, 200) || undefined;
    const dto: EnrichDto = {
      seed: world.seed,
      currentYear: world.currentYear,
      description: hint,
      factions: world.factions.map(f => ({
        id: f.id,
        capitalCellId: f.capitalCellId,
        cellCount: f.cellIds.size,
      })),
      settlements: world.settlements.map(s => ({
        id: s.id,
        name: s.name,
        tier: s.tier,
        status: s.status,
        factionId: s.factionId,
        foundedYear: s.foundedYear,
        fellYear: s.fellYear,
        biome: world.cells[s.cellId]?.biome ?? 'grassland',
      })),
      figures: world.figures.map(f => ({
        id: f.id,
        name: f.name,
        role: f.role,
        factionId: f.factionId,
        bornYear: f.bornYear,
        deathYear: f.deathYear,
        deeds: f.deeds,
      })),
      events: world.events.slice(0, 60).map(e => ({
        year: e.year,
        type: e.type,
        summary: e.summary,
      })),
    };

    // Flavour is OPTIONAL (BYO-key): with no credentials we never touch the
    // network — the deterministic fallback names the world from its World name.
    if (!flavour || !flavour.apiKey?.trim() || !flavour.model?.trim()) {
      return buildFallbackResult(dto);
    }

    // Lore cache: the DTO (world + tone) fully determines the lore, so re-opening
    // the same world serves the stored result without re-calling the API. Keyed
    // by a hash of the DTO ONLY — the API key is never part of the cache key.
    const dtoBody = JSON.stringify(dto);
    const cacheKey = `lore:${hash(dtoBody)}`;
    const cached = readCache(cacheKey);
    if (cached) return cached;

    // The key travels to OUR backend per request only; the backend uses it to
    // call the OpenAI-compatible endpoint and never stores or logs it.
    let response: Response;
    try {
      response = await fetch('/api/enrich', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          dto,
          provider: {
            baseUrl: flavour.baseUrl?.trim() || 'https://api.openai.com/v1',
            model: flavour.model.trim(),
            apiKey: flavour.apiKey.trim(),
          },
        }),
      });
    } catch (err) {
      // Backend unreachable → silent deterministic fallback (offline still works).
      console.warn('[LlmService] Backend unreachable, using local fallback:', err);
      return buildFallbackResult(dto);
    }

    // A 400 is a validation rejection (e.g. blocked endpoint) — surface it to the
    // user rather than silently dropping their flavour choice.
    if (response.status === 400) {
      const body = await response.json().catch(() => ({}) as { error?: string });
      throw new Error(body?.error || 'The flavour endpoint was rejected.');
    }
    if (!response.ok) {
      console.warn('[LlmService] Enrichment HTTP', response.status, '→ deterministic fallback');
      return buildFallbackResult(dto);
    }

    const result = (await response.json()) as LlmResult;
    // Don't cache a failed-flavour fallback (it carries a warning): the user may
    // fix their key/model and retry the same world, which must re-hit the API.
    if (!result.warning) writeCache(cacheKey, result);
    return result;
  }
}

// ── Lore cache (localStorage) ──────────────────────────────────────────────────

/** djb2 string hash → short, stable cache key (collision risk negligible here). */
function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function readCache(key: string): LlmResult | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as LlmResult) : null;
  } catch {
    return null; // storage unavailable or corrupt entry
  }
}

function writeCache(key: string, result: LlmResult): void {
  try {
    localStorage.setItem(key, JSON.stringify(result));
  } catch {
    // Quota exceeded or storage unavailable — caching is best-effort.
  }
}
