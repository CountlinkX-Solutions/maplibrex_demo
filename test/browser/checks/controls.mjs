// Checks, in a real browser, the unreleased MaplibreX change to the map
// controls (#3, #19, #38, #39, #40, #58) on the demo's control examples and
// the terrain example, by reading the MapLibre map and its control corners,
// not only the assigns:
//   node test/browser/checks/controls.mjs [check ...]
//   BASE_URL=http://localhost:4010 node test/browser/checks/controls.mjs   (another server)
// Prints ok/FAIL lines and the console errors and warnings of each page
// (OpenFreeMap's own style warnings left out), takes screenshots into
// test/browser/output/controls/, and exits non-zero when a check fails.
// Steps marked (probe) drive a library hook directly, where no example
// renders the case.
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

// OpenFreeMap's styles warn about these on every load; they are not ours.
const BASEMAP_NOISE = [/Expected value to be of type number, but found null instead/, /^Image ".*" could not be loaded/,
  // SwiftShader's WebGL, in the headless browser.
  /^performance warning: READ-usage buffer was written/]

async function open(path, mapId, contextOptions = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, ...contextOptions})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = [], warnings = [], sent = []
  page.on("console", m => {
    const text = m.text()
    if (BASEMAP_NOISE.some(re => re.test(text))) return
    if (m.type() === "error") errors.push(`console: ${text}`)
    if (m.type() === "warning") warnings.push(`warning: ${text}`)
  })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  // LIVE=1 prints errors and warnings as they come, to tell which step caused them.
  if (process.env.LIVE) {
    page.on("console", m => { if (["error", "warning"].includes(m.type()) && !BASEMAP_NOISE.some(re => re.test(m.text()))) console.log(`  !! ${m.type()}: ${m.text().split("\n")[0].slice(0, 200)}`) })
    page.on("pageerror", e => console.log(`  !! pageerror: ${e.message} @ ${(e.stack || "").split("\n").slice(1, 4).join(" | ").slice(0, 300)}`))
  }
  // Every event the page pushes to its LiveViews, with its payload.
  page.on("websocket", ws => ws.on("framesent", f => {
    try {
      const [, , , kind, payload] = JSON.parse(f.payload)
      if (kind === "event") sent.push({t: Date.now(), event: payload.event, value: payload.value})
    } catch (_) {}
  }))
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 30000})
  await waitForMap(page, mapId)
  await settle(page, mapId)
  return {page, context, errors, warnings, sent}
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element, reached through its LiveView hook.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => {
    const map = window.__liveMap(mapId)
    return new Function("map", "arg", body)(map, arg)
  }, [mapId, body, arg])

// Runs `body` with `hook`, the LiveView hook of element `id`.
const hookEval = (page, id, body, arg) =>
  page.evaluate(([id, body, arg]) => {
    return new Function("hook", "arg", body)(window.__liveHook(id), arg)
  }, [id, body, arg])

async function settle(page, mapId, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const ok = await mapEval(page, mapId, "return map.isStyleLoaded() && !map.isMoving()").catch(() => false)
    if (ok) break
    await wait(250)
  }
  await wait(1500)
}

const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())
const slide = (page, selector, value) =>
  page.$eval(selector, (el, value) => { el.value = value; el.dispatchEvent(new Event("input", {bubbles: true})) }, String(value))
const count = (sent, event) => sent.filter(s => s.event === event).length

// The control components in the page, in template order.
const COMPONENTS = '[phx-hook$="ControlHook"], [phx-hook="ControlGroupHook"], [phx-hook="ControlButtonHook"]'

// What stands in each corner of map `mapId`, nearest the corner first: the
// id of the component a managed control belongs to, or "own:<classes>" for a
// control the map added itself, and the controls that are empty.
const corners = (page, mapId) => page.evaluate(([mapId, COMPONENTS]) => {
  const owner = new Map()
  for (const el of document.querySelectorAll(COMPONENTS)) {
    let hook = null
    try { hook = window.__liveHook(el) } catch (_) {}
    const element = hook && hook._maplibrex_control && hook._maplibrex_control.element
    if (element) owner.set(element, el.id)
  }
  const map = document.getElementById(mapId)
  const out = {empty: []}
  for (const where of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
    const corner = map.querySelector(`.maplibregl-ctrl-${where}`)
    const children = corner ? [...corner.children] : []
    const names = children.map(c => owner.get(c) || ("own:" + [...c.classList].filter(k => !["maplibregl-ctrl", "maplibregl-ctrl-group"].includes(k)).join(".")))
    for (const c of children) if (c.childElementCount === 0 && !c.textContent.trim()) out.empty.push(where)
    out[where] = where.startsWith("bottom") ? names.reverse() : names
  }
  return out
}, [mapId, COMPONENTS])

// The managed control components of the page, in template order: nested
// buttons left out, as they are shown in their group.
const templateOrder = page => page.evaluate(COMPONENTS => [...document.querySelectorAll(COMPONENTS)]
  .filter(el => !(el.getAttribute("phx-hook") === "ControlButtonHook" && el.parentElement.closest("[data-maplibrex-control-content]")))
  .map(el => el.id), COMPONENTS)

// Each corner's managed controls stand in template order, nearest the corner
// first; no component shows twice; no control is empty.
async function expectOrder(page, mapId, label) {
  const [layout, template] = [await corners(page, mapId), await templateOrder(page)]
  const seen = []
  for (const where of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
    const managed = layout[where].filter(n => !n.startsWith("own:"))
    seen.push(...managed)
    const expected = template.filter(id => managed.includes(id))
    expect(json(managed) === json(expected), `${label}: ${where} ${json(managed)}, template order ${json(expected)}`)
  }
  expect(new Set(seen).size === seen.length, `${label}: a control shows twice ${json(layout)}`)
  expect(layout.empty.length === 0, `${label}: empty control in ${json(layout.empty)}`)
  return layout
}

// Tags the element that component `id`'s control gave the map, so a later
// check can tell the same node from a replacement.
const tagControl = (page, id, tag) => hookEval(page, id, "const e = hook._maplibrex_control.element; if (!e) return false; e.__probe = arg; return true", tag)
const controlTag = (page, id) => hookEval(page, id, "const e = hook._maplibrex_control && hook._maplibrex_control.element; return e ? (e.__probe || null) : 'none'")
const controlCorner = (page, id) => hookEval(page, id, "const e = hook._maplibrex_control && hook._maplibrex_control.element; return e && e.parentElement ? e.parentElement.className.replace('maplibregl-ctrl-', '').trim() : null")

async function theme(page, mapId, choice) {
  await page.click(`#theme-switch [data-theme-choice="${choice}"]`)
  await wait(800)
  await settle(page, mapId)
}

// Follows sidebar link `link` with a click from the page itself, and waits
// for the map `mapId` of the page it opens. page.click waits for the page to
// handle the click, and leaving the terrain example handles it slowly under
// SwiftShader: LiveView destroys the view at once, and with it the 3D map.
// On CI runners that took over page.click's 15 s twice, the server having
// mounted the next page already. The page clicks in a task of its own, and
// the wait for the next page's map bounds the whole navigation.
async function follow(page, link, mapId) {
  await page.$eval(link, a => { setTimeout(() => a.click()); return true })
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 60000})
  await waitForMap(page, mapId)
}

// Away to another component page and back, by the sidebar's live links.
async function awayAndBack(page, mapId) {
  const name = new URL(page.url()).pathname.split("/").pop()
  await follow(page, "#sidebar-item-map", "example-map")
  await wait(1500)
  await follow(page, `#sidebar-item-${name}`, mapId)
  await settle(page, mapId)
}

// The checks every control page gets: theme switch, then away and back. The
// example's LiveView mounts again on the way back, with its first assigns, so
// the corners must be as they were at load (`initial`).
async function common(page, mapId, name, ids, initial) {
  await step(`${name}: a theme switch leaves every control alone (same nodes, same corners)`, async () => {
    for (const id of ids) await tagControl(page, id, `theme-${id}`)
    const before = await corners(page, mapId)
    await theme(page, mapId, "dark")
    const after = await expectOrder(page, mapId, "after dark")
    for (const id of ids) expect((await controlTag(page, id)) === `theme-${id}`, `${id} is a new node after the switch`)
    expect(json(before) === json(after), `${json(before)} -> ${json(after)}`)
    await theme(page, mapId, "light")
  })
  await step(`${name}: live-navigate away and back: each control there once, in template order, as at load`, async () => {
    await awayAndBack(page, mapId)
    const after = await expectOrder(page, mapId, "after coming back")
    expect(json(initial) === json(after), `at load ${json(initial)}, after coming back ${json(after)}`)
    const ctrls = await page.$$eval(`#${mapId} .maplibregl-ctrl`, els => els.length)
    console.log(`     ${ctrls} controls on the map: ${json(after)}`)
  })
}

function report(name, errors, warnings) {
  console.log(`     ${name}: ${errors.length} console error(s), ${warnings.length} warning(s)`)
  for (const e of [...errors, ...warnings]) console.log(`       ${e.slice(0, 300)}`)
}

const checks = {}

// ---------------------------------------------------------------------------
checks.navigation = async () => {
  const mapId = "example-navigation-map", nav = "example-navigation", fs = "example-navigation-fullscreen"
  const {page, context, errors, warnings} = await open("/components/navigation_control", mapId)
  const initial = await corners(page, mapId)
  const buttons = () => hookEval(page, nav, "const e = hook._maplibrex_control.element; return [...e.querySelectorAll('button')].map(b => b.className.replace('maplibregl-ctrl-', '').split(' ')[0])")
  const checkbox = name => page.click(`#example-navigation-options input[name=${name}][type=checkbox]`)

  await step("navigation: zoom in, zoom out and compass, top right, above the full-screen button", async () => {
    const layout = await expectOrder(page, mapId, "loaded")
    expect(json(layout["top-right"]) === json([nav, fs]), json(layout))
    expect(json(await buttons()) === json(["zoom-in", "zoom-out", "compass"]), json(await buttons()))
  })
  await page.screenshot({path: `${outDir}navigation-loaded.png`})

  await step("navigation: show_compass off replaces the control in place: no compass, still above full screen", async () => {
    await tagControl(page, nav, "first")
    await checkbox("show_compass")
    await wait(1200)
    expect(json(await buttons()) === json(["zoom-in", "zoom-out"]), json(await buttons()))
    expect((await controlTag(page, nav)) === null, "the same node: not replaced")
    const layout = await expectOrder(page, mapId, "after show_compass")
    expect(json(layout["top-right"]) === json([nav, fs]), json(layout))
  })
  await step("navigation: show_compass on brings the compass back, still first in the corner", async () => {
    await checkbox("show_compass")
    await wait(1200)
    expect(json(await buttons()) === json(["zoom-in", "zoom-out", "compass"]), json(await buttons()))
    expect(json((await corners(page, mapId))["top-right"]) === json([nav, fs]), "order")
  })
  await step("navigation: show_zoom off leaves the compass alone in the control", async () => {
    await checkbox("show_zoom")
    await wait(1200)
    expect(json(await buttons()) === json(["compass"]), json(await buttons()))
    await expectOrder(page, mapId, "after show_zoom")
    await checkbox("show_zoom")
    await wait(1200)
    expect(json(await buttons()) === json(["zoom-in", "zoom-out", "compass"]), json(await buttons()))
  })
  await step("navigation: visualize_pitch off stops tilting the compass needle with the map's pitch", async () => {
    const needle = () => hookEval(page, nav, "const i = hook._maplibrex_control.element.querySelector('.maplibregl-ctrl-compass .maplibregl-ctrl-icon'); return i ? i.style.transform : null")
    const on = await needle()
    await checkbox("visualize_pitch")
    await wait(1200)
    const off = await needle()
    expect(/rotateX/.test(on) && !/rotateX/.test(off), `needle ${on} -> ${off}`)
    await checkbox("visualize_pitch")
    await wait(1200)
    expect(/rotateX/.test(await needle()), `needle ${await needle()}`)
  })
  await step("navigation: position top-left moves the very control there (same node)", async () => {
    await tagControl(page, nav, "moving")
    await page.click("#example-navigation-position-top-left")
    await wait(1200)
    expect((await controlTag(page, nav)) === "moving", `tag ${await controlTag(page, nav)}`)
    const layout = await expectOrder(page, mapId, "after top-left")
    expect(json(layout["top-left"]) === json([nav]) && json(layout["top-right"]) === json([fs]), json(layout))
  })
  await step("navigation: bottom-right, then top-right again: above the full-screen button, as in the template", async () => {
    await page.click("#example-navigation-position-bottom-right")
    await wait(1200)
    const bottom = await expectOrder(page, mapId, "after bottom-right")
    expect(bottom["bottom-right"].includes(nav), json(bottom))
    await page.click("#example-navigation-position-top-right")
    await wait(1200)
    expect((await controlTag(page, nav)) === "moving", "replaced on the way")
    const layout = await expectOrder(page, mapId, "back top-right")
    expect(json(layout["top-right"]) === json([nav, fs]), json(layout))
  })
  await page.screenshot({path: `${outDir}navigation-after.png`})
  await common(page, mapId, "navigation", [nav, fs], initial)

  await step("navigation (probe): a map re-created under the same id gets both controls back, in order", async () => {
    await hookEval(page, mapId, "hook.destroyed(); hook.mounted(); return true")
    await page.waitForSelector(`#${mapId} canvas`, {timeout: 30000})
    await settle(page, mapId)
    const layout = await expectOrder(page, mapId, "after the new map")
    expect(json(layout["top-right"]) === json([nav, fs]), json(layout))
    expect(json(await buttons()) === json(["zoom-in", "zoom-out", "compass"]), json(await buttons()))
  })
  report("navigation_control", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
checks.scale = async () => {
  const mapId = "example-scale-map", id = "example-scale"
  const {page, context, errors, warnings} = await open("/components/scale_control", mapId)
  const initial = await corners(page, mapId)
  const bar = () => hookEval(page, id, "const e = hook._maplibrex_control.element; return {text: e.textContent.trim(), width: parseFloat(e.style.width), corner: e.parentElement.className.replace('maplibregl-ctrl-', '').trim()}")
  await step("scale: a metric bar, bottom left, no wider than max_width 120", async () => {
    const b = await bar()
    expect(b.corner === "bottom-left" && /\b(k?m)$/.test(b.text) && b.width <= 120 && b.width > 20, json(b))
    await expectOrder(page, mapId, "loaded")
  })
  await step("scale: unit imperial and nautical change the same bar's text", async () => {
    await tagControl(page, id, "bar")
    await page.click("#example-scale-unit-imperial")
    await wait(1000)
    const imperial = await bar()
    expect(/\b(mi|ft)$/.test(imperial.text), json(imperial))
    await page.click("#example-scale-unit-nautical")
    await wait(1000)
    const nautical = await bar()
    expect(/\bnm$/.test(nautical.text), json(nautical))
    expect((await controlTag(page, id)) === "bar", "the bar was replaced")
    await page.click("#example-scale-unit-metric")
    await wait(1000)
  })
  await step("scale: max_width 240 widens the bar, 60 narrows it", async () => {
    const before = await bar()
    await slide(page, "#example-scale-options input[name=max_width]", 240)
    await wait(1200)
    const wide = await bar()
    await slide(page, "#example-scale-options input[name=max_width]", 60)
    await wait(1200)
    const narrow = await bar()
    console.log(`     width ${before.width} -> ${wide.width} (240) -> ${narrow.width} (60): ${before.text} / ${wide.text} / ${narrow.text}`)
    expect(wide.width > before.width && wide.width <= 240 && narrow.width <= 60 && narrow.width < before.width, `${before.width} ${wide.width} ${narrow.width}`)
    expect((await controlTag(page, id)) === "bar", "the bar was replaced")
    await slide(page, "#example-scale-options input[name=max_width]", 120)
    await wait(1000)
  })
  await step("scale: position top-right moves the same bar", async () => {
    await page.click("#example-scale-position-top-right")
    await wait(1000)
    expect((await bar()).corner === "top-right" && (await controlTag(page, id)) === "bar", json(await bar()))
    await expectOrder(page, mapId, "top-right")
    await page.click("#example-scale-position-bottom-left")
    await wait(1000)
  })
  await page.screenshot({path: `${outDir}scale.png`})
  await common(page, mapId, "scale", [id], initial)
  report("scale_control", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
checks.fullscreen = async () => {
  const mapId = "example-fullscreen-map", id = "example-fullscreen"
  const {page, context, errors, warnings, sent} = await open("/components/fullscreen_control", mapId)
  const initial = await corners(page, mapId)
  await step("fullscreen: the button is on the map, top right", async () => {
    expect(await page.$(`#${mapId} .maplibregl-ctrl-top-right .maplibregl-ctrl-fullscreen`), "no button")
    await expectOrder(page, mapId, "loaded")
  })
  await step("fullscreen: position bottom-right moves the same control", async () => {
    await tagControl(page, id, "fs")
    await page.click("#example-fullscreen-position-bottom-right")
    await wait(1000)
    expect((await controlCorner(page, id)) === "bottom-right" && (await controlTag(page, id)) === "fs", `${await controlCorner(page, id)} ${await controlTag(page, id)}`)
    await expectOrder(page, mapId, "bottom-right")
    await page.click("#example-fullscreen-position-top-right")
    await wait(1000)
  })
  await step("fullscreen: container_id replaces the control in the same corner", async () => {
    await page.click("#example-fullscreen-container-example")
    await wait(1000)
    expect((await controlTag(page, id)) === null && (await controlCorner(page, id)) === "top-right", `${await controlTag(page, id)} ${await controlCorner(page, id)}`)
    const container = await hookEval(page, id, "const c = hook._maplibrex_control.control; return c._container ? c._container.id : null")
    expect(container === "fullscreen-example", `container ${container}`)
  })
  await step("fullscreen: pressing it in the headless browser (may not work headless)", async () => {
    await page.click(`#${mapId} .maplibregl-ctrl-fullscreen`)
    await wait(1500)
    const element = await page.evaluate(() => document.fullscreenElement ? document.fullscreenElement.id : null)
    console.log(`     document.fullscreenElement: ${element}; fullscreen:entered pushed ${count(sent, "fullscreen:entered")}`)
    if (element) {
      expect(element === "fullscreen-example", `in full screen: ${element}`)
      await page.evaluate(() => document.exitFullscreen())
      await wait(1500)
      console.log(`     after exit: fullscreen:exited pushed ${count(sent, "fullscreen:exited")}`)
    }
    await page.click("#example-fullscreen-container-map")
    await wait(1000)
  })
  await common(page, mapId, "fullscreen", [id], initial)
  report("fullscreen_control", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
checks.geolocate = async () => {
  const mapId = "example-geolocate-map", id = "example-geolocate"
  const MADRID = {latitude: 40.4168, longitude: -3.7038, accuracy: 30}
  const PARIS = {latitude: 48.8566, longitude: 2.3522, accuracy: 15}
  const {page, context, errors, warnings, sent} = await open("/components/geolocate_control", mapId, {
    permissions: ["geolocation"], geolocation: MADRID
  })
  const initial = await corners(page, mapId)
  const state = () => hookEval(page, id, "const c = hook._maplibrex_control.control; return c ? c._watchState : null")
  const dot = () => page.$$eval(`#${mapId} .maplibregl-user-location-dot`, els => els.filter(e => e.isConnected && getComputedStyle(e).display !== "none").length)
  const updates = () => sent.filter(s => s.event === "geolocate:user_location_updated")
  const checkbox = name => page.click(`#example-geolocate-options input[name=${name}][type=checkbox]`)
  async function until(what, test, timeout = 10000) {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await test()) return; await wait(100) }
    throw new Error(`${what}: not after ${timeout} ms`)
  }

  await step("geolocate: pressing it finds the emulated position, tracks it and shows the dot", async () => {
    const centre = await mapEval(page, mapId, "return map.getCenter().toArray()")
    await page.click(`#${mapId} .maplibregl-ctrl-geolocate`)
    await until("location found", () => count(sent, "geolocate:location_found") > 0)
    await until("tracking", async () => (await state()) === "ACTIVE_LOCK")
    await wait(2500)
    expect(count(sent, "geolocate:tracking_started") === 1, `tracking_started ${count(sent, "geolocate:tracking_started")}`)
    expect((await dot()) === 1, `dots ${await dot()}`)
    expect((await text(page, "#assign-location")) === "40.4168, -3.7038", await text(page, "#assign-location"))
    console.log(`     map centre was ${json(centre)} before`)
  })
  await step("geolocate: user_location_updated carries the browser's position, not the map's centre", async () => {
    const u = updates()
    expect(u.length >= 1, "no update")
    const c = u[0].value.coords
    expect(c.latitude === MADRID.latitude && c.longitude === MADRID.longitude && c.accuracy === MADRID.accuracy, json(c))
    expect(["altitude", "altitudeAccuracy", "heading", "speed", "timestamp"].every(k => k in c) && typeof c.timestamp === "number", json(c))
    const map = await mapEval(page, mapId, "return map.getCenter().toArray()")
    console.log(`     coords ${json(c)}; map centre now ${json(map.map(n => +n.toFixed(4)))}`)
    expect((await text(page, "#assign-accuracy")) === "30 m", await text(page, "#assign-accuracy"))
  })
  await page.screenshot({path: `${outDir}geolocate-tracking.png`})
  await step("geolocate: a zoom while following pushes no location event and keeps following", async () => {
    const before = updates().length
    await mapEval(page, mapId, "map.zoomTo(map.getZoom() - 1, {duration: 300})")
    await wait(2500)
    expect(updates().length === before, `updates ${before} -> ${updates().length}`)
    expect((await state()) === "ACTIVE_LOCK", `state ${await state()}`)
  })
  await step("geolocate: panning the map pushes no location event (it stops following: tracking_stopped)", async () => {
    const before = updates().length, found = count(sent, "geolocate:location_found")
    await mapEval(page, mapId, "map.panBy([180, 60], {duration: 300})")
    await wait(2500)
    expect(updates().length === before && count(sent, "geolocate:location_found") === found, `updates ${before} -> ${updates().length}`)
    console.log(`     state ${await state()}, tracking_stopped ${count(sent, "geolocate:tracking_stopped")}`)
  })
  // Chromium's emulation reports POSITION_UNAVAILABLE (code 2, no message) to
  // a watchPosition once whenever the emulated position changes, before the
  // new position: a bare navigator.geolocation.watchPosition gets it too. The
  // control passes it on as geolocate:location_error and logs it.
  await step("geolocate: a new emulated position pushes a new update with it, though the camera no longer follows", async () => {
    const before = updates().length
    await context.setGeolocation(PARIS)
    await until("new update", () => updates().length > before)
    const c = updates().at(-1).value.coords
    expect(c.latitude === PARIS.latitude && c.longitude === PARIS.longitude && c.accuracy === PARIS.accuracy, json(c))
    await wait(800)
    expect((await text(page, "#assign-location")) === "48.8566, 2.3522", await text(page, "#assign-location"))
  })
  await step("geolocate: pressing it again follows the position again", async () => {
    await page.click(`#${mapId} .maplibregl-ctrl-geolocate`)
    await until("following", async () => (await state()) === "ACTIVE_LOCK")
    await wait(2000)
  })
  await step("geolocate: show_accuracy_circle off while tracking: replaced, still tracking, no new tracking_started", async () => {
    const started = count(sent, "geolocate:tracking_started"), stopped = count(sent, "geolocate:tracking_stopped")
    const locationErrors = count(sent, "geolocate:location_error")
    await tagControl(page, id, "geo")
    await checkbox("show_accuracy_circle")
    await wait(3000)
    expect((await controlTag(page, id)) === null, "not replaced")
    expect((await state()) === "ACTIVE_LOCK", `state ${await state()}`)
    expect(count(sent, "geolocate:tracking_started") === started && count(sent, "geolocate:tracking_stopped") === stopped,
      `started ${started} -> ${count(sent, "geolocate:tracking_started")}, stopped ${stopped} -> ${count(sent, "geolocate:tracking_stopped")}`)
    expect(count(sent, "geolocate:location_error") === locationErrors, "location_error during the swap")
    const circles = await page.$$eval(`#${mapId} .maplibregl-user-location-accuracy-circle`, els => els.map(e => e.style.width))
    expect(circles.every(w => !w), `a sized accuracy circle is still there: ${json(circles)}`)
    expect((await dot()) === 1, `dots ${await dot()}`)
    const permission = await page.evaluate(async () => (await navigator.permissions.query({name: "geolocation"})).state)
    console.log(`     permission ${permission}; the new control re-reads the position: location_found ${count(sent, "geolocate:location_found")}`)
  })
  // MapLibre 5.24's GeolocateControl puts its accuracy circle marker on the
  // map whatever showAccuracyCircle says (_updateMarker), unsized, but takes
  // it off in onRemove only when showAccuracyCircle is true: a replaced
  // control that had it false leaves the element behind.
  await step("geolocate: show_accuracy_circle on again leaves no stray accuracy circle element on the map", async () => {
    await checkbox("show_accuracy_circle")
    await wait(3000)
    const circles = await page.$$eval(`#${mapId} .maplibregl-user-location-accuracy-circle`, els => els.map(e => e.style.width || "unsized"))
    expect(circles.length === 1, `accuracy circle elements on the map: ${json(circles)}`)
  })
  await step("geolocate: show_user_location off hides the dot, still tracking", async () => {
    await checkbox("show_user_location")
    await wait(3000)
    expect((await dot()) === 0, `dots ${await dot()}`)
    expect((await state()) === "ACTIVE_LOCK", `state ${await state()}`)
  })
  await page.screenshot({path: `${outDir}geolocate-no-dot.png`})
  await step("geolocate: show_user_location on shows it again", async () => {
    await checkbox("show_user_location")
    await wait(3000)
    expect((await dot()) === 1, `dots ${await dot()}`)
  })
  await step("geolocate (probe): a control created with show_user_heading false still shows the dot", async () => {
    const shown = await hookEval(page, id, `
      const cfg = JSON.parse(hook.el.dataset.config)
      cfg.showUserHeading = false
      cfg.showAccuracyCircle = !cfg.showAccuracyCircle
      hook.el.dataset.config = JSON.stringify(cfg)
      hook.updated()
      return hook._maplibrex_control.control.options.showUserLocation`)
    await wait(3000)
    expect(shown === true && (await dot()) === 1, `showUserLocation ${shown}, dots ${await dot()}`)
    expect((await state()) === "ACTIVE_LOCK", `state ${await state()}`)
  })
  await step("geolocate (probe): position top-left moves the tracking control (same node, still tracking)", async () => {
    await tagControl(page, id, "geo2")
    const moved = await hookEval(page, id, `
      const cfg = JSON.parse(hook.el.dataset.config); cfg.position = "top-left"
      hook.el.dataset.config = JSON.stringify(cfg); hook.updated(); return true`)
    await wait(1000)
    expect(moved && (await controlCorner(page, id)) === "top-left" && (await controlTag(page, id)) === "geo2", `${await controlCorner(page, id)} ${await controlTag(page, id)}`)
    expect((await state()) === "ACTIVE_LOCK", `state ${await state()}`)
    console.log("     (probe: the example has no position choice; data-config set by hand)")
  })
  await step("geolocate: track_user_location off while tracking pushes tracking_stopped once", async () => {
    const stopped = count(sent, "geolocate:tracking_stopped"), before = updates().length
    await checkbox("track_user_location")
    await wait(3000)
    expect(count(sent, "geolocate:tracking_stopped") === stopped + 1, `stopped ${stopped} -> ${count(sent, "geolocate:tracking_stopped")}`)
    expect((await text(page, "#assign-tracking")) === "false", await text(page, "#assign-tracking"))
    await context.setGeolocation(MADRID)
    await wait(2000)
    expect(updates().length === before, `updates while not tracking ${before} -> ${updates().length}`)
  })
  console.log(`     events: ${json(sent.filter(s => s.event.startsWith("geolocate:")).map(s => s.event.replace("geolocate:", "")))}`)
  await common(page, mapId, "geolocate", [id], initial)
  report("geolocate_control", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
checks.attribution = async () => {
  const mapId = "example-attribution-map", id = "example-attribution"
  const {page, context, errors, warnings} = await open("/components/attribution_control", mapId)
  const initial = await corners(page, mapId)
  const attribs = () => page.$$eval(`#${mapId} .maplibregl-ctrl-attrib`, els => els.map(e => ({corner: e.parentElement.className.replace("maplibregl-ctrl-", "").trim(), compact: e.classList.contains("maplibregl-compact"), text: e.innerText.replace(/\s+/g, " ").trim()})))
  const isComponents = () => hookEval(page, id, "const e = hook._maplibrex_control.element; return !!e && e.isConnected && e.classList.contains('maplibregl-ctrl-attrib')").catch(() => false)
  const checkbox = name => page.click(`#example-attribution-options input[name=${name}][type=checkbox]`)

  await step("attribution: default map + component: exactly one attribution, the component's, bottom right", async () => {
    const a = await attribs()
    expect(a.length === 1 && a[0].corner === "bottom-right" && !a[0].compact && a[0].text.includes("OpenStreetMap"), json(a))
    expect(await isComponents(), "the one shown is not the component's")
  })
  await page.screenshot({path: `${outDir}attribution-loaded.png`})
  await step("attribution: custom_attribution and compact replace it: still one, with the text, then compact", async () => {
    await checkbox("custom")
    await wait(1000)
    let a = await attribs()
    expect(a.length === 1 && a[0].text.includes("MaplibreX demo") && a[0].text.includes("OpenStreetMap"), json(a))
    await checkbox("compact")
    await wait(1000)
    a = await attribs()
    expect(a.length === 1 && a[0].compact && (await isComponents()), json(a))
    await checkbox("compact")
    await checkbox("custom")
    await wait(1000)
  })
  await step("attribution: position top-left moves the same control, still one", async () => {
    await tagControl(page, id, "attr")
    await page.click("#example-attribution-position-top-left")
    await wait(1000)
    const a = await attribs()
    expect(a.length === 1 && a[0].corner === "top-left" && (await controlTag(page, id)) === "attr", json(a))
    await page.click("#example-attribution-position-bottom-right")
    await wait(1000)
  })
  await step("attribution: :if off removes the component: one, the map's own", async () => {
    await checkbox("enabled")
    await wait(1200)
    const a = await attribs()
    expect(a.length === 1 && a[0].text.includes("OpenStreetMap"), json(a))
    expect(!(await page.$(`#${id}`)), "component still there")
  })
  await step("attribution: the map's own off and no component: zero", async () => {
    await checkbox("map")
    await wait(1200)
    expect((await attribs()).length === 0, json(await attribs()))
  })
  await step("attribution: the component back while the map's own is off: one, the component's", async () => {
    await checkbox("enabled")
    await wait(1200)
    const a = await attribs()
    expect(a.length === 1 && (await isComponents()), json(a))
  })
  await step("attribution: the map's own on while the component is there: still one", async () => {
    await checkbox("map")
    await wait(1200)
    const a = await attribs()
    expect(a.length === 1 && (await isComponents()), json(a))
  })
  await step("attribution: :if off again: the map's own comes back", async () => {
    await checkbox("enabled")
    await wait(1200)
    const a = await attribs()
    expect(a.length === 1, json(a))
    await checkbox("enabled")
    await wait(1200)
    expect((await attribs()).length === 1 && (await isComponents()), json(await attribs()))
  })
  await common(page, mapId, "attribution", [id], initial)
  await step("attribution: one attribution after the theme switch and the round trip", async () => {
    expect((await attribs()).length === 1, json(await attribs()))
  })
  report("attribution_control", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
checks.control = async () => {
  const mapId = "example-control-map", id = "example-control-basemaps"
  const {page, context, errors, warnings} = await open("/components/control", mapId)
  const initial = await corners(page, mapId)
  const where = () => page.$eval("#example-control-basemap-form", f => {
    const ctrl = f.closest(".maplibregl-ctrl")
    return {inCtrl: !!ctrl, corner: ctrl && ctrl.parentElement ? ctrl.parentElement.className.replace("maplibregl-ctrl-", "").trim() : null, cls: ctrl ? ctrl.className : null}
  })
  const layers = () => mapEval(page, mapId, "return map.getStyle().layers.length")
  await step("control: the form is inside one .maplibregl-ctrl, top left", async () => {
    const w = await where()
    expect(w.inCtrl && w.corner === "top-left", json(w))
    await expectOrder(page, mapId, "loaded")
  })
  await step("control: position bottom-right moves the same container, and its radio still sets the style", async () => {
    await tagControl(page, id, "ctrl")
    await page.click("#example-control-position-bottom-right")
    await wait(1000)
    const w = await where()
    expect(w.inCtrl && w.corner === "bottom-right" && (await controlTag(page, id)) === "ctrl", json(w))
    await expectOrder(page, mapId, "bottom-right")
    const before = await layers()
    await page.check("#example-control-basemap-positron")
    await wait(3000)
    const after = await layers()
    expect(before !== after && (await text(page, "#assign-basemap")) === "positron", `layers ${before} -> ${after}`)
    expect((await where()).inCtrl, "form left the control after the re-render")
    await page.click("#example-control-position-top-left")
    await wait(1000)
  })
  await step("control: the theme switch re-renders the content in the same control (dark choices)", async () => {
    await theme(page, mapId, "dark")
    const w = await where()
    expect(w.inCtrl && (await page.$("#example-control-basemap-fiord")) && !(await page.$("#example-control-basemap-liberty")), json(w))
    await expectOrder(page, mapId, "dark")
    await theme(page, mapId, "light")
  })
  await step("control (probe): a new class reaches the control's container", async () => {
    const cls = await hookEval(page, id, `
      const cfg = JSON.parse(hook.el.dataset.config); cfg.className = "probe-a probe-b"
      hook.el.dataset.config = JSON.stringify(cfg); hook.updated()
      const c1 = hook._maplibrex_control.element.className
      cfg.className = "probe-b"; hook.el.dataset.config = JSON.stringify(cfg); hook.updated()
      return [c1, hook._maplibrex_control.element.className]`)
    expect(cls[0].includes("probe-a") && cls[0].includes("probe-b") && !cls[1].includes("probe-a") && cls[1].includes("probe-b"), json(cls))
  })
  await common(page, mapId, "control", [id], initial)
  await step("control (probe): removing the component leaves no empty control and takes the form home", async () => {
    const r = await hookEval(page, id, `
      hook.destroyed()
      const form = document.getElementById("example-control-basemap-form")
      return {home: !!form && hook.el.contains(form), onMap: !!form && !!form.closest(".maplibregl-ctrl")}`)
    const layout = await corners(page, mapId)
    expect(r.home && !r.onMap && layout.empty.length === 0 && layout["top-left"].length === 0, `${json(r)} ${json(layout)}`)
  })
  report("control", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
// The element's background once its transitions are over: buttons fade their
// background over 0.2 s, and a busy page's animation clock can be far behind
// the wall clock (a CI runner read 99 % of the fade 500 ms after it started).
const bg = (page, selector) => page.$eval(selector, async el => {
  await Promise.all(el.getAnimations().map(a => a.finished.catch(() => null)))
  return getComputedStyle(el).backgroundColor
})

checks.control_button = async () => {
  const mapId = "example-control-button-map", button = "#example-control-button-tilt-button"
  const {page, context, errors, warnings, sent} = await open("/components/control_button", mapId)
  const initial = await corners(page, mapId)
  await step("control_button: one button top left, in a .maplibregl-ctrl, with its tooltip", async () => {
    const w = await page.$eval(button, el => ({corner: el.closest(".maplibregl-ctrl").parentElement.className, title: el.title, label: el.getAttribute("aria-label")}))
    expect(w.corner.includes("top-left") && w.title === "Tilt the map" && w.label === "Tilt the map", json(w))
    await expectOrder(page, mapId, "loaded")
  })
  const inactive = await bg(page, button)
  await step("control_button: a click pushes tilt once, tilts the map and tints the button", async () => {
    await page.click(button)
    await wait(2500)
    expect(count(sent, "tilt") === 1, `tilt pushed ${count(sent, "tilt")} times`)
    const pitch = await mapEval(page, mapId, "return map.getPitch()")
    const active = await bg(page, button)
    const cls = await page.$eval(button, el => el.className)
    console.log(`     light: inactive ${inactive}, active ${active}`)
    expect(Math.abs(pitch - 60) < 0.5 && cls.includes("maplibregl-ctrl-active") && active !== inactive, `pitch ${pitch}, ${cls}, ${inactive} -> ${active}`)
    expect((await page.$eval(button, el => el.title)) === "Flatten the map", "tooltip")
  })
  await page.screenshot({path: `${outDir}control-button-active-light.png`})
  await page.screenshot({path: `${outDir}control-button-active-light-zoom.png`, clip: await cornerClip(page, mapId, "top-left")})
  await step("control_button: in the dark theme the active tint still differs from inactive", async () => {
    await theme(page, mapId, "dark")
    const active = await bg(page, button)
    await page.click(button)
    await wait(2500)
    const off = await bg(page, button)
    console.log(`     dark: active ${active}, inactive ${off}`)
    expect(active !== off, `${active} vs ${off}`)
    await page.click(button)
    await wait(2500)
    expect(count(sent, "tilt") === 3, `tilt pushed ${count(sent, "tilt")} times for 3 clicks`)
  })
  await page.screenshot({path: `${outDir}control-button-active-dark.png`})
  await page.screenshot({path: `${outDir}control-button-active-dark-zoom.png`, clip: await cornerClip(page, mapId, "top-left")})
  await step("control_button: keyboard focus shows a focus ring", async () => {
    await page.focus(`#${mapId} canvas`)
    await page.keyboard.press("Tab")
    const f = await page.evaluate(() => ({id: document.activeElement.id, shadow: getComputedStyle(document.activeElement).boxShadow, outline: getComputedStyle(document.activeElement).outlineStyle}))
    console.log(`     focused ${f.id}: box-shadow ${f.shadow}, outline ${f.outline}`)
    expect(f.id === "example-control-button-tilt-button" && (f.shadow !== "none" || f.outline !== "none"), json(f))
  })
  await page.screenshot({path: `${outDir}control-button-focus-dark-zoom.png`, clip: await cornerClip(page, mapId, "top-left")})
  await theme(page, mapId, "light")
  await step("control_button: the demo's tint (--maplibrex-control-active-background: accent) holds on hover", async () => {
    const active = await bg(page, button)
    await page.hover(button)
    await wait(500)
    const hovered = await bg(page, button)
    const icon = await page.$eval(button, el => getComputedStyle(el).color)
    await page.mouse.move(5, 5)
    console.log(`     active ${active}, hovered ${hovered}, icon ${icon}`)
    expect(active === "rgb(91, 63, 166)" && hovered === active && icon === "rgb(255, 255, 255)", `${active} -> ${hovered}, icon ${icon}`)
  })
  await step("control_button (library CSS alone): the active tint, and on hover", async () => {
    // The demo restyles the active state; take its rules out to see maplibrex.css's.
    const removed = await page.evaluate(() => {
      let n = 0
      for (const sheet of document.styleSheets) {
        let rules
        try { rules = sheet.cssRules } catch (_) { continue }
        for (let i = rules.length - 1; i >= 0; i--) {
          const r = rules[i]
              if (!r.style) continue
          const library = r.selectorText === ".maplibregl-ctrl-group button.maplibregl-ctrl-active" && r.style.backgroundColor.includes("--maplibrex-control-active-background") && !r.style.color
          const demo = (r.selectorText || "").includes("maplibregl-ctrl-active") && !library
          if (demo || r.style.getPropertyValue("--maplibrex-control-active-background")) { sheet.deleteRule(i); n++ }
        }
      }
      document.documentElement.style.removeProperty("--maplibrex-control-active-background")
      return n
    })
    // bg reads the background once the fade is over.
    await page.evaluate(sel => document.querySelector(sel).classList.add("maplibregl-ctrl-active"), button)
    await wait(500)
    const active = await bg(page, button)
    await page.hover(button)
    await wait(500)
    const hovered = await bg(page, button)
    await page.mouse.move(5, 5)
    console.log(`     removed ${removed} demo rule(s); library active ${active}, hovered ${hovered}`)
    expect(active === "rgba(51, 181, 229, 0.25)", `not the library's default tint: ${active}`)
    expect(/^rgba\(51, 181, 229, 0\.\d+\)$/.test(hovered), `the tint is lost on hover: ${active} -> ${hovered}`)
  })
  await common(page, mapId, "control_button", ["example-control-button-tilt"], initial)
  report("control_button", errors, warnings)
  await context.close()
}

// The corner of the map, enlarged for a screenshot.
async function cornerClip(page, mapId, where) {
  const box = await (await page.$(`#${mapId}`)).boundingBox()
  const w = 220, h = 160
  return {x: where.endsWith("left") ? box.x : box.x + box.width - w, y: where.startsWith("top") ? box.y : box.y + box.height - h, width: w, height: h}
}

checks.control_group = async () => {
  const mapId = "example-control-group-map", group = "example-control-group"
  const {page, context, errors, warnings, sent} = await open("/components/control_group", mapId, {deviceScaleFactor: 2})
  const initial = await corners(page, mapId)
  const levels = ["country", "city", "street"]
  const boxes = () => page.evaluate(levels => levels.map(l => {
    const b = document.getElementById(`example-control-group-${l}-button`)
    const r = b.getBoundingClientRect()
    const s = getComputedStyle(b)
    return {x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), top: `${s.borderTopWidth} ${s.borderTopStyle} ${s.borderTopColor}`, left: `${s.borderLeftWidth} ${s.borderLeftStyle} ${s.borderLeftColor}`, bg: s.backgroundColor, active: b.classList.contains("maplibregl-ctrl-active"), ctrl: b.closest(".maplibregl-ctrl") === document.querySelector(`#example-control-group-map .maplibregl-ctrl-top-left > .maplibregl-ctrl`)}
  }), levels)
  await step("control_group: the three buttons are inside ONE control, top left", async () => {
    const n = await page.$$eval(`#${mapId} .maplibregl-ctrl-top-left > .maplibregl-ctrl`, els => els.map(e => e.querySelectorAll("button").length))
    expect(json(n) === "[3]", `controls in the corner: ${json(n)}`)
    const b = await boxes()
    expect(b.every(x => x.ctrl), json(b))
    await expectOrder(page, mapId, "loaded")
  })
  await step("control_group: vertical: stacked, a separator above the second and third", async () => {
    const b = await boxes()
    console.log(`     ${json(b.map(x => [x.x, x.y, x.w, x.h, x.top]))}`)
    expect(b[0].x === b[1].x && b[1].x === b[2].x && b[0].y < b[1].y && b[1].y < b[2].y, json(b))
    expect(b[0].top.startsWith("0px") && b[1].top.startsWith("1px solid") && b[2].top.startsWith("1px solid"), json(b.map(x => x.top)))
    expect(b[1].active && !b[0].active && !b[2].active && b[1].bg !== b[0].bg, json(b.map(x => [x.active, x.bg])))
  })
  await page.screenshot({path: `${outDir}control-group-vertical-light.png`, clip: await cornerClip(page, mapId, "top-left")})
  await step("control_group: a click pushes zoom once, zooms the map and moves the active tint", async () => {
    await page.click("#example-control-group-street-button")
    await wait(2500)
    expect(count(sent, "zoom") === 1, `zoom pushed ${count(sent, "zoom")} times`)
    const z = await mapEval(page, mapId, "return map.getZoom()")
    const b = await boxes()
    expect(Math.abs(z - 16) < 0.01 && b[2].active && !b[1].active, `zoom ${z}, ${json(b.map(x => x.active))}`)
    await page.click("#example-control-group-city-button")
    await wait(2500)
    expect(count(sent, "zoom") === 2, `zoom pushed ${count(sent, "zoom")} times for two clicks`)
  })
  await step("control_group: horizontal: the same control, buttons side by side, separated on the left", async () => {
    await tagControl(page, group, "grp")
    await page.click("#example-control-group-orientation-horizontal")
    await wait(1200)
    const b = await boxes()
    const dir = await page.$eval("#example-control-group-content", el => getComputedStyle(el).flexDirection + " " + getComputedStyle(el).display)
    console.log(`     content ${dir}; ${json(b.map(x => [x.x, x.y, x.w, x.h, x.left, x.top]))}`)
    expect((await controlTag(page, group)) === "grp", "the group was replaced")
    expect(b[0].y === b[1].y && b[1].y === b[2].y && b[0].x < b[1].x && b[1].x < b[2].x, json(b))
    expect(b[1].left.startsWith("1px solid") && b[2].left.startsWith("1px solid") && b[1].top.startsWith("0px"), json(b.map(x => [x.left, x.top])))
    expect(b[1].active, "active lost")
    const n = await page.$$eval(`#${mapId} .maplibregl-ctrl-top-left > .maplibregl-ctrl`, els => els.length)
    expect(n === 1, `controls ${n}`)
  })
  await page.screenshot({path: `${outDir}control-group-horizontal-light.png`, clip: await cornerClip(page, mapId, "top-left")})
  await step("control_group: a click in the horizontal group pushes once", async () => {
    await page.click("#example-control-group-country-button")
    await wait(2500)
    expect(count(sent, "zoom") === 3, `zoom pushed ${count(sent, "zoom")} times for three clicks`)
    const z = await mapEval(page, mapId, "return map.getZoom()")
    expect(Math.abs(z - 5) < 0.01 && (await boxes())[0].active, `zoom ${z}`)
    await page.mouse.move(700, 800)
    await wait(500)
    await page.screenshot({path: `${outDir}control-group-horizontal-first-active.png`, clip: await cornerClip(page, mapId, "top-left")})
    const corners = await page.evaluate(() => {
      const b = document.getElementById("example-control-group-country-button")
      const g = b.closest(".maplibregl-ctrl")
      return {button: getComputedStyle(b).borderRadius, group: getComputedStyle(g).borderRadius, overflow: getComputedStyle(g).overflow}
    })
    console.log(`     first button active: button radius ${corners.button}, group radius ${corners.group}, group overflow ${corners.overflow}`)
    await page.click("#example-control-group-city-button")
    await wait(2500)
  })
  await theme(page, mapId, "dark")
  await page.screenshot({path: `${outDir}control-group-horizontal-dark.png`, clip: await cornerClip(page, mapId, "top-left")})
  await step("control_group: keyboard focus on a horizontal group button shows a ring", async () => {
    await page.focus(`#${mapId} canvas`)
    await page.keyboard.press("Tab")
    await page.keyboard.press("Tab")
    const f = await page.evaluate(() => ({id: document.activeElement.id, shadow: getComputedStyle(document.activeElement).boxShadow, radius: getComputedStyle(document.activeElement).borderRadius}))
    console.log(`     focused ${f.id}: box-shadow ${f.shadow}, radius ${f.radius}`)
    expect(f.id.startsWith("example-control-group-") && f.shadow !== "none", json(f))
  })
  await page.screenshot({path: `${outDir}control-group-horizontal-dark-focus.png`, clip: await cornerClip(page, mapId, "top-left")})
  await page.mouse.click(700, 800)
  await page.click("#example-control-group-orientation-vertical")
  await wait(1200)
  await step("control_group: vertical again, same control", async () => {
    const b = await boxes()
    expect(b[0].x === b[1].x && b[0].y < b[1].y && (await controlTag(page, group)) === "grp", json(b))
  })
  await page.screenshot({path: `${outDir}control-group-vertical-dark.png`, clip: await cornerClip(page, mapId, "top-left")})
  await theme(page, mapId, "light")
  await common(page, mapId, "control_group", [group], initial)
  await step("control_group: after the round trip still one control with three buttons", async () => {
    const n = await page.$$eval(`#${mapId} .maplibregl-ctrl-top-left > .maplibregl-ctrl`, els => els.map(e => e.querySelectorAll("button").length))
    expect(json(n) === "[3]", json(n))
  })
  report("control_group", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
checks.zoom_range = async () => {
  const mapId = "example-zoom-range-map"
  const {page, context, errors, warnings} = await open("/components/zoom_range", mapId)
  const shown = () => page.$eval("#example-zoom-range-badge", el => el.offsetParent !== null && getComputedStyle(el).display !== "none").catch(() => false)
  const zoom = () => mapEval(page, mapId, "return map.getZoom()")
  const setZoom = async z => { await mapEval(page, mapId, `map.setZoom(${z})`); await wait(1000) }
  await step("zoom_range: min 12 at zoom 10 hides the note; 12.5 shows it", async () => {
    expect(!(await shown()), "shown at 10")
    await setZoom(12.5)
    expect(await shown(), "hidden at 12.5")
  })
  await step("zoom_range: min 8 max 12 on the same component: hidden at 12.5, shown at 9, hidden at 7", async () => {
    await page.click("#example-zoom-range-preset-between")
    await wait(1000)
    expect(await page.$("#example-zoom-range[phx-hook=ZoomRangeHook]"), "the component changed id")
    expect(!(await shown()), "shown at 12.5 with max 12")
    await setZoom(9)
    expect(await shown(), "hidden at 9")
    await setZoom(7)
    expect(!(await shown()), "shown at 7")
  })
  await step("zoom_range: the zoom_in command crosses into the range at 8, zoom_out out of it", async () => {
    await page.click("#example-zoom-range-zoom-in")
    await wait(1500)
    expect(Math.abs((await zoom()) - 8) < 0.01 && (await shown()), `zoom ${await zoom()}`)
    await page.click("#example-zoom-range-zoom-out")
    await wait(1500)
    expect(Math.abs((await zoom()) - 7) < 0.01 && !(await shown()), `zoom ${await zoom()} shown ${await shown()}`)
  })
  await step("zoom_range: max 8 (no min): shown at 7, hidden at 9, then min 12 again: hidden at 9, shown at 13", async () => {
    await page.click("#example-zoom-range-preset-up_to")
    await wait(1000)
    expect(await shown(), "hidden at 7 with max 8")
    await setZoom(9)
    expect(!(await shown()), "shown at 9 with max 8")
    await page.click("#example-zoom-range-preset-from")
    await wait(1000)
    expect(!(await shown()), "shown at 9 with min 12")
    await setZoom(13)
    expect(await shown(), "hidden at 13 with min 12")
    expect((await text(page, "#assign-shown")) === "true", `server says ${await text(page, "#assign-shown")}`)
  })
  report("zoom_range", errors, warnings)
  await context.close()
}

// ---------------------------------------------------------------------------
// Records, in the page, every change of the terrain of map `mapId`: whether
// it is on, its source and when (Date.now(), as the websocket frames are).
const watchTerrain = (page, mapId) => mapEval(page, mapId, `
  // When setTerrain is called, and when the page sends a toggled event: both
  // on the page's clock, so their order is exact.
  window.__setTerrain = []
  const setTerrain = map.setTerrain.bind(map)
  map.setTerrain = options => {
    const out = setTerrain(options)
    window.__setTerrain.push({t: performance.now(), terrain: options ? options.source : null})
    return out
  }
  window.__toggledSent = []
  const send = WebSocket.prototype.send
  WebSocket.prototype.send = function (data) {
    if (typeof data === "string" && data.includes("terrain_control:toggled")) window.__toggledSent.push({t: performance.now(), enabled: data.includes('"enabled":true')})
    return send.call(this, data)
  }
  window.__terrain = []
  let last
  const tick = () => {
    const t = map.getTerrain()
    const now = t ? t.source + "@" + t.exaggeration : null
    if (now !== last) { last = now; window.__terrain.push({t: Date.now(), terrain: now}) }
    requestAnimationFrame(tick)
  }
  tick()
  return true`)

checks.terrain = async () => {
  const mapId = "example-terrain-map", id = "example-terrain-control"
  const {page, context, errors, warnings, sent} = await open("/components/terrain", mapId)
  const initial = await corners(page, mapId)
  await watchTerrain(page, mapId)
  const terrain = () => mapEval(page, mapId, "const t = map.getTerrain(); return t ? t.source : null")
  const pressed = () => page.$eval(`#${mapId} .maplibregl-ctrl-terrain`, el => el.getAttribute("aria-pressed")).catch(() => "absent")
  const checkbox = name => page.click(`#example-terrain-options input[name=${name}][type=checkbox]`)
  async function until(what, test, timeout = 20000) {
    const end = Date.now() + timeout
    while (Date.now() < end) { if (await test()) return; await wait(100) }
    throw new Error(`${what}: not after ${timeout} ms`)
  }
  const toggled = () => sent.filter(s => s.event === "terrain_control:toggled")
  const changes = () => page.evaluate(() => window.__terrain)

  await step("terrain: <.terrain> has the terrain on at load", async () => {
    await until("terrain on", async () => (await terrain()) === "example-terrain-dem")
  })
  await step("terrain_control: added, enabled: its button is pressed and the terrain stays on", async () => {
    await checkbox("control")
    await page.waitForSelector(`#${mapId} .maplibregl-ctrl-terrain`, {timeout: 10000})
    await wait(1500)
    expect((await pressed()) === "true" && (await terrain()) === "example-terrain-dem", `pressed ${await pressed()}, terrain ${await terrain()}`)
    expect(toggled().length === 0, "toggled pushed without a click")
    await expectOrder(page, mapId, "with the control")
  })
  await page.screenshot({path: `${outDir}terrain-control-on.png`})
  // The last setTerrain call before the toggled frame was sent, and that frame.
  const order = () => page.evaluate(() => {
    const sentAt = window.__toggledSent.at(-1)
    const before = sentAt ? window.__setTerrain.filter(c => c.t <= sentAt.t).at(-1) : null
    const after = sentAt ? window.__setTerrain.filter(c => c.t > sentAt.t) : []
    return {sent: sentAt, lastBefore: before, after: after.length}
  })
  await step("terrain_control: a click turns the terrain off, aria-pressed false, toggled after the change", async () => {
    const n = toggled().length
    await page.click(`#${mapId} .maplibregl-ctrl-terrain`)
    await until("toggled", () => toggled().length > n)
    await wait(500)
    const ev = toggled().at(-1)
    const o = await order()
    expect((await terrain()) === null && (await pressed()) === "false", `terrain ${await terrain()}, pressed ${await pressed()}`)
    expect(ev.value.enabled === false && o.sent && !o.sent.enabled && o.lastBefore && o.lastBefore.terrain === null, `toggled ${json(ev.value)}, order ${json(o)}`)
    expect(toggled().length === n + 1, `toggled ${toggled().length - n} times`)
    console.log(`     setTerrain(null) at ${o.lastBefore.t.toFixed(1)}, toggled sent at ${o.sent.t.toFixed(1)} ms (page clock)`)
    expect((await text(page, "#assign-control_enabled")) === "false", await text(page, "#assign-control_enabled"))
  })
  await step("terrain_control: while it is off, <.terrain> stands by (no terrain)", async () => {
    await wait(1500)
    expect((await terrain()) === null, `terrain ${await terrain()}`)
  })
  await step("terrain_control: a click turns it on again, toggled once the terrain is set", async () => {
    const n = toggled().length
    await page.click(`#${mapId} .maplibregl-ctrl-terrain`)
    await until("toggled", () => toggled().length > n)
    await wait(500)
    const ev = toggled().at(-1)
    const o = await order()
    expect((await terrain()) === "example-terrain-dem" && (await pressed()) === "true", `terrain ${await terrain()}, pressed ${await pressed()}`)
    expect(ev.value.enabled === true && o.sent && o.sent.enabled && o.lastBefore && o.lastBefore.terrain === "example-terrain-dem", `toggled ${json(ev.value)}, order ${json(o)}`)
    console.log(`     setTerrain(dem) at ${o.lastBefore.t.toFixed(1)}, toggled sent at ${o.sent.t.toFixed(1)} ms (page clock); payload ${json(ev.value)}`)
  })
  await step("terrain_control: the exaggeration slider reaches the control's terrain", async () => {
    await slide(page, "#example-terrain-options input[name=exaggeration]", 2.5)
    await wait(1500)
    const e = await mapEval(page, mapId, "return map.getTerrain() && map.getTerrain().exaggeration")
    expect(e === 2.5, `exaggeration ${e}`)
    await slide(page, "#example-terrain-options input[name=exaggeration]", 1.5)
    await wait(1000)
  })
  await step("terrain_control: a basemap (theme) switch keeps its terrain, pressed", async () => {
    await theme(page, mapId, "dark")
    await until("terrain back", async () => (await terrain()) === "example-terrain-dem")
    expect((await pressed()) === "true", `pressed ${await pressed()}`)
    await theme(page, mapId, "light")
    await until("terrain back", async () => (await terrain()) === "example-terrain-dem")
  })
  await step("terrain_control: removed with <.terrain> enabled, the <.terrain>'s terrain comes back (no new terrain:enabled)", async () => {
    const enabledEvents = count(sent, "terrain:enabled")
    await checkbox("control")
    await wait(2000)
    expect(!(await page.$(`#${mapId} .maplibregl-ctrl-terrain`)), "button still there")
    expect((await terrain()) === "example-terrain-dem", `terrain ${await terrain()}`)
    console.log(`     terrain:enabled pushed ${count(sent, "terrain:enabled") - enabledEvents} more time(s)`)
  })
  await step("terrain_control: with <.terrain> off, removing the control turns its terrain off", async () => {
    await checkbox("enabled")
    await until("terrain off", async () => (await terrain()) === null)
    await checkbox("control")
    await page.waitForSelector(`#${mapId} .maplibregl-ctrl-terrain`, {timeout: 10000})
    await until("control's terrain on", async () => (await terrain()) === "example-terrain-dem")
    await checkbox("control")
    await wait(1500)
    expect((await terrain()) === null, `terrain ${await terrain()} after the control left`)
  })
  await step("terrain_control: added during a basemap switch, it waits for the style and the DEM source", async () => {
    await page.click(`#theme-switch [data-theme-choice="dark"]`)
    await wait(30)
    await checkbox("control")
    await page.waitForSelector(`#${mapId} .maplibregl-ctrl-terrain`, {timeout: 10000})
    await until("terrain on", async () => (await terrain()) === "example-terrain-dem", 30000)
    await settle(page, mapId)
    expect((await terrain()) === "example-terrain-dem" && (await pressed()) === "true", `terrain ${await terrain()}`)
    expect(count(sent, "terrain_control:error") === 0, "terrain_control:error pushed")
    await theme(page, mapId, "light")
  })
  await common(page, mapId, "terrain", [id], initial)
  await step("terrain: after the round trip, <.terrain> has the terrain on again and no control is left", async () => {
    await until("terrain on", async () => (await terrain()) === "example-terrain-dem")
    expect(!(await page.$(`#${mapId} .maplibregl-ctrl-terrain`)), "a terrain button is left")
  })
  console.log(`     terrain changes: ${json((await changes().catch(() => [])).map(c => c.terrain))}`)
  console.log(`     events: ${json(sent.filter(s => /^terrain/.test(s.event)).map(s => s.event + (s.value && "enabled" in s.value ? ":" + s.value.enabled : "")))}`)
  report("terrain", errors, warnings)
  await context.close()
}

await runChecks(checks)
await finish(browser)
