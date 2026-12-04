// What every browser check shares: the server's address, the browser, where
// screenshots and the log go, and the reporter that prints ok/FAIL lines and
// sets the exit code.
//
//   BASE_URL        the running demo (default http://localhost:4003; BASE is
//                   read too, as the scripts did before they moved here)
//   BROWSER_OUTPUT  where each check writes <check>/: its screenshots and
//                   check.log (default test/browser/output, git-ignored)
//   LIVE=1          print each step as it starts, and the page's console as
//                   it comes (the checks that support it)
//   CPU_THROTTLE    slow every page's main thread down this many times
//                   (DevTools' CPU throttling), as on a slow CI runner
//   NET_LATENCY     add this many ms to every request of every page
//                   (DevTools' network conditions)
//
// A check exits 0 only when at least one step ran and none failed; any FAIL
// line, an unknown check name or an uncaught error makes it exit 1.
import {chromium} from "playwright-core"
import {mkdirSync, openSync, writeSync} from "node:fs"
import {basename, resolve} from "node:path"
import {fileURLToPath} from "node:url"

export const base = (process.env.BASE_URL || process.env.BASE || "http://localhost:4003").replace(/\/+$/, "")

// The path of a static file as the page names it, without the digest a
// release adds: a production build serves /fields/currents.png as
// /fields/currents-<md5>.png?vsn=d (mix phx.digest), a development server as
// it is.
export const undigested = url =>
  typeof url === "string" ? url.replace(/-[0-9a-f]{32}(\.[a-z0-9]+)(\?vsn=d)?$/, "$1") : url

// The check's name is its file's: checks/theme.mjs writes to output/theme/.
export const name = basename(process.argv[1] || "check", ".mjs")
const outputRoot = resolve(process.env.BROWSER_OUTPUT || fileURLToPath(new URL("../output/", import.meta.url)))
export const outDir = resolve(outputRoot, name) + "/"
mkdirSync(outDir, {recursive: true})

// Everything the check prints also goes to <outDir>check.log. Writes are
// synchronous, so nothing is lost when the check calls process.exit.
const log = openSync(`${outDir}check.log`, "w")
for (const stream of [process.stdout, process.stderr]) {
  const write = stream.write.bind(stream)
  stream.write = (chunk, ...rest) => {
    try { writeSync(log, typeof chunk === "string" ? chunk : Buffer.from(chunk)) } catch (_) {}
    return write(chunk, ...rest)
  }
}

// SwiftShader gives the headless browser a WebGL that MapLibre can draw with,
// on machines without a GPU (CI runners among them).
export const SWIFTSHADER_ARGS = ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"]

// Put in every page, before the page's own scripts (launchBrowser's contexts
// add it to each page they open): the LiveView hook of an element, and the
// MapLibre map MaplibreX keeps on a map element's hook (hook._maplibrex.map).
// Each takes the element or its id.
//   window.__liveHook(el)  the hook; throws, saying what is missing, when the
//                          element is not in the page, no LiveView owns it
//                          (not joined yet, or destroyed: LiveView destroys
//                          the view of a page it is about to reload), or no
//                          hook is mounted on it
//   window.__liveMap(el)   the map; throws as __liveHook does, or when the
//                          hook has no map yet
//   window.__liveMapState(el)  "ready" when the element's LiveView is
//                          connected and its hook has a map, else what is
//                          missing; never throws (waitForMap polls it)
function pageHelpers() {
  const name = target => typeof target === "string" ? `#${target}` : target && target.id ? `#${target.id}` : "the element"
  const hookOf = target => {
    const el = typeof target === "string" ? document.getElementById(target) : target
    if (!el || !el.isConnected) throw new Error(`${name(target)} is not in the page`)
    if (!window.liveSocket) throw new Error(`${name(target)}: no LiveSocket in the page yet`)
    let view = null
    window.liveSocket.owner(el, v => { view = v })
    if (!view) throw new Error(`${name(target)}: no LiveView owns it (not joined yet, or destroyed for a reload)`)
    const hook = view.getHook(el)
    if (!hook) throw new Error(`${name(target)}: no hook mounted on it`)
    return {view, hook}
  }
  window.__liveHook = target => hookOf(target).hook
  window.__liveMap = target => {
    const map = hookOf(target).hook._maplibrex?.map
    if (!map) throw new Error(`${name(target)}: its hook has no MapLibre map yet`)
    return map
  }
  window.__liveMapState = target => {
    try {
      const {view, hook} = hookOf(target)
      if (!view.isConnected()) return `${name(target)}: its LiveView is not connected`
      return hook._maplibrex?.map ? "ready" : `${name(target)}: its hook has no MapLibre map yet`
    } catch (e) {
      return e.message
    }
  }
}

// CPU_THROTTLE and NET_LATENCY, put on a page before it loads anything.
const cpuThrottle = Number(process.env.CPU_THROTTLE || 1)
const netLatency = Number(process.env.NET_LATENCY || 0)
async function slowDown(context, page) {
  if (cpuThrottle <= 1 && netLatency <= 0) return
  const cdp = await context.newCDPSession(page)
  if (cpuThrottle > 1) await cdp.send("Emulation.setCPUThrottlingRate", {rate: cpuThrottle})
  if (netLatency > 0) {
    await cdp.send("Network.enable")
    await cdp.send("Network.emulateNetworkConditions", {offline: false, latency: netLatency, downloadThroughput: -1, uploadThroughput: -1})
  }
}

let launched = null
export async function launchBrowser(options = {}) {
  launched = await chromium.launch({...options, args: [...SWIFTSHADER_ARGS, ...(options.args || [])]})
  if (cpuThrottle > 1 || netLatency > 0) console.log(`pages slowed down: CPU ${cpuThrottle} times, ${netLatency} ms added to each request`)
  // Every context the checks open (browser.newPage opens one too) gives its
  // pages the helpers above, and the slowing down asked for.
  const newContext = launched.newContext.bind(launched)
  launched.newContext = async (...args) => {
    const context = await newContext(...args)
    await context.addInitScript(pageHelpers)
    const newPage = context.newPage.bind(context)
    context.newPage = async (...args) => {
      const page = await newPage(...args)
      await slowDown(context, page)
      return page
    }
    return context
  }
  return launched
}

export const wait = ms => new Promise(r => setTimeout(r, ms))
export const expect = (cond, msg) => { if (!cond) throw new Error(msg) }
export const json = value => JSON.stringify(value)
const firstLine = e => String((e && e.message) || e).split("\n")[0]

// Waits until map element `id` can be read and driven: its LiveView has
// joined and is connected, and its hook has the MapLibre map. A page shows
// its map's canvas once the hook has mounted, but on a slow machine LiveView
// can lose the page's view after that (a join that times out while the page
// is busy drawing makes it destroy the view and reload the page), and a live
// navigation replaces the view: a check calls this after it navigates and
// before it looks the hook up. It polls from Node, so it outlasts a reload,
// and throws after `timeout` ms with what was still missing.
export async function waitForMap(page, id, {timeout = 60000} = {}) {
  const end = Date.now() + timeout
  for (;;) {
    const state = await page.evaluate(id => window.__liveMapState(id), id).catch(e => firstLine(e))
    if (state === "ready") return
    if (Date.now() > end) throw new Error(`#${id}: no map to read after ${timeout / 1000} s: ${state}`)
    await wait(250)
  }
}

let passed = 0, failures = 0
export const pass = label => { passed++; console.log(`ok   ${label}`) }
export const fail = (label, detail = "") => { failures++; console.log(`FAIL ${label}${detail ? `: ${detail}` : ""}`) }
export const check = (ok, label, detail = "") => {
  if (ok) pass(`${label}${detail ? `: ${detail}` : ""}`)
  else fail(label, detail)
}

// Runs one step; a throw is its FAIL line. A Playwright timeout says what it
// waited for in its call log, printed under it (its first 20 lines: a click's
// is about 10).
export async function step(label, fn) {
  if (process.env.LIVE) console.log(`  -> ${label}`)
  try {
    await fn()
    pass(label)
  } catch (e) {
    const lines = String((e && e.message) || e).split("\n")
    fail(label, lines[0])
    if (lines.some(l => l.includes("Call log"))) for (const l of lines.slice(1, 21)) console.log(`       ${l.trim()}`)
  }
}

// Runs the named checks of `checks` ({name: async () => ...}) in order: all of
// them, or those given on the command line. One that throws outside a step is
// a FAIL line, and the next one still runs, after the browser contexts the
// failed one left open are closed: a page still drawing there would slow the
// pages after it.
export async function runChecks(checks, only = process.argv.slice(2)) {
  for (const unknown of only.filter(n => !(n in checks))) fail(`${unknown}: no such check`, `known: ${Object.keys(checks).join(", ")}`)
  for (const [checkName, fn] of Object.entries(checks)) {
    if (only.length && !only.includes(checkName)) continue
    const before = new Set(launched ? launched.contexts() : [])
    try {
      await fn()
    } catch (e) {
      fail(checkName, firstLine(e))
      for (const context of launched ? launched.contexts() : []) {
        if (!before.has(context)) await context.close().catch(() => {})
      }
    }
  }
}

// Closes the browser, prints the count and exits: 1 when a step failed or
// none ran.
export async function finish(browser) {
  if (browser) await browser.close().catch(() => {})
  if (passed + failures === 0) fail(name, "no step ran")
  console.log(failures ? `${name}: ${failures} failing, ${passed} ok` : `${name}: all ${passed} passed`)
  process.exit(failures ? 1 : 0)
}

process.on("uncaughtException", e => { fail(`${name}: uncaught error`, firstLine(e)); process.exit(1) })
process.on("unhandledRejection", e => { fail(`${name}: unhandled rejection`, firstLine(e)); process.exit(1) })
