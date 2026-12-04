# MaplibreX Demo

A Phoenix LiveView application that documents
[MaplibreX](https://github.com/CountlinkX-Solutions/maplibrex), the library of
MapLibre GL JS components for Phoenix LiveView, by running it. Every component
the library exports is listed with a status (stable, limited or planned) linked
to the library issue that explains it. Each one that works has an example: the
running map next to the HEEx and Elixir source that produce it. Scenarios
combine several components into one map.

It runs locally, or on a server from a Docker image: see
[Deploying the demo](#deploying-the-demo).

## Coverage

At the time of writing (MaplibreX 0.8.0, the release published on Hex), the
catalogue lists all 38 components of `MaplibreX.Components`:

- 34 have an interactive example of their own.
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
| `/roadmap` | Every limited or planned component with its issues, and what MaplibreX 0.8.0 adds, changes and fixes |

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

The demo runs MaplibreX 0.8.0, the release published on Hex, and its statuses
describe that release. `mix.exs` asks for `~> 0.8.0` and `mix.lock` holds the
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
job each, on pull requests, pushes to `main` and tags; after a push to `main`
or a tag it also publishes the image (see
[Deploying the demo](#deploying-the-demo)).

## Deploying the demo

The demo runs on a server as a release in a Docker image, behind
[Caddy](https://caddyserver.com), which gets and renews the HTTPS certificate
by itself. The files are in the repository:

| File | What it is |
| --- | --- |
| `Dockerfile` | The image: the release built with `mix release`, run as `nobody` on Debian slim |
| `rel/` | What the release adds: `bin/server`, `bin/health` (the image's health check) and `env.sh.eex` |
| `deploy/compose.yaml` | The stack for the server: the demo and Caddy |
| `deploy/Caddyfile` | Caddy's site: HTTPS, compression, a few headers, the proxy to the demo |
| `deploy/.env.example` | The settings the stack needs, to copy to `deploy/.env` on the server |

### The image

CI builds it once `mix precommit` and the browser checks pass, and publishes
it to the GitHub container registry as
`ghcr.io/countlinkx-solutions/maplibrex_demo`, for linux/amd64:

- after a push to `main`, tagged `sha-<commit>` and `latest`;
- after a tag is pushed, tagged `sha-<commit>` and the tag's name.

To build it yourself:

```bash
docker build -t maplibrex_demo .
```

The build fetches the Elixir dependencies, installs the JavaScript ones with
`npm ci` from `assets/package-lock.json` (Node.js comes from the official
image of the same Debian release), compiles, and runs `mix assets.deploy`:
Tailwind and esbuild minified, maplibre-gl's worker copied, and every file
digested. The release keeps the documentation of the modules, which the
Events and Attributes tabs read from MaplibreX at run time (`releases/0` in
`mix.exs`). Erlang distribution, which `bin/maplibrex_demo remote` uses,
listens on the container's loopback interface only (`rel/env.sh.eex`).

The image holds no secret. It takes its settings from the environment when
it starts:

| Variable | What it is |
| --- | --- |
| `PHX_HOST` | Required. The host name the demo is served at, `maplibrex.countlinkxsolutions.com`: the demo writes its links with it and accepts LiveView's WebSocket only from pages of that host |
| `SECRET_KEY_BASE` | Required. Signs the session cookie and LiveView's tokens. Generate one with `mix phx.gen.secret` |
| `PORT` | Optional: the port the demo listens on inside the container, 4000 by default |

To try the image alone:

```bash
docker run --rm --init -p 4000:4000 \
  -e SECRET_KEY_BASE="$(mix phx.gen.secret)" -e PHX_HOST=localhost \
  maplibrex_demo
```

<http://localhost:4000> then serves the demo: `localhost` is left out of the
redirect to HTTPS.

### On the server

The server needs Docker with the Compose plugin, ports 80 and 443 free, and
a DNS record (A, and AAAA if it has IPv6) that points the host name at it:
Caddy asks Let's Encrypt for the certificate as it starts, and Let's Encrypt
checks the name over port 80 or 443.

Copy `deploy/compose.yaml`, `deploy/Caddyfile` and `deploy/.env.example` to
a directory of the server, then:

```bash
cp .env.example .env
chmod 600 .env
# Fill in PHX_HOST and SECRET_KEY_BASE (mix phx.gen.secret, or
# openssl rand -base64 48).
docker compose pull && docker compose up -d
```

`docker compose ps` shows the demo `healthy` once it answers `GET /healthz`;
Caddy starts after it. Both start again by themselves when they stop, and
when Docker starts with the server (`restart: unless-stopped`). The
certificates are kept in the `caddy_data` volume, so a restart does not ask
Let's Encrypt again.

The image is public only once its package on GitHub is: the first time CI
publishes it, set the package's visibility to public in its settings
(Packages, `maplibrex_demo`, Package settings). Until then the server needs
`docker login ghcr.io` with a token that can read packages.

### A new version, after a MaplibreX release

1. In the demo, follow the release (see
   [Which version of MaplibreX it runs](#which-version-of-maplibrex-it-runs)),
   with its pull request; merging it into `main` publishes a new image as
   `latest` and `sha-<commit>`.
2. On the server, in the directory of `compose.yaml`:

   ```bash
   docker compose pull && docker compose up -d
   ```

   Compose replaces the demo's container; the pages open at the time
   reconnect by themselves.

To run a given build, or to go back to the one before, set `DEMO_TAG` in
`.env` to its `sha-<commit>` tag and run the same command.

### What the production configuration does

- HTTPS ends at Caddy, which redirects plain HTTP and passes the scheme on
  in `X-Forwarded-Proto`. `force_ssl` in `config/prod.exs` trusts that
  header, sets HSTS on every response and redirects any request that did
  not arrive over HTTPS, except `/healthz`.
- `GET /healthz` answers `200 ok` from the top of the endpoint
  (`MaplibrexDemoWeb.Plugs.Health`): no session, no line in the log.
- LiveView's WebSocket is accepted only from pages of `PHX_HOST`
  (`check_origin` in `config/runtime.exs`).
- The log is at info level: two lines for each page requested and a few
  for each WebSocket connected, without addresses (the demo sees Caddy's);
  static files and `/healthz` are not logged. Docker keeps five files of
  10 MB at most per container; Caddy writes no access log.
- Caddy compresses with zstd or gzip, sets `X-Content-Type-Options` and
  `Referrer-Policy` where the demo has not, and lets browsers keep the
  JavaScript chunks for a year: esbuild names them after their content.
  The digested assets carry their own year-long `Cache-Control`.

There is no `Content-Security-Policy` beyond Phoenix's own
(`base-uri 'self'; frame-ancestors 'self'`). One that restricts scripts and
connections would have to list every tile, style, glyph and imagery host
the examples use (OpenFreeMap and whatever its styles name, MapLibre's demo
tiles, Mapterhorn, NASA GIBS), allow the workers MapLibre starts and the
inline styles the pages and the map libraries set; it would break a page
whenever an example gains a source, for little gain on a site with no
accounts, no forms that store anything and nothing a visitor writes that
another one sees.

### What a visitor costs

Each open tab holds a WebSocket, a process for it, and one LiveView process
for the page and one for its example or scenario. Measured on the image, the
VM at rest takes 86 MB (Docker counts 150 MB for the container); with 200
tabs open, joined over the WebSocket by a script as the browser's LiveView
does:

| 200 tabs of | The VM's memory | Per tab | Schedulers busy |
| --- | --- | --- | --- |
| `/components/map` | 101 MB | 75 KB: the connection 3 KB, the page 48 KB, the example 9 KB | 0.01 % of 16 |
| `/scenarios/fleet`, reporting every 2 s | 149 MB | 320 KB: the connection 54 KB, the page 44 KB, the fleet 190 KB | 0.1 % of 16 |

Back to 86 MB once they close. The fleet is each tab's own: a clock in the
scenario's LiveView, from the moment its map has loaded, and positions
computed from the time (`MaplibrexDemo.Fleet`), so 200 fleets cost 100
small reports a second and nothing is shared between visitors.

Nothing a visitor does writes to disk or makes the server call another
service: the tiles, styles and imagery come straight from their hosts to
the browser, and Req is only used by `mix demo.fields`. What a visitor's
events can make the server keep is bounded, and goes with the tab:

- A message over the WebSocket is 256 KB at most; a larger one closes the
  connection (1009). The browser checks send 1,976 messages, all but three
  under 8 KB, the largest 62 KB (a road clicked with its geometry).
- The connection process collects its garbage with a full sweep each time
  (`fullsweep_after: 0`): it kept the garbage of encoding the first page,
  about 670 KB per tab, nearly 1 MB per fleet tab in all before.
- The component page keeps the last payload of documented events only, the
  deck.gl scenario the layers it has, the marker example 50 markers and the
  draw example 50 geofences at most.

What was not limited, and why:

- Connections: at these costs the 1 GB of the container holds thousands of
  tabs, and a cap on connections would send the ones past it to LiveView's
  long-polling fallback, which holds the same processes without a
  connection.
- Events: one script sending events as fast as it could, 45,000 a second,
  kept six tenths of one scheduler busy; the server answered every one with
  nothing queued and no memory kept, and 20 fleets open at the same time got
  every report on time. A few such scripts would take a small server's CPU,
  as they would with any limit per connection, since more connections are
  free to open.
- Idle tabs: a fleet left open keeps reporting, at the cost above.

### Running the stack locally

The same stack runs on a workstation with a `.localhost` host name, for which
Caddy uses a certificate of its own local authority instead of Let's
Encrypt's, and an override file, kept out of the repository, that runs the
image built here and moves Caddy to high ports:

```yaml
# compose.local.yaml
services:
  demo:
    image: maplibrex_demo
  caddy:
    ports: !override
      - "127.0.0.1:18080:80"
      - "127.0.0.1:18443:443"
```

```bash
cd deploy
cp .env.example .env    # PHX_HOST=maplibrex.localhost, and a SECRET_KEY_BASE
docker compose -f compose.yaml -f compose.local.yaml up -d
curl -k --resolve maplibrex.localhost:18443:127.0.0.1 https://maplibrex.localhost:18443/healthz
```

A browser warns about the certificate until Caddy's root, in the
`caddy_data` volume (`/data/caddy/pki/authorities/local/root.crt`), is
trusted. `docker compose -f compose.yaml -f compose.local.yaml down -v`
removes the stack and its volumes.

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
