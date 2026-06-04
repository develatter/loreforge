// ─────────────────────────────────────────────────────────────────────────────
// AppComponent — root component with questionnaire and world viewer.
// ─────────────────────────────────────────────────────────────────────────────

import { Component, ChangeDetectionStrategy, ChangeDetectorRef, OnDestroy, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { WorldGeneratorService } from './services/world-generator.service';
import { MapViewComponent, SelectedCell } from './components/map-view/map-view.component';
import { InfoPanelComponent } from './components/info-panel/info-panel.component';
import type { World } from '../engine/types';
import type { LlmResult, Legend, EraChronicle, FlavourConfig } from './services/llm.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule, MapViewComponent, InfoPanelComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App implements OnInit, OnDestroy {
  // Questionnaire state
  seed = 'mytestworld'; // the World name (also the determinism seed)
  cellCount = 400;
  seaLevel = 0.4;
  turns = 200; // world lifespan in years (1 tick = 1 year), range 10–500
  factionCount = 3;

  // Optional AI flavour (BYO-key). Off → deterministic names from the World name.
  flavourEnabled = false;
  tone = '';                                   // short style hint: "runepunk", "dark elves"…
  apiBaseUrl = 'https://api.openai.com/v1';     // any OpenAI-compatible endpoint
  apiModel = '';                                // e.g. gpt-4o-mini, deepseek-chat
  apiKey = '';                                  // the user's key — never stored/shared

  // App state
  loading = false;
  error: string | null = null;
  flavourWarning: string | null = null; // set when AI flavour was on but the LLM call failed
  world: World | null = null;
  capitalNames: Record<string, string> = {};
  chronicle = '';
  legends: Legend[] = [];
  eraChronicles: EraChronicle[] = [];
  selectedCell: SelectedCell | null = null;

  // Time slider (F4)
  viewYear = 0;
  playing = false;
  private playTimer: ReturnType<typeof setInterval> | null = null;
  // Playback walks the whole history in a bounded number of frames so a 300-year
  // world replays in ~15s instead of minutes (the slider still scrubs year-by-year).
  private playStep = 1;
  private static readonly PLAY_INTERVAL_MS = 220;
  private static readonly PLAY_FRAMES = 60;

  // Persistence / sharing
  linkCopied = false;

  // Generation progress (the "world is being forged" loading screen)
  progress = 0;       // 0..100, an estimated fill for the bar
  flavorText = '';    // rotating status line describing what's happening
  private genToken = 0; // invalidates an in-flight generation on cancel/restart
  private progressTimer: ReturnType<typeof setInterval> | null = null;
  private flavorIdx = 0;
  private static readonly MIN_FORGE_MS = 2400; // keep the forging sequence visible
  private static readonly FLAVORS = [
    'Forging continents and seas…',
    'Raising mountains, carving rivers…',
    'Sowing kingdoms and their capitals…',
    'Drawing borders across the wilds…',
    'Waging wars and conquests…',
    'Raising cities and strongholds…',
    'Stirring the blight that creeps…',
    'Summoning heroes, sages and tyrants…',
    'Gathering the chroniclers…',
  ];

  // Default questionnaire values, for "Reset form".
  private static readonly DEFAULTS = {
    seed: '', cellCount: 400, seaLevel: 0.4, turns: 200, factionCount: 3,
    tone: '', flavourEnabled: false, apiBaseUrl: 'https://api.openai.com/v1', apiModel: '', apiKey: '',
  };

  constructor(
    private generator: WorldGeneratorService,
    private cdr: ChangeDetectorRef
  ) {}

  /** A shared world is fully reproduced from URL params (seed + parameters). */
  ngOnInit(): void {
    const p = new URLSearchParams(location.search);
    if (!p.has('seed')) return;
    this.seed = p.get('seed') || this.seed;
    this.cellCount = clamp(intParam(p, 'cells', this.cellCount), 100, 800);
    this.seaLevel = clamp(floatParam(p, 'sea', this.seaLevel), 0.1, 0.8);
    this.turns = clamp(intParam(p, 'turns', this.turns), 10, 500);
    this.factionCount = clamp(intParam(p, 'factions', this.factionCount), 2, 6);
    this.tone = (p.get('desc') ?? '').slice(0, 200);
    void this.generate();
  }

  ngOnDestroy(): void {
    this.stopPlay();
    this.stopProgress();
  }

  get isPresent(): boolean {
    return !this.world || this.viewYear >= this.world.currentYear;
  }

  // Era bands under the time slider (mirror the engine's eraOf boundaries).
  readonly eras = [
    { key: 'founding', label: 'Founding', pct: 15 },
    { key: 'expansion', label: 'Expansion', pct: 30 },
    { key: 'conflict', label: 'Conflict', pct: 30 },
    { key: 'decay', label: 'Decay', pct: 25 },
  ];

  /** Era of the year currently being viewed (for highlighting the active band). */
  get currentEra(): string {
    if (!this.world || this.world.currentYear <= 0) return 'founding';
    const t = this.viewYear / this.world.currentYear;
    if (t < 0.15) return 'founding';
    if (t < 0.45) return 'expansion';
    if (t < 0.75) return 'conflict';
    return 'decay';
  }

  async generate(): Promise<void> {
    const token = ++this.genToken;
    this.loading = true;
    this.error = null;
    this.startProgress();
    const startedAt = Date.now();
    this.cdr.markForCheck();

    try {
      const { world, llm } = await this.generator.generate({
        seed: this.seed || 'default',
        cellCount: this.cellCount,
        seaLevel: this.seaLevel,
        turns: this.turns,
        factionCount: this.factionCount,
        width: 800,
        height: 600,
        flavour: this.buildFlavour(),
      });
      if (token !== this.genToken) return; // cancelled or superseded

      // Let the forging sequence breathe so the rotating status is actually seen.
      const elapsed = Date.now() - startedAt;
      if (elapsed < App.MIN_FORGE_MS) await delay(App.MIN_FORGE_MS - elapsed);
      if (token !== this.genToken) return;

      this.world = world;
      this.flavourWarning = llm.warning ?? null;
      this.chronicle = llm.chronicle;
      this.legends = llm.legends ?? [];
      this.eraChronicles = llm.eraChronicles ?? [];
      this.stopPlay();
      this.viewYear = world.currentYear; // start at the present

      // Build capital name map: factionId → capitalName
      this.capitalNames = {};
      for (const llmFaction of llm.factions) {
        this.capitalNames[llmFaction.factionId] = llmFaction.capitalName;
      }

      // Reflect the world in the address bar so it's bookmarkable / shareable.
      history.replaceState(null, '', this.shareUrl());
    } catch (err: any) {
      if (token !== this.genToken) return; // ignore errors from a cancelled run
      this.error = err?.message ?? 'Unknown error during generation.';
    } finally {
      if (token === this.genToken) {
        this.loading = false;
        this.stopProgress();
        this.cdr.markForCheck();
      }
    }
  }

  /** Abort the in-flight generation and return to the form. */
  cancelGenerate(): void {
    this.genToken++; // any pending generate() resolves into a no-op
    this.loading = false;
    this.stopProgress();
    this.cdr.markForCheck();
  }

  /** Reset the questionnaire to defaults (only while not generating). */
  resetForm(): void {
    if (this.loading) return;
    const d = App.DEFAULTS;
    this.seed = d.seed;
    this.cellCount = d.cellCount;
    this.seaLevel = d.seaLevel;
    this.turns = d.turns;
    this.factionCount = d.factionCount;
    this.tone = d.tone;
    this.flavourEnabled = d.flavourEnabled;
    this.apiBaseUrl = d.apiBaseUrl;
    this.apiModel = d.apiModel;
    this.apiKey = d.apiKey;
    this.error = null;
    this.cdr.markForCheck();
  }

  /** Assembles the BYO-key flavour config, or undefined when flavour is off /
   *  incomplete (→ the generator uses the deterministic fallback). */
  private buildFlavour(): FlavourConfig | undefined {
    if (!this.flavourEnabled) return undefined;
    if (!this.apiKey.trim() || !this.apiModel.trim()) return undefined;
    return {
      tone: this.tone.trim() || undefined,
      baseUrl: this.apiBaseUrl.trim() || 'https://api.openai.com/v1',
      model: this.apiModel.trim(),
      apiKey: this.apiKey.trim(),
    };
  }

  /** Starts the rotating status text + creeping progress bar. */
  private startProgress(): void {
    this.flavorIdx = 0;
    this.flavorText = App.FLAVORS[0];
    this.progress = 8;
    this.progressTimer = setInterval(() => {
      this.flavorIdx = (this.flavorIdx + 1) % App.FLAVORS.length;
      this.flavorText = App.FLAVORS[this.flavorIdx];
      this.progress = Math.min(95, this.progress + 12);
      this.cdr.markForCheck();
    }, 300);
  }

  private stopProgress(): void {
    if (this.progressTimer !== null) { clearInterval(this.progressTimer); this.progressTimer = null; }
    this.progress = 0;
  }

  onCellSelected(cell: SelectedCell): void {
    this.selectedCell = cell;
    this.cdr.markForCheck();
  }

  // ── Time slider (F4) ─────────────────────────────────────────────────────────

  /** Slider input → set the viewed year (manual scrubbing pauses playback). */
  onYearChange(value: string | number): void {
    this.stopPlay();
    this.viewYear = Math.max(0, Math.min(this.world?.currentYear ?? 0, Number(value)));
    this.cdr.markForCheck();
  }

  togglePlay(): void {
    if (this.playing) { this.stopPlay(); return; }
    if (!this.world) return;
    // Restart from the dawn of history if we're already at the present.
    if (this.viewYear >= this.world.currentYear) this.viewYear = 0;
    // Advance several years per frame on long timelines so the replay stays ~15s.
    this.playStep = Math.max(1, Math.ceil(this.world.currentYear / App.PLAY_FRAMES));
    this.playing = true;
    this.playTimer = setInterval(() => this.tick(), App.PLAY_INTERVAL_MS);
    this.cdr.markForCheck();
  }

  private tick(): void {
    if (!this.world) { this.stopPlay(); return; }
    if (this.viewYear >= this.world.currentYear) { this.stopPlay(); return; }
    this.viewYear = Math.min(this.world.currentYear, this.viewYear + this.playStep);
    this.cdr.markForCheck();
  }

  private stopPlay(): void {
    if (this.playTimer !== null) { clearInterval(this.playTimer); this.playTimer = null; }
    this.playing = false;
  }

  jumpToPresent(): void {
    this.stopPlay();
    if (this.world) this.viewYear = this.world.currentYear;
    this.cdr.markForCheck();
  }

  // ── Persistence / sharing ────────────────────────────────────────────────────

  /** Shareable URL encoding the generation parameters (reproduce the world). */
  shareUrl(): string {
    const p = new URLSearchParams();
    p.set('seed', this.seed || 'default');
    p.set('cells', String(this.cellCount));
    p.set('sea', String(this.seaLevel));
    p.set('turns', String(this.turns));
    p.set('factions', String(this.factionCount));
    // Only the tone is shareable; credentials (key/model/baseUrl) NEVER go in the URL.
    const tone = this.tone.trim();
    if (tone) p.set('desc', tone);
    return `${location.origin}${location.pathname}?${p.toString()}`;
  }

  async copyShareLink(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.shareUrl());
      this.linkCopied = true;
      this.cdr.markForCheck();
      setTimeout(() => { this.linkCopied = false; this.cdr.markForCheck(); }, 2000);
    } catch {
      // Clipboard unavailable (e.g. insecure context) — silently ignore.
    }
  }

  /** Dismiss the AI-flavour warning banner. */
  dismissFlavourWarning(): void {
    this.flavourWarning = null;
    this.cdr.markForCheck();
  }

  reset(): void {
    this.stopPlay();
    this.world = null;
    this.flavourWarning = null;
    this.selectedCell = null;
    this.capitalNames = {};
    this.chronicle = '';
    this.legends = [];
    this.eraChronicles = [];
    this.viewYear = 0;
    history.replaceState(null, '', location.pathname); // drop the share query
    this.cdr.markForCheck();
  }
}

// ── URL param helpers ─────────────────────────────────────────────────────────

function intParam(p: URLSearchParams, key: string, fallback: number): number {
  const v = parseInt(p.get(key) ?? '', 10);
  return Number.isFinite(v) ? v : fallback;
}

function floatParam(p: URLSearchParams, key: string, fallback: number): number {
  const v = parseFloat(p.get(key) ?? '');
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
