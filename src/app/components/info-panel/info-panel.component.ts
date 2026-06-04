// ─────────────────────────────────────────────────────────────────────────────
// InfoPanelComponent — sidebar showing selected cell info and world chronicle.
// ─────────────────────────────────────────────────────────────────────────────

import { Component, Input, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import type { SelectedCell } from '../map-view/map-view.component';
import type { Figure, Settlement, World, WorldEvent } from '../../../engine/types';
import type { Legend, EraChronicle } from '../../services/llm.service';
import { eraKeyForYear } from '../../services/llm.service';

type RightSection = 'chronicle' | 'legends' | 'figures' | 'events';

@Component({
  selector: 'app-info-panel',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './info-panel.component.html',
  styleUrls: ['./info-panel.component.css'],
})
export class InfoPanelComponent {
  @Input() selected: SelectedCell | null = null;
  @Input() world: World | null = null;
  @Input() events: WorldEvent[] = [];
  @Input() chronicle: string = '';
  @Input() eraChronicles: EraChronicle[] = [];
  @Input() legends: Legend[] = [];
  /** Year being viewed (F4 time slider). null = present; filters cell events. */
  @Input() year: number | null = null;

  /** Which accordion section the user last opened on the right card. */
  private openSection: RightSection | null = null;

  private readonly sectionOrder: { key: RightSection; label: string }[] = [
    { key: 'chronicle', label: 'Chronicle' },
    { key: 'legends', label: 'Legends' },
    { key: 'figures', label: 'Notable figures' },
    { key: 'events', label: 'Events here' },
  ];

  /** The chronicle chapter for the era of the year being viewed (slider-driven).
   *  Falls back to the whole-age chronicle when no per-era chapters exist. */
  get currentEraChronicle(): EraChronicle | null {
    if (this.eraChronicles.length === 0) return null;
    const total = this.world?.currentYear ?? 0;
    const year = this.year ?? total;
    const era = eraKeyForYear(year, total);
    return this.eraChronicles.find((e) => e.era === era) ?? this.eraChronicles[0];
  }

  private sectionHasContent(key: RightSection): boolean {
    switch (key) {
      case 'chronicle':
        return this.eraChronicles.length > 0 || !!this.chronicle;
      case 'legends':
        return this.legends.length > 0;
      case 'figures':
        return this.figures.length > 0;
      case 'events':
        return this.cellEvents.length > 0;
    }
  }

  /** Sections that currently have something to show (drives the accordion). */
  get availableSections(): { key: RightSection; label: string }[] {
    return this.sectionOrder.filter((s) => this.sectionHasContent(s.key));
  }

  /** Exactly one section is always open: the user's pick, or the first available. */
  get activeSection(): RightSection | null {
    const avail = this.availableSections;
    if (avail.length === 0) return null;
    if (this.openSection && avail.some((s) => s.key === this.openSection)) return this.openSection;
    return avail[0].key;
  }

  selectSection(key: RightSection): void {
    this.openSection = key;
  }

  get cellEvents(): WorldEvent[] {
    if (!this.selected) return [];
    return this.events.filter(
      (e) => e.cellId === this.selected!.cell.id && (this.year === null || e.year <= this.year),
    );
  }

  /** Settlement sitting on the selected cell, if any. */
  get settlement(): Settlement | null {
    if (!this.selected || !this.world || this.selected.cell.settlementId === null) return null;
    return this.world.settlements.find((s) => s.id === this.selected!.cell.settlementId) ?? null;
  }

  /** Figures tied to the selected cell: born here, or belonging to its ruling faction. */
  get figures(): Figure[] {
    if (!this.selected || !this.world) return [];
    const cellId = this.selected.cell.id;
    const owner = this.selected.ownerFactionId;
    return this.world.figures.filter(
      (f) => f.homeCellId === cellId || (owner !== null && f.factionId === owner),
    );
  }

  corruptionLabel(c: number): string {
    if (c < 0.05) return 'none';
    if (c < 0.3) return 'tainted';
    if (c < 0.6) return 'blighted';
    return 'consumed';
  }

  tempLabel(t: number): string {
    if (t < 0.2) return 'frozen';
    if (t < 0.4) return 'cold';
    if (t < 0.65) return 'temperate';
    if (t < 0.85) return 'warm';
    return 'hot';
  }

  moistLabel(m: number): string {
    if (m < 0.25) return 'arid';
    if (m < 0.5) return 'dry';
    if (m < 0.75) return 'humid';
    return 'wet';
  }
}
