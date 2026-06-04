# Progreso

<!-- Entradas nuevas SIEMPRE arriba. No borrar entradas antiguas. -->

## 2026-06-04 — Depuración del deploy Docker: castillo en negro + el modelo "no funciona"

- **Hecho:** Diagnóstico con el contenedor REAL (build + run + render headless Chrome). (1) **Castillo negro:** descartado problema de servir el asset — `castle.svg` se sirve 200 `image/svg+xml` y los castillos **renderizan bien** en un build limpio (verificado por captura del mapa auto-generado en `:3997`). Conclusión: la imagen Docker del usuario estaba **cacheada/antigua**; se arregla con rebuild sin caché. (2) **Modelo:** bug real → `server/index.ts` se **tragaba** cualquier error del LLM y devolvía el fallback con HTTP 200 sin señal. Fix `flavour-error-surfacing`: el server adjunta `warning` al fallback; la UI muestra un banner explicando el motivo (401, 404, baseURL sin `/v1`…) sin perder el mapa.
- **Decisiones:** mantener el fallback (el mapa siempre se renderiza) pero **hacer visible** el fallo; no cachear resultados con warning para permitir reintento.
- **Features tocadas:** `flavour-error-surfacing` → **done**.
- **Verificación:** `ng build` OK; server real → key inválida devuelve `warning:"AI flavour failed: 401 Incorrect API key…"`, sin creds → sin warning; render del contenedor con castillos correctos (sin regresión).
- **Próximos pasos:** confirmar con el usuario que el rebuild `--no-cache` arregla el castillo; si persiste, comprobar navegador (posible bug de Safari con filtros SVG sobre `<image>`).

## 2026-06-04 — Repo público LoreForge: slider de lifespan + limpieza de marca residual

- **Hecho:** (1) Feature `world-lifespan-slider`: el *World lifespan* pasa de `<input type=number>` (20–300) a `<input type=range>` **10–500** con el valor en el label (`app.html`); clamp del share-link en `app.ts` ajustado a (10,500); comentario del campo actualizado. (2) Limpieza de marca residual `fantasy-map`: tag de Docker en el README (`docker build -t loreforge`) y `docker-compose.yml` (service/image/container → `loreforge`).
- **Decisiones:** slider coherente con Sea level/Factions; Angular `RangeValueAccessor` mantiene `turns` numérico. La mención `fantasy-map:latest` en PROGRESS.md (entrada del 2026-06-03) se deja como registro histórico del comando real ejecutado entonces.
- **Features tocadas:** `world-lifespan-slider` → **done**.
- **Verificación:** `ng build` OK (output `dist/loreforge`, 269 kB main).
- **Próximos pasos:** `app-branding-polish` (favicon, meta og/description, footer con créditos/licencia).

## 2026-06-04 — Sync de main con el merge del PR #1 + reescritura del README

- **Hecho:** se sincronizó `main` local con `origin/main` (fast-forward `3387c2f` → `9b18ea3`, el merge del PR #1 `feat/production-readiness`). Reescritura completa de `README.md`: eliminado todo lo de DeepSeek/clave en servidor (desfasado), documentado el modelo **BYO-key** real, el cuestionario de creación de mundos, el slider temporal por eras, el despliegue Docker single-container y el guard SSRF.
- **Decisiones:** el README pasa de describir "clave en servidor (DeepSeek)" a la arquitectura actual "credenciales por petición, nunca almacenadas". Estructura nueva: Crear un mundo → IA opcional → Arrancar → Docker → Determinismo → Arquitectura.
- **Features tocadas:** ninguna (solo documentación; `features.json` sin cambios).
- **Próximos pasos:** decidir cómo abrir el repo como open source sin exponer el historial de commits.

## 2026-06-03 — Verificación de la imagen Docker (build + run reales) y del guard SSRF

- **Hecho:** se construyó la imagen (`docker build -t fantasy-map:latest .`) y se arrancó un contenedor (`docker run -p 3990:3000`). Comprobado en vivo: el server arranca en modo BYO-key, `GET /` sirve el SPA (HTTP 200), `POST /api/enrich` **sin** credenciales devuelve el fallback determinista, y el **guard SSRF** responde **400** a: baseUrl `http://` (no https), `localhost`, y `https://` con IP loopback `127.0.0.1` / metadata `169.254.169.254` / privada `10.0.0.5`.
- **Decisiones:** queda **pendiente para producción** poner **TLS** delante (el contenedor sirve HTTP plano en :3000) y rate-limit → van en `ci-cd-hetzner`.
- **Features tocadas:** `dockerized-deploy` (nota actualizada: ahora verificado con Docker real, no solo el server local).
- **Verificación:** build de imagen + run + curl (SPA, fallback, 4 casos SSRF rechazados).
- **Próximos pasos:** CI/CD a Hetzner CX23 con TLS + rate-limit; empaque/branding (nombre, footer, favicon/meta).

## 2026-06-03 — Hardening SSRF del baseUrl + fix de change-detection zoneless (barra de carga)

- **Hecho:**
  - **Hardening SSRF** (`server/index.ts`): el `provider.baseUrl` lo controla el cliente y el server hace una petición saliente a él. Nuevo `assertSafeProviderUrl()` que exige **https** y **rechaza** cualquier host que sea (o resuelva por `dns.lookup`) una **IP privada/reservada** (10/8, 127/8, 169.254/16 incl. metadata, 172.16/12, 192.168/16, 100.64/10, multicast, `::1`, `fc00::/7`, `fe80::/10`) o un hostname `localhost`/`.local`/`.internal`. Env `LLM_ALLOW_PRIVATE=true` como escape para dev/local LLM. Si se rechaza → **400 {error}**; `llm.service` lanza en 400 para **mostrarlo al usuario** (otros fallos/red siguen cayendo al fallback silencioso).
  - **Fix bug barra de carga** (`app.config.ts`): la app **no incluye zone.js** y faltaba `provideZonelessChangeDetection()`. Resultado: los `(click)` disparaban CD pero los **timers/promesas no** → la barra de progreso no avanzaba y `this.world` (puesto tras la generación) no se renderizaba hasta que un click (Cancelar) forzaba CD. Añadido `provideZonelessChangeDetection()` → la barra avanza, el texto rota y el mundo aparece solo al terminar (sin necesidad de Cancelar). Arregla de paso el playback del slider y el feedback de "Link copied".
- **Decisiones:** SSRF como límite real en el servidor (el cliente no puede comprobar la IP resuelta); DNS-rebinding, rate-limit y TLS se documentan como residuales para el paso CI/CD.
- **Features tocadas:** `byo-key-flavour` (nota ampliada con el guard SSRF).
- **Verificación:** `ng build` OK; `tsc -p tsconfig.server.json --noEmit` OK.
- **Próximos pasos:** CI/CD con TLS (reverse proxy) + rate-limit; opcional allowlist de proveedores.

## 2026-06-03 — BYO-key (flavour LLM opcional, cualquier endpoint) + dockerización

- **Hecho:**
  - **BYO-key / flavour opcional** (`llm.service`, `server/index.ts`, `world-generator`, `app.*`): el servidor **ya no guarda ninguna API key**. El flavour (lore LLM) es **opcional**: el usuario activa un toggle "Add AI flavour" y rellena **Base URL + Modelo + API key** (cualquier endpoint OpenAI-compatible) + un **tono** corto (runepunk, dark elves…). Sin key → **fallback determinista** (nombra el mundo desde el **World name**, antes "Seed", ahora renombrado en la UI).
    - `enrichWorld(world, flavour?)`: sin flavour/key/model **no toca la red** (fallback local); con ellos hace `POST {dto, provider}`. Caché de lore keyed por `hash(dto)` **solo** (la key nunca entra en la clave). `shareUrl` comparte **solo el tono** (jamás key/model/baseUrl).
    - `server`: handler lee `{dto, provider}`; con creds → `callLlm` (`new OpenAI({apiKey, baseURL})`, modelo del provider); sin creds → fallback. **Nunca loguea** la key ni el modelo (solo seed + baseUrl).
    - Tono cap 200 chars; input de key `type=password autocomplete=off`.
  - **Fix layout**: `.questionnaire` pasa a `align-items: flex-start` + `.q-card { margin:auto }` → al desplegar el flavour la tarjeta crece **hacia abajo** y scrollea (ya no se mete bajo el header).
  - **Dockerización**: `Dockerfile` multi-stage (build SPA + runtime con tsx), `server` sirve el SPA estático (`STATIC_DIR`) + `/api` en **un solo puerto**; `.dockerignore`, `docker-compose.yml` (sin secretos), `.env.example` reescrito a BYO-key. Verificado localmente sin Docker (SPA HTTP 200 + fallback sin creds).
- **Decisiones (usuario):** Base URL + Modelo + Key en el form; **solo BYO-key** (servidor sin key); flavour = tono, no descripción; rename Seed→World name.
- **Features tocadas:** `byo-key-flavour` (nueva) → `done`; `dockerized-deploy` (nueva) → `done`; `app-branding-polish` y `ci-cd-hetzner` → `planned` (empaque y CI/CD a futuro).
- **Verificación:** `ng build` OK; `tsc -p tsconfig.server.json --noEmit` OK; smoke test del backend en modo prod (sirve SPA + fallback). La imagen Docker NO se construyó (sin docker en el entorno) → pendiente `docker compose up --build` en destino.
- **Próximos pasos:** CI/CD a Hetzner CX23 (`ci-cd-hetzner`); empaque/branding (`app-branding-polish`).

## 2026-06-03 — Crónica por eras (capítulo "Age of …" dinámico con el slider)

- **Hecho:** la crónica deja de ser un bloque único y se divide en **4 capítulos** (founding/expansion/conflict/decay), cada uno con **`ageName` ("Age of …")** + **`text`** (narrativa continua anclada al rango de años de la era). La sección Chronicle muestra el capítulo de la **era del año actual** del slider y cambia al moverlo.
  - `lore-fallback.ts`: tipos `EraKey`/`EraChronicle`, `LlmResult.eraChronicles`, `eraKeyForYear()` (cortes 0.15/0.45/0.75, espejo de `eraOf`), `buildEraChronicles` (ventana de eventos por era → counts → `eraText` por plantilla + `AGE_NAMES` por era).
  - `server/index.ts`: `SYSTEM_PROMPT` pide `eraChronicles` (4 capítulos en orden, `ageName` temático, `text` por rango y continuo); `buildUserPrompt` añade **ERA RANGES** (años por era); `mergeEraChronicles` tolerante (rellena cada era desde el fallback).
  - `llm.service` re-exporta `EraChronicle`/`EraKey`/`eraKeyForYear`; `world-generator` resuelve placeholders de facción en `ageName`+`text`; `app.ts` guarda/limpia `eraChronicles` y lo pasa al panel.
  - `info-panel`: `@Input eraChronicles` + getter `currentEraChronicle` (por `year`/`currentYear`); en la sección Chronicle, `h4.era-age` (ageName) + `p.chronicle` (text) dentro de `@for track e.era` → al cambiar de era se **recrea el nodo** y dispara la animación CSS `era-fade`.
- **Decisiones (usuario):** nombres de era **temáticos por mundo** (LLM, con fallback determinista); la UI muestra **solo la era actual** (swap, no bloque total); modelo **sigue deepseek-v4-pro** (confirmado: no hay `.env`, se usa el default de `server/index.ts`).
- **Features tocadas:** `era-chronicle` (nueva) → `done`.
- **Verificación:** `ng build` OK; `tsc -p tsconfig.server.json --noEmit` OK; fallback e2e (200 años) → 4 capítulos coherentes y deterministas (mismos dos corridas).
- **Próximos pasos:** probar contra DeepSeek real que los 4 capítulos respetan rangos y encadenan; valorar mostrar el `ageName` también junto a la banda de era activa del slider.

## 2026-06-03 — Árboles sólidos (filtro #pencil sin grano de alfa)

- **Hecho** (`map-view.component.html`, filtro SVG `#pencil`): los árboles (y picos) se veían **semitransparentes** porque el grano del filtro modulaba el alfa con suelo 0.68 (hasta 32% transparente, dejando ver los de detrás). Eliminado el grano (`feTurbulence` de alta frecuencia + `feColorMatrix` a alfa + `feComposite operator=in`); el filtro conserva **solo** el `feDisplacementMap` que rugosiza el contorno a mano. Resultado: pinos y montañas **opacos/sólidos**, con oclusión total entre los superpuestos, manteniendo el borde dibujado a lápiz.
- **Decisiones:** se sacrifica el sombreado de grafito (sutil) a cambio de solidez, como pidió el usuario; los cultivos/colinas que también usan `#pencil` conservan su translucidez propia (la dan sus atributos `opacity` a nivel de elemento, no el filtro).
- **Features tocadas:** `procedural-relief-assets` sigue `done` (ajuste estético).
- **Verificación:** `ng build` (AOT) OK.

## 2026-06-03 — Bandas de las 4 eras bajo el slider temporal

- **Hecho** (`app.ts`/`app.html`/`app.css`): el slider temporal gana una tira de **4 bandas de era** (Founding 15% / Expansion 30% / Conflict 30% / Decay 25%, espejo de `eraOf` del motor). `app.ts`: array `eras` + getter `currentEra` (corta `viewYear/currentYear` en 0.15/0.45/0.75). `app.html`: el `input[range]` se envuelve en `.time-track` (columna) con `.era-bands` debajo (4 `span.era-band` con `flex-basis%`, `title`=nombre, `.active` cuando es la era del año visible). `app.css`: bandas finas (4px) con color por era (founding verde, expansion oro, conflict óxido, decay púrpura); la activa pasa de `opacity .4` a `1`; hover muestra el nombre.
- **Decisiones:** mantenido tamaño fijo del slider (la tira va dentro del `.time-track` que ocupa el mismo ancho que el input); colores temáticos y sutiles para no competir con el mapa.
- **Features tocadas:** `timeline-era-bands` (nueva) → `done`.
- **Verificación:** `ng build` (AOT) OK.
- **Próximos pasos:** opcional, mostrar el nombre de la era activa como texto (con min-width fijo para no redimensionar).

## 2026-06-03 — UX de generación (cancel/reset/barra), slider de tamaño fijo, madera sin imagen, perf del mapa

- **Hecho:**
  - **Pantalla de generación** (`app.ts`/`app.html`/`app.css`): mientras `!loading`, el formulario muestra **Generate World** + **Reset form** (`resetForm()`, deshabilitado si genera). Mientras `loading`, se oculta el formulario y aparece `.forge`: **barra de progreso** (`.progress-bar` con shimmer CSS, `width` = `progress`) + **texto rotativo** (`flavorText`) + **Cancel**. `generate()` usa `genToken` (si cambia al resolver → no-op); `cancelGenerate()` lo incrementa y vuelve al form. `startProgress()` rota `FLAVORS` (9 líneas) cada 300 ms; `MIN_FORGE_MS=2400` garantiza ver el "forjado" aunque la generación sea instantánea. `ngOnDestroy` limpia el timer.
  - **Slider temporal de tamaño fijo** (`app.html`/`app.css`): el botón **Present ⏭** ya no aparece/desaparece (`@if(!isPresent)` eliminado) → siempre visible con `[disabled]="isPresent"` (causaba el cambio de tamaño incomodísimo). Estilos `:disabled`.
  - **Madera sin imagen** (`app.css .viewer`): a petición del usuario, **quitada** `url('/table-wood.jpg')` (ya no hace falta archivo en `public/`); la madera se **oscurece** y se hace más realista con gradientes (surco de tablón + bisel, veta vertical fina, variación tonal de marrones oscuros desaturados; `background-color #241509`). Viñeta suavizada.
  - **Rendimiento del mapa** (`map-view.component.ts`): el **lag al hacer click/scrubear** venía de recomputar costa + relieve procedural (`buildForest`/`buildMountain` de todas las celdas) en **cada** cambio de año y de reconstruir `toPoints` de ~400 polígonos en cada change-detection. Fix: `buildStaticLayers()` (costa/relieve/colinas/ríos) corre **solo al cambiar el world** (`this.world!==this.lastWorld`); `ngOnChanges` solo recombina relieve cacheado + castillos (year-aware) y lo dependiente del año; `toPoints` **memoizado** en `pointsById`.
- **Decisiones:**
  - Cancelación por **token** (no `AbortController`): la generación es una sola promesa (terreno+sim síncronos + LLM); invalidar el token da cancelación inmediata en UI sin reescribir el servicio.
  - Progreso **estimado/indeterminado** + textos rotativos (comunican actividad, no porcentaje exacto), con mínimo de 2.4 s para que se vea.
  - Relieve de bosques/montañas es **year-independent** → cachearlo elimina el trabajo pesado por frame; los castillos sí se rebuild por año (estado caído).
- **Features tocadas:** nuevas `done` → `questionnaire-loading-ux`, `timeline-fixed-size`, `map-render-perf`; `wood-table-background` actualizada (imagen quitada).
- **Verificación:** `ng build` (AOT) OK.
- **Próximos pasos:** PENDIENTE las **bandas de eras** en el slider (acordado antes, lo implemento a continuación). Si sigue habiendo lag, perfilar el `backdrop-filter` de las tarjetas y el filtro `#rough` en hover.

## 2026-06-03 — Fondo de la "mesa" con textura de madera (imagen) + gradientes de fallback

- **Hecho** (`src/app/app.css`, regla `.viewer`):
  - El fondo deja de ser solo gradientes-de-madera-cartoon: ahora apila una **IMAGEN real** de madera oscura ENCIMA. `background-image` lista 4 capas (orden de pintado de arriba a abajo): `url('/table-wood.jpg')` como capa **principal** + las 3 capas de gradiente previas (plank seams, vertical grain, tonal variation) **por debajo** como **fallback** si la imagen no carga.
  - Propiedades **por-capa** (de izquierda a derecha): `background-size: cover, auto, auto, auto;` `background-position: center, center, center, center;` `background-repeat: no-repeat, repeat, repeat, no-repeat;` → solo la imagen usa `cover/center/no-repeat`; los gradientes tilean como antes. `background-color` de respaldo oscurecido a `#5a3b1c`.
  - Añadida **viñeta** `.viewer::after` (`radial-gradient` transparente al 55% → `rgba(20,10,2,.45)` al 100%, `pointer-events:none`) para integrar el pergamino del mapa sobre la madera oscura. Queda **por debajo** de las tarjetas (info-panel `:host` tiene `z-index:4`) y oscurece solo bordes/madera; no intercepta clicks.
  - **NO** se tocaron los insets del mapa (`.viewer app-map-view` `left/right: calc(var(--card-w)+var(--gap)*2)`) ni `.map-svg` (sigue transparente). Solo cambió el `background` del `.viewer` (+ pseudo-elemento). `app.html` no se tocó.
- **⚠️ ACCIÓN PENDIENTE DEL USUARIO:** el binario **`public/table-wood.jpg` debe ser provisto por el usuario** — la imagen NO estaba disponible para el agente, solo se cableó la ruta en CSS. Angular sirve `public/` en la raíz del sitio, así que en CSS la referencia es `url('/table-wood.jpg')`. Si el archivo falta, el navegador cae a las capas de gradiente y se sigue viendo madera (sin romperse).
- **Decisiones:** apilado imagen+gradiente en un solo `background-image` (la imagen tapa los gradientes cuando carga; los gradientes son fallback automático del propio navegador). Viñeta como `::after` en vez de tocar el SVG, para integrar sin alterar el render del mapa.
- **Features tocadas:** `wood-table-background` (nueva) → `done`.
- **Verificación:** `npx ng build` **NO** ejecutado (permiso de Bash denegado en esta sesión); el usuario debe correrlo. Es un cambio **solo-CSS** (sin template/types → sin riesgo de AOT) y `app.css` mide 5.3kB, por debajo del budget `anyComponentStyle` (6kB warn / 10kB error).
- **Próximos pasos:** el usuario guarda la imagen en `public/table-wood.jpg` y corre `npx ng build`; ajustar intensidad de la viñeta o `background-position` si la textura no encuadra bien.

## 2026-06-03 — Implementación del rediseño temporal (ventana 0–300 años, eras, escalas lentas)

- **Hecho** (`src/engine/simulation.ts`, `src/app/app.ts`, `src/app/app.html`):
  - **Eras**: `eraOf(year, span)` + `ERA_RATES` (founding 0–15% / expansion 15–45% / conflict 45–75% / decay 75–100%) con tasas base de `expand`/`war`/`found` por era. El bucle de turnos lee la era del año y la aplica.
  - **Rasgos por mundo/semilla**: `traits` (Map por facción, rolado del RNG tras crear capitales) con `expansion` 0.65–1.45 y `war` 0.6–1.5 que **multiplican** las tasas de era → densidad final **variable por semilla**.
  - **Escalas realistas (1 tick = 1 año)**: expansión normalmente **1 celda/intento** (2 ocasional en Expansión), gateada por prob anual; figuras viven **40–75 años** (`FIGURE_LIFESPAN_MIN/SPAN`), `FIGURE_BIRTH_PROB` 0.3→**0.05**; hazañas gateadas (`HERO_ACT_PROB`/`TYRANT_ACT_PROB`), y `tyrantBlight` solo actúa en **Decadencia** (`year >= corruptionStartYear`).
  - **Blight lento**: prende a `floor(turns*0.75)`, `CORRUPTION_SPREAD` 0.18→**0.035** (frente que repta). `growSettlements` +2/-2 (ciudad tras décadas).
  - **`computeModifiers` reescrito**: `expandBonus`/`warProb` pasan de valores absolutos a **bonos aditivos** sobre la base de era (ruler +expand/found, warlord/tyrant +warProb, warlord −threshold, sage +found/resist).
  - **UI/playback** (`app.ts`/`app.html`): `turns` default **200**, clamp de URL **20–300**, input "World lifespan (years)" min20/max300/step10. Playback **por pasos** (`playStep = ceil(years/60)`, intervalo 220 ms → reproducir cualquier W en ~15 s; el slider sigue scrubeando año a año).
- **Decisiones:**
  - Determinismo intacto: orden de draws fijo; los rasgos se rolan una vez tras crear capitales; los gates con `&&` cortocircuitan de forma determinista.
  - Tasas calibradas con un script de sanidad (3 semillas) hasta lograr: blight en año 150 cubriendo ~30–45% a 200 años, owned 74–99% según semilla, evolución gradual sin saturar.
- **Features tocadas:** `sim-temporal-redesign` → `done`.
- **Verificación:** `ng build` (AOT) OK; `scripts/test-sim-determinism.mjs` (motor real) idéntico en dos corridas; pacing sanity a 200 y 300 años (histLen 201/301, blight prende a 75%, densidad variable por semilla).
- **Próximos pasos:** implementar las estructuras futuras documentadas (`feat-roads`, `feat-evil-forts`, `feat-mage-towers`); valorar exponer la era actual en la UI; revisar rendimiento del re-render del mapa al scrubear.

## 2026-06-03 — Resaltado de celda seleccionada BAJO el relieve + borde estilo área de facción

- **Hecho:** separado el aspecto VISUAL de la celda seleccionada de su hit-target y rediseñado su borde. Archivos: `src/app/components/map-view/map-view.component.html` y `.../map-view.component.ts`.
  - `cells-layer` pasa a ser SOLO hit-targets transparentes (`fill="transparent"`, `stroke="none"`); se le quitó el lavado/borde de la celda seleccionada. La detección de clicks (`onCellClick`) no se tocó.
  - Nueva capa `selected-cell-layer` (`pointer-events="none"`) colocada ANTES de `relief-layer` (junto a `blight`/`faction`/`realm-outline`), que dibuja el lavado de color (`selectedFillFor` + `selectedOpacityFor`, sin cambios) y el borde de la celda → árboles/montañas/castillos quedan POR ENCIMA y ya no los tapa.
  - Borde nuevo: `selectedStrokeFor(cell)` = color de la facción dueña (`ownerOf`→`faction.color`) o `SELECTED_STROKE` (`#43331c`, sepia oscuro) si neutral. Trazado con `selectedCellPath(cell)`: path cerrado REDONDEADO (cada vértice Voronoi → esquina cuadrática `Q` con radio 4px clampeado a media arista) + `filter="url(#rough)"` → craggy/orgánico estilo borde de área de facción. `stroke-width="2"`, `stroke-opacity="0.85"`, linejoin/linecap `round`.
  - `capital-selection-layer` (marching-ants blancas) MOVIDA a DESPUÉS de `relief-layer` (antes estaba antes y el comentario mentía sobre estar "encima") → ahora sí queda por encima del castillo/relieve y siempre visible.
- **Decisiones:** path redondeado real (no solo `stroke-linejoin="round"`) con cuádricas por cada vértice para suavizar los ángulos del Voronoi; reúso del filtro `#rough` ya existente para el craggy en vez de duplicar. El lavado se queda como `<polygon>` recto (lo importante visible es el borde y va bajo el relieve igualmente).
- **Features tocadas:** `selected-cell-faction-color` (sigue `done`; notas ampliadas con esta iteración).
- **Próximos pasos:** verificar `npx ng build` (denegado en esta sesión, lo corre el usuario); ajustar radio/opacidad del borde si se ve fino sobre el pergamino.

## 2026-06-03 — Diseño del rediseño temporal de la simulación + features de estructuras futuras

- **Hecho (solo documentación + decisiones, sin código de simulación todavía):** acordado con el usuario el rediseño temporal del motor y dejadas las features en `features.json` como `planned`.
- **Decisiones (cuestionario al usuario):**
  - **Ventana CONFIGURABLE con tope 300 años** (recalibrar el slider `turns` a años reales, max 300).
  - **Densidad final VARIABLE POR SEMILLA**: cada mundo tira rasgos (expansionismo/belicosidad) que escalan tasas → unos regionales (mucha tierra salvaje), otros casi repartidos.
  - **Ritmo POR ERAS** (fracciones de la ventana W): Fundación 0–15%, Expansión 15–45%, Conflicto 45–75%, Decadencia/Blight 75–100%.
  - **Escalas realistas** (1 tick = 1 año): figuras 40–75 años y pocas vivas; expansión normalmente 1 celda/intento con prob anual baja por era; guerra rara con pico en Conflicto; blight prende ~75% de W y repta lento. Determinismo intacto.
  - **Playback F4** adaptado para que reproducir hasta 300 años dure ~20–25 s (no 750 ms/año).
  - **Estructuras futuras (carreteras, fuertes del mal, torres de magos, neutrales): SOLO documentadas** (el usuario eligió no crear aún el modelo de datos genérico).
- **Features tocadas:** nuevas `planned` → `sim-temporal-redesign`, `world-structures` (base conceptual) y sus hijas `feat-roads`, `feat-evil-forts`, `feat-mage-towers`, `feat-neutral-structures`.
- **Próximos pasos:** implementar `sim-temporal-redesign` (reescribir tunables/eras/lifespans/blight en `simulation.ts`, slider de años en `app.*`, playback) tras visto bueno del usuario.

## 2026-06-03 — Color de celda seleccionada por facción + marching-ants en capital

- **Hecho** (`map-view.component.{ts,html,css}`):
  - **Color dinámico de la celda seleccionada** (`selectedFillFor` / `selectedOpacityFor`): al hacer click, la celda se pinta con el color de la facción dueña al año renderizado (`ownerOf` → `Faction.color`) a `fill-opacity: 0.48`, que es lo bastante tenue para no tapar el pergamino ni el relieve. Si la celda no tiene dueño (neutral) se usa el ocre de reserva `SELECTED_FILL` a opacidad `0.72` (ligeramente más fuerte porque el ocre ya es un tono apagado). La constante `SELECTED_FILL` y el campo `selectedFill` se conservan para el caso neutral.
  - **Marching-ants en capital** (`selectedIsCapital` + capa `capital-selection-layer` + animación CSS `march-cw`): si la celda seleccionada es una capital, se renderiza un `<polygon>` superpuesto (`fill="none"`, `pointer-events="none"`) con borde blanco punteado (`stroke-dasharray="7 4"`) animado. La animación CSS `@keyframes march-cw` decrementa `stroke-dashoffset` de `0` a `-44` (suma del patrón dash) en `1.4s` de forma lineal e infinita. Decrement negativo con vértices del polígono Voronoi (generados por d3-delaunay, que en SVG con y-eje hacia abajo produce orden anti-horario en el sistema matemático pero horario en pantalla con el decrement negativo). El polígono extra no interfiere con los clicks.
  - Campo `selectedIsCapital: boolean` (inicialmente `false`) añadido al componente y puesto a `true`/`false` en `onCellClick`, junto con la lógica de `highlightedFactionId` ya existente.
- **Decisiones:**
  - Opacidad de la facción a `0.48`: los colores como `#c0392b` o `#2980b9` son muy saturados sobre el pergamino sepia; a 0.48 se lee el color sin tapar el relieve ni la malla.
  - Dash `7 4` → suma `11`; animación de `-44` (= 4×11) da un ciclo exacto en loop continuo.
  - Sentido de giro: **horario** en pantalla (decrement negativo, vértices en orden d3-delaunay con y-down).
  - La capa `capital-selection-layer` va al final del SVG (encima de todo) para que el borde blanco sea siempre visible aunque el castillo/árbol tape la celda.
- **Features tocadas:** `selected-cell-faction-color` (nueva) → `done`.
- **Próximos pasos:** afinar la dasharray/velocidad de la animación si el ritmo se ve muy rápido o lento en la pantalla real. Verificar visualmente que el giro es horario (si fuera anti-horario, cambiar `to: -44` a `to: 44`).

## 2026-06-03 — Resaltado del área del reino al seleccionar la capital

- **Hecho** (`map-view.component.{ts,html}`): al hacer click en la **celda capital** de un reino, además del lavado ocre de la celda (intacto), se **pinta el área completa del reino** con el **color de la facción** (`Faction.color`, ya existía vía `FACTION_COLORS`).
  - `map-view.component.ts`: nuevo estado `highlightedFactionId` (privado) + `realmCells`/`realmColor`/`realmOutline`. `onCellClick` fija `highlightedFactionId` solo si la celda es capital (cualquier otra celda lo limpia) y llama a `updateRealmHighlight()`. `updateRealmHighlight()` (llamado también al final de `ngOnChanges` → **year-aware**) calcula: `realmCells` = celdas de tierra cuyo `ownerOf(año)` es la facción; `realmColor` = color de la facción; `realmOutline` = contorno exterior del reino vía `computeEdgePath` (clasificador `'in'/'out'`, `requireBoth=false` → incluye también la frontera contra mar/tierra salvaje).
  - `map-view.component.html`: `realm-highlight-layer` = lavado de los polígonos del reino en `realmColor` (`opacity 0.24`, `clip-path #land-clip`, **bajo** `cells-layer` para que el ocre de la celda seleccionada siga encima) + `realm-outline-layer` = `path` del contorno en `realmColor` (`stroke-width 2`, filtro `#rough` como las demás fronteras).
- **Decisiones:**
  - **Solo la capital** dispara el resaltado de área (lo pedido); seleccionar otra celda limpia el área pero mantiene su propio lavado ocre.
  - **Year-aware**: el área se recalcula en `ngOnChanges`, así el reino sigue al snapshot mientras se mueve el slider temporal con una capital seleccionada.
  - Lavado a `opacity 0.24` para que los colores saturados de facción (`#c0392b`, `#2980b9`, …) se lean sobre el pergamino sepia sin tapar relieve (va clipado a tierra y bajo las celdas/relieve).
- **Features tocadas:** `realm-area-highlight` (nueva) → `done`.
- **Verificación:** `ng build` (AOT, incluye type-check de plantilla) OK. Validación visual en vivo pendiente (el usuario tiene la app arrancada).
- **Próximos pasos:** afinar opacidad/tono del lavado a gusto; si los colores chillan sobre el sepia, valorar desaturarlos o derivar la paleta a tintes más terrosos.

## 2026-06-03 — Swap del asset de castillo (placeholder más detallado)

- **Hecho:** sustituido `public/castle.svg` por un dibujo de castillo más detallado (line-art trazado, potrace). Mismo formato que el anterior: un único `<g fill="#000000" stroke="none">`, mismo `viewBox="0 0 1024 1024"` y dimensiones → **drop-in compatible** con el pipeline de render (los filtros `#castle-bg` y `#ink-tint` de `map-view` operan sobre cualquier line-art negro, sin cambios de código). El nuevo arte tiene 517 `<path>` (antes 137).
- **Decisiones:** se acepta como **placeholder** — al usuario no le entusiasta el dibujo, pero sirve de momento; queda pendiente reemplazarlo por arte definitivo más adelante. XML validado (bien formado y cerrado).
- **Features tocadas:** `capital-castle-icon` sigue `done` (solo cambia el asset, no la integración).
- **Próximos pasos:** sustituir el castillo por arte definitivo a gusto; verlo en vivo sobre el mapa servido.

## 2026-05-25 — Costa orgánica (fiordos visuales), relleno bote-de-pintura, castillo de capital, depth-sort global

- **Costa orgánica sin tocar el Voronoi** (`src/app/components/map-view/coastline.ts`, NUEVO). Pedido: bahías/ensenadas reales pero **solo visuales** (celdas e `isWater` intactos; el click sigue acertando el polígono). `buildCoastline(cells, seed)`:
  1. **Encadena** el contorno de tierra en bucles cerrados; cada arista se marca `coast` (frontera tierra↔agua, dibujable) o **borde de mapa** (recta, NO dibujada) → los bucles cierran por el borde del lienzo, no con diagonales (arregla las líneas espurias en los bordes).
  2. **Midpoint displacement fractal** determinista sobre la cadena COMPLETA (4 niveles) → ondulaciones multiescala (intrincado); solo se desplazan los tramos `coast`.
  3. **Catmull-Rom** muestreado. Devuelve `{ clip, stroke }` desde los MISMOS puntos: `clip` (bucles cerrados, evenodd → islas/lagos) y `stroke` (solo tramos de costa real; extracción robusta que empieza tras un borde → ya no faltan tramos en islas).
- **Recorte coincidente + relleno bote-de-pintura.** `#land-clip` usa `coastClip`. El mar es un `rect` a pantalla completa + hatch; la **tierra** (`rect` parchment + grano + manchas) se **clipa a `#land-clip`** → el color de tierra casa EXACTO con la línea de costa (ya no sobresale ni falta). Las celdas pasan a `fill=transparent` (solo hit-target + lavado al seleccionar). Eliminados `BIOME_COLORS/SEPIA_*/cellFill/waterCells/Biome` (código muerto).
- **Depth-sort GLOBAL del relieve.** Pinos, picos y castillos se fusionan en `reliefGroups` ordenados por `baseY` → lo que está más abajo se dibuja delante (un árbol bajo tapa la montaña/castillo de detrás). Se agrupan en runs: **pino/peak → con `clip-path=#land-clip` + `#pencil`** (no cruzan la costa, con grano de lápiz); **castillo → grupo SIN clip ni pencil** (puede sobresalir por la costa y queda negro/opaco, sin que el grano lo debilite).
- **Castillo de capital** (`public/castle.svg`, copiado de Descargas). Dos `<image>`: (1) `#castle-bg` = silueta OPACA rellena de parchment (`feMorphology dilate` cierra los huecos del line-art + `feFlood #e7d8b3`) para que el mapa no se transparente; (2) `#ink-tint` = recoloreado a **negro** preservando alpha. Base sobre la celda capital (`y=-34`), puede sobresalir la costa. El click lo maneja la celda (cells-layer); labels en capa propia.
- **Costa BAJO el relieve.** La `coast-layer` se dibuja antes del relieve → la línea de costa nunca cruza por encima de árboles, montañas ni castillos. Como el relieve se clipa a la MISMA curva, no reaparece el "bocado".
- **Verificación:** `ng build` (AOT) OK; preview headless (`scripts/preview-relief.mjs`) + **captura de la app real servida** (dist + Chrome headless, auto-genera por query params) → costa intrincada con bordes limpios, relleno coincidente, castillo negro/opaco sin costa encima, depth-sort correcto; SVG del preview determinista (idéntico en dos corridas).
- **Próximos pasos:** afinar amplitud de costa (`AMP_BASE`/`LEVELS`) o tamaño del castillo a gusto.

## 2026-05-25 — Estilo lápiz: curvas sin ángulos, blight bajo el relieve, todo recortado a la costa

- **Hecho** (feedback: evitar ángulos → curvas con punta afilada; trazo estilo lápiz; blight estorba; ningún elemento debe cruzar la costa):
  - **Formas con curvas, sin lados rectos** (`relief.ts`). **Pinos** (`pineLeaf`): silueta de hoja/llama con flancos en curvas Bézier (`C`/`Q`) que se encuentran en un **ápice afilado**, base que cae redondeada → ningún borde recto. **Montañas** (`makePeak`): las laderas pasan de líneas a **curvas `Q`** (control desplazado afuera/abajo) que suben a una **cima afilada**; la cara sombreada y el casquete de nieve siguen la curva. Sustituye `Pine.pts`(polígono) por `Pine.d`(path).
  - **Trazo estilo lápiz.** Nuevo filtro `#pencil` (reemplaza a `#sketch`): `feDisplacementMap` suave (scale 1.6) que rugosiza el contorno + 2º `feTurbulence` de alta frecuencia convertido en **máscara de alfa** (`feColorMatrix`, alfa∈[0.5,1]) y compuesto `operator=in` → el relleno y el trazo quedan **granulados como grafito** (sin destruir la oclusión, porque el alfa nunca baja de ~0.5). Trazo común `PENCIL = #4a3a22` (grafito-sepia) en pinos y montañas; relleno de pino claro (`PINE_FILL` parchment, dos tonos) para que los de abajo tapen a los de arriba. Aplicado a `crops/hills/forests/mountains/settlements` y al torreón de capital; **no** a textos.
  - **Nada cruza la costa.** `clip-path="url(#land-clip)"` añadido a `rivers-layer`, `crops-layer`, `hills-layer`, `mountains-layer` (los bosques ya lo tenían) → ríos, árboles y montañas se cortan en la línea de costa.
  - **Blight bajo el relieve + transparente.** La `blight-layer` se mueve **antes** de crops/forests/mountains (queda **debajo**), se le añade `opacity="0.5"` y `clip-path` a tierra → tiñe la tierra corrupta sin tapar los elementos dibujados encima.
- **Ajustes posteriores (misma sesión):**
  - **Picos con profundidad global.** `Peak` gana `baseY`; `buildMountain` devuelve `Peak[]` (ya no `MountainSprite`) y el componente **aplana todos los picos y los ordena por baseY** (`mountainPeaks`) → los picos más abajo se dibujan **delante** también entre celdas (sierras correctas). El HTML itera `mountainPeaks` (cada pico = fill+shade+outline+snow como unidad).
  - **Árboles más oscuros** (`PINE_FILL` → `#8a6f42`/`#785f36`) y **trazo de lápiz más oscuro** (`PENCIL` → `#33260f`); el grano del filtro `#pencil` sube su suelo de alfa de 0.5 a **0.68** (alfa∈[0.68,1]) para que el lápiz no quede tan claro. Trazo de montaña engrosado (`0.9`→`1.5`, nieve `0.4`→`0.6`).
  - **Costa** reforzada y luego ajustada por feedback a **`stroke-width 2.4`** (1,5× la original 1.6; el triple 4.8 quedaba demasiado grueso).
  - **Fronteras bajo el relieve.** La `faction-layer` (línea dasheada) se mueve a **debajo** de crops/forests/mountains → ya no cruza por encima de árboles ni montañas. La costa baja a `stroke-width 2.4`.
  - **Sin "bocado" en la costa (recorte = costa ondulada).** Problema: el relieve se recortaba con `land-clip` (polígono **recto** de celdas) mientras la costa lleva el filtro `#rough` (desplaza ±13px) → donde un pico/árbol rebasaba la costa, el corte recto no coincidía con la costa y, al ir la costa por debajo, quedaba un mordisco. Solución: **`mask #land-mask`** = unión de celdas de tierra (blanco) **con el mismo `#rough`** que la costa; el relieve pasa de `clip-path="url(#land-clip)"` a `mask="url(#land-mask)"` (blight/rivers/crops/hills/forests/mountains) → se corta **exactamente sobre la línea de costa ondulada**. Además la **`coast-layer` se dibuja AHORA por encima del relieve** (tras `mountains-layer`) → el borde de costa siempre se ve, continuo, sobre cualquier elemento cortado. `land-clip` eliminado.
- **Features tocadas:** `procedural-relief-assets` sigue `done`.
- **Verificación:** `ng build` (AOT) OK; preview headless → pinos/montañas curvos a lápiz oscuro, recortados en la costa, picos con orden front-to-back; SVG determinista (idéntico en dos corridas).
- **Próximos pasos:** verlo en vivo sobre el render completo (papel + viñeta); afinar grano del lápiz y tonos a gusto.

## 2026-05-25 — Bosques: rediseño final a pinos triangulares superpuestos

- **Hecho** (tras varias rondas de feedback, el usuario fijó el concepto): el bosque se dibuja como **clústeres de pequeños triángulos isósceles tipo pino**, totalmente opacos, en **marrón / sepia oscuro (nada de verde)**, **superpuestos** y con los de **abajo dibujados delante**.
  - `relief.ts` (`buildForest` → `Pine[]`): rejection-sampling de puntos dentro del polígono de la celda (densidad ∝ área, `area/22`, 8–120 pinos); cada pino = triángulo isósceles (ápice arriba, base `w≈4.4–6.6`, alto `h≈6.5–10.5`) como `points` de polígono, con `baseY` y un `tone` 0/1. `PINE_FILL = ['#6b4f2a','#5a3f20']` (dos marrones próximos para profundidad) + `PINE_EDGE = '#e7d8b3'` (hairline pergamino fino para separar solapes).
  - **Orden de pintado por `baseY`**: el componente **aplana** los pinos de todas las celdas y los **ordena por baseY ascendente** (`forestPines`), de modo que los pinos más bajos se pintan después → **delante** (efecto de profundidad correcto, también entre celdas vecinas).
  - **HTML**: eliminado todo el enfoque de "masa/blob" (filtro `#forest-blob` con dilate/blur/threshold/displace/flood/mottle borrado por completo); la `forests-layer` es ahora un único bucle de `<polygon>` triángulos, recortado a `#land-clip` para que ningún pino caiga en el mar.
  - **Determinismo** intacto (`seedrandom(seed:forest:cellId)`); restaurados los helpers `polyArea`/`pointInPoly`/`clamp` en `relief.ts`.
- **Decisiones / descartes:** se probaron y descartaron, por feedback: (a) pinos como óvalos verticales; (b) blob oscuro relleno de celda; (c) blob redondeado con padding fundido por filtro goo (las costuras internas entre celdas no desaparecían del todo y "las masas" no convencían). El enfoque de **elementos triangulares superpuestos** es el elegido.
- **Features tocadas:** `procedural-relief-assets` sigue `done` (rediseño estético del sub-elemento bosque).
- **Verificación:** `ng build` (AOT) OK; preview headless (`scripts/preview-relief.mjs`) → clústeres de pinos marrones densos y superpuestos, recortados a la costa; SVG idéntico en dos corridas (determinista).
- **Próximos pasos:** verlo en vivo (`ng serve`); afinar densidad/tamaño y, si se quiere, sombrear un lado del pino.

<details><summary>Iteraciones previas de bosque (descartadas) — 2026-05-25</summary>

- **Paleta coherente + recorte a tierra.** Nuevo `clipPath #land-clip` (unión de celdas no-agua); la `forests-layer` se recorta a él → la copa **nunca se sale al mar / fuera del mapa**.
  2. **Fuera los "elementos" (pinos sueltos).** El usuario pidió "un blob oscuro, ligeramente esponjoso" en vez de óvalos individuales. Se eliminó toda la generación de pinos (`Pine`/`PINE_TONES`/`pineFill`); `ForestSprite` se simplificó.
  3. **No rellenar la celda sin más.** Rellenar el polígono completo "no parecía bosque". Enfoque final: **cada celda de bosque dibuja una FORMA REDONDEADA dentro, con padding del borde**. `buildForest` (en `relief.ts`): encoge los vértices hacia el centroide (`pad 0.82..0.94`) + jitter radial leve, y los une con `smoothClosedPath` (Béziers cuadráticas por los puntos medios, cada vértice como punto de control) → silueta **redondeada y orgánica**. Las copas de celdas vecinas **se solapan y se funden** en una masa mayor; en el borde exterior del bosque se ve el **padding redondeado**.
  - **Filtro `#forest-blob`** (en el HTML): `feGaussianBlur stdDeviation 4` + umbral de alfa (`feColorMatrix … 22 -9`) = "goo" cuyo blur ancho hace que **las copas cercanas se UNAN en una masa continua** (las celdas aisladas quedan sueltas); `feFlood`+`feComposite operator=in` repinta con UN tono sólido (`#54552f`, debe coincidir con `FOREST_FILL`) para evitar costuras claras en los solapes; `feDisplacementMap scale 5` = borde **ligeramente esponjoso**; `feColorMatrix`+`feComposite` = **moteado** oscuro interior (textura de copa). Color final: olivo apagado oscuro `FOREST_FILL = #54552f` (oscuro y coherente con el sepia, no verde brillante). El radio de unión se ajusta con el `stdDeviation` del blur.
- **Decisiones:**
  - La FORMA del bosque la da el path redondeado (no el filtro): el filtro solo unifica solapes, esponja el borde y añade textura → controlable y legible.
  - `feFlood` en vez de fiarse del color tras el blur: el blur mezclaba el relleno con el fondo en los micro-huecos y dejaba costuras claras aunque el alfa fuera opaco.
- **Features tocadas:** `procedural-relief-assets` sigue `done` (iteración estética).
- **Verificación:** `ng build` (AOT) OK; preview headless (`scripts/preview-relief.mjs`) → blobs redondeados oscuros, esponjosos, con padding, recortados en la costa; SVG idéntico en dos corridas (determinista).
- **Próximos pasos:** verlo en vivo (`ng serve`) sobre el render completo; afinar `pad`/`scale`/blur a gusto; si el usuario quiere fusión total (sin costura entre copas solapadas) subir el blur del goo.

</details>

## 2026-05-24 — Relieve procedural: bosques-blob, montañas-pico, cultivos

- **Hecho:**
  - **Nuevo módulo `src/app/components/map-view/relief.ts`** — geometría de relieve PROCEDURAL y determinista por celda. PRNG `seedrandom(\`${seed}:<kind>:${cell.id}\`)` (mismo esquema que `place-names`): mismo mundo → mismo dibujo, pero ninguna celda repite la misma figura. Sustituye los símbolos SVG fijos.
  - **Bosques = blob esponjoso** (`buildForest`). Suelo de copa (el polígono de la propia celda, tono olivo `FOREST_FLOOR`, con filtro `#wobble` para borde ondulado/fluffy) + **óvalos verticales OPACOS** (pinos) empaquetados dentro de la celda por rejection-sampling (densidad ∝ área, 7–70 pinos), **ordenados top→bottom** para que se superpongan como escamas alargadas; copa coloreada por `PINE_TONES` (olivos envejecidos, encaja en el sepia). Celdas de bosque contiguas funden sus blobs.
  - **Montañas = picos pelados** (`buildMountain`). Pico **sin base** (outline = solo las dos laderas, sin línea inferior) + **cara lee sombreada** (triángulo oscuro) + **capa de nieve en zigzag** para `snowcap`. El nº y tamaño de picos **escala con los vecinos montañosos** (cell sola: 1–2; ≥2: 2–3; ≥4: **sierra** de 3–5) y con la elevación → las masas grandes se vuelven cordilleras; eje de cresta, `skew` del ápice y alturas con aleatoriedad (picos simples vs. sierras).
  - **Cultivos = bancales** (`buildCrop`, elemento decorativo nuevo). En tierra **conquistada** (owner≠null en el año renderizado) y cultivable (no agua, elevación<0.55, sin blight, biomas `grassland/savanna/shrubland/beach`): polígono **inset (0.82)** recortado por `clipPath` con **surcos paralelos** a un ángulo por celda (de `CROP_ANGLES`) → **mosaico** de parcelas con direcciones distintas + borde tenue. Es **year-aware** (lee `ownerOf`) → las parcelas aparecen según se toma el territorio.
  - **HTML** (`map-view.component.html`): eliminados los `<symbol>` `ico-tree/ico-forest/ico-mtn/ico-mtn-snow` (se conserva `ico-hill`); nuevas capas `crops-layer` (+ `clipPath` por parcela), `hills-layer`, `forests-layer`, `mountains-layer`. **TS**: nuevos arrays `forests/mountains/crops` calculados en `ngOnChanges`; eliminados `mountainScale/mountainSymbol` y `treeCells/mountainCells`; añadido `pineFill`.
- **Decisiones:**
  - Generar la geometría en TS y pasarla "tonta" al template (paths/puntos como strings) = determinismo controlado + template legible, sin `<symbol>` repetidos.
  - Pinos **opacos** + orden por Y = oclusión real → efecto "escamas" y blob denso (no puntos transparentes sueltos).
  - Clúster de montañas medido por vecinos del mismo bioma (no por densidad global) → cordilleras emergen donde el terreno realmente las agrupa.
- **Features tocadas:** `procedural-relief-assets` → `done`. `map-render`/`medieval-sepia-restyle` siguen `done`.
- **Verificación:** `ng build` (AOT) OK. Preview headless con mundo REAL (`scripts/preview-relief.mjs`, Chrome → `/tmp/relief-preview.png`): blobs de bosque esponjosos, picos/sierras sombreados, snowcaps con capa blanca, bancales en mosaico con surcos. Determinismo: dos corridas con el mismo seed → SVG **idéntico byte a byte**.
- **Próximos pasos:** comprobar en vivo (`ng serve`) sobre el render completo (con grano/viñeta/sea-hatch) que los blobs no revelen la malla y que los bancales no recarguen mapas muy conquistados; afinar densidad de pinos / tamaño de picos a gusto; valorar variar el tono de los bancales por facción.

## 2026-05-24 — Restyle medieval: sepia a tinta, celdas invisibles, costas/ríos escarpados

- **Hecho** (`map-view.component.{ts,html,css}`):
  - **Celdas invisibles en reposo.** `BIOME_COLORS` colapsado a un único tono parchment para toda la tierra (solo el agua difiere); las celdas se pintan **sin trazo** → no se ve la malla Voronoi. Al **clicar**, la celda se colorea con lavado ocre (`SELECTED_FILL`) + trazo de tinta; el **hover** la resalta (revelar al tocar, como pidió el usuario).
  - **Contornos de FORMA, no de celda** (arregla el "efecto tortuga"). Nuevo `computeEdgePath(cells, classify, requireBoth)`: recorre todas las aristas con clave canónica (snap 0.5px) y emite **solo** los segmentos compartidos entre clases distintas, una vez cada uno. Se usa para: **costa** = frontera tierra↔agua como UNA línea continua de la masa (no el polígono de cada celda costera), y **fronteras de facción** = solo entre dos reinos (ambos `owned`, distinto dueño) como una sola línea punteada (sin malla aunque el territorio esté fragmentado por las guerras). Eliminados `coastCells/borderCells/ownedCells/factionColor/factionColorById`.
  - **Costas y ríos mucho más escarpados/sinuosos.** Filtro SVG `rough` (feTurbulence `baseFrequency 0.028 0.038`, 4 octavas + feDisplacementMap `scale 13`) aplicado a costa, ríos y fronteras → líneas craggy y serpenteantes; es solo estético, la celda conserva su forma (el click sigue acertando).
  - **Mejores assets a tinta.** Montañas en **cordillera** multi-pico con sombreado (`ico-mtn` / `ico-mtn-snow` con caps pálidos); **bosques frondosos** en clúster (`ico-forest` = 3 árboles de copa redondeada); **colinas** (`ico-hill`) en tierra abierta de elevación media (`hillCells`).
  - **Papel/tono sepia.** Base parchment cálida + grano `feTurbulence` reforzado + manchas de té (`radialGradient #stain`) + viñeta; sin marco rectangular. **Blight** como cross-hatch a tinta (`#blight-hatch`) en vez de violeta; **mar** con line-hatch (`#sea-hatch`). Capitales/asentamientos a tinta sepia (sin color de facción).
- **Decisiones:**
  - Tono único de tierra + sin trazo de celda = la única forma fiable de que la malla no se vea (las variaciones por bioma o los trazos por celda siempre dibujaban la rejilla).
  - Bordes por **aristas compartidas** (no por polígono de celda): es lo que evita el "caparazón de tortuga" tanto en costa como en fronteras, y permite el filtro `rough` sin recargar.
- **Features tocadas:** `medieval-sepia-restyle` (nueva) → `done`; `map-render` sigue `done`.
- **Verificación:** `ng build` (AOT) OK; capturas headless (zoom) confirmando: sin malla en tierra, costa única escarpada, cordilleras/bosques/colinas a tinta, fronteras punteadas solo inter-reino, papel sepia con manchas. NOTA: el coloreado al clicar no se pudo capturar en headless (no hay click), pero el binding `isSelected → ocre + tinta` está intacto.
- **Próximos pasos:** comprobar el highlight de selección en vivo (`ng serve`); si hay muchos lagos de 1 celda, valorar ocultar masas de agua diminutas; afinar `scale` del filtro `rough` a gusto. **Feature futura anotada:** `procedural-relief-assets` — generar árboles y montañas proceduralmente (determinista por celda) en vez de símbolos fijos, para que no se repitan y se vean más orgánicos.

## 2026-05-24 — Fix: mapa centrado entre las tarjetas

- **Hecho:** `map-view.component.css` — el `:host` seguía forzando `width:100%; height:100%` (herencia de la versión full-bleed). Con el contenedor posicionando el host por `position:absolute` + insets `left`/`right`, ese `width:100%` lo hacía medir el ancho COMPLETO del viewer desde el inset izquierdo → el mapa se salía y aparecía **desplazado a la derecha**. Eliminado `width/height` del `:host` (sólo `display:block`); ahora el tamaño lo dan los insets y el mapa queda **centrado** con bandas de madera simétricas.
- **Verificación:** `ng build` OK + captura headless (recortes de los huecos izquierdo/derecho ~simétricos; brújula de nuevo visible arriba-derecha del chart).
- **Features tocadas:** `fullbleed-map-bento-layout` (sigue `done`).

## 2026-05-24 — Layout v2: tarjetas laterales altas, acordeón de narrativa, mesa de madera

- **Hecho:**
  - **Timeline al header.** `app.html`/`app.css`: el bloque play + range + etiqueta de año (F4) se movió dentro de `<header>` (sólo cuando hay `world`), con `.timeline { flex:1; margin-left:auto; max-width:620px }`. Ya no flota sobre el mapa.
  - **Una tarjeta alta por lado, en los márgenes.** Variables compartidas en `.viewer` (`--card-w: clamp(240px,22vw,320px)`, `--gap:14px`). El `app-map-view` se posiciona **inset**: `left/right: calc(var(--card-w) + var(--gap)*2)` → el mapa ocupa el centro y **no se solapa con las tarjetas**. `.bento-col` pasa a `top/bottom:var(--gap)`, `width:var(--card-w)`; `.bento` a `flex:1 1 auto` (ocupa toda la altura de su columna).
  - **Izquierda = lore de la casilla (una tarjeta alta).** Funde celda + asentamiento (sub-bloque `.sub-block`) en una sola tarjeta scrollable; hint cuando no hay selección.
  - **Derecha = acordeón (una tarjeta alta).** `info-panel.component.ts`: tipo `RightSection` + `openSection`/`availableSections`/`activeSection`/`selectSection()`. Secciones: Chronicle, Legends, Notable figures, Events here. **Solo una abierta**; **siempre una por defecto** (la 1ª con contenido; si la elegida se queda sin contenido, cae a la 1ª disponible). Cabeceras `.acc-head` clicables (caret ▾/▸); el cuerpo activo `.acc-body { flex:1; overflow-y:auto }` → el **scroll vive dentro de la tarjeta**. Figures y Events se movieron aquí desde la izquierda.
  - **Mesa de madera cartoon en vez del océano de relleno.** `.viewer` con fondo de capas (repeating-linear-gradient para seams de tablón + vetas + `linear-gradient` de variación tonal); `.map-svg` pasa a `background:transparent` para que la madera del `.viewer` se vea **continua** alrededor del chart (las celdas de agua del mundo siguen siendo azules; sólo cambia el relleno decorativo).
  - `angular.json`: budget `anyComponentStyle` ya estaba en 6kB/10kB (suficiente).
- **Decisiones:**
  - Map inset por `calc()` con las mismas vars que las tarjetas → garantiza "tarjetas en márgenes, sin tapar el mapa útil" de forma responsive, sin medir nada en JS.
  - Acordeón con `activeSection` derivado (getter) en vez de estado fijo → cumple "siempre una abierta" aunque cambie el contenido (p. ej. al deseleccionar una celda desaparecen Figures/Events).
- **Features tocadas:** `fullbleed-map-bento-layout` → actualizada (sigue `done`).
- **Verificación:** `ng build` (AOT) OK; **captura headless (Chrome)** del build servido estático (auto-genera por query params, LLM en fallback): timeline en header, ambas tarjetas altas e iguales en los márgenes, acordeón con Chronicle abierto y Legends plegado, banda de madera entre tarjeta y mapa (sin solape).
- **Próximos pasos:** comprobar selección de celda en vivo (poblar tarjeta izquierda + aparición de Figures/Events en el acordeón) en `ng serve`; responsive en pantallas estrechas (con `--card-w` mínima 240, en <~760px el mapa central se queda muy estrecho → quizá colapsar una columna).

## 2026-05-24 — Layout: mapa full-bleed + bentos flotantes con scroll interno

- **Hecho:**
  - **Mapa a todo el ancho con mar a los lados.** `map-view.component.html`: el `<svg>` deja de fijar `width`/`height` y usa `preserveAspectRatio="xMidYMid meet"` con el `viewBox` del mundo. `map-view.component.css`: `:host` y `.map-svg` a `width/height:100%`; fondo `radial-gradient` marino → al mantener el aspecto (4:3) sobre una pantalla ancha, las bandas laterales quedan como **mar decorativo** (es fondo del SVG, sin celdas ⇒ **no clicable, fake**). Eliminado el marco rectangular decorativo (`<g class="frame">` y el método `frameCorners()`) para que el océano sea continuo hasta los bordes.
  - **Solo scrollean las tarjetas (bentos), repartidas a ambos lados.** `info-panel` reescrito como **overlay transparente**: `:host { position:absolute; inset:0; pointer-events:none; }` con dos columnas (`.bento-col.left` / `.bento-col.right`, `pointer-events:none` para que los huecos dejen pasar el click). Izquierda: selección de celda + asentamiento + figuras + "Events here". Derecha: Chronicle + Legends. Cada `.bento` (`pointer-events:auto`, fondo `rgba` + `backdrop-filter: blur`) es `flex:0 1 auto; min-height:0` con `.bento-head` fija y `.bento-body { overflow-y:auto }` → **el scroll vive solo dentro de cada tarjeta**; si la columna se queda sin espacio, las tarjetas encogen y su cuerpo scrollea (sin scroll de página/columna).
  - `app.html` / `app.css`: `.viewer` pasa a `position:relative; overflow:hidden`; el `app-map-view` se posiciona `absolute; inset:0` (full-bleed) y el info-panel y el time slider flotan encima. El **time slider (F4)** ahora es una píldora flotante centrada arriba (`.timeline` absolute, blur, `border-radius:999px`). `.app` a `height:100vh; overflow:hidden` (el cuestionario conserva su propio `overflow:auto`). Eliminados `.map-area` y `.side-panel`.
  - `angular.json`: budget `anyComponentStyle` subido a 6kB/10kB (el CSS del panel creció con el layout bento).
- **Decisiones:**
  - `meet` + fondo marino en vez de estirar el mundo: cumple "ocupar todo el ancho" sin deformar y deja "mar a los lados" de forma natural; ese mar es puro fondo ⇒ no interactivo, como pidió el usuario.
  - Overlay con `pointer-events` selectivos: las tarjetas capturan eventos, el resto del lienzo (incluido el mar lateral) sigue siendo del mapa.
- **Features tocadas:** `fullbleed-map-bento-layout` (nueva) → `done`.
- **Verificación:** `ng build` (AOT, incluye type-check de plantillas) OK y sin warnings. Sin navegador headless disponible en el entorno para captura; la validación visual fina queda pendiente de revisión manual en `ng serve`.
- **Próximos pasos:** afinar responsive en pantallas estrechas (las dos columnas podrían solaparse con poco ancho — colapsar a una o a pestañas); opcional, textura de papel en el mar lateral.

## 2026-05-24 — Nombres de celda por partículas (motor, no LLM)

- **Hecho:**
  - `src/engine/place-names.ts` (nuevo) — generador determinista de topónimos de fantasía a partir de **partículas predefinidas** según el terreno. Cada celda obtiene: una **raíz inventada** (morfema cabeza `ROOT_HEAD` + cola `ROOT_TAIL`, p. ej. "Eldoth", "Karrath") + tablas por **flavor** de terreno (`highland/frozen/forest/arid/grass/wet/coastal/ocean`, mapeado desde el bioma) con `adj` / `generic` (palabra suelta) / `suffix` (fusionado). Override de **río** cuando `isRiver && !isWater` (genéricos Ford/Crossing/Run/Bend…, sufijos ford/run/bourne/water/fall). 6 patrones de composición ("Eldoth Vale", "Hoarfrost Waste", "Eldothfell", "The Frost Reach", root+suffix, solo-root). PRNG **por celda**: `seedrandom(seed+':name:'+id)` → determinista e independiente del resto de streams del motor.
  - `src/engine/types.ts` — `Cell.name: string` añadido.
  - `src/engine/terrain.ts` — importa `nameForCell`; al construir cada celda la deja con `name:''` y la rellena tras fijar bioma/río (`cell.name = nameForCell(cell, seed)`).
  - `src/engine/simulation.ts` — los `summary`/`deed` dejan de decir "cell N" y usan el nombre: expansión (`expands into ${cells[picked].name}`), guerra (`conquers ${cells[target.cellId].name}`), brote de blight (`A blight wells up at ${cells[o].name}`), hazañas de héroe/tirano (`near ${home.name}` / `at ${home.name}`).
  - `src/app/components/info-panel/info-panel.component.ts` — cabecera muestra `selected.cell.name` (con ★ si es capital) en vez de "Cell #id".
  - `src/app/components/map-view/map-view.component.ts` — `<title>{{ cell.name }}</title>` dentro de cada polígono → tooltip nativo al hover.
- **Decisiones:**
  - **El LLM no nombra celdas** (coherente con CLAUDE.md: el motor es dueño de los nombres; el LLM solo adorna). El sabor se ancla al bioma vía tablas; la raíz inventada da unicidad sin chocar con los hechos de la simulación.
  - PRNG por celda (no un stream compartido) para que el nombrado **no altere el orden de draws** de terreno/simulación → determinismo intacto.
- **Features tocadas:** `cell-place-names` (nueva) → `done`.
- **Verificación:** `ng build` OK; `tsc` app + server OK; `npx tsx scripts/test-sim-determinism.mjs` → historia idéntica entre dos corridas.
- **Próximos pasos:** (opcional) pasar `cell.name` al DTO del LLM para que el lore pueda citar el topónimo; nombrar también regiones/mares agregando celdas contiguas del mismo bioma.

## 2026-05-24 — persistence: enlace compartible + caché de lore (sin BD)

- **Alcance (consciente):** la persistencia con BD (Postgres/storage) sigue **diferida** según CLAUDE.md. Esta ronda entrega persistencia **sin backend**: enlace compartible que reproduce el mundo + caché de lore en `localStorage`. Es viable porque el motor (terreno + simulación + historia F4) es **determinista desde seed + parámetros**.

- **Hecho:**
  - `src/app/app.ts` — `shareUrl()` codifica `seed, cells, sea, turns, factions, desc` en la query. `ngOnInit` (nuevo `OnInit`) lee esos params al cargar (helpers `intParam`/`floatParam` + `clamp` a rangos válidos: cells 100–800, sea 0.1–0.8, turns 1–50, factions 2–6, desc ≤500) y **auto-genera** si hay `seed`. Tras generar con éxito, `history.replaceState` refleja el mundo en la barra de direcciones (bookmarkable). `copyShareLink()` copia al portapapeles (`navigator.clipboard`) con feedback temporal `linkCopied` (2 s). `reset()` limpia la query.
  - `src/app/app.html` / `app.css` — botón **"🔗 Copy link"** en el footer (→ "✓ Link copied"); estilos `.share-btn` (con `margin-left:auto`, agrupado con New World).
  - `src/app/services/llm.service.ts` — **caché de lore en localStorage**: clave `lore:<hash djb2 del DTO>`. Si existe, se sirve sin llamar a `/api/enrich`; tras una respuesta OK se guarda. Congela la salida no-determinista del LLM por dispositivo y evita re-llamadas al re-abrir el mismo mundo (p. ej. desde un enlace). `readCache`/`writeCache` best-effort (try/catch: storage no disponible / quota).

- **Decisiones:**
  - **URL como persistencia:** semilla + parámetros bastan para reproducir TODO el mundo determinísticamente; no hace falta guardar cells/history/eventos. Ligero, sin servidor, bookmarkable.
  - **`desc` SÍ va en la URL:** el texto libre no es reproducible desde la semilla, así que se persiste explícitamente como param.
  - **Caché por DTO, no por seed:** el DTO incluye todo lo que determina el lore (incl. `description`), así que cambiar la descripción invalida la caché correctamente.
  - **Lore exacto entre usuarios = pendiente de BD:** con clave LLM real cada generación da lore distinto; compartir el lore *idéntico* entre personas requeriría la BD diferida. La caché local solo lo congela en tu dispositivo. Documentado.

- **Verificación:**
  - `npm run build` ✓ · `tsc -p tsconfig.server.json --noEmit` ✓.
  - **Reproducibilidad e2e** (simulando un enlace compartido, seed `sharedworld` + desc): dos generaciones dan ownership idéntico, mismo nº de eventos (99) y **lore de fallback idéntico** (p. ej. facción "Ashhaven", capital "Toron"). Confirma que un enlace recrea el mismo mundo.

- **Features tocadas:**
  - `persistence` → `done` (alcance sin BD: enlace compartible + caché de lore).

- **Próximos pasos:**
  - **Todas las features de `features.json` están en `done`.** Backlog opcional más allá del inventario actual:
    - BD diferida (CLAUDE.md): compartir lore LLM exacto entre usuarios; galería de mundos guardados.
    - Pulido F4: marcas de año con eventos en el slider; transición de tint entre años.
    - questionnaire: validación visual de rangos; presets de estilo.

## 2026-05-24 — questionnaire-ui: descripción libre como pista de estilo del LLM

- **Hecho:**
  - `src/engine/lore-fallback.ts` — `EnrichDto.description?: string` (pista de estilo opcional; el fallback determinista la ignora a propósito).
  - `src/app/services/llm.service.ts` — `enrichWorld(world, description?)`: recorta a 500 chars y la mete en el DTO (`undefined` si vacía).
  - `src/app/services/world-generator.service.ts` — `GenerationParams.description`; se reenvía a `enrichWorld`.
  - `src/app/app.ts` / `app.html` / `app.css` — propiedad `description = ''`; nuevo textarea (rows 3, `maxlength=500`) con placeholder y nota "solo da sabor al lore IA, no cambia los hechos"; estilos para textarea + `.field-hint`.
  - `server/index.ts` — regla nueva en `SYSTEM_PROMPT` (estable → no rompe el caching): "puede llegar un STYLE HINT; hónralo en tono/imágenes/léxico pero NUNCA contradigas los hechos". `buildUserPrompt` inyecta la pista (recortada a 500) como bloque `STYLE HINT` antes de los datos del mundo.

- **Decisiones:**
  - **Tono, no hechos:** la descripción adorna como el resto de la capa LLM; el motor sigue siendo la verdad. La regla va en el `system` y el recordatorio "must not contradict the facts" también en el bloque del `user`.
  - **Caching intacto:** la pista variable va en el `user`; el `system` solo gana una línea fija. El prefijo cacheable se mantiene.
  - **El fallback la ignora:** es determinista por diseño; texto libre no puede entrar sin romper el determinismo. Si no hay clave, el mundo sale igual que siempre.
  - **Cap 500 chars** en UI (`maxlength`), servicio y server (defensa en profundidad).

- **Verificación:**
  - `npm run build` ✓ · `tsc -p tsconfig.server.json --noEmit` ✓.
  - **e2e contra DeepSeek real** (hay clave en `.env`): POST `/api/enrich` con `description:"a frozen realm of bone-shamans"` → facción **"The Ossuary Compact"** (temática de huesos), nombre imposible con las tablas del fallback (Iron/Frost/Stone + hold/vale…). Confirma que la pista llega al LLM y moldea la salida. Respuesta con las 5 claves y lore por entidad.

- **Features tocadas:**
  - `questionnaire-ui` → `done` (añadida la descripción libre; era lo único que faltaba).

- **Próximos pasos:**
  - `persistence` (única feature pendiente): URL compartible con seed+parámetros (reproducen todo); cachear el lore LLM para no re-llamar. El `history` y el terreno se regeneran determinísticamente, no se persisten. **Ojo:** la `description` SÍ habría que persistirla (no es reproducible desde la semilla).
  - Pulido opcional del slider F4 (marcas de año, transición de tint).

## 2026-05-24 — F4: slider temporal (reproducir la historia año a año)

- **Decisión de diseño clave:** el estado del mapa (propiedad de celdas y corrupción) cambia cada turno, pero el `World` solo guardaba el estado **final**, y el territorio inicial (flood-fill del año 0) **no** se registra evento-a-evento. Por tanto el log de eventos **no** basta para reconstruir el mapa histórico. Solución: capturar **snapshots deterministas por año** durante la simulación (que ya es determinista) y renderizar desde el snapshot del año seleccionado.

- **Hecho:**
  - `src/engine/types.ts` — nuevo `WorldSnapshot { year, ownerByCell[], corruptionByCell[] }` (indexado por celda; solo lo que cambia turno a turno y no es reconstruible del log). `World.history: WorldSnapshot[]` (una entrada por año, 0..currentYear).
  - `src/engine/simulation.ts` — helper `snapshot(year)` (no lee RNG → no afecta el contrato de determinismo); se sella tras el flood-fill inicial (año 0) y al final de cada turno. `runSimulation` y `buildWorld` devuelven/almacenan `history`.
  - `src/app/services/world-generator.service.ts` — pasa `history` a `buildWorld`.
  - `src/app/components/map-view/map-view.component.ts` — nuevo `@Input year`. `ownerOf`/`corruptionOf` leen el snapshot del año (o el estado vivo si no hay año/está fuera de rango). Capas year-aware: ownership tint, fronteras, blight y marcadores de asentamiento (solo los fundados ≤ año, vivos si `fellYear` nulo o > año). Capitales de facciones caídas (`fellYear ≤ año`) se atenúan y marcan con una cruz. `SelectedCell` ampliado con `ownerFactionId`/`corruption` del año.
  - `src/app/components/info-panel/info-panel.component.ts` — `@Input year`; filtra "Events at this cell" por año; usa `selected.corruption`/`selected.ownerFactionId` (year-aware) para Blight y la lista de figuras.
  - `src/app/app.ts` / `app.html` / `app.css` — estado `viewYear` + `playing`; toolbar con play/pause (animación a 750ms/año, reinicia desde 0 si está en el presente), range 0..currentYear, etiqueta "Year N / Present" y botón "Present ⏭". `OnDestroy` limpia el timer. La generación arranca en el presente.

- **Decisiones:**
  - **Snapshots vs. replay de eventos:** elegidos snapshots porque el territorio inicial no está en el log; replay daría un mapa incorrecto en celdas iniciales luego conquistadas. Coste trivial (11 años × ~400 celdas).
  - **`null`/fuera de rango = estado vivo:** `ownerOf`/`corruptionOf` caen al estado vivo si no hay snapshot, y el snapshot del último año es idéntico al estado vivo (verificado), así "Present" y el último año coinciden exactamente.
  - **Sin tocar el motor de RNG:** `snapshot()` solo copia arrays; el orden de draws no cambia, el determinismo se mantiene.

- **Verificación:**
  - `npm run build` ✓ · `tsc -p tsconfig.server.json --noEmit` ✓.
  - Script ad-hoc sobre el motor real (seed `mytestworld`, 10 turnos): 11 snapshots (años 0–10); historia **determinista** (dos corridas idénticas); **snapshot final == estado vivo** (owner y corrupción); ownership crece 60→124; blight prende en el año 3 (= `floor(turns*0.35)`) y se propaga 0→66 celdas.

- **Features tocadas:**
  - `interactive-explore` → `done` (slider temporal con play/pause; render year-aware de ownership/blight/asentamientos/capitales; panel filtrado por año).

- **Próximos pasos:**
  - `questionnaire-ui`: campo de descripción libre → contexto de estilo para el prompt LLM.
  - `persistence`: guardar/compartir mundos (semilla+parámetros reproducen todo; cachear lore LLM). El `history` no necesita persistirse: se regenera determinísticamente.
  - Pulido opcional del slider: marcas de año con eventos destacados; transición suave del tint entre años.

## 2026-05-24 — F3: capa LLM completa (lore de asentamientos/figuras, leyendas, crónica)

- **Decisión de alcance (consultada con el usuario):** el LLM **solo adorna** — el motor sigue siendo dueño de los NOMBRES (asentamientos/figuras ya se nombran en `simulation.ts`); el LLM devuelve lore anclado por ID. Se generan las 4 piezas: lore de asentamientos, lore de figuras, leyendas (eventos creativos) y crónica mejorada.

- **Hecho:**
  - `src/engine/types.ts` — `lore?: string` en `Settlement` y `Figure` (adorno LLM anclado por id).
  - `src/engine/lore-fallback.ts` — DTOs ampliados: `EnrichDto` ahora lleva `settlements` (con `name`, `tier`, `status`, `factionId`, `foundedYear`, `fellYear`, `biome`) y `figures` (con `name`, `role`, `bornYear`, `deathYear`, `deeds`). `LlmResult` ampliado con `settlements: {id,lore}[]`, `figures: {id,lore}[]` y `legends: {title,text}[]`. Nuevo fallback determinista: lore por asentamiento (plantillas por status/tier/bioma con `biomeDesc`), lore por figura (plantillas por rol + primera deed), `buildLegends` (selecciona hasta 4 eventos épicos con stride determinista, limpia el `(roll …)`, conserva placeholders de facción para resolverlos aguas abajo) y crónica N-aware enriquecida.
  - `src/app/services/llm.service.ts` — `enrichWorld` construye el DTO ampliado (settlements con `world.cells[cellId].biome`, figures con deeds; events cap 60). Re-exporta `LoreEntry` y `Legend`.
  - `server/index.ts` — prompt reescrito en **dos mensajes**: `system` estable (reglas: "adornas, no cambias hechos"; no renombrar settlements/figures; esquema JSON exacto) + `user` con datos del mundo. El prefijo estable maximiza el **prompt caching** automático de DeepSeek/OpenAI. `mergeWithFallback`: parsea la respuesta y rellena cualquier campo faltante/malformado desde `buildFallbackResult` (lore por id vía `mergeLore`), de modo que la respuesta siempre trae lore para todas las entidades del DTO.
  - `src/app/services/world-generator.service.ts` — aplica lore del LLM a `settlement.lore`/`figure.lore` por id; helper `resolve()` que reemplaza los placeholders `Faction A..F` por los nombres reales en summaries de eventos, crónica, leyendas y lore.
  - `src/app/app.ts` / `app.html` — captura `llm.legends`, las pasa al panel (`[legends]`), las limpia en `reset()`.
  - `src/app/components/info-panel/info-panel.component.ts` — `@Input legends`; muestra lore de asentamiento (en la sección Settlement), lore por figura (bajo cada figura) y nueva sección **Legends** (título + texto). Estilos añadidos.

- **Decisiones:**
  - **El LLM no renombra:** los nombres del motor aparecen en los summaries; renombrarlos exigiría reemplazos frágiles en todo el log. El LLM recibe los nombres FIJOS y escribe lore que los usa (alineado con CLAUDE.md: "recibe IDs y devuelve texto anclado").
  - **Prompt caching:** instrucciones invariables en `system` (primero) → prefijo cacheable entre generaciones; los datos por-mundo van en `user`.
  - **Merge tolerante:** DeepSeek usa `json_object` (sin schema/strict), así que la respuesta puede venir incompleta; el server hace merge sobre el fallback determinista en vez de fallar.
  - **Placeholders:** se resuelven en `world-generator` (no en el server) porque los nombres reales se conocen solo tras aplicar `llm.factions` a `world.factions`; así crónica/leyendas/lore quedan con nombres reales tanto en ruta LLM como fallback.

- **Verificación:**
  - `npm run build` ✓ · `tsc -p tsconfig.server.json --noEmit` ✓.
  - Fallback e2e: 31 lore de asentamiento, 24 de figura, 3 leyendas; cobertura 1:1 con el DTO; determinista (dos corridas idénticas).
  - Pipeline de resolución de placeholders: **0** `Faction A..F` sobrantes en summaries/crónica/leyendas.
  - Integración del endpoint `/api/enrich` en modo fallback (sin API key, puerto 3999): responde las 5 claves con lore por asentamiento/figura y leyendas.

- **Features tocadas:**
  - `llm-layer` → `done` (lore de asentamientos/figuras anclado por id, leyendas, crónica mejorada, prompt caching, merge tolerante).
  - `questionnaire-ui` → sigue `in_progress` (falta "descripción libre" del usuario para sembrar el LLM; no incluida en esta ronda).

- **Próximos pasos:**
  - F4: slider temporal para reproducir la historia año a año (eventos ya sellados por año).
  - questionnaire-ui: campo de descripción libre → inyectar como contexto de estilo en el prompt LLM.
  - `persistence`: guardar/compartir mundos (semilla + parámetros bastan para reproducir; cachear el lore LLM para no re-llamar).
  - Probar con clave real de DeepSeek que el merge tolera respuestas parciales reales y que el caching reduce latencia.

## 2026-05-24 — Bugfix: ríos que se adentraban en el mar

- **Hecho:**
  - `src/engine/terrain.ts` — corregido el trazado de polilíneas de río al desembocar. Antes, al llegar la celda *downhill* al mar, se empujaba el centroide de la celda de agua (`points[d]`), metiendo la línea en mar abierto; además se duplicaba el punto en los tramos intermedios (`points[d]` y luego de nuevo como `cur`). Ahora: si la celda downhill es agua, se termina en la costa interpolando 0.45 desde la celda de tierra hacia la de agua (justo del lado de tierra del borde Voronoi compartido); si es un sumidero de tierra (lago/cuenca, no-río), se alcanza su centroide; y al continuar río abajo ya no se empuja el punto duplicado.
  - `scripts/` — verificación ad-hoc sobre 5 semillas: endpoints de río con vecino-más-cercano de agua bajan de 37/81 a 4/81 (y esos 4 quedan en la orilla, no en mar abierto).

- **Decisiones:**
  - Interpolación 0.45 (no 0.5) hacia la celda de agua: el punto medio cae sobre el borde Voronoi (la costa exacta), pero el filtro de render `wobble` desplaza ±6px; sesgarlo levemente hacia tierra evita que el wobble lo empuje al mar.
  - Determinismo intacto: la geometría de ríos sigue siendo función determinista del terreno; el test inline (`test-determinism.mjs`) solo verifica elevación/isWater y el de F2 no usa puntos de río — ambos siguen verdes. Build OK.

- **Features tocadas:**
  - `map-render` — nota actualizada: resuelto el KNOWN ISSUE de los ríos en el mar; sigue `done`.

- **Próximos pasos:**
  - F3: capa LLM completa (nombrar/relatar asentamientos y figuras, eventos creativos).
  - F4: slider temporal año a año.
  - Posible: smoothing Catmull-Rom de las polilíneas de río y lagos en mínimos locales.

## 2026-05-24 — F2: motor de simulación completo (facciones, asentamientos, blight, figuras)

- **Hecho:**
  - `src/engine/types.ts` — `Cell` con `corruption` (0..1) y `settlementId`. `Faction` con `foundedYear`, `status` (`alive`/`fallen`), `fellYear`. Nuevos tipos `Settlement` (`tier` capital/city/town, `status` thriving/declining/ruined/abandoned, población) y `Figure` (`role` ruler/warlord/sage/hero/tyrant, born/death, `deeds[]`). `WorldEvent.type` ampliado (found_settlement, fall_settlement, corruption, purge, figure_born/death/deed, faction_fall) + campos opcionales `settlementId`/`figureId`. `World` con `settlements[]` y `figures[]`.
  - `src/engine/terrain.ts` — inicializa `corruption: 0` y `settlementId: null` en cada celda.
  - `src/engine/simulation.ts` — **reescrito**. Sistemas: N facciones (2–6) con colocación greedy max-min de capitales; expansión + guerra; fundación de asentamientos (sitio: celda propia, poca corrupción, lejos de otros) con crecimiento de población y ascenso town→city; caída de asentamientos (saqueo al conquistar la celda / abandono cuando la corrupción supera umbral); corrupción que prende a `floor(turns*0.35)` en 1–3 orígenes (preferencia swamp/montaña) y se propaga un anillo por turno (snapshot→deltas→apply); figuras notables que nacen por facción/turno, aplican modificadores (warlord: +guerra; ruler: +expansión/fundación; sage: resistencia a blight; hero: purga corrupción; tyrant: siembra blight), dejan hazañas y mueren; auge/caída de facciones (0 celdas → `fallen`, capital arruinada). `buildWorld` ahora recibe settlements y figures.
  - `src/app/services/world-generator.service.ts` — pasa `factionCount`; propaga settlements/figures; sincroniza el nombre del asentamiento-capital con el `capitalName` del LLM; reetiquetado de eventos generalizado a N facciones (placeholder `Faction A..F` por índice → nombre real).
  - `src/engine/lore-fallback.ts` — `chronicle` consciente de N facciones; menciona pueblos fundados/caídos, blight y figuras.
  - `src/app/app.ts` / `app.html` — slider `factionCount` (2–6); subtítulo `F2 · factions · settlements · blight · legends`; footer con conteos de facciones/asentamientos/figuras; pasa `[world]` al panel.
  - `src/app/components/info-panel/info-panel.component.ts` — `@Input world`; fila de Blight (cualitativa); sección Settlement (tipo/estado/fundación/caída/población); sección Notable figures (rol, vida, hazañas); colores para los nuevos tipos de evento.
  - `src/app/components/map-view/map-view.component.ts` — capa de blight (tinte púrpura ∝ corrupción), capa de asentamientos no-capitales (punto ciudad/pueblo vivo, cruz para ruina, `<title>` accesible).
  - `scripts/test-sim-determinism.mjs` — nuevo test que importa el **motor real** (tsx) y verifica que dos corridas con la misma semilla producen historia idéntica (ownership+corrupción de celdas, settlements, figures con deeds, log de eventos).

- **Decisiones:**
  - **Determinismo:** un único stream RNG `seed:sim` con orden de draws fijo y documentado por turno (muertes → nacimientos → facciones[expandir→fundar→guerra] → propagación blight → efectos blight → hazañas de figuras → check de caída). Iteración siempre en órdenes deterministas (facciones por id, figuras/celdas por índice, Sets en orden de inserción). Verificado con el nuevo test (4 facciones, 20 turnos, 231 eventos idénticos entre corridas).
  - El test viejo `scripts/test-determinism.mjs` reimplementa la sim inline y no importa el motor; por eso sigue verde sin tocarlo y por eso se añade el test del motor real.
  - Nombres de asentamientos/figuras generados en el motor (tablas propias) para que la UI luzca sin LLM; el enriquecimiento LLM de estos queda para F3. El nombre de la capital sí se sincroniza con el LLM para que coincidan etiqueta del mapa y panel.
  - `factionCount` clampeado a 2–6 (hay 6 colores). Colocación de capitales greedy max-min con jitter (cuarto más lejano) para repartir sin perder variedad por semilla.

- **Features tocadas:**
  - `sim-engine` → `done` (N facciones, asentamientos, corrupción, figuras, auge/caída).
  - `questionnaire-ui` → sigue `in_progress` (añadido slider factionCount; falta descripción libre para el LLM, F3).

- **Próximos pasos:**
  - F3: capa LLM completa — nombrar/relatar asentamientos y figuras por lotes (prompt caching), eventos creativos a partir del log; ampliar `EnrichDto` con settlements/figures.
  - F4: slider temporal para reproducir la historia año a año (los eventos ya están sellados por año).
  - Bug visual pendiente de F1: recortar ríos en la línea de costa.
  - Verificación visual en navegador del render de blight y marcadores de asentamiento.

## 2026-05-24 — F1: clima fino + ríos + biomas ricos + render libro de fantasía

- **Hecho:**
  - `src/engine/types.ts` — `Biome` ampliado a 15 valores (ocean/coast/beach, desert/savanna/shrubland, grassland/forest/rainforest, taiga/tundra/snow, swamp, mountain/snowcap). `Cell` con campos nuevos: `temperature`, `moisture`, `flux`, `isRiver`, `riverId`. Nuevo tipo `River { id, cellIds, points, maxFlux }`. `World.rivers: River[]`.
  - `src/engine/terrain.ts` — pipeline ampliado y documentado:
    - **Temperatura**: banda latitudinal (cálido en el centro vertical, frío en polos) − penalización por altitud + ruido simplex (`seed:temp`).
    - **Humedad**: BFS de distancia a agua → falloff (`DRY_DISTANCE=7`) + ruido bi-octava (`seed:moist`); se sube en celdas de río y sus vecinas. Retoque para que existan cinturones áridos (desiertos/sabanas).
    - **Ríos**: punteros downhill + acumulación de flujo (lluvia ∝ humedad), umbral por percentil (top 10%), trazado de polilíneas desde fuentes (sin inflow) hasta el mar.
    - **Biomas**: matriz Whittaker (temp×humedad) + overrides de relieve (snowcap/mountain), beach (tierra baja junto a agua) y swamp (lowland cálido muy húmedo). `generateTerrain` ahora devuelve `{ cells, rivers }`.
  - `src/engine/simulation.ts` — `buildWorld()` acepta y propaga `rivers`.
  - `src/app/services/world-generator.service.ts` — desestructura `{ cells, rivers }` y pasa ríos a `buildWorld`.
  - `src/app/components/map-view/map-view.component.ts` — reescrito con estética de libro de fantasía: `<defs>` con filtros `feTurbulence` (grano de pergamino) y `feDisplacementMap` (costas/bordes a mano), símbolos de montaña (con variante nevada) y árbol; capas de fondo pergamino, celdas (paleta sepia por bioma), tinta de costa, ríos (ancho ∝ √flux), iconografía de relieve, tinte + fronteras punteadas de facción, capitales tipo torreón con etiqueta serif, viñeta, rosa de los vientos y marco decorativo con esquinas. Datos de render precomputados en `ngOnChanges`.
  - `src/app/components/info-panel/info-panel.component.ts` — filas de Temp./Moisture (etiquetas cualitativas) + indicador de río; clases de color para los 15 biomas.
  - `src/app/app.html` — subtítulo de header `spike-f0` → `F1 · climate · rivers · fantasy-book render`.

- **Decisiones:**
  - Determinismo preservado: la fórmula de elevación, el umbral de mar adaptativo, la vecindad Delaunay y la simulación quedan intactos; clima y ríos son funciones puras de elevación + ruido sembrado (PRNGs independientes `:temp`/`:moist`). El test `scripts/test-determinism.mjs` (que reimplementa terreno inline y verifica elevación/isWater/eventos) sigue verde sin tocarlo.
  - Render por capas con `ngOnChanges` precomputando coastCells/rivers/iconos/borders para no recalcular en cada CD (OnPush).
  - Iconos vía `<use>` a símbolos en `<defs>` para reducir nodos; montañas escaladas por elevación.
  - Costa = celda de agua adyacente a tierra; océano = resto. Coexistencia de bajíos claros + mar abierto da aspecto de carta náutica.

- **Features tocadas:**
  - `terrain-gen` → `done` (clima fino, 15 biomas Whittaker, ríos).
  - `map-render` → `done` (estética libro de fantasía completa).

- **Próximos pasos:**
  - **Bug visual (pendiente):** los ríos se dibujan penetrando dentro del mar y queda feo. Causa: en el trazado, al llegar al mar se añade el centroide de la celda de agua downhill (`pts.push(points[d])` antes del `break`), por lo que la polilínea se mete en el océano. Fix: recortar el último tramo en la línea de costa (punto medio celda-tierra ↔ celda-agua) en vez de usar el centroide de la celda de agua.
  - F2: motor de simulación completo (fundación/caída de asentamientos, corrupción, figuras notables).
  - Verificación visual en navegador (`npm run dev`) y ajuste fino de paleta/iconografía si procede.
  - Posible: smoothing de polilíneas de río (Catmull-Rom) y lagos en mínimos locales (sinks).

## 2026-05-24 — Migración LLM: OpenAI → DeepSeek configurable por env

- **Hecho:**
  - `server/index.ts` — cliente OpenAI SDK redirigido a DeepSeek via `baseURL` configurable. Variables de entorno: `DEEPSEEK_API_KEY` (primario), `LLM_API_KEY` (fallback de compatibilidad), `LLM_BASE_URL` (default `https://api.deepseek.com`), `LLM_MODEL` (default `deepseek-v4-pro`). `response_format` cambiado de `json_schema/strict` a `json_object`; el esquema esperado se describe literalmente en el prompt. Añadido `JSON.parse` + validación mínima de forma (`factions` array + `chronicle` string) con caída a fallback determinista si el parse o la forma fallan. Logs actualizados ("DeepSeek" en vez de "OpenAI"). Función renombrada `callDeepSeek`. Comentarios de cabecera actualizados.
  - `.env.example` — reemplazadas variables `OPENAI_API_KEY` por `DEEPSEEK_API_KEY`; añadidas `LLM_BASE_URL`, `LLM_MODEL`; nota de compatibilidad OpenAI comentada.
  - `README.md` — sección "Activar OpenAI" renombrada a "Activar DeepSeek"; instrucciones actualizadas; nota sobre `deepseek-v4-pro` (verificar modelos disponibles); nota sobre `json_object` vs `json_schema`.
  - `features.json` — `updated` bumped; nota de `llm-backend` actualizada con provider configurable y json_object.

- **Decisiones:**
  - `json_object` en vez de `json_schema/strict`: DeepSeek no implementa el modo `strict` de OpenAI. `json_object` garantiza JSON válido pero no valida el schema; por eso el prompt incluye la estructura exacta esperada y el backend valida la forma mínima tras el parse.
  - Proveedor configurable por env: `LLM_BASE_URL` + `LLM_MODEL` permiten cambiar de proveedor (p. ej. volver a OpenAI) sin tocar el código.
  - `DEEPSEEK_API_KEY` como nombre primario; `LLM_API_KEY` como alias de compatibilidad, para no romper entornos que ya usen el nombre genérico.
  - El SDK `openai` (npm) se reutiliza porque DeepSeek expone una API compatible; no se añade ninguna dependencia nueva.

- **Features tocadas:**
  - `llm-backend` — nota actualizada (provider configurable, json_object mode); sigue en `done`.

- **Próximos pasos:**
  - Verificar con una clave real de DeepSeek que el modelo `deepseek-v4-pro` existe; si no, ajustar `LLM_MODEL` en `.env`.
  - F1: Estética mapa libro de fantasía (feTurbulence, colores pergamino, iconografía).
  - F1: Clima fino, biomas más ricos, ríos.

## 2026-05-24 — Bugfix: `npm run dev` moría al arrancar (proceso padre tsx salía con exit 0)

- **Hecho:**
  - `package.json` — cambiado `"start:server": "tsx server/index.ts"` por `"start:server": "node --import tsx server/index.ts"`.
  - Verificado: `npm run start:server` solo → node escucha en :3000 y no sale.
  - Verificado: `npm run dev` → backend (node :3000) y frontend (ng serve :4200) conviven sin que concurrently mate a ninguno.
  - Verificado: `npm run build` sigue pasando sin errores.

- **Decisiones:**
  - `tsx server/index.ts` ejecuta el servidor en un proceso hijo y deja que el proceso padre (`tsx`) termine con exit 0. Bajo `concurrently --kill-others`, eso se interpreta como "backend terminó" y mata el frontend con SIGTERM.
  - `node --import tsx server/index.ts` ejecuta el servidor en el mismo proceso node (tsx como loader ESM), por lo que el proceso vive mientras el servidor esté activo. No se introducen dependencias nuevas; `tsx` ya estaba en devDependencies.

- **Features tocadas:**
  - `llm-backend` — nota añadida: script `start:server` corregido a `node --import tsx`.

- **Próximos pasos:**
  - F1: Estética mapa libro de fantasía (feTurbulence, colores pergamino, iconografía).
  - F1: Clima fino, biomas más ricos, ríos.

## 2026-05-24 — Corrección de seguridad: LLM movido al backend Node

- **Hecho:**
  - `src/engine/lore-fallback.ts` — nuevo módulo TS puro con `buildFallbackResult()` y los tipos `FactionLlmData`, `LlmResult`, `EnrichDto`, `FactionDto`, `EventDto`. Importable desde frontend y backend sin duplicar código.
  - `server/index.ts` — backend Express mínimo: `POST /api/enrich` recibe un DTO compacto, lee `OPENAI_API_KEY` de `process.env` (dotenv), llama a OpenAI gpt-4o-mini con `response_format: json_schema`, o devuelve fallback determinista si no hay clave o la llamada falla. CORS habilitado. Puerto configurable vía `PORT` (default 3000).
  - `src/app/services/llm.service.ts` — refactorizado: eliminado `openai` en el navegador, `dangerouslyAllowBrowser` y `window.__OPENAI_API_KEY`. `enrichWorld()` hace `fetch('/api/enrich')` con el DTO compacto; si el fetch falla, usa `buildFallbackResult()` localmente. Comentarios de cabecera corregidos.
  - `proxy.conf.json` — redirige `/api` → `http://localhost:3000` para `ng serve`.
  - `angular.json` — añadido `"proxyConfig": "proxy.conf.json"` en `serve.options`.
  - `package.json` — nuevos scripts: `start:server` (tsx server/index.ts) y `dev` (concurrently backend + frontend). Nuevas deps: `express`, `cors`, `dotenv` (prod); `tsx`, `concurrently`, `@types/express`, `@types/cors` (dev).
  - `tsconfig.server.json` — tsconfig separado para compilar el server con `tsx`.
  - `.env.example` — plantilla para la clave.
  - `.gitignore` — añadido `.env`.
  - `README.md` — reescrito: nueva arquitectura, instrucciones de arranque con `npm run dev`, nota de seguridad, flujo de enriquecimiento LLM explicado.
  - `features.json` — actualizado `llm-layer` notes; añadida feature `llm-backend` como `done`.

- **Decisiones:**
  - El fallback se extrajo a `src/engine/lore-fallback.ts` (TS puro) para no duplicar las tablas de nombres y las plantillas de lore entre frontend y backend.
  - El DTO enviado al backend (`EnrichDto`) usa arrays planos en lugar de `Set<number>` (no serializables a JSON) y solo los campos mínimos necesarios (seed, facciones con cellCount, eventos capped a 40).
  - `tsx` con `tsconfig.server.json` permite importar directamente desde `src/engine/` sin transpilación explícita previa.
  - El frontend tiene un fallback local (`buildFallbackResult` importado desde `src/engine/`) para que la app funcione completamente offline si el backend está caído.
  - El paquete `openai` permanece en `dependencies` (lo usa el backend), pero ya no entra en el bundle del frontend: verificado con `grep -c "openai" dist/.../main-*.js` → 0.

- **Features tocadas:**
  - `llm-backend` → `done` (nueva feature)
  - `llm-layer` → `in_progress` (notas actualizadas: llama al backend)

- **Próximos pasos:**
  - F1: Estética mapa libro de fantasía (feTurbulence, colores pergamino, iconografía).
  - F1: Clima fino, biomas más ricos, ríos.
  - Considerar mover `openai` a `devDependencies` o a un `package.json` propio en `server/` si se desea separar dependencias del bundle de producción Angular.

## 2026-05-24 — Spike F0: bucle mínimo end-to-end

- **Hecho:**
  - Scaffold de app Angular 21 (standalone components, `ng new` sin git).
  - `src/engine/types.ts` — tipos compartidos: `Cell`, `Faction`, `WorldEvent`, `World`, `Biome`.
  - `src/engine/terrain.ts` — generador Voronoi determinista: muestro de puntos + Lloyd relaxation, elevación multi-octava simplex-noise, umbral de mar adaptativo, grafo de vecindad via half-edges Delaunay, clasificación de 5 biomas (ocean/coast/plain/forest/mountain).
  - `src/engine/simulation.ts` — motor de simulación: 2 facciones, flood-fill inicial, 10 turnos con expansión (1-3 celdas/turno) y guerra (40% prob/turno, tirada RNG sembrada), log de eventos estructurado `{ year, type, factionId, cellId, summary }`.
  - `src/app/services/llm.service.ts` — OpenAI gpt-4o-mini con `response_format: json_schema`; fallback determinista si `OPENAI_API_KEY` ausente (nombres como "Ironkeep", lore de relleno generado con semilla).
  - `src/app/services/world-generator.service.ts` — orquestador: terreno → sim → LLM → World enriquecido.
  - `src/app/components/map-view/` — SVG interactivo: celdas coloreadas por bioma, overlay de facción (35% opacidad), marcadores de capital con nombre, click → evento `cellSelected`.
  - `src/app/components/info-panel/` — panel lateral: bioma, elevación, facción dueña (badge de color), lore de facción, lista de eventos del celda, crónica del mundo.
  - `src/app/app.ts` / `app.html` / `app.css` — cuestionario (seed, cellCount, seaLevel, turns) + layout mapa+panel + footer de stats.
  - `scripts/test-determinism.mjs` — test de Node que ejecuta dos generaciones con la misma semilla y verifica que células y eventos son idénticos.
  - `README.md` actualizado con instrucciones de arranque y activación de OpenAI.

- **Decisiones:**
  - Motor (`src/engine/`) es TypeScript puro sin imports de Angular, reutilizable en Web Worker o Node.
  - `d3-delaunay` y `simplex-noise` son ESM-only; se añadió `d3-delaunay.d.ts` de tipos mínimos para compatibilidad con el compilador Angular.
  - `seedrandom` se añade a `allowedCommonJsDependencies` en `angular.json` para suprimir el warning de optimización.
  - Fallback LLM mediante `buildFallbackResult()` determinista: misma semilla produce mismos nombres/lore sin clave.
  - OpenAI se busca en `window.__OPENAI_API_KEY` para facilitar pruebas en dev sin rebuild; en producción habría que inyectarlo via `environment.ts`.
  - `ChangeDetectionStrategy.OnPush` en todos los componentes + `cdr.markForCheck()` manual en operaciones async.

- **Features tocadas:**
  - `spike-f0` → `done`
  - `terrain-gen` → `in_progress` (spike implementado; clima fino y ríos en F1)
  - `questionnaire-ui` → `in_progress` (spike implementado; más controles en F2)
  - `sim-engine` → `in_progress` (spike implementado; sistemas completos en F2)
  - `llm-layer` → `in_progress` (spike implementado; naming+chronicle; eventos creativos en F3)
  - `map-render` → `in_progress` (spike implementado; estética libro fantasía en F1)
  - `interactive-explore` → `in_progress` (click→panel implementado; slider temporal en F4)

- **Próximos pasos:**
  - F1: Estética mapa libro de fantasía (feTurbulence, colores pergamino, iconografía de montañas/bosques).
  - F1: Clima fino (temperatura + humedad), biomas más ricos, ríos.
  - F2: Motor completo: fundación/caída de asentamientos, corrupción, figuras notables.
  - F3: Capa LLM completa: eventos creativos, lore de POIs por lotes con prompt caching.

---

## 2026-05-24 — Creación del sistema de seguimiento

- **Hecho:** Se ha creado el sistema completo de seguimiento del proyecto desde cero:
  - `.claude/hooks/session-start.sh` — hook SessionStart que deja marcador `.session_start` al inicio de cada sesión.
  - `.claude/hooks/enforce-progress.sh` — hook Stop inteligente que bloquea el cierre si se modificaron archivos sin actualizar PROGRESS.md; silencioso en sesiones de solo consulta; con anti-bucle via `stop_hook_active`.
  - `.claude/settings.json` — configuración de hooks SessionStart y Stop.
  - `.claude/.gitignore` — ignora `.session_start` (artefacto de sesión, no versionable).
  - `docs/VIABILITY.md` — estudio de viabilidad íntegro del generador de mapas de fantasía.
  - `features.json` — fuente de verdad del estado de features, sembrada con las features del roadmap.
  - `CLAUDE.md` — guía del proyecto con reglas obligatorias de seguimiento.
  - `PROGRESS.md` — este archivo, plantilla + primera entrada.
- **Decisiones:** Hook Stop en lugar de SessionEnd (Claude Code no puede escribir en SessionEnd). Mecanismo de marcador por mtime para detectar trabajo de la sesión sin inventario de archivos. Scripts portables a BSD/macOS (`find` sin `-quit`).
- **Features tocadas:** `tracking-system` → `done`; `viability-doc` → `done`.
- **Próximos pasos:** Spike F0 — bucle mínimo end-to-end: terreno Voronoi + 1-2 facciones + 10 turnos de simulación + una llamada OpenAI + render SVG básico.

---

<!-- PLANTILLA para nuevas entradas:

## YYYY-MM-DD — <título corto de la sesión>
- **Hecho:** qué se implementó/cambió (con archivos clave).
- **Decisiones:** elecciones técnicas y su porqué.
- **Features tocadas:** ids de features.json afectadas y su nuevo estado.
- **Próximos pasos:** qué queda inmediatamente después.

-->
