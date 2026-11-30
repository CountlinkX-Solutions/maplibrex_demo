// Globe check for the map example: projection is globe from before the flight, the flight lands, replay keeps it.
import {base, outDir, launchBrowser, check, finish} from "../support/harness.mjs"
const browser = await launchBrowser()
const page = await (await browser.newContext({viewport: {width: 1440, height: 900}})).newPage()
// Every frame each map of the example draws, from the first: which map (the
// replay mounts a new one), its zoom and projection. Recorded in the page:
// the samples taken from here, 150 ms apart, can be held up for seconds
// while SwiftShader draws (a CI runner got 2 during the opening flight).
await page.addInitScript(() => {
  window.__drawn = []
  const seen = new WeakSet()
  let mounts = 0
  const poll = () => {
    let map = null
    try { map = window.__liveMap("example-map") } catch (_) {}
    if (map && !seen.has(map)) {
      seen.add(map)
      const mount = ++mounts
      map.on("render", () => {
        let proj = null
        try { proj = map.getProjection()?.type ?? null } catch (_) {}
        window.__drawn.push({mount, zoom: map.getZoom(), proj})
      })
    }
    requestAnimationFrame(poll)
  }
  requestAnimationFrame(poll)
})
const errors = []
page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
page.on("pageerror", e => errors.push(String(e)))
const drawn = () => page.evaluate(() => window.__drawn)
const midFlight = f => f.zoom > 2.3 && f.zoom < 10.5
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
const samples = []
const t0 = Date.now()
let shotFar = false
while (Date.now() - t0 < 12000) {
  const s = await state()
  if (s) {
    samples.push({t: Date.now() - t0, ...s})
    if (!shotFar && s.proj && s.proj.type === "globe" && s.zoom < 2.2 && s.loaded) { await page.screenshot({path: outDir + "far.png"}); shotFar = true }
  }
  await page.waitForTimeout(150)
}
const last = await landed()
await page.screenshot({path: outDir + "landed.png"})
const first = samples[0]
const flying = (await drawn()).filter(f => f.mount === 1 && midFlight(f))
check(!!first && first.zoom < 2.2, "opens far out", JSON.stringify(first))
check(flying.length > 3, "flies through intermediate zooms", `${flying.length} frames drawn between zoom 2.3 and 10.5`)
check(flying.length > 0 && flying.every(f => f.proj === "globe"), "projection is globe during the whole flight")
check(!!last && last.zoom === 11 && last.proj && last.proj.type === "globe", "lands at zoom 11 with the globe projection set", JSON.stringify(last))
check(shotFar, "far-out frame captured with the globe")
// replay
await page.click("#example-fly-replay")
await page.waitForTimeout(600)
await page.waitForTimeout(9000)
const back = await landed()
const rf = (await drawn()).filter(f => f.mount > 1 && midFlight(f))
check(rf.length > 3 && rf.every(f => f.proj === "globe"), "replay flies again on the globe", `${rf.length} frames drawn between zoom 2.3 and 10.5 by the new map`)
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
