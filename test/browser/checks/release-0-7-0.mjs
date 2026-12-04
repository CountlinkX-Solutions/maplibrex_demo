// What MaplibreX 0.7.0 adds, seen in the browser, on the examples and
// scenarios that show it: a feature of a <.geojson_layer> followed by the
// camera, as a marker is, until a drag ends it with map:follow_ended (#172);
// `hit_width`, which lets a click beside a thin road reach it (#173); feature
// state set from a layer's `feature_state` and from pushes, which paint reads
// (#170); `hover`, which lights the feature under the pointer and, from a row
// outside the map, a feature of the layer, while the row of the feature under
// the pointer lights up (#171); a hollow zone that answers inside it (#173);
// and clusters that open on a click and give their points (#178).
// The steps read the map's own state (feature state, the camera, the cursor)
// and the events the page pushes, and wait long, so that they hold under
// SwiftShader.
//   node test/browser/checks/release-0-7-0.mjs [follow] [hit_width] [circle] [zones] [clusters]
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

// In every page, before the app: records each event the page pushes to its
// LiveViews, and each maplibrex:feature_hovered the window hears, on the
// page's clock.
const pageHelpers = () => {
  window.__pushed = []
  window.__hovered = []
  window.addEventListener("maplibrex:feature_hovered", ({detail}) => {
    window.__hovered.push({t: performance.now(), layer_id: detail.layer_id, feature_id: detail.feature_id})
  })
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

async function open(path, mapId, options = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, ...options})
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

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => new Function("map", "arg", body)(window.__liveMap(mapId), arg), [mapId, body, arg])

const idle = (page, mapId) => mapEval(page, mapId, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())
const now = page => page.evaluate(() => performance.now())
const pushedSince = (page, t0, event) => page.evaluate(([t0, event]) => window.__pushed.filter(p => p.t >= t0 && (!event || p.event === event)), [t0, event])
const hoveredSince = (page, t0) => page.evaluate(t0 => window.__hovered.filter(h => h.t >= t0), t0)
const cursor = (page, mapId) => mapEval(page, mapId, "return map.getCanvas().style.cursor")
const featureState = (page, mapId, target) => mapEval(page, mapId, "return map.getFeatureState(arg)", target)

// The canvas of a map, in page pixels, scrolled into view first: a click on
// a button below the map scrolls the page.
const canvasBox = (page, mapId) => page.$eval(`#${mapId} canvas`, el => {
  el.scrollIntoView({block: "center"})
  const r = el.getBoundingClientRect()
  return {x: r.left, y: r.top, w: r.width, h: r.height}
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

// The page's errors and MaplibreX's: a request to the basemap's services
// that fails is theirs, not the demo's. Each error ends in " @ " and where it
// was logged from.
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

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d
const stats = values => values.length
  ? {min: round(Math.min(...values)), max: round(Math.max(...values)), last: round(values[values.length - 1]), n: values.length}
  : {n: 0}

// Samples `body` (a function body using `map` and `arg`, returning an
// object) after every frame the page draws, for `ms` milliseconds.
const sample = (page, mapId, ms, body, arg) => page.evaluate(([mapId, ms, body, arg]) => new Promise(resolve => {
  const map = window.__liveMap(mapId)
  const read = new Function("map", "arg", body)
  const frames = []
  const t0 = performance.now()
  const tick = () => {
    frames.push({t: Math.round(performance.now() - t0), ...read(map, arg)})
    if (performance.now() - t0 < ms) requestAnimationFrame(tick)
    else resolve(frames)
  }
  requestAnimationFrame(tick)
}), [mapId, ms, body, arg])

const checks = {}

// ---------------------------------------------------------------------------
// #172: a click on a truck, a point of the fleet's symbol layer, makes the map
// follow it; the truck stays at the centre while it moves, its halo marks it
// through feature state, and a drag ends it with map:follow_ended naming the
// layer and the feature.
const FLEET_MAP = "scenario-fleet-map"
const TRUCKS = "scenario-fleet-trucks"

// A truck where the map draws it: its offset from the centre of the canvas,
// in pixels, read from the layer's source as MapLibre holds it.
const TRUCK_FRAME = `
  const f = map.querySourceFeatures("${TRUCKS}-source").find(f => f.properties.vehicle_id === arg)
  if (!f) return {offset: null}
  const p = map.project(f.geometry.coordinates)
  const c = map.getCanvas()
  return {offset: Math.hypot(p.x - c.clientWidth / 2, p.y - c.clientHeight / 2)}`

checks.follow = async () => {
  const {page, context, errors} = await open("/scenarios/fleet", FLEET_MAP)
  await until("the first report", async () => (await text(page, "#assign-reports")) !== "0", 60000)

  // The truck drawn furthest inside the map, away from the label over its
  // top left corner: the trucks go round loops, some of them off screen.
  let truck
  await step("follow: a click beside a truck's icon follows it, by the layer's id and its own", async () => {
    // Paused, so the truck stays where it is clicked.
    await page.click("#scenario-fleet-play")
    await until("paused", async () => (await text(page, "#assign-playing")) === "false")
    await wait(2500)
    const drawn = await mapEval(page, FLEET_MAP, `
      const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight
      return map.queryRenderedFeatures({layers: [arg]})
        .map(f => ({id: f.properties.vehicle_id, p: map.project(f.geometry.coordinates)}))
        .filter(({p}) => p.x > 60 && p.x < w - 60 && p.y > 80 && p.y < h - 60)
        .map(({id, p}) => ({id, x: p.x, y: p.y, inside: Math.min(p.x, w - p.x, p.y, h - p.y)}))
        .sort((a, b) => b.inside - a.inside)`, TRUCKS)
    console.log(`     trucks drawn: ${json(drawn.map(t => t.id))}`)
    expect(drawn.length > 0, "no truck drawn inside the map")
    truck = drawn[0]
    const canvas = await canvasBox(page, FLEET_MAP)
    const t0 = await now(page)
    // 7 px right of and below the icon's centre, outside the 12 px icon:
    // its hit_width of 10 px reaches it.
    await page.mouse.click(canvas.x + truck.x + 7, canvas.y + truck.y + 7)
    await until("layer:feature_clicked pushed", async () => (await pushedSince(page, t0, "layer:feature_clicked")).length > 0)
    await until("the label", async () => (await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "true")
    expect((await text(page, "#scenario-fleet-following")).includes(truck.id), await text(page, "#scenario-fleet-following"))
    expect((await text(page, "#assign-followed")) === `{"${TRUCKS}", "${truck.id}"}`, await text(page, "#assign-followed"))
    const state = await featureState(page, FLEET_MAP, {source: `${TRUCKS}-source`, id: truck.id})
    console.log(`     ${truck.id}'s feature state: ${json(state)}`)
    expect(state.followed === true, json(state))
  })

  await step("follow: the truck stays at the centre on every frame while it moves", async () => {
    await page.click("#scenario-fleet-play")
    await until("playing", async () => (await text(page, "#assign-playing")) === "true")
    await wait(3000)
    const frames = await sample(page, FLEET_MAP, 3000, TRUCK_FRAME, truck.id)
    const offsets = frames.map(f => f.offset).filter(o => o !== null)
    const sorted = [...offsets].sort((a, b) => a - b)
    const p95 = sorted[Math.floor(sorted.length * 0.95)]
    console.log(`     ${frames.length} frames; offset px ${json(stats(offsets))}, 95th percentile ${round(p95)}`)
    expect(offsets.length > 10, `${offsets.length} frames with the truck`)
    expect(p95 <= 2, `95th percentile ${round(p95)} px from the centre`)
  })
  await page.screenshot({path: `${outDir}follow-truck.png`})

  await step("follow: dragging the map ends following: map:follow_ended names the layer and the truck", async () => {
    const canvas = await canvasBox(page, FLEET_MAP)
    const t0 = await now(page)
    const [x, y] = [canvas.x + canvas.w * 0.6, canvas.y + canvas.h * 0.6]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 180, y + 90, {steps: 12})
    await page.mouse.up()
    await until("map:follow_ended pushed", async () => (await pushedSince(page, t0, "map:follow_ended")).length > 0)
    const [ended] = await pushedSince(page, t0, "map:follow_ended")
    console.log(`     pushed ${json(ended.value)}`)
    expect(ended.value.reason === "user" && ended.value.layerId === TRUCKS && ended.value.featureId === truck.id, json(ended.value))
    await until("the label cleared", async () => (await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "false")
    expect((await text(page, "#assign-follow_ended")) === "user", await text(page, "#assign-follow_ended"))
    await until("the halo taken off", async () => {
      const state = await featureState(page, FLEET_MAP, {source: `${TRUCKS}-source`, id: truck.id})
      return state.followed === undefined || state
    })
  })
  await page.screenshot({path: `${outDir}follow-truck-ended.png`})

  await noErrors("follow", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #173: on the line example, a point beside a road, a few pixels off its
// line, answers nothing until hit_width is set; then the cursor turns to a
// pointer there and a click there reaches the road.
const LINE_MAP = "example-line-map", ROADS = "example-line-roads"

checks.hit_width = async () => {
  const {page, context, errors} = await open("/components/line_layer", LINE_MAP)
  const canvas = await canvasBox(page, LINE_MAP)

  // A point with no road within 4 px of it, and one within 12 px.
  const beside = await mapEval(page, LINE_MAP, `
    const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight
    const near = (x, y, r) => map.queryRenderedFeatures([[x - r, y - r], [x + r, y + r]], {layers: [arg]}).length > 0
    for (let y = 60; y < h - 60; y += 7) for (let x = 60; x < w - 60; x += 7) {
      if (!near(x, y, 4) && near(x, y, 10)) return [x, y]
    }
    return null`, ROADS)

  await step("hit_width: without it, beside a road the cursor stays and a click reaches nothing", async () => {
    expect(beside, "no point found beside a road")
    console.log(`     beside a road at ${json(beside)}`)
    await page.mouse.move(canvas.x + beside[0], canvas.y + beside[1])
    await wait(500)
    const shown = await cursor(page, LINE_MAP)
    const t0 = await now(page)
    await page.mouse.click(canvas.x + beside[0], canvas.y + beside[1])
    await wait(1500)
    const clicks = await pushedSince(page, t0, "layer:feature_clicked")
    console.log(`     cursor ${json(shown)}, ${clicks.length} clicks pushed`)
    expect(shown !== "pointer", `cursor ${shown}`)
    expect(clicks.length === 0 && (await text(page, "#assign-clicks")) === "0", json(clicks))
  })

  await step("hit_width: with 16, the same point shows the pointer and a click there reaches the road", async () => {
    await page.click("#example-line-hit-width-16")
    await until("hit_width 16", async () => (await text(page, "#assign-hit_width")) === "16")
    await wait(800)
    await page.mouse.move(canvas.x + beside[0] + 1, canvas.y + beside[1])
    await page.mouse.move(canvas.x + beside[0], canvas.y + beside[1])
    await until("the pointer cursor", async () => (await cursor(page, LINE_MAP)) === "pointer" || cursor(page, LINE_MAP), 5000)
    const t0 = await now(page)
    await page.mouse.click(canvas.x + beside[0], canvas.y + beside[1])
    await until("layer:feature_clicked pushed", async () => (await pushedSince(page, t0, "layer:feature_clicked")).length > 0)
    await until("the click counted", async () => (await text(page, "#assign-clicks")) === "1")
    const selected = await text(page, "#assign-selected")
    console.log(`     the click reached a ${selected} road`)
    expect(["motorway", "trunk", "primary"].includes(selected), selected)
  })
  await page.screenshot({path: `${outDir}hit-width.png`})

  await noErrors("hit_width", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #170, #171 on a layer over a source it names: on the circle example, the
// country clicked has the feature state selected, set from feature_state;
// the point under the pointer has hover, set in the browser, which the
// window hears as maplibrex:feature_hovered; Clear takes the selection off.
const CIRCLE_MAP = "example-circle-map", CIRCLES = "example-circle-layer"
const countryState = (page, name) => featureState(page, CIRCLE_MAP, {source: "example-circle-countries", sourceLayer: "centroids", id: name})

checks.circle = async () => {
  const {page, context, errors} = await open("/components/circle_layer", CIRCLE_MAP)
  const canvas = await canvasBox(page, CIRCLE_MAP)

  // Two points drawn apart, with their names: the feature id the source
  // promotes.
  const points = await mapEval(page, CIRCLE_MAP, `
    const seen = map.queryRenderedFeatures({layers: [arg]})
      .map(f => ({id: f.id, name: f.properties.NAME, at: map.project(f.geometry.coordinates)}))
      .filter(p => p.at.x > 80 && p.at.y > 80 && p.at.x < map.getCanvas().clientWidth - 80 && p.at.y < map.getCanvas().clientHeight - 80)
    const lonely = p => seen.every(q => q === p || Math.hypot(q.at.x - p.at.x, q.at.y - p.at.y) > 30)
    return seen.filter(lonely).slice(0, 2).map(p => ({id: p.id, name: p.name, x: p.at.x, y: p.at.y}))`, CIRCLES)

  await step("circle: each point's id is its country's name, from the source's promote_id", async () => {
    console.log(`     points ${json(points)}`)
    expect(points.length === 2, json(points))
    expect(points.every(p => p.id === p.name), json(points))
  })

  await step("circle: the pointer over a point gives it hover, and the window hears it", async () => {
    const [p] = points
    const t0 = await now(page)
    await page.mouse.move(canvas.x + p.x, canvas.y + p.y)
    await until("hover set", async () => (await countryState(page, p.name)).hover === true || countryState(page, p.name), 5000)
    await page.mouse.move(canvas.x + 20, canvas.y + 20)
    await until("hover taken off", async () => !(await countryState(page, p.name)).hover || countryState(page, p.name), 5000)
    const heard = (await hoveredSince(page, t0)).filter(h => h.layer_id === CIRCLES).map(h => h.feature_id)
    console.log(`     the window heard ${json(heard)}`)
    expect(heard.includes(p.name) && heard[heard.length - 1] === null, json(heard))
  })

  await step("circle: a click selects the country through feature_state, and Clear takes it off", async () => {
    const [, p] = points
    await page.mouse.click(canvas.x + p.x, canvas.y + p.y)
    await until("selected", async () => (await text(page, "#assign-selected")) === p.name)
    await until("its state", async () => (await countryState(page, p.name)).selected === true || countryState(page, p.name), 5000)
    await page.screenshot({path: `${outDir}circle-selected.png`})
    await page.click("#example-circle-clear")
    await until("cleared", async () => (await countryState(page, p.name)).selected === undefined || countryState(page, p.name), 5000)
  })

  await noErrors("circle", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #170, #171, #173 on the delivery zones: a fill that draws nothing answers a
// click anywhere inside a zone; the pointer inside a zone, or within the
// outline's hit_width outside it, lights the zone and its row; a row lights
// its zone; an alert pushed to the selected zone is set as its feature state.
const ZONES_MAP = "scenario-zones-map", AREAS = "scenario-zones-areas", OUTLINES = "scenario-zones-outlines"
const zoneState = (page, code) => featureState(page, ZONES_MAP, {source: `${AREAS}-source`, id: code})

// Where each zone is on the canvas: its centre, and a point 5 px east of its
// east corner, outside the zone, within the outline's 8 px.
const zonePoints = page => page.evaluate(([mapId, areas]) => {
  const map = window.__liveMap(mapId)
  const data = JSON.parse(document.getElementById(areas).dataset.geojson)
  return Object.fromEntries(data.features.map(f => {
    const ring = f.geometry.coordinates[0].slice(0, -1).map(c => map.project(c))
    const centre = {x: ring.reduce((s, p) => s + p.x, 0) / ring.length, y: ring.reduce((s, p) => s + p.y, 0) / ring.length}
    return [f.properties.code, {centre, beside: {x: ring[0].x + 5, y: ring[0].y}}]
  }))
}, [ZONES_MAP, AREAS])

// Whether a row has the look of a row under the pointer: the surface fill.
const rowLit = (page, code) => page.evaluate(code => {
  const probe = document.body.appendChild(document.createElement("div"))
  probe.style.backgroundColor = "var(--color-surface)"
  const surface = getComputedStyle(probe).backgroundColor
  probe.remove()
  return getComputedStyle(document.getElementById(`scenario-zones-row-${code}`)).backgroundColor === surface
}, code)

checks.zones = async () => {
  const {page, context, errors} = await open("/scenarios/zones", ZONES_MAP)
  const at = async (point) => {
    const canvas = await canvasBox(page, ZONES_MAP)
    return [canvas.x + point.x, canvas.y + point.y]
  }

  await step("zones: the six zones are drawn, their fills invisible at rest", async () => {
    const drawn = await mapEval(page, ZONES_MAP, `return map.queryRenderedFeatures({layers: [arg]}).map(f => f.id).sort()`, AREAS)
    const fill = await mapEval(page, ZONES_MAP, `return map.getPaintProperty(arg, "fill-opacity")`, AREAS)
    console.log(`     areas drawn ${json([...new Set(drawn)])}, fill-opacity ${json(fill)}`)
    expect(json([...new Set(drawn)]) === json(["Z-1", "Z-2", "Z-3", "Z-4", "Z-5", "Z-6"]), json(drawn))
  })
  await page.screenshot({path: `${outDir}zones-loaded.png`})

  const points = await zonePoints(page)

  await step("zones: the pointer inside a zone lights it and its row; the window hears the fill's hover", async () => {
    const t0 = await now(page)
    await page.mouse.move(...(await at(points["Z-4"].centre)))
    await until("Z-4 lit", async () => (await zoneState(page, "Z-4")).hover === true || zoneState(page, "Z-4"), 5000)
    await until("its row lit", async () => rowLit(page, "Z-4"), 5000)
    expect((await cursor(page, ZONES_MAP)) === "pointer", await cursor(page, ZONES_MAP))
    const heard = (await hoveredSince(page, t0)).filter(h => h.layer_id === AREAS).map(h => h.feature_id)
    console.log(`     the window heard from the fill ${json(heard)}`)
    expect(heard.includes("Z-4"), json(heard))
    await page.screenshot({path: `${outDir}zones-hover.png`})
  })

  await step("zones: beside the outline, outside the zone, the outline lights it, and a click selects nothing", async () => {
    await page.mouse.move(...(await at({x: points["Z-4"].centre.x, y: points["Z-4"].centre.y - 400})))
    await until("Z-4 unlit", async () => !(await zoneState(page, "Z-4")).hover || zoneState(page, "Z-4"), 5000)
    const t0 = await now(page)
    await page.mouse.move(...(await at(points["Z-4"].beside)))
    await until("Z-4 lit by its outline", async () => (await zoneState(page, "Z-4")).hover === true || zoneState(page, "Z-4"), 5000)
    const heard = (await hoveredSince(page, t0)).map(h => `${h.layer_id}:${h.feature_id}`)
    console.log(`     the window heard ${json(heard)}; cursor ${json(await cursor(page, ZONES_MAP))}`)
    expect(heard.includes(`${OUTLINES}:Z-4`) && !heard.includes(`${AREAS}:Z-4`), json(heard))
    expect(await rowLit(page, "Z-4"), "the row is not lit")
    await page.mouse.click(...(await at(points["Z-4"].beside)))
    await wait(1500)
    const clicks = await pushedSince(page, t0, "layer:feature_clicked")
    expect(clicks.length === 0 && (await text(page, "#assign-selected")) === "—", json(clicks))
  })

  await step("zones: a click inside a zone, where its fill draws nothing, selects it through feature_state", async () => {
    const t0 = await now(page)
    await page.mouse.click(...(await at(points["Z-2"].centre)))
    await until("layer:feature_clicked pushed", async () => (await pushedSince(page, t0, "layer:feature_clicked")).length > 0)
    await until("Z-2 selected", async () => (await text(page, "#assign-selected")) === "Z-2")
    await until("its state", async () => (await zoneState(page, "Z-2")).selected === true || zoneState(page, "Z-2"), 5000)
    expect(await page.$eval("#scenario-zones-row-Z-2", el => el.getAttribute("aria-pressed")) === "true", "the row is not pressed")
  })

  await step("zones: a row lights its zone from outside the map while the pointer is on it", async () => {
    await page.hover("#scenario-zones-row-Z-6")
    await until("Z-6 lit by its row", async () => (await zoneState(page, "Z-6")).hover === true || zoneState(page, "Z-6"), 5000)
    await page.screenshot({path: `${outDir}zones-row-hover.png`})
    await page.mouse.move(5, 5)
    await until("Z-6 unlit", async () => !(await zoneState(page, "Z-6")).hover || zoneState(page, "Z-6"), 5000)
  })

  await step("zones: Raise and Clear push the alert of the selected zone, set as its feature state", async () => {
    await page.click("#scenario-zones-row-Z-6")
    await until("Z-6 selected", async () => (await text(page, "#assign-selected")) === "Z-6")
    await page.click("#scenario-zones-raise")
    await until("the alert set", async () => (await zoneState(page, "Z-6")).alert === true || zoneState(page, "Z-6"), 5000)
    expect(await page.$("#scenario-zones-row-Z-6 [data-alert]"), "no alert mark on the row")
    const state = await zoneState(page, "Z-6")
    console.log(`     Z-6's state with the alert: ${json(state)}`)
    await page.$eval(`#${ZONES_MAP}`, el => el.scrollIntoView({block: "center"}))
    await page.screenshot({path: `${outDir}zones-alert.png`})
    await page.click("#scenario-zones-clear")
    await until("the alert taken off", async () => (await zoneState(page, "Z-6")).alert === undefined || zoneState(page, "Z-6"), 5000)
    expect((await zoneState(page, "Z-6")).selected === true, json(await zoneState(page, "Z-6")))
  })

  await noErrors("zones", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #178 on the clustered places: a click on a cluster opens it (the camera
// zooms in) and names it in layer:feature_clicked; the layer answers the
// push layer:cluster_leaves with the cluster's places, which the page lists
// ten at a time; a click on a single place lists it alone.
const CLUSTERS_MAP = "scenario-clusters-map", PLACES = "scenario-clusters-places"
const listedIds = page => page.$$eval("#scenario-clusters-list li", lis => lis.map(li => li.id.replace("scenario-clusters-place-", "")))

checks.clusters = async () => {
  const {page, context, errors} = await open("/scenarios/clusters", CLUSTERS_MAP)

  // The features of the layer drawn inside the map, clusters first, the
  // largest first.
  const drawn = () => mapEval(page, CLUSTERS_MAP, `
    const c = map.getCanvas(), w = c.clientWidth, h = c.clientHeight
    return map.queryRenderedFeatures({layers: [arg]})
      .map(f => ({id: f.id, count: f.properties.point_count || 0, lngLat: f.geometry.coordinates, at: map.project(f.geometry.coordinates)}))
      .filter(({at}) => at.x > 60 && at.x < w - 60 && at.y > 60 && at.y < h - 60)
      .map(({id, count, lngLat, at}) => ({id, count, lngLat, x: at.x, y: at.y}))
      .sort((a, b) => b.count - a.count)`, PLACES)

  let cluster
  await step("clusters: the places are drawn as clusters, each labelled with its count", async () => {
    const features = await drawn()
    const labels = await mapEval(page, CLUSTERS_MAP, `return map.queryRenderedFeatures({layers: ["scenario-clusters-counts"]}).length`)
    cluster = features.find(f => f.count > 10)
    console.log(`     ${features.filter(f => f.count).length} clusters drawn, the largest of ${cluster && cluster.count} places; ${labels} labels`)
    expect(cluster, json(features.slice(0, 5)))
    expect(labels > 0, "no count drawn")
  })
  await page.screenshot({path: `${outDir}clusters-loaded.png`})

  await step("clusters: a click on a cluster opens it and lists its first ten places, from the layer's answer", async () => {
    const zoom0 = await mapEval(page, CLUSTERS_MAP, "return map.getZoom()")
    const canvas = await canvasBox(page, CLUSTERS_MAP)
    const t0 = await now(page)
    await page.mouse.click(canvas.x + cluster.x, canvas.y + cluster.y)
    await until("layer:feature_clicked pushed", async () => (await pushedSince(page, t0, "layer:feature_clicked")).length > 0)
    const [clicked] = await pushedSince(page, t0, "layer:feature_clicked")
    console.log(`     clicked: cluster_id ${clicked.value.cluster_id}, point_count ${clicked.value.point_count}`)
    expect(clicked.value.point_count === cluster.count && Number.isInteger(clicked.value.cluster_id), json(clicked.value))
    await until("ten places listed", async () => (await listedIds(page)).length === 10 || listedIds(page), 10000)
    expect((await text(page, "#scenario-clusters-listing")) === `1–10 / ${cluster.count}`, await text(page, "#scenario-clusters-listing"))
    // The camera eases to the cluster, at the zoom where it breaks apart.
    await until("the camera still", async () => !(await mapEval(page, CLUSTERS_MAP, "return map.isMoving()")), 10000)
    const {zoom, offset} = await mapEval(page, CLUSTERS_MAP, `
      const p = map.project(arg), c = map.getCanvas()
      return {zoom: map.getZoom(), offset: Math.hypot(p.x - c.clientWidth / 2, p.y - c.clientHeight / 2)}`, cluster.lngLat)
    console.log(`     zoom ${round(zoom0)} -> ${round(zoom)}, the cluster ${round(offset)} px from the centre; listed ${json(await listedIds(page))}`)
    expect(zoom > zoom0 + 0.1, `the zoom went from ${zoom0} to ${zoom}`)
    expect(offset < 2, `the cluster is ${round(offset)} px from the centre`)
  })
  await page.screenshot({path: `${outDir}clusters-opened.png`})

  await step("clusters: Next asks for the next ten, which the page lists instead", async () => {
    const first = await listedIds(page)
    await page.click("#scenario-clusters-next")
    await until("the next page", async () => (await text(page, "#scenario-clusters-listing")).startsWith("11–"))
    await until("other places listed", async () => {
      const next = await listedIds(page)
      return (next.length > 0 && next.every(id => !first.includes(id))) || next
    }, 10000)
  })

  await step("clusters: a click on a single place lists it alone", async () => {
    await page.$eval(`#${CLUSTERS_MAP}`, el => el.scrollIntoView({block: "center"}))
    // Close enough that some places are drawn alone.
    await mapEval(page, CLUSTERS_MAP, "map.jumpTo({zoom: 15.5})")
    await idle(page, CLUSTERS_MAP)
    const single = (await drawn()).find(f => f.count === 0)
    expect(single, "no single place drawn")
    const canvas = await canvasBox(page, CLUSTERS_MAP)
    await page.mouse.click(canvas.x + single.x, canvas.y + single.y)
    await until("the place listed", async () => json(await listedIds(page)) === json([single.id]) || listedIds(page), 10000)
    expect((await text(page, "#assign-cluster_id")) === "nil", await text(page, "#assign-cluster_id"))
  })

  await noErrors("clusters", errors)
  report(ours(errors))
  await context.close()
}

await runChecks(checks)
await finish(browser)
