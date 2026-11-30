// What MaplibreX 0.4.0 changes, seen in the browser: a component pushes only
// the events its `events` attribute names (#45), <.sky> sets MapLibre's sky
// (#14), and several <.deckgl_layer> draw on one map, each picked object
// pushed by the component whose layer it is (#11).
//   node test/browser/checks/release-0-4-0.mjs [events] [sky] [deckgl]
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

// In every page, before the app: records each event the page pushes to its
// LiveViews (LiveView's "event" messages), on the page's clock; and reads
// the colour of the map's top centre pixel right after MapLibre has drawn a
// frame (in its "render" event, before the frame is shown).
const pageHelpers = () => {
  window.__pushed = []
  const Native = window.WebSocket
  window.WebSocket = class extends Native {
    send(data) {
      try {
        const [, , , kind, payload] = JSON.parse(data)
        if (kind === "event" && payload && payload.event) window.__pushed.push({t: performance.now(), event: payload.event})
      } catch (_) {}
      return super.send(data)
    }
  }
  window.__topPixel = map => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no frame drawn in 30 s")), 30000)
    map.once("render", () => {
      clearTimeout(timer)
      const gl = map.painter.context.gl
      const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING)
      if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      const px = new Uint8Array(4)
      gl.readPixels(Math.round(gl.drawingBufferWidth / 2), gl.drawingBufferHeight - 2, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px)
      if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound)
      resolve([...px])
    })
    map.triggerRepaint()
  })
  // Resolves once the map has stopped moving, after the timers its last
  // move started (MaplibreX sends map:moved 150 ms after a move ends): a
  // timer set later fires after them.
  window.__settled = map => new Promise(resolve => {
    const done = () => setTimeout(() => (map.isMoving() ? map.once("moveend", done) : resolve()), 500)
    map.isMoving() ? map.once("moveend", done) : done()
  })
}

async function open(path, mapId) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}})
  await context.addInitScript(pageHelpers)
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const errors = []
  page.on("console", m => { if (m.type() === "error") errors.push(`console: ${m.text()}`) })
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
const config = (page, id) => page.$eval(`#${id}`, el => JSON.parse(el.dataset.config))
const pushedSince = (page, t0) => page.evaluate(t0 => window.__pushed.filter(p => p.t >= t0).map(p => p.event), t0)
const now = page => page.evaluate(() => performance.now())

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

// Sets a range input as dragging it would, which LiveView sends as phx-change.
const slide = (page, selector, value) => page.$eval(selector, (el, value) => {
  el.value = String(value)
  el.dispatchEvent(new Event("input", {bubbles: true}))
}, value)

function report(errors) {
  const relevant = errors.filter(e => !e.includes("favicon"))
  console.log(`     console errors: ${relevant.length}`)
  for (const e of relevant) console.log(`       ${e.slice(0, 300)}`)
}

const checks = {}

// ---------------------------------------------------------------------------
// #45: a component pushes only the events its `events` attribute names. The
// demo's maps all ask for map:error, which they show over the map; the
// navigation control example's asks for nothing else, and its full-screen
// button for nothing. The scale control example's map also asks for
// map:moved: the same gestures there show that the recorder sees a push.
const pan = async (page, mapId) => {
  const box = await page.$eval(`#${mapId}`, el => { const r = el.getBoundingClientRect(); return {x: r.left + r.width / 2, y: r.top + r.height / 2} })
  await page.mouse.move(box.x, box.y)
  await page.mouse.down()
  for (let i = 1; i <= 10; i++) await page.mouse.move(box.x - 15 * i, box.y + 6 * i)
  await page.mouse.up()
  await page.mouse.wheel(0, -400)
  await page.mouse.click(box.x + 40, box.y - 40)
  return box
}

checks.events = async () => {
  {
    const mapId = "example-scale-map"
    const {page, context, errors} = await open("/components/scale_control", mapId)
    await step("events (control): a map that names map:moved pushes it once panned", async () => {
      const events = (await config(page, mapId)).events
      expect(json(events) === json(["map:moved", "map:error"]), `events ${json(events)}`)
      const t0 = await now(page)
      await pan(page, mapId)
      await until("map:moved pushed", async () => (await pushedSince(page, t0)).includes("map:moved"))
      console.log(`     pushed: ${json(await pushedSince(page, t0))}`)
    })
    report(errors)
    await context.close()
  }
  const mapId = "example-navigation-map"
  const {page, context, errors} = await open("/components/navigation_control", mapId)
  await step("events: the map names only map:error and its full-screen button nothing", async () => {
    const map = (await config(page, mapId)).events
    const fullscreen = (await config(page, "example-navigation-fullscreen")).events
    expect(json(map) === json(["map:error"]) && json(fullscreen) === "[]", json({map, fullscreen}))
  })
  await step("events: panned, zoomed and clicked, that map pushes nothing; the example's own event goes", async () => {
    const t0 = await now(page)
    const before = await mapEval(page, mapId, "return map.getCenter().toArray().concat(map.getZoom())")
    await pan(page, mapId)
    await mapEval(page, mapId, "return window.__settled(map)")
    const after = await mapEval(page, mapId, "return map.getCenter().toArray().concat(map.getZoom())")
    // A push of the example's own after the gestures: the socket sends in
    // order, so anything the map pushed is in the record before it.
    await page.click("#example-navigation-position-bottom-left")
    await until("the position reply", async () => (await text(page, "#assign-position")) === "bottom-left")
    const pushed = await pushedSince(page, t0)
    console.log(`     moved ${json(before)} -> ${json(after)}; pushed ${json(pushed)}`)
    expect(json(before) !== json(after), "the map did not move")
    expect(json(pushed) === json(["position"]), `pushed ${json(pushed)}`)
  })
  await page.screenshot({path: `${outDir}events-navigation.png`})
  report(errors)
  await context.close()
}

// ---------------------------------------------------------------------------
// #14: <.sky> sets MapLibre's sky (map.getSky()), drawn above the horizon of
// a map pitched past about 69 degrees: the sky example opens at 80.
const near = (px, [r, g, b], tolerance = 16) =>
  px[3] === 255 && Math.abs(px[0] - r) <= tolerance && Math.abs(px[1] - g) <= tolerance && Math.abs(px[2] - b) <= tolerance
const DAY = [0x19, 0x9e, 0xf3]
const NIGHT = [0x0b, 0x10, 0x26]

checks.sky = async () => {
  const mapId = "example-sky-map"
  const {page, context, errors} = await open("/components/sky", mapId)
  const sky = () => mapEval(page, mapId, "const s = map.getSky(); return s ? s['sky-color'] : null")
  const top = () => mapEval(page, mapId, "return window.__topPixel(map)")

  await step("sky: <.sky> sets MapLibre's sky, and sky:enabled reaches the LiveView", async () => {
    await until("the sky set and reported", async () =>
      (await sky()) === "#199EF3" && (await text(page, "#assign-status")) === "enabled")
  })
  await step("sky: a frame drawn at pitch 80 shows the sky's colour above the horizon", async () => {
    await mapEval(page, mapId, "return window.__settled(map)")
    const px = await top()
    console.log(`     pitch ${await mapEval(page, mapId, "return map.getPitch()")}; top centre ${json(px)}`)
    expect(near(px, DAY), `top centre ${json(px)}, not ${json(DAY)}`)
  })
  await page.screenshot({path: `${outDir}sky-day.png`})

  await step("sky: the night palette changes the sky in place, and the next frame shows it", async () => {
    await page.click("#example-sky-palette-night")
    await until("the night sky set", async () => (await sky()) === "#0b1026")
    const px = await top()
    expect(near(px, NIGHT), `top centre ${json(px)}, not ${json(NIGHT)}`)
  })
  await page.screenshot({path: `${outDir}sky-night.png`})

  await step("sky: at pitch 40 the horizon is out of view, and the map fills the frame", async () => {
    await slide(page, "#example-sky-options input[name=pitch]", 40)
    await until("pitch 40", async () => (await mapEval(page, mapId, "return map.getPitch()")) === 40)
    await mapEval(page, mapId, "return window.__settled(map)")
    const px = await top()
    expect((await sky()) === "#0b1026" && px[3] === 255 && !near(px, NIGHT, 60), `sky ${await sky()}, top centre ${json(px)}`)
  })

  await step("sky: :if takes it off: no sky on the map, sky:disabled, nothing drawn above the horizon", async () => {
    await slide(page, "#example-sky-options input[name=pitch]", 80)
    await until("pitch 80", async () => (await mapEval(page, mapId, "return map.getPitch()")) === 80)
    await page.click("#example-sky-options input[name=enabled][type=checkbox]")
    await until("the sky taken off and reported", async () =>
      (await sky()) === null && (await text(page, "#assign-status")) === "disabled")
    await mapEval(page, mapId, "return window.__settled(map)")
    const px = await top()
    expect(!near(px, NIGHT, 60) && !near(px, DAY, 60), `top centre ${json(px)}`)
    console.log(`     top centre without a sky: ${json(px)}`)
  })
  await page.screenshot({path: `${outDir}sky-off.png`})
  report(errors)
  await context.close()
}

// ---------------------------------------------------------------------------
// #11: every <.deckgl_layer> on a map draws through its one MapLibreOverlay,
// in the order of the components (the arcs last, over the others), and
// deck.gl calls the picking callbacks of the layer it picked, which push
// through that layer's component.
const SCATTER = "scenario-deckgl-scatter"
const ARCS = "scenario-deckgl-arcs"

// In the page: a pixel of the map's canvas (CSS pixels) where the overlay
// picks layer `id` on the pixel and on the eight around it, so a click a
// pixel off still lands on it. Candidates are the scatterplot's points for
// the scatterplot, and a grid over the canvas for the arcs.
const findTarget = (page, mapId, id) => mapEval(page, mapId, `
  const overlay = map._controls.find(c => c._deck)
  const pick = (x, y) => { const hit = overlay.pickObject({x, y, radius: 0}); return hit ? hit.layer.id : null }
  const solid = (x, y) => pick(x, y) === arg && [-1, 0, 1].every(dx => [-1, 0, 1].every(dy => pick(x + dx, y + dy) === arg))
  // Inside the canvas and the window, where a click can reach it.
  const {width, height, top} = map.getCanvas().getBoundingClientRect()
  const inside = (x, y) => x > 20 && y > 20 && x < width - 20 && y < height - 20 && top + y > 20 && top + y < window.innerHeight - 20
  if (arg === "${SCATTER}") {
    for (const p of JSON.parse(document.getElementById(arg).dataset.config).data) {
      const q = map.project(p.coordinates), x = Math.round(q.x), y = Math.round(q.y)
      if (inside(x, y) && solid(x, y)) return {x, y}
    }
  } else {
    for (let y = 30; y < height - 30; y += 7) for (let x = 30; x < width - 30; x += 7) if (inside(x, y) && solid(x, y)) return {x, y}
  }
  return null`, id)

checks.deckgl = async () => {
  const mapId = "scenario-deckgl-map"
  const {page, context, errors} = await open("/scenarios/deckgl", mapId)
  const overlays = () => mapEval(page, mapId, `return map._controls.filter(c => c._deck).map(c => ({
    name: c.constructor.name,
    layers: c._deck.props.layers.map(l => l.id),
    loaded: c._deck.layerManager ? c._deck.layerManager.getLayers().filter(l => l.isLoaded).map(l => l.id) : []
  }))`)

  await step("deckgl: the scatterplot joins the arcs: one overlay draws both, the arcs last, both loaded", async () => {
    await until("the arcs loaded", async () => (await text(page, "#assign-status")) === "loaded")
    await page.click("#scenario-deckgl-layer-scatter")
    await until("both layers on the overlay and loaded", async () => {
      const o = await overlays()
      return o.length === 1 && json(o[0].layers) === json([SCATTER, ARCS]) &&
        [SCATTER, ARCS].every(id => o[0].loaded.includes(id)) && (await text(page, "#assign-status")) === "loaded" || o
    })
    console.log(`     ${json(await overlays())}; readout layers: ${await text(page, "#assign-layers")}`)
  })
  await page.$eval(`#${mapId}`, el => el.scrollIntoView({block: "center"}))
  await mapEval(page, mapId, "return window.__settled(map)")
  await page.screenshot({path: `${outDir}deckgl-arcs-and-scatter.png`})

  let targets
  await step("deckgl: both layers are drawn together: each is picked where it is drawn", async () => {
    targets = {[SCATTER]: await findTarget(page, mapId, SCATTER), [ARCS]: await findTarget(page, mapId, ARCS)}
    console.log(`     targets ${json(targets)}`)
    expect(targets[SCATTER] && targets[ARCS], `targets ${json(targets)}`)
  })

  for (const [id, object] of [[SCATTER, /^value: /], [ARCS, / → /]]) {
    await step(`deckgl: a click on the ${id === ARCS ? "arcs" : "scatterplot"} comes back as deckgl:click from ${id}`, async () => {
      const target = targets && targets[id]
      expect(target, "no pixel of that layer to click")
      const t0 = await now(page)
      const rect = await page.$eval(`#${mapId} canvas`, el => { const r = el.getBoundingClientRect(); return {left: r.left, top: r.top} })
      await page.mouse.click(Math.round(rect.left + target.x), Math.round(rect.top + target.y))
      await until(`${id} in the readout`, async () => (await text(page, "#assign-clicked_layer")) === id || await text(page, "#assign-clicked_layer"))
      const selected = await text(page, "#assign-selected")
      const pushed = (await pushedSince(page, t0)).filter(e => e.startsWith("deckgl:"))
      console.log(`     selected ${selected}; pushed ${json(pushed)}`)
      expect(object.test(selected) && json(pushed) === json(["deckgl:click"]), json({selected, pushed}))
    })
  }
  report(errors)
  await context.close()
}

await runChecks(checks)
await finish(browser)
