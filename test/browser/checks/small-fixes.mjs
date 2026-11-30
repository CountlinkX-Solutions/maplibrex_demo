// Checks, in a real browser, the unreleased MaplibreX fixes of the branch
// fix/small-fixes-docs on the demo: #10 (deckgl_layer before_id), #21
// (debug), #24 (raster_tile_source tms), #59 (a map without min_zoom has the
// minimum 0, at mount and once min_zoom goes; min_zoom={-2} gives MapLibre's
// -2), #61 (fly_to and fit_bounds respect reduced motion), #76
// (geolocate_control fills in MapLibre's defaults, with high accuracy unless
// position_options turns it off) and #77 (zoom_range takes fractional
// levels), by reading the MapLibre map, the
// pixels it draws, the tile requests and the console, not only the assigns:
//   node test/browser/checks/small-fixes.mjs [check ...]
//   BASE_URL=http://localhost:4010 node test/browser/checks/small-fixes.mjs   (another server)
// Prints ok/FAIL lines and the evidence behind them, takes screenshots into
// test/browser/output/small-fixes/, and exits non-zero when a check fails.
// No demo example renders before_id, debug, tms, position_options or a
// fractional zoom_range, so the steps marked (probe) mount a library hook on
// an element of their own,
// outside the LiveView, with the data-config the component renders for that
// case (printed by `mix run` from the component itself; see CONFIGS), or
// dispatch the browser event a JS command or a server push arrives as.
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

const note = text => console.log(`     ${text}`)
const near = (a, b, eps = 0.01) => Math.abs(a - b) < eps

// What the components render for the cases no example has, as printed by
// rendering them with the demo's build (mix run, Phoenix.LiveViewTest):
//   <.map id="probe-map" center={[0, 0]} zoom={1} debug={true} />
//   <.raster_tile_source ... tms={true} />, the same without tms, and with
//   tms={true} scheme="xyz"
//   <.deckgl_layer ... layer_type="ScatterplotLayer" before_id="water" />
//   <.geolocate_control id="probe-geo" map_id="m" />, and with
//   position_options={%{enableHighAccuracy: false}}
//   <.map ... min_zoom={-2} /> (minZoom: -2 in the map's config)
//   <.zoom_range id="probe-zr" map_id="m" min={10.5}>
// Ids, map ids, tiles and data are the probe's own.
const CONFIGS = {
  debugMap: {id: "probe-map", debug: true, interactive: true, style: "https://demotiles.maplibre.org/style.json", zoom: 1, center: [0, 0], bearing: 0, pitch: 0, attributionControl: true},
  plainMap: {id: "probe-map-plain", interactive: true, style: "https://demotiles.maplibre.org/style.json", zoom: 1, center: [0, 0], bearing: 0, pitch: 0, attributionControl: true},
  tms: {id: "probe-tms", scheme: "tms", tiles: ["https://t/{z}/{x}/{y}.png"], volatile: false, mapId: "m"},
  xyz: {id: "probe-xyz", tiles: ["https://t/{z}/{x}/{y}.png"], volatile: false, mapId: "m"},
  both: {id: "probe-both", scheme: "xyz", tiles: ["https://t/{z}/{x}/{y}.png"], volatile: false, mapId: "m"},
  deck: {data: [], id: "probe-deck", mapId: "m", props: {id: "probe-deck", visible: true, pickable: false, opacity: 1.0, autoHighlight: false}, beforeId: "water", layerType: "ScatterplotLayer", updateTriggers: {}},
  geo: {id: "probe-geo", position: "top-right", mapId: "m", showAccuracyCircle: true, showUserHeading: true, showUserLocation: true, trackUserLocation: false},
  geoLow: {id: "probe-geo-low", position: "top-right", mapId: "m", showAccuracyCircle: true, showUserHeading: true, showUserLocation: true, trackUserLocation: false, positionOptions: {enableHighAccuracy: false}},
  zoomRange: {id: "probe-zr", max: null, min: 10.5, mapId: "m"}
}

// OpenFreeMap's styles warn about these on every load; they are not ours.
const BASEMAP_NOISE = [/Expected value to be of type number, but found null instead/, /^Image ".*" could not be loaded/,
  // SwiftShader's WebGL, in the headless browser.
  /^performance warning: READ-usage buffer was written/, /GPU stall due to ReadPixels/, /^\[\.WebGL-.*\]/]

// In every page: reads the map's drawing buffer right after MapLibre has drawn
// a frame (in its "render" event, before the frame is shown); counts the
// magenta pixels, and tells for each of `points` ([lng, lat]) whether the
// pixel under it is magenta.
const pixelHelpers = () => {
  const magenta = (r, g, b) => r > 150 && b > 150 && g < 110 && r - g > 80 && b - g > 80
  window.__frame = (map, points = []) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no frame in 15 s")), 15000)
    map.once("render", () => {
      clearTimeout(timer)
      const gl = map.painter.context.gl
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING)
      if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      const px = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
      if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound)
      let count = 0
      for (let i = 0; i < px.length; i += 4) if (magenta(px[i], px[i + 1], px[i + 2])) count++
      const ratio = w / map.getCanvas().clientWidth
      const at = points.map(ll => {
        const p = map.project(ll)
        const x = Math.round(p.x * ratio), y = h - 1 - Math.round(p.y * ratio)
        if (x < 0 || y < 0 || x >= w || y >= h) return null
        const i = (y * w + x) * 4
        return magenta(px[i], px[i + 1], px[i + 2])
      })
      resolve({count, at})
    })
    map.triggerRepaint()
  })
  // Every call of the browser's position API, with the options it was given.
  window.__positionCalls = []
  const geo = navigator.geolocation
  if (geo) {
    for (const name of ["getCurrentPosition", "watchPosition"]) {
      const original = geo[name].bind(geo)
      geo[name] = (ok, error, options) => { window.__positionCalls.push({name, options: options ? {...options} : options}); return original(ok, error, options) }
    }
  }
}

async function open(path, mapId, contextOptions = {}, {initScript, settleMap = true} = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, ...contextOptions})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = [], warnings = [], logs = [], sent = [], noise = {}
  page.on("console", m => {
    const text = m.text()
    const re = BASEMAP_NOISE.find(re => re.test(text))
    if (re) { noise[re.source] = (noise[re.source] || 0) + 1; return }
    if (m.type() === "error") errors.push(`console: ${text}`)
    if (m.type() === "warning") warnings.push(`warning: ${text}`)
    // The library's debug output: logger.debug is console.log.
    if (m.type() === "log" && text.startsWith("[MaplibreX")) logs.push(text)
  })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  if (process.env.LIVE) {
    page.on("console", m => { if (["error", "warning"].includes(m.type()) && !BASEMAP_NOISE.some(re => re.test(m.text()))) console.log(`  !! ${m.type()}: ${m.text().split("\n")[0].slice(0, 200)}`) })
  }
  // Every event the page pushes to its LiveViews, with its payload.
  page.on("websocket", ws => ws.on("framesent", f => {
    try {
      const [, , , kind, payload] = JSON.parse(f.payload)
      if (kind === "event") sent.push({t: Date.now(), event: payload.event, value: payload.value})
    } catch (_) {}
  }))
  await page.addInitScript(pixelHelpers)
  if (initScript) await page.addInitScript(initScript)
  const p = {page, context, errors, warnings, logs, sent, noise}
  if (path) {
    await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
    await page.waitForSelector(`#${mapId} canvas`, {timeout: 30000})
    await waitForMap(page, mapId)
    if (settleMap) await settle(page, mapId)
  }
  return p
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element, reached through its LiveView hook, or
// through window.__probes when the map is a probe's.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => {
    const probe = window.__probes && window.__probes[mapId]
    let map
    if (probe) map = probe._maplibrex.map
    else map = window.__liveMap(mapId)
    return new Function("map", "arg", body)(map, arg)
  }, [mapId, body, arg])

// Runs `body` with `hook`, the LiveView hook of element `id`.
const hookEval = (page, id, body, arg) =>
  page.evaluate(([id, body, arg]) => {
    return new Function("hook", "arg", body)(window.__liveHook(id), arg)
  }, [id, body, arg])

// Mounts library hook `hook` on an element of the probe's own, outside the
// LiveView, as LiveView would: `el` with a data-config (and `inner` HTML),
// pushEvent (recorded in window.__probePushes) and handleEvent.
const mountProbe = (page, hook, config, {inner = "", style = ""} = {}) => page.evaluate(async ([hook, config, inner, style]) => {
  const el = document.createElement("div")
  el.id = config.id
  el.dataset.config = JSON.stringify(config)
  el.innerHTML = inner
  if (style) el.style.cssText = style
  document.body.appendChild(el)
  window.__probePushes = window.__probePushes || []
  const ctx = {
    el, events: {},
    handleEvent(event, cb) { this.events[event] = cb },
    pushEvent(event, payload) { window.__probePushes.push({id: config.id, event, payload}); return Promise.resolve() },
    pushEventTo(_target, event, payload) { return this.pushEvent(event, payload) }
  }
  window.__probes = window.__probes || {}
  window.__probes[config.id] = ctx
  await window.liveSocket.hooks[hook].mounted.call(ctx)
  return true
}, [hook, config, inner, style])

// Gives probe `id` a new data-config, as a new render would, and calls its hook's updated().
const updateProbe = (page, hook, id, config) => page.evaluate(([hook, id, config]) => {
  const ctx = window.__probes[id]
  ctx.el.dataset.config = JSON.stringify(config)
  window.liveSocket.hooks[hook].updated.call(ctx)
  return true
}, [hook, id, config])

const destroyProbe = (page, hook, id) => page.evaluate(([hook, id]) => {
  const ctx = window.__probes[id]
  window.liveSocket.hooks[hook].destroyed.call(ctx)
  ctx.el.remove()
  delete window.__probes[id]
  return true
}, [hook, id])

const probeEval = (page, id, body, arg) => page.evaluate(([id, body, arg]) =>
  new Function("ctx", "arg", body)(window.__probes[id], arg), [id, body, arg])

async function settle(page, mapId, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const ok = await mapEval(page, mapId, "return map.isStyleLoaded() && !map.isMoving()").catch(() => false)
    if (ok) break
    await wait(250)
  }
  await wait(1500)
}

async function until(what, test, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await test().catch(() => false)) return; await wait(150) }
  throw new Error(`${what}: not after ${timeout} ms`)
}

const count = (sent, event, since = 0) => sent.filter(s => s.event === event && s.t >= since).length

function report(name, {errors, warnings, noise}) {
  console.log(`     ${name}: ${errors.length} console error(s), ${warnings.length} warning(s)`)
  for (const e of [...errors, ...warnings]) console.log(`       ${e.slice(0, 300)}`)
  const left = Object.entries(noise).map(([re, n]) => `${n} x /${re}/`)
  if (left.length) console.log(`       left out: ${left.join(", ")}`)
}

const checks = {}

// ---------------------------------------------------------------------------
// #10: <.deckgl_layer before_id> draws the layer under that MapLibre layer.
// The deck.gl scenario has no before_id: its own layer is taken off (the
// overlays of two hooks on one map would share deck.gl's instance), and a
// probe ScatterplotLayer of large magenta points, some at sea and some on
// land, is mounted with the config the component renders, on top, under the
// basemap's water, and under its background.
const SEA = [[-90, 25], [-93, 26.5], [-86, 25.5], [-70, 33], [-65, 30], [-72, 28], [-125, 30], [-128, 36], [-120, 26]]
const LAND = [[-100, 40], [-95, 38], [-105, 35], [-90, 40], [-85, 35], [-110, 42], [-98, 32], [-88, 43], [-80, 36]]

checks.deckgl = async () => {
  const mapId = "scenario-deckgl-map"
  const p = await open("/scenarios/deckgl", mapId)
  const {page} = p
  await until("the scenario's deck.gl layer loaded", async () => (await page.$eval("#assign-status", el => el.innerText.trim())) !== "loading", 30000).catch(() => {})
  const hook = await page.$eval("#scenario-deckgl-arcs", el => el.getAttribute("phx-hook"))
  await hookEval(page, "scenario-deckgl-arcs", "hook.destroyed(); return true")
  await mapEval(page, mapId, "map.jumpTo({center: [-97, 33], zoom: 3, pitch: 0, bearing: 0}); return true")
  await settle(page, mapId)
  const data = [...SEA, ...LAND].map((coordinates, i) => ({id: i, coordinates}))
  const props = {...CONFIGS.deck.props, getPosition: "coordinates", getRadius: 1, radiusMinPixels: 10, radiusMaxPixels: 10, getFillColor: [255, 0, 255]}
  const layer = (id, extra = {}) => ({...CONFIGS.deck, id, mapId, data, props: {...props, id, ...(extra.props || {})}, beforeId: extra.beforeId})
  const frame = () => mapEval(page, mapId, "return window.__frame(map, arg)", [...SEA, ...LAND])
  const order = () => mapEval(page, mapId, "return map.getLayersOrder()")
  const seen = f => ({sea: f.at.slice(0, SEA.length).filter(Boolean).length, land: f.at.slice(SEA.length).filter(Boolean).length})
  const mount = async (id, extra) => {
    await mountProbe(page, hook, layer(id, extra))
    await until(`${id} on the map`, async () => (await groups()).length > 0, 20000)
    await wait(1200)
  }
  // deck.gl's interleaved overlay draws its layers through MapLibre custom
  // layers, one per place: "deck-layer-group-last" on top, and
  // "deck-layer-group-before:<id>" under layer <id>.
  const groups = () => mapEval(page, mapId, "return map.getLayersOrder().filter(id => map.getLayer(id).type === 'custom')")
  const where = async () => {
    const o = await order(), g = await groups()
    const i = o.indexOf(g[0])
    return {group: g.length === 1 ? g[0] : g, index: i, above: o[i + 1] ?? null, of: o.length}
  }
  note(`hook ${hook}; layers of the style: first ${json((await order()).slice(0, 3))}; deck.gl's custom layers left ${json(await groups())}`)

  let top
  await step("deckgl (probe): without before_id the layer is the map's last, and every point is drawn", async () => {
    await mount("probe-deck-top")
    top = await frame()
    const at = await where()
    note(`${at.group}: layer ${at.index + 1} of ${at.of}; magenta ${top.count} px; points seen ${json(seen(top))} of ${SEA.length} at sea, ${LAND.length} on land`)
    expect(at.index === at.of - 1, json(at))
    expect(seen(top).sea === SEA.length && seen(top).land === LAND.length, json(seen(top)))
  })
  await page.screenshot({path: `${outDir}deckgl-top.png`})
  await destroyProbe(page, hook, "probe-deck-top")

  await step("deckgl (probe): before_id \"water\": the layer stands right under water; the points at sea are covered, those on land drawn", async () => {
    await mount("probe-deck-water", {beforeId: "water"})
    const f = await frame()
    const at = await where()
    note(`${at.group}: layer ${at.index + 1} of ${at.of}, under ${at.above}; magenta ${top.count} -> ${f.count} px; points seen ${json(seen(f))}`)
    expect(at.above === "water", json(at))
    expect(seen(f).sea === 0 && seen(f).land >= LAND.length - 2, json(seen(f)))
  })
  await page.screenshot({path: `${outDir}deckgl-under-water.png`})
  await destroyProbe(page, hook, "probe-deck-water")

  await step("deckgl (probe): before_id \"background\" (the style's first layer): first on the map, nothing of it drawn", async () => {
    const first = (await order())[0]
    await mount("probe-deck-bg", {beforeId: first})
    const f = await frame()
    const at = await where()
    note(`${at.group}: under ${at.above} (index ${at.index}); magenta ${f.count} px; points seen ${json(seen(f))}`)
    expect(at.index === 0 && at.above === first, json(at))
    expect(f.count === 0, `magenta ${f.count}`)
  })
  await destroyProbe(page, hook, "probe-deck-bg")

  await step("deckgl (probe): a beforeId in props still works; before_id wins over it", async () => {
    await mount("probe-deck-props", {props: {beforeId: "water"}})
    const inProps = await where()
    await destroyProbe(page, hook, "probe-deck-props")
    const first = (await order())[0]
    await mount("probe-deck-wins", {props: {beforeId: first}, beforeId: "water"})
    const wins = await where()
    await destroyProbe(page, hook, "probe-deck-wins")
    note(`props.beforeId water: under ${inProps.above}; props.beforeId ${first} and before_id water: under ${wins.above}`)
    expect(inProps.above === "water" && wins.above === "water", json({inProps, wins}))
  })

  await step("deckgl (probe, not claimed): a before_id changed after mount (updated())", async () => {
    await mount("probe-deck-move")
    await updateProbe(page, hook, "probe-deck-move", layer("probe-deck-move", {beforeId: "water"}))
    await wait(1500)
    const moved = await where()
    const f = await frame()
    note(`after an update to before_id water: ${json(moved.group)} under ${moved.above} (index ${moved.index} of ${moved.of}); points seen ${json(seen(f))} (informational)`)
    await destroyProbe(page, hook, "probe-deck-move")
  })
  report("deck.gl scenario", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// #21: debug output. A probe zoom range, mounted outside the LiveView,
// logs "[MaplibreX] ZoomRange ... initialized" when debug output is on.
const ZR_PAGE = "/components/zoom_range", ZR_MAP = "example-zoom-range-map"
let zrCount = 0
const logsOfMount = async p => {
  const before = p.logs.length
  const id = `probe-debug-zr-${++zrCount}`
  await mountProbe(p.page, "ZoomRangeHook", {...CONFIGS.zoomRange, id, mapId: ZR_MAP}, {inner: `<div id="${id}-content">x</div>`})
  await wait(400)
  return p.logs.slice(before)
}

checks.debug = async () => {
  const p = await open(ZR_PAGE, ZR_MAP)
  const {page} = p
  await step("debug: a page whose maps have no debug logs no [MaplibreX] line, at load and after", async () => {
    const config = await page.$eval(`#${ZR_MAP}`, el => JSON.parse(el.dataset.config))
    const html = await page.$eval(`#${ZR_MAP}`, el => el.hasAttribute("debug"))
    await page.click("#example-zoom-range-preset-between")
    await wait(800)
    const mounted = await logsOfMount(p)
    note(`data-config debug ${json(config.debug)}, debug HTML attribute ${html}; [MaplibreX] lines at load ${p.logs.length}, after a probe mount ${mounted.length}`)
    expect(!("debug" in config) && !html, json({debug: config.debug, html}))
    expect(p.logs.length === 0, json(p.logs.slice(0, 3)))
  })
  await step("debug (probe): debug true in the map's data-config after mount turns the output on, at once", async () => {
    await hookEval(page, ZR_MAP, "const c = JSON.parse(hook.el.dataset.config); c.debug = true; hook.el.dataset.config = JSON.stringify(c); hook.updated(); return true")
    const lines = await logsOfMount(p)
    note(`lines: ${json(lines.map(l => l.slice(0, 90)))}`)
    expect(lines.some(l => /ZoomRange "probe-debug-zr-\d+" initialized/.test(l)), json(lines))
  })
  await step("debug (probe): debug no longer in it turns the output off again", async () => {
    await hookEval(page, ZR_MAP, "const c = JSON.parse(hook.el.dataset.config); delete c.debug; hook.el.dataset.config = JSON.stringify(c); hook.updated(); return true")
    const lines = await logsOfMount(p)
    expect(lines.length === 0, json(lines))
  })
  await step("debug (probe): a map mounted with the config debug={true} logs its lifecycle, and the page's other components log too", async () => {
    const before = p.logs.length
    await mountProbe(page, "MapHook", {...CONFIGS.debugMap, id: "probe-debug-map", style: "https://tiles.openfreemap.org/styles/liberty"},
      {style: "position:fixed;left:0;bottom:0;width:320px;height:200px;z-index:1000"})
    await until("probe map loaded", async () => (await mapEval(page, "probe-debug-map", "return map.loaded() || map.isStyleLoaded()")), 30000)
    await wait(1000)
    const own = p.logs.slice(before)
    const others = await logsOfMount(p)
    note(`the map's own: ${json(own.map(l => l.slice(0, 80)))}; a zoom range mounted then: ${others.length} line(s)`)
    expect(own.some(l => /"probe-debug-map"/.test(l)), json(own))
    expect(others.length >= 1, "no line for the zoom range")
  })
  await step("debug (probe): that map removed, the output is off again", async () => {
    await page.evaluate(() => window.liveSocket.hooks.MapHook.destroyed.call(window.__probes["probe-debug-map"]))
    await wait(500)
    const lines = await logsOfMount(p)
    expect(lines.length === 0, json(lines))
  })
  report("zoom_range example, no debug flag", p)
  await p.context.close()

  // window.__MAPLIBREX_DEBUG__ before the bundle.
  const q = await open(ZR_PAGE, ZR_MAP, {}, {initScript: () => { window.__MAPLIBREX_DEBUG__ = true }})
  await step("debug: window.__MAPLIBREX_DEBUG__ set before the bundle logs from the start", async () => {
    note(`${q.logs.length} line(s) at load: ${json(q.logs.slice(0, 4).map(l => l.slice(0, 80)))}`)
    expect(q.logs.some(l => /ZoomRange "example-zoom-range" initialized/.test(l)), json(q.logs.slice(0, 6)))
  })
  await step("debug: a map without debug (mounted, and updated) does not switch the window flag's output off", async () => {
    const afterMount = await logsOfMount(q)
    await hookEval(q.page, ZR_MAP, "const c = JSON.parse(hook.el.dataset.config); c.debug = true; hook.el.dataset.config = JSON.stringify(c); hook.updated(); delete c.debug; hook.el.dataset.config = JSON.stringify(c); hook.updated(); return true")
    const afterOff = await logsOfMount(q)
    note(`a zoom range mounted after the map: ${afterMount.length} line(s); after debug on and off on the map: ${afterOff.length}`)
    expect(afterMount.length >= 1 && afterOff.length >= 1, json({afterMount, afterOff}))
  })
  await step("debug: live navigation to another example (a new map mounts without debug): still logging", async () => {
    const before = q.logs.length
    await q.page.click("#sidebar-item-map")
    await q.page.waitForSelector("#example-map canvas", {timeout: 30000})
    await waitForMap(q.page, "example-map")
    await settle(q.page, "example-map")
    const lines = q.logs.slice(before)
    note(`${lines.length} line(s), e.g. ${json(lines.slice(0, 3).map(l => l.slice(0, 80)))}`)
    expect(lines.some(l => /"example-map"/.test(l)), "no line about the new map")
  })
  report("with window.__MAPLIBREX_DEBUG__", q)
  await q.context.close()
}

// ---------------------------------------------------------------------------
// #24: tms={true} sends scheme "tms". Probe sources on the raster example's
// map, with tiles of the probe's own URL (answered in the browser with an
// empty PNG), each drawn by a raster layer; their tile requests compared.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")

checks.tms = async () => {
  const mapId = "example-raster-map"
  const p = await open("/components/raster_tile_source", mapId)
  const {page} = p
  const requests = []
  await page.route(`${base}/probe-tiles/**`, route => { requests.push(new URL(route.request().url()).pathname); route.fulfill({status: 200, contentType: "image/png", body: PNG}) })
  const gibs = []
  page.on("request", r => { if (r.url().includes("gibs.earthdata.nasa.gov")) gibs.push(r.url()) })
  await mapEval(page, mapId, "map.jumpTo({center: [10, 50], zoom: 4}); return true")
  await settle(page, mapId)
  const tiles = kind => [`${base}/probe-tiles/${kind}/{z}/{x}/{y}.png`]
  const add = async (config, kind) => {
    await mountProbe(page, "RasterTileSourceHook", {...config, mapId, tiles: tiles(kind)})
    await until(`${config.id} on the map`, async () => mapEval(page, mapId, "return !!map.getSource(arg)", config.id))
    await mapEval(page, mapId, "map.addLayer({id: arg + '-layer', type: 'raster', source: arg}); return true", config.id)
  }
  await add(CONFIGS.xyz, "xyz")
  await add(CONFIGS.tms, "tms")
  await add(CONFIGS.both, "both")
  await settle(page, mapId)
  const parse = kind => requests.filter(r => r.startsWith(`/probe-tiles/${kind}/`)).map(r => r.split("/").slice(3).map(n => parseInt(n, 10)))
  const key = ([z, x, y]) => `${z}/${x}/${y}`

  await step("tms (probe): the source of tms={true} has scheme \"tms\" on the map and no tms key; without it, \"xyz\"", async () => {
    const got = await mapEval(page, mapId, `return ["probe-xyz", "probe-tms", "probe-both"].map(id => {
      const s = map.getSource(id); const spec = s.serialize(); return {id, scheme: s.scheme, specScheme: spec.scheme ?? null, tms: "tms" in spec}})`)
    note(json(got))
    expect(got[0].scheme === "xyz" && got[1].scheme === "tms" && got[2].scheme === "xyz", json(got))
    expect(got.every(s => !s.tms), "a tms key on a source")
  })
  await step("tms (probe): the same tiles are requested with the TMS row (2^z - 1 - y) where XYZ asks for y", async () => {
    const xyz = parse("xyz"), tms = parse("tms"), both = parse("both")
    const flipped = new Set(xyz.map(([z, x, y]) => key([z, x, 2 ** z - 1 - y])))
    const tmsKeys = new Set(tms.map(key)), xyzKeys = new Set(xyz.map(key))
    const ex = xyz.find(([z, x, y]) => tmsKeys.has(key([z, x, 2 ** z - 1 - y])) && y !== 2 ** z - 1 - y)
    note(`${xyz.length} XYZ requests, ${tms.length} TMS, ${both.length} with scheme="xyz" too; e.g. XYZ /${key(ex)} is TMS /${ex && key([ex[0], ex[1], 2 ** ex[0] - 1 - ex[2]])}`)
    note(`XYZ ${json([...xyzKeys].sort().slice(0, 6))}; TMS ${json([...tmsKeys].sort().slice(0, 6))}`)
    expect(xyz.length > 0 && tms.length > 0, "no requests")
    expect(tmsKeys.size === flipped.size && [...tmsKeys].every(k => flipped.has(k)), "TMS rows are not the flipped XYZ rows")
    expect([...tmsKeys].some(k => !xyzKeys.has(k)), "the TMS source asked for the XYZ rows")
    expect(json([...new Set(both.map(key))].sort()) === json([...xyzKeys].sort()), "scheme=\"xyz\" did not win over tms")
  })
  for (const id of ["probe-xyz", "probe-tms", "probe-both"]) {
    await mapEval(page, mapId, "map.removeLayer(arg + '-layer'); return true", id)
    await destroyProbe(page, "RasterTileSourceHook", id)
  }

  // What tms={true} does to an XYZ server, the example's NASA GIBS: the same
  // tiles, with the TMS rows, drawn over the example's own.
  await mapEval(page, mapId, "map.jumpTo({center: [10, 30], zoom: 1.5}); return true")
  await settle(page, mapId)
  await page.screenshot({path: `${outDir}tms-gibs-xyz.png`})
  await step("tms (probe): tms={true} on the example's XYZ server (NASA GIBS) draws its tiles flipped (screenshot)", async () => {
    const own = await page.$eval("#example-raster-tiles", el => JSON.parse(el.dataset.config))
    const before = gibs.length
    await mountProbe(page, "RasterTileSourceHook", {...CONFIGS.tms, id: "probe-gibs-tms", mapId, tiles: own.tiles, tileSize: own.tileSize, maxzoom: own.maxzoom})
    await until("probe GIBS source", async () => mapEval(page, mapId, "return !!map.getSource('probe-gibs-tms')"))
    await mapEval(page, mapId, "map.addLayer({id: 'probe-gibs-tms-layer', type: 'raster', source: 'probe-gibs-tms'}); return true")
    await settle(page, mapId)
    const urls = gibs.slice(before).map(u => u.split("/").slice(-3).join("/"))
    note(`GIBS ({z}/{y}/{x}) requests of the tms source: ${json(urls.slice(0, 6))}`)
    expect(urls.length > 0, "no GIBS request")
  })
  await page.screenshot({path: `${outDir}tms-gibs-flipped.png`})
  report("raster_tile_source example", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// #59: a map without min_zoom has the minimum 0, as it always had (the owner
// kept it over MapLibre's -2, at which a globe is a few pixels wide);
// min_zoom={-2} gives -2. Where a visitor's zoom-out stops, on a mercator map
// and on the globe.
checks.minzoom = async () => {
  const pages = [["/components/navigation_control", "example-navigation-map"], ["/components/raster_tile_source", "example-raster-map"], ["/components/map", "example-map"]]
  for (const [path, mapId] of pages) {
    const p = await open(path, mapId)
    const {page} = p
    await step(`minzoom: ${mapId} (no min_zoom) has the minimum zoom 0 at mount`, async () => {
      const got = await mapEval(page, mapId, "return {min: map.getMinZoom(), max: map.getMaxZoom(), projection: map.getProjection && map.getProjection() ? map.getProjection().type : null, zoom: map.getZoom()}")
      const config = await page.$eval(`#${mapId}`, el => JSON.parse(el.dataset.config))
      note(`${json(got)}; data-config minZoom ${json(config.minZoom)}`)
      expect(got.min === 0 && config.minZoom === undefined, `min ${got.min}, data-config minZoom ${json(config.minZoom)}`)
    })

    // MapLibre's mercator keeps the world at least as tall as the canvas:
    // its zoom stops at log2(canvas height / 512) when that is above the
    // minimum. Its globe applies the minimum to the zoom at the equator: at
    // latitude `lat` the zoom stops log2(1 / cos(lat)) below it.
    const mercatorStop = async min => Math.max(min, Math.log2((await mapEval(page, mapId, "return map.getCanvas().clientHeight")) / 512))
    const globeStop = (min, lat) => min - Math.log2(1 / Math.cos(lat * Math.PI / 180))
    // Presses `selector` until the zoom stops changing, or the button is disabled.
    const pressOut = async (selector, shots = {}) => {
      const zooms = []
      for (let i = 0; i < 20; i++) {
        if (await page.$eval(selector, b => b.disabled).catch(() => false)) break
        await page.click(selector)
        await wait(800)
        const z = await mapEval(page, mapId, "return +map.getZoom().toFixed(3)")
        if (zooms.length && near(z, zooms.at(-1), 0.001)) break
        zooms.push(z)
      }
      await settle(page, mapId)
      return zooms
    }
    if (mapId === "example-navigation-map") {
      await step("minzoom: a visitor pressing the zoom-out button from zoom 3 stops at 0 (or where the world fills the canvas height, if higher); the button is then disabled (screenshots)", async () => {
        await mapEval(page, mapId, "map.jumpTo({zoom: 3}); return true")
        await settle(page, mapId)
        await page.screenshot({path: `${outDir}minzoom-mercator-3.png`})
        const zooms = await pressOut(`#${mapId} .maplibregl-ctrl-zoom-out`)
        await page.screenshot({path: `${outDir}minzoom-mercator-stop.png`})
        const end = await mapEval(page, mapId, "return {zoom: map.getZoom(), min: map.getMinZoom(), pitch: map.getPitch(), height: map.getCanvas().clientHeight}")
        const disabled = await page.$eval(`#${mapId} .maplibregl-ctrl-zoom-out`, b => b.disabled)
        const stop = await mercatorStop(0)
        note(`from 3, zoom after each press ${json(zooms)}; at the end ${json(end)}; MapLibre's stop for this canvas ${stop.toFixed(3)}; zoom-out button disabled ${disabled}`)
        expect(end.min === 0 && near(end.zoom, stop) && end.zoom >= 0, json(end))
        expect(stop > 0 || disabled, "the zoom-out button is still enabled at the minimum")
      })
      await step("minzoom: the mouse wheel, flat (pitch 0), stops at the same place (screenshot)", async () => {
        await mapEval(page, mapId, "map.jumpTo({zoom: 3, pitch: 0, bearing: 0}); return true")
        await wait(600)
        const box = await page.$eval(`#${mapId}`, el => { const r = el.getBoundingClientRect(); return {x: r.x + r.width / 2, y: r.y + r.height / 2} })
        await page.mouse.move(box.x, box.y)
        for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 600); await wait(250) }
        await settle(page, mapId)
        const z = await mapEval(page, mapId, "return map.getZoom()")
        await page.screenshot({path: `${outDir}minzoom-mercator-stop-flat.png`})
        note(`zoom ${z.toFixed(3)}`)
        expect(near(z, await mercatorStop(0)), `zoom ${z}`)
      })
    }
    if (mapId === "example-raster-map") {
      await step("minzoom: the raster example (blank style), asked for -2, stops at 0 (or where the world fills the canvas height, if higher) (screenshot)", async () => {
        await mapEval(page, mapId, "map.jumpTo({zoom: -2}); return true")
        await settle(page, mapId)
        await page.screenshot({path: `${outDir}minzoom-raster-stop.png`})
        const z = await mapEval(page, mapId, "return map.getZoom()")
        note(`zoom ${z.toFixed(3)}`)
        expect(near(z, await mercatorStop(0)), `zoom ${z}`)
      })
    }
    if (mapId === "example-map") {
      await step("minzoom: the globe (map example), zoom_out pressed until it stops: below 0 off the equator, by MapLibre's latitude rule; readout and zoom slider (screenshots)", async () => {
        const zooms = await pressOut("#example-zoom-out")
        await page.screenshot({path: `${outDir}minzoom-globe-stop.png`})
        const end = await mapEval(page, mapId, "return {zoom: map.getZoom(), lat: map.getCenter().lat, size: map.getCanvas().clientWidth + 'x' + map.getCanvas().clientHeight}")
        const readout = await page.$eval("#assign-zoom", el => el.innerText.trim())
        const slider = await page.$eval("#example-camera input[name=zoom]", el => ({value: el.value, min: el.min}))
        const stop = globeStop(0, end.lat)
        note(`zoom after each press ${json(zooms)}; at the end ${json(end)}; MapLibre's stop at this latitude for the minimum 0: ${stop.toFixed(3)} (for min_zoom={-2}: ${globeStop(-2, end.lat).toFixed(3)}); readout zoom ${readout}; zoom slider ${json(slider)}`)
        expect(near(end.zoom, stop) && end.zoom < 0, json(end))
      })
    }
    report(mapId, p)
    await p.context.close()
  }

  // The minimum after mount: a probe map, mounted with the config of a map
  // without min_zoom, given min_zoom 3, none again, then -2; and one mounted
  // with min_zoom={-2}.
  const p = await open("/components/navigation_control", "example-navigation-map")
  const {page} = p
  await step("minzoom (probe): a map without min_zoom: 0 at mount; min_zoom 3 after mount: 3, and zoomed into it; none again: 0; min_zoom -2 after mount: -2", async () => {
    const config = {...CONFIGS.plainMap, id: "probe-minzoom-map", style: "https://tiles.openfreemap.org/styles/liberty"}
    await mountProbe(page, "MapHook", config, {style: "position:fixed;left:0;bottom:0;width:320px;height:200px;z-index:1000"})
    await until("probe map", async () => mapEval(page, "probe-minzoom-map", "return map.isStyleLoaded()"), 30000)
    const atMount = await mapEval(page, "probe-minzoom-map", "return [map.getMinZoom(), map.getZoom()]")
    await updateProbe(page, "MapHook", "probe-minzoom-map", {...config, minZoom: 3})
    await wait(800)
    const set = await mapEval(page, "probe-minzoom-map", "return [map.getMinZoom(), map.getZoom()]")
    await updateProbe(page, "MapHook", "probe-minzoom-map", config)
    await wait(800)
    const removed = await mapEval(page, "probe-minzoom-map", "return [map.getMinZoom(), map.getZoom()]")
    await updateProbe(page, "MapHook", "probe-minzoom-map", {...config, minZoom: -2})
    await wait(800)
    const minus2 = await mapEval(page, "probe-minzoom-map", "return [map.getMinZoom(), map.getZoom()]")
    note(`[min, zoom] at mount ${json(atMount)}, with min_zoom 3 ${json(set)}, without it again ${json(removed)}, with min_zoom -2 ${json(minus2)}`)
    expect(atMount[0] === 0 && set[0] === 3 && set[1] >= 3 && removed[0] === 0 && minus2[0] === -2, json({atMount, set, removed, minus2}))
    await destroyProbe(page, "MapHook", "probe-minzoom-map")
  })
  await step("minzoom (probe): a map mounted with min_zoom={-2} has the minimum -2 at mount, and zooms out to it", async () => {
    const config = {...CONFIGS.plainMap, id: "probe-minzoom-2-map", style: "https://tiles.openfreemap.org/styles/liberty", minZoom: -2}
    await mountProbe(page, "MapHook", config, {style: "position:fixed;left:0;bottom:0;width:320px;height:200px;z-index:1000"})
    await until("probe map", async () => mapEval(page, "probe-minzoom-2-map", "return map.isStyleLoaded()"), 30000)
    const min = await mapEval(page, "probe-minzoom-2-map", "return map.getMinZoom()")
    // A 200 px tall mercator map shows the whole world's height from log2(200 / 512) = -1.36.
    await mapEval(page, "probe-minzoom-2-map", "map.jumpTo({zoom: -2}); return true")
    await wait(800)
    const z = await mapEval(page, "probe-minzoom-2-map", "return map.getZoom()")
    note(`min ${min}; asked for -2: zoom ${z.toFixed(3)} (the world fills 200 px at ${Math.log2(200 / 512).toFixed(3)})`)
    expect(min === -2 && z < 0 && near(z, Math.max(-2, Math.log2(200 / 512))), json({min, z}))
    await destroyProbe(page, "MapHook", "probe-minzoom-2-map")
  })
  report("min_zoom probe", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// #61: the camera commands under reduced motion. Each command is timed by
// the map's movestart and moveend; its move events are counted, with how
// many of them put the camera (centre and zoom) somewhere between where it
// started and where it ended; its map:moved pushes are counted.
const record = (page, mapId) => mapEval(page, mapId, `
  const camera = () => [...map.getCenter().toArray(), map.getZoom()]
  const apart = (a, b) => a.some((v, i) => Math.abs(v - b[i]) > 1e-6)
  const r = {moves: 0, between: 0, start: null, end: null}
  const from = camera(), seen = []
  window.__rec = r
  const mv = () => { r.moves++; seen.push(camera()) }
  const ms = () => { if (r.start === null) r.start = performance.now() }
  const me = () => {
    r.end = performance.now()
    const to = camera()
    r.between = seen.filter(c => apart(c, from) && apart(c, to)).length
    map.off("move", mv); map.off("movestart", ms); map.off("moveend", me)
  }
  map.on("move", mv); map.on("movestart", ms); map.on("moveend", me)
  return true`)
async function timed(p, mapId, label, action) {
  await settle(p.page, mapId)
  await record(p.page, mapId)
  const t0 = Date.now()
  await action()
  await until(`${label}: moveend`, async () => (await p.page.evaluate(() => window.__rec.end)) !== null, 15000)
  await wait(1500)
  const r = await p.page.evaluate(() => window.__rec)
  return {ms: Math.round(r.end - r.start), moves: r.moves, between: r.between, moved: count(p.sent, "map:moved", t0)}
}
const dispatchOn = (page, mapId, event, detail) => page.evaluate(([mapId, event, detail]) => {
  document.getElementById(mapId).dispatchEvent(new CustomEvent(event, {detail, bubbles: true}))
  return true
}, [mapId, event, detail])
const serverPush = (page, event, detail) => page.evaluate(([event, detail]) => {
  window.dispatchEvent(new CustomEvent(`phx:${event}`, {detail}))
  return true
}, [event, detail])

// Samples the zoom of map `mapId` from the moment its hook has a map, for `ms`.
async function sampleOpening(p, path, mapId, ms = 9000) {
  await p.page.goto(base + path, {waitUntil: "commit"})
  const samples = []
  const end = Date.now() + ms
  while (Date.now() < end) {
    const z = await mapEval(p.page, mapId, "return map.getZoom()").catch(() => null)
    if (z !== null) samples.push(+z.toFixed(2))
    await wait(100)
  }
  return samples
}

checks.motion = async () => {
  const mapId = "example-map"
  const MADRID = [-3.7038, 40.4168]
  for (const reduce of [true, false]) {
    const tag = reduce ? "reduced motion" : "no preference"
    const p = await open(null, mapId, {reducedMotion: reduce ? "reduce" : "no-preference"})
    const {page} = p
    await step(`motion (${tag}): the opening flight ${reduce ? "is skipped: the map opens at zoom 11" : "flies from 1.5 to 11"}`, async () => {
      const samples = await sampleOpening(p, "/components/map", mapId)
      const between = samples.filter(z => z > 1.6 && z < 10.9)
      const media = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches)
      note(`prefers-reduced-motion: reduce ${media}; ${samples.length} samples, first ${json(samples.slice(0, 3))}, last ${samples.at(-1)}, ${between.length} between 1.6 and 10.9; map:moved ${count(p.sent, "map:moved")}`)
      expect(media === reduce, `media ${media}`)
      expect(near(samples.at(-1), 11), `ends at ${samples.at(-1)}`)
      if (reduce) expect(between.length === 0 && samples.every(z => near(z, 11)), json(samples.slice(0, 10)))
      else expect(between.length >= 5, json(samples.slice(0, 30)))
    })
    await settle(page, mapId)
    // An animation takes its duration (MapLibre ends it on the first frame
    // past it) and draws the camera on its way, at more than one place
    // between start and end, however few frames the machine draws in that
    // time; a jump ends at once, in one move event, and draws none between.
    const animates = (r, expected) => r.ms > expected * 0.6 && r.between >= 2
    const jumps = r => r.ms < 100 && r.moves <= 2 && r.between === 0
    const cases = [
      ["fly_to/4 JS command (the example's button, duration 2000)", 2000, false, async () => {
        await page.click("#example-place-nairobi")
        await settle(page, mapId)
        return () => page.click("#example-fly-home")
      }],
      ["fly_to/4 JS command with essential: true (probe)", 2000, true, async () =>
        () => dispatchOn(page, mapId, "maplibrex:fly_to", {center: [-58.3816, -34.6037], zoom: 9, duration: 2000, essential: true})],
      ["fit_bounds/3 JS command (probe)", 1000, false, async () =>
        () => dispatchOn(page, mapId, "maplibrex:fit_bounds", {bounds: [[-4.0, 40.2], [-3.4, 40.6]], padding: 50, duration: 1000})],
      ["fit_bounds/3 JS command with essential: true (probe)", 1000, true, async () =>
        () => dispatchOn(page, mapId, "maplibrex:fit_bounds", {bounds: [[36.6, -1.45], [37.0, -1.15]], padding: 50, duration: 1000, essential: true})],
      ["server-pushed map:fly_to (probe)", 2000, false, async () =>
        () => serverPush(page, "map:fly_to", {id: mapId, center: MADRID, zoom: 8, duration: 2000})],
      ["server-pushed map:fly_to with essential: true (probe)", 2000, true, async () =>
        () => serverPush(page, "map:fly_to", {id: mapId, center: [-58.3816, -34.6037], zoom: 8, duration: 2000, essential: true})],
      ["server-pushed map:fit_bounds (probe)", 1000, false, async () =>
        () => serverPush(page, "map:fit_bounds", {id: mapId, bounds: [[-4.0, 40.2], [-3.4, 40.6]], duration: 1000})],
      ["server-pushed map:fit_bounds with essential: true (probe)", 1000, true, async () =>
        () => serverPush(page, "map:fit_bounds", {id: mapId, bounds: [[36.6, -1.45], [37.0, -1.15]], duration: 1000, essential: true})]
    ]
    for (const [label, duration, essential, prepare] of cases) {
      const shouldAnimate = !reduce || essential
      await step(`motion (${tag}): ${label} ${shouldAnimate ? "animates" : "jumps"}, and pushes one map:moved`, async () => {
        const action = await prepare()
        const r = await timed(p, mapId, label, action)
        note(`${r.ms} ms, ${r.moves} move events, ${r.between} of them between start and end, ${r.moved} map:moved`)
        expect(shouldAnimate ? animates(r, duration) : jumps(r), json(r))
        expect(r.moved === 1, `map:moved ${r.moved}`)
      })
    }
    report(`map example, ${tag}`, p)
    await p.context.close()
  }
}

// ---------------------------------------------------------------------------
// #76: geolocate_control fills in MapLibre's defaults for options not given,
// and asks for high accuracy unless position_options turns it off (the
// owner kept enableHighAccuracy: true, with MapLibre's maximumAge 0 and
// timeout 6000). A probe control, mounted with the config of a control
// without options, on the example's map, besides the example's own
// (fit_bounds_options maxZoom 14).
checks.geolocate = async () => {
  const mapId = "example-geolocate-map"
  const MADRID = {latitude: 40.4168, longitude: -3.7038, accuracy: 30}
  const p = await open("/components/geolocate_control", mapId, {permissions: ["geolocation"], geolocation: MADRID})
  const {page} = p
  const options = expr => page.evaluate(expr)
  const probeOptions = () => probeEval(page, "probe-geo", "const o = ctx._maplibrex_control.control.options; return {fitBoundsOptions: o.fitBoundsOptions, positionOptions: o.positionOptions}")
  // The library's position options: MapLibre's, with high accuracy on.
  const DEFAULT_POSITION = {enableHighAccuracy: true, maximumAge: 0, timeout: 6000}
  const sorted = o => o && Object.fromEntries(Object.entries(o).sort())

  await step("geolocate: the example's control (fit_bounds_options maxZoom 14, no position_options): its fit options, the default position options (high accuracy)", async () => {
    const config = await page.$eval("#example-geolocate", el => JSON.parse(el.dataset.config))
    const o = await hookEval(page, "example-geolocate", "const o = hook._maplibrex_control.control.options; return {fitBoundsOptions: o.fitBoundsOptions, positionOptions: o.positionOptions}")
    note(`data-config fitBoundsOptions ${json(config.fitBoundsOptions)}, positionOptions ${json(config.positionOptions)}; control ${json(o)}`)
    expect(json(o.fitBoundsOptions) === json({maxZoom: 14}), json(o.fitBoundsOptions))
    expect(json(sorted(o.positionOptions)) === json(DEFAULT_POSITION), json(o.positionOptions))
  })

  const probeConfig = extra => ({...CONFIGS.geo, mapId, position: "top-left", ...extra})
  await step("geolocate (probe): a control without options has fitBoundsOptions {maxZoom: 15} and the default position options (high accuracy)", async () => {
    await mountProbe(page, "GeolocateControlHook", probeConfig())
    await until("probe control", async () => probeEval(page, "probe-geo", "return !!(ctx._maplibrex_control && ctx._maplibrex_control.control)"))
    await probeEval(page, "probe-geo", "ctx._maplibrex_control.control.__probe = 'first'; return true")
    const o = await probeOptions()
    note(json(o))
    expect(json(o.fitBoundsOptions) === json({maxZoom: 15}), json(o.fitBoundsOptions))
    expect(json(sorted(o.positionOptions)) === json(DEFAULT_POSITION), json(o.positionOptions))
  })

  const button = `#${mapId} .maplibregl-ctrl-top-left .maplibregl-ctrl-geolocate`
  const locate = async label => {
    await mapEval(page, mapId, "map.jumpTo({center: [0, 25], zoom: 2}); return true")
    await wait(800)
    const calls = (await options(() => window.__positionCalls.length))
    const rec = mapEval(page, mapId, `return new Promise(resolve => { let max = map.getZoom()
      const z = () => { max = Math.max(max, map.getZoom()) }
      map.on("zoom", z)
      map.once("moveend", () => setTimeout(() => { map.off("zoom", z); resolve({max, zoom: map.getZoom(), center: map.getCenter().toArray()}) }, 300)) })`)
    await page.waitForSelector(`${button}:not([disabled])`, {timeout: 15000})
    await page.click(button)
    const r = await rec
    const call = (await options(() => window.__positionCalls)).slice(calls)
    note(`${label}: zoom ${r.zoom.toFixed(3)} (at most ${r.max.toFixed(3)}), centre ${json(r.center.map(n => +n.toFixed(4)))}; position request ${json(call)}`)
    return {...r, call}
  }
  await step("geolocate (probe): with the emulated position, the probe control stops the camera at zoom 15 or below, and asks with high accuracy", async () => {
    const r = await locate("no options")
    expect(r.max <= 15.0001 && r.zoom > 13, json(r))
    expect(r.call.length === 1 && json(sorted(r.call[0].options)) === json(DEFAULT_POSITION), json(r.call))
  })
  await page.screenshot({path: `${outDir}geolocate-probe-zoom15.png`})
  await step("geolocate (probe): position_options %{enableHighAccuracy: false} after mount turns high accuracy off: merged, on the same control, and asked for", async () => {
    await updateProbe(page, "GeolocateControlHook", "probe-geo", probeConfig({positionOptions: CONFIGS.geoLow.positionOptions}))
    await wait(500)
    const o = await probeOptions()
    const same = await probeEval(page, "probe-geo", "return ctx._maplibrex_control.control.__probe")
    const r = await locate("enableHighAccuracy false")
    note(`control ${json(o)}, same control ${same === "first"}`)
    expect(same === "first", "a new control")
    expect(json(sorted(o.positionOptions)) === json({...DEFAULT_POSITION, enableHighAccuracy: false}), json(o.positionOptions))
    expect(r.call.length === 1 && json(sorted(r.call[0].options)) === json({...DEFAULT_POSITION, enableHighAccuracy: false}), json(r.call))
  })
  await step("geolocate (probe): fit_bounds_options %{maxZoom: 12} after mount stops at 12; none again: 15; position_options none again: the defaults, high accuracy back on", async () => {
    await updateProbe(page, "GeolocateControlHook", "probe-geo", probeConfig({fitBoundsOptions: {maxZoom: 12}}))
    await wait(500)
    const twelve = await locate("maxZoom 12")
    await updateProbe(page, "GeolocateControlHook", "probe-geo", probeConfig())
    await wait(500)
    const o = await probeOptions()
    const same = await probeEval(page, "probe-geo", "return ctx._maplibrex_control.control.__probe")
    const back = await locate("none again")
    note(`control ${json(o)}, same control ${same === "first"}`)
    expect(twelve.max <= 12.0001 && twelve.zoom > 11, json(twelve))
    expect(json(o.fitBoundsOptions) === json({maxZoom: 15}) && json(sorted(o.positionOptions)) === json(DEFAULT_POSITION), json(o))
    expect(back.max <= 15.0001 && back.zoom > 13 && same === "first", json(back))
    expect(back.call.length === 1 && json(sorted(back.call[0].options)) === json(DEFAULT_POSITION), json(back.call))
  })
  await destroyProbe(page, "GeolocateControlHook", "probe-geo")
  await step("geolocate: the example's own control stops at its maxZoom 14", async () => {
    await mapEval(page, mapId, "map.jumpTo({center: [0, 25], zoom: 2}); return true")
    await wait(800)
    const rec = mapEval(page, mapId, `return new Promise(resolve => { let max = map.getZoom()
      const z = () => { max = Math.max(max, map.getZoom()) }
      map.on("zoom", z)
      map.once("moveend", () => setTimeout(() => { map.off("zoom", z); resolve({max, zoom: map.getZoom()}) }, 300)) })`)
    await page.click(`#${mapId} .maplibregl-ctrl-geolocate`)
    const r = await rec
    await wait(1500)
    note(`zoom ${r.zoom.toFixed(3)} (at most ${r.max.toFixed(3)}); status ${await page.$eval("#assign-status", el => el.innerText.trim())}`)
    expect(r.max <= 14.0001 && r.zoom > 12, json(r))
  })
  report("geolocate_control example", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// #77: a zoom range with min={10.5}: a probe zoom range, mounted with the
// config the component renders for it, on the zoom_range example's map.
checks.zoomrange = async () => {
  const p = await open(ZR_PAGE, ZR_MAP)
  const {page} = p
  const id = "probe-zr"
  await mountProbe(page, "ZoomRangeHook", {...CONFIGS.zoomRange, mapId: ZR_MAP}, {inner: `<div id="${id}-content">shown</div>`})
  const shown = () => page.$eval(`#${id}-content`, el => el.style.display !== "none")
  const at = async z => { await mapEval(page, ZR_MAP, "map.jumpTo({zoom: arg}); return true", z); await wait(300); return shown() }
  await step("zoom_range (probe): min 10.5 hides its content at 10, 10.4 and 10.49, shows it at 10.5, 10.51 and 12", async () => {
    const got = {}
    for (const z of [10, 10.4, 10.49, 10.5, 10.51, 12, 10.45]) got[z] = await at(z)
    note(json(got))
    expect(!got[10] && !got[10.4] && !got[10.49] && got[10.5] && got[10.51] && got[12] && !got[10.45], json(got))
  })
  await step("zoom_range (probe): after an update to max 10.75 (no min): shown at 10.7 and 10.75, hidden at 10.8", async () => {
    await updateProbe(page, "ZoomRangeHook", id, {...CONFIGS.zoomRange, mapId: ZR_MAP, min: null, max: 10.75})
    const got = {}
    for (const z of [10.7, 10.75, 10.8]) got[z] = await at(z)
    note(json(got))
    expect(got[10.7] && got[10.75] && !got[10.8], json(got))
  })
  await destroyProbe(page, "ZoomRangeHook", id)
  report("zoom_range example", p)
  await p.context.close()
}

await runChecks(checks)
await finish(browser)
