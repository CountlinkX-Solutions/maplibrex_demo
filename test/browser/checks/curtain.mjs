// Curtain check on the map example: covered at first paint, lifts after the first idle, the flight starts after the lift.
import {base, outDir, launchBrowser, check, fail, finish} from "../support/harness.mjs"
const browser = await launchBrowser()
const snap = page => page.evaluate(() => {
  const el = document.getElementById("example-map")
  if (!el) return null
  const c = el.querySelector(":scope > .maplibrex-curtain")
  let zoom = null, moving = null
  try {
    let view; window.liveSocket.owner(el, v => { view = v })
    const map = view.getHook(el)._maplibrex.map
    zoom = +map.getZoom().toFixed(2); moving = map.isMoving()
  } catch (e) {}
  if (!c) return {curtain: false, zoom, moving}
  const cs = getComputedStyle(c), r = c.getBoundingClientRect(), m = el.getBoundingClientRect()
  return {curtain: true, hidden: c.hidden, inert: c.inert, opacity: +cs.opacity, display: cs.display, position: cs.position, bg: cs.backgroundColor,
    covers: Math.abs(r.width - m.width) < 2 && Math.abs(r.height - m.height) < 2, busy: el.getAttribute("aria-busy"), zoom, moving,
    loader: !!c.querySelector(".maplibrex-loader"), label: (c.textContent || "").trim()}
})
for (const scheme of ["light", "dark"]) {
  const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, colorScheme: scheme})
  const page = await ctx.newPage()
  const errors = []
  page.on("console", m => { if (m.type() === "error") errors.push(m.text()) })
  page.on("pageerror", e => errors.push(String(e)))
  await page.goto(`${base}/components/map`, {waitUntil: "commit"})
  const samples = []
  const t0 = Date.now()
  let shot = false
  while (Date.now() - t0 < 13000) {
    const s = await snap(page).catch(() => null)
    if (s) {
      samples.push({t: Date.now() - t0, ...s})
      if (!shot && s.curtain && !s.hidden && s.opacity === 1) { await page.screenshot({path: `${outDir}covered-${scheme}.png`}); shot = true }
    }
    await page.waitForTimeout(100)
  }
  await page.screenshot({path: `${outDir}lifted-${scheme}.png`})
  const first = samples.find(s => s.curtain)
  const last = samples[samples.length - 1]
  const lifted = samples.find(s => s.curtain && (s.hidden || s.inert))
  const hiddenAt = samples.find(s => s.curtain && s.hidden)
  const firstMove = samples.find(s => s.zoom !== null && s.zoom > 1.6)
  const movedWhileCovered = samples.filter(s => s.curtain && !s.hidden && !s.inert && s.zoom !== null && s.zoom > 1.6)
  check(!!first && !first.hidden && first.opacity === 1 && first.covers, `[${scheme}] curtain covers the map at first paint`, JSON.stringify(first))
  check(!!first && first.loader && first.label.length > 0, `[${scheme}] built-in loader and status label present`, first && first.label)
  check(!!first && first.busy === "true", `[${scheme}] map is aria-busy while covered`)
  check(!!hiddenAt, `[${scheme}] curtain is hidden after the first render`, hiddenAt ? `at ${hiddenAt.t} ms` : "never")
  check(last.busy === null, `[${scheme}] aria-busy removed`, String(last.busy))
  check(movedWhileCovered.length === 0, `[${scheme}] the flight does not start while covered`, `${movedWhileCovered.length} samples`)
  check(!!firstMove && !!lifted && firstMove.t >= lifted.t, `[${scheme}] the flight starts after the lift`, `lift ${lifted && lifted.t} ms, first flight sample ${firstMove && firstMove.t} ms`)
  check(last.zoom === 11, `[${scheme}] the flight lands`, JSON.stringify({zoom: last.zoom}))
  console.log(`     [${scheme}] curtain background ${first && first.bg}; console errors ${errors.length}`)
  errors.slice(0, 4).forEach(e => console.log("        " + e.slice(0, 200)))
  if (errors.length) fail(`[${scheme}] console`, `${errors.length} error(s)`)
  await ctx.close()
}
await finish(browser)
