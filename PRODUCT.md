# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Elixir developers evaluating MaplibreX. They arrive from Hex or GitHub, clone this repository and run it locally to decide, in a few minutes, whether the library fits their project: they want to see what each component does and copy the code that produces it. (Confirmed by the owner, 2026-11-25.)

## Product Purpose

MaplibreX Demo is the runnable showcase of MaplibreX, a library of MapLibre GL JS components for Phoenix LiveView. It exists so that an evaluating developer can see every feature family of the library working, with the code behind it, and can tell what is stable, what is limited and what is planned. Success: the demo stays in step with the library's features and roadmap, and a visitor can find any component and its example without reading the library source.

The demo also serves as the library's browser check during development: each slice of library work is run against it with `MAPLIBREX_PATH`.

## Positioning

The map is declared in HEEx and driven from the server: assigns change the map, map events arrive as LiveView events, and no JavaScript is written by the application. The demo proves this by showing the template and the `handle_event` next to the running map.

## Operating Context

- Runs locally only: `mix setup` and `mix phx.server` (dev port 4003). There is no public deployment and none is planned.
- Resolves the library from Hex by default (MaplibreX 0.8.0), or from a local checkout with `MAPLIBREX_PATH=../maplibrex`.
- Basemaps and data come from public services (OpenFreeMap, MapLibre demo tiles, Mapterhorn DEM, NASA GIBS imagery, sample images from the MapLibre GL JS documentation). No tile server of its own is needed; the old `/tiles` and `/ogc` pages are gone and their URLs redirect to the catalogue.
- Interface copy is bilingual, English and Spanish, through Gettext.

## Capabilities and Constraints

- Phoenix 1.8, LiveView 1.2, Tailwind CSS 4. Repository rules for building pages are in `AGENTS.md`.
- MaplibreX 0.8.0 ships 38 components in these families: map; markers and popups; layers (GeoJSON plus nine typed layers, and the trail of a moving marker or point); sources (vector, raster, raster DEM, image, video); images (the application's own icons for symbol layers, and a pulsing dot); controls (navigation, scale, attribution, fullscreen, geolocate, terrain control, custom-control building blocks, a legend and a layer switcher); 3D (terrain, sky); drawing (draw and edit shapes); advanced (deck.gl layers, flow layer, custom WebGL layers). As of 2026-12-04 the catalogue lists all 38, 34 with an interactive example of their own; `deckgl_layer` and `flow_layer` run in scenarios.
- Features that do not work yet, or are planned, appear in the demo's index with a status (stable, limited, planned) linked to the library issue; only working features get an interactive page. (Owner decision, 2026-11-25.)
- MaplibreX 0.4.0 (released on Hex on 2026-11-30) fixed the three known limits of 0.3.0: `sky` draws MapLibre's sky (library issue #14); deck.gl runs on maplibre-gl 6 through `@deck.gl/maplibre` (#11); a component pushes only the events its `events` list names, so a LiveView needs no catch-all `handle_event/3` (#45). Every component is stable on 0.4.0. Reactive assigns for markers, popups, the controls and `custom_layer` were released in 0.3.0, after those for layers, sources and terrain in 0.2.0 (2026-11-26).
- MaplibreX 0.4.1 (released on Hex on 2026-12-01) adds `cursor` to the six layers whose features it reports, so they show a cursor with no event asked for, and fixes three faults of the pointer cursor in 0.4.0 (library issue #114); it adds the `maplibrex/map-manager` entry point, for testing in Node code that follows a map (#115). It changes no component's status and adds no component.
- MaplibreX 0.5.0 (released on Hex on 2026-12-02) adds two components, both stable: `draw`, with which the user draws and edits shapes such as geofences that reach the LiveView as GeoJSON, under ids the LiveView can give them (library issues #121, #131); and `image`, the application's own icons for symbol layers and a pulsing dot (#123). `marker` is drawn as its slot content when it has one, and `popup_offset` keeps its popup off that content (#122, #125). A guide covers sources read from a PMTiles archive (#120). It changes no other component's status.
- MaplibreX 0.6.0 is what a live fleet map needs: `transition` moves a `marker`, and the point features of a `geojson_layer`, to a new position over a time instead of jumping, turning to a new heading the short way (library issues #136, #138); a `geojson_layer` whose features have ids gives the map only the features that changed, and takes them alone from the server with the `layer:update_data` push (#137); `follow` keeps a moving marker at the centre of the map until the user drags it, which the map reports with `map:follow_ended` (#139); and a new component, `trail`, stable, draws where a marker or each point of a layer has just been (#140). It changes no other component's status.
- MaplibreX 0.6.1 (released on Hex on 2026-12-02) fixes editing shapes in the select mode of `draw`: dragging the midpoint of an edge adds a vertex, as documented (library issue #155); a vertex added with a click, and a drag that a change of `mode` ends, push `draw:updated` (#156, #161); and a shape edited twice before the LiveView answers the first edit stays as the user left it, and selected (#157). An application written for 0.6.0 needs no changes. It changes no component's status and adds no component.
- MaplibreX 0.6.2 (released on Hex on 2026-12-02) makes its error events say what failed: `map:error` carries the source, the HTTP status, the URL and the tile of an error when MapLibre gives them (library issue #167), and `source:error`, which was dropped in the browser when a tile of a vector tile source failed, reaches the LiveView with the same, the tile as its coordinates (#180). An application written for 0.6.1 needs no changes, unless it read `tile` in `source:error` for a raster tile source. Its fleet guide begins a layer's pushes at `map:loaded`: on maplibre-gl 6, a layer whose points all move with `transition`, updated before the map has loaded, delays the load by tens of seconds, a fault that 0.6.3 fixes (#181). It changes no component's status and adds no component.
- MaplibreX 0.6.3 (released on Hex on 2026-12-03) lets a map with things that move load on time: a `geojson_layer` with `transition` no longer keeps the map from loading while its points move (library issue #181), nor does a `trail` while the marker or the points it follows move (#185), so `map:loaded` comes, a map's `curtain` no longer waits for its timeout, and the opening flight starts. Its fleet guide pushes a layer's moves from mount again, as before 0.6.2. An application written for 0.6.2 needs no changes; moving layers of 1,000 points and more, and layers with trails, advance less often than before. It changes no component's status and adds no component.
- MaplibreX 0.7.0 (released on Hex on 2026-12-03) lets the features of a layer answer the pointer and the LiveView: a `geojson_layer`, and the typed layers over a source they name, set feature state from their `feature_state` attribute and from pushes, which paint reads, such as a selected row or an alert (library issue #170); `hover` lights the feature under the pointer in the browser, and a row beside the map can light a feature or light up with it (#171); `follow` keeps a feature of a `geojson_layer` at the centre as it does a marker (#172); `hit_width` gives a thin line a pointer target a finger can reach, and a `fill_layer` with `fill-opacity` 0 makes a polygon drawn by its outline answer in its whole area (#173); and a clustered `geojson_layer` opens a cluster on a click and gives the LiveView its points (#178). An application written for 0.6.3 needs no changes. It changes no component's status and adds no component. The demo shows the five in the circle and line layer examples, the live fleet, and two scenarios of their own, delivery zones and clustered places.
- MaplibreX 0.7.1 (released on Hex on 2026-12-04) is about drawing, and touch while following: `draw` has a toolbar of its own, a button for each of its modes and one that cancels the shape being drawn, which sets the mode in the browser or, with `mode` given, asks the LiveView for it, its labels translated with `toolbar_labels` (library issue #175); it pushes `draw:started` and `draw:cancelled` for a shape under way, so a form beside the map can open and close with it (#176); a drag in the select mode that a change of mode or a restart of the drawing interrupts no longer leaves the next drag, the shape shown or the map's own dragging wrong (#163, #164); and with `follow`, a pinch, a two-finger rotation and a tap then a drag work on maplibre-gl 5, and a double tap no longer ends following on maplibre-gl 6.20 (#193). An application written for 0.7.0 needs no changes. It changes no component's status and adds no component. The draw example opens on the toolbar, offers the two ways an application keeps the mode its own, and has a form for a new geofence's name that follows the shape drawn.
- MaplibreX 0.8.0 (released on Hex on 2026-12-04) is about reading the map, and adds two components, both stable: `legend`, which says in a corner of the map what its colours and symbols mean, and whose items can hide and show the layers they explain (library issue #177); and `layer_switcher`, with which the user chooses the base map and the layers shown, remembered in the browser if asked (#206). A `geojson_layer` with `label_points` gives each polygon one point well inside it for its name (#174), and one with `cluster` can draw its clusters as HTML of the application's own, a count, a badge or a pie (#194). A focused control keeps the focus through a patch (#212). One change asks for code: `<.draw events={:all}>` now pushes `draw:started`, `draw:cancelled` and `draw:mode_changed` too (#202); the demo's draw example names its events, and is not affected. The demo shows the two components in examples of their own, legends in the delivery zones, the live fleet and the clustered places, the zones' names from label points, and the clustered places drawn as HTML. It changes no component's status.
- The demo runs the MaplibreX release published on Hex, 0.8.0 since 2026-12-04 (0.7.1 from 2026-12-04, 0.7.0 and 0.6.3 from 2026-12-03, 0.6.2, 0.6.1, 0.6.0 and 0.5.0 from 2026-12-02, 0.4.1 from 2026-12-01, 0.4.0 from 2026-11-30, 0.3.0 from 2026-11-29); until 2026-11-29 it followed the library's `main` branch. Source examples use public services that work after a clone; `/ogc` is removed as a page and the separate tile server becomes optional. Structure: a catalogue organised by library family, plus a section of full scenarios that combine components. (Owner decisions, 2026-11-25.)
- Undecided: whether sample data stays synthetic or moves to real datasets.

## Brand Commitments

- Name: MaplibreX, by CountlinkX Solutions. Licence MIT.
- No logo or brand guideline has been supplied.
- Standing visual preference (owner, 2026-11-25): the category standard for component documentation, executed at full craft. The demo should sit alongside shadcn/ui and the MapLibre GL JS documentation; their level of finish is the bar.

## Evidence on Hand

- A catalogue of the 38 components at `/components`, 34 of them with an interactive example, and eight scenarios at `/scenarios` (3D terrain, heatmap, buildings, wind and ocean currents, deck.gl, live fleet, delivery zones, clustered places). The nine old pages are gone; their URLs redirect to the catalogue and the scenarios.
- Sample data on `/scenarios/heatmap`, `/scenarios/buildings`, `/scenarios/deckgl`, `/scenarios/fleet`, `/scenarios/zones` and `/scenarios/clusters` is generated, not real; it must be labelled as sample data and never described as real measurements. The live fleet's vehicles and loops are made up (`MaplibrexDemo.Fleet`) and move faster than city traffic; so are the delivery zones around Valencia and the clustered places around Lisbon.
- The wind and currents on `/scenarios/flow` are real NOAA data (a GFS forecast, CoastWatch's currents from satellite altimetry), shown with their time, source and licence. They are files of the demo, not live: `mix demo.fields` downloads them again.
- There are no testimonials, usage numbers, benchmarks or customer names; none may be invented.

## Product Principles

1. Show the code. Every example pairs the running map with the template and event handlers that produce it.
2. Tell the truth about status. A feature is shown as working only when it works in the pinned library version; limits link to their issue.
3. One library feature family, one place. A visitor finds a component by the name the library gives it.
4. Follow the library. When the library adds, fixes or changes a feature, the demo's catalogue changes with it.
5. Works after a clone. Pages that need an external service say so and degrade visibly.
