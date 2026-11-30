// Checks, in a real browser, the MaplibreX fixes of the branch
// fix/terrain-style-repaint on the demo, by reading the MapLibre map, the
// frames it draws, the console and the events the page pushes, not only the
// assigns:
//   #78 a style change with terrain on is diffed in, not rebuilt: the terrain
//       goes off for the change and comes back, and continuous repaint is
//       paused while a change is in progress
//   #60 a terrain removed during a style change is quiet, and pushes
//       terrain:disabled once
//   #81 animated custom layers share map.repaint
//   #80 a preset draws with its default uniforms
//   #74 a globe keeps its zoom on a new centre, and follows new zoom limits
//   node test/browser/checks/terrain-style.mjs [check ...]
//   BASE_URL=http://localhost:4010 node test/browser/checks/terrain-style.mjs   (another server)
// Prints ok/FAIL lines and the evidence behind them (times in ms on the
// page's clock, pixel counts, console lines), takes screenshots into
// test/browser/output/terrain-style/, and exits non-zero when a check
// fails. Steps marked (probe) drive a library hook or the MapLibre map
// directly, where no example renders the case. The `flat` and `shots`
// checks measure, for the owner, how long
// the terrain map is flat during a basemap switch; `shots` also shows the
// path the library took before #78 (map.setStyle with the terrain on, which
// MapLibre rebuilds), called directly on the map.
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"
import {writeFileSync} from "node:fs"

const browser = await launchBrowser()

const note = text => console.log(`     ${text}`)
const near = (a, b, eps = 0.01) => Math.abs(a - b) <= eps
const ms = n => n === null || n === undefined ? "-" : Math.round(n)

// OpenFreeMap's styles warn about these on every load; they are not ours.
const BASEMAP_NOISE = [/Expected value to be of type number, but found null instead/, /^Image ".*" could not be loaded/,
  // SwiftShader's WebGL, in the headless browser.
  /^performance warning: READ-usage buffer was written/, /GPU stall due to ReadPixels/, /^\[\.WebGL-.*\]/]
// What #78 and #60 were about.
const STYLE_DIFF = /Unable to perform style diff/, PRELUDE = /shaderPreludeCode/, NOT_DISABLED = /Could not disable terrain/

// In every page, before the app: the drawing buffer read right after MapLibre
// has drawn a frame (in its "render" event, before the frame is shown), and
// pixel counts over those frames.
const pixelHelpers = () => {
  const kinds = {
    // [0.2, 0.6, 0.9] over a dark basemap
    blue: (r, g, b) => b > 110 && b - r > 60 && g - r > 20,
    // [0.3, 0.85, 0.45]
    green: (r, g, b) => g > 110 && g - r > 50 && g - b > 40,
    // [1, 0, 1]
    magenta: (r, g, b) => r > 150 && b > 150 && g < 110 && r - g > 80 && b - g > 80
  }
  window.__frames = {}
  const read = map => {
    const gl = map.painter.context.gl
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
    const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING)
    if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    const px = new Uint8Array(w * h * 4)
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
    if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound)
    return {w, h, px, t: performance.now()}
  }
  window.__read = read
  // The next frame `map` draws, kept as `name`: one asked for (`trigger`), or
  // the next one MapLibre draws by itself; null when none comes in `timeout` ms.
  window.__capture = (map, name, trigger = true, timeout = 15000) => new Promise(resolve => {
    const done = f => { clearTimeout(timer); map.off("render", on); if (f) window.__frames[name] = f; resolve(f ? {t: f.t} : null) }
    const on = () => done(read(map))
    const timer = setTimeout(() => done(null), timeout)
    map.on("render", on)
    if (trigger) map.triggerRepaint()
  })
  window.__count = (name, kind) => {
    const {px} = window.__frames[name], test = kinds[kind]
    let count = 0
    const sum = [0, 0, 0]
    for (let i = 0; i < px.length; i += 4) if (test(px[i], px[i + 1], px[i + 2])) { count++; sum[0] += px[i]; sum[1] += px[i + 1]; sum[2] += px[i + 2] }
    return {count, mean: count ? sum.map(s => Math.round(s / count)) : null}
  }
  // How many pixels changed class (`kind` or not) from frame a to frame b.
  window.__moved = (a, b, kind) => {
    const pa = window.__frames[a].px, pb = window.__frames[b].px, test = kinds[kind]
    let moved = 0
    for (let i = 0; i < pa.length; i += 4) if (test(pa[i], pa[i + 1], pa[i + 2]) !== test(pb[i], pb[i + 1], pb[i + 2])) moved++
    return moved
  }
  // The pixels of frame b that differ from frame a by more than `min` (sum of
  // the channels), and their mean colour in b.
  window.__diff = (a, b, min = 60) => {
    const pa = window.__frames[a].px, pb = window.__frames[b].px
    let count = 0
    const sum = [0, 0, 0]
    for (let i = 0; i < pa.length; i += 4) {
      if (Math.abs(pa[i] - pb[i]) + Math.abs(pa[i + 1] - pb[i + 1]) + Math.abs(pa[i + 2] - pb[i + 2]) > min) {
        count++; sum[0] += pb[i]; sum[1] += pb[i + 1]; sum[2] += pb[i + 2]
      }
    }
    return {count, mean: count ? sum.map(s => Math.round(s / count)) : null, of: pa.length / 4}
  }
  window.__drop = (...names) => { for (const n of names) delete window.__frames[n]; return true }
  // A frame in short, for a timeline: every 8th pixel each way, how many
  // colours (4 bits a channel) they have, and how many are transparent (a
  // frame of a style still loading draws nothing).
  window.__summary = (f, step = 8) => {
    const {w, h, px} = f
    const cols = Math.floor(w / step), rows = Math.floor(h / step)
    const grid = new Uint8Array(cols * rows * 3)
    const seen = new Set()
    let blank = 0, n = 0
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++, n++) {
      const i = (y * step * w + x * step) * 4, j = n * 3
      grid[j] = px[i]; grid[j + 1] = px[i + 1]; grid[j + 2] = px[i + 2]
      if (px[i + 3] === 0) blank++
      seen.add((px[i] >> 4) << 8 | (px[i + 1] >> 4) << 4 | (px[i + 2] >> 4))
    }
    return {grid, colours: seen.size, blank: blank / n}
  }
  // The share of the summary pixels that differ by more than `min` between two summaries.
  window.__gridDiff = (a, b, min = 60) => {
    let d = 0
    for (let j = 0; j < a.length; j += 3) if (Math.abs(a[j] - b[j]) + Math.abs(a[j + 1] - b[j + 1]) + Math.abs(a[j + 2] - b[j + 2]) > min) d++
    return d / (a.length / 3)
  }
}

// In every page, before the app: the LiveView socket, so that a check can
// hold the replies the server sends and deliver them together, in one task,
// and see the events the page pushes on the page's clock.
const socketHelpers = () => {
  const Native = window.WebSocket
  window.__pushes = []
  class Watched extends Native {
    set onmessage(fn) {
      this.__onmessage = fn
      super.onmessage = event => {
        const hold = window.__hold
        if (!hold) return fn.call(this, event)
        hold.queue.push(event)
        try {
          const [, , topic, name, payload] = JSON.parse(event.data)
          if (topic === hold.topic && name === "phx_reply" && payload && payload.response && payload.response.diff) hold.replies++
        } catch (_) {}
        if (hold.replies >= hold.need) { if (hold.manual) hold.ready = true; else hold.release("replies") }
      }
    }
    get onmessage() { return this.__onmessage }
    send(data) {
      const m = typeof data === "string" && data.match(/"event":"(terrain[:_a-z]*|map:moved|map:zoom_changed)"/)
      if (m) window.__pushes.push({t: performance.now(), event: m[1], probe: window.__pushProbe ? window.__pushProbe() : undefined})
      return super.send(data)
    }
  }
  window.WebSocket = Watched
  // Hold every message from now until `need` replies with a diff have come on
  // the LiveView of element `id`, then deliver them all, one after the other,
  // in one task; with `manual`, only once `release` is called.
  window.__holdReplies = (id, need, timeout = 8000, manual = false) => {
    let view
    window.liveSocket.owner(document.getElementById(id), v => { view = v })
    const hold = {topic: `lv:${view.id}`, need, replies: 0, queue: [], manual}
    hold.release = why => {
      if (window.__hold !== hold) return
      window.__hold = null
      clearTimeout(timer)
      hold.released = {t: performance.now(), why, messages: hold.queue.length}
      const socket = window.liveSocket.getSocket().conn
      for (const event of hold.queue) socket.__onmessage.call(socket, event)
      hold.delivered = performance.now()
    }
    const timer = setTimeout(() => hold.release("timeout"), timeout)
    window.__hold = hold
    window.__lastHold = hold
    return hold.topic
  }
}

async function open(path, mapId, contextOptions = {}, {settleMap = true} = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, ...contextOptions})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = [], warnings = [], noise = {}, sent = []
  page.on("console", m => {
    const text = m.text()
    const re = BASEMAP_NOISE.find(re => re.test(text))
    if (re) { noise[re.source] = (noise[re.source] || 0) + 1; return }
    if (m.type() === "error") errors.push(`console: ${text}`)
    if (m.type() === "warning") warnings.push(`warning: ${text}`)
  })
  // With its stack: the message of an error MapLibre throws from its render
  // loop does not name the caller (#94).
  const thrown = e => `pageerror: ${e.message}${e.stack ? `\n${e.stack.split("\n").filter(l => /^\s+at /.test(l)).join("\n")}` : ""}`
  page.on("pageerror", e => errors.push(thrown(e)))
  if (process.env.LIVE) {
    page.on("console", m => { if (["error", "warning"].includes(m.type()) && !BASEMAP_NOISE.some(re => re.test(m.text()))) console.log(`  !! ${m.type()}: ${m.text().split("\n")[0].slice(0, 200)}`) })
    page.on("pageerror", e => console.log(`  !! ${thrown(e)}`))
  }
  // Every event the page pushes to its LiveViews, with its payload.
  page.on("websocket", ws => ws.on("framesent", f => {
    try {
      const [, , , kind, payload] = JSON.parse(f.payload)
      if (kind === "event") sent.push({t: Date.now(), event: payload.event, value: payload.value})
    } catch (_) {}
  }))
  await page.addInitScript(pixelHelpers)
  await page.addInitScript(socketHelpers)
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 30000})
  await waitForMap(page, mapId)
  if (settleMap) await settle(page, mapId)
  return {page, context, errors, warnings, noise, sent}
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element, reached through its LiveView hook.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => {
    const map = window.__liveMap(mapId)
    return new Function("map", "arg", body)(map, arg)
  }, [mapId, body, arg])

// Runs `body` with `hook`, the LiveView hook of element `id`, and `map`.
const hookEval = (page, id, mapId, body, arg) =>
  page.evaluate(([id, mapId, body, arg]) => {
    return new Function("hook", "map", "arg", body)(window.__liveHook(id), window.__liveMap(mapId), arg)
  }, [id, mapId, body, arg])

async function settle(page, mapId, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const ok = await mapEval(page, mapId, "return map.isStyleLoaded() && !map.isMoving()").catch(() => false)
    if (ok) break
    await wait(250)
  }
  await wait(1500)
}

async function until(what, test, timeout = 15000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await test().catch(() => false)) return; await wait(100) }
  throw new Error(`${what}: not after ${timeout} ms`)
}

const slide = (page, selector, value) =>
  page.$eval(selector, (el, value) => { el.value = value; el.dispatchEvent(new Event("input", {bubbles: true})) }, String(value))
const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())

function report(name, {errors, warnings, noise}) {
  console.log(`     ${name}: ${errors.length} console error(s), ${warnings.length} warning(s)`)
  for (const e of [...errors, ...warnings]) console.log(`       ${e.slice(0, 300)}`)
  const left = Object.entries(noise).map(([re, n]) => `${n} x /${re}/`)
  if (left.length) console.log(`       left out: ${left.join(", ")}`)
}

// Frames and pixels, by name in the page (see pixelHelpers).
const capture = (page, mapId, name, trigger = true, timeout = 15000) =>
  mapEval(page, mapId, "return window.__capture(map, arg.name, arg.trigger, arg.timeout)", {name, trigger, timeout})
const pixels = (page, name, kind) => page.evaluate(([n, k]) => window.__count(n, k), [name, kind])
const drop = (page, ...names) => page.evaluate(n => window.__drop(...n), names)
const frame = async (page, mapId, kind) => { await capture(page, mapId, "f"); const c = await pixels(page, "f", kind); await drop(page, "f"); return c }
// Two frames MapLibre draws by itself, `gap` ms apart, without asking for
// one: whether the map draws on its own (continuous repaint), how many
// `kind` pixels the second has, and how many changed class between them.
async function passive(page, mapId, kind, gap = 300) {
  const a = await capture(page, mapId, "pa", false, 2000)
  await wait(gap)
  const b = await capture(page, mapId, "pb", false, 2000)
  if (!a || !b) { await drop(page, "pa", "pb"); return {drawing: false} }
  const out = {drawing: true, ...(await pixels(page, "pb", kind)), moved: await page.evaluate(k => window.__moved("pa", "pb", k), kind)}
  await drop(page, "pa", "pb")
  return out
}
// How many frames the map draws by itself in `span` ms.
const renders = (page, mapId, span = 1000) => mapEval(page, mapId, `let n = 0; const f = () => n++; map.on("render", f)
  return new Promise(r => setTimeout(() => { map.off("render", f); r(n) }, arg))`, span)
// Whether the map draws on its own, as continuous repaint makes it: once it
// has nothing left to load and is not moving (a frame drawn with
// map.loaded()), `n` more frames come, the last `span` ms or more after that
// frame. Without continuous repaint a loaded map draws only while symbols
// fade in or a paint transition runs (300 ms in MapLibre), then goes idle,
// so it cannot pass, on a fast machine or a slow one. Waits up to `timeout`
// ms: SwiftShader can take seconds a frame for the 3D terrain on a runner.
const drawsOnItsOwn = (page, mapId, {n = 3, span = 1000, timeout = 90000} = {}) => mapEval(page, mapId, `
  const {n, span, timeout} = arg
  return new Promise(resolve => {
    const t0 = performance.now()
    let from = null
    const after = []
    const done = ok => {
      clearTimeout(timer)
      map.off("render", onRender)
      resolve({ok, frames: after.length, span: from !== null && after.length ? Math.round(after.at(-1) - from) : null,
        loadedAt: from === null ? null : Math.round(from - t0), waited: Math.round(performance.now() - t0)})
    }
    const onRender = () => {
      const t = performance.now()
      if (from === null) { if (map.loaded() && !map.isMoving()) from = t; return }
      after.push(t)
      if (after.length >= n && t - from >= span) done(true)
    }
    const timer = setTimeout(() => done(false), timeout)
    map.on("render", onRender)
  })`, {n, span, timeout})
const order = (page, mapId) => mapEval(page, mapId, "return map.getLayersOrder()")

// Which style the map has: its name, or (OpenFreeMap's styles have none) the
// colour of its background layer, or its number of layers.
const SHEET = `const s = map.style && map.style.stylesheet
  if (!s) return null
  if (s.name) return s.name
  const bg = (s.layers || []).find(l => l.type === "background")
  return bg && bg.paint && bg.paint["background-color"] ? JSON.stringify(bg.paint["background-color"]) : (s.layers || []).length + " layers"`

// Records, on the page's clock, what a style change is made of (window.__tl):
// setStyle and setTerrain calls, every frame drawn (its terrain, its style's
// name, map.repaint; with window.__sampling, a summary of its pixels), the
// style events, each change of map.repaint,
// clicks on the theme switch, and the fetches of OpenFreeMap styles.
const instrument = (page, mapId) => mapEval(page, mapId, `
  if (window.__tl) return false
  const tl = window.__tl = []
  const now = () => performance.now()
  const sheet = () => { ${SHEET} }
  // Wrapped keeping their this: MapLibre's style diff calls map.setTerrain
  // with the Style as this (maplibre-gl 5.24.0 style.ts 947), and must still
  // fail as it does unwrapped.
  const setTerrain = map.setTerrain
  map.setTerrain = function (options) { tl.push({t: now(), ev: "setTerrain", v: options ? options.source : null}); return setTerrain.apply(this, arguments) }
  const setStyle = map.setStyle
  map.setStyle = function (style) { tl.push({t: now(), ev: "setStyle", v: typeof style === "string" ? style.split("/").pop() : "object"}); return setStyle.apply(this, arguments) }
  window.__style0 = map.style
  map.on("render", () => {
    const terrain = map.getTerrain()
    const e = {t: now(), ev: "render", terrain: terrain ? terrain.source : null, name: sheet(), same: map.style === window.__style0, repaint: map.repaint}
    if (window.__sampling) {
      const s = window.__summary(window.__read(map))
      e.colours = s.colours; e.blank = +s.blank.toFixed(3)
      if (!e.terrain) window.__lastFlat = {grid: s.grid, name: e.name, t: e.t}
    }
    tl.push(e)
  })
  for (const ev of ["styledata", "style.load", "idle"]) map.on(ev, () => tl.push({t: now(), ev, name: sheet()}))
  // The DEM source: added again after a change, and its TileJSON loaded.
  const addSource = map.addSource
  map.addSource = function (id) { if (/dem/.test(id)) tl.push({t: now(), ev: "addSource", v: id}); return addSource.apply(this, arguments) }
  map.on("sourcedata", e => { if (/dem/.test(e.sourceId) && e.sourceDataType === "metadata") tl.push({t: now(), ev: "demMetadata", v: e.sourceId}) })
  // Every write that changes map.repaint, through MapLibre's own accessor.
  let proto = Object.getPrototypeOf(map)
  while (proto && !Object.getOwnPropertyDescriptor(proto, "repaint")) proto = Object.getPrototypeOf(proto)
  const repaint = Object.getOwnPropertyDescriptor(proto, "repaint")
  Object.defineProperty(map, "repaint", {configurable: true, get() { return repaint.get.call(this) }, set(v) {
    const before = repaint.get.call(this)
    repaint.set.call(this, v)
    if (before !== repaint.get.call(this)) tl.push({t: now(), ev: "repaint", v: repaint.get.call(this)})
  }})
  document.addEventListener("click", e => { const c = e.target.closest && e.target.closest("[data-theme-choice]"); if (c) tl.push({t: now(), ev: "click", v: c.dataset.themeChoice}) }, true)
  new PerformanceObserver(list => { for (const r of list.getEntries()) if (/\\/styles\\/[a-z]+$/.test(r.name)) tl.push({t: r.startTime, ev: "fetch", v: r.name.split("/").pop(), end: r.responseEnd}) }).observe({type: "resource"})
  return true`)
const timeline = (page, from = 0) => page.evaluate(n => window.__tl.slice(n), from)
const tlLength = page => page.evaluate(() => window.__tl.length)

// What a style change of `tl` (a timeline slice) is made of, in ms from `t0`.
function phases(tl, t0, nameBefore) {
  const find = (ev, test = () => true, from = t0) => tl.find(e => e.ev === ev && e.t >= from && test(e))
  const off = find("setTerrain", e => e.v === null)
  const flat = off ? find("render", e => !e.terrain, off.t) : null
  const on = find("setTerrain", e => e.v !== null)
  const first3d = on ? find("render", e => !!e.terrain, on.t) : null
  const idle = on ? find("idle", () => true, on.t) : find("idle")
  const fetch = tl.find(e => e.ev === "fetch" && e.t >= t0 - 5)
  const newStyle = find("render", e => e.name && e.name !== nameBefore)
  const rel = e => e ? e.t - t0 : null
  return {
    setStyle: rel(find("setStyle")), off: rel(off), flat: rel(flat), fetchStart: rel(fetch), fetchEnd: fetch ? fetch.end - t0 : null,
    newStyle: rel(newStyle), demAdded: rel(find("addSource")), demMetadata: rel(find("demMetadata")),
    on: rel(on), first3d: rel(first3d), idle: rel(idle),
    offFor: off && on && on.t > off.t ? on.t - off.t : null,
    flatFor: flat && first3d ? first3d.t - flat.t : null,
    rendersFlat: flat && first3d ? tl.filter(e => e.ev === "render" && e.t >= flat.t && e.t < first3d.t).length : null
  }
}
const showPhases = p => `setStyle ${ms(p.setStyle)}, terrain off ${ms(p.off)}, first flat frame ${ms(p.flat)}, style fetch ${ms(p.fetchStart)}-${ms(p.fetchEnd)}, first frame of the new style ${ms(p.newStyle)}, DEM source added ${ms(p.demAdded)} and its TileJSON in ${ms(p.demMetadata)}, terrain set ${ms(p.on)}, first 3D frame ${ms(p.first3d)}, idle ${ms(p.idle)} (ms after the click); terrain off for ${ms(p.offFor)} ms; ${p.flatFor === null ? "no frame drawn flat" : `drawn flat for ${ms(p.flatFor)} ms over ${p.rendersFlat} frames`}`

const checks = {}

// ---------------------------------------------------------------------------
// The terrain example: <.terrain> on, the basemap follows the page's theme
// (liberty in light, dark in dark).
const MAP_T = "example-terrain-map", DEM = "example-terrain-dem"
const PEAK = [11.3839, 47.3125] // Hafelekarspitze, 2334 m, north of Innsbruck
const terrainOf = page => mapEval(page, MAP_T, "const t = map.getTerrain(); return t ? t.source : null")
const sheetName = (page, mapId) => mapEval(page, mapId, SHEET)
const styleUrl = page => page.$eval(`#${MAP_T}`, el => JSON.parse(el.dataset.config).style)
const pressed = page => page.$eval(`#${MAP_T} .maplibregl-ctrl-terrain`, el => el.getAttribute("aria-pressed")).catch(() => "absent")
const checkbox = (page, name) => page.click(`#example-terrain-options input[name=${name}][type=checkbox]`)

// One theme switch on the terrain example, waited for until the new style is
// in place, the terrain is as `terrain` says and the map is idle. Returns
// what came meanwhile: console lines, pushes, the timeline and its phases.
async function switchTheme(p, choice, {terrain = DEM, mapId = MAP_T} = {}) {
  const {page} = p
  const e0 = p.errors.length, w0 = p.warnings.length, n0 = await tlLength(page)
  const pushes0 = await page.evaluate(() => window.__pushes.length)
  await mapEval(page, mapId, "window.__styleBefore = map.style; window.__sheetBefore = map.style.stylesheet; return true")
  const nameBefore = await sheetName(page, mapId)
  const t0 = await page.evaluate(() => performance.now())
  await page.click(`#theme-switch [data-theme-choice="${choice}"]`)
  await until(`style ${choice} in place`, async () => mapEval(page, mapId, "return map.style.stylesheet !== window.__sheetBefore && map.isStyleLoaded()"), 30000)
  await until(`terrain ${terrain}`, async () => (await mapEval(page, mapId, "const t = map.getTerrain(); return t ? t.source : null")) === terrain, 30000)
  await settle(page, mapId)
  const tl = await timeline(page, n0)
  return {
    t0, tl, phases: phases(tl, t0, nameBefore), story: frameStory(tl, t0),
    rebuilt: await mapEval(page, mapId, "return map.style !== window.__styleBefore"),
    errors: p.errors.slice(e0), warnings: p.warnings.slice(w0),
    pushes: (await page.evaluate(n => window.__pushes.slice(n), pushes0)).map(x => x.event),
    setTerrain: tl.filter(e => e.ev === "setTerrain").map(e => e.v),
    repaint: tl.filter(e => e.ev === "repaint").map(e => `${e.v}@${ms(e.t - t0)}`)
  }
}
// Clicks the theme switch's `choices` from the page itself, `gaps` ms apart
// (page.click waits for the page between clicks, which a busy SwiftShader
// frame makes far longer). Returns the gaps the page saw, in ms.
const clickThemes = (page, choices, gaps) => page.evaluate(([choices, gaps]) => new Promise(resolve => {
  const at = []
  let i = 0
  const next = () => {
    at.push(performance.now())
    document.querySelector(`#theme-switch [data-theme-choice="${choices[i]}"]`).click()
    if (++i < choices.length) setTimeout(next, gaps[i - 1]); else resolve(at.slice(1).map((t, j) => Math.round(t - at[j])))
  }
  next()
}), [choices, gaps])
// Clicks the theme switch's `choices` from the page itself, each `pause` ms
// after the switch before it is in place (the library has set the DEM terrain
// again: setTerrain in the timeline, see instrument): switches in quick
// succession, one after the other, however long the machine takes to draw
// them. Returns the gaps between the clicks, in ms; throws when a switch is
// not in place after `timeout` ms.
const clickThemesInTurn = (page, choices, pause = 150, timeout = 30000) => page.evaluate(([choices, pause, timeout, dem]) => new Promise((resolve, reject) => {
  const at = []
  const click = i => {
    at.push(performance.now())
    const from = window.__tl.length
    document.querySelector(`#theme-switch [data-theme-choice="${choices[i]}"]`).click()
    if (i + 1 === choices.length) return resolve(at.slice(1).map((t, j) => Math.round(t - at[j])))
    const t0 = performance.now()
    const poll = () => {
      if (window.__tl.slice(from).some(e => e.ev === "setTerrain" && e.v === dem)) setTimeout(() => click(i + 1), pause)
      else if (performance.now() - t0 > timeout) reject(new Error(`switch ${i + 1} (${choices[i]}) not in place after ${timeout} ms`))
      else setTimeout(poll, 20)
    }
    poll()
  }
  click(0)
}), [choices, pause, timeout, DEM])
const quiet = s => [...s.errors, ...s.warnings].filter(l => STYLE_DIFF.test(l) || PRELUDE.test(l) || NOT_DISABLED.test(l))

// Elevation drawn, not only set: the frame as it is (3D), the same camera
// with <.terrain> off (:if), and on again. Returns the share of the map that
// differs from the flat frame, and from the frame drawn once it is on again
// (and from frame `reference`, if given).
async function relief(page, label, reference) {
  await capture(page, MAP_T, "relief")
  await checkbox(page, "enabled")
  await until("terrain off", async () => (await terrainOf(page)) === null, 20000)
  await settle(page, MAP_T)
  await capture(page, MAP_T, "flat")
  await page.screenshot({path: `${outDir}terrain-${label}-flat.png`})
  await checkbox(page, "enabled")
  await until("terrain on", async () => (await terrainOf(page)) === DEM, 20000)
  await settle(page, MAP_T)
  await capture(page, MAP_T, "again")
  return page.evaluate(reference => {
    const share = d => +(d.count / d.of).toFixed(3)
    // Pixels that differ at all (10 over the three channels): the dark
    // basemap is dark grey on near black.
    const out = {flat: share(window.__diff("relief", "flat", 10)), again: share(window.__diff("relief", "again", 10))}
    // Against an earlier frame, label placement may differ a little: only
    // what differs plainly (60) counts.
    if (reference) out.reference = share(window.__diff(reference, "relief"))
    window.__drop("relief", "flat", "again")
    return out
  }, reference)
}
const elevations = page => mapEval(page, MAP_T, "return {centre: map.queryTerrainElevation(map.getCenter()), peak: map.queryTerrainElevation(arg)}", PEAK)

checks.terrain = async () => {
  const p = await open("/components/terrain", MAP_T)
  const {page} = p
  await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
  await settle(page, MAP_T)
  await instrument(page, MAP_T)
  const names = {light: await sheetName(page, MAP_T)}
  note(`at load: style ${await styleUrl(page)} ("${names.light}"), terrain ${await terrainOf(page)}, elevations ${json(await elevations(page))}`)
  await page.screenshot({path: `${outDir}terrain-light-before.png`})
  await capture(page, MAP_T, "load")

  for (const choice of ["dark", "light"]) {
    await step(`terrain #78: a theme switch to ${choice} with <.terrain> on: no style diff warning, nothing thrown, diffed not rebuilt, terrain back, elevation drawn`, async () => {
      const s = await switchTheme(p, choice)
      names[choice] = await sheetName(page, MAP_T)
      const z = await elevations(page)
      await page.screenshot({path: `${outDir}terrain-${choice}-after.png`})
      const r = await relief(page, choice, choice === "light" ? "load" : undefined)
      note(`style ${await styleUrl(page)} (${names[choice]}); rebuilt ${s.rebuilt}; setTerrain calls ${json(s.setTerrain)}; terrain ${await terrainOf(page)}; pushed during the switch ${json(s.pushes)}`)
      note(showPhases(s.phases))
      note(`frames: ${s.story.join("; ")}`)
      note(`after the switch, the same camera with <.terrain> off: ${(r.flat * 100).toFixed(1)} % of the map differs; on again: ${(r.again * 100).toFixed(1)} %${r.reference !== undefined ? `; against the 3D frame at load (same style): ${(r.reference * 100).toFixed(1)} %` : ""}; map.queryTerrainElevation: centre ${z.centre && z.centre.toFixed(0)}, Hafelekarspitze ${z.peak && z.peak.toFixed(0)}`)
      note(`console meanwhile: ${json([...s.errors, ...s.warnings].map(l => l.slice(0, 160)))}`)
      expect(quiet(s).length === 0, json(quiet(s)))
      expect(s.errors.length === 0, json(s.errors))
      expect(!s.rebuilt, "the style was rebuilt from scratch")
      expect(s.setTerrain.at(-1) === DEM && (await terrainOf(page)) === DEM, "terrain not back")
      // The 3D frame drawn again differs by label placement only (a percent or two).
      expect(r.flat > 0.05 && r.flat > 5 * r.again && r.again < 0.03 && (r.reference === undefined || r.reference < 0.01), json(r))
      expect(z.peak > z.centre + 1000, `elevations ${json(z)}`)
      expect(!s.pushes.includes("terrain:enabled"), `terrain:enabled pushed again ${json(s.pushes)}`)
    })
  }

  await drop(page, "load")
  // Six switches in quick succession, clicked by the page, each 150 ms after
  // the one before is in place. They used to be clicked at fixed gaps (150 to
  // 450 ms), and a try counted only when four in a row came at those gaps:
  // a CI runner, drawing a frame of the new basemap with terrain for up to
  // 3 s, held the page's timers back on three tries in a row. Paced by the
  // switches, the clicks come as close as the machine allows, and each
  // switch still lands right after the one before is done.
  await step("terrain #78: 6 switches, each clicked 150 ms after the one before is in place, end on the last style, terrain on, nothing logged, not rebuilt", async () => {
    const last = "light"
    const choices = ["dark", "light", "dark", "light", "dark", "light"]
    const e0 = p.errors.length, w0 = p.warnings.length, n0 = await tlLength(page)
    const pushes0 = await page.evaluate(() => window.__pushes.length)
    await mapEval(page, MAP_T, "window.__styleBefore = map.style; return true")
    const t0 = await page.evaluate(() => performance.now())
    const gaps = await clickThemesInTurn(page, choices)
    await until(`${last} in place`, async () => (await sheetName(page, MAP_T)) === names[last] && (await styleUrl(page)).endsWith("/liberty"), 30000)
    await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
    await settle(page, MAP_T)
    await wait(1500)
    const tl = await timeline(page, n0)
    const calls = tl.filter(e => ["setStyle", "setTerrain", "click"].includes(e.ev)).map(e => `${e.ev}(${e.v})@${ms(e.t - t0)}`)
    const rebuilt = await mapEval(page, MAP_T, "return map.style !== window.__styleBefore")
    const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
    const pushes = (await page.evaluate(n => window.__pushes.slice(n), pushes0)).map(x => x.event)
    note(`clicks ${json(gaps)} ms apart, ending on ${last}; calls: ${calls.join(", ")}`)
    note(`style "${await sheetName(page, MAP_T)}" (${await styleUrl(page)}); terrain ${await terrainOf(page)}; rebuilt ${rebuilt}; pushed ${json(pushes)}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
    expect(logged.length === 0, json(logged))
    expect(!rebuilt, "rebuilt")
    expect(tl.filter(e => e.ev === "setTerrain" && e.v === DEM).length >= choices.length, `the terrain set again ${tl.filter(e => e.ev === "setTerrain" && e.v === DEM).length} times for ${choices.length} switches`)
    expect(tl.filter(e => e.ev === "setTerrain").at(-1).v === DEM, "the last setTerrain is not the DEM")
  })
  await page.screenshot({path: `${outDir}terrain-rapid-end.png`})
  // At 150 ms and more, each switch here is in place before the next (the
  // styles come from the browser's cache by now). Five clicks in one task
  // send five theme events at once, so the style changes overlap: each
  // replaces the one in progress. Five rounds, as the outcome depends on
  // timing. A rebuild is told by the map's Style object (MapLibre warns of
  // it once per page only).
  await step("terrain #78: 5 switches clicked in one task (overlapping changes), 5 rounds: each ends on its last style, terrain on, not rebuilt, nothing logged", async () => {
    const rounds = []
    for (let r = 0; r < 5; r++) {
      const last = r % 2 ? "dark" : "light"
      const choices = last === "light" ? ["light", "dark", "light", "dark", "light"] : ["dark", "light", "dark", "light", "dark"]
      const e0 = p.errors.length, w0 = p.warnings.length, n0 = await tlLength(page)
      await mapEval(page, MAP_T, "window.__styleBefore = map.style; return true")
      const t0 = await page.evaluate(() => performance.now())
      await page.evaluate(choices => { for (const c of choices) document.querySelector(`#theme-switch [data-theme-choice="${c}"]`).click() }, choices)
      await wait(1000)
      await until("style in place, terrain on", async () => (await mapEval(page, MAP_T, "return map.isStyleLoaded()")) && (await terrainOf(page)) === DEM, 30000)
      await settle(page, MAP_T)
      const tl = await timeline(page, n0)
      const shown = await sheetName(page, MAP_T)
      rounds.push({
        last, url: (await styleUrl(page)).split("/").pop(), shown: shown === names.light ? "light" : shown === names.dark ? "dark" : shown,
        rebuilt: await mapEval(page, MAP_T, "return map.style !== window.__styleBefore"),
        logged: [...p.errors.slice(e0), ...p.warnings.slice(w0)].map(l => l.slice(0, 120)),
        calls: tl.filter(e => ["setStyle", "setTerrain"].includes(e.ev)).map(e => `${e.ev}(${e.v})@${ms(e.t - t0)}`)
      })
    }
    for (const [i, r] of rounds.entries()) note(`round ${i + 1}: last click ${r.last}, data-config ${r.url}, map shows ${r.shown}; rebuilt ${r.rebuilt}; logged ${json(r.logged)}; ${r.calls.join(", ")}`)
    const bad = rounds.filter(r => r.shown !== r.last || r.rebuilt || r.logged.length)
    expect(bad.length === 0, `${bad.length} of ${rounds.length} rounds: ${json(bad.map(r => ({last: r.last, shown: r.shown, rebuilt: r.rebuilt, logged: r.logged.length})))}`)
  })
  report("terrain example", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// A CustomLayerHook mounted on an element of the probe's own, as LiveView
// would mount it: `el` with a data-config, and handleEvent.
const mountProbe = (page, mapId, cfg) => page.evaluate(([mapId, cfg]) => {
  const el = document.createElement("div")
  el.id = cfg.id
  el.dataset.config = JSON.stringify({mapId, type: "particle_system", ...cfg})
  const ctx = {el, events: {}, handleEvent(event, cb) { this.events[event] = cb }, pushEvent() { return Promise.resolve() }}
  window.liveSocket.hooks.CustomLayerHook.mounted.call(ctx)
  window.__probes = window.__probes || {}
  window.__probes[cfg.id] = ctx
  return true
}, [mapId, cfg])
const destroyProbe = (page, id) => page.evaluate(id => { window.liveSocket.hooks.CustomLayerHook.destroyed.call(window.__probes[id]); delete window.__probes[id]; return true }, id)
const probeLayer = (page, id) => page.evaluate(id => window.__probes[id]._maplibrex_custom_layer.layer, id)
const MAGENTA = {u_color: [1, 0, 1], u_opacity: 1.0, u_point_size: 6.0}

// The animated probe layer (u_time) over the terrain example, zoomed out so
// that its particles, spread over the world, are in view.
checks.animated = async () => {
  const p = await open("/components/terrain", MAP_T)
  const {page} = p
  await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
  await mapEval(page, MAP_T, "map.jumpTo({zoom: 2, pitch: 0, bearing: 0}); return true")
  await settle(page, MAP_T)
  await instrument(page, MAP_T)
  await mountProbe(page, MAP_T, {id: "probe-anim", preset: "ocean_currents", uniforms: {...MAGENTA, u_time: 0}})
  await until("probe on the map", async () => (await order(page, MAP_T)).includes("probe-anim"))
  await wait(800)
  // The layer object and its WebGL program, to tell a layer moved back into
  // place from one added again.
  const keep = () => page.evaluate(() => { const l = window.__probes["probe-anim"]._maplibrex_custom_layer.layer; window.__animKept = {layer: l, program: l.resources.program.program, buffer: l.resources.buffer}; return true })
  const same = () => mapEval(page, MAP_T, `const k = window.__animKept, gl = map.painter.context.gl, l = map.getLayer("probe-anim")
    return {sameLayer: !!l && l.implementation === k.layer, program: gl.isProgram(k.program), buffer: gl.isBuffer(k.buffer)}`)
  await keep()
  const atStart = await frame(page, MAP_T, "magenta")
  note(`probe layer on top of ${(await order(page, MAP_T)).length} layers; magenta ${atStart.count}; repaint ${await mapEval(page, MAP_T, "return map.repaint")}; ${await renders(page, MAP_T, 2000)} frames drawn in 2 s; terrain ${await terrainOf(page)}`)

  const all = []
  for (const choice of ["dark", "light", "dark", "light"]) {
    await step(`animated layer #78: theme switch to ${choice} with terrain on: nothing thrown or warned; the same layer back on top, drawn; repaint paused, then on`, async () => {
      const s = await switchTheme(p, choice)
      all.push(s)
      const layers = await order(page, MAP_T)
      const drawn = await frame(page, MAP_T, "magenta")
      const kept = await same()
      const repaint = await mapEval(page, MAP_T, "return map.repaint")
      const drawing = await renders(page, MAP_T, 2000)
      note(`rebuilt ${s.rebuilt}; layer ${layers.indexOf("probe-anim") + 1} of ${layers.length}; magenta ${drawn.count}; ${json(kept)}; repaint changes ${json(s.repaint)}, now ${repaint}; ${drawing} frames drawn in the next 2 s; setTerrain ${json(s.setTerrain)}`)
      note(showPhases(s.phases))
      expect(s.errors.length === 0 && quiet(s).length === 0, json([...s.errors, ...s.warnings]))
      expect(!s.rebuilt, "rebuilt")
      expect(layers.at(-1) === "probe-anim" && drawn.count > 100, json({top: layers.at(-1), count: drawn.count}))
      expect(kept.sameLayer && kept.program && kept.buffer, json(kept))
      expect(repaint === true && drawing > 2 && s.repaint.length === 2 && s.repaint[0].startsWith("false") && s.repaint[1].startsWith("true"), json({repaint: s.repaint, drawing}))
    })
  }
  await step("animated layer #78: 4 switches 150 to 450 ms apart: nothing thrown or warned; ends on the last style with terrain, the layer on top, repaint on", async () => {
    // Timed by the page; tried again if a slow frame held the clicks back (as in the terrain check).
    for (let attempt = 1; attempt <= 3; attempt++) {
      const last = attempt % 2 ? "light" : "dark"
      const choices = last === "light" ? ["dark", "light", "dark", "light"] : ["light", "dark", "light", "dark"]
      const e0 = p.errors.length, w0 = p.warnings.length, n0 = await tlLength(page)
      const t0 = await page.evaluate(() => performance.now())
      const gaps = await clickThemes(page, choices, [300, 150, 450])
      await until(`${last} in place`, async () => (await styleUrl(page)).endsWith(last === "light" ? "/liberty" : "/dark") && (await mapEval(page, MAP_T, "return map.isStyleLoaded()")), 30000)
      await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
      await settle(page, MAP_T)
      await wait(1000)
      const layers = await order(page, MAP_T)
      const drawn = await frame(page, MAP_T, "magenta")
      const kept = await same()
      const repaint = await mapEval(page, MAP_T, "return map.repaint")
      const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
      const calls = (await timeline(page, n0)).filter(e => ["setStyle", "setTerrain", "repaint"].includes(e.ev)).map(e => `${e.ev}(${e.v})@${ms(e.t - t0)}`)
      note(`try ${attempt}: clicks ${json(gaps)} ms apart, ending on ${last}; calls: ${calls.join(", ")}`)
      note(`style "${await sheetName(page, MAP_T)}"; layer ${layers.indexOf("probe-anim") + 1} of ${layers.length}; magenta ${drawn.count}; ${json(kept)}; repaint ${repaint}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
      expect(logged.length === 0, json(logged))
      expect(layers.at(-1) === "probe-anim" && drawn.count > 100 && repaint === true && kept.sameLayer, json({drawn: drawn.count, repaint, kept}))
      if (gaps.every(g => g >= 140 && g <= 500)) return
    }
    throw new Error("three tries, and the page never clicked 150 to 450 ms apart")
  })
  await page.screenshot({path: `${outDir}animated-after.png`})
  report("terrain example, animated probe layer", p)
  await p.context.close()
}

// map.repaint set by the page itself, no custom layer.
checks.own_repaint = async () => {
  const p = await open("/components/terrain", MAP_T)
  const {page} = p
  await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
  await settle(page, MAP_T)
  await instrument(page, MAP_T)
  const still = await renders(page, MAP_T, 2000)
  await mapEval(page, MAP_T, "map.repaint = true; return true")
  const before = await renders(page, MAP_T, 2000)
  note(`frames drawn in 2 s: ${still} with map.repaint false, ${before} once the page sets it true (SwiftShader draws this 3D map slowly)`)
  for (const choice of ["dark", "light"]) {
    await step(`own repaint #78: map.repaint = true set by the page, theme switch to ${choice} with terrain on: nothing thrown or warned; repaint off during the change, true after, frames drawn again`, async () => {
      const s = await switchTheme(p, choice)
      const repaint = await mapEval(page, MAP_T, "return map.repaint")
      const drawing = await drawsOnItsOwn(page, MAP_T)
      note(`rebuilt ${s.rebuilt}; repaint changes ${json(s.repaint)}, now ${repaint}; drawn on its own: ${json(drawing)} (ms from the check); setTerrain ${json(s.setTerrain)}`)
      expect(s.errors.length === 0 && quiet(s).length === 0, json([...s.errors, ...s.warnings]))
      expect(!s.rebuilt, "rebuilt")
      expect(s.repaint.length === 2 && s.repaint[0].startsWith("false") && s.repaint[1].startsWith("true"), json(s.repaint))
      // Drawn on its own, as it draws none with repaint false (`still`): frames
      // keep coming once everything has loaded. However slowly: SwiftShader
      // draws this map far slower once it has had the dark basemap with
      // terrain, by the library's path and by map.setStyle alike (see the
      // report), seconds a frame on a CI runner.
      expect(repaint === true && drawing.ok, `repaint ${repaint}, drawn on its own ${json(drawing)}`)
    })
  }
  await mapEval(page, MAP_T, "map.repaint = false; return true")
  report("terrain example, map.repaint set by the page", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
checks.control = async () => {
  const p = await open("/components/terrain", MAP_T)
  const {page} = p
  await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
  await instrument(page, MAP_T)
  await checkbox(page, "control")
  await page.waitForSelector(`#${MAP_T} .maplibregl-ctrl-terrain`, {timeout: 10000})
  await settle(page, MAP_T)
  note(`control added: pressed ${await pressed(page)}, terrain ${await terrainOf(page)}`)
  for (const choice of ["dark", "light"]) {
    await step(`terrain_control #78: enabled, a theme switch to ${choice}: terrain back, button still pressed, diffed, nothing logged`, async () => {
      const s = await switchTheme(p, choice)
      note(`rebuilt ${s.rebuilt}; setTerrain ${json(s.setTerrain)}; pressed ${await pressed(page)}; pushed ${json(s.pushes)}; ${showPhases(s.phases)}`)
      expect(s.errors.length === 0 && quiet(s).length === 0, json([...s.errors, ...s.warnings]))
      expect(!s.rebuilt && (await terrainOf(page)) === DEM && (await pressed(page)) === "true", `terrain ${await terrainOf(page)}, pressed ${await pressed(page)}`)
    })
  }
  await page.screenshot({path: `${outDir}control-after-switches.png`})
  await step("terrain_control: switched off by its button, a theme switch keeps the terrain off and the button not pressed", async () => {
    await page.click(`#${MAP_T} .maplibregl-ctrl-terrain`)
    await until("off", async () => (await terrainOf(page)) === null)
    const s = await switchTheme(p, "dark", {terrain: null})
    await wait(1000)
    note(`terrain ${await terrainOf(page)}, pressed ${await pressed(page)}; setTerrain ${json(s.setTerrain)}; logged ${json([...s.errors, ...s.warnings])}`)
    expect((await terrainOf(page)) === null && (await pressed(page)) === "false" && s.errors.length === 0 && quiet(s).length === 0, "")
    await page.click(`#${MAP_T} .maplibregl-ctrl-terrain`)
    await until("on", async () => (await terrainOf(page)) === DEM)
    expect((await pressed(page)) === "true", `pressed ${await pressed(page)}`)
  })
  report("terrain example, terrain_control", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// How long the map is flat during a switch, in fresh browsers (the dark
// style is fetched from OpenFreeMap; liberty, loaded with the page, may come
// from the browser's cache). No pixels are read, not to slow the frames.
checks.flat = async () => {
  const rows = []
  for (let run = 1; run <= 3; run++) {
    const p = await open("/components/terrain", MAP_T)
    const {page} = p
    await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
    await settle(page, MAP_T)
    await instrument(page, MAP_T)
    for (const choice of ["dark", "light"]) {
      const s = await switchTheme(p, choice)
      rows.push({run, choice, ...s.phases, logged: quiet(s).length + s.errors.length})
      note(`run ${run}, to ${choice}: ${showPhases(s.phases)}`)
    }
    await p.context.close()
  }
  await step("flat #78: the terrain example's terrain is off during each switch only until the new style and its DEM source are in; measured (see the lines above)", async () => {
    const show = rs => json(rs.map(r => ms(r.offFor)))
    note(`terrain off for (ms): to dark ${show(rows.filter(r => r.choice === "dark"))}, to light ${show(rows.filter(r => r.choice === "light"))}`)
    note(`drawn flat for (ms; "-": no frame drawn flat): ${json(rows.map(r => ms(r.flatFor)))}`)
    note(`style fetch (ms): ${json(rows.map(r => ms(r.fetchEnd - r.fetchStart)))}; terrain set again after the fetch ended (ms): ${json(rows.map(r => ms(r.on - r.fetchEnd)))}; DEM source added again after the fetch ended (ms): ${json(rows.map(r => ms(r.demAdded - r.fetchEnd)))}`)
    writeFileSync(`${outDir}flat.json`, json(rows))
    expect(rows.every(r => r.offFor !== null && r.logged === 0), json(rows.map(r => ({offFor: r.offFor, logged: r.logged}))))
  })
}

// A short sequence of screenshots across one switch to dark: with the
// library (the terrain taken off for the change), and the path it took
// before #78, emulated: map.setStyle called directly with the terrain on,
// which MapLibre rebuilds (its warning is expected there). Every frame drawn
// meanwhile is summed up (how many colours, how much of it is transparent),
// to tell a map drawn flat from a blank one.
async function screencast(page, context, prefix, action, span = 4500) {
  const cdp = await context.newCDPSession(page)
  const frames = []
  cdp.on("Page.screencastFrame", async f => {
    frames.push({t: f.metadata.timestamp * 1000, data: f.data})
    await cdp.send("Page.screencastFrameAck", {sessionId: f.sessionId}).catch(() => {})
  })
  await cdp.send("Page.startScreencast", {format: "jpeg", quality: 70, everyNthFrame: 1})
  await wait(600)
  const t0 = Date.now()
  await action()
  await wait(span)
  await cdp.send("Page.stopScreencast")
  // One frame per 150 ms at most, the last one kept.
  const kept = []
  for (const f of frames.filter(f => f.t >= t0 - 200)) if (!kept.length || f.t - kept.at(-1).t >= 150) kept.push(f)
  const files = kept.map(f => {
    const name = `${prefix}-${String(Math.max(0, Math.round(f.t - t0))).padStart(4, "0")}ms.jpg`
    writeFileSync(`${outDir}${name}`, Buffer.from(f.data, "base64"))
    return name
  })
  return {t0, files, all: frames.length}
}
function frameStory(tl, t0) {
  // Runs of frames of one kind: 3D, flat, blank (a style that draws nothing
  // or one colour).
  const kind = e => e.blank > 0.9 || e.colours <= 3 ? "blank" : e.terrain ? "3D" : "flat"
  const runs = []
  for (const e of tl.filter(e => e.ev === "render" && e.t >= t0)) {
    const k = `${kind(e)} (${e.name || "no style"})`
    if (runs.length && runs.at(-1).k === k) { runs.at(-1).end = e.t; runs.at(-1).n++ } else runs.push({k, start: e.t, end: e.t, n: 1})
  }
  return runs.map(r => `${r.k} ${ms(r.start - t0)}-${ms(r.end - t0)} ms (${r.n} frames)`)
}
checks.shots = async () => {
  {
    const p = await open("/components/terrain", MAP_T)
    const {page, context} = p
    await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
    await settle(page, MAP_T)
    await instrument(page, MAP_T)
    await page.evaluate(() => { window.__sampling = true })
    const n0 = await tlLength(page), name0 = await sheetName(page, MAP_T)
    let t0
    const cast = await screencast(page, context, "now", async () => {
      t0 = await page.evaluate(() => performance.now())
      await page.click(`#theme-switch [data-theme-choice="dark"]`)
    })
    await until("terrain back", async () => (await terrainOf(page)) === DEM && (await styleUrl(page)).endsWith("/dark"), 30000)
    const tl = await timeline(page, n0)
    await step("shots #78: switch to dark with the library: what is drawn, frame by frame (screenshots now-*.jpg)", async () => {
      note(showPhases(phases(tl, t0, name0)))
      for (const line of frameStory(tl, t0)) note(`  ${line}`)
      note(`${cast.files.length} screenshots kept of ${cast.all}: ${cast.files.join(" ")}`)
      // The screencast sends a frame when the picture changes: how many come
      // depends on the machine and the maplibre-gl release (6 finishes the
      // switch in fewer frames than 5). The frames themselves are told above,
      // and the flat and terrain parts check what they show.
      expect(cast.files.length > 0, "no screenshots")
    })
    report("terrain example, screenshots", p)
    await context.close()
  }
  {
    const p = await open("/components/terrain", MAP_T)
    const {page, context} = p
    await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
    await settle(page, MAP_T)
    await instrument(page, MAP_T)
    await page.evaluate(() => { window.__sampling = true })
    const n0 = await tlLength(page), name0 = await sheetName(page, MAP_T)
    let t0
    const cast = await screencast(page, context, "before", async () => {
      t0 = await page.evaluate(() => performance.now())
      // diff: false, as maplibre-gl 5 rebuilt a style with terrain on; 6
      // diffs it in.
      await mapEval(page, MAP_T, `map.setStyle("https://tiles.openfreemap.org/styles/dark", {diff: false}); return true`)
    })
    await until("terrain back", async () => (await terrainOf(page)) === DEM && (await mapEval(page, MAP_T, "return map.isStyleLoaded()")), 30000)
    const tl = await timeline(page, n0)
    await step("shots (probe): the path before #78, map.setStyle with the terrain on, emulated: what is drawn, frame by frame (screenshots before-*.jpg)", async () => {
      const ph = phases(tl, t0, name0)
      note(`setStyle 0, style fetch ${ms(ph.fetchStart)}-${ms(ph.fetchEnd)}, terrain off (by the rebuilt style's load) ${ms(ph.off)}, terrain set again ${ms(ph.on)}, first 3D frame ${ms(ph.first3d)}, idle ${ms(ph.idle)}; rebuilt ${tl.some(e => e.ev === "render" && !e.same)}`)
      for (const line of frameStory(tl, t0)) note(`  ${line}`)
      note(`${cast.files.length} screenshots kept of ${cast.all}: ${cast.files.join(" ")}`)
      note(`console: ${json([...p.errors, ...p.warnings].map(l => l.slice(0, 160)))}`)
      expect(cast.files.length > 0, "no screenshots")
    })
    await context.close()
  }
}

// ---------------------------------------------------------------------------
// #60: the terrain removed in the same update as a basemap switch, and
// during one.
checks.removal = async () => {
  const p = await open("/components/terrain", MAP_T)
  const {page} = p
  await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
  await settle(page, MAP_T)
  await instrument(page, MAP_T)
  const status = () => text(page, "#assign-status")
  const since = async (n0, t0) => ({
    pushes: (await page.evaluate(n => window.__pushes.slice(n), n0)).map(x => `${x.event}@${ms(x.t - t0)}`),
    calls: (await timeline(page)).filter(e => ["setStyle", "setTerrain"].includes(e.ev) && e.t >= t0).map(e => `${e.ev}(${e.v})@${ms(e.t - t0)}`)
  })
  const disabledCount = r => r.pushes.filter(x => x.startsWith("terrain:disabled")).length

  await step("removal #60: one reply switches the basemap, the next removes <.terrain>, both applied in one task: quiet, terrain:disabled once", async () => {
    const e0 = p.errors.length, w0 = p.warnings.length, n0 = await page.evaluate(() => window.__pushes.length)
    const t0 = await page.evaluate(() => performance.now())
    await page.evaluate(id => window.__holdReplies(id, 2), MAP_T)
    await page.click(`#theme-switch [data-theme-choice="dark"]`)
    await checkbox(page, "enabled")
    await until("released", async () => page.evaluate(() => !!window.__lastHold.delivered))
    await until("dark in place", async () => (await styleUrl(page)).endsWith("/dark") && (await mapEval(page, MAP_T, "return map.isStyleLoaded()")), 30000)
    await settle(page, MAP_T)
    await wait(1000)
    const hold = await page.evaluate(() => ({released: window.__lastHold.released, delivered: window.__lastHold.delivered}))
    const r = await since(n0, t0)
    const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
    note(`held ${hold.released.messages} message(s), released by ${hold.released.why} at ${ms(hold.released.t - t0)}, delivered in ${(hold.delivered - hold.released.t).toFixed(1)} ms; calls ${json(r.calls)}; pushed ${json(r.pushes)}; terrain ${await terrainOf(page)}; status ${await status()}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
    expect(hold.released.why === "replies", "the replies were not held together")
    expect(logged.length === 0, json(logged))
    expect(disabledCount(r) === 1 && (await terrainOf(page)) === null && (await status()) === "disabled", json(r.pushes))
  })
  await step("removal: the next replies switch back to light and mount <.terrain> again right after: terrain on once the style is in, terrain:enabled once", async () => {
    const e0 = p.errors.length, w0 = p.warnings.length, n0 = await page.evaluate(() => window.__pushes.length)
    const t0 = await page.evaluate(() => performance.now())
    await page.click(`#theme-switch [data-theme-choice="light"]`)
    await checkbox(page, "enabled")
    await until("terrain on", async () => (await terrainOf(page)) === DEM && (await styleUrl(page)).endsWith("/liberty"), 30000)
    await settle(page, MAP_T)
    await wait(1000)
    const r = await since(n0, t0)
    const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
    note(`calls ${json(r.calls)}; pushed ${json(r.pushes)}; status ${await status()}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
    expect(logged.length === 0 && r.pushes.filter(x => x.startsWith("terrain:enabled")).length === 1, json({logged, pushes: r.pushes}))
  })
  await step("removal #60: <.terrain> removed by the reply right after a basemap switch (separate replies): quiet, terrain:disabled once", async () => {
    const e0 = p.errors.length, w0 = p.warnings.length, n0 = await page.evaluate(() => window.__pushes.length)
    const t0 = await page.evaluate(() => performance.now())
    await page.click(`#theme-switch [data-theme-choice="dark"]`)
    await checkbox(page, "enabled")
    await until("dark, terrain off", async () => (await styleUrl(page)).endsWith("/dark") && (await terrainOf(page)) === null && (await mapEval(page, MAP_T, "return map.isStyleLoaded()")), 30000)
    await settle(page, MAP_T)
    await wait(1000)
    const r = await since(n0, t0)
    const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
    note(`calls ${json(r.calls)}; pushed ${json(r.pushes)}; status ${await status()}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
    expect(logged.length === 0 && disabledCount(r) === 1 && (await status()) === "disabled", json({logged, pushes: r.pushes}))
  })
  // MapLibre refuses setTerrain only until a rebuilt style has loaded, one
  // animation frame after map.setStyle(object) returns (with diff: false:
  // maplibre-gl 5 could not diff a style with terrain on, 6 can): the reply that
  // removes <.terrain> is held, and delivered in the task that calls
  // map.setStyle, right after it. That task is MapLibre's "idle" event, with
  // no frame pending: with one pending, MapLibre draws the rebuilt style
  // before it has loaded, terrain on, and throws shaderPreludeCode (its own
  // #51/#78 fault, left to it on this path), with or without the removal.
  await step("removal #60 (probe): <.terrain> removed while MapLibre loads a style it rebuilds (map.setStyle by application code, terrain on): no 'Could not disable terrain', terrain:disabled once", async () => {
    await checkbox(page, "enabled")
    await until("terrain on", async () => (await terrainOf(page)) === DEM, 30000)
    await settle(page, MAP_T)
    await mapEval(page, MAP_T, `return fetch("https://tiles.openfreemap.org/styles/liberty").then(r => r.json()).then(json => { window.__json = json; return true })`)
    const e0 = p.errors.length, w0 = p.warnings.length, n0 = await page.evaluate(() => window.__pushes.length)
    const t0 = await page.evaluate(() => performance.now())
    await page.evaluate(id => window.__holdReplies(id, 1, 10000, true), MAP_T)
    await checkbox(page, "enabled")
    await until("reply held", async () => page.evaluate(() => !!window.__lastHold.ready))
    const at = await mapEval(page, MAP_T, `
      window.__pushProbe = () => ({styleLoaded: map.style._loaded})
      return new Promise(resolve => {
        map.once("idle", () => {
          window.__styleBefore = map.style
          map.setStyle(window.__json, {diff: false})
          const out = {rebuilt: map.style !== window.__styleBefore, loading: !map.style._loaded}
          window.__lastHold.release("manual")
          resolve(out)
        })
        map.triggerRepaint()
      })`)
    await until("loaded, terrain off", async () => (await mapEval(page, MAP_T, "return map.isStyleLoaded()")) && (await terrainOf(page)) === null, 30000)
    await settle(page, MAP_T)
    await wait(1000)
    await page.evaluate(() => { window.__pushProbe = null })
    const r = await since(n0, t0)
    const pushes = await page.evaluate(n => window.__pushes.slice(n), n0)
    const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
    note(`map.setStyle(object): rebuilt ${at.rebuilt}, style loading ${at.loading} when the removal was delivered; pushes ${json(pushes.map(x => ({event: x.event, ...x.probe})))}; calls ${json(r.calls)}; status ${await status()}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
    expect(at.rebuilt && at.loading, "the style was not being rebuilt: the case is not reached")
    expect(!logged.some(l => NOT_DISABLED.test(l)) && !p.errors.slice(e0).length, json(logged))
    expect(disabledCount(r) === 1 && (await status()) === "disabled", json(r.pushes))
  })
  report("terrain example, removal", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// #81 and #80 on the particles scenario: its own layer is animated (custom
// shaders that read u_time), on a dark basemap, without terrain.
const MAP_P = "scenario-particles-map", LAYER_P = "scenario-particles-layer"
// The scenario layer's shaders and uniforms, coloured `color`, for a probe that animates like it.
const animatedLike = (page, id, color) => page.$eval(`#${LAYER_P}`, (el, [id, color]) => {
  const c = JSON.parse(el.dataset.config)
  return {id, vertexShader: c.vertexShader, fragmentShader: c.fragmentShader, uniforms: {...c.uniforms, u_color: color, u_opacity: 1.0, u_point_size: 6.0}}
}, [id, color])
const repaintOf = page => mapEval(page, MAP_P, "return map.repaint")

checks.layers = async () => {
  const p = await open("/scenarios/particles", MAP_P)
  const {page} = p
  const A = await animatedLike(page, "probe-a", [1, 0, 1]), B = await animatedLike(page, "probe-b", [0.3, 0.85, 0.45])
  const own = (body) => hookEval(page, LAYER_P, MAP_P, body)
  await step("layers #81: the scenario's layer and an animated probe on one map: both drawn and moving", async () => {
    await mountProbe(page, MAP_P, A)
    await until("probe on the map", async () => (await order(page, MAP_P)).includes("probe-a"))
    await wait(800)
    const blue = await passive(page, MAP_P, "blue"), magenta = await passive(page, MAP_P, "magenta")
    note(`blue ${json(blue)}; magenta ${json(magenta)}; repaint ${await repaintOf(page)}`)
    expect(blue.drawing && blue.moved > 50 && magenta.moved > 50, json({blue, magenta}))
  })
  await step("layers #81: removing the probe keeps the scenario's layer moving (frames drawn on their own, pixels differ)", async () => {
    await destroyProbe(page, "probe-a")
    await wait(800)
    const n = await renders(page, MAP_P)
    const blue = await passive(page, MAP_P, "blue")
    note(`${n} frames in a second; blue ${json(blue)}; repaint ${await repaintOf(page)}; probe on the map ${(await order(page, MAP_P)).includes("probe-a")}`)
    expect(n > 3 && blue.drawing && blue.moved > 50 && (await repaintOf(page)) === true, json({n, blue}))
  })
  await step("layers #81: with the probe back, removing the scenario's own layer keeps the probe moving", async () => {
    await mountProbe(page, MAP_P, A)
    await until("probe on the map", async () => (await order(page, MAP_P)).includes("probe-a"))
    await own("hook.destroyed(); return true")
    await wait(800)
    const n = await renders(page, MAP_P)
    const magenta = await passive(page, MAP_P, "magenta")
    const blue = await frame(page, MAP_P, "blue")
    note(`${n} frames in a second; magenta ${json(magenta)}; blue left ${blue.count}; repaint ${await repaintOf(page)}`)
    expect(n > 3 && magenta.drawing && magenta.moved > 50 && blue.count < 50, json({n, magenta, blue: blue.count}))
  })
  await step("layers #81: removing the last animated layer gives map.repaint back to the page's value (false: the map's own before the first layer)", async () => {
    await destroyProbe(page, "probe-a")
    await wait(800)
    const repaint = await repaintOf(page)
    const n = await renders(page, MAP_P)
    note(`repaint ${repaint}; ${n} frames in a second`)
    expect(repaint === false && n === 0, json({repaint, n}))
  })
  await step("layers #81: map.repaint = true set by the page, two animated probes; removing one keeps the other moving; removing the last leaves repaint true", async () => {
    await mapEval(page, MAP_P, "map.repaint = true; return true")
    await mountProbe(page, MAP_P, A)
    await mountProbe(page, MAP_P, B)
    await until("probes on the map", async () => { const l = await order(page, MAP_P); return l.includes("probe-a") && l.includes("probe-b") })
    await wait(800)
    await destroyProbe(page, "probe-a")
    await wait(800)
    const green = await passive(page, MAP_P, "green")
    const middle = await repaintOf(page)
    await destroyProbe(page, "probe-b")
    await wait(800)
    const repaint = await repaintOf(page)
    const n = await renders(page, MAP_P)
    note(`after the first removal: green ${json(green)}, repaint ${middle}; after the last: repaint ${repaint}, ${n} frames in a second`)
    expect(green.drawing && green.moved > 50 && middle === true, json(green))
    expect(repaint === true && n > 3, json({repaint, n}))
    await mapEval(page, MAP_P, "map.repaint = false; return true")
  })
  report("particles scenario, two animated layers", p)
  await p.context.close()
}

checks.presets = async () => {
  const p = await open("/scenarios/particles", MAP_P)
  const {page} = p
  await hookEval(page, LAYER_P, MAP_P, "hook.destroyed(); return true")
  await wait(1000)
  await capture(page, MAP_P, "base")
  const drawnBy = async (cfg, label) => {
    await mountProbe(page, MAP_P, {id: "probe-preset", ...cfg})
    await until("probe on the map", async () => (await order(page, MAP_P)).includes("probe-preset"))
    await wait(800)
    await capture(page, MAP_P, "with")
    const d = await page.evaluate(() => window.__diff("base", "with"))
    await page.screenshot({path: `${outDir}preset-${label}.png`})
    await destroyProbe(page, "probe-preset")
    await wait(600)
    await drop(page, "with")
    note(`${label}: config ${json(cfg)}; ${d.count} pixels differ from the map without it, mean colour ${json(d.mean)}`)
    return d
  }
  let ocean
  await step("presets #80: ocean_currents with no uniforms draws its particles in its default ocean blue", async () => {
    ocean = await drawnBy({preset: "ocean_currents", uniforms: {}}, "ocean-default")
    const [r, g, b] = ocean.mean || [0, 0, 0]
    expect(ocean.count > 1000 && b > g && g > r && b - r > 80, json(ocean))
  })
  await step("presets #80: wind_flow with no uniforms draws light grey particles", async () => {
    const d = await drawnBy({preset: "wind_flow", uniforms: {}}, "wind-default")
    const [r, g, b] = d.mean || [0, 0, 0]
    expect(d.count > 500 && Math.max(r, g, b) - Math.min(r, g, b) < 25 && r > 70, json(d))
  })
  await step("presets #80: ocean_currents with u_color alone: magenta, the default size and opacity kept", async () => {
    const d = await drawnBy({preset: "ocean_currents", uniforms: {u_color: [1, 0, 1]}}, "ocean-color")
    const [r, g, b] = d.mean || [0, 0, 0]
    expect(r > 150 && b > 150 && g < 90, `mean ${json(d.mean)}`)
    expect(d.count > ocean.count * 0.7 && d.count < ocean.count * 1.3, `${d.count} pixels against ${ocean.count} with the defaults`)
  })
  await step("presets #80: ocean_currents with u_point_size 8 alone: larger particles, still ocean blue", async () => {
    const d = await drawnBy({preset: "ocean_currents", uniforms: {u_point_size: 8}}, "ocean-size")
    const [r, g, b] = d.mean || [0, 0, 0]
    expect(d.count > ocean.count * 2.5 && b > g && g > r, json({count: d.count, default: ocean.count, mean: d.mean}))
  })
  await drop(page, "base")
  report("particles scenario, presets", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// #74 on the map example: a globe (projection="globe"), with an opening flight.
const MAP_G = "example-map"
const MADRID = [-3.7038, 40.4168], NAIROBI = [36.8219, -1.2921]
const cam = page => mapEval(page, MAP_G, "return {center: map.getCenter().toArray(), zoom: map.getZoom(), moving: map.isMoving(), max: map.getMaxZoom(), projection: map.getProjection() ? map.getProjection().type : null}")
const atPlace = (c, ll, zoom) => near(c.center[0], ll[0], 0.001) && near(c.center[1], ll[1], 0.001) && (zoom === undefined || near(c.zoom, zoom, 1e-6))
async function rest(page, what, test, timeout = 30000) {
  let c
  await until(what, async () => { c = await cam(page); return !c.moving && test(c) }, timeout).catch(e => { throw new Error(`${e.message}; at ${json(c)}`) })
  return c
}
const moved = (p, t0) => p.sent.filter(s => s.event === "map:moved" && s.t >= t0).map(s => s.value)
// Records on the page's clock when the map element's data-config changes,
// and every move of the map since (its zoom and centre).
const watchMoves = page => mapEval(page, MAP_G, `
  const r = window.__moves = {config: [], moves: [], starts: [], ends: []}
  const el = map.getContainer()
  if (window.__movesObserver) window.__movesObserver.disconnect()
  window.__movesObserver = new MutationObserver(() => r.config.push(performance.now()))
  window.__movesObserver.observe(el, {attributes: true, attributeFilter: ["data-config"]})
  if (!window.__movesListening) {
    window.__movesListening = true
    map.on("move", () => window.__moves.moves.push({t: performance.now(), zoom: map.getZoom(), center: map.getCenter().toArray()}))
    map.on("movestart", () => window.__moves.starts.push(performance.now()))
    map.on("moveend", () => window.__moves.ends.push(performance.now()))
  }
  return performance.now()`)
const moves = page => page.evaluate(() => window.__moves)

checks.globe = async () => {
  const p = await open("/components/map", MAP_G, {}, {settleMap: false})
  const {page} = p
  const t00 = Date.now()
  await step("globe: the opening flight lands at Madrid, zoom 11, on the globe; its map:moved says 11", async () => {
    const c = await rest(page, "landed", c => atPlace(c, MADRID, 11))
    await wait(1000)
    const m = moved(p, t00)
    note(`${json(c)}; map:moved ${json(m)}`)
    expect(c.projection === "globe" && m.length >= 1 && m.at(-1).zoom === 11, json({c, m}))
  })
  await step("globe #74: a new centre alone (place Nairobi) keeps zoom 11; map:moved says 11", async () => {
    const t0 = Date.now()
    await page.click("#example-place-nairobi")
    const c = await rest(page, "at Nairobi", c => atPlace(c, NAIROBI))
    await wait(1000)
    const m = moved(p, t0)
    note(`zoom ${c.zoom}; map:moved ${json(m)}; @zoom ${await text(page, "#assign-zoom")}`)
    expect(c.zoom === 11 && m.length >= 1 && m.at(-1).zoom === 11 && (await text(page, "#assign-zoom")) === "11", json({zoom: c.zoom, m}))
  })
  // The map example names map:moved, map:clicked and map:error in its
  // `events`: since MaplibreX 0.4.0 (#45) it pushes no map:zoom_changed.
  await step("globe #74: max_zoom 6 at zoom 11 zooms out at once, with map:moved", async () => {
    const t0 = Date.now()
    await watchMoves(page)
    await slide(page, "#example-limits input[name=max_zoom]", 6)
    const c = await rest(page, "zoom 6", c => c.zoom <= 6.0001)
    await wait(1000)
    const r = await moves(page)
    const into = r.moves.find(m => m.zoom <= 6.0001)
    const sent = p.sent.filter(s => s.t >= t0 && /^map:(moved|zoom_changed)$/.test(s.event)).map(s => `${s.event} ${json(s.value)}`)
    note(`max ${c.max}, zoom ${c.zoom}; in range ${into ? (into.t - r.config[0]).toFixed(1) : "-"} ms after the data-config changed, ${r.moves.length} move event(s); pushed ${json(sent)}; @zoom ${await text(page, "#assign-zoom")}`)
    expect(c.max === 6 && into && into.t - r.config[0] < 100 && r.moves.length <= 2, json({c, moves: r.moves.length}))
    expect(sent.some(s => s.startsWith("map:moved")) && !sent.some(s => s.startsWith("map:zoom_changed")), json(sent))
  })
  // Back at Nairobi, zoom 11, max_zoom 22. The last move's map:moved (150 ms
  // after it ends) reaches the server first: otherwise the server still has
  // the place's centre, and the click renders nothing new.
  const reset = async () => {
    await wait(800)
    await slide(page, "#example-limits input[name=max_zoom]", 22)
    await until("max 22", async () => (await cam(page)).max === 22)
    await page.click("#example-place-nairobi")
    await rest(page, "at Nairobi", c => atPlace(c, NAIROBI))
    await wait(800)
  }
  for (const max of [20, 6]) {
    await step(`globe #74: a new max_zoom ${max} during a flight (fly_to Madrid, 2000 ms) does not cut it; it lands${max === 6 ? ", kept in range" : " at zoom 11"}`, async () => {
      await reset()
      await watchMoves(page)
      await page.click("#example-fly-home")
      await until("flying", async () => (await cam(page)).moving, 5000)
      await wait(600)
      await slide(page, "#example-limits input[name=max_zoom]", max)
      const c = await rest(page, "landed", () => true)
      const r = await moves(page)
      const change = r.config[0]
      const movingAfter = r.moves.filter(m => m.t > change).length
      // Cut at the change, the flight would end there, short of 2000 ms, and
      // draw nothing more on the way: it goes on to its own end, with the
      // camera still on its way (not yet where it lands) in frames after the
      // change.
      const landed = m => near(m.zoom, c.zoom, 1e-6) && near(m.center[0], c.center[0], 1e-6) && near(m.center[1], c.center[1], 1e-6)
      const onTheWay = r.moves.filter(m => m.t > change && !landed(m)).length
      const span = r.ends.at(-1) - r.starts[0]
      note(`flight ${ms(span)} ms; data-config changed ${ms(change - r.starts[0])} ms into it, ${movingAfter} move events after, ${onTheWay} of them on the way; landed ${json(c)}`)
      expect(onTheWay >= 2 && span > 1800, json({span, movingAfter, onTheWay}))
      expect(atPlace(c, MADRID), `centre ${json(c.center)}`)
      expect(max === 6 ? c.zoom <= 6.0001 : near(c.zoom, 11, 1e-6), `zoom ${c.zoom}, max ${c.max}`)
    })
  }
  for (const max of [20, 6]) {
    await step(`globe #74: a new max_zoom ${max} during a drag does not cut it${max === 6 ? "; the zoom ends in range" : ""}`, async () => {
      await reset()
      await watchMoves(page)
      const box = await (await page.$(`#${MAP_G}`)).boundingBox()
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let i = 1; i <= 6; i++) { await page.mouse.move(x + i * 12, y + i * 4); await wait(40) }
      await slide(page, "#example-limits input[name=max_zoom]", max)
      await until("data-config", async () => (await moves(page)).config.length > 0, 5000)
      await wait(200)
      const mid = await cam(page)
      for (let i = 7; i <= 14; i++) { await page.mouse.move(x + i * 12, y + i * 4); await wait(40) }
      await page.mouse.up()
      const released = await page.evaluate(() => performance.now())
      const c = await rest(page, "rest", () => true)
      await wait(800)
      const end = await cam(page)
      const r = await moves(page)
      const after = r.moves.filter(m => m.t > r.config[0]).length
      const into = r.moves.find(m => m.zoom <= max + 0.0001 && m.t > r.config[0])
      note(`while dragging, 200 ms after the change: ${json(mid)}; ${after} move events after it; first move in range ${into ? `${ms(into.t - r.config[0])} ms after the change, ${ms(released - into.t)} ms before the release` : "never"}; at rest ${json(c)}; 0.8 s later ${json(end)}`)
      expect(after > 3 && (Math.abs(end.center[0] - NAIROBI[0]) > 0.001), json({after, end}))
      // A drag on a globe changes the zoom a little with the latitude (MapLibre).
      expect(max === 6 ? end.zoom <= 6.0001 : near(end.zoom, 11, 0.01), `zoom ${end.zoom}, max ${end.max}`)
    })
  }
  await step("mercator #74 (probe: map.setProjection mercator): a new centre alone keeps zoom 11; max_zoom 6 zooms out at once", async () => {
    await reset()
    await page.click("#example-place-madrid")
    await rest(page, "at Madrid", c => atPlace(c, MADRID, 11))
    await mapEval(page, MAP_G, `map.setProjection({type: "mercator"}); return true`)
    await wait(800)
    const t0 = Date.now()
    await page.click("#example-place-nairobi")
    const c = await rest(page, "at Nairobi", c => atPlace(c, NAIROBI))
    await wait(800)
    const m = moved(p, t0)
    await watchMoves(page)
    await slide(page, "#example-limits input[name=max_zoom]", 6)
    const out = await rest(page, "zoom 6", c => c.zoom <= 6.0001)
    const r = await moves(page)
    const into = r.moves.find(x => x.zoom <= 6.0001)
    note(`projection ${c.projection}; zoom at Nairobi ${c.zoom}; map:moved ${json(m)}; max 6: zoom ${out.zoom}, ${into ? (into.t - r.config[0]).toFixed(1) : "-"} ms after the data-config, ${r.moves.length} move event(s)`)
    expect(c.projection === "mercator" && c.zoom === 11 && m.at(-1).zoom === 11, json({c, m}))
    expect(into && into.t - r.config[0] < 100, json(r.moves.slice(0, 3)))
  })
  report("map example (globe)", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// A style change without terrain (#78's pause of continuous repaint): the
// particles scenario's animated layer, basemap fiord then dark.
checks.plain = async () => {
  const p = await open("/scenarios/particles", MAP_P)
  const {page} = p
  await instrument(page, MAP_P)
  for (const [name, marker] of [["fiord", "park"], ["dark", "landcover_glacier"]]) {
    await step(`plain #78: basemap ${name} (no terrain): diffed, nothing logged; the animated layer stops only while the change is in progress, then moves again`, async () => {
      const e0 = p.errors.length, w0 = p.warnings.length, n0 = await tlLength(page)
      await mapEval(page, MAP_P, "window.__styleBefore = map.style; return true")
      const name0 = await sheetName(page, MAP_P)
      const fps0 = await renders(page, MAP_P)
      const t0 = await page.evaluate(() => performance.now())
      await page.click(`#scenario-particles-basemap-${name}`)
      await until(`basemap ${name}`, async () => (await order(page, MAP_P)).includes(marker), 30000)
      await settle(page, MAP_P)
      const tl = await timeline(page, n0)
      const rebuilt = await mapEval(page, MAP_P, "return map.style !== window.__styleBefore")
      const fps1 = await renders(page, MAP_P)
      const blue = await passive(page, MAP_P, "blue")
      const ph = phases(tl, t0, name0)
      const off = tl.find(e => e.ev === "repaint" && e.v === false), on = tl.find(e => e.ev === "repaint" && e.v === true)
      const during = off && on ? tl.filter(e => e.ev === "render" && e.t >= off.t && e.t < on.t) : []
      let gap = 0
      const rs = tl.filter(e => e.ev === "render")
      for (let i = 1; i < rs.length; i++) gap = Math.max(gap, rs[i].t - rs[i - 1].t)
      const logged = [...p.errors.slice(e0), ...p.warnings.slice(w0)]
      note(`frames a second before ${fps0}, after ${fps1}; setStyle ${ms(ph.setStyle)}, style fetch ${ms(ph.fetchStart)}-${ms(ph.fetchEnd)}, first frame of the new style ${ms(ph.newStyle)} ms; repaint off ${ms(off && off.t - t0)} to ${ms(on && on.t - t0)} ms (${ms(off && on && on.t - off.t)} ms, ${during.length} frames drawn meanwhile); longest gap between frames ${ms(gap)} ms`)
      note(`rebuilt ${rebuilt}; after: blue ${json(blue)}; logged ${json(logged.map(l => l.slice(0, 160)))}`)
      expect(logged.length === 0 && !rebuilt, json({logged, rebuilt}))
      expect(off && on && on.t > off.t && off.t - t0 < 100 + (ph.setStyle ?? 0), json({off, on}))
      expect(on.t - t0 <= ph.newStyle + 1500, `repaint back ${ms(on.t - t0)} ms, the new style drawn at ${ms(ph.newStyle)} ms`)
      expect(fps1 > 3 && blue.drawing && blue.moved > 50, json({fps1, blue}))
    })
  }
  report("particles scenario, basemap switches", p)
  await p.context.close()
}

await runChecks(checks)
await finish(browser)
