# Browser checks

Each file in `checks/` opens the demo's pages in headless Chromium, drives
them (clicks, the theme switch, LiveView patches, probe hooks) and reads the
MapLibre map itself: its camera, layers, sources, controls, popups and the
pixels it draws, not only the assigns. A check prints one `ok` or `FAIL` line
per step and exits 1 when any step fails, when a name given to it is unknown,
or when it throws.

They need network access, as the demo does: the basemaps, elevation tiles and
imagery come from public services. WebGL comes from SwiftShader, so no GPU is
needed.

## Setting up

Once, after `mix setup` in the repository:

```bash
cd test/browser
npm ci
npm run install-browser   # the Chromium build this Playwright release drives
```

On a Linux machine without Chromium's system libraries, install them too:
`npx playwright-core install --with-deps chromium-headless-shell` (it uses
`sudo apt-get`).

## Running

From `test/browser/`:

```bash
npm run check                         # every check, against http://localhost:4003
npm run check -- theme globe          # some of them
BASE_URL=http://localhost:4010 npm run check -- controls

npm run serve                         # start the demo on a free port, run every check, stop it
npm run serve -- curtain
MAPLIBREX_PATH=../maplibrex npm run serve -- popup-slot   # against a library checkout
```

`npm run check` needs a demo already running (`mix phx.server`). After the
library's Elixir code changes, restart that server: a dev server does not
reload a dependency's Elixir code.

`npm run serve` runs `mix phx.server` itself, in the repository, with your
environment: `MAPLIBREX_PATH` is read by `mix.exs` as usual, relative to the
repository. It waits for the page to answer and for the asset watchers' first
build, runs the checks, and stops the server and its watchers.

The runner runs the checks one after the other and ends with a summary.
To run part of one check, run its file with the parts' names:

```bash
node checks/controls.mjs navigation geolocate
node checks/theme.mjs /components/marker /scenarios/heatmap
```

| Variable | Default | What it does |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:4003` | The demo the checks open (`BASE` is read too) |
| `BROWSER_OUTPUT` | `test/browser/output` | Where each check writes `<check>/`: its screenshots and `check.log`; `--serve` adds `server.log` |
| `LIVE` | unset | `1` prints each step as it starts and the page's console as it comes (the checks that support it) |
| `CPU_THROTTLE` | unset | Slows every page's main thread down this many times (DevTools' CPU throttling), as on a slow CI runner: `CPU_THROTTLE=6 npm run check -- globe` |
| `NET_LATENCY` | unset | Adds this many milliseconds to every request of every page (DevTools' network conditions) |
| `SERVE_TIMEOUT` | `600` | Seconds `npm run serve` waits for the server to answer |

`output/` is git-ignored.

## The checks

| Check | What it covers | Parts |
| --- | --- | --- |
| `scenarios-and-examples` | The examples of the second batch and the five scenarios | marker, geojson, controls, dem, terrain, terrain3d, heatmap, buildings, flow, deckgl |
| `layers-and-controls` | The layer, source and control examples of the third batch, and the marker popup issues | hillshade, popup, attribution, geolocate, control, control_button, control_group, zoom_range, vector, raster, image, circle, line, fill, symbol, heatmap, extrusion, background, raster_layer, nested, marker_issues |
| `map-attributes` | The opening flight (#56), map attributes after mount (#25, #26), marker popups (#35, #36), the popup's default anchor (#37), the JS helpers (#22) | fly, fly_replay_race, no_fly, map_assigns, marker, popup, geojson |
| `popup-slot` | A popup shows its slot's own elements (#66), one without a position stays closed (#65), the library's keyframes leave `animate-spin` alone (#72) | content, no_position, spin |
| `controls` | The map controls (#3, #19, #38, #39, #40, #58) and the terrain control | navigation, scale, fullscreen, geolocate, attribution, control, control_button, control_group, zoom_range, terrain |
| `custom-layer` | `<.custom_layer>`, on its example, follows its attributes (#34), keeps its place after a style change (#27), with terrain on (#78, #81) | example, removal, terrain |
| `small-fixes` | before_id (#10), debug (#21), tms (#24), minimum zoom (#59), reduced motion (#61), geolocate defaults (#76), fractional zoom_range (#77) | deckgl, debug, tms, minzoom, motion, geolocate, zoomrange |
| `terrain-style` | Style changes with terrain on (#78), terrain removal (#60), shared repaint (#81), the globe (#74). The custom layer's presets (#80) went to `<.flow_layer>` in 0.4.0, and their part with them | terrain, animated, own_repaint, control, flat, shots, removal, layers, globe, plain |
| `theme` | The basemap follows the page's theme on every example and scenario, without a flash of the other basemap, keeping the example's layers, terrain and sky | one per page |
| `globe` | The map example opens on the globe, flies on it, lands, and keeps it through replay and a basemap switch | |
| `curtain` | The map example's curtain covers the first paint, lifts after the first idle, and the flight starts after it | |
| `map-recreate` | A map element re-created under the same id gets back the components that outlive it (#82) | |
| `release-0-4-0` | What MaplibreX 0.4.0 changes: a component pushes only the events it names (#45), the sky is drawn (#14), deck.gl layers draw together and each click comes back from its own layer's component (#11), the flow layer draws wind and currents, switches field without being rebuilt, draws nothing where currents have no data and pushes the flow of the image at a click (#86) | events, sky, deckgl, flow |
| `release-0-5-0` | What MaplibreX 0.5.0 adds: the draw example's given geofences are on the map, and a polygon drawn with the pointer through its toolbar is pushed once, takes the integer id the LiveView replies with and shows once, under it (#121, #131); the marker example's marker is drawn as its slot content, a pulsing dot that holds still for reduced motion, with its popup above it (#122, #125); the image example's sdf icon is drawn by its symbol layer, and the pulse changes from frame to frame, and holds still, still drawn, for reduced motion (#123) | draw, marker, image |
| `release-0-6-0` | What MaplibreX 0.6.0 adds, on the live fleet scenario and two examples: the vans move through positions between two reports (#136); a report's layer:update_data push moves the trucks to its positions and leaves the layer's data alone (#137, #138); the trails grow behind the vans, and the layer's trail holds a line for each truck (#140); a click on a van makes the map follow it, the van stays at the centre while it moves and after a wheel zoom off the centre, the offsets printed frame by frame, and a drag ends following with map:follow_ended and the page says so (#139); with reduced motion the vans jump and the map still follows one; the trail example's line grows, and the geojson example's point pushed with layer:update_data moves to the position pushed | fleet, follow, reduced, examples |
| `release-0-7-0` | What MaplibreX 0.7.0 adds, on the live fleet, two examples and two new scenarios: a click beside a truck's icon, within its `hit_width`, makes the map follow that feature of the layer, which stays at the centre on every frame and turns purple through its feature state, and a drag ends it with `map:follow_ended` naming the layer and the feature (#172, #170, #173); beside a thin road the line example answers nothing until `hit_width` is set, then shows the pointer and takes the click (#173); the circle example's points take their country's name as id, the pointer gives one `hover`, which the window hears, and a click selects it through `feature_state` (#170, #171); the delivery zones answer a click anywhere inside their invisible fill, light up with their row under the pointer, inside or beside the outline, are lit by their row, and take an alert pushed as feature state (#170, #171, #173); a cluster opens on a click, centred at the zoom where it breaks apart, and its places are listed ten at a time from the layer's answer, as is a single place clicked (#178) | follow, hit_width, circle, zones, clusters |
| `release-0-7-1` | What MaplibreX 0.7.1 adds, on the draw example and the live fleet: the drawing's own toolbar, a button per mode in the map's top-left corner and one that cancels, sets the mode in the browser and pushes `draw:mode_changed`, a second press sets none, and with `mode` given a button asks the LiveView, which sets it; the page's own buttons replace it on demand (#175); the first corner of a polygon pushes `draw:started` and opens the form for the geofence's name, the polygon finished pushes `draw:created` and is stored under that name, and a shape given up with Escape or the cancel button pushes `draw:cancelled` and closes the form (#176); the toolbar is labelled in Spanish through `toolbar_labels` (#175); while the map follows a truck, two fingers spread on the map, as CDP touch events, zoom it, and so does a double tap, and following goes on, the truck back at the centre (#193) | toolbar, form, mode, spanish, pinch |
| `release-0-8-0` | What MaplibreX 0.8.0 adds, on its two new examples and three scenarios: the legend example's legend is on the map in its top-left corner, Parks hides and shows the parks' layer with `legend:layer_toggled`, `collapsible` folds it, and the position buttons move it to each corner (#177); the layer switcher's button opens its panel on the theme's base, a base changes the map's style and the example's layers come through, an overlay and the Transport group's checkbox hide and show their layers, the page's theme switch gives the map a style that wins over the base chosen, and `remember` gives the overlays back on the next visit (#206); the delivery zones' names are drawn once each, inside their zones, from label points (#174), and their legend hides and shows them; the live fleet's legend is in its bottom-left corner, the attribution in the top-right one, and its trail entries hide and show the trails; the clustered places drawn as HTML are markers with their count, their share of cafés and a badge only where there are new places, a click on one opens its cluster and lists its places, and back to paint the markers go (#194) | legend, switcher, zones, fleet, clusters |

Before they were tracked here they were hand-run scripts named `d2`, `d3`,
`v030`, `popup66`, `controls`, `customlayer`, `smallfixes`, `terrainstyle`,
`theme`, `globe`, `curtain` and `recreate`, in that order of the table.

## Writing a check

A check is a module in `checks/` that imports what it shares from
`support/harness.mjs`:

```js
import {base, outDir, launchBrowser, step, expect, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()
const checks = {}

checks.marker = async () => {
  const page = await (await browser.newContext()).newPage()
  await page.goto(`${base}/components/marker`)
  await step("marker: the map draws", async () => {
    expect(await page.$("#example-marker-map canvas"), "no canvas")
  })
  await page.screenshot({path: `${outDir}marker.png`})
}

await runChecks(checks)   // all of them, or the ones named on the command line
await finish(browser)     // closes the browser and exits 1 on any FAIL
```

`check(ok, label, detail)` and `fail(label, detail)` print a line without a
function to run. CI picks up a new file in `checks/` by itself.

To read or drive a map through its hook, wait for it first, after every
navigation: the canvas can be there while LiveView has not joined yet, or has
dropped the view to reload a page that was too busy drawing to answer.
Every page of a context `launchBrowser` opens has the lookups in it:

```js
await waitForMap(page, "example-marker-map")   // joined, connected, the hook has its map
const zoom = await page.evaluate(id => window.__liveMap(id).getZoom(), "example-marker-map")
const open = await page.evaluate(id => window.__liveHook(id)._maplibrex_popup.popup.isOpen(), "example-popup")
```

`window.__liveMap(el)` and `window.__liveHook(el)` take the element or its id
and throw, saying what is missing, instead of returning `undefined`.

A step that tells motion from its absence should not count frames in a fixed
time: a CI runner draws the 3D terrain at a frame every few seconds. Wait
for what the behaviour produces (positions between start and end, frames
after everything has loaded) with a long timeout, and fail on the timeout.

What a page does as it loads can come before `page.goto` returns:
`networkidle` waits for half a second without a request, and on a slow
network the first such half second can come after the map's opening flight
has landed and pushed its `map:moved`. Record a page's events from before
`goto`, count them from the page's start, and wait for the one the step
asserts.

A step that tells a flight from a jump cannot count frames either: a CI
runner can draw two frames in a three-second flight. MapLibre times a camera
animation by the clock, however few frames it draws, while a jump starts and
ends in the same task: check how long the movement lasts, and that the
frames drawn during it, however few, are on the way (see `globe.mjs`).

## In CI

`.github/workflows/browser-checks.yml` runs one job per check: it builds the
demo, runs `npm run serve -- <check>`, and uploads `output/` as an artifact
when the check fails. `ci.yml` calls it on pull requests and on pushes to
`main`. Its `maplibrex-ref` input builds the demo against a MaplibreX ref
instead of the Hex release, for the library's CI to call.
