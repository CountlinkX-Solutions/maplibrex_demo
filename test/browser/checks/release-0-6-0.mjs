// What MaplibreX 0.6.0 adds, seen in the browser, on the live fleet scenario
// and two examples: <.marker transition> moves a marker through positions
// between two reports instead of jumping (#136); layer:update_data gives a
// <.geojson_layer> the changed features alone, and its `transition` moves
// its points (#137, #138); `follow` keeps a marker at the centre of the map
// while it moves and while the user zooms with the wheel, and dragging the
// map ends it with map:follow_ended (#139); <.trail> draws a line behind a
// marker and behind each point of a layer, which grows as they move (#140).
// The steps read the map's own state (the marker's position and element,
// the sources' data, the camera) on the page's animation frames, and wait
// long, so that they hold under SwiftShader.
//   node test/browser/checks/release-0-6-0.mjs [fleet] [follow] [reduced] [examples]
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

// In every page, before the app: records each event the page pushes to its
// LiveViews, and each layer:update_data the server pushes to the page, on
// the page's clock.
const pageHelpers = () => {
  window.__pushed = []
  window.__received = []
  const find = (value, found) => {
    if (Array.isArray(value)) {
      if (value.length === 2 && value[0] === "layer:update_data") found.push(value[1])
      else for (const v of value) find(v, found)
    } else if (value && typeof value === "object") {
      for (const v of Object.values(value)) find(v, found)
    }
    return found
  }
  const Native = window.WebSocket
  window.WebSocket = class extends Native {
    constructor(...args) {
      super(...args)
      this.addEventListener("message", e => {
        if (typeof e.data !== "string" || !e.data.includes('"layer:update_data"')) return
        try {
          for (const payload of find(JSON.parse(e.data), [])) window.__received.push({t: performance.now(), payload})
        } catch (_) {}
      })
    }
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
  return {page, context, errors}
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => new Function("map", "arg", body)(window.__liveMap(mapId), arg), [mapId, body, arg])

const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())
const now = page => page.evaluate(() => performance.now())
const pushedSince = (page, t0) => page.evaluate(t0 => window.__pushed.filter(p => p.t >= t0), t0)
const receivedSince = (page, t0) => page.evaluate(t0 => window.__received.filter(p => p.t >= t0), t0)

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

const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d
const stats = values => values.length
  ? {min: round(Math.min(...values)), max: round(Math.max(...values)), last: round(values[values.length - 1]), n: values.length}
  : {n: 0}

const checks = {}

// ---------------------------------------------------------------------------
// The live fleet: vans as markers, trucks as the points of a layer, a report
// every 2 s from the server's clock.
const FLEET_MAP = "scenario-fleet-map"
const VAN = id => `scenario-fleet-${id}`
const TRUCKS = "scenario-fleet-trucks"

// A van: where its marker is, in degrees, and where its element is drawn on
// the page relative to the centre of the map's canvas, in pixels.
const VAN_FRAME = `
  const marker = window.__liveHook(arg)._maplibrex_marker.marker
  const {lng, lat} = marker.getLngLat()
  const box = marker.getElement().getBoundingClientRect()
  const canvas = map.getCanvas().getBoundingClientRect()
  const dx = box.left + box.width / 2 - (canvas.left + canvas.width / 2)
  const dy = box.top + box.height / 2 - (canvas.top + canvas.height / 2)
  return {lng, lat, offset: Math.hypot(dx, dy), zoom: map.getZoom()}`

// Metres between two {lng, lat}.
const metres = (a, b) => {
  const r = Math.PI / 180, dlat = (b.lat - a.lat) * r, dlng = (b.lng - a.lng) * r
  const h = Math.sin(dlat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dlng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.sqrt(h))
}

// The line a trail draws for `id`, from its source: how many positions, and
// how long, in metres.
const trailLine = (page, mapId, trailId, id) => mapEval(page, mapId, `
  return map.getSource(arg.trail + "-source").getData().then(data => {
    const feature = data.features.find(f => f.id === arg.id)
    if (!feature) return {points: 0, metres: 0}
    const lines = feature.geometry.type === "MultiLineString" ? feature.geometry.coordinates : [feature.geometry.coordinates]
    const r = Math.PI / 180
    let length = 0, points = 0
    for (const line of lines) {
      points += line.length
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]]
        const dlat = (b[1] - a[1]) * r, dlng = (b[0] - a[0]) * r
        const h = Math.sin(dlat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dlng / 2) ** 2
        length += 2 * 6371000 * Math.asin(Math.sqrt(h))
      }
    }
    return {points, metres: Math.round(length), pieces: lines.length}
  })`, {trail: trailId, id})

// The trails a trail source holds, by id.
const trailIds = (page, mapId, trailId) => mapEval(page, mapId, `
  return map.getSource(arg + "-source").getData().then(data => data.features.map(f => f.id).sort())`, trailId)

// A truck's point as the layer's source holds it.
const truckPoint = (page, id) => mapEval(page, FLEET_MAP, `
  return map.getSource("${TRUCKS}-source").getData().then(data => {
    const f = data.features.find(f => f.properties.vehicle_id === arg)
    return f && {lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], heading: f.properties.heading}
  })`, id)

async function firstReport(page) {
  const start = await page.evaluate(id => window.__liveHook(id)._maplibrex_marker.marker.getLngLat().toArray(), VAN("VAN-1"))
  await until("the first report", async () => (await text(page, "#assign-reports")) !== "0", 60000)
  return start
}

checks.fleet = async () => {
  const {page, context, errors} = await open("/scenarios/fleet", FLEET_MAP)
  await mapEval(page, FLEET_MAP, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")

  await step("fleet: the clock starts with the map, and the vans move through positions between two reports", async () => {
    await firstReport(page)
    const frames = await sample(page, FLEET_MAP, 1800, VAN_FRAME, VAN("VAN-1"))
    const steps = frames.slice(1).map((f, i) => metres(frames[i], f))
    const distinct = new Set(frames.map(f => `${f.lng},${f.lat}`)).size
    const travelled = metres(frames[0], frames[frames.length - 1])
    console.log(`     VAN-1 over ${frames.length} frames: ${distinct} distinct positions, ${round(travelled)} m, steps ${json(stats(steps))} m`)
    expect(distinct >= 10, `${distinct} distinct positions in ${frames.length} frames`)
    // A jump covers a whole report at once. A slow frame covers more of the
    // glide than a quick one, so the limit is half a report, not a frame's worth.
    expect(Math.max(...steps) < 40, `a step of ${round(Math.max(...steps))} m: a jump (a report is 80 m)`)
    expect(travelled > 30, `moved ${round(travelled)} m in 1.8 s`)
  })

  await step("fleet: the trails grow behind the vans, and the layer's trail holds a line for each truck", async () => {
    const before = await trailLine(page, FLEET_MAP, `${VAN("VAN-1")}-trail`, VAN("VAN-1"))
    await wait(3000)
    const after = await trailLine(page, FLEET_MAP, `${VAN("VAN-1")}-trail`, VAN("VAN-1"))
    console.log(`     VAN-1's trail ${json(before)} -> ${json(after)}`)
    expect(after.metres > before.metres + 50, `${before.metres} m -> ${after.metres} m`)
    const trucks = await trailIds(page, FLEET_MAP, "scenario-fleet-truck-trails")
    console.log(`     truck trails ${json(trucks)}`)
    expect(json(trucks) === json(["TRK-1", "TRK-2", "TRK-3", "TRK-4", "TRK-5"]), json(trucks))
  })
  await page.screenshot({path: `${outDir}fleet.png`})

  // Each truck reaches a report's position as the next report arrives, and
  // moves on from there: paused, it stops at the last one.
  await step("fleet: a report's layer:update_data push moves the trucks through positions to its own, data unchanged", async () => {
    const data = await page.$eval(`#${TRUCKS}`, el => el.dataset.geojson)
    const t0 = await now(page)
    await until("a push", async () => (await receivedSince(page, t0)).length > 0, 10000)
    const [{payload}] = await receivedSince(page, t0)
    console.log(`     pushed ${payload.update.length} trucks to ${payload.layer_id}: ${json(payload.update.map(f => f.properties.vehicle_id))}`)
    expect(payload.layer_id === TRUCKS && payload.update.length === 5, json(payload).slice(0, 200))
    const seen = []
    for (let i = 0; i < 10; i++) {
      seen.push(await truckPoint(page, "TRK-1"))
      await wait(150)
    }
    const between = new Set(seen.map(p => `${p.lng},${p.lat}`)).size
    console.log(`     TRK-1 read ${seen.length} times in 1.5 s after the push: ${between} distinct positions`)
    expect(between >= 3, `${between} distinct positions`)
    await page.click("#scenario-fleet-play")
    await until("paused", async () => (await text(page, "#assign-playing")) === "false")
    await wait(500)
    const last = (await receivedSince(page, t0)).pop().payload.update.find(f => f.properties.vehicle_id === "TRK-1")
    const [lng, lat] = last.geometry.coordinates
    await until("TRK-1 at the last report's position", async () => {
      const p = await truckPoint(page, "TRK-1")
      return (Math.abs(p.lng - lng) < 1e-7 && Math.abs(p.lat - lat) < 1e-7) || p
    }, 10000)
    console.log(`     paused, TRK-1 stopped at the last report's position ${json(last.geometry.coordinates)}, heading ${last.properties.heading}`)
    expect(await page.$eval(`#${TRUCKS}`, el => el.dataset.geojson) === data, "data-geojson changed")
  })

  await step("fleet: nothing thrown, nothing logged as an error", async () => {
    expect(ours(errors).length === 0, json(ours(errors)))
  })
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #139: a click on a van makes the map follow it; the van stays at the centre
// while it moves and while the user zooms with the wheel; a drag ends it.
checks.follow = async () => {
  const {page, context, errors} = await open("/scenarios/fleet", FLEET_MAP)
  await mapEval(page, FLEET_MAP, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
  await firstReport(page)
  const canvas = await page.$eval(`#${FLEET_MAP} canvas`, el => { const r = el.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height} })

  await step("follow: a click on VAN-2 follows it: the label says so, and the van is at the centre", async () => {
    const box = await page.$eval(`#${VAN("VAN-2")}-icon`, el => { const r = el.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2} })
    const t0 = await now(page)
    await page.mouse.click(box.x, box.y)
    await until("marker:clicked pushed", async () => (await pushedSince(page, t0)).some(p => p.event === "marker:clicked"))
    await until("the label", async () => (await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "true")
    expect((await text(page, "#scenario-fleet-following")).includes("VAN-2"), await text(page, "#scenario-fleet-following"))
    await wait(1000)
    const [frame] = await sample(page, FLEET_MAP, 0, VAN_FRAME, VAN("VAN-2"))
    console.log(`     after the glide: ${round(frame.offset)} px from the centre`)
    expect(frame.offset <= 2, `${round(frame.offset)} px from the centre`)
  })

  await step("follow: the van stays at the centre on every frame while it moves", async () => {
    const frames = await sample(page, FLEET_MAP, 2500, VAN_FRAME, VAN("VAN-2"))
    const travelled = metres(frames[0], frames[frames.length - 1])
    const offsets = frames.map(f => f.offset)
    console.log(`     ${frames.length} frames, the van moved ${round(travelled)} m; offset px ${json(stats(offsets))}`)
    expect(travelled > 30, `the van moved ${round(travelled)} m`)
    expect(Math.max(...offsets) <= 2, `up to ${round(Math.max(...offsets))} px from the centre`)
  })

  // A wheel zoom with the pointer off the centre, which would zoom about the
  // pointer: the van stays at the centre while it zooms, once the zoom has
  // settled, and on the frames of the next second. The offsets of every
  // frame are printed with their time after the last wheel event. Twice:
  // the second zoom starts from the first's, closer in.
  for (const nth of ["first", "second"]) {
    await step(`follow: after a ${nth} wheel zoom off the centre, the van is at the centre and stays there`, async () => {
      const zoom0 = await mapEval(page, FLEET_MAP, "return map.getZoom()")
      const t0 = await now(page)
      await page.mouse.move(canvas.x + canvas.w * 0.25, canvas.y + canvas.h * 0.3)
      for (let i = 0; i < 4; i++) {
        await page.mouse.wheel(0, -240)
        await wait(60)
      }
      const frames = await sample(page, FLEET_MAP, 1500, VAN_FRAME, VAN("VAN-2"))
      const zooms = frames.map(f => f.zoom)
      const settledAt = frames.findIndex((f, i) => frames.slice(i).every(g => Math.abs(g.zoom - f.zoom) < 1e-6))
      const settled = frames.slice(Math.max(settledAt, 0))
      const after = settled.map(f => f.offset)
      console.log(`     zoom ${round(zoom0)} -> ${round(zooms[zooms.length - 1])}; zoom settled at frame ${settledAt} of ${frames.length} (${settled[0] ? settled[0].t : "?"} ms after the last wheel event)`)
      console.log(`     ms:offset px, every frame after the last wheel event: ${frames.map(f => `${f.t}:${round(f.offset)}`).join(" ")}`)
      console.log(`     offset px once the zoom settled: ${json(stats(after))}`)
      const later = (await sample(page, FLEET_MAP, 1000, VAN_FRAME, VAN("VAN-2"))).map(f => f.offset)
      console.log(`     offset px on the next second's frames: ${json(stats(later))}`)
      const ended = (await pushedSince(page, t0)).filter(p => p.event === "map:follow_ended")
      expect(ended.length === 0, `following ended: ${json(ended)}`)
      expect(zooms[zooms.length - 1] > zoom0 + 0.5, `the zoom went from ${zoom0} to ${zooms[zooms.length - 1]}`)
      expect(settledAt >= 0 && Math.max(...after) <= 3, `up to ${round(Math.max(...after))} px from the centre once the zoom settled`)
      expect(Math.max(...later) <= 3, `up to ${round(Math.max(...later))} px from the centre a second later`)
    })
  }
  await page.screenshot({path: `${outDir}follow-zoomed.png`})

  await step("follow: dragging the map ends following: map:follow_ended, reason user, and the page says so", async () => {
    const t0 = await now(page)
    const [x, y] = [canvas.x + canvas.w * 0.6, canvas.y + canvas.h * 0.6]
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + 180, y + 90, {steps: 12})
    await page.mouse.up()
    await until("map:follow_ended pushed", async () => (await pushedSince(page, t0)).some(p => p.event === "map:follow_ended"))
    const ended = (await pushedSince(page, t0)).filter(p => p.event === "map:follow_ended")
    console.log(`     pushed ${json(ended.map(p => p.value))}`)
    expect(ended.length === 1 && ended[0].value.reason === "user" && ended[0].value.markerId === VAN("VAN-2"), json(ended))
    await until("the label cleared", async () => (await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "false")
    expect((await text(page, "#assign-follow_ended")) === "user", await text(page, "#assign-follow_ended"))
    expect(await page.$(`#${VAN("VAN-2")}-icon[data-followed]`) === null, "the van is still ringed")
    // The camera stays where the user put it while the van moves on.
    await wait(2500)
    const [frame] = await sample(page, FLEET_MAP, 0, VAN_FRAME, VAN("VAN-2"))
    console.log(`     2.5 s later the van is ${round(frame.offset)} px from the centre`)
    expect(frame.offset > 50, `the van is ${round(frame.offset)} px from the centre: the map still follows it`)
  })
  await page.screenshot({path: `${outDir}follow-ended.png`})

  await step("follow: nothing thrown, nothing logged as an error", async () => {
    expect(ours(errors).length === 0, json(ours(errors)))
  })
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// prefers-reduced-motion: reduce: the vehicles jump from one report to the
// next, and the page still follows a van.
checks.reduced = async () => {
  const {page, context, errors} = await open("/scenarios/fleet", FLEET_MAP, {reducedMotion: "reduce"})
  await mapEval(page, FLEET_MAP, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
  await firstReport(page)

  await step("reduced: the vans jump from report to report, with no position between", async () => {
    const frames = await sample(page, FLEET_MAP, 2600, VAN_FRAME, VAN("VAN-1"))
    const distinct = new Set(frames.map(f => `${f.lng},${f.lat}`)).size
    console.log(`     VAN-1 over ${frames.length} frames: ${distinct} distinct positions`)
    expect(distinct >= 2 && distinct <= 3, `${distinct} distinct positions`)
  })

  await step("reduced: the follow button follows VAN-3, the van at the centre after its jumps", async () => {
    await page.click("#scenario-fleet-follow-VAN-3")
    await until("the label", async () => (await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "true")
    await wait(2500)
    const offsets = (await sample(page, FLEET_MAP, 2500, VAN_FRAME, VAN("VAN-3"))).map(f => f.offset)
    const sorted = [...offsets].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    console.log(`     offset px ${json(stats(offsets))}, median ${round(median)}`)
    expect(median <= 2 && offsets[offsets.length - 1] <= 2, `median ${round(median)} px, last ${round(offsets[offsets.length - 1])} px from the centre`)
    expect(ours(errors).length === 0, json(ours(errors)))
  })
  await page.screenshot({path: `${outDir}reduced-motion.png`})
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// The examples: the trail of <.trail>'s courier grows; the geojson example's
// point, pushed with layer:update_data, moves through positions to the one
// pushed.
checks.examples = async () => {
  const trail = await open("/components/trail", "example-trail-map")
  await step("examples: the courier's trail grows as it goes round", async () => {
    await mapEval(trail.page, "example-trail-map", "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
    await until("a corner reached", async () => (await text(trail.page, "#assign-corner")) !== "0", 30000)
    const before = await trailLine(trail.page, "example-trail-map", "example-trail", "example-trail-courier")
    await wait(3000)
    const after = await trailLine(trail.page, "example-trail-map", "example-trail", "example-trail-courier")
    console.log(`     trail ${json(before)} -> ${json(after)}`)
    expect(after.metres > before.metres + 100, `${before.metres} m -> ${after.metres} m`)
    expect(ours(trail.errors).length === 0, json(ours(trail.errors)))
  })
  await trail.page.screenshot({path: `${outDir}trail-example.png`})
  report(ours(trail.errors))
  await trail.context.close()

  const geo = await open("/components/geojson_layer", "example-geojson-map")
  await step("examples: a point pushed with layer:update_data moves through positions to the one pushed", async () => {
    await mapEval(geo.page, "example-geojson-map", "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
    await geo.page.click("#example-geojson-send-push")
    await until("push chosen", async () => (await text(geo.page, "#assign-send")) === "layer:update_data")
    const t0 = await now(geo.page)
    await geo.page.click("#example-geojson-move")
    await until("the push", async () => (await receivedSince(geo.page, t0)).length > 0, 10000)
    const [{payload}] = await receivedSince(geo.page, t0)
    const target = payload.update[0].geometry.coordinates
    const frames = await sample(geo.page, "example-geojson-map", 1500, `
      const f = map.querySourceFeatures("example-geojson-points-source").find(f => f.id === 1)
      return f ? {lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1]} : {}`)
    const seen = frames.filter(f => f.lng !== undefined)
    const distinct = new Set(seen.map(f => `${f.lng.toFixed(6)},${f.lat.toFixed(6)}`)).size
    const last = seen[seen.length - 1]
    console.log(`     pushed ${json(payload.update.map(f => f.id))} to ${json(target)}; point 1 in ${distinct} distinct positions, last ${json(last)}`)
    expect(distinct >= 5, `${distinct} distinct positions`)
    // querySourceFeatures reads the point back from its tile, to about 1e-5 degrees.
    expect(Math.abs(last.lng - target[0]) < 1e-4 && Math.abs(last.lat - target[1]) < 1e-4, `ended at ${json(last)}`)
    expect(ours(geo.errors).length === 0, json(ours(geo.errors)))
  })
  report(ours(geo.errors))
  await geo.context.close()
}

await runChecks(checks)
await finish(browser)
