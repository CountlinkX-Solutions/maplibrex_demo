# MaplibreX Demo

A Phoenix LiveView application that documents
[MaplibreX](https://github.com/CountlinkX-Solutions/maplibrex), the library of
MapLibre GL JS components for Phoenix LiveView, by running it. Every component
the library exports is listed with a status (stable, limited or planned) linked
to the library issue that explains it. Each one that works has an example: the
running map next to the HEEx and Elixir source that produce it. Scenarios
combine several components into one map.

It runs locally; there is no public deployment.

## Coverage

At the time of writing (MaplibreX 0.7.1, the release published on Hex), the
catalogue lists all 36 components of `MaplibreX.Components`, and the two the
next release adds, `legend` and `layer_switcher`:

- 33 have an interactive example of their own.
- `layer_switcher` has no example yet.
- `deckgl_layer` and `flow_layer` run in scenarios only.
- `terrain_control` runs in the `terrain` example, not in one of its own.
- `video_source` has no running example: no openly licensed video lines up
  with four points on a map.
- Statuses: 38 stable, 0 limited, 0 planned.

These numbers are computed from the catalogue, and the app shows the current
ones on `/` and `/roadmap`; trust the app over this list.

## Running it

You need Elixir 1.15 or later, Node.js with npm, and network access: the
basemaps, elevation tiles and imagery come from public services
(OpenFreeMap, MapLibre's demo tiles, Mapterhorn, NASA GIBS). The wind and
currents of the `flow` scenario are files of the demo (see
[Wind and currents](#wind-and-currents)).

```bash
git clone https://github.com/CountlinkX-Solutions/maplibrex_demo.git
cd maplibrex_demo
mix setup
mix phx.server
```

Then open <http://localhost:4003> (set `PORT` to use another port).

`mix setup` fetches the Elixir dependencies, installs the JavaScript ones into
`assets/node_modules` (`maplibre-gl`, the `@deck.gl/*` packages, Terra Draw
and its MapLibre adapter, and the MaplibreX package itself), and builds the
assets.

The demo runs maplibre-gl 6, from 6.9.1, which `<.deckgl_layer>` needs on
version 6 (library issue #11), and deck.gl 9.4 with `@deck.gl/maplibre`.
maplibre-gl 6 starts its worker from a separate file, which esbuild does not
copy: `mix maplibrex.copy_worker` copies it next to `app.js` in
`mix assets.build`, `mix assets.deploy` and `mix phx.server`, and
`assets/js/app.js` points MapLibre at it with `setWorkerUrl` (step 4 of the
library README's installation).

The hook of `<.draw>` is not in `MapHooks`: `assets/js/app.js` adds
`DrawHooks`, from `maplibrex/draw`, next to it (step 3 of the library
README's installation). That entry point imports Terra Draw when the first
`<.draw>` mounts, and esbuild's code splitting puts Terra Draw in a chunk of
its own, which only the `draw` example loads.

## Pages

| Route | What it shows |
| --- | --- |
| `/` | What MaplibreX is, how to install it, a minimal map, and the components counted by family and status |
| `/components` | Every component by family, with its status |
| `/components/:name` | One component: Preview, HEEx (`?tab=heex`), Events (`?tab=events`) and Attributes (`?tab=attributes`) |
| `/scenarios` | The scenarios |
| `/scenarios/:id` | One scenario above its source: `terrain_3d`, `heatmap`, `buildings`, `flow`, `deckgl`, `fleet`, `zones`, `clusters` |
| `/roadmap` | Every limited or planned component with its issues, and what MaplibreX 0.7.1 adds and fixes |

The pages of earlier versions of the demo (`/map`, `/markers`, `/terrain`,
`/heatmap`, `/buildings`, `/particles`, `/deckgl`, `/tiles`, `/ogc`) redirect
permanently to the catalogue or the matching scenario, and
`/scenarios/particles`, the WebGL particles scenario that wind and ocean
currents replaced, to `/scenarios/flow`.

The interface is in English and Spanish. The language switch is in the top bar,
or in the navigation drawer on narrow screens; the choice is kept in the
session. Next to it, the theme switch chooses light, dark or the system's
setting.

## The live fleet

The `fleet` scenario runs a sample fleet, `MaplibrexDemo.Fleet`
(`lib/maplibrex_demo/fleet.ex`): three vans and five trucks going round
made-up loops around Valencia. Where each vehicle is depends only on the
time, so every visit sees the same fleet. The scenario's LiveView reports
the fleet on a clock of its own, every second, two or five, from the moment
its map has loaded: the vans are markers that move over the interval, and
the trucks are the points of one layer, which takes their new positions as
`layer:update_data` pushes. Each has a trail, and the map can follow any of
them: a van by its marker, a truck as a feature of the layer.

## Wind and currents

The `flow` scenario draws two real fields with `<.flow_layer>`, kept in
`priv/static/fields/` so that the demo runs offline and in CI:

| File | Field | Source | Licence |
| --- | --- | --- | --- |
| `wind-10m.png` | Wind at 10 m, m/s, 1° | NOAA/NCEP Global Forecast System (GFS), dataset [`ncep_global`](https://pae-paha.pacioos.hawaii.edu/erddap/info/ncep_global/index.html) on the ERDDAP of PacIOOS | May be used and redistributed for free |
| `currents.png` | Ocean surface geostrophic currents, m/s, 1°, daily | NOAA CoastWatch, satellite altimetry, near real time, dataset [`noaacwBLENDEDNRTcurrentsDaily`](https://coastwatch.noaa.gov/erddap/info/noaacwBLENDEDNRTcurrentsDaily/index.html) | May be used and redistributed for free; "Data courtesy of NOAA; Sentinel data courtesy of Copernicus Program; Generated using AVISO+ products" |

`fields.json` holds, for each, the image's bounds and ranges, the time of
the field, the request that produced it, the licence as the dataset states
it, and the attribution the scenario shows on the map. To refresh them:

```bash
mix demo.fields          # the wind of today at 00:00 UTC, the latest currents
mix demo.fields --wind-time 2026-11-30T00:00:00Z --currents-time 2026-11-28T00:00:00Z
```

The task asks each ERDDAP server for one subset as CSV (no account or key,
no GRIB or NetCDF decoder) and writes the images with
`MaplibrexDemo.Fields`. Commit the three files it writes.

## Which version of MaplibreX it runs

The demo runs MaplibreX 0.7.1, the release published on Hex, and its statuses
describe that release. `mix.exs` asks for `~> 0.7.1` and `mix.lock` holds the
version. To move to a later patch release, run without `MAPLIBREX_PATH`:

```bash
mix deps.update maplibrex
```

and bump the Hex release in `MaplibrexDemoWeb.Catalogue` with it.

The version in the top bar is the one the running application loaded.

## Running against a local MaplibreX checkout

Set `MAPLIBREX_PATH` to a checkout of the library, relative to this directory
or absolute. The Elixir dependency then compiles from that checkout, and the
JavaScript hooks and the stylesheet are bundled from it too:

```bash
git clone https://github.com/CountlinkX-Solutions/maplibrex.git ../maplibrex

MAPLIBREX_PATH=../maplibrex mix setup
MAPLIBREX_PATH=../maplibrex mix phx.server
```

Both sides use one checkout. esbuild and Tailwind resolve MaplibreX through
the npm link `assets/node_modules/maplibrex`; `mix assets.build`,
`mix assets.deploy` and `mix phx.server` point that link at `MAPLIBREX_PATH`,
or at `deps/maplibrex` when it is unset, before they build. A `deps/maplibrex`
left from running without the variable is not read. The mechanism is described
in `config/config.exs` and `mix.exs`.

While developing the library:

- After changing its TypeScript, rebuild its bundle in the library
  (`mix assets.build`, or `mix assets.watch`); the demo's esbuild watcher
  picks up the new bundle.
- After changing its Elixir code, restart the demo's server: the code reloader
  recompiles only this application, not its dependencies.

## Tests

```bash
MAPLIBREX_PATH=../maplibrex mix test   # against a local checkout
mix test                               # against the locked release
mix precommit
```

Run `mix precommit` without `MAPLIBREX_PATH`. It runs `mix deps.unlock --unused`,
and with a path dependency that would drop MaplibreX from `mix.lock`.

The browser checks in `test/browser/` drive the running demo in headless
Chromium and read the MapLibre map itself. After `mix setup`:

```bash
cd test/browser
npm ci && npm run install-browser
npm run serve                     # starts the demo, runs every check, stops it
npm run check -- theme            # one check, against the server on port 4003
```

`test/browser/README.md` lists the checks and the options. CI
(`.github/workflows/ci.yml`) runs `mix precommit` and every browser check, one
job each, on pull requests and pushes to `main`.

## How the catalogue stays in step with the library

`MaplibrexDemoWeb.Catalogue` (`lib/maplibrex_demo_web/catalogue.ex`) is the one
list of what the demo shows: each component's family, summary, status, issues
and example. Summaries and statuses are written by hand; the rest is checked
against or read from the library:

- `test/maplibrex_demo_web/catalogue_test.exs` fails when
  `MaplibreX.Components` delegates a component the catalogue does not list,
  when the catalogue lists one the library does not have, or when a component
  points at the wrong module.
- The Attributes tab is generated from each component's `__components__/0`
  metadata, and the Events tab from the "Events" section of its documentation
  (`MaplibrexDemoWeb.LibraryDocs`), so neither can drift from the library.
- The HEEx tab and the scenario pages show the example's own source files,
  read at compile time (`MaplibrexDemoWeb.Examples.Sources`): what is shown is
  what runs.
- A status other than stable must cite at least one library issue, and the
  tests keep a list of the library's closed issues that no component may
  cite. Add an issue to that list when the library closes it.

When the library changes, update the statuses and issues in the catalogue and
its tests together.

## Adding an example

An example is a LiveView of its own in `lib/maplibrex_demo_web/examples/`,
named after the component:

1. `foo_example.ex` with `use MaplibrexDemoWeb, :live_view`,
   `import MaplibreX.Components`,
   `import MaplibrexDemoWeb.Examples.ExampleComponents` and
   `on_mount MaplibrexDemoWeb.Examples.Plumbing` (it applies the page's locale
   and copies the library's events to the Events tab; an application needs
   none of it).
2. `foo_example.html.heex` next to it, with the map inside `<.example_frame>`
   and `class="h-full w-full"` on `<.map>`. Give every element a unique DOM id.
3. `example: MaplibrexDemoWeb.Examples.FooExample` on the component's entry in
   the catalogue.
4. `test/maplibrex_demo_web/examples/foo_example_test.exs`, mounting it with
   `live_isolated/3` and sending the library's events with `render_hook/3`.
5. Spanish for any new interface text: `mix gettext.extract --merge`, then
   translate the new entries in `priv/gettext/es/LC_MESSAGES/default.po`.

The existing examples, such as `popup_example.ex`, follow this pattern. A
scenario is built the same way in `lib/maplibrex_demo_web/scenarios/` and
listed in `Catalogue.scenarios/0`.

## License

MIT.
