// #82 regression check: a map element removed and added again under the same
// DOM id ends up with the sources, layers, markers, popups, controls and
// terrain of the components that outlive it, on the new map.
//
// Two ways LiveView re-creates a map, both driven by LiveView itself:
//
// 1. Two patches (`:if` off, then on): the replay button of the map example
//    takes `<.map :if={@mounted}>` out and puts it back. Its own markers are
//    nested in it and go with it, so components that outlive the map are
//    mounted here by the script (probe hooks outside the LiveView), as the
//    other review scripts do.
// 2. One patch replacing the element: the map element's id is changed in the
//    page, then a server render (the theme switch) makes LiveView discard it
//    and add a new element with the original id in the same patch, the
//    example's own sibling components staying mounted. LiveView mounts the
//    new map before it destroys the old one.
//
// After each re-creation, a component mounted later must reach the new map
// (the registry holds it).
//   node test/browser/checks/map-recreate.mjs
import {base as BASE, launchBrowser, check as report, wait, waitForMap, json, finish} from "../support/harness.mjs"
const browser = await launchBrowser()

const context = await browser.newContext({viewport: {width: 1440, height: 900}})
// Page helpers: the map a map element's hook holds, and what is on it.
await context.addInitScript(() => {
  window.__mapOf = id => {
    const el = document.getElementById(id)
    if (!el || !window.liveSocket) return null
    let view
    window.liveSocket.owner(el, v => { view = v })
    return view?.getHook(el)?._maplibrex?.map ?? null
  }
  window.__snapshot = (id, expect) => {
    const map = window.__mapOf(id)
    if (!map) return null
    const c = map.getContainer()
    return {
      loaded: map.isStyleLoaded(),
      sources: (expect.sources || []).filter(s => !!map.getSource(s)),
      layers: (expect.layers || []).filter(l => !!map.getLayer(l)),
      markers: c.querySelectorAll(".maplibregl-marker").length,
      controls: (expect.controls || []).filter(sel => !!c.querySelector(sel)),
      terrain: map.getTerrain()?.source ?? null,
      popups: c.querySelectorAll(".maplibregl-popup").length,
      popupContent: (expect.popupContent || []).filter(sel => !!c.querySelector(`.maplibregl-popup ${sel}`))
    }
  }
  // Mount a hook on an element outside every LiveView, as a component that outlives the map.
  window.__probes = []
  window.__probe = (hook, config) => {
    let box = document.getElementById("probes")
    if (!box) {
      box = document.createElement("div")
      box.id = "probes"
      box.hidden = true
      document.body.appendChild(box)
    }
    const el = document.createElement("div")
    el.id = `probe-${config.id || hook}-${window.__probes.length}`
    el.dataset.config = JSON.stringify(config)
    box.appendChild(el)
    const ctx = {el, liveSocket: window.liveSocket, handleEvent() {}, pushEvent() { return Promise.resolve() }}
    window.liveSocket.hooks[hook].mounted.call(ctx)
    window.__probes.push({hook, ctx})
    return el.id
  }
  window.__unprobe = () => {
    for (const {hook, ctx} of window.__probes.splice(0)) window.liveSocket.hooks[hook].destroyed.call(ctx)
  }
})

const page = await context.newPage()
const thrown = []
page.on("pageerror", e => thrown.push(e.message))
const until = async (test, t = 20000) => {
  const end = Date.now() + t
  while (Date.now() < end) {
    if (await test()) return true
    await wait(150)
  }
  return false
}
const snapshot = (id, expect) => page.evaluate(([id, expect]) => window.__snapshot(id, expect), [id, expect])
const markOld = id => page.evaluate(id => { window.__old = window.__mapOf(id); return !!window.__old }, id)
const newMapReady = id => page.evaluate(id => {
  const map = window.__mapOf(id)
  return !!map && map !== window.__old && map.isStyleLoaded()
}, id)
const settled = id => page.evaluate(id => { const m = window.__mapOf(id); return !!m && m.isStyleLoaded() && !m.isMoving() }, id)

// Compare what is on the new map with what was on the first one.
function compare(label, before, after, expect) {
  if (!after) return report(false, `${label}: a new map is there`, "no map under the id")
  for (const s of expect.sources || []) report(after.sources.includes(s), `${label}: source "${s}" on the new map`)
  for (const l of expect.layers || []) report(after.layers.includes(l), `${label}: layer "${l}" on the new map`)
  if (expect.markers) report(after.markers === before.markers, `${label}: ${before.markers} marker(s) on the new map`, `found ${after.markers}`)
  for (const sel of expect.controls || []) report(after.controls.includes(sel), `${label}: control ${sel} on the new map`)
  if (expect.terrain) report(after.terrain === expect.terrain, `${label}: terrain "${expect.terrain}" on the new map`, `terrain ${json(after.terrain)}`)
  if (expect.popups) report(after.popups === before.popups, `${label}: ${before.popups} open popup(s) on the new map`, `found ${after.popups}`)
  for (const sel of expect.popupContent || []) report(after.popupContent.includes(sel), `${label}: popup content ${sel} on the new map`)
}

// A component mounted after the re-creation reaches the new map.
async function lateComponent(label, mapId) {
  await page.evaluate(mapId => window.__probe("BackgroundLayerHook", {id: "probe-late", mapId, paint: {"background-color": "rgba(0,0,0,0)"}}), mapId)
  const reached = await until(() => page.evaluate(mapId => !!window.__mapOf(mapId)?.getLayer("probe-late"), mapId), 5000)
  report(reached, `${label}: a component mounted afterwards reaches the new map`)
}

// 1. Two patches: <.map :if> off and on (the replay button), components outliving it mounted by the script.
{
  const label = "map :if off and on"
  const mapId = "example-map"
  await page.goto(`${BASE}/components/map`, {waitUntil: "networkidle"})
  await page.waitForSelector(`#${mapId} canvas`)
  await waitForMap(page, mapId)
  await until(() => settled(mapId), 30000)
  await wait(4000)
  await until(() => settled(mapId), 15000)
  const lngLat = await page.evaluate(id => window.__mapOf(id).getCenter().toArray(), mapId)
  await page.evaluate(([mapId, lngLat]) => {
    window.__probe("GeoJSONLayerHook", {
      id: "probe-points", mapId,
      source: {type: "geojson", data: {type: "FeatureCollection", features: [{type: "Feature", properties: {}, geometry: {type: "Point", coordinates: lngLat}}]}},
      layer: {id: "probe-points", type: "circle", source: "probe-points-source", paint: {"circle-radius": 8, "circle-color": "#e11d48"}}
    })
    window.__probe("MarkerHook", {id: "probe-marker", mapId, lngLat, popup: {text: "probe popup"}})
    window.__probe("NavigationControlHook", {id: "probe-nav", mapId, position: "top-left"})
    window.__probe("RasterDEMSourceHook", {id: "probe-dem", mapId, url: "https://tiles.mapterhorn.com/tilejson.json"})
    window.__probe("TerrainHook", {mapId, sourceId: "probe-dem", exaggeration: 1.2})
  }, [mapId, lngLat])
  const expect = {
    sources: ["probe-points-source", "probe-dem"],
    layers: ["probe-points"],
    markers: true,
    controls: [".maplibregl-ctrl-top-left .maplibregl-ctrl-zoom-in"],
    terrain: "probe-dem"
  }
  await until(async () => (await snapshot(mapId, expect))?.terrain === "probe-dem", 15000)
  const before = await snapshot(mapId, expect)
  const baseline = before && before.sources.length === 2 && before.layers.length === 1 && before.markers >= 1 &&
    before.controls.length === 1 && before.terrain === "probe-dem"
  report(baseline, `${label}: baseline, every probe on the first map`, json(before))
  await markOld(mapId)
  await page.click("#example-fly-replay")
  const remounted = await until(() => newMapReady(mapId), 30000)
  report(remounted, `${label}: LiveView mounted a new map`)
  await wait(5000)
  await until(async () => (await snapshot(mapId, expect))?.terrain === "probe-dem", 10000)
  const after = await snapshot(mapId, expect)
  compare(label, before, after, expect)
  // The probe marker's popup opens on the new map. The probe's element is
  // found through its hook: on the new map it is not the last marker, as it
  // comes back as soon as the map registers, before LiveView mounts the
  // example's own markers.
  const popupOpens = await page.evaluate(mapId => {
    const map = window.__mapOf(mapId)
    const probe = window.__probes.find(p => p.hook === "MarkerHook")
    const marker = probe?.ctx._maplibrex_marker?.marker.getElement()
    if (!marker || !map.getContainer().contains(marker)) return {onNewMap: false}
    marker.click()
    const open = [...map.getContainer().querySelectorAll(".maplibregl-popup")].some(p => p.textContent.includes("probe popup"))
    return {onNewMap: true, open}
  }, mapId)
  report(popupOpens.onNewMap && popupOpens.open, `${label}: the probe marker's popup opens on the new map`, JSON.stringify(popupOpens))
  await lateComponent(label, mapId)
  await page.evaluate(() => window.__unprobe())
}

// 2. One patch replacing the map element, the example's own components staying mounted.
const pages = [
  {path: "terrain", mapId: "example-terrain-map", expect: {sources: ["example-terrain-dem"], terrain: "example-terrain-dem"}},
  {path: "geojson_layer", mapId: "example-geojson-map", expect: {sources: ["example-geojson-points-source"], layers: ["example-geojson-points"]}},
  {path: "marker", mapId: "example-marker-map", expect: {markers: true}},
  {path: "navigation_control", mapId: "example-navigation-map", expect: {controls: [".maplibregl-ctrl-zoom-in", ".maplibregl-ctrl-fullscreen"]}},
  {path: "popup", mapId: "example-popup-map", expect: {popups: true, popupContent: ["#example-popup-like", "#example-popup-note-text"]}}
]
for (const {path, mapId, expect} of pages) {
  const label = `${path}: element replaced in one patch`
  await page.goto(`${BASE}/components/${path}`, {waitUntil: "networkidle"})
  await page.waitForSelector(`#${mapId} canvas`)
  await waitForMap(page, mapId)
  await until(() => settled(mapId), 30000)
  await wait(4000)
  if (expect.terrain) await until(async () => (await snapshot(mapId, expect))?.terrain === expect.terrain, 15000)
  const before = await snapshot(mapId, expect)
  const complete = !!before && (expect.sources || []).length === before.sources.length &&
    (expect.layers || []).length === before.layers.length && (expect.controls || []).length === before.controls.length &&
    (!expect.terrain || before.terrain === expect.terrain) && (!expect.markers || before.markers > 0) &&
    (!expect.popups || before.popups > 0) && (expect.popupContent || []).length === before.popupContent.length
  report(complete, `${label}: baseline, the example's components on the first map`, json(before))
  await markOld(mapId)
  // The page's theme other than the current one: a server render of every example.
  const dark = await page.evaluate(() => document.documentElement.dataset.theme === "dark" ||
    (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches))
  await page.evaluate(id => { document.getElementById(id).id = `${id}-replaced` }, mapId)
  await page.click(`#theme-switch [data-theme-choice="${dark ? "light" : "dark"}"]`)
  const remounted = await until(() => newMapReady(mapId), 30000)
  const oldGone = await page.evaluate(id => !document.getElementById(`${id}-replaced`), mapId)
  report(remounted && oldGone, `${label}: LiveView replaced the element with a new map`, `new map ${remounted}, old element gone ${oldGone}`)
  await wait(5000)
  if (expect.terrain) await until(async () => (await snapshot(mapId, expect))?.terrain === expect.terrain, 10000)
  compare(label, before, await snapshot(mapId, expect), expect)
  await lateComponent(label, mapId)
  await page.evaluate(() => window.__unprobe())
}

report(thrown.length === 0, "no uncaught page errors", json(thrown.map(m => m.slice(0, 120))))
await finish(browser)
