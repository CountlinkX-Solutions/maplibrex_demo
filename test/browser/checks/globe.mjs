// Globe check for the map example: projection is globe from before the flight, the flight lands, replay keeps it.
import {base, outDir, launchBrowser, check, finish} from "../support/harness.mjs"
const browser = await launchBrowser()
const page = await (await browser.newContext({viewport: {width: 1440, height: 900}})).newPage()
const errors = []
page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
page.on("pageerror", e => errors.push(String(e)))
const state = () => page.evaluate(() => {
  const el = document.getElementById("example-map")
  if (!el || !window.liveSocket) return null
  let view; window.liveSocket.owner(el, v => { view = v })
  const hook = view && view.getHook(el)
  const map = hook && hook._maplibrex && hook._maplibrex.map
  if (!map) return null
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
await page.screenshot({path: outDir + "landed.png"})
const first = samples[0], last = samples[samples.length - 1]
const flying = samples.filter(s => s.zoom > 2.3 && s.zoom < 10.5)
const globeWhenFlying = flying.every(s => s.proj && s.proj.type === "globe")
check(!!first && first.zoom < 2.2, "opens far out", JSON.stringify(first))
check(flying.length > 3, "flies through intermediate zooms", `${flying.length} samples`)
check(globeWhenFlying && flying.length > 0, "projection is globe during the whole flight")
check(last.zoom === 11 && last.proj && last.proj.type === "globe", "lands at zoom 11 with the globe projection set", JSON.stringify(last))
check(shotFar, "far-out frame captured with the globe")
// replay
await page.click("#example-fly-replay")
await page.waitForTimeout(600)
const r = []
const t1 = Date.now()
while (Date.now() - t1 < 9000) { const s = await state(); if (s) r.push(s); await page.waitForTimeout(150) }
const rf = r.filter(s => s.zoom > 2.3 && s.zoom < 10.5)
check(rf.length > 3 && rf.every(s => s.proj && s.proj.type === "globe"), "replay flies again on the globe", `${rf.length} samples`)
check(r[r.length - 1].zoom === 11, "replay lands", JSON.stringify(r[r.length - 1]))
// theme switch keeps the globe
const toggle = await page.$("[data-theme-toggle], #theme-toggle, [phx-click*='theme'], button[aria-label*='heme']")
if (toggle) {
  await toggle.click(); await page.waitForTimeout(4000)
  const s = await state()
  check(s && s.proj && s.proj.type === "globe", "globe projection is back after a basemap (theme) switch", JSON.stringify(s))
} else console.log("skip theme switch: toggle not found")
console.log(`console errors: ${errors.length}`); errors.slice(0, 5).forEach(e => console.log("   " + e.slice(0, 200)))
await finish(browser)
