// Checks the unreleased MaplibreX 0.3.0 behaviour the demo shows, in a real
// browser, by reading the MapLibre map itself (camera, limits, handlers,
// controls, popups, layer layout), not only the assigns:
//   #56 the opening flight, #25/#26 map attributes after mount,
//   #35/#36 marker popups, #37 popup default anchor, #22 JS helpers.
//   node test/browser/checks/map-attributes.mjs [check ...]
//   BASE_URL=http://localhost:4010 node test/browser/checks/map-attributes.mjs   (another server)
// Prints ok/FAIL lines and exits non-zero when a check fails. The server must
// have compiled the library's Elixir code from the checkout under test: a
// dev server does not reload a dependency's Elixir code, so restart it after
// the library changes.
import {base, outDir, launchBrowser, step, fail, wait, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

const near = (a, b, tol) => Math.abs(a - b) <= tol
const round4 = xs => xs.map(n => +n.toFixed(4))

// Records, from the very first frame, the camera of every frame each map
// draws (`window.__frames`, with the map's mount number), so a check can see
// where a map opened before any test code ran.
const recordFrames = () => {
  window.__frames = []
  window.__mounts = 0
  const seen = new WeakSet()
  const poll = () => {
    const ls = window.liveSocket
    if (ls) {
      for (const el of document.querySelectorAll('[phx-hook="MapHook"]')) {
        let view
        try { ls.owner(el, v => { view = v }) } catch (_) {}
        const hook = view && view.getHook(el)
        const map = hook && hook._maplibrex && hook._maplibrex.map
        if (map && !seen.has(map)) {
          seen.add(map)
          const mount = ++window.__mounts
          const record = () => window.__frames.push({mount, id: el.id, t: performance.now(), zoom: map.getZoom(), center: map.getCenter().toArray()})
          record()
          map.on("render", record)
        }
      }
    }
    requestAnimationFrame(poll)
  }
  requestAnimationFrame(poll)
}

async function open(path, mapId, {reducedMotion} = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = [], warnings = [], sent = []
  page.on("console", m => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`)
    if (m.type() === "warning") warnings.push(`warning: ${m.text()}`)
  })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  // Every LiveView event the page pushes, by name ("map:moved", "popup:closed").
  page.on("websocket", ws => ws.on("framesent", f => {
    try {
      const [, , , kind, payload] = JSON.parse(f.payload)
      if (kind === "event") sent.push({t: Date.now(), event: payload.event})
    } catch (_) {}
  }))
  await page.addInitScript(recordFrames)
  if (reducedMotion) await page.emulateMedia({reducedMotion})
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 20000})
  return {page, context, errors, warnings, sent}
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element, reached through its LiveView hook.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => {
    const el = document.getElementById(mapId)
    let view
    window.liveSocket.owner(el, v => { view = v })
    const map = view.getHook(el)._maplibrex.map
    return new Function("map", "arg", body)(map, arg)
  }, [mapId, body, arg])

// Runs `body` with `hook`, the LiveView hook of element `id`.
const hookEval = (page, id, body, arg) =>
  page.evaluate(([id, body, arg]) => {
    const el = document.getElementById(id)
    let view
    window.liveSocket.owner(el, v => { view = v })
    return new Function("hook", "arg", body)(view.getHook(el), arg)
  }, [id, body, arg])

const camera = (page, mapId) => mapEval(page, mapId, "return {center: map.getCenter().toArray(), zoom: map.getZoom(), moving: map.isMoving()}")
const frames = (page, mount) => page.evaluate(m => window.__frames.filter(f => f.mount === m), mount)
const mounts = page => page.evaluate(() => window.__mounts)
const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())
const slide = (page, selector, value) =>
  page.$eval(selector, (el, value) => { el.value = value; el.dispatchEvent(new Event("input", {bubbles: true})) }, String(value))

// Waits until the map is at rest with a camera that passes `test`.
async function until(page, mapId, what, test, timeout = 30000) {
  const end = Date.now() + timeout
  let c
  while (Date.now() < end) {
    c = await camera(page, mapId).catch(() => null)
    if (c && !c.moving && test(c)) return c
    await wait(200)
  }
  throw new Error(`${what}: still at ${json(c)} after ${timeout} ms`)
}

// Waits until the map has stopped moving and drawn nothing for a moment,
// wherever that is. Give an action that needs a server reply, or a gesture,
// time to start first.
async function settle(page, mapId, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const [c, last] = await Promise.all([
      camera(page, mapId).catch(() => null),
      page.evaluate(() => { const f = window.__frames; return f.length ? performance.now() - f[f.length - 1].t : 0 })
    ])
    if (c && !c.moving && last > 800) return c
    await wait(250)
  }
  throw new Error(`${mapId} still moving after ${timeout} ms`)
}

// Waits until map number `mount` is under way in its opening flight.
async function flying(page, mapId, mount, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if ((await mounts(page)) >= mount) {
      const c = await camera(page, mapId).catch(() => null)
      if (c && c.moving && c.zoom > 1.2 && c.zoom < 8) return c
    }
    await wait(40)
  }
  throw new Error(`map ${mount} never seen flying`)
}

async function newMount(page, before, timeout = 20000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if ((await mounts(page)) > before) return mounts(page)
    await wait(50)
  }
  throw new Error("no new map was mounted")
}

const MADRID = [-3.7038, 40.4168], NAIROBI = [36.8219, -1.2921], BUENOS_AIRES = [-58.3816, -34.6037]
const at = (c, center, zoom) => near(c.center[0], center[0], 0.001) && near(c.center[1], center[1], 0.001) && near(c.zoom, zoom, 0.01)

// The map example starts its flight at zoom 1.5 (fly={%{from: %{zoom: 1.5}}}),
// over the library's default start centre, [80, -20].
const FLY_START_ZOOM = 1.5

const checks = {}

checks.fly = async () => {
  const mapId = "example-map"
  const {page, context, errors, warnings, sent} = await open("/components/map", mapId)
  await step(`fly: right after mount the map is at the far start (zoom ${FLY_START_ZOOM} over [80, -20])`, async () => {
    const f = await frames(page, 1)
    expect(f.length > 0, "no frame recorded")
    expect(near(f[0].zoom, FLY_START_ZOOM, 0.05) && near(f[0].center[0], 80, 0.5) && near(f[0].center[1], -20, 0.5), `first frame ${json(f[0])}`)
  })
  await page.screenshot({path: `${outDir}fly-start.png`})
  await step("fly: a few seconds later it has flown to Madrid, zoom 11", async () => {
    await until(page, mapId, "flight to Madrid", c => at(c, MADRID, 11))
    const f = await frames(page, 1)
    const between = f.filter(x => x.zoom > 2 && x.zoom < 10).length
    expect(between > 0, `no frame between the start and the destination (${f.length} frames)`)
    const t0 = f[0].t, tEnd = f[f.length - 1].t
    console.log(`     ${f.length} frames over ${Math.round(tEnd - t0)} ms, ${between} mid-flight`)
  })
  await step("fly: the landing reaches the LiveView with one map:moved", async () => {
    await wait(800)
    expect((await text(page, "#assign-zoom")) === "11", `@zoom ${await text(page, "#assign-zoom")}`)
    expect((await text(page, "#assign-center")) === "-3.7038, 40.4168", `@center ${await text(page, "#assign-center")}`)
    console.log(`     map:moved pushed ${sent.filter(s => s.event === "map:moved").length} time(s) by now`)
  })
  await page.screenshot({path: `${outDir}fly-landed.png`})

  // On a globe, MapLibre rescales the zoom when only the centre changes
  // (Madrid to Nairobi: 11 to 11.393, map:moved then sets @zoom to it); the
  // replay below flies to whatever camera the assigns hold.
  await step("fly: a place moves the map to its camera, Nairobi at zoom 11", async () => {
    await page.click("#example-place-nairobi")
    await until(page, mapId, "place Nairobi", c => at(c, NAIROBI, 11), 10000)
  })

  await step("fly: replay mounts a new map that flies again, to the camera in the assigns", async () => {
    await until(page, mapId, "at Nairobi", c => near(c.center[0], NAIROBI[0], 0.001) && near(c.center[1], NAIROBI[1], 0.001))
    await wait(1000)
    const zoom = Number(await text(page, "#assign-zoom"))
    const before = await mounts(page)
    await page.click("#example-fly-replay")
    const mount = await newMount(page, before)
    await page.screenshot({path: `${outDir}fly-replay-start.png`})
    const f = await frames(page, mount)
    expect(f.length > 0 && near(f[0].zoom, FLY_START_ZOOM, 0.05), `new map's first frame ${json(f[0])}`)
    await until(page, mapId, `replayed flight to Nairobi, zoom ${zoom}`, c => at(c, NAIROBI, zoom) || (near(c.center[0], NAIROBI[0], 0.001) && near(c.zoom, zoom, 0.01)))
    const markers = await page.$$eval(`#${mapId} .maplibregl-marker`, els => els.length)
    expect(markers === 3, `nested markers on the new map: ${markers}`)
    const maps = await page.$$eval('[phx-hook="MapHook"]', els => els.length)
    expect(maps === 1, `map elements ${maps}`)
  })

  await step("fly: a place chosen during the flight wins, and the map ends there", async () => {
    // Let the landing's map:moved reach the server first (see fly_replay_race).
    await wait(1500)
    const before = await mounts(page)
    await page.click("#example-fly-replay")
    const mount = await newMount(page, before)
    const mid = await flying(page, mapId, mount)
    await page.click("#example-place-buenos_aires")
    await until(page, mapId, `place clicked mid-flight at ${json(mid)}`, c => at(c, BUENOS_AIRES, 11), 15000)
    await wait(2500)
    const later = await camera(page, mapId)
    expect(at(later, BUENOS_AIRES, 11), `moved on to ${json(later)}`)
  })

  for (const gesture of ["wheel", "drag"]) {
    await step(`fly: a ${gesture} during the flight stops it, and it does not resume`, async () => {
      const before = await mounts(page)
      await page.click("#example-fly-replay")
      const mount = await newMount(page, before)
      const mid = await flying(page, mapId, mount)
      const box = await (await page.$(`#${mapId}`)).boundingBox()
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      await page.mouse.move(x, y)
      if (gesture === "wheel") {
        await page.mouse.wheel(0, -200)
      } else {
        await page.mouse.down()
        for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 15, y + i * 5)
        await page.mouse.up()
      }
      await wait(300)
      const stopped = await settle(page, mapId)
      await wait(3500)
      const later = await camera(page, mapId)
      console.log(`     mid-flight zoom ${mid.zoom.toFixed(2)}, after the ${gesture} ${stopped.zoom.toFixed(2)}, 3.5 s later ${later.zoom.toFixed(2)}`)
      expect(!near(later.zoom, 11, 1), `reached the destination anyway: ${json(later)}`)
      expect(near(later.zoom, stopped.zoom, 0.01) && !later.moving, `moved after stopping: ${json(stopped)} -> ${json(later)}`)
    })
  }
  report("/components/map", errors, warnings)
  await context.close()

  {
    const {page, context, errors, warnings} = await open("/components/map", mapId, {reducedMotion: "reduce"})
    await step("fly: with prefers-reduced-motion the map opens at Madrid, no far-out frame", async () => {
      await wait(4000)
      const c = await settle(page, mapId)
      const f = await frames(page, 1)
      const far = f.filter(x => !(near(x.zoom, 11, 0.01) && near(x.center[0], MADRID[0], 0.001)))
      expect(f.length > 0 && far.length === 0, `${far.length} of ${f.length} frames elsewhere, first ${json(f[0])}`)
      expect(at(c, MADRID, 11), `at ${json(c)}`)
    })
    report("/components/map (reduced motion)", errors, warnings)
    await context.close()
  }
}

// A replay right after a landing. The landed map's debounced map:moved (150
// ms) is still pending when the replay removes it; the dispatcher's cleanup
// does not cancel it, so it is pushed after the map is gone, the server
// renders its centre (float noise away from the place's) back, and the new
// map takes that as a camera set by the LiveView and abandons its flight.
checks.fly_replay_race = async () => {
  const mapId = "example-map"
  const {page, context, errors, warnings, sent} = await open("/components/map", mapId)
  await step("fly: a replay right after the landing flies again (library finding)", async () => {
    await until(page, mapId, "opening flight", c => at(c, MADRID, 11))
    const before = await mounts(page)
    const t0 = Date.now()
    await page.click("#example-fly-replay")
    const mount = await newMount(page, before)
    await wait(8000)
    const f = await frames(page, mount)
    const zooms = new Set(f.map(x => x.zoom.toFixed(2)))
    const moved = sent.filter(s => s.event === "map:moved" && s.t >= t0).length
    expect(zooms.size > 10, `the new map jumped instead of flying: ${zooms.size} distinct zooms ${json([...zooms])}; map:moved pushed after the replay: ${moved}`)
  })
  report("/components/map (replay race)", errors, warnings)
  await context.close()
}

// Maps without `fly` elsewhere in the demo open where they did before: every
// frame from the first one is at their camera.
checks.no_fly = async () => {
  for (const [path, mapId, center, zoom] of [
    ["/components/marker", "example-marker-map", [-9.1393, 38.7223], 13],
    ["/components/popup", "example-popup-map", [12.4922, 41.8902], 15],
    ["/components/geojson_layer", "example-geojson-map", MADRID, 10]
  ]) {
    const {page, context, errors, warnings} = await open(path, mapId)
    await step(`no fly: ${path} opens at ${json(center)} zoom ${zoom}, from its first frame`, async () => {
      await wait(4000)
      const c = await settle(page, mapId)
      const f = await frames(page, 1)
      const off = f.filter(x => !(near(x.zoom, zoom, 0.01) && near(x.center[0], center[0], 0.001) && near(x.center[1], center[1], 0.001)))
      expect(f.length > 0 && off.length === 0, `${off.length} of ${f.length} frames elsewhere, first ${json(f[0])}`)
      expect(at(c, center, zoom), `at ${json(c)}`)
    })
    report(path, errors, warnings)
    await context.close()
  }
}

checks.map_assigns = async () => {
  const mapId = "example-map"
  const {page, context, errors, warnings} = await open("/components/map", mapId)
  await until(page, mapId, "opening flight", c => at(c, MADRID, 11))
  await step("max_zoom: the slider sets the map's real limit and zooms it out into range", async () => {
    expect((await mapEval(page, mapId, "return map.getMaxZoom()")) === 22, "max zoom at mount")
    await slide(page, "#example-limits input[name=max_zoom]", 6)
    const c = await until(page, mapId, "max_zoom 6", c => c.zoom <= 6.0001)
    const max = await mapEval(page, mapId, "return map.getMaxZoom()")
    expect(max === 6, `max ${max}, zoom ${c.zoom}`)
    await wait(800)
    expect((await text(page, "#assign-zoom")) === "6", `@zoom ${await text(page, "#assign-zoom")}`)
    await page.click("#example-zoom-in")
    await wait(800)
    await settle(page, mapId)
    const z = await mapEval(page, mapId, "return map.getZoom()")
    expect(z <= 6.0001, `zoom_in went past max_zoom: ${z}`)
  })
  await step("max_zoom: raising it lifts the limit", async () => {
    await slide(page, "#example-limits input[name=max_zoom]", 22)
    await wait(1000)
    expect((await mapEval(page, mapId, "return map.getMaxZoom()")) === 22, "max zoom")
    await page.click("#example-place-madrid")
    await until(page, mapId, "place after raising max_zoom", c => at(c, MADRID, 11), 10000)
  })
  const handlers = () => mapEval(page, mapId, "return ['dragPan', 'scrollZoom', 'boxZoom', 'doubleClickZoom', 'keyboard', 'dragRotate', 'touchZoomRotate', 'touchPitch'].map(h => map[h].isEnabled())")
  await step("interactive: off disables drag and scroll zoom for real", async () => {
    await page.click("#example-limits input[name=interactive][type=checkbox]")
    await wait(1000)
    const h = await handlers()
    expect(h.every(e => e === false), `handlers ${json(h)}`)
    const before = await camera(page, mapId)
    const box = await (await page.$(`#${mapId}`)).boundingBox()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.wheel(0, -400)
    await page.mouse.down()
    for (let i = 1; i <= 8; i++) await page.mouse.move(x + i * 15, y + i * 5)
    await page.mouse.up()
    await wait(1500)
    const after = await camera(page, mapId)
    expect(json(round4(before.center)) === json(round4(after.center)) && near(before.zoom, after.zoom, 0.0001), `${json(before)} -> ${json(after)}`)
    await page.click("#example-zoom-in")
    await until(page, mapId, "zoom_in with interactive off", c => near(c.zoom, before.zoom + 1, 0.01), 10000)
  })
  await step("interactive: on restores them, and a wheel zooms again", async () => {
    await page.click("#example-limits input[name=interactive][type=checkbox]")
    await wait(1000)
    const h = await handlers()
    expect(h.every(e => e === true), `handlers ${json(h)}`)
    const before = await camera(page, mapId)
    // The wheel with interactive off scrolled the page instead.
    await page.$eval(`#${mapId}`, el => el.scrollIntoView({block: "center"}))
    await wait(300)
    const box = await (await page.$(`#${mapId}`)).boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.wheel(0, -400)
    await until(page, mapId, `wheel from zoom ${before.zoom}`, c => c.zoom > before.zoom + 0.1, 10000)
  })
  const attributions = () => page.$$eval(`#${mapId} .maplibregl-ctrl-attrib`, els => els.length)
  await step("attribution_control: toggling leaves exactly zero or one control", async () => {
    expect((await attributions()) === 1, `at mount ${await attributions()}`)
    const seen = []
    for (let i = 0; i < 4; i++) {
      await page.click("#example-limits input[name=attribution_control][type=checkbox]")
      await wait(900)
      seen.push(await attributions())
    }
    expect(json(seen) === "[0,1,0,1]", `counts ${json(seen)}`)
    const t = await text(page, `#${mapId} .maplibregl-ctrl-attrib`)
    expect(t.includes("OpenStreetMap"), t)
  })
  await page.screenshot({path: `${outDir}map-assigns.png`})
  report("/components/map (assigns)", errors, warnings)
  await context.close()
}

checks.marker = async () => {
  const mapId = "example-marker-map"
  const {page, context, errors, warnings} = await open("/components/marker", mapId)
  await wait(3000)
  const marker = `#${mapId} .maplibregl-marker`
  const popups = () => page.$$eval(`#${mapId} .maplibregl-popup-content`, els => els.map(e => e.innerText.trim()))
  const hasPopup = () => hookEval(page, "example-marker", "return !!hook._maplibrex_marker.marker.getPopup()")
  const setText = async value => { await page.fill("#example-marker-options input[name=popup_text]", value); await wait(1500) }
  await step("marker #35: a click opens the popup above the pin, not over it", async () => {
    await page.click(marker)
    await wait(800)
    const m = await (await page.$(marker)).boundingBox()
    const p = await (await page.$(`#${mapId} .maplibregl-popup`)).boundingBox()
    const cls = await page.$eval(`#${mapId} .maplibregl-popup`, el => el.className)
    console.log(`     marker ${json(m)}\n     popup  ${json(p)}`)
    expect(cls.includes("maplibregl-popup-anchor-bottom"), cls)
    // MapLibre's marker popup offset puts the tip on the top of the pin, a few
    // pixels into its rounded head; the popup itself stays above it.
    expect(p.y + p.height <= m.y + 4, `popup bottom ${p.y + p.height} vs marker top ${m.y}`)
    expect(near(p.x + p.width / 2, m.x + m.width / 2, 2), "not centred over the pin")
  })
  await page.screenshot({path: `${outDir}marker-popup.png`})
  await step("marker #35: a second click on the marker closes it", async () => {
    await page.click(marker)
    await wait(800)
    expect((await popups()).length === 0, `popups ${json(await popups())}`)
  })
  await step("marker #36: a new popup_text replaces the text of the open popup", async () => {
    await page.click(marker)
    await wait(600)
    await setText("Changed after mount")
    const t = await popups()
    expect(t.length === 1 && t[0].includes("Changed after mount"), `popups ${json(t)}`)
  })
  await step("marker #36: an emptied popup_text removes the popup, closing it", async () => {
    await setText("")
    expect((await popups()).length === 0, `popups ${json(await popups())}`)
    expect(!(await hasPopup()), "the marker still has a popup")
    await page.click(marker)
    await wait(600)
    expect((await popups()).length === 0, "a click opened a popup")
    expect((await text(page, "#assign-popup_text")) === "—", await text(page, "#assign-popup_text"))
  })
  await step("marker #36: a popup_text given after mount adds a popup", async () => {
    await setText("Added after mount")
    expect(await hasPopup(), "no popup")
    await page.click(marker)
    await wait(600)
    const t = await popups()
    expect(t.length === 1 && t[0].includes("Added after mount"), `popups ${json(t)}`)
  })
  report("/components/marker", errors, warnings)
  await context.close()
}

// Clicks button `buttonId` and, in the same task, before any reply from the
// server can arrive, runs `body` with `hook`, the hook of element `id`.
const clickThen = (page, buttonId, id, body) =>
  page.evaluate(([buttonId, id, body]) => {
    document.getElementById(buttonId).click()
    const el = document.getElementById(id)
    let view
    window.liveSocket.owner(el, v => { view = v })
    return new Function("hook", body)(view.getHook(el))
  }, [buttonId, id, body])

checks.popup = async () => {
  const mapId = "example-popup-map"
  const {page, context, errors, warnings, sent} = await open("/components/popup", mapId)
  await wait(3000)
  const stateBody = "const p = hook._maplibrex_popup.popup; return {open: p.isOpen(), anchor: p.options.anchor === undefined ? null : p.options.anchor, lngLat: p.getLngLat() ? p.getLngLat().toArray().map(n => +n.toFixed(4)) : null, cls: p._container ? p._container.className : null}"
  const state = () => hookEval(page, "example-popup", stateBody)
  const content = () => page.$$eval(`#${mapId} .maplibregl-popup-content`, els => els.map(e => e.innerText.trim()))
  await step("popup #37: the default anchor mounts open, MapLibre picks the side", async () => {
    const s = await state()
    expect(s.open && s.anchor === null && /maplibregl-popup-anchor-/.test(s.cls), json(s))
    expect(!errors.some(e => e.includes("reading 'x'")), "the #37 TypeError was logged")
  })
  await step("popup: follows lng_lat, content and open", async () => {
    await page.click("#example-popup-place-trevi")
    await wait(1200)
    const s = await state(), t = await content()
    expect(s.open && json(s.lngLat) === json([12.4833, 41.9009]), json(s))
    expect(t.length === 1 && t[0].includes("Trevi Fountain"), json(t))
    await page.click("#example-popup-options input[type=checkbox]")
    await wait(1000)
    expect(!(await state()).open && (await content()).length === 0, "still open")
    await page.click("#example-popup-options input[type=checkbox]")
    await wait(1000)
    expect((await state()).open, "did not reopen")
  })
  await step("popup: a new anchor replaces it anchored there, open, with no popup:closed", async () => {
    const from = sent.length
    await page.click("#example-popup-anchor-top")
    await wait(1200)
    const s = await state()
    expect(s.open && s.anchor === "top" && s.cls.includes("maplibregl-popup-anchor-top"), json(s))
    expect((await content()).length === 1, `popups ${(await content()).length}`)
    const events = sent.slice(from).map(e => e.event)
    expect(json(events) === '["anchor"]', `events ${json(events)}`)
    await page.click("#example-popup-anchor-auto")
    await wait(1200)
    expect((await state()).anchor === null, json(await state()))
  })
  await page.screenshot({path: `${outDir}popup-after-anchor.png`})
  await step("popup #22: toggle, close and open act in the browser at once, and push no command", async () => {
    const from = sent.length
    const seen = []
    for (const [button, expected] of [["toggle", false], ["toggle", true], ["close", false], ["open", true]]) {
      const s = await clickThen(page, `example-popup-cmd-${button}`, "example-popup", stateBody)
      seen.push(`${button}:${s.open}`)
      expect(s.open === expected, `${button} left it ${s.open ? "open" : "closed"} (${json(seen)})`)
      await wait(1000)
    }
    const events = sent.slice(from).map(e => e.event)
    console.log(`     events pushed meanwhile: ${json(events)}`)
    expect(events.every(e => e === "popup:opened" || e === "popup:closed"), `events ${json(events)}`)
    expect((await text(page, "#assign-open")) === "true" && (await text(page, "#assign-last_event")) === "popup:opened",
      `@open ${await text(page, "#assign-open")}, @last_event ${await text(page, "#assign-last_event")}`)
  })
  report("/components/popup", errors, warnings)
  await context.close()
}

// Clicks button `buttonId` and, in the same task, runs `body` against the map.
const clickThenMap = (page, buttonId, mapId, body, arg) =>
  page.evaluate(([buttonId, mapId, body, arg]) => {
    document.getElementById(buttonId).click()
    const el = document.getElementById(mapId)
    let view
    window.liveSocket.owner(el, v => { view = v })
    return new Function("map", "arg", body)(view.getHook(el)._maplibrex.map, arg)
  }, [buttonId, mapId, body, arg])

checks.geojson = async () => {
  const mapId = "example-geojson-map", layer = "example-geojson-points"
  const {page, context, errors, warnings, sent} = await open("/components/geojson_layer", mapId)
  await wait(3000)
  const visibility = "return map.getLayoutProperty(arg, 'visibility') || 'visible'"
  const drawn = () => mapEval(page, mapId, "return map.queryRenderedFeatures({layers: [arg]}).length", layer)
  await step("geojson_layer #22: hide sets the layer's visibility to none at once, with no event", async () => {
    expect((await drawn()) > 0, "nothing drawn at first")
    const from = sent.length
    const v = await clickThenMap(page, "example-geojson-hide", mapId, visibility, layer)
    await wait(1200)
    const events = sent.slice(from).map(e => e.event)
    expect(v === "none", `visibility ${v}`)
    expect(events.length === 0, `events ${json(events)}`)
    expect((await drawn()) === 0, `still drawn: ${await drawn()}`)
  })
  await page.screenshot({path: `${outDir}geojson-hidden.png`})
  await step("geojson_layer: a repaint from the server leaves it hidden", async () => {
    await page.click("#example-geojson-color-orange")
    await wait(1200)
    const [v, color] = await mapEval(page, mapId, "return [map.getLayoutProperty(arg, 'visibility'), map.getPaintProperty(arg, 'circle-color')]", layer)
    expect(v === "none" && color === "#d9480f", `visibility ${v}, color ${color}`)
  })
  await step("geojson_layer #22: show sets it back to visible at once, with no event", async () => {
    const from = sent.length
    const v = await clickThenMap(page, "example-geojson-show", mapId, visibility, layer)
    await wait(1200)
    const events = sent.slice(from).map(e => e.event)
    expect(v === "visible", `visibility ${v}`)
    expect(events.length === 0, `events ${json(events)}`)
    expect((await drawn()) > 0, "nothing drawn")
  })
  report("/components/geojson_layer", errors, warnings)
  await context.close()
}

function report(path, errors, warnings) {
  const relevant = errors.filter(e => !e.includes("favicon"))
  console.log(`     ${path}: ${relevant.length} console error(s), ${warnings.length} warning(s)`)
  for (const e of relevant) console.log(`       ${e.slice(0, 300)}`)
  for (const w of [...new Set(warnings)]) console.log(`       ${w.slice(0, 200)}`)
  if (relevant.length) fail("console", `errors on ${path}`)
}

await runChecks(checks)
await finish(browser)
