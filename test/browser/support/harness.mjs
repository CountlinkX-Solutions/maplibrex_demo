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
//
// A check exits 0 only when at least one step ran and none failed; any FAIL
// line, an unknown check name or an uncaught error makes it exit 1.
import {chromium} from "playwright-core"
import {mkdirSync, openSync, writeSync} from "node:fs"
import {basename, resolve} from "node:path"
import {fileURLToPath} from "node:url"

export const base = (process.env.BASE_URL || process.env.BASE || "http://localhost:4003").replace(/\/+$/, "")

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

let launched = null
export async function launchBrowser(options = {}) {
  launched = await chromium.launch({...options, args: [...SWIFTSHADER_ARGS, ...(options.args || [])]})
  return launched
}

export const wait = ms => new Promise(r => setTimeout(r, ms))
export const expect = (cond, msg) => { if (!cond) throw new Error(msg) }
export const json = value => JSON.stringify(value)
const firstLine = e => String((e && e.message) || e).split("\n")[0]

let passed = 0, failures = 0
export const pass = label => { passed++; console.log(`ok   ${label}`) }
export const fail = (label, detail = "") => { failures++; console.log(`FAIL ${label}${detail ? `: ${detail}` : ""}`) }
export const check = (ok, label, detail = "") => {
  if (ok) pass(`${label}${detail ? `: ${detail}` : ""}`)
  else fail(label, detail)
}

// Runs one step; a throw is its FAIL line. A Playwright timeout says what it
// waited for in its call log, printed under it.
export async function step(label, fn) {
  if (process.env.LIVE) console.log(`  -> ${label}`)
  try {
    await fn()
    pass(label)
  } catch (e) {
    const lines = String((e && e.message) || e).split("\n")
    fail(label, lines[0])
    if (lines.some(l => l.includes("Call log"))) for (const l of lines.slice(1, 8)) console.log(`       ${l.trim()}`)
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
