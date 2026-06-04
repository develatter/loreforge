# Estudio de viabilidad — Generador web de mapas de fantasía "vivos"

## Contexto

Se quiere validar la viabilidad de una web que genere mundos de fantasía al estilo del
*modo leyendas de Dwarf Fortress*, pero moderno, configurable y potenciado por IA. El
usuario rellena un cuestionario breve y obtiene un mundo procedural que ha sido "envejecido"
durante un periodo de tiempo: nacen y caen civilizaciones, se libran guerras, se corrompen
regiones, surgen figuras legendarias. El resultado es un mapa interactivo, con estética de
mapa de libro de fantasía, que el usuario explora haciendo click para descubrir lore e
historias.

Este documento **no es un plan de construcción**, sino un análisis de viabilidad: arquitectura
recomendada, diseño del componente más arriesgado (el motor de simulación), riesgos, coste de
LLM y un veredicto. Las decisiones de stack ya están fijadas (ver abajo).

### Entrada del usuario (cuestionario)
- **Número de facciones**: slider 0–6
- **Profundidad del lore**: slider 0–100 (determina años simulados + densidad de eventos/lore)
- **Semilla del mapa**: opcional, aleatoria por defecto (terreno + simulación reproducibles)
- **Descripción breve**: 1–2 líneas a modo de prompt (tono, ambientación, temática)

### Decisiones de stack fijadas
- **Frontend/framework**: Angular + TypeScript (SPA)
- **Motor de simulación**: propio, **determinista**. El LLM **no** dirige la historia; la
  adorna, inyecta eventos creativos acotados, narra el log y escribe el lore de zonas relevantes.
- **Generación de mapa**: propia y personalizada (inspiración en Azgaar, **sin forkearlo**).
- **Render**: estilo mapa de libro de fantasía / medieval (pergamino, tinta, montañas dibujadas).
- **LLM**: OpenAI (salida estructurada con JSON Schema para datos; texto libre para narrativa).

---

## Visión del producto / flujo

1. Pantalla de cuestionario (4 controles) → al enviar, se lanza la generación.
2. **Generación de terreno** determinista a partir de la semilla.
3. **Poblamiento** con las facciones (0–6) y estado inicial del mundo.
4. **Simulación temporal** (el "envejecido"): N turnos ∝ profundidad de lore. Cada turno
   produce eventos estructurados en un log.
5. **Capa LLM**: nombres, eventos de sabor, narración de la crónica y lore de POIs/regiones.
6. **Render** del mapa estilo libro de fantasía + **exploración interactiva** (click → lore).
7. (Diferida) Persistir y compartir mundos; *slider temporal* para ver el mundo en distintos años.

---

## Arquitectura técnica

### Capas
| Capa | Tecnología recomendada | Notas |
|------|------------------------|-------|
| UI / SPA | Angular + TypeScript | Cuestionario, visor de mapa, panel de lore, progreso |
| Generación de terreno | `seedrandom` + `d3-delaunay` (Voronoi) + ruido simplex | Determinista por semilla |
| Motor de simulación | TypeScript propio (puede correr en Web Worker o backend) | Núcleo del proyecto |
| Render del mapa | **SVG** (vectorial + interactivo) con filtros; Canvas si hay problemas de rendimiento | Estética hecha a mano |
| Orquestación LLM | Backend Node (SDK de OpenAI) | Salida estructurada + narrativa |
| Persistencia (diferida) | Postgres (Supabase/Neon) + storage de objetos | Estado del mundo en JSON |

> **¿Dónde corre la simulación?** Recomendado: TypeScript puro, aislado de Angular, ejecutable
> tanto en un **Web Worker** (no bloquea la UI, mundos pequeños/medianos sin backend) como en un
> **backend Node** (mundos grandes / profundidad alta). El mismo código se reutiliza en ambos.

### El "estado del mundo" (el pegamento)
Estructura central que todo lee/escribe. La **simulación es la única fuente de verdad**; el LLM
solo recibe IDs + contexto y devuelve texto atado a esos IDs (evita inventar lugares inexistentes).

```ts
World      { seed, params, currentYear }
Cell       { id, neighbors[], elevation, moisture, temperature, biome, isWater, riverId,
             ownerFactionId, corruption }
Faction    { id, name, archetype, color, capitalCellId, cellIds[], status, relations{}, leaderIds[] }
Settlement { id, cellId, name, type, foundedYear, destroyedYear?, factionId }
Character  { id, name, factionId, bornYear, diedYear?, role }
Event      { id, year, type, actorIds[], cellIds[], summary, narrative? }
POI        { id, cellId, type, name, loreId? }
Lore       { id, targetType, targetId, text }
```

---

## Núcleo: el motor de simulación (componente de mayor riesgo)

Es, en esencia, un mini world-gen estilo Dwarf Fortress. Pipeline determinista (RNG sembrado):

### 1. Terreno
- Muestreo de puntos (Poisson-disk) → diagrama de **Voronoi** (`d3-delaunay`). Las celdas son
  la unidad espacial y el ancla natural del lore.
- **Heightmap**: ruido simplex multi-octava por celda. Nivel del mar configurable → tierra/agua.
- **Clima**: temperatura (latitud + altitud) y humedad (distancia a agua / vientos).
- **Biomas**: matriz temperatura × humedad → bosque, desierto, tundra, selva, pradera, montaña…
- **Ríos**: flujo cuesta abajo desde celdas altas/húmedas hacia el mar.

### 2. Poblamiento inicial (0–6 facciones)
- Elegir capitales separadas en celdas fértiles/costeras.
- Cada facción recibe arquetipo/cultura base (influidos por semilla + descripción del usuario),
  color y territorio inicial por *flood-fill* ponderado por transitabilidad.

### 3. Simulación temporal (el "envejecido")
Número de turnos ∝ profundidad de lore. Cada turno, sistemas deterministas actualizan el estado
y emiten **eventos estructurados**:
- **Población/economía** crecen según bioma y recursos.
- **Expansión** territorial a celdas vecinas libres.
- **Diplomacia/guerra**: relaciones entre vecinas; guerras transfieren celdas; facciones pueden caer.
- **Fundación/caída de asentamientos**.
- **Corrupción/eventos de mundo**: una región se corrompe y se propaga (mecánica tipo DF).
- **Figuras notables**: líderes nacen, gobiernan y mueren (genealogías simples).

**Determinismo**: misma semilla + mismos parámetros → mismo terreno y misma historia de eventos.

### 4. Capa LLM (enriquecimiento, no dirección)
- **Naming** (estructurado): facciones, ciudades, regiones, líderes, coherentes con la descripción.
- **Eventos creativos** (estructurado): el LLM propone eventos de sabor (artefacto legendario,
  profecía, plaga) que el motor valida e incorpora como eventos legítimos.
- **Narración** (texto): convierte el log en crónicas legibles, por lotes/resúmenes.
- **Lore de zonas** (texto): descripciones de regiones, ciudades, ruinas y POIs relevantes.

---

## Render estilo "mapa de libro de fantasía"

- **SVG** como base: vectorial, interactivo (regiones/marcadores clicables), y con `feTurbulence`/
  `feDisplacementMap` para costas y fronteras con aspecto dibujado a mano.
- Estética: fondo pergamino (textura/patrón), paleta tinta/sepia, **montañas** como símbolos
  dibujados, **bosques** con iconografía de árboles, etiquetas con tipografía de fantasía, rosa de
  los vientos y marco decorativo.
- **Interacción**: click en ciudad/región/POI → panel lateral con su lore y los eventos históricos
  ligados a ese lugar.
- **Feature diferenciadora (diferida)**: *slider temporal* para ver el mundo en distintos años,
  posible gracias al log determinista turno a turno.
- **Rendimiento**: miles de celdas en SVG pueden ir lentas → fusionar celdas en regiones por
  facción/bioma para reducir nodos, o capa base en Canvas + capa SVG solo para interacción.

---

## Riesgos y mitigaciones

1. **Complejidad del motor** (mayor riesgo/esfuerzo): es reimplementar un world-gen.
   → Empezar con pocos sistemas (expansión + guerra + fundación) y crecer incrementalmente.
2. **Coherencia espacial LLM ↔ mapa**: que el lore corresponda a lugares reales.
   → El motor es la fuente de verdad; el LLM recibe IDs y devuelve texto atado a IDs; JSON Schema
   estricto evita alucinar lugares.
3. **Coste/latencia del LLM a profundidad alta**: muchos eventos = muchos tokens.
   → El LLM **no** narra turno a turno; resume por lotes y destaca lo relevante. Más profundidad =
   más años simulados (barato y determinista), con narración acotada. Usar prompt caching del
   contexto del mundo y modelo barato para el grueso de texto.
4. **Estética hecha a mano**: lograr el look de libro de fantasía es art-direction no trivial.
   → Iterar con filtros SVG/texturas; aceptar un MVP estético y pulir.
5. **Rendimiento del render** (ver sección anterior).
6. **Expectativa de determinismo con IA**: el terreno y los eventos son reproducibles; la **prosa
   no** necesariamente. Comunicarlo al usuario (la semilla fija el mundo, no las palabras exactas).

---

## Coste de LLM (orden de magnitud, OpenAI)

> Las tarifas cambian; verificar precios vigentes antes de comprometerse cifras.

Estrategia recomendada: **modelo barato (clase `mini`) para el grueso de texto** (narración, lore)
y un **modelo más capaz solo para naming/estructura** crítica. Por mundo a profundidad alta el
volumen estimado ronda 50–150K tokens (naming + eventos creativos + narración por lotes + lore de
~20–50 POIs). Con modelos `mini` esto cae en **céntimos por mundo**; con modelos premium podría
subir a ~**0,5–2 $/mundo**. Prompt caching del contexto reduce el coste de llamadas repetidas.
**Conclusión de coste: viable** incluso a profundidad alta si se reserva el modelo caro para lo justo.

---

## Veredicto de viabilidad

**Viable.** Ninguna pieza es un bloqueante técnico:
- Generación procedural determinista: problema resuelto y bien documentado.
- Motor de simulación: es el mayor esfuerzo, pero es trabajo incremental conocido, no investigación.
- Capa LLM con OpenAI: madura; la salida estructurada cubre la coherencia espacial.
- Render estilo libro de fantasía: factible con SVG; el reto es estético, no técnico.

El riesgo se concentra en **el alcance del motor de simulación** y en la **estética**, no en
imposibilidades. Recomendación: antes de comprometerse a fondo, hacer un **spike** que valide el
bucle completo a pequeña escala (ver abajo).

---

## Cómo validar las conclusiones (spike sugerido)

Para sostener este veredicto con evidencia, un prototipo mínimo de ~1 bucle end-to-end:
1. Generar terreno Voronoi determinista a partir de una semilla (sin clima fino).
2. Colocar **1–2 facciones** y simular **~10 turnos** con 2 sistemas (expansión + guerra).
3. Una llamada a OpenAI con **salida estructurada** para nombrar facciones/ciudades y narrar el log.
4. Render SVG básico del estado final, con click en una ciudad que muestre su lore.

Si este bucle produce un mundo coherente y explorable, el resto es escalar sistemas y pulir
estética. Métricas a observar: coherencia LLM↔mapa, latencia total, coste por generación.

---

## Roadmap orientativo (post-viabilidad)
- **F0 — Spike**: el bucle mínimo de arriba.
- **F1 — Terreno + render bonito**: generador completo (clima, biomas, ríos) y estética de libro.
- **F2 — Motor de simulación**: sistemas base (expansión, guerra, fundación/caída, corrupción, figuras).
- **F3 — Capa LLM**: naming + eventos creativos + narración + lore.
- **F4 — Exploración interactiva**: panel de lore + slider temporal.
- **F5 — Persistencia + compartir**: guardar y revisitar mundos.
