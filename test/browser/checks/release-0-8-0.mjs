// What MaplibreX 0.8.0 adds, seen in the browser: <.legend> on its example,
// whose entries hide and show layers, fold away and move to each corner, and
// on the delivery zones and the live fleet (#177); <.layer_switcher> on its
// example, whose bases change the map's style, whose overlays hide and show
// layers, which a group turns off together, which is remembered, and which
// gives way to the page's theme switch (#206); the zones' names drawn once
// and inside each zone from label points (#174); and the clustered places
// drawn as HTML, a pie, a count and a badge, which open on a click (#194).
// The steps read the map's own state (layers' visibility, the style, the
// rendered features, the markers) and the events the page pushes, and wait
// long, so that they hold under SwiftShader.
//   node test/browser/checks/release-0-8-0.mjs [legend] [switcher] [zones] [fleet] [clusters]
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

// In every page, before the app: records each event the page pushes to its
// LiveViews, on the page's clock.
const pageHelpers = () => {
  window.__pushed = []
  const Native = window.WebSocket
  window.WebSocket = class extends Native {
    send(data) {
      try {
        const [, , , kind, payload] = JSON.parse(data)
        if (kind === "event" && payload && payload.event) window.__pushed.push({t: performance.now(), event: payload.event, value: payload.value})
      } catch (_) {}
      return super.send(data)
    }
  }
}

async function open(path, mapId, options = {}, context = null) {
  context = context || await browser.newContext({viewport: {width: 1440, height: 900}, ...options})
  await context.addInitScript(pageHelpers)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const errors = []
  page.on("console", m => { if (m.type() === "error") errors.push(`console: ${m.text()} @ ${m.location().url}`) })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message} @ ${(e.stack || "").split("\n").slice(1, 4).join(" | ")}`))
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await waitForMap(page, mapId)
  await page.$eval(`#${mapId}`, el => el.scrollIntoView({block: "center"}))
  await mapEval(page, mapId, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
  return {page, context, errors}
}

const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => new Function("map", "arg", body)(window.__liveMap(mapId), arg), [mapId, body, arg])

const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())
const now = page => page.evaluate(() => performance.now())
const pushedSince = (page, t0, event) => page.evaluate(([t0, event]) => window.__pushed.filter(p => p.t >= t0 && p.event === event), [t0, event])
const visibility = (page, mapId, layer) => mapEval(page, mapId, `return map.getLayer(arg) ? (map.getLayoutProperty(arg, "visibility") || "visible") : "absent"`, layer)
const canvasBox = (page, mapId) => page.$eval(`#${mapId} canvas`, el => {
  el.scrollIntoView({block: "center"})
  const r = el.getBoundingClientRect()
  return {x: r.left, y: r.top, w: r.width, h: r.height}
})
// The corner of the map a control's element is in: "top-left" and so on.
const corner = (page, selector) => page.$eval(selector, el => {
  const c = el.closest("[class*='maplibregl-ctrl-top-'], [class*='maplibregl-ctrl-bottom-']")
  return c ? c.className.match(/maplibregl-ctrl-((top|bottom)-(left|right))/)[1] : null
})

async function until(what, test, timeout = 30000) {
  const end = Date.now() + timeout
  let last
  for (;;) {
    last = await test().catch(e => ({error: e.message}))
    if (last === true) return
    if (Date.now() > end) throw new Error(`${what}: not within ${timeout / 1000} s (last: ${json(last)})`)
    await wait(250)
  }
}

const origin = new URL(base).origin
const theirs = e => {
  const at = e.lastIndexOf(" @ ")
  const message = at < 0 ? e : e.slice(0, at), where = at < 0 ? "" : e.slice(at + 3)
  if (/Failed to load resource/.test(message)) return !where.startsWith(`${origin}/`)
  const url = /AJAXError[^]*?(https?:\/\/[^\s)"']+)/.exec(message)
  return !!url && !url[1].startsWith(`${origin}/`)
}
const ours = errors => errors.filter(e => !e.includes("favicon") && !theirs(e))
function report(errors) {
  console.log(`     console errors: ${errors.length}`)
  for (const e of errors) console.log(`       ${e.slice(0, 300)}`)
}
const noErrors = (label, errors) => step(`${label}: nothing thrown, nothing logged as an error`, async () => {
  expect(ours(errors).length === 0, json(ours(errors)))
})

const checks = {}

// ---------------------------------------------------------------------------
// #177: the legend example. The legend is on the map, in its top-left
// corner; Parks hides and shows the parks' layer, with legend:layer_toggled;
// collapsible folds it; the position buttons move it.
const LEGEND_MAP = "example-legend-map", LEGEND = "example-legend"

checks.legend = async () => {
  const {page, context, errors} = await open("/components/legend", LEGEND_MAP)

  await step("legend: on the map, in its top-left corner, its entries and its gradient drawn", async () => {
    await page.waitForSelector(`#${LEGEND_MAP} #${LEGEND}-content`)
    expect((await corner(page, `#${LEGEND}-content`)) === "top-left", await corner(page, `#${LEGEND}-content`))
    const labels = await page.$$eval(`#${LEGEND}-items .maplibrex-legend-label`, els => els.map(e => e.innerText.trim()))
    console.log(`     entries ${json(labels)}`)
    expect(json(labels) === json(["Parks", "Railways", "Metro", "Train", "Bus", "Depot", "Noise"]), json(labels))
  })

  await step("legend: Parks hides the parks' layer and shows it again, with legend:layer_toggled", async () => {
    const parks = `#${LEGEND}-items button[data-legend-layers='["example-legend-parks"]']`
    const t0 = await now(page)
    await page.click(parks)
    await until("parks hidden", async () => (await visibility(page, LEGEND_MAP, "example-legend-parks")) === "none" || visibility(page, LEGEND_MAP, "example-legend-parks"))
    expect((await page.$eval(parks, b => b.getAttribute("aria-pressed"))) === "false", "still pressed")
    await until("legend:layer_toggled", async () => (await pushedSince(page, t0, "legend:layer_toggled")).length > 0)
    await until("the readout", async () => (await text(page, "#assign-toggled")) === "example-legend-parks: false")
    await page.screenshot({path: `${outDir}legend-parks-hidden.png`})
    await page.click(parks)
    await until("parks shown", async () => (await visibility(page, LEGEND_MAP, "example-legend-parks")) === "visible" || visibility(page, LEGEND_MAP, "example-legend-parks"))
  })

  await step("legend: collapsible makes the title fold the legend, in the browser", async () => {
    await page.click("#example-legend-options input[type=checkbox]")
    await page.waitForSelector(`#${LEGEND}-title button[data-legend-toggle]`)
    await page.click(`#${LEGEND}-title button[data-legend-toggle]`)
    await until("folded", async () => (await page.$eval(`#${LEGEND}-title button[data-legend-toggle]`, b => b.getAttribute("aria-expanded"))) === "false")
    const shown = await page.$eval(`#${LEGEND}-items`, el => el.getBoundingClientRect().height)
    expect(shown === 0, `the list is ${shown} px high`)
    await page.click(`#${LEGEND}-title button[data-legend-toggle]`)
    await until("open", async () => (await page.$eval(`#${LEGEND}-title button[data-legend-toggle]`, b => b.getAttribute("aria-expanded"))) === "true")
  })

  await step("legend: the position buttons move it to each corner", async () => {
    for (const position of ["top-right", "bottom-right", "bottom-left", "top-left"]) {
      await page.click(`#example-legend-position-${position}`)
      await until(position, async () => (await corner(page, `#${LEGEND}-content`)) === position || corner(page, `#${LEGEND}-content`))
    }
  })

  await noErrors("legend", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #206: the layer switcher example. Bases change the map's style, the
// example's layers come through; overlays and the group hide and show
// layers; the theme switch gives the map a new style, which wins; the choice
// of overlays is remembered on the next visit.
const SWITCHER_MAP = "example-layer-switcher-map", SWITCHER = "example-layer-switcher"
// OpenFreeMap's styles have no name: their layers tell them apart.
const styleName = page => mapEval(page, SWITCHER_MAP, "const s = map.getStyle(); return s && s.layers ? `${s.layers.length} layers, first ${s.layers[0].id}` : null")
const checkedBase = page => page.$eval(`#${SWITCHER}-panel`, el => { const r = el.querySelector("input[type=radio]:checked"); return r ? r.value : null })

checks.switcher = async () => {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}})
  const {page, errors} = await open("/components/layer_switcher", SWITCHER_MAP, {}, context)

  await step("switcher: a button in the top-right corner opens the panel, on the theme's base", async () => {
    await page.waitForSelector(`#${SWITCHER_MAP} #${SWITCHER}-button`)
    expect((await corner(page, `#${SWITCHER}-button`)) === "top-right", await corner(page, `#${SWITCHER}-button`))
    await page.click(`#${SWITCHER}-button`)
    await until("open", async () => (await page.$eval(`#${SWITCHER}-panel`, el => !el.hidden)))
    expect((await checkedBase(page)) === "light", await checkedBase(page))
    expect((await visibility(page, SWITCHER_MAP, `${SWITCHER}-buildings`)) === "none", "buildings shown at first")
  })

  await step("switcher: a base changes the map's style, the example's layers come through, base_changed pushed", async () => {
    const before = await styleName(page)
    const t0 = await now(page)
    await page.check(`#${SWITCHER}-panel input[value=bright]`)
    await until("layer_switcher:base_changed", async () => (await pushedSince(page, t0, "layer_switcher:base_changed")).length > 0)
    await until("the style changed", async () => (await styleName(page)) !== before || styleName(page))
    await mapEval(page, SWITCHER_MAP, "return new Promise(r => map.isStyleLoaded() ? r() : map.once('idle', r))")
    await until("the roads back", async () => (await visibility(page, SWITCHER_MAP, `${SWITCHER}-roads`)) === "visible" || visibility(page, SWITCHER_MAP, `${SWITCHER}-roads`))
    console.log(`     style ${json(before)} -> ${json(await styleName(page))}; readout base ${await text(page, "#assign-base")}`)
    expect((await text(page, "#assign-base")) === "bright", await text(page, "#assign-base"))
  })

  await step("switcher: Railways off hides its layer; the group's checkbox turns Transport off and on", async () => {
    if (!(await page.$eval(`#${SWITCHER}-panel`, el => !el.hidden))) await page.click(`#${SWITCHER}-button`)
    const t0 = await now(page)
    await page.uncheck(`#${SWITCHER}-panel input[data-layer-switcher-overlay=rail]`)
    await until("rail hidden", async () => (await visibility(page, SWITCHER_MAP, `${SWITCHER}-rail`)) === "none" || visibility(page, SWITCHER_MAP, `${SWITCHER}-rail`))
    await until("overlay_toggled", async () => (await pushedSince(page, t0, "layer_switcher:overlay_toggled")).length > 0)
    const mixed = await page.$eval(`#${SWITCHER}-panel input[data-layer-switcher-group]`, el => el.indeterminate)
    expect(mixed, "the group's checkbox is not mixed")
    await page.click(`#${SWITCHER}-panel input[data-layer-switcher-group]`)
    await until("Transport on", async () => (await visibility(page, SWITCHER_MAP, `${SWITCHER}-rail`)) === "visible" && (await visibility(page, SWITCHER_MAP, `${SWITCHER}-roads`)) === "visible")
    await page.click(`#${SWITCHER}-panel input[data-layer-switcher-group]`)
    await until("Transport off", async () => (await visibility(page, SWITCHER_MAP, `${SWITCHER}-rail`)) === "none" && (await visibility(page, SWITCHER_MAP, `${SWITCHER}-roads`)) === "none")
    await page.screenshot({path: `${outDir}switcher-transport-off.png`})
  })

  await step("switcher: the page's theme switch gives the map its dark style, which wins, and the panel shows it", async () => {
    await page.click('#theme-switch [data-theme-choice="dark"]')
    await until("the dark base", async () => (await checkedBase(page)) === "dark" || checkedBase(page), 20000)
    console.log(`     style ${json(await styleName(page))}, base checked ${await checkedBase(page)}`)
    await page.click('#theme-switch [data-theme-choice="light"]')
    await until("the light base", async () => (await checkedBase(page)) === "light" || checkedBase(page), 20000)
  })

  await step("switcher: remember gives the overlays back on the next visit", async () => {
    const again = await context.newPage()
    await again.goto(`${base}/components/layer_switcher`, {waitUntil: "networkidle", timeout: 60000})
    await waitForMap(again, SWITCHER_MAP)
    await until("Transport off again", async () => (await visibility(again, SWITCHER_MAP, `${SWITCHER}-rail`)) === "none" && (await visibility(again, SWITCHER_MAP, `${SWITCHER}-roads`)) === "none", 30000)
    const kept = await again.evaluate(id => localStorage.getItem(`maplibrex:layer_switcher:${id}`), SWITCHER)
    console.log(`     kept ${kept}`)
    await again.close()
  })

  await noErrors("switcher", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #174, #177: the delivery zones. Each name is drawn once, inside its zone,
// from the areas' label points; the legend's Zone names hides and shows them.
const ZONES_MAP = "scenario-zones-map"

checks.zones = async () => {
  const {page, context, errors} = await open("/scenarios/zones", ZONES_MAP)

  await step("zones: each zone's name is drawn once, from a point inside the zone", async () => {
    await until("six names", async () => {
      const names = await mapEval(page, ZONES_MAP, `return map.queryRenderedFeatures({layers: ["scenario-zones-names"]}).map(f => f.properties.name)`)
      return names.length === 6 || names
    })
    const inside = await page.evaluate(mapId => {
      const map = window.__liveMap(mapId)
      const zones = JSON.parse(document.getElementById("scenario-zones-areas").dataset.geojson).features
      const contains = (ring, [x, y]) => {
        let inside = false
        for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
          const [xi, yi] = ring[i], [xj, yj] = ring[j]
          if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
        }
        return inside
      }
      return map.queryRenderedFeatures({layers: ["scenario-zones-names"]}).map(f => {
        const zone = zones.find(z => z.properties.code === f.properties.code)
        return {code: f.properties.code, name: f.properties.name, inside: contains(zone.geometry.coordinates[0], f.geometry.coordinates)}
      })
    }, ZONES_MAP)
    console.log(`     names ${json(inside.map(n => `${n.code}:${n.name}`))}`)
    expect(new Set(inside.map(n => n.code)).size === 6 && inside.every(n => n.inside), json(inside))
  })

  await step("zones: the legend is in the top-left corner, and Zone names hides and shows them", async () => {
    expect((await corner(page, "#scenario-zones-legend-content")) === "top-left", await corner(page, "#scenario-zones-legend-content"))
    const names = `#scenario-zones-legend-items button[data-legend-layers='["scenario-zones-names"]']`
    await page.click(names)
    await until("names hidden", async () => (await visibility(page, ZONES_MAP, "scenario-zones-names")) === "none" || visibility(page, ZONES_MAP, "scenario-zones-names"))
    await page.click(names)
    await until("names shown", async () => (await visibility(page, ZONES_MAP, "scenario-zones-names")) === "visible" || visibility(page, ZONES_MAP, "scenario-zones-names"))
  })
  await page.screenshot({path: `${outDir}zones.png`})

  await noErrors("zones", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #177: the live fleet's legend, in its bottom-left corner, the attribution
// moved to the top-right one; its trail entries hide and show the trails.
const FLEET_MAP = "scenario-fleet-map"

checks.fleet = async () => {
  const {page, context, errors} = await open("/scenarios/fleet", FLEET_MAP)

  await step("fleet: the legend is in the bottom-left corner, the attribution in the top-right one", async () => {
    expect((await corner(page, "#scenario-fleet-legend-content")) === "bottom-left", await corner(page, "#scenario-fleet-legend-content"))
    expect((await corner(page, `#${FLEET_MAP} .maplibregl-ctrl-attrib`)) === "top-right", await corner(page, `#${FLEET_MAP} .maplibregl-ctrl-attrib`))
  })

  await step("fleet: Van trails hides the three vans' trails, Truck trails the trucks'", async () => {
    const vans = ["VAN-1", "VAN-2", "VAN-3"].map(id => `scenario-fleet-${id}-trail`)
    await page.click(`#scenario-fleet-legend-items button[data-legend-layers='${json(vans)}']`)
    await until("van trails hidden", async () => {
      const states = await Promise.all(vans.map(id => visibility(page, FLEET_MAP, id)))
      return states.every(s => s === "none") || states
    })
    await page.click(`#scenario-fleet-legend-items button[data-legend-layers='["scenario-fleet-truck-trails"]']`)
    await until("truck trails hidden", async () => (await visibility(page, FLEET_MAP, "scenario-fleet-truck-trails")) === "none" || visibility(page, FLEET_MAP, "scenario-fleet-truck-trails"))
  })
  await page.screenshot({path: `${outDir}fleet.png`})

  await noErrors("fleet", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #194: the clustered places drawn as HTML: a marker for each cluster, with
// its count, its pie and, only with new places, its badge; a click on one
// opens the cluster and lists its places; back to paint, no markers.
const CLUSTERS_MAP = "scenario-clusters-map"
const markers = page => page.$$eval(`#${CLUSTERS_MAP} .maplibrex-cluster`, els => els.map(el => {
  const root = el.firstElementChild
  const badge = root.querySelector("[data-cluster-show=new]")
  return {
    count: root.querySelector("[data-cluster-text=point_count_abbreviated]").textContent,
    // The custom properties are on the marker's element, which the
    // template's root inherits them from.
    cafes: getComputedStyle(root).getPropertyValue("--cluster-cafes").trim(),
    new: getComputedStyle(root).getPropertyValue("--cluster-new").trim(),
    badge: badge && !badge.hidden ? badge.textContent : null,
    label: el.getAttribute("aria-label") || root.getAttribute("aria-label"),
    role: el.getAttribute("role"),
    box: (r => ({x: r.left + r.width / 2, y: r.top + r.height / 2}))(el.getBoundingClientRect())
  }
}))

checks.clusters = async () => {
  const {page, context, errors} = await open("/scenarios/clusters", CLUSTERS_MAP)

  await step("clusters: drawn by paint, there are no HTML markers", async () => {
    expect((await markers(page)).length === 0, "markers drawn")
  })

  let shown
  await step("clusters: as HTML, each cluster is a marker with its count, its share of cafés and a badge of new places", async () => {
    await page.click("#scenario-clusters-drawn-html")
    await until("markers", async () => (await markers(page)).length > 5 || (await markers(page)).length, 20000)
    shown = await markers(page)
    console.log(`     ${shown.length} markers; first ${json(shown.slice(0, 3).map(({count, cafes, new: n, badge, label, role}) => ({count, cafes, new: n, badge, label, role})))}`)
    expect(shown.every(m => /^\d+$/.test(m.count) && m.cafes !== ""), json(shown.slice(0, 3)))
    expect(shown.every(m => (Number(m.new) > 0) === (m.badge !== null)), json(shown.map(m => [m.new, m.badge])))
    expect(shown.some(m => m.badge !== null), "no badge shown")
    expect(shown.every(m => m.role === "button" && /places/.test(m.label || "")), json(shown.slice(0, 2).map(m => [m.role, m.label])))
    const drawn = await mapEval(page, CLUSTERS_MAP, `return map.queryRenderedFeatures({layers: ["scenario-clusters-places"]}).filter(f => f.properties.point_count).length`)
    expect(drawn === 0, `${drawn} clusters drawn by the layer too`)
    await page.$eval(`#${CLUSTERS_MAP}`, el => el.scrollIntoView({block: "center"}))
    await page.screenshot({path: `${outDir}clusters-html.png`})
  })

  await step("clusters: a click on a marker opens its cluster and lists its places", async () => {
    await page.$eval(`#${CLUSTERS_MAP}`, el => el.scrollIntoView({block: "center"}))
    const [biggest] = (await markers(page)).sort((a, b) => Number(b.count) - Number(a.count))
    const zoom0 = await mapEval(page, CLUSTERS_MAP, "return map.getZoom()")
    const t0 = await now(page)
    await page.mouse.click(biggest.box.x, biggest.box.y)
    await until("layer:feature_clicked", async () => (await pushedSince(page, t0, "layer:feature_clicked")).length > 0)
    const [clicked] = await pushedSince(page, t0, "layer:feature_clicked")
    expect(String(clicked.value.point_count) === biggest.count, json([clicked.value.point_count, biggest.count]))
    await until("places listed", async () => (await page.$$("#scenario-clusters-list li")).length === 10)
    await until("the camera still", async () => !(await mapEval(page, CLUSTERS_MAP, "return map.isMoving()")), 10000)
    const zoom = await mapEval(page, CLUSTERS_MAP, "return map.getZoom()")
    console.log(`     opened a cluster of ${biggest.count}: zoom ${zoom0.toFixed(2)} -> ${zoom.toFixed(2)}`)
    expect(zoom > zoom0, `zoom ${zoom0} -> ${zoom}`)
  })

  await step("clusters: back to paint, the markers go and the layer draws its clusters", async () => {
    await page.click("#scenario-clusters-drawn-paint")
    await until("no markers", async () => (await markers(page)).length === 0 || (await markers(page)).length)
  })

  await noErrors("clusters", errors)
  report(ours(errors))
  await context.close()
}

await runChecks(checks)
await finish(browser)
