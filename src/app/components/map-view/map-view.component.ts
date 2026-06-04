// ─────────────────────────────────────────────────────────────────────────────
// MapViewComponent — SVG render of the world map, fantasy-book aesthetic.
//
// Layers (bottom → top):
//   parchment background + paper grain · cells (sepia palette, displaced edges) ·
//   coastline ink · rivers · crops (plowed terraces) · hills · forests · mountains ·
//   faction borders · blight · settlements · capitals · vignette · compass rose.
//
// Relief (forests, mountains) and farm crops are generated procedurally per cell
// from the world seed — see relief.ts. Same seed ⇒ same drawing, but no two cells
// repeat the exact same figure.
// ─────────────────────────────────────────────────────────────────────────────

import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnChanges,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import type { World, Cell, WorldSnapshot } from '../../../engine/types';
import { buildCoastline } from './coastline';
import {
  buildForest,
  buildMountain,
  buildCrop,
  PINE_FILL,
  PENCIL,
  PEAK_FILL,
  PEAK_SHADE,
  PEAK_SNOW,
  type Pine,
  type Peak,
  type CropSprite,
} from './relief';

export interface SelectedCell {
  cell: Cell;
  factionName: string | null;
  factionColor: string | null;
  factionLore: string | null;
  isCapital: boolean;
  capitalName: string | null;
  /** Year-aware state at the moment of selection (F4 time slider). */
  ownerFactionId: string | null;
  corruption: number;
}

interface RiverPath {
  d: string;
  width: number;
}
/** A depth-sorted relief element. One flat shape with optional fields per kind so
 *  the template can read them without union narrowing. `y` is the painter-order key. */
interface ReliefItem {
  kind: 'pine' | 'peak' | 'castle';
  y: number;
  // pine
  d?: string;
  fill?: string;
  // peak
  outline?: string;
  shade?: string;
  snow?: string | null;
  // castle
  x?: number;
  fallen?: boolean;
}
/** A consecutive run of relief items sharing a clip decision (kept in baseY order). */
interface ReliefGroup {
  clip: boolean; // pine/peak runs clip to land; castle groups don't
  items: ReliefItem[];
}
interface SettlementMarker {
  id: string;
  x: number;
  y: number;
  tier: string;
  status: string;
  name: string;
  alive: boolean;
}

// The base land/sea fill is now painted as paint-bucket layers (sea rect + land
// clipped to the organic coastline) in the template, so there's no per-cell colour
// table here — cells are transparent hit-targets; only the selected one is washed.

// Warm ochre wash for the cell the user clicks — "coloured" but still in-theme.
const SELECTED_FILL = '#d8b362';
// Dark sepia outline for the selected cell when it is neutral (no owner) — same
// ink the coast/frontiers use, so it reads as "drawn" rather than UI chrome.
const SELECTED_STROKE = '#43331c';

@Component({
  selector: 'app-map-view',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './map-view.component.html',
  styleUrls: ['./map-view.component.css'],
})
export class MapViewComponent implements OnChanges {
  @Input({ required: true }) world!: World;
  @Input() capitalNames: Record<string, string> = {};
  /** Year to render (F4 time slider). null = present / final state. */
  @Input() year: number | null = null;
  @Output() cellSelected = new EventEmitter<SelectedCell>();

  selectedCellId: number | null = null;
  /** True when the currently-selected cell is a faction capital. Exposed to the
   *  template so the marching-ants border is shown only on capitals. */
  selectedIsCapital = false;

  /** Active snapshot for the selected year, or null to read live cell state. */
  private snap: WorldSnapshot | null = null;

  /** Exposed to the template for the click-to-colour cell highlight. */
  readonly selectedFill = SELECTED_FILL;

  // Precomputed render data (rebuilt on input change).
  /** Organic coastline (see coastline.ts). `coastClip` = closed land loops (evenodd)
   *  used to clip the relief; `coastStroke` = only the sea-facing runs, inked as the
   *  shore. Both share the same points, so the relief is cut exactly along the shore;
   *  map-edge boundary is kept straight and undrawn. */
  coastClip = '';
  coastStroke = '';
  riverPaths: RiverPath[] = [];
  /** Relief depth-sorted by baseY, grouped into runs: pine/peak runs are clipped to
   *  land (they must not cross the shore); castle groups are NOT clipped (a capital's
   *  castle may overhang the coast). Order is preserved so trees still overlap the
   *  mountains/castles behind them. */
  reliefGroups: ReliefGroup[] = [];
  hillCells: Cell[] = [];
  /** Plowed terraces on conquered farmland (year-aware via ownership). */
  crops: CropSprite[] = [];

  // Palette exposed to the template.
  readonly pineFill = PINE_FILL;
  readonly pencil = PENCIL;
  readonly peakFill = PEAK_FILL;
  readonly peakShade = PEAK_SHADE;
  readonly peakSnow = PEAK_SNOW;
  /** Realm boundaries as a single path: only the edges shared by cells of
   *  different owners — a clean frontier line, not a per-cell mesh. */
  factionBorders = '';
  corruptedCells: Cell[] = [];
  settlementMarkers: SettlementMarker[] = [];

  /** Realm-area highlight: when a capital is selected, the whole kingdom's territory
   *  is washed in its faction colour. Year-aware (recomputed on year change too). */
  private highlightedFactionId: string | null = null;
  realmCells: Cell[] = [];
  realmColor: string | null = null;
  realmOutline = '';

  // ── Caches so scrubbing the year / clicking doesn't redo static work ─────────
  /** The world we last built static layers for; static work only reruns when it changes. */
  private lastWorld: World | null = null;
  /** Memoised polygon point strings per cell id (vertices never change for a world). */
  private pointsById = new Map<number, string>();
  /** Pre-built pine/peak relief items (terrain is year-independent); only castles
   *  are merged in per year, so we don't re-run the procedural relief every frame. */
  private staticReliefItems: ReliefItem[] = [];

  ngOnChanges(): void {
    if (!this.world) return;
    const cells = this.world.cells;

    // Rebuild the year-independent terrain layers only when the world itself
    // changes — not on every year scrub or click (they're expensive).
    if (this.world !== this.lastWorld) {
      this.lastWorld = this.world;
      this.pointsById.clear();
      this.buildStaticLayers();
    }

    // Resolve the snapshot for the requested year (null/out-of-range = live state).
    const history = this.world.history ?? [];
    this.snap = this.year !== null ? (history.find((h) => h.year === this.year) ?? null) : null;

    const seed = this.world.seed;

    // Relief = cached pine/peak items + castles (whose fallen state is year-aware),
    // merged and sorted by baseY so lower items paint in front. Only the castle
    // items are rebuilt per year; the procedural pines/peaks come from the cache.
    const items: ReliefItem[] = this.staticReliefItems.slice();
    for (const f of this.world.factions) {
      const cap = cells[f.capitalCellId];
      if (cap) items.push({ kind: 'castle', y: cap.y, x: cap.x, fallen: this.factionFallen(f) });
    }
    items.sort((a, b) => a.y - b.y);
    // Group into clipped pine/peak runs and unclipped castle groups, in order.
    const groups: ReliefGroup[] = [];
    for (const it of items) {
      const clip = it.kind !== 'castle';
      const last = groups[groups.length - 1];
      if (last && last.clip && clip) last.items.push(it);
      else groups.push({ clip, items: [it] });
    }
    this.reliefGroups = groups;

    // Realm borders: shared edges between two DIFFERENT realms (both owned). Wild
    // land stays unmarked; drawing each frontier segment once avoids a cell mesh.
    this.factionBorders = this.computeEdgePath(cells, (c) => this.ownerOf(c.id), true);

    this.corruptedCells = cells.filter((c) => !c.isWater && this.corruptionOf(c.id) > 0.15);

    // Decorative crops: plowed terraces on conquered, workable farmland at the
    // rendered year — owned + flat + open biome (no woods/peaks), lightly blighted
    // at most. Year-aware because it reads ownerOf, so fields appear as land is taken.
    this.crops = cells
      .filter(
        (c) =>
          !c.isWater &&
          this.ownerOf(c.id) !== null &&
          c.elevation < 0.55 &&
          this.corruptionOf(c.id) <= 0.15 &&
          (c.biome === 'grassland' ||
            c.biome === 'savanna' ||
            c.biome === 'shrubland' ||
            c.biome === 'beach'),
      )
      .map((c) => buildCrop(c, seed));

    // Non-capital settlements: only those that exist at the rendered year.
    const y = this.effectiveYear();
    this.settlementMarkers = (this.world.settlements ?? [])
      .filter((s) => s.tier !== 'capital' && s.foundedYear <= y)
      .map((s) => {
        const cell = cells[s.cellId];
        return {
          id: s.id,
          x: cell.x,
          y: cell.y,
          tier: s.tier,
          status: s.status,
          name: s.name,
          alive: s.fellYear === null || y < s.fellYear,
        };
      });

    // Keep the realm highlight in sync with the rendered year (the slider can move
    // while a capital stays selected, so territory must follow the snapshot).
    this.updateRealmHighlight();
  }

  /** Builds the year-independent terrain layers (coastline, procedural pine/peak
   *  relief, hills, rivers). Runs once per world, not on every year/click. */
  private buildStaticLayers(): void {
    const cells = this.world.cells;
    const seed = this.world.seed;

    const coast = buildCoastline(cells, seed);
    this.coastClip = coast.clip;
    this.coastStroke = coast.stroke;

    const isMountain = (c: Cell) => c.biome === 'mountain' || c.biome === 'snowcap';
    const isForest = (c: Cell) =>
      c.biome === 'forest' || c.biome === 'rainforest' || c.biome === 'taiga';

    const items: ReliefItem[] = [];
    for (const c of cells) {
      if (isForest(c)) {
        for (const p of buildForest(c, seed)) {
          items.push({ kind: 'pine', y: p.baseY, d: p.d, fill: this.pineColor(p) });
        }
      } else if (isMountain(c)) {
        const mtnNeighbors = c.neighbors.filter((n) => isMountain(cells[n])).length;
        for (const pk of buildMountain(c, mtnNeighbors, c.biome === 'snowcap', seed)) {
          items.push({ kind: 'peak', y: pk.baseY, outline: pk.outline, shade: pk.shade, snow: pk.snow });
        }
      }
    }
    this.staticReliefItems = items;

    this.hillCells = cells.filter(
      (c) =>
        !c.isWater &&
        c.elevation >= 0.45 &&
        c.elevation < 0.7 &&
        (c.biome === 'grassland' || c.biome === 'shrubland' || c.biome === 'savanna') &&
        c.id % 2 === 0,
    );

    const maxFlux = Math.max(1, ...this.world.rivers.map((r) => r.maxFlux));
    this.riverPaths = this.world.rivers.map((r) => ({
      d: this.toPath(r.points),
      width: 0.6 + 2.6 * Math.sqrt(r.maxFlux / maxFlux),
    }));
  }

  /** Recompute the highlighted realm's cells, colour and outline at the rendered
   *  year. No-op (cleared) when no capital is selected. */
  private updateRealmHighlight(): void {
    const id = this.highlightedFactionId;
    if (!id) {
      this.realmCells = [];
      this.realmColor = null;
      this.realmOutline = '';
      return;
    }
    const faction = this.world.factions.find((f) => f.id === id) ?? null;
    this.realmColor = faction?.color ?? null;
    this.realmCells = this.world.cells.filter((c) => !c.isWater && this.ownerOf(c.id) === id);
    // Outer boundary of the realm (its cells vs. everything else, incl. sea/wild).
    this.realmOutline = this.computeEdgePath(
      this.world.cells,
      (c) => (this.ownerOf(c.id) === id ? 'in' : 'out'),
      false,
    );
  }

  /** Year actually being rendered (slider year, or present when unset). */
  private effectiveYear(): number {
    return this.year ?? this.world.currentYear;
  }

  /** Owner of a cell at the rendered year (snapshot when scrubbing, else live). */
  private ownerOf(cellId: number): string | null {
    return this.snap ? this.snap.ownerByCell[cellId] : this.world.cells[cellId].ownerFactionId;
  }

  /** Corruption of a cell at the rendered year. */
  private corruptionOf(cellId: number): number {
    return this.snap ? this.snap.corruptionByCell[cellId] : this.world.cells[cellId].corruption;
  }

  /** True if the faction had already lost its last holdings by the rendered year. */
  factionFallen(faction: World['factions'][number]): boolean {
    return faction.fellYear !== null && faction.fellYear <= this.effectiveYear();
  }

  corruptionOpacity(cell: Cell): number {
    return Math.min(0.85, 0.25 + this.corruptionOf(cell.id) * 0.6);
  }

  toPoints(cell: Cell): string {
    let p = this.pointsById.get(cell.id);
    if (p === undefined) {
      p = cell.vertices.map(([x, y]) => `${x},${y}`).join(' ');
      this.pointsById.set(cell.id, p);
    }
    return p;
  }

  /** Fill colour for a pine, from its deterministic tone pick. */
  pineColor(p: Pine): string {
    return this.pineFill[p.tone] ?? this.pineFill[0];
  }

  private toPath(points: [number, number][]): string {
    return points
      .map(([x, y], i) => `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`)
      .join(' ');
  }

  /**
   * Outline-only edge path: walks every cell edge keyed canonically, and emits a
   * segment where the two cells sharing an edge fall in different classes. This
   * draws the boundary of a SHAPE (landmass, realm) once — never each cell's full
   * polygon, which would look like a turtle shell.
   *
   * @param classify  maps a cell to its class (e.g. water/land, owner id).
   * @param requireBoth  if true, skip edges where either side's class is null
   *                     (so wilderness frontiers aren't drawn).
   */
  private computeEdgePath(
    cells: Cell[],
    classify: (c: Cell) => string | null,
    requireBoth: boolean,
  ): string {
    const seen = new Map<string, string | null>();
    const segs: string[] = [];
    const r = (n: number) => Math.round(n * 2) / 2; // snap to 0.5px so shared edges match
    for (const c of cells) {
      const cls = classify(c);
      const v = c.vertices;
      for (let k = 0; k < v.length; k++) {
        const a = v[k];
        const b = v[(k + 1) % v.length];
        const pa = `${r(a[0])},${r(a[1])}`;
        const pb = `${r(b[0])},${r(b[1])}`;
        const key = pa < pb ? `${pa}|${pb}` : `${pb}|${pa}`;
        if (seen.has(key)) {
          const other = seen.get(key);
          const bothOk = !requireBoth || (other != null && cls != null);
          if (bothOk && other !== cls) {
            segs.push(`M${a[0].toFixed(1)} ${a[1].toFixed(1)}L${b[0].toFixed(1)} ${b[1].toFixed(1)}`);
          }
          seen.delete(key);
        } else {
          seen.set(key, cls);
        }
      }
    }
    return segs.join('');
  }

  iconTransform(cell: Cell, scale: number): string {
    return `translate(${cell.x.toFixed(1)},${cell.y.toFixed(1)}) scale(${scale.toFixed(2)})`;
  }

  isSelected(cell: Cell): boolean {
    return this.selectedCellId === cell.id;
  }

  /** Fill for the selected-cell wash: faction colour (at 50 % opacity via
   *  fill-opacity) when owned, otherwise the warm ochre fallback. */
  selectedFillFor(cell: Cell): string {
    const ownerId = this.ownerOf(cell.id);
    if (!ownerId) return SELECTED_FILL;
    const faction = this.world.factions.find((f) => f.id === ownerId) ?? null;
    return faction?.color ?? SELECTED_FILL;
  }

  /** fill-opacity to use for the selected-cell wash. Faction colours are
   *  saturated; 0.48 keeps them readable without drowning the parchment. */
  selectedOpacityFor(cell: Cell): number {
    const ownerId = this.ownerOf(cell.id);
    return ownerId ? 0.48 : 0.72; // ochre fallback can be slightly stronger
  }

  /** Outline colour for the selected cell: the owning faction's colour when owned,
   *  otherwise the dark sepia ink used by coast/frontiers. Matches the faction-area
   *  outline look so the selection reads as part of the cartography. */
  selectedStrokeFor(cell: Cell): string {
    const ownerId = this.ownerOf(cell.id);
    if (!ownerId) return SELECTED_STROKE;
    const faction = this.world.factions.find((f) => f.id === ownerId) ?? null;
    return faction?.color ?? SELECTED_STROKE;
  }

  /** A closed, rounded path for a cell's outline. Each Voronoi vertex is replaced
   *  by a quadratic corner: line to a point short of the vertex, then a quadratic
   *  through the vertex to a point just after it — softening every angle. Combined
   *  with the #rough filter this gives the craggy, organic edge of faction areas. */
  selectedCellPath(cell: Cell): string {
    const v = cell.vertices;
    const n = v.length;
    if (n < 3) return '';
    const R = 4; // corner radius in px (clamped per-edge below)
    const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
    let d = '';
    for (let i = 0; i < n; i++) {
      const prev = v[(i - 1 + n) % n];
      const cur = v[i];
      const next = v[(i + 1) % n];
      // Clamp the radius to a fraction of each adjacent edge so short edges keep curves.
      const dPrev = Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) || 1;
      const dNext = Math.hypot(next[0] - cur[0], next[1] - cur[1]) || 1;
      const rIn = Math.min(R, dPrev * 0.5);
      const rOut = Math.min(R, dNext * 0.5);
      const ax = lerp(cur[0], prev[0], rIn / dPrev);
      const ay = lerp(cur[1], prev[1], rIn / dPrev);
      const bx = lerp(cur[0], next[0], rOut / dNext);
      const by = lerp(cur[1], next[1], rOut / dNext);
      d += i === 0 ? `M${ax.toFixed(1)} ${ay.toFixed(1)}` : `L${ax.toFixed(1)} ${ay.toFixed(1)}`;
      d += `Q${cur[0].toFixed(1)} ${cur[1].toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
    }
    return d + 'Z';
  }

  capitalName(factionId: string): string {
    return this.capitalNames[factionId] ?? '?';
  }

  onCellClick(cell: Cell): void {
    this.selectedCellId = cell.id;
    const ownerId = this.ownerOf(cell.id);
    const faction = this.world.factions.find((f) => f.id === ownerId) ?? null;
    const isCapital = this.world.factions.some((f) => f.capitalCellId === cell.id);
    const capitalFaction = this.world.factions.find((f) => f.capitalCellId === cell.id);

    // Track whether the selected cell is a capital (for marching-ants border).
    this.selectedIsCapital = isCapital;

    // Selecting a capital highlights its whole realm in the faction colour; any
    // other cell clears the area highlight (the cell's own ochre wash stays).
    this.highlightedFactionId = isCapital ? (capitalFaction?.id ?? null) : null;
    this.updateRealmHighlight();

    this.cellSelected.emit({
      cell,
      factionName: faction?.name ?? null,
      factionColor: faction?.color ?? null,
      factionLore: faction?.lore ?? null,
      isCapital,
      capitalName: isCapital ? (this.capitalNames[capitalFaction?.id ?? ''] ?? null) : null,
      ownerFactionId: ownerId,
      corruption: this.corruptionOf(cell.id),
    });
  }
}
