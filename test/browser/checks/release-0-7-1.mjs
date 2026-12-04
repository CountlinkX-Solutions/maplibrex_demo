// What MaplibreX 0.7.1 adds, seen in the browser: the toolbar of <.draw>,
// which sets the mode in the browser, or, with `mode`, asks the LiveView for
// it, in the page's language (#175); draw:started and draw:cancelled, which
// open and close the draw example's form for a new geofence (#176); and a
// pinch with two fingers on the live fleet while the map follows a truck,
// which zooms the map and keeps following it (#193).
// The steps read Terra Draw's mode, the toolbar's buttons, the camera and
// the events the page pushes, and wait long, so that they hold under
// SwiftShader.
//   node test/browser/checks/release-0-7-1.mjs [toolbar] [form] [mode] [spanish] [pinch]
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

const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())
const now = page => page.evaluate(() => performance.now())
const pushedSince = (page, t0, prefix = "") => page.evaluate(([t0, prefix]) => window.__pushed.filter(p => p.t >= t0 && p.event.startsWith(prefix)), [t0, prefix])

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

const checks = {}

// ---------------------------------------------------------------------------
// The draw example: its drawing, "example-draw", on "example-draw-map", with
// the drawing's toolbar in the map's top-left corner at first.
const DRAW_MAP = "example-draw-map", DRAW = "example-draw"
const TOOLBAR = ".maplibrex-draw-toolbar"
const MODES = ["polygon", "rectangle", "circle", "select"]

const drawMode = page => page.evaluate(id => window.__liveHook(id)._maplibrex_draw.session.draw.getMode(), DRAW)
const drawStarted = page => until("Terra Draw started", () => page.evaluate(id => {
  const drawing = window.__liveHook(id)._maplibrex_draw
  return !!(drawing && drawing.session && drawing.session.started)
}, DRAW), 60000)
const buttons = page => page.$$eval(`${TOOLBAR} button`, bs => bs.map(b => ({
  name: b.className.replace("maplibrex-draw-", ""), label: b.getAttribute("aria-label"), title: b.title,
  pressed: b.getAttribute("aria-pressed"), disabled: b.disabled
})))
const button = (page, name) => page.$(`${TOOLBAR} .maplibrex-draw-${name}`)
const pressed = async (page, name) => (await (await button(page, name)).getAttribute("aria-pressed")) === "true"
const config = page => page.$eval(`#${DRAW}`, el => JSON.parse(el.dataset.config))

// A point on the map's canvas, as fractions of its width and height, in
// page pixels: west of the Saône, where no geofence is.
const at = (box, fx, fy) => [Math.round(box.x + fx * box.w), Math.round(box.y + fy * box.h)]
const CORNERS = [[0.1, 0.18], [0.26, 0.14], [0.28, 0.46], [0.12, 0.5]]

async function clickMap(page, [x, y]) {
  await page.mouse.move(x, y, {steps: 6})
  await wait(150)
  await page.mouse.click(x, y)
  await wait(300)
}

checks.toolbar = async () => {
  const {page, context, errors} = await open("/components/draw", DRAW_MAP)
  await drawStarted(page)

  await step("toolbar: the drawing's toolbar is on the map, a button per mode and one that cancels, labelled", async () => {
    await page.waitForSelector(TOOLBAR)
    const found = await buttons(page)
    console.log(`     buttons ${json(found.map(b => `${b.name}:${b.title}`))}`)
    expect(json(found.map(b => b.name)) === json([...MODES, "cancel"]), json(found))
    expect(found.every(b => b.label && b.label === b.title), json(found))
    expect(found.find(b => b.name === "polygon").title === "Draw a polygon", json(found))
    expect(found.find(b => b.name === "cancel").disabled, "the cancel button is enabled with no shape under way")
    const corner = await page.$eval(TOOLBAR, el => !!el.closest(".maplibregl-ctrl-top-left"))
    expect(corner, "the toolbar is not in the top-left corner")
    expect((await drawMode(page)) === "static", `mode ${await drawMode(page)}`)
  })

  await step("toolbar: a button sets the mode in the browser, pressed, and tells the LiveView with draw:mode_changed", async () => {
    const t0 = await now(page)
    await (await button(page, "polygon")).click()
    await until("Terra Draw in polygon", async () => (await drawMode(page)) === "polygon" || drawMode(page))
    expect(await pressed(page, "polygon"), "the polygon button is not pressed")
    await until("draw:mode_changed pushed", async () => (await pushedSince(page, t0, "draw:mode_changed")).length > 0)
    const [changed] = await pushedSince(page, t0, "draw:mode_changed")
    console.log(`     pushed ${json(changed.value)}`)
    expect(changed.value.mode === "polygon" && changed.value.draw_id === DRAW, json(changed.value))
    await until("the readout", async () => (await text(page, "#assign-mode")) === "polygon")
    // The mode is the toolbar's: the drawing is given none.
    expect((await config(page)).mode === null, json((await config(page)).mode))
  })

  await step("toolbar: a second press of the pressed button sets no mode", async () => {
    const t0 = await now(page)
    await (await button(page, "polygon")).click()
    await until("Terra Draw stopped drawing", async () => (await drawMode(page)) === "static" || drawMode(page))
    await until("draw:mode_changed nil", async () => (await pushedSince(page, t0, "draw:mode_changed")).some(p => p.value.mode === null))
    expect(!(await pressed(page, "polygon")), "the polygon button is still pressed")
    await until("the readout", async () => (await text(page, "#assign-mode")) === "nil")
  })
  await page.$eval(`#${DRAW_MAP}`, el => el.scrollIntoView({block: "center"}))
  await page.screenshot({path: `${outDir}toolbar.png`})

  await noErrors("toolbar", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #176: the first corner of a polygon pushes draw:started, and the form for
// the new geofence's name opens; the polygon finished pushes draw:created,
// stored under that name, and the form closes; a shape begun and given up
// with Escape, or the toolbar's cancel button, pushes draw:cancelled.
checks.form = async () => {
  const {page, context, errors} = await open("/components/draw", DRAW_MAP)
  await drawStarted(page)
  await page.waitForSelector(TOOLBAR)
  await (await button(page, "polygon")).click()
  await until("Terra Draw in polygon", async () => (await drawMode(page)) === "polygon" || drawMode(page))

  await step("form: the first corner pushes draw:started, and the form for the geofence's name opens", async () => {
    expect(await page.$("#example-draw-draft-idle"), "no idle note")
    const box = await canvasBox(page, DRAW_MAP)
    const t0 = await now(page)
    await clickMap(page, at(box, ...CORNERS[0]))
    await until("draw:started pushed", async () => (await pushedSince(page, t0, "draw:started")).length > 0)
    const [started] = await pushedSince(page, t0, "draw:started")
    console.log(`     pushed ${json(started.value)}`)
    expect(started.value.mode === "polygon", json(started.value))
    await page.waitForSelector("#example-draw-draft-form")
    expect((await text(page, "#assign-drawing")) === "polygon", await text(page, "#assign-drawing"))
    expect(!(await (await button(page, "cancel")).isDisabled()), "the cancel button is disabled with a shape under way")
  })

  await step("form: a name typed beside the map, the polygon finished: draw:created, stored under that name, the form closes", async () => {
    await page.fill("#example-draw-draft-name", "North dock")
    await wait(400)
    const box = await canvasBox(page, DRAW_MAP)
    const t0 = await now(page)
    for (const corner of [...CORNERS.slice(1), CORNERS[0]]) await clickMap(page, at(box, ...corner))
    await until("draw:created pushed", async () => (await pushedSince(page, t0, "draw:created")).length > 0, 30000)
    await until("the form closed", async () => (await page.$("#example-draw-draft-form")) === null)
    await until("listed under its name", async () => (await page.$("#example-draw-fence-3")) !== null)
    const listed = await text(page, "#example-draw-fence-3")
    console.log(`     listed "${listed.replace(/\s+/g, " ")}"`)
    expect(/North dock/.test(listed) && /polygon/.test(listed), listed)
    const pushed = (await pushedSince(page, t0, "draw:")).map(p => p.event)
    expect(json(pushed) === json(["draw:created"]), json(pushed))
  })
  await page.screenshot({path: `${outDir}form-created.png`})

  for (const [how, giveUp] of [
    ["Escape", () => page.keyboard.press("Escape")],
    ["the toolbar's cancel button", async () => (await button(page, "cancel")).click()]
  ]) {
    await step(`form: a shape begun and given up with ${how}: draw:cancelled, and the form closes`, async () => {
      const box = await canvasBox(page, DRAW_MAP)
      const cancelled = Number(await text(page, "#assign-cancelled"))
      const t0 = await now(page)
      await clickMap(page, at(box, 0.62, 0.6))
      await page.waitForSelector("#example-draw-draft-form")
      await page.screenshot({path: `${outDir}form-open.png`})
      await giveUp()
      await until("draw:cancelled pushed", async () => (await pushedSince(page, t0, "draw:cancelled")).length > 0)
      await until("the form closed", async () => (await page.$("#example-draw-draft-form")) === null)
      const pushed = (await pushedSince(page, t0, "draw:")).map(p => p.event)
      console.log(`     pushed ${json(pushed)}`)
      expect(json(pushed) === json(["draw:started", "draw:cancelled"]), json(pushed))
      expect(Number(await text(page, "#assign-cancelled")) === cancelled + 1, await text(page, "#assign-cancelled"))
      expect(await (await button(page, "cancel")).isDisabled(), "the cancel button is enabled with no shape under way")
    })
  }

  await noErrors("form", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #175: with `mode`, the toolbar asks the LiveView for a mode, which the
// LiveView sets; with the page's own buttons, the drawing has no toolbar.
checks.mode = async () => {
  const {page, context, errors} = await open("/components/draw", DRAW_MAP)
  await drawStarted(page)

  await step("mode: given mode, a button asks with draw:mode_changed, and the drawing follows the LiveView's mode", async () => {
    await page.click("#example-draw-setter-toolbar_mode")
    await until("the toolbar asks", async () => (await config(page)).toolbar.setsMode === false || (await config(page)).toolbar)
    const t0 = await now(page)
    await (await button(page, "circle")).click()
    await until("draw:mode_changed pushed", async () => (await pushedSince(page, t0, "draw:mode_changed")).length > 0)
    await until("the LiveView's mode", async () => (await config(page)).mode === "circle" || (await config(page)).mode)
    await until("Terra Draw in circle", async () => (await drawMode(page)) === "circle" || drawMode(page))
    expect(await pressed(page, "circle"), "the circle button is not pressed")
    console.log(`     pushed ${json((await pushedSince(page, t0, "draw:mode_changed")).map(p => p.value.mode))}, mode ${(await config(page)).mode}`)
  })

  await step("mode: the page's own buttons replace the drawing's toolbar, and set mode", async () => {
    await page.click("#example-draw-setter-buttons")
    await until("the toolbar gone", async () => (await page.$(TOOLBAR)) === null)
    await page.waitForSelector(`#${DRAW}-tool-rectangle-button`)
    await page.click(`#${DRAW}-tool-rectangle-button`)
    await until("mode rectangle", async () => (await config(page)).mode === "rectangle" && (await drawMode(page)) === "rectangle")
    expect((await config(page)).toolbar === undefined, json((await config(page)).toolbar))
  })

  await step("mode: back to its toolbar, which sets the mode itself, starting with none", async () => {
    await page.click("#example-draw-setter-toolbar")
    await page.waitForSelector(TOOLBAR)
    await until("no button pressed", async () => {
      const found = await buttons(page)
      return found.every(b => b.pressed !== "true") || found
    })
    console.log(`     Terra Draw's mode: ${await drawMode(page)}, readout ${await text(page, "#assign-mode")}`)
    expect((await text(page, "#assign-mode")) === "nil", await text(page, "#assign-mode"))
  })

  await noErrors("mode", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #175: in Spanish, the toolbar's labels are the page's, through
// toolbar_labels.
checks.spanish = async () => {
  const {page, context, errors} = await open(`/locale?locale=es&return_to=/components/draw`, DRAW_MAP)
  await step("spanish: the toolbar's buttons are labelled in the page's language", async () => {
    await page.waitForSelector(TOOLBAR)
    const found = await buttons(page)
    console.log(`     ${json(found.map(b => b.title))}`)
    expect(found.find(b => b.name === "polygon").title === "Dibujar un polígono", json(found))
    expect(found.find(b => b.name === "cancel").label === "Abandonar la forma que se está dibujando", json(found))
  })
  await page.screenshot({path: `${outDir}spanish.png`})
  await noErrors("spanish", errors)
  report(ours(errors))
  await context.close()
}

// ---------------------------------------------------------------------------
// #193: on the live fleet, while the map follows a truck, two fingers spread
// on the map, as CDP touch events: the map zooms, following goes on (no
// map:follow_ended, the label still says so), and the truck is at the centre
// again once the fingers are off.
const FLEET_MAP = "scenario-fleet-map", TRUCKS = "scenario-fleet-trucks"

// A truck's offset from the centre of the canvas, in pixels, where the map
// draws it.
const truckOffset = (page, id) => mapEval(page, FLEET_MAP, `
  const f = map.querySourceFeatures("${TRUCKS}-source").find(f => f.properties.vehicle_id === arg)
  if (!f) return null
  const p = map.project(f.geometry.coordinates), c = map.getCanvas()
  return Math.hypot(p.x - c.clientWidth / 2, p.y - c.clientHeight / 2)`, id)

checks.pinch = async () => {
  const {page, context, errors} = await open("/scenarios/fleet", FLEET_MAP, {hasTouch: true})
  await until("the first report", async () => (await text(page, "#assign-reports")) !== "0", 60000)

  await step("pinch: the map follows TRK-2, at the centre", async () => {
    await page.click("#scenario-fleet-follow-TRK-2")
    await until("following", async () => (await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "true")
    await until("TRK-2 at the centre", async () => {
      const offset = await truckOffset(page, "TRK-2")
      return (offset !== null && offset < 2) || offset
    }, 10000)
  })

  await step("pinch: two fingers spread on the map zoom it, and the map keeps following the truck", async () => {
    const box = await canvasBox(page, FLEET_MAP)
    const [cx, cy] = [box.x + box.w / 2, box.y + box.h / 2]
    const zoom0 = await mapEval(page, FLEET_MAP, "return map.getZoom()")
    const cdp = await context.newCDPSession(page)
    const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: points.map(([x, y], id) => ({x: Math.round(x), y: Math.round(y), id, radiusX: 2, radiusY: 2, force: 1}))
    })
    const t0 = await now(page)
    await touch("touchStart", [[cx - 60, cy + 40], [cx + 60, cy + 40]])
    await wait(60)
    const zooms = []
    for (let i = 1; i <= 14; i++) {
      await touch("touchMove", [[cx - 60 - i * 10, cy + 40], [cx + 60 + i * 10, cy + 40]])
      await wait(50)
      zooms.push(await mapEval(page, FLEET_MAP, "return map.getZoom()"))
    }
    const during = await truckOffset(page, "TRK-2")
    await touch("touchEnd", [])
    await wait(1500)
    const zoom = await mapEval(page, FLEET_MAP, "return map.getZoom()")
    const after = await truckOffset(page, "TRK-2")
    const ended = await pushedSince(page, t0, "map:follow_ended")
    console.log(`     zoom ${round(zoom0)} -> ${round(zoom)} (during: ${zooms.map(z => round(z)).join(" ")}); truck ${round(during)} px from the centre during the pinch, ${round(after)} px 1.5 s after`)
    expect(zoom > zoom0 + 0.3, `the zoom went from ${zoom0} to ${zoom}`)
    expect(ended.length === 0, `following ended: ${json(ended)}`)
    expect((await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "true", "the label no longer says following")
    expect(after !== null && after < 2, `the truck is ${after} px from the centre`)
  })
  await page.screenshot({path: `${outDir}pinch.png`})

  // On maplibre-gl 6.20, which the demo runs, the pinch worked with 0.7.0
  // too; a double tap ended following there, and no longer does.
  await step("pinch: a double tap zooms in, and the map keeps following the truck", async () => {
    const box = await canvasBox(page, FLEET_MAP)
    const [x, y] = [Math.round(box.x + box.w * 0.35), Math.round(box.y + box.h * 0.65)]
    const zoom0 = await mapEval(page, FLEET_MAP, "return map.getZoom()")
    const cdp = await context.newCDPSession(page)
    const tap = async () => {
      await cdp.send("Input.dispatchTouchEvent", {type: "touchStart", touchPoints: [{x, y, id: 0, radiusX: 2, radiusY: 2, force: 1}]})
      await wait(40)
      await cdp.send("Input.dispatchTouchEvent", {type: "touchEnd", touchPoints: []})
    }
    const t0 = await now(page)
    await tap()
    await wait(120)
    await tap()
    await wait(2000)
    const zoom = await mapEval(page, FLEET_MAP, "return map.getZoom()")
    const after = await truckOffset(page, "TRK-2")
    const ended = await pushedSince(page, t0, "map:follow_ended")
    console.log(`     zoom ${round(zoom0)} -> ${round(zoom)}; truck ${round(after)} px from the centre 2 s after; follow_ended ${json(ended.map(p => p.value))}`)
    expect(zoom > zoom0 + 0.5, `the zoom went from ${zoom0} to ${zoom}`)
    expect(ended.length === 0, `following ended: ${json(ended)}`)
    expect((await page.$eval("#scenario-fleet-following", el => el.dataset.following)) === "true", "the label no longer says following")
    expect(after !== null && after < 2, `the truck is ${after} px from the centre`)
  })

  await noErrors("pinch", errors)
  report(ours(errors))
  await context.close()
}

await runChecks(checks)
await finish(browser)
