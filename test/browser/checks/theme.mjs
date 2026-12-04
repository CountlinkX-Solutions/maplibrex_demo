// The basemap follows the page's theme. For every example and scenario:
//   1. loaded in the system's dark scheme, the map starts on a dark basemap and
//      no light style is ever requested (no flash of the light basemap);
//   2. the theme switch's "light" moves it to a light basemap, and "dark" back,
//      while the example's own layers, sources, terrain, sky, markers, popups
//      and controls stay on the map.
// Pages listed in ONE_STYLE keep their style in both themes.
//   node test/browser/checks/theme.mjs [path ...]
import {base, launchBrowser, pass, fail, wait, waitForMap, finish} from "../support/harness.mjs"

const examples = ["map", "marker", "popup", "geojson_layer", "circle_layer", "line_layer", "fill_layer",
  "symbol_layer", "heatmap_layer", "fill_extrusion_layer", "background_layer", "raster_layer", "trail",
  "hillshade_layer", "vector_tile_source", "raster_tile_source", "raster_dem_source", "image_source",
  "image", "navigation_control", "scale_control", "attribution_control", "fullscreen_control",
  "geolocate_control", "control", "control_button", "control_group", "zoom_range", "terrain", "sky",
  "draw", "custom_layer", "legend", "layer_switcher"]
const scenarios = ["terrain_3d", "heatmap", "buildings", "flow", "deckgl", "fleet", "zones", "clusters"]
const ONE_STYLE = ["/components/background_layer", "/components/raster_tile_source", "/components/custom_layer",
  "/scenarios/heatmap", "/scenarios/flow", "/scenarios/deckgl"]
const LIGHT = /\/styles\/(liberty|positron|bright)$/
const DARK = /\/styles\/(dark|fiord)$/

const argPaths = process.argv.slice(2)
const paths = argPaths.length ? argPaths
  : [...examples.map(n => `/components/${n}`), ...scenarios.map(s => `/scenarios/${s}`)]

const browser = await launchBrowser()

// The MapLibre map behind the page's MaplibreX map element, and what is on it,
// once the map can be read.
const snapshot = async (page, mapId) => {
  await waitForMap(page, mapId)
  return read(page, mapId)
}
const read = (page, mapId) => page.evaluate(mapId => {
  const el = document.getElementById(mapId)
  const map = window.__liveMap(el)
  const style = map.getStyle()
  const own = id => /^(example|scenario)-/.test(id)
  const background = style.layers.find(l => l.type === "background" && !own(l.id))
  return {
    mapId: el.id,
    configStyle: JSON.parse(el.dataset.config).style,
    background: background ? String(map.getPaintProperty(background.id, "background-color")) : null,
    basemapLayers: style.layers.filter(l => !own(l.id)).length,
    layers: style.layers.filter(l => own(l.id)).map(l => l.id).sort(),
    sources: Object.keys(style.sources).filter(own).sort(),
    terrain: map.getTerrain() ? map.getTerrain().source : null,
    // The sky is a property of the style: <.sky> sets it again after a change.
    sky: map.getSky() ? map.getSky()["sky-color"] || null : null,
    markers: el.querySelectorAll(".maplibregl-marker").length,
    popups: el.querySelectorAll(".maplibregl-popup").length,
    controls: el.querySelectorAll(".maplibregl-ctrl").length,
    loaded: map.isStyleLoaded() === true
  }
}, mapId)

const styleName = url => typeof url === "string" ? url.replace(/.*\/styles\//, "") : "inline"
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

async function settle(page, mapId) {
  await waitForMap(page, mapId)
  for (let i = 0; i < 40; i++) {
    await wait(500)
    if ((await read(page, mapId).catch(() => ({loaded: false}))).loaded) break
  }
  await wait(2500)
}

for (const path of paths) {
  const oneStyle = ONE_STYLE.includes(path)
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, colorScheme: "dark"})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const styles = []
  const errors = []
  page.on("request", r => { if (r.url().includes("tiles.openfreemap.org/styles/")) styles.push(r.url()) })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message} @ ${(e.stack || "").split("\n").slice(1, 6).join(" | ")}`))
  page.on("console", m => { if (m.type() === "error") errors.push(`console: ${m.text().slice(0, 160)}`) })

  try {
    await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
    await page.waitForSelector('[phx-hook="MapHook"] canvas', {timeout: 30000})
    const mapId = await page.$eval('[phx-hook="MapHook"]', el => el.id)
    await settle(page, mapId)

    const dark = await snapshot(page, mapId)
    const lightRequests = styles.filter(u => LIGHT.test(u))
    if (!oneStyle && !DARK.test(dark.configStyle)) fail(path, `dark load: style ${dark.configStyle}`)
    if (!oneStyle && lightRequests.length) fail(path, `dark load requested a light style: ${lightRequests.join(" ")}`)

    await page.click('#theme-switch [data-theme-choice="light"]')
    await settle(page, mapId)
    const light = await snapshot(page, mapId)
    if (oneStyle && !same(light.configStyle, dark.configStyle)) fail(path, "one-style page changed its style")
    if (!oneStyle && !LIGHT.test(light.configStyle)) fail(path, `after light: style ${light.configStyle}`)
    if (!oneStyle && light.background === dark.background) fail(path, `basemap background unchanged (${light.background})`)

    await page.click('#theme-switch [data-theme-choice="dark"]')
    await settle(page, mapId)
    const back = await snapshot(page, mapId)
    if (!oneStyle && !DARK.test(back.configStyle)) fail(path, `back to dark: style ${back.configStyle}`)
    if (back.background !== dark.background) fail(path, `back to dark: background ${back.background} != ${dark.background}`)

    for (const key of ["layers", "sources", "terrain", "sky", "markers", "popups", "controls"]) {
      if (!same(dark[key], light[key]) || !same(dark[key], back[key])) {
        fail(path, `${key} changed: ${JSON.stringify(dark[key])} -> ${JSON.stringify(light[key])} -> ${JSON.stringify(back[key])}`)
      }
    }

    pass(`${path}: ${styleName(dark.configStyle)} (${dark.background}) -> ${styleName(light.configStyle)} (${light.background}) -> ${styleName(back.configStyle)}; ` +
      `${dark.layers.length} layers, ${dark.sources.length} sources, terrain ${dark.terrain}, sky ${dark.sky}, ${dark.markers} markers, ${dark.popups} popups, ${dark.controls} controls` +
      (errors.length ? `; errors: ${errors.join(" | ")}` : ""))
  } catch (e) {
    fail(path, e.message.split("\n")[0])
  }
  await context.close()
}

await finish(browser)
