// ─────────────────────────────────────────────────────────────────────────────
// server/index.ts — Express backend for LLM enrichment (BYO-key).
//
// PRODUCTION MODEL: the server holds NO API key. Each request carries the user's
// own OpenAI-compatible credentials (baseUrl + model + apiKey) in the body; the
// server uses them for that one call and never stores or logs them. If a request
// has no credentials (flavour disabled), it returns the deterministic fallback —
// the same one the frontend can produce offline.
//
// Configuration via environment variables:
//   PORT              — HTTP port (default: 3000)
//   STATIC_DIR        — optional path to the built SPA to serve (production)
//
// Start:  node --import tsx server/index.ts   (or: npm run start:server)
// ─────────────────────────────────────────────────────────────────────────────

import 'dotenv/config';
import express, { Request, Response } from 'express';
import cors from 'cors';
import path from 'node:path';
import dns from 'node:dns/promises';
import net from 'node:net';
import OpenAI from 'openai';
import {
  buildFallbackResult,
  type EnrichDto,
  type LlmResult,
  type LoreEntry,
  type Legend,
  type EraChronicle,
  type EraKey,
} from '../src/engine/lore-fallback.js';

// ── Per-request, user-supplied LLM credentials (never persisted/logged) ────────
interface Provider {
  baseUrl: string;
  model: string;
  apiKey: string;
}

// ── SSRF guard for the user-supplied baseUrl ──────────────────────────────────
// The server makes an outbound request to provider.baseUrl, which the client
// controls. Without a guard, an attacker could point it at internal/cloud-metadata
// addresses and use this server as a proxy into the private network. We require
// https and reject any host that is (or resolves to) a private/reserved IP.
// Set LLM_ALLOW_PRIVATE=true only for local/self-hosted dev (e.g. a local LLM).
const ALLOW_PRIVATE = process.env['LLM_ALLOW_PRIVATE'] === 'true';

function isPrivateIp(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip; // unwrap IPv4-mapped IPv6
  if (net.isIPv4(v4)) {
    const [a, b] = v4.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;          // this-net, private, loopback
    if (a === 169 && b === 254) return true;                    // link-local (incl 169.254.169.254)
    if (a === 172 && b >= 16 && b <= 31) return true;           // private
    if (a === 192 && b === 168) return true;                    // private
    if (a === 100 && b >= 64 && b <= 127) return true;          // CGNAT
    if (a === 198 && (b === 18 || b === 19)) return true;       // benchmarking
    if (a >= 224) return true;                                  // multicast + reserved
    return false;
  }
  const low = ip.toLowerCase();
  if (low === '::1' || low === '::') return true;               // loopback / unspecified
  if (low.startsWith('fc') || low.startsWith('fd')) return true; // unique local (fc00::/7)
  if (low.startsWith('fe8') || low.startsWith('fe9') ||
      low.startsWith('fea') || low.startsWith('feb')) return true; // link-local (fe80::/10)
  return false;
}

/** Throws if baseUrl is not a safe, public https endpoint. */
async function assertSafeProviderUrl(baseUrl: string): Promise<void> {
  if (ALLOW_PRIVATE) return; // dev / self-hosted escape hatch
  let u: URL;
  try { u = new URL(baseUrl); } catch { throw new Error('the base URL is not a valid URL'); }
  if (u.protocol !== 'https:') throw new Error('the base URL must use https');
  const host = u.hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') ||
      host.endsWith('.internal') || host.endsWith('.local')) {
    throw new Error('that host is not allowed');
  }
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error('the base URL points to a private address');
    return;
  }
  let addrs: { address: string }[];
  try { addrs = await dns.lookup(host, { all: true }); }
  catch { throw new Error('the base URL host could not be resolved'); }
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) {
    throw new Error('the base URL resolves to a private address');
  }
}

// ── Prompt (F3) ───────────────────────────────────────────────────────────────
//
// PROMPT CACHING: the instructions below are byte-for-byte identical on every
// request, so they go in a stable `system` message placed first. DeepSeek (and
// OpenAI) cache the longest matching prompt PREFIX automatically, so keeping the
// invariant rules up front and the per-world data in a separate `user` message
// maximises cache hits and cuts cost/latency on repeated generations.

const SYSTEM_PROMPT = `You are the chronicler of procedurally generated fantasy worlds.
You ADORN the world with lore; you never change the facts.

Hard rules:
- The simulation is the single source of truth. Do NOT invent new factions,
  settlements, figures or events, and do NOT contradict the data.
- For FACTIONS: invent an evocative faction name and capital-city name, plus lore.
- For SETTLEMENTS and FIGURES: their names are FIXED and given to you. Do NOT
  rename them. Write lore that USES the given name, anchored to the given id.
- "legends" are 2-4 short epic vignettes (a title + 2-3 sentences) woven from the
  most dramatic events (wars, sackings, the blight, fallen powers, dead heroes).
- "chronicle" is a 4-6 sentence history of the whole age, mentioning factions,
  settlements rising and falling, the blight, and notable figures.
- "eraChronicles" tells the SAME history but split into FOUR consecutive chapters,
  one per era of the world's lifespan, IN THIS ORDER: "founding", "expansion",
  "conflict", "decay". Each chapter:
    * has an "ageName": an evocative, world-specific title beginning with "Age of"
      or similar (e.g. "Age of Banners", "The Long Twilight") — NOT just the era key.
    * has "text": 2-3 sentences narrating ONLY the events of that era's year range
      (given below), and reading as a CONTINUOUS story (each chapter follows on from
      the previous one). Do not dump the whole history into one chapter.
  Anchor each chapter to the events whose year falls in that era's range.
- You MAY receive an optional STYLE HINT from the world's creator describing the
  desired tone, setting or aesthetic. Honour it in mood, imagery and word choice,
  but it must NEVER override or contradict the simulation facts.

Return ONLY a JSON object (no markdown, no extra text) with exactly this shape:
{
  "factions":   [{ "factionId": "<id>", "name": "<name>", "capitalName": "<name>", "lore": "<2-3 sentences>" }],
  "settlements":[{ "id": "<settlement id>", "lore": "<1-2 sentences using the given name>" }],
  "figures":    [{ "id": "<figure id>", "lore": "<1-2 sentences using the given name>" }],
  "legends":    [{ "title": "<short title>", "text": "<2-3 sentences>" }],
  "chronicle":  "<4-6 sentences>",
  "eraChronicles": [
    { "era": "founding",  "ageName": "<Age of …>", "text": "<2-3 sentences>" },
    { "era": "expansion", "ageName": "<Age of …>", "text": "<2-3 sentences>" },
    { "era": "conflict",  "ageName": "<Age of …>", "text": "<2-3 sentences>" },
    { "era": "decay",     "ageName": "<Age of …>", "text": "<2-3 sentences>" }
  ]
}`;

function buildUserPrompt(dto: EnrichDto): string {
  const factions = dto.factions
    .map(f => `- ${f.id}: ${f.cellCount} cells, capital at cell ${f.capitalCellId}`)
    .join('\n');

  const settlements = (dto.settlements ?? [])
    .slice(0, 50)
    .map(s => `- ${s.id}: "${s.name}" (${s.tier}, ${s.status}, faction ${s.factionId ?? 'none'}, ${s.biome}, founded ${s.foundedYear}${s.fellYear !== null ? `, fell ${s.fellYear}` : ''})`)
    .join('\n');

  const figures = (dto.figures ?? [])
    .slice(0, 50)
    .map(f => `- ${f.id}: "${f.name}" (${f.role}, faction ${f.factionId ?? 'none'}, ${f.bornYear}–${f.deathYear ?? 'present'})`)
    .join('\n');

  const events = (dto.events ?? [])
    .slice(0, 60)
    .map(e => `Year ${e.year} [${e.type}]${e.summary ? ' ' + e.summary : ''}`)
    .join('\n');

  const styleHint = dto.description?.trim()
    ? `\nSTYLE HINT (tone/aesthetic only — must not contradict the facts below):\n"${dto.description.trim().slice(0, 500)}"\n`
    : '';

  // Era year ranges so the LLM can anchor each chronicle chapter correctly.
  const W = dto.currentYear;
  const f = (frac: number) => Math.floor(frac * W);
  const eraRanges =
    `- founding:  years ${f(0)}–${f(0.15)}\n` +
    `- expansion: years ${f(0.15)}–${f(0.45)}\n` +
    `- conflict:  years ${f(0.45)}–${f(0.75)}\n` +
    `- decay:     years ${f(0.75)}–${W}`;

  return `WORLD seed "${dto.seed}", spanning ${dto.currentYear} years.
${styleHint}
ERA RANGES (for eraChronicles — anchor each chapter to its year range):
${eraRanges}

FACTIONS (invent names + lore):
${factions || '(none)'}

SETTLEMENTS (names FIXED — lore only, anchored by id):
${settlements || '(none)'}

FIGURES (names FIXED — lore only, anchored by id):
${figures || '(none)'}

EVENT LOG:
${events || '(none)'}`;
}

// ── LLM call (any OpenAI-compatible endpoint, BYO credentials) ───────────────

async function callLlm(dto: EnrichDto, provider: Provider): Promise<LlmResult> {
  const client = new OpenAI({ apiKey: provider.apiKey, baseURL: provider.baseUrl });

  // json_object mode (not json_schema/strict, for broad provider compatibility);
  // the shape is in the system prompt. System (stable) first, user (per-world)
  // second → cache-friendly on providers that cache prompt prefixes.
  const response = await client.chat.completions.create({
    model: provider.model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: buildUserPrompt(dto) },
    ],
    response_format: { type: 'json_object' },
  });

  const raw = response.choices[0]?.message?.content ?? '{}';

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('LLM response was not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('LLM response was not a JSON object');
  }

  // Merge with the deterministic fallback so any missing/malformed field is
  // backfilled — the response always has lore for every entity in the DTO.
  return mergeWithFallback(parsed as Record<string, unknown>, dto);
}

// ── Tolerant merge: LLM output over deterministic fallback ─────────────────────

function mergeWithFallback(parsed: Record<string, unknown>, dto: EnrichDto): LlmResult {
  const fallback = buildFallbackResult(dto);

  // Factions: require the full {factionId,name,capitalName,lore} shape, else fallback.
  const factions = Array.isArray(parsed['factions'])
    && parsed['factions'].length > 0
    && parsed['factions'].every(
      (f: unknown) => f && typeof f === 'object'
        && typeof (f as Record<string, unknown>)['factionId'] === 'string'
        && typeof (f as Record<string, unknown>)['name'] === 'string',
    )
    ? (parsed['factions'] as LlmResult['factions'])
    : fallback.factions;

  // Settlements / figures: take LLM lore where valid, fill the rest from fallback.
  const settlements = mergeLore(parsed['settlements'], fallback.settlements);
  const figures = mergeLore(parsed['figures'], fallback.figures);

  // Legends: accept {title,text} entries, else fallback.
  const legends = Array.isArray(parsed['legends'])
    && parsed['legends'].every(
      (l: unknown) => l && typeof l === 'object'
        && typeof (l as Record<string, unknown>)['title'] === 'string'
        && typeof (l as Record<string, unknown>)['text'] === 'string',
    )
    ? (parsed['legends'] as Legend[])
    : fallback.legends;

  const chronicle = typeof parsed['chronicle'] === 'string' && parsed['chronicle'].trim()
    ? (parsed['chronicle'] as string)
    : fallback.chronicle;

  const eraChronicles = mergeEraChronicles(parsed['eraChronicles'], fallback.eraChronicles);

  return { factions, settlements, figures, legends, chronicle, eraChronicles };
}

/** Takes the LLM's per-era chapters where valid, backfilling each era from the
 *  deterministic fallback so all four eras always have an ageName + text. */
function mergeEraChronicles(llm: unknown, fallback: EraChronicle[]): EraChronicle[] {
  const byEra = new Map<EraKey, EraChronicle>();
  if (Array.isArray(llm)) {
    for (const e of llm) {
      if (e && typeof e === 'object') {
        const era = (e as Record<string, unknown>)['era'];
        const ageName = (e as Record<string, unknown>)['ageName'];
        const text = (e as Record<string, unknown>)['text'];
        if (
          (era === 'founding' || era === 'expansion' || era === 'conflict' || era === 'decay') &&
          typeof ageName === 'string' && ageName.trim() &&
          typeof text === 'string' && text.trim()
        ) {
          byEra.set(era, { era, ageName, text });
        }
      }
    }
  }
  return fallback.map((f) => byEra.get(f.era) ?? f);
}

/** Indexes valid {id,lore} entries from the LLM, backfilling from fallback by id. */
function mergeLore(llm: unknown, fallback: LoreEntry[]): LoreEntry[] {
  const byId = new Map<string, string>();
  if (Array.isArray(llm)) {
    for (const e of llm) {
      if (e && typeof e === 'object') {
        const id = (e as Record<string, unknown>)['id'];
        const lore = (e as Record<string, unknown>)['lore'];
        if (typeof id === 'string' && typeof lore === 'string' && lore.trim()) byId.set(id, lore);
      }
    }
  }
  return fallback.map(f => ({ id: f.id, lore: byId.get(f.id) ?? f.lore }));
}

// ── Express app ───────────────────────────────────────────────────────────────

const app = express();
app.use(cors()); // allow cross-origin requests from Angular dev server
app.use(express.json({ limit: '1mb' }));

/**
 * POST /api/enrich
 *
 * Body: { dto: EnrichDto, provider?: { baseUrl, model, apiKey } }
 *   - With valid provider credentials, calls the OpenAI-compatible endpoint.
 *   - Without them, returns the deterministic fallback.
 * Credentials are used for this request only — never stored or logged.
 *
 * Response (LlmResult): { factions, settlements, figures, legends, chronicle, eraChronicles }
 */
app.post('/api/enrich', async (req: Request, res: Response) => {
  const body = (req.body ?? {}) as { dto?: EnrichDto; provider?: Partial<Provider> };
  const dto = body.dto;
  const provider = body.provider;

  // Basic validation
  if (!dto?.seed || !Array.isArray(dto?.factions)) {
    res.status(400).json({ error: 'Invalid DTO: dto.seed and dto.factions are required.' });
    return;
  }

  const hasCreds = !!(provider?.apiKey?.trim() && provider?.model?.trim());
  if (!hasCreds) {
    res.json(buildFallbackResult(dto));
    return;
  }

  const creds: Provider = {
    baseUrl: provider!.baseUrl?.trim() || 'https://api.openai.com/v1',
    model: provider!.model!.trim(),
    apiKey: provider!.apiKey!.trim(),
  };

  // SSRF guard: reject private/non-https endpoints before making any request.
  try {
    await assertSafeProviderUrl(creds.baseUrl);
  } catch (e) {
    const msg = (e as Error).message;
    console.warn('[server] Rejected provider baseUrl:', msg);
    res.status(400).json({ error: `Flavour endpoint rejected: ${msg}.` });
    return;
  }

  try {
    // Log the world + endpoint only — NEVER the key or the model the user paid for.
    console.info(`[server] Enriching seed "${dto.seed}" via ${creds.baseUrl}`);
    const result = await callLlm(dto, creds);
    res.json(result);
  } catch (err) {
    // The user explicitly enabled flavour and gave a key, but the call failed
    // (bad key, wrong model, base URL missing /v1, non-JSON response, rate limit…).
    // Return the deterministic fallback so the map still renders, but attach a
    // warning so the UI can tell them WHY their flavour didn't apply — instead of
    // silently showing fallback names as if the model had run.
    const msg = (err as Error)?.message ?? String(err);
    console.warn('[server] LLM call failed, returning fallback:', msg);
    res.json({ ...buildFallbackResult(dto), warning: `AI flavour failed: ${msg}` });
  }
});

// ── Serve the built SPA in production (single container: API + static) ─────────

const staticDir = process.env['STATIC_DIR'];
if (staticDir) {
  const root = path.resolve(staticDir);
  app.use(express.static(root));
  // SPA fallback: any non-API GET serves index.html.
  app.get(/^(?!\/api\/).*/, (_req: Request, res: Response) => {
    res.sendFile(path.join(root, 'index.html'));
  });
}

// ── Start ─────────────────────────────────────────────────────────────────────

const PORT = parseInt(process.env['PORT'] ?? '3000', 10);
app.listen(PORT, () => {
  console.info(`[server] Listening on http://localhost:${PORT}`);
  console.info(`[server] Mode: BYO-key (credentials come per request; none stored on the server)`);
  if (staticDir) console.info(`[server] Serving SPA from ${path.resolve(staticDir)}`);
});
