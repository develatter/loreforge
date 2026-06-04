/**
 * Visual preview of the procedural relief (forests / mountains / crops).
 *
 * Generates a real world with the engine, builds the relief geometry with the
 * SAME relief.ts module the app uses, writes a self-contained SVG, and rasterizes
 * it with headless Chrome.
 *
 * Run:  npx tsx scripts/preview-relief.mjs
 * Out:  /tmp/relief-preview.svg  +  /tmp/relief-preview.png
 */
import { writeFileSync } from 'fs';
import { execFileSync } from 'child_process';

import { generateTerrain } from '../src/engine/terrain.ts';
import { runSimulation, buildWorld } from '../src/engine/simulation.ts';
import {
  buildForest,
  buildMountain,
  buildCrop,
  PINE_FILL,
  PENCIL,
  PEAK_FILL,
  PEAK_SHADE,
  PEAK_SNOW,
} from '../src/app/components/map-view/relief.ts';
import { buildCoastline } from '../src/app/components/map-view/coastline.ts';

const W = 800;
const H = 600;
const seed = process.argv[2] ?? 'preview-relief';

const { cells, rivers } = generateTerrain({ seed, width: W, height: H, cellCount: 500, seaLevel: 0.4 });
const { factions, settlements, figures, events, history } = runSimulation(cells, { seed, turns: 10, factionCount: 4 });
const world = buildWorld(seed, cells, rivers, factions, settlements, figures, events, 10, history);
world.width = W;
world.height = H;

const isMtn = (c) => c.biome === 'mountain' || c.biome === 'snowcap';
const pointsStr = (v) => v.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

const coast = buildCoastline(cells, seed);

const isForest = (c) => c.biome === 'forest' || c.biome === 'rainforest' || c.biome === 'taiga';
const pineColor = (p) => PINE_FILL[p.tone] ?? PINE_FILL[0];

// Unified, depth-sorted relief (pines + peaks + castles), like the component.
const reliefItems = [];
for (const c of cells) {
  if (isForest(c)) {
    for (const p of buildForest(c, seed)) reliefItems.push({ kind: 'pine', y: p.baseY, d: p.d, fill: pineColor(p) });
  } else if (isMtn(c)) {
    const n = c.neighbors.filter((i) => isMtn(cells[i])).length;
    for (const pk of buildMountain(c, n, c.biome === 'snowcap', seed)) reliefItems.push({ kind: 'peak', y: pk.baseY, ...pk });
  }
}
for (const fa of world.factions) {
  const c = cells[fa.capitalCellId];
  if (c) reliefItems.push({ kind: 'castle', y: c.y, x: c.x });
}
reliefItems.sort((a, b) => a.y - b.y);
const crops = cells
  .filter(
    (c) =>
      !c.isWater &&
      c.ownerFactionId !== null &&
      c.elevation < 0.55 &&
      c.corruption <= 0.15 &&
      ['grassland', 'savanna', 'shrubland', 'beach'].includes(c.biome),
  )
  .map((c) => buildCrop(c, seed));

console.log(`relief=${reliefItems.length} crops=${crops.length}`);
const CASTLE = 'file:///Users/latte/projects/map/public/castle.svg';
const renderItem = (it) => {
  if (it.kind === 'pine')
    return `<path d="${it.d}" fill="${it.fill}" stroke="${PENCIL}" stroke-width="0.7" stroke-linejoin="round" stroke-linecap="round"/>`;
  if (it.kind === 'peak')
    return `<path d="${it.outline}Z" fill="${PEAK_FILL}"/><path d="${it.shade}" fill="${PEAK_SHADE}"/>` +
      `<path d="${it.outline}" fill="none" stroke="${PENCIL}" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round"/>` +
      (it.snow ? `<path d="${it.snow}" fill="${PEAK_SNOW}" stroke="${PENCIL}" stroke-width="0.6"/>` : '');
  const x = (it.x - 17).toFixed(1), y = (it.y - 34).toFixed(1);
  return `<image href="${CASTLE}" x="${x}" y="${y}" width="34" height="34" filter="url(#castle-bg)"/>` +
         `<image href="${CASTLE}" x="${x}" y="${y}" width="34" height="34" filter="url(#ink-tint)"/>`;
};
// Group: clipped pine/peak runs + unclipped castle groups (same as the component).
const reliefGroups = [];
for (const it of reliefItems) {
  const clip = it.kind !== 'castle';
  const last = reliefGroups[reliefGroups.length - 1];
  if (last && last.clip && clip) last.items.push(it);
  else reliefGroups.push({ clip, items: [it] });
}
const reliefSvg = reliefGroups
  .map(
    (g) =>
      `<g ${g.clip ? 'clip-path="url(#land-clip)" filter="url(#pencil)"' : ''}>${g.items.map(renderItem).join('')}</g>`,
  )
  .join('');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<defs>
  <filter id="wobble" x="-5%" y="-5%" width="110%" height="110%">
    <feTurbulence type="fractalNoise" baseFrequency="0.018" numOctaves="2" seed="11" result="t"/>
    <feDisplacementMap in="SourceGraphic" in2="t" scale="6" xChannelSelector="R" yChannelSelector="G"/>
  </filter>
  ${crops.map((c) => `<clipPath id="${c.clipId}"><polygon points="${c.plot}"/></clipPath>`).join('')}
  <clipPath id="land-clip"><path d="${coast.clip}" fill-rule="evenodd"/></clipPath>
  <filter id="ink-tint" x="0" y="0" width="100%" height="100%"><feColorMatrix type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0"/></filter>
  <filter id="castle-bg" x="-30%" y="-30%" width="160%" height="160%">
    <feMorphology in="SourceAlpha" operator="dilate" radius="0.8" result="fat"/>
    <feComponentTransfer in="fat" result="solid"><feFuncA type="linear" slope="9"/></feComponentTransfer>
    <feFlood flood-color="#e7d8b3" result="bg"/><feComposite in="bg" in2="solid" operator="in"/>
  </filter>
  <filter id="pencil" x="-12%" y="-12%" width="124%" height="124%">
    <feTurbulence type="fractalNoise" baseFrequency="0.03 0.035" numOctaves="2" seed="4" result="warp"/>
    <feDisplacementMap in="SourceGraphic" in2="warp" scale="1.6" xChannelSelector="R" yChannelSelector="G" result="rough"/>
    <feTurbulence type="fractalNoise" baseFrequency="0.7 0.9" numOctaves="2" seed="8" result="grain"/>
    <feColorMatrix in="grain" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.32 0.68" result="grainA"/>
    <feComposite in="rough" in2="grainA" operator="in"/>
  </filter>
</defs>
<rect width="${W}" height="${H}" fill="#c8ba96"/>
<g clip-path="url(#land-clip)"><rect width="${W}" height="${H}" fill="#e7d8b3"/></g>

<!-- crops -->
<g clip-path="url(#land-clip)" filter="url(#pencil)">${crops
  .map(
    (c) => `<g clip-path="url(#${c.clipId})"><polygon points="${c.plot}" fill="#d7c187" opacity="0.5"/>` +
      `<path d="${c.furrows}" fill="none" stroke="#6e5a32" stroke-width="0.55" stroke-opacity="0.55"/></g>` +
      `<polygon points="${c.plot}" fill="none" stroke="#6e5a32" stroke-width="0.6" stroke-opacity="0.4"/>`,
  )
  .join('')}</g>

<!-- coastline UNDER the relief (so it never crosses trees/mountains/castles) -->
<g><path d="${coast.stroke}" fill="none" stroke="#43331c" stroke-width="2.4" stroke-opacity="0.9" stroke-linejoin="round" stroke-linecap="round"/></g>

<!-- relief: depth-sorted; pencil+clip per pine/peak group, castles solid & unclipped -->
<g>${reliefSvg}</g>
</svg>`;

writeFileSync('/tmp/relief-preview.svg', svg);

const html = `<!doctype html><html><body style="margin:0">${svg}</body></html>`;
writeFileSync('/tmp/relief-preview.html', html);

const chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
execFileSync(chrome, [
  '--headless',
  '--disable-gpu',
  `--screenshot=/tmp/relief-preview.png`,
  `--window-size=${W},${H}`,
  '--default-background-color=00000000',
  'file:///tmp/relief-preview.html',
], { stdio: 'inherit' });

console.log('wrote /tmp/relief-preview.png');
