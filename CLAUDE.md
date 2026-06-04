# CLAUDE.md — LoreForge

## Visión del proyecto

Generador web de mapas de fantasía "vivos": el usuario rellena un cuestionario breve y obtiene
un mundo procedural envejecido (civilizaciones que nacen y caen, guerras, corrupción, figuras
legendarias). El resultado es un mapa interactivo con estética de libro de fantasía que se
explora haciendo click para descubrir lore e historias — al estilo del modo leyendas de
*Dwarf Fortress*, pero moderno y potenciado por IA.

Documento de viabilidad completo: [`docs/VIABILITY.md`](docs/VIABILITY.md).

---

## Stack

| Capa | Tecnología |
|------|------------|
| Frontend / SPA | Angular + TypeScript |
| Generación de terreno | `seedrandom` + `d3-delaunay` (Voronoi) + ruido simplex — determinista por semilla |
| Motor de simulación | TypeScript propio, determinista; corre en Web Worker o backend Node |
| Render del mapa | SVG (vectorial + interactivo) con filtros `feTurbulence`/`feDisplacementMap`; Canvas como fallback |
| LLM | Compatible con OpenAI, BYO-key (la clave la pone el usuario por petición); salida JSON para datos, texto libre para narrativa |
| Persistencia (diferida) | Postgres (Supabase/Neon) + storage de objetos |

El LLM **no** dirige la historia: la adorna. El motor de simulación es la única fuente de
verdad del estado del mundo; el LLM recibe IDs y devuelve texto anclado a esos IDs.

---

## Convenciones del proyecto

### PROGRESS.md — Registro por sesión

`PROGRESS.md` es la bitácora del proyecto. En cada sesión que modifique archivos, añade una
entrada nueva **AL PRINCIPIO** del archivo con esta plantilla:

```
## YYYY-MM-DD — <título corto de la sesión>
- **Hecho:** qué se implementó/cambió (con archivos clave).
- **Decisiones:** elecciones técnicas y su porqué.
- **Features tocadas:** ids de features.json afectadas y su nuevo estado.
- **Próximos pasos:** qué queda inmediatamente después.
```

- Las entradas más recientes van **arriba** (orden cronológico inverso).
- No borres entradas anteriores.

### features.json — Estado de las features

`features.json` es el inventario canónico de qué está implementado y qué falta:

1. **Antes de implementar** algo, comprueba que existe su feature. Si no, **añádela** con
   `id` (kebab-case único), `title`, `area` (uno de la lista `areas`), `status:"planned"` y
   `added` (fecha de hoy).
2. **Al empezarla** → `status:"in_progress"`.
3. **Al terminarla** → `status:"done"` + `completed` con la fecha.
4. **Si se bloquea** → `status:"blocked"` + `notes` con el motivo.
5. **Actualiza siempre** el campo `updated` con la fecha actual al modificar el archivo.
6. **Nunca dejes que el código y `features.json` diverjan.**
