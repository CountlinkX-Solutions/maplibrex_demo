// Globe check for the map example: projection is globe from before the flight, the flight lands, replay keeps it.
import {base, outDir, launchBrowser, check, finish} from "../support/harness.mjs"
const browser = await launchBrowser()
const page = await (await browser.newContext({viewport: {width: 1440, height: 900}})).newPage()
// Every frame each map of the example draws, from the first: which map (the
// replay mounts a new one), when, its zoom and projection; and when each map
// starts and ends a movement, at which zoom. Recorded in the page: the
// samples taken from here, 150 ms apart, can be held up for seconds while
// SwiftShader draws.
await page.addInitScript(() => {
  window.__drawn = []
  window.__moves = []
  window.__mounts = 0
  const seen = new WeakSet()
  const poll = () => {
    let map = null
    try { map = window.__liveMap("example-map") } catch (_) {}
    if (map && !seen.has(map)) {
      seen.add(map)
      const mount = ++window.__mounts
      map.on("render", () => {
        let proj = null
        try { proj = map.getProjection()?.type ?? null } catch (_) {}
        window.__drawn.push({mount, t: performance.now(), zoom: map.getZoom(), proj})
      })
      for (const ev of ["movestart", "moveend"]) map.on(ev, () => window.__moves.push({mount, ev, t: performance.now(), zoom: map.getZoom()}))
    }
    requestAnimationFrame(poll)
  }
  requestAnimationFrame(poll)
})
const errors = []
page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
page.on("pageerror", e => errors.push(String(e)))
const midFlight = f => f.zoom > 2.3 && f.zoom < 10.5
// Whether map `mount` flew from far out to zoom 11 rather than jumped, and
// the evidence. A CI runner can draw 2 frames in the three-second flight
// (maplibrex_demo#17), so a count of frames does not tell; what a flight has
// and a jump has not, in the movement that ends at zoom 11, the last frame
// before it far out (below zoom 2.2):
//   - it lasts 1 s or more (MapLibre times a flight by the clock, however
//     few frames it draws; a jump starts and ends in the same task);
//   - at least one frame is drawn strictly between zoom 2.3 and 10.5 during
//     it (a jump draws none);
//   - no two frames in a row, from the last one before it to the first one
//     after it, go from zoom 2.3 or less to 10.5 or more.
async function flight(mount) {
  const [frames, moves] = await page.evaluate(() => [window.__drawn, window.__moves])
  const own = moves.filter(m => m.mount === mount)
  const end = own.find(m => m.ev === "moveend" && Math.abs(m.zoom - 11) < 1e-6)
  const start = end && own.filter(m => m.ev === "movestart" && m.t <= end.t).at(-1)
  if (!start) return {ok: false, detail: `no movement ending at zoom 11: ${JSON.stringify(own.map(m => `${m.ev} ${m.zoom.toFixed(2)}`))}`}
  const mine = frames.filter(f => f.mount === mount)
  const during = mine.filter(f => f.t >= start.t && f.t <= end.t)
  const before = mine.filter(f => f.t < start.t).at(-1), after = mine.find(f => f.t > end.t)
  const path = [before, ...during, after].filter(Boolean)
  const leap = path.findIndex((f, i) => i > 0 && path[i - 1].zoom <= 2.3 && f.zoom >= 10.5)
  const ms = Math.round(end.t - start.t), between = during.filter(midFlight)
  const zooms = between.map(f => f.zoom.toFixed(2))
  const detail = `${ms} ms from zoom ${before ? before.zoom.toFixed(2) : "?"} to ${end.zoom.toFixed(2)}, ${during.length} frames drawn, ` +
    `${between.length} of them between zoom 2.3 and 10.5${zooms.length ? ` (${zooms.length > 6 ? `${zooms.slice(0, 3).join(", ")} ... ${zooms.slice(-3).join(", ")}` : zooms.join(", ")})` : ""}` +
    `${leap > 0 ? `; a leap from zoom ${path[leap - 1].zoom.toFixed(2)} to ${path[leap].zoom.toFixed(2)}` : ""}`
  return {ok: !!before && before.zoom < 2.2 && ms >= 1000 && between.length >= 1 && leap < 0, detail, between}
}
// Waits, up to `ms`, for the map to rest at zoom 11, and returns its state.
async function landed(ms = 30000) {
  const end = Date.now() + ms
  let s = null
  while (Date.now() < end) {
    s = await state()
    if (s && !s.moving && s.zoom === 11) break
    await page.waitForTimeout(250)
  }
  return s
}
const state = () => page.evaluate(() => {
  const el = document.getElementById("example-map")
  if (window.__liveMapState(el) !== "ready") return null
  const map = window.__liveMap(el)
  let proj = null
  try { proj = map.getProjection() } catch (e) { proj = "throws: " + e.message }
  return {zoom: +map.getZoom().toFixed(2), center: map.getCenter().toArray().map(n => +n.toFixed(2)), proj, moving: map.isMoving(), loaded: map.isStyleLoaded()}
})
await page.goto(`${base}/components/map`, {waitUntil: "domcontentloaded"})
// The camera, sampled from here until the map rests at zoom 11, up to a minute.
const samples = []
const t0 = Date.now()
let shotFar = false
while (Date.now() - t0 < 60000) {
  const s = await state()
  if (s) {
    samples.push({t: Date.now() - t0, ...s})
    if (!shotFar && s.proj && s.proj.type === "globe" && s.zoom < 2.2 && s.loaded) { await page.screenshot({path: outDir + "far.png"}); shotFar = true }
    if (!s.moving && s.zoom === 11) break
  }
  await page.waitForTimeout(150)
}
const last = await landed()
await page.screenshot({path: outDir + "landed.png"})
const first = samples[0]
const opening = await flight(1)
check(!!first && first.zoom < 2.2, "opens far out", JSON.stringify(first))
check(opening.ok, "flies through intermediate zooms", opening.detail)
check(!!opening.between && opening.between.length > 0 && opening.between.every(f => f.proj === "globe"), "projection is globe during the whole flight")
check(!!last && last.zoom === 11 && last.proj && last.proj.type === "globe", "lands at zoom 11 with the globe projection set", JSON.stringify(last))
check(shotFar, "far-out frame captured with the globe")
// replay
await page.click("#example-fly-replay")
await page.waitForTimeout(600)
await page.waitForTimeout(9000)
const back = await landed()
const mounts = await page.evaluate(() => window.__mounts)
const replay = mounts > 1 ? await flight(mounts) : {ok: false, detail: "no new map"}
check(replay.ok && replay.between.every(f => f.proj === "globe"), "replay flies again on the globe", `the new map: ${replay.detail}`)
check(!!back && back.zoom === 11, "replay lands", JSON.stringify(back))
// theme switch keeps the globe
const toggle = await page.$("[data-theme-toggle], #theme-toggle, [phx-click*='theme'], button[aria-label*='heme']")
if (toggle) {
  await toggle.click(); await page.waitForTimeout(4000)
  const s = await state()
  check(s && s.proj && s.proj.type === "globe", "globe projection is back after a basemap (theme) switch", JSON.stringify(s))
} else console.log("skip theme switch: toggle not found")
console.log(`console errors: ${errors.length}`); errors.slice(0, 5).forEach(e => console.log("   " + e.slice(0, 200)))
await finish(browser)
