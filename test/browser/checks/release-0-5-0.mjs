// What MaplibreX 0.5.0 adds, seen in the browser: <.draw> draws and edits
// shapes with Terra Draw, and the reply to draw:created gives a drawn shape
// the LiveView's id (#121, #131); <.marker> is drawn as its slot content and
// popup_offset keeps its popup off it (#122, #125); <.image> gives symbol
// layers an icon from a URL, tinted with sdf, and a pulsing dot (#123).
// The steps read the map's own state (Terra Draw's snapshot through the
// drawing's hook, queryRenderedFeatures, hasImage, the image's pixels) rather
// than count frames, and wait long, so that they hold under SwiftShader.
//   node test/browser/checks/release-0-5-0.mjs [draw] [marker] [image]
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

// In every page, before the app: records each event the page pushes to its
// LiveViews (LiveView's "event" messages), on the page's clock.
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

// The page's errors and MaplibreX's: a request to the basemap's services
// that fails (a resource the browser could not load, or MapLibre's AJAXError
// for a tile) is theirs, not the demo's. Each error ends in " @ " and where
// it was logged from.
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

const checks = {}

// ---------------------------------------------------------------------------
// #121, #131: the draw example is a geofence editor. Its toolbar sets the
// mode; a polygon drawn with the pointer is pushed as draw:created, the
// LiveView replies with the next integer id, and the shape on the map takes
// it: one shape, under that id, listed in the readout.
const DRAW_MAP = "example-draw-map", DRAW = "example-draw"

// Terra Draw's shapes, from its snapshot, through the drawing's hook: the
// shapes only, not the guide points of a selection.
const shapes = page => page.evaluate(id => {
  const draw = window.__liveHook(id)._maplibrex_draw.session.draw
  return draw.getSnapshot()
    .filter(f => ["polygon", "rectangle", "circle", "linestring", "line", "point"].includes(f.properties.mode))
    .map(f => ({id: f.id, mode: f.properties.mode, type: f.geometry.type, radius: f.properties.radius}))
}, DRAW)
const drawMode = page => page.evaluate(id => window.__liveHook(id)._maplibrex_draw.session.draw.getMode(), DRAW)
// The ids of the shapes the map draws on the drawing's polygon layer.
const rendered = page => mapEval(page, DRAW_MAP, `
  return [...new Set(map.queryRenderedFeatures({layers: ["${DRAW}-polygon"]}).map(f => f.id))].sort()`)

checks.draw = async () => {
  const {page, context, errors} = await open("/components/draw", DRAW_MAP)

  await step("draw: Terra Draw starts on the map with the two geofences of features, under their ids", async () => {
    await until("Terra Draw started", () => page.evaluate(id => {
      const drawing = window.__liveHook(id)._maplibrex_draw
      return !!(drawing && drawing.session && drawing.session.started)
    }, DRAW), 60000)
    const s = await shapes(page)
    console.log(`     shapes ${json(s)}`)
    expect(json(s.map(f => f.id)) === json([1, 2]), `ids ${json(s.map(f => f.id))}`)
    const circle = s.find(f => f.id === 2)
    expect(circle.mode === "circle" && circle.type === "Polygon" && circle.radius === 400, `circle ${json(circle)}`)
  })

  await step("draw: the given geofences are drawn: the depot polygon and the station circle on the polygon layer", async () => {
    await mapEval(page, DRAW_MAP, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
    await until("both geofences rendered", async () => json(await rendered(page)) === json([1, 2]) || await rendered(page))
  })
  await page.screenshot({path: `${outDir}draw-given.png`})

  // Since MaplibreX 0.7.1 the example opens on the drawing's own toolbar
  // (#175); the page's buttons, which 0.5.0 drew, are one choice away.
  await step("draw: the polygon tool sets the mode, and its button shows as active", async () => {
    await page.click(`#${DRAW}-setter-buttons`)
    await page.waitForSelector(`#${DRAW}-tool-polygon-button`)
    await page.click(`#${DRAW}-tool-polygon-button`)
    await until("mode polygon", async () => (await config(page, DRAW)).mode === "polygon" && (await drawMode(page)) === "polygon")
    const active = await page.$eval(`#${DRAW}-tool-polygon-button`, el => el.classList.contains("maplibregl-ctrl-active"))
    expect(active, "the polygon button is not active")
    expect((await text(page, "#assign-mode")) === "polygon", `readout ${await text(page, "#assign-mode")}`)
  })

  // Four corners west of the Saône, where no geofence is, clicked with the
  // pointer; a click on the first corner closes the polygon.
  let t0
  await step("draw: a polygon drawn with the pointer is pushed once as draw:created", async () => {
    const box = await page.$eval(`#${DRAW_MAP} canvas`, el => { const r = el.getBoundingClientRect(); return {x: r.left, y: r.top, w: r.width, h: r.height} })
    const corners = [[0.1, 0.18], [0.26, 0.14], [0.28, 0.46], [0.12, 0.5]].map(([fx, fy]) => [Math.round(box.x + fx * box.w), Math.round(box.y + fy * box.h)])
    t0 = await now(page)
    for (const [x, y] of [...corners, corners[0]]) {
      await page.mouse.move(x, y, {steps: 8})
      await wait(150)
      await page.mouse.click(x, y)
      await wait(300)
    }
    await until("draw:created pushed", async () => (await pushedSince(page, t0)).includes("draw:created"), 30000)
    // The events 0.5.0 has: draw:started, which 0.7.1 adds (#176), comes
    // before draw:created, and is checked by release-0-7-1.mjs.
    const pushed = (await pushedSince(page, t0)).filter(e => ["draw:created", "draw:updated", "draw:deleted"].includes(e))
    console.log(`     pushed ${json(pushed)}`)
    expect(json(pushed) === json(["draw:created"]), `pushed ${json(pushed)}`)
  })

  await step("draw: the LiveView's reply gives it id 3: one new shape, listed as 3 polygon, and drawn once", async () => {
    await until("listed as 3", async () => (await page.$(`#${DRAW}-fence-3`)) !== null)
    const listed = await text(page, `#${DRAW}-fence-3`)
    expect(/^3\s+polygon$/.test(listed), `listed "${listed}"`)
    await until("Terra Draw holds 1, 2 and 3", async () => json((await shapes(page)).map(f => f.id)) === json([1, 2, 3]) || (await shapes(page)).map(f => f.id))
    const s = await shapes(page)
    console.log(`     shapes ${json(s)}`)
    expect(s.filter(f => f.mode === "polygon").length === 2, `polygons ${json(s)}`)
    const features = await page.$eval(`#${DRAW}`, el => JSON.parse(el.dataset.features).map(f => f.id))
    expect(json(features) === json([1, 2, 3]), `features ${json(features)}`)
    await until("drawn once, under 3", async () => json(await rendered(page)) === json([1, 2, 3]) || await rendered(page))
    expect((await text(page, "#assign-geofences")) === "3", `readout ${await text(page, "#assign-geofences")}`)
  })
  await page.screenshot({path: `${outDir}draw-drawn.png`})

  await step("draw: nothing thrown, nothing logged as an error", async () => {
    expect(ours(errors).length === 0, json(ours(errors)))
  })
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #122, #125: the marker example draws its marker as MapLibre's default pin
// or, with a slot, as a pulsing dot of the page's own CSS. The dot is the
// slot's own element, inside the marker MapLibre places; its popup opens
// above it, off it, with popup_offset. The ring pulses with a CSS animation,
// and holds still for a visitor who asks for less motion.
const MARKER_MAP = "example-marker-map", MARKER = "example-marker"

// What MapLibre's marker element holds: the default pin's SVG, or the dot.
const markerShows = page => page.evaluate(id => {
  const state = window.__liveHook(id)._maplibrex_marker
  const element = state.marker.getElement()
  const dot = document.getElementById(`${id}-dot`)
  return {
    pin: !!element.querySelector(":scope > svg"),
    dot: !!dot && element.contains(dot),
    dots: document.querySelectorAll(`#${id}-dot`).length
  }
}, MARKER)
// The ring's animation and look, as the browser computes them.
const ring = page => page.$eval(`#${MARKER}-dot-ring`, el => {
  const s = getComputedStyle(el)
  return {animation: s.animationName, opacity: Number(s.opacity), scale: s.scale}
})

async function showDot(page) {
  await page.click(`#${MARKER}-content-dot`)
  await until("the dot in the marker", async () => {
    const shows = await markerShows(page).catch(e => ({error: e.message}))
    return (shows.dot && !shows.pin && shows.dots === 1) || shows
  })
}

checks.marker = async () => {
  const {page, context, errors} = await open("/components/marker", MARKER_MAP)

  await step("marker: at first the marker is MapLibre's default pin", async () => {
    await until("the marker on the map", async () => (await markerShows(page)).pin || await markerShows(page))
  })

  await step("marker: the dot button draws it as its slot content, the dot, in place of the pin", async () => {
    await showDot(page)
    console.log(`     ${json(await markerShows(page))}`)
  })

  await step("marker: the dot's ring pulses with a CSS animation", async () => {
    const r = await ring(page)
    console.log(`     ring ${json(r)}`)
    expect(r.animation === "ping", `ring ${json(r)}`)
  })

  await step("marker: a click on the dot opens its popup above the dot, its tip clear of it", async () => {
    await mapEval(page, MARKER_MAP, "return new Promise(r => map.isMoving() ? map.once('moveend', r) : r())")
    await page.click(`#${MARKER}-dot`)
    await until("the popup open", () => page.evaluate(id => window.__liveHook(id)._maplibrex_marker.marker.getPopup().isOpen(), MARKER))
    const boxes = await page.evaluate(id => {
      const popup = window.__liveHook(id)._maplibrex_marker.marker.getPopup().getElement()
      const box = el => { const r = el.getBoundingClientRect(); return {top: r.top, bottom: r.bottom, left: r.left, right: r.right} }
      return {popup: box(popup), dot: box(document.getElementById(`${id}-dot`)), text: popup.innerText.trim(), anchor: [...popup.classList].find(c => c.startsWith("maplibregl-popup-anchor-"))}
    }, MARKER)
    console.log(`     ${json(boxes)}`)
    expect(boxes.text.startsWith("Drag me to a new place."), `popup text "${boxes.text}"`)
    expect(boxes.anchor === "maplibregl-popup-anchor-bottom", `anchor ${boxes.anchor}`)
    expect(boxes.popup.bottom <= boxes.dot.top + 0.5, `the popup's bottom ${boxes.popup.bottom} is below the dot's top ${boxes.dot.top}`)
  })
  await page.screenshot({path: `${outDir}marker-dot-popup.png`})

  await step("marker: nothing thrown, nothing logged as an error", async () => {
    expect(ours(errors).length === 0, json(ours(errors)))
  })
  report(ours(errors))
  await context.close()

  const still = await open("/components/marker", MARKER_MAP, {reducedMotion: "reduce"})
  await step("marker (reduced motion): the dot's ring is shown, and does not pulse", async () => {
    await showDot(still.page)
    const r = await ring(still.page)
    console.log(`     ring ${json(r)}`)
    expect(r.animation === "none" && r.opacity > 0, `ring ${json(r)}`)
    expect(ours(still.errors).length === 0, json(ours(still.errors)))
  })
  report(ours(still.errors))
  await still.context.close()
}

// ---------------------------------------------------------------------------
// #123: the image example registers an SVG of the demo's as an sdf icon,
// which a symbol layer tints and turns to each vehicle's heading, and a
// pulsing image, which a second layer draws under the vehicles in alert.
// The pulse is read in the image MapLibre holds (style.getImage), frame by
// frame: it changes from one frame to the next, and holds still for a
// visitor who asks for less motion, still drawn.
const IMAGE_MAP = "example-image-map", ICON = "example-image-vehicle", PULSE = "example-image-alert"
const VEHICLES = "example-image-vehicles", ALERTS = "example-image-alerts"

// The image `id` as MapLibre holds it: size, sdf, and how much of it is drawn
// (the sum of its alpha); null while it is not on the map.
const image = (page, id) => mapEval(page, IMAGE_MAP, `
  const image = map.style.getImage(arg)
  if (!map.hasImage(arg) || !image) return null
  const {width, height, data} = image.data
  let alpha = 0
  for (let i = 3; i < data.length; i += 4) alpha += data[i]
  return {width, height, sdf: !!image.sdf, pixelRatio: image.pixelRatio, alpha, animated: !!image.userImage}`, id)
// A hash of the pulse's pixels in the next frame MapLibre draws, and the
// colour of its centre, the dot.
const pulseFrame = page => mapEval(page, IMAGE_MAP, `
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no frame drawn in 30 s")), 30000)
    map.once("render", () => {
      clearTimeout(timer)
      const {width, height, data} = map.style.getImage(arg).data
      let hash = 0
      for (let i = 0; i < data.length; i++) hash = (hash * 31 + data[i]) >>> 0
      const c = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4
      resolve({hash, centre: [data[c], data[c + 1], data[c + 2], data[c + 3]]})
    })
    map.triggerRepaint()
  })`, PULSE)
// The vehicles each layer draws, by id, in the map's view.
const drawnOn = (page, layer) => mapEval(page, IMAGE_MAP, `
  return [...new Set(map.queryRenderedFeatures({layers: [arg]}).map(f => f.properties.id))].sort()`, layer)
const near = (px, [r, g, b], tolerance = 24) =>
  Math.abs(px[0] - r) <= tolerance && Math.abs(px[1] - g) <= tolerance && Math.abs(px[2] - b) <= tolerance

checks.image = async () => {
  const {page, context, errors} = await open("/components/image", IMAGE_MAP)

  await step("image: the SVG is on the map as an sdf icon, drawn at 24 by 24 CSS pixels", async () => {
    await until("the icon loaded", async () => ((await image(page, ICON)) || {}).alpha > 0 || await image(page, ICON), 60000)
    const icon = await image(page, ICON)
    console.log(`     icon ${json(icon)}`)
    expect(icon.sdf && icon.pixelRatio === 2 && icon.width === 48 && icon.height === 48, json(icon))
  })

  await step("image: the symbol layer draws the five vehicles with it, the pulse layer the one in alert", async () => {
    await mapEval(page, IMAGE_MAP, "return new Promise(r => map.loaded() ? r() : map.once('idle', r))")
    const layout = await mapEval(page, IMAGE_MAP, `return [map.getLayoutProperty("${VEHICLES}", "icon-image"), map.getLayoutProperty("${ALERTS}", "icon-image")]`)
    expect(json(layout) === json([ICON, PULSE]), `icon-image ${json(layout)}`)
    await until("five vehicles drawn", async () => (await drawnOn(page, VEHICLES)).length === 5 || await drawnOn(page, VEHICLES))
    await until("TRK-3 pulsing", async () => json(await drawnOn(page, ALERTS)) === json(["TRK-3"]) || await drawnOn(page, ALERTS))
  })
  await page.screenshot({path: `${outDir}image-fleet.png`})

  await step("image: the pulse is an animated image that changes from one frame to the next", async () => {
    expect((await image(page, PULSE) || {}).animated, `pulse ${json(await image(page, PULSE))}`)
    const first = await pulseFrame(page)
    let last
    await until("another frame of the pulse", async () => (last = await pulseFrame(page)).hash !== first.hash, 60000)
    console.log(`     frames ${first.hash} -> ${last.hash}; dot ${json(last.centre)}`)
    expect(near(last.centre, [0xc9, 0x2a, 0x2a]), `dot ${json(last.centre)}, not #c92a2a`)
  })

  await step("image: an alert turned on adds a pulse under that vehicle; the colour button recolours the dot", async () => {
    await page.click("#example-image-alert-VAN-1")
    await until("VAN-1 pulsing", async () => json(await drawnOn(page, ALERTS)) === json(["TRK-3", "VAN-1"]) || await drawnOn(page, ALERTS))
    await page.click("#example-image-color-purple")
    await until("the dot purple", async () => near((await pulseFrame(page)).centre, [0x7c, 0x5c, 0xd6]) || (await pulseFrame(page)).centre)
  })
  await page.screenshot({path: `${outDir}image-alerts.png`})

  await step("image: nothing thrown, nothing logged as an error", async () => {
    expect(ours(errors).length === 0, json(ours(errors)))
  })
  report(ours(errors))
  await context.close()

  // A visitor who asks for less motion: the pulse is drawn, and stays still.
  const still = await open("/components/image", IMAGE_MAP, {reducedMotion: "reduce"})
  await step("image (reduced motion): the pulse is drawn, and does not change from frame to frame", async () => {
    await until("the pulse drawn", async () => json(await drawnOn(still.page, ALERTS)) === json(["TRK-3"]) || await drawnOn(still.page, ALERTS), 60000)
    const pulse = await image(still.page, PULSE)
    expect(pulse && pulse.alpha > 0, `pulse ${json(pulse)}`)
    const hashes = []
    for (let i = 0; i < 4; i++) {
      hashes.push((await pulseFrame(still.page)).hash)
      await wait(500)
    }
    console.log(`     frames ${json(hashes)}`)
    expect(new Set(hashes).size === 1, `the pulse changed: ${json(hashes)}`)
    expect(ours(still.errors).length === 0, json(ours(still.errors)))
  })
  await still.page.screenshot({path: `${outDir}image-reduced-motion.png`})
  report(ours(still.errors))
  await still.context.close()
}

await runChecks(checks)
await finish(browser)
