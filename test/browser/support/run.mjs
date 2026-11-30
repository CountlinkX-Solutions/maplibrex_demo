// Runs browser checks, one after the other: the ones named, or every file in
// test/browser/checks/.
//
//   node support/run.mjs [check ...]           against the demo at BASE_URL
//                                              (default http://localhost:4003)
//   node support/run.mjs --serve [check ...]   starts the demo on a free port
//                                              first and stops it afterwards
//   node support/run.mjs --list                prints the checks' names
//
// --serve runs `mix phx.server` in the repository with this process's
// environment, so MAPLIBREX_PATH set here builds the demo against that
// checkout. It waits for the page to answer and for the asset watchers' first
// build, and writes the server's output to <BROWSER_OUTPUT>/server.log.
//   SERVE_TIMEOUT  seconds to wait for the server to answer (default 600:
//                  enough to compile the demo the first time)
//
// Exits 1 when a check fails, 2 when an argument is wrong.
import {spawn} from "node:child_process"
import {createWriteStream, mkdirSync, readdirSync} from "node:fs"
import {createServer} from "node:net"
import {resolve} from "node:path"
import {fileURLToPath} from "node:url"

const here = fileURLToPath(new URL(".", import.meta.url))
const checksDir = resolve(here, "../checks")
const appDir = resolve(here, "../../..")
const outputRoot = resolve(process.env.BROWSER_OUTPUT || resolve(here, "../output"))
const wait = ms => new Promise(r => setTimeout(r, ms))

const available = readdirSync(checksDir).filter(f => f.endsWith(".mjs")).map(f => f.slice(0, -4)).sort()
const args = process.argv.slice(2)
const flags = args.filter(a => a.startsWith("--"))
const names = args.filter(a => !a.startsWith("--"))

for (const flag of flags) {
  if (!["--serve", "--list"].includes(flag)) {
    console.error(`unknown option ${flag}`)
    process.exit(2)
  }
}
if (flags.includes("--list")) {
  console.log(available.join("\n"))
  process.exit(0)
}
const unknown = names.filter(n => !available.includes(n))
if (unknown.length) {
  console.error(`no such check: ${unknown.join(", ")}\nchecks: ${available.join(", ")}`)
  process.exit(2)
}
const selected = names.length ? names : available

let server = null

async function freePort() {
  const probe = createServer()
  await new Promise((ok, ko) => probe.once("error", ko).listen(0, "127.0.0.1", ok))
  const {port} = probe.address()
  await new Promise(ok => probe.close(ok))
  return port
}

// Starts `mix phx.server` in a process group of its own, so that stopping it
// also stops the esbuild and Tailwind watchers it starts.
async function startServer() {
  const port = await freePort()
  mkdirSync(outputRoot, {recursive: true})
  const logPath = resolve(outputRoot, "server.log")
  const log = createWriteStream(logPath)
  const child = spawn("mix", ["phx.server"], {
    cwd: appDir,
    env: {...process.env, PORT: String(port)},
    detached: true,
    stdio: ["ignore", "pipe", "pipe"]
  })
  // In development the watchers rebuild app.js and app.css when the server
  // starts, and live reload reloads any page open at that moment: the checks
  // start after both have printed that they are done.
  const built = {esbuild: false, tailwind: false}
  let tail = ""
  const watch = chunk => {
    log.write(chunk)
    // Without colours: Tailwind colours its output on CI runners.
    tail = (tail + chunk).replace(/\x1b\[[0-9;]*m/g, "").slice(-4000)
    if (/build finished/.test(tail)) built.esbuild = true
    if (/Done in [\d.]+\s*m?s/.test(tail)) built.tailwind = true
  }
  child.stdout.on("data", watch)
  child.stderr.on("data", watch)
  let exited = null
  child.on("exit", (code, signal) => { exited = signal || code })
  server = {child, log, port}
  const url = `http://127.0.0.1:${port}`
  console.log(`starting the demo on ${url} (MAPLIBREX_PATH ${process.env.MAPLIBREX_PATH || "unset: the Hex release"}); its output goes to ${logPath}`)

  const t0 = Date.now()
  const timeout = Number(process.env.SERVE_TIMEOUT || 600) * 1000
  for (;;) {
    if (exited !== null) throw new Error(`the server stopped (${exited}) before it answered; see ${logPath}`)
    if (Date.now() - t0 > timeout) throw new Error(`the server did not answer within ${timeout / 1000} s; see ${logPath}`)
    const ok = await fetch(url + "/", {signal: AbortSignal.timeout(5000)}).then(r => r.ok, () => false)
    if (ok) break
    await wait(500)
  }
  const t1 = Date.now()
  while (!(built.esbuild && built.tailwind) && Date.now() - t1 < 120000 && exited === null) await wait(250)
  if (!(built.esbuild && built.tailwind)) console.log(`the watchers did not report their first build (${JSON.stringify(built)}); going on`)
  await wait(1000)
  console.log(`the demo answers after ${Math.round((Date.now() - t0) / 1000)} s`)
  return url
}

async function stopServer() {
  if (!server) return
  const {child, log} = server
  server = null
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise(ok => child.once("exit", ok))
    const kill = signal => { try { process.kill(-child.pid, signal) } catch (_) {} }
    kill("SIGTERM")
    if (await Promise.race([stopped.then(() => true), wait(15000).then(() => false)]) === false) {
      kill("SIGKILL")
      await stopped
    }
  }
  await new Promise(ok => log.end(ok))
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, async () => {
    await stopServer()
    process.exit(130)
  })
}

const runCheck = (name, env) => new Promise(ok => {
  const child = spawn(process.execPath, [resolve(checksDir, `${name}.mjs`)], {stdio: "inherit", env})
  child.on("exit", code => ok(code === null ? 1 : code))
  child.on("error", e => { console.error(e.message); ok(1) })
})

let exitCode = 0
try {
  const env = {...process.env}
  if (flags.includes("--serve")) env.BASE_URL = await startServer()
  const results = []
  for (const name of selected) {
    console.log(`\n== ${name}`)
    const t0 = Date.now()
    const code = await runCheck(name, env)
    results.push({name, code, secs: Math.round((Date.now() - t0) / 1000)})
  }
  console.log("\n== summary")
  for (const r of results) console.log(`${r.code === 0 ? "ok  " : "FAIL"} ${r.name} (${r.secs} s${r.code === 0 ? "" : `, exit ${r.code}`})`)
  if (results.some(r => r.code !== 0)) exitCode = 1
} catch (e) {
  console.error(e.message)
  exitCode = 1
} finally {
  await stopServer()
}
process.exit(exitCode)
