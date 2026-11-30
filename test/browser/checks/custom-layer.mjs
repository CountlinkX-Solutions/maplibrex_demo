// Checks, in a real browser, the unreleased MaplibreX change to
// <.custom_layer> (#34: it follows its attributes after mount; #27: it goes
// back to its place after a style change; #78, #81: with terrain on too, and
// the map's repaint shared) on the demo's custom_layer and terrain examples,
// by reading the MapLibre map and the pixels it draws, not only the assigns:
//   node test/browser/checks/custom-layer.mjs [check ...]
//   BASE_URL=http://localhost:4010 node test/browser/checks/custom-layer.mjs   (another server)
// Prints ok/FAIL lines, the pixel counts behind them, and the console errors
// and warnings of each page (OpenFreeMap's own style warnings and
// SwiftShader's performance warnings left out, and counted), takes
// screenshots into test/browser/output/custom-layer/, and exits non-zero
// when a check fails. Steps marked (probe) drive a library hook directly,
// where no example renders the case: they edit the layer element's
// data-config and call its hook's updated(), mount CustomLayerHook on an
// element of their own, or dispatch the window event a server push arrives as.
// A probe gives its layer shaders of its own: the layer has no presets since
// MaplibreX 0.4.0 (#87).
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

const note = text => console.log(`     ${text}`)

// OpenFreeMap's styles warn about these on every load; they are not ours.
const BASEMAP_NOISE = [/Expected value to be of type number, but found null instead/, /^Image ".*" could not be loaded/,
  // SwiftShader's WebGL, in the headless browser.
  /^performance warning: READ-usage buffer was written/, /GPU stall due to ReadPixels/, /^\[\.WebGL-.*\]/]

// In every page: reads the map's drawing buffer right after MapLibre has
// drawn a frame (in its "render" event, before the frame is shown), and
// counts the pixels of one colour of particle. `moved` is how many pixels
// changed class since the frame read before.
const pixelHelpers = () => {
  const kinds = {
    // [0.2, 0.6, 0.9] over a dark basemap
    blue: (r, g, b) => b > 110 && b - r > 60 && g - r > 20,
    // The same at opacity 0.2: too faint for `blue`, still tinted
    faintblue: (r, g, b) => b < 110 && b - r > 25 && g - r > 10,
    // [0.3, 0.85, 0.45]
    green: (r, g, b) => g > 110 && g - r > 50 && g - b > 40,
    // [1, 0, 1], for a probe layer over any basemap
    magenta: (r, g, b) => r > 150 && b > 150 && g < 110 && r - g > 80 && b - g > 80
  }
  window.__frame = (map, kind = "blue") => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("no frame in 15 s")), 15000)
    map.once("render", () => {
      clearTimeout(timer)
      const gl = map.painter.context.gl
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight
      const bound = gl.getParameter(gl.FRAMEBUFFER_BINDING)
      if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      const px = new Uint8Array(w * h * 4)
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px)
      if (bound) gl.bindFramebuffer(gl.FRAMEBUFFER, bound)
      const test = kinds[kind]
      const mask = new Uint8Array(w * h)
      let count = 0, drawn = 0
      const sum = [0, 0, 0]
      for (let i = 0, j = 0; i < px.length; i += 4, j++) {
        const r = px[i], g = px[i + 1], b = px[i + 2]
        if (r + g + b > 30) drawn++
        if (test(r, g, b)) { mask[j] = 1; count++; sum[0] += r; sum[1] += g; sum[2] += b }
      }
      const previous = window.__lastMask
      let moved = null
      if (previous && previous.length === mask.length) {
        moved = 0
        for (let j = 0; j < mask.length; j++) if (mask[j] !== previous[j]) moved++
      }
      window.__lastMask = mask
      resolve({count, mean: count ? sum.map(s => Math.round(s / count)) : null, moved, drawn, size: [w, h]})
    })
    map.triggerRepaint()
  })
  // The first frame drawn after element `el`'s data-config changes: LiveView
  // calls the hook's updated() in the task that patches the attribute, so
  // that frame is the first one drawn after the layer got its new config.
  window.__afterConfig = (map, el, kind) => new Promise((resolve, reject) => {
    const before = el.dataset.config
    const timer = setTimeout(() => { observer.disconnect(); reject(new Error("data-config did not change in 10 s")) }, 10000)
    const observer = new MutationObserver(() => {
      if (el.dataset.config === before) return
      observer.disconnect()
      clearTimeout(timer)
      window.__frame(map, kind).then(resolve, reject)
    })
    observer.observe(el, {attributes: true, attributeFilter: ["data-config"]})
  })
}

async function open(path, mapId, contextOptions = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, ...contextOptions})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = [], warnings = [], noise = {}, received = []
  page.on("console", m => {
    const text = m.text()
    const re = BASEMAP_NOISE.find(re => re.test(text))
    if (re) { noise[re.source] = (noise[re.source] || 0) + 1; return }
    if (m.type() === "error") errors.push(`console: ${text}`)
    if (m.type() === "warning") warnings.push(`warning: ${text}`)
  })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  page.on("requestfailed", r => { if (!/openfreemap|mapterhorn/.test(r.url())) errors.push(`requestfailed: ${r.url()}`) })
  if (process.env.LIVE) {
    page.on("console", m => { if (["error", "warning"].includes(m.type()) && !BASEMAP_NOISE.some(re => re.test(m.text()))) console.log(`  !! ${m.type()}: ${m.text().split("\n")[0].slice(0, 200)}`) })
  }
  // Every update_uniforms_ event the server pushes, with its payload.
  page.on("websocket", ws => ws.on("framereceived", f => {
    if (typeof f.payload === "string" && f.payload.includes("update_uniforms_")) received.push(f.payload)
  }))
  await page.addInitScript(pixelHelpers)
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 30000})
  await waitForMap(page, mapId)
  await settle(page, mapId)
  return {page, context, errors, warnings, noise, received}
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
  while (Date.now() < end) { if (await test().catch(() => false)) return; await wait(150) }
  throw new Error(`${what}: not after ${timeout} ms`)
}

const slide = (page, selector, value) =>
  page.$eval(selector, (el, value) => { el.value = value; el.dispatchEvent(new Event("input", {bubbles: true})) }, String(value))

function report(name, {errors, warnings, noise}) {
  console.log(`     ${name}: ${errors.length} console error(s), ${warnings.length} warning(s)`)
  for (const e of [...errors, ...warnings]) console.log(`       ${e.slice(0, 300)}`)
  const left = Object.entries(noise).map(([re, n]) => `${n} x /${re}/`)
  if (left.length) console.log(`       left out: ${left.join(", ")}`)
}

const checks = {}

// Shaders for the probes: points that stay where MaplibreX puts them (they
// read no u_time), in u_color at u_opacity, u_point_size across.
const STILL_SHADERS = {
  vertexShader: `attribute vec2 a_position;
uniform mat4 u_matrix;
uniform float u_point_size;
void main() {
  gl_Position = u_matrix * vec4(a_position, 0.0, 1.0);
  gl_PointSize = u_point_size;
}`,
  fragmentShader: `precision mediump float;
uniform vec3 u_color;
uniform float u_opacity;
void main() {
  float alpha = 1.0 - smoothstep(0.3, 0.5, length(gl_PointCoord - vec2(0.5)));
  gl_FragColor = vec4(u_color, alpha * u_opacity);
}`
}

// ---------------------------------------------------------------------------
const MAP = "example-custom-layer-map", LAYER = "example-custom-layer"

const frame = (page, kind = "blue", mapId = MAP) => mapEval(page, mapId, "return window.__frame(map, arg)", kind)
const order = (page, mapId = MAP) => mapEval(page, mapId, "return map.getLayersOrder()")
// Where the layer stands: its index, the layer above it, and the count.
const place = async (page, id = LAYER, mapId = MAP) => {
  const layers = await order(page, mapId)
  const i = layers.indexOf(id)
  return {index: i, above: i < 0 ? undefined : (layers[i + 1] ?? null), of: layers.length}
}
const config = page => page.$eval(`#${LAYER}`, el => JSON.parse(el.dataset.config))
// The first frame after the layer's data-config changes, and what `action` changes.
const afterConfig = async (page, kind, action) => {
  const pending = page.evaluate(([mapId, id, kind]) =>
    window.__afterConfig(window.__liveMap(mapId), document.getElementById(id), kind), [MAP, LAYER, kind])
  await wait(50)
  await action()
  return pending
}
// Edits the layer's data-config as a new render would and calls its hook's updated() (probe).
const probeConfig = (page, edit) => hookEval(page, LAYER, MAP, `
  const config = JSON.parse(hook.el.dataset.config)
  const next = (${edit})(config)
  hook.el.dataset.config = JSON.stringify(next)
  hook.updated()
  return next`)
const resources = page => hookEval(page, LAYER, MAP, `
  const layer = hook._maplibrex_custom_layer.layer
  const r = layer && layer.resources
  window.__kept = window.__kept || []
  if (r) window.__kept.push({...r, layerObject: layer})
  return {layer: !!layer, resources: !!r, kept: window.__kept.length - 1, implementation: map.getLayer("${LAYER}") ? map.getLayer("${LAYER}").implementation === layer : null}`)
// Whether the program and buffer kept as number `n` still exist in the map's context.
const alive = (page, n) => mapEval(page, MAP, `
  const r = window.__kept[arg]; const gl = map.painter.context.gl
  return {program: gl.isProgram(r.program.program), buffer: gl.isBuffer(r.buffer)}`, n)

checks.example = async () => {
  const p = await open("/components/custom_layer", MAP)
  const {page} = p
  let top

  await step("mount: the component comes before its map in the page, and its layer is on the map, on top", async () => {
    const ids = await page.$$eval('[phx-hook="CustomLayerHook"], [phx-hook="MapHook"]', els => els.map(e => e.id))
    expect(json(ids) === json([LAYER, MAP]), `document order ${json(ids)}`)
    const where = await place(page)
    expect(where.index === where.of - 1, `layer at ${json(where)}`)
    const type = await mapEval(page, MAP, `return map.getLayer("${LAYER}").type`)
    expect(type === "custom", type)
    note(`layer ${where.index + 1} of ${where.of}, type ${type}`)
  })
  await step("mount: the particles are drawn, and move from frame to frame (u_time): map.repaint is on", async () => {
    await frame(page)
    await wait(300)
    top = await frame(page)
    const repaint = await mapEval(page, MAP, "return map.repaint")
    note(`blue pixels ${top.count}, mean ${json(top.mean)}, changed since 300 ms before ${top.moved}, canvas ${json(top.size)}, repaint ${repaint}`)
    expect(top.count > 200, `only ${top.count} blue pixels`)
    expect(top.moved > 50, `the particles did not move: ${top.moved}`)
    expect(repaint === true, `repaint ${repaint}`)
  })
  await page.screenshot({path: `${outDir}example-mount.png`})

  await step("uniforms: u_color green from its button is drawn from the first frame after data-config changes", async () => {
    const first = await afterConfig(page, "green", () => page.click("#example-custom-layer-color-green"))
    const blue = await frame(page, "blue")
    note(`first frame after the patch: green ${first.count} (mean ${json(first.mean)}), blue ${blue.count}`)
    expect(first.count > 200, `green ${first.count}`)
    expect(blue.count < top.count / 10, `still ${blue.count} blue pixels`)
    expect(json((await config(page)).uniforms.u_color) === json([0.3, 0.85, 0.45]), "data-config")
  })
  await page.screenshot({path: `${outDir}example-green.png`})
  await step("uniforms: blue again from its button", async () => {
    const first = await afterConfig(page, "blue", () => page.click("#example-custom-layer-color-blue"))
    note(`first frame: blue ${first.count}`)
    expect(first.count > 200, `blue ${first.count}`)
  })

  await step("uniforms: point_size 8 from its slider draws larger particles, 3 smaller again", async () => {
    const big = await afterConfig(page, "blue", () => slide(page, "#example-custom-layer-options input[name=point_size]", 8))
    await wait(300)
    const small = await afterConfig(page, "blue", () => slide(page, "#example-custom-layer-options input[name=point_size]", 3))
    note(`blue pixels at point_size 3: ${top.count}, 8: ${big.count}, 3 again: ${small.count}`)
    expect(big.count > top.count * 2.5, `${top.count} -> ${big.count}`)
    expect(small.count < big.count / 2.5, `${big.count} -> ${small.count}`)
  })

  await step("push: the opacity slider pushes u_opacity alone, merged over the uniforms; data-config stays", async () => {
    const attr = (await config(page)).uniforms
    const pushes = p.received.length
    await slide(page, "#example-custom-layer-options input[name=opacity]", 0.2)
    await until("push received", async () => p.received.length > pushes)
    await wait(300)
    const dim = await frame(page)
    const faint = await frame(page, "faintblue")
    const now = await hookEval(page, LAYER, MAP, "return hook._maplibrex_custom_layer.uniforms")
    const pushed = p.received.slice(pushes).map(f => f.match(/"update_uniforms_[^"]+",\{[^}]*\}\}/)?.[0])
    note(`pushed ${json(pushed)}`)
    note(`hook uniforms ${json(Object.keys(now))}, u_opacity ${now.u_opacity}, u_color ${json(now.u_color)}; data-config u_opacity ${attr.u_opacity}`)
    note(`blue pixels at opacity 0.8: ${top.count}, mean ${json(top.mean)}; at 0.2: ${dim.count} blue, ${faint.count} faint blue, mean ${json(faint.mean)}`)
    expect(now.u_opacity === 0.2, `u_opacity ${now.u_opacity}`)
    for (const key of ["u_time", "u_color", "u_speed", "u_point_size"]) expect(key in now, `${key} lost by the push`)
    expect(json((await config(page)).uniforms) === json(attr), "data-config changed")
    expect(dim.count < top.count / 10 && faint.count > top.count / 2, "the particles are not fainter, or gone")
  })
  await page.screenshot({path: `${outDir}example-opacity-0.2.png`})
  await step("push: the next uniforms attribute (a colour) carries the pushed opacity: still faint", async () => {
    const green = await afterConfig(page, "green", () => page.click("#example-custom-layer-color-green"))
    const attr = (await config(page)).uniforms
    note(`data-config u_opacity ${attr.u_opacity}; first frame: ${green.count} green pixels (too faint to count as green)`)
    expect(attr.u_opacity === 0.2 && green.count < 50, `u_opacity ${attr.u_opacity}, green ${green.count}`)
  })
  await step("push: opacity 0.8 pushed, then a colour renders it into the attribute: bright again", async () => {
    await afterConfig(page, "blue", () => page.click("#example-custom-layer-color-blue"))
    await slide(page, "#example-custom-layer-options input[name=opacity]", 0.8)
    await wait(1000)
    const pushedBack = await frame(page)
    await afterConfig(page, "green", () => page.click("#example-custom-layer-color-green"))
    await afterConfig(page, "blue", () => page.click("#example-custom-layer-color-blue"))
    await wait(300)
    const back = await frame(page)
    const attr = (await config(page)).uniforms
    note(`pushed 0.8: blue ${pushedBack.count}; rendered: data-config u_opacity ${attr.u_opacity}, blue ${back.count}, mean ${json(back.mean)}`)
    expect(pushedBack.count > top.count / 2 && back.count > top.count / 2 && attr.u_opacity === 0.8, "not bright again")
  })
  await step("push (probe): a push without uniforms is ignored; one with a list warns and changes nothing", async () => {
    const before = await hookEval(page, LAYER, MAP, "return hook._maplibrex_custom_layer.uniforms")
    const warned = p.warnings.length
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("phx:update_uniforms_example-custom-layer", {detail: {}})))
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("phx:update_uniforms_example-custom-layer", {detail: {uniforms: [1, 2]}})))
    await wait(300)
    const after = await hookEval(page, LAYER, MAP, "return hook._maplibrex_custom_layer.uniforms")
    const added = p.warnings.slice(warned)
    note(`warnings: ${json(added.map(w => w.slice(0, 120)))}`)
    expect(json(after) === json(before), "uniforms changed")
    expect(added.length === 1 && /needs a map of uniforms/.test(added[0]), json(added))
    p.warnings.splice(warned, 1)
  })

  await step("uniforms (probe): without u_time the animation stops (repaint off, still frames); with it, it moves again", async () => {
    await probeConfig(page, "c => { const u = {...c.uniforms}; delete u.u_time; return {...c, uniforms: u} }")
    await wait(500)
    const repaintOff = await mapEval(page, MAP, "return map.repaint")
    await frame(page)
    await wait(400)
    const still = await frame(page)
    await probeConfig(page, "c => ({...c, uniforms: {...c.uniforms, u_time: 0}})")
    await wait(500)
    const repaintOn = await mapEval(page, MAP, "return map.repaint")
    await frame(page)
    await wait(400)
    const moving = await frame(page)
    note(`without u_time: repaint ${repaintOff}, ${still.count} blue, changed ${still.moved}; with it: repaint ${repaintOn}, changed ${moving.moved}`)
    expect(repaintOff === false && still.moved === 0 && still.count > 200, "did not stop")
    expect(repaintOn === true && moving.moved > 50, "did not start again")
  })

  let underWater
  await step("before_id \"water\" from its button moves the layer under the water: the particles at sea are covered", async () => {
    const first = await afterConfig(page, "blue", () => page.click("#example-custom-layer-before-id-water"))
    await wait(300)
    underWater = await frame(page)
    const where = await place(page)
    note(`layer ${where.index + 1} of ${where.of}, under ${where.above}; blue ${top.count} on top -> ${underWater.count} under the water (first frame ${first.count})`)
    expect(where.above === "water", json(where))
    expect(underWater.count < top.count * 0.6, `${top.count} -> ${underWater.count}`)
  })
  await page.screenshot({path: `${outDir}example-under-water.png`})

  // The config the server rendered, to put back after the probes.
  const keepConfig = () => page.evaluate(id => { window.__realConfig = document.getElementById(id).dataset.config }, LAYER)
  await step("shaders (probe): new shaders replace the layer in its place; the old program and buffer are deleted", async () => {
    await keepConfig()
    const old = await resources(page)
    await probeConfig(page, `c => ({...c, ...${json(STILL_SHADERS)}})`)
    await until("replaced", async () => (await mapEval(page, MAP, `return !!map.getLayer("${LAYER}") && map.getLayer("${LAYER}").implementation !== window.__kept[arg].layerObject`, old.kept)))
    await wait(500)
    const now = await resources(page)
    const where = await place(page)
    const oldAlive = await alive(page, old.kept)
    const newAlive = await alive(page, now.kept)
    await frame(page)
    await wait(400)
    const drawn = await frame(page)
    note(`under ${where.above}; old program/buffer ${json(oldAlive)}, new ${json(newAlive)}; blue ${drawn.count}, changed ${drawn.moved} (the new shaders do not read u_time)`)
    expect(where.above === "water", json(where))
    expect(!oldAlive.program && !oldAlive.buffer, `old ${json(oldAlive)}`)
    expect(newAlive.program && newAlive.buffer, `new ${json(newAlive)}`)
    expect(drawn.count > 50 && drawn.moved === 0, json(drawn))
  })
  await step("shaders (probe): shaders it cannot use (no fragment shader) are logged and leave the layer as it is", async () => {
    const before = await resources(page)
    const errorsBefore = p.errors.length
    await probeConfig(page, "c => { const n = {...c}; delete n.fragmentShader; return n }")
    await wait(500)
    const after = await resources(page)
    const logged = p.errors.slice(errorsBefore)
    note(`logged: ${json(logged.map(e => e.slice(0, 120)))}`)
    expect(logged.length === 1 && /Cannot use the shaders/.test(logged[0]), json(logged))
    expect(after.implementation === true && (await alive(page, before.kept)).program, "the layer changed")
    p.errors.splice(errorsBefore, 1)
  })
  await step("shaders (probe): its own shaders back: replaced again, under the water, moving", async () => {
    const real = await page.evaluate(() => window.__realConfig)
    await hookEval(page, LAYER, MAP, "hook.el.dataset.config = arg; hook.updated(); return true", real)
    await wait(800)
    const where = await place(page)
    await frame(page)
    await wait(400)
    const moving = await frame(page)
    note(`under ${where.above}; changed ${moving.moved}`)
    expect(where.above === "water" && moving.moved > 20, json({where, moving}))
  })

  await step("before_id nil from its button puts the layer back on top", async () => {
    await afterConfig(page, "blue", () => page.click("#example-custom-layer-before-id-nil"))
    await wait(300)
    const back = await frame(page)
    const where = await place(page)
    note(`layer ${where.index + 1} of ${where.of}; blue ${back.count}`)
    expect(where.index === where.of - 1, json(where))
    expect(back.count > underWater.count * 1.4, `${underWater.count} -> ${back.count}`)
  })

  const zoom = async z => { await mapEval(page, MAP, "map.jumpTo({zoom: arg}); return true", z); await wait(1200) }
  await step("min_zoom 2 from its button hides the layer at zoom 1.6, shows it at 2.5", async () => {
    await page.click("#example-custom-layer-min-zoom-2")
    await until("minzoom 2", async () => (await mapEval(page, MAP, `return map.getLayer("${LAYER}").minzoom`)) === 2)
    await wait(300)
    const hidden = await frame(page)
    await zoom(2.5)
    const shown = await frame(page)
    note(`zoom 1.6: ${hidden.count} blue; zoom 2.5: ${shown.count}`)
    expect(hidden.count === 0 && shown.count > 100, json({hidden: hidden.count, shown: shown.count}))
  })
  await step("min_zoom nil adds the layer again without the bound: drawn at zoom 1.6, on top", async () => {
    await zoom(1.6)
    const old = await resources(page)
    await page.click("#example-custom-layer-min-zoom-nil")
    await until("no minzoom", async () => !(await mapEval(page, MAP, `return map.getLayer("${LAYER}").minzoom`)))
    await wait(500)
    const now = await resources(page)
    const shown = await frame(page)
    const where = await place(page)
    const oldAlive = await alive(page, old.kept)
    note(`minzoom ${await mapEval(page, MAP, `return map.getLayer("${LAYER}").minzoom`)}; blue ${shown.count}; layer ${where.index + 1} of ${where.of}; program of the earlier add ${json(oldAlive)}, new ${json(await alive(page, now.kept))}`)
    expect(shown.count > 200 && where.index === where.of - 1, json({shown: shown.count, where}))
  })
  await step("max_zoom 3 from its button: drawn at zoom 1.6, hidden at 3.5; nil draws it at 3.5", async () => {
    await page.click("#example-custom-layer-max-zoom-3")
    await until("maxzoom 3", async () => (await mapEval(page, MAP, `return map.getLayer("${LAYER}").maxzoom`)) === 3)
    await wait(300)
    const shown = await frame(page)
    await zoom(3.5)
    const hidden = await frame(page)
    await page.click("#example-custom-layer-max-zoom-nil")
    await until("no maxzoom", async () => (await mapEval(page, MAP, `return map.getLayer("${LAYER}").maxzoom`)) !== 3)
    await wait(500)
    const again = await frame(page)
    note(`zoom 1.6: ${shown.count}; zoom 3.5: ${hidden.count}; without max_zoom at 3.5: ${again.count}`)
    expect(shown.count > 200 && hidden.count === 0 && again.count > 30, json({shown: shown.count, hidden: hidden.count, again: again.count}))
    await zoom(1.6)
  })

  // Style changes ------------------------------------------------------------
  const basemap = async name => {
    const style = await mapEval(page, MAP, "window.__style = map.style; return true")
    await page.click(`#example-custom-layer-basemap-${name}`)
    // A layer only that basemap has.
    const marker = {dark: "landcover_glacier", fiord: "park"}[name]
    await until(`basemap ${name}`, async () => (await order(page)).includes(marker), 30000)
    await settle(page, MAP)
    return {rebuilt: await mapEval(page, MAP, "return map.style !== window.__style"), style}
  }
  await step("style (URL, the basemap button): fiord diffed in, the layer is back on top and drawn above the basemap", async () => {
    const {rebuilt} = await basemap("fiord")
    const where = await place(page)
    const drawn = await frame(page)
    note(`style with "park" (fiord): ${(await order(page)).includes("park")}, rebuilt from scratch: ${rebuilt}; layer ${where.index + 1} of ${where.of}; blue ${drawn.count}, mean ${json(drawn.mean)}`)
    expect(where.index === where.of - 1, json(where))
    expect(drawn.count > top.count * 0.6, `blue ${drawn.count}`)
  })
  await page.screenshot({path: `${outDir}example-fiord.png`})
  await step("style (URL): under the water on fiord, then dark: under the water of the new style", async () => {
    await page.click("#example-custom-layer-before-id-water")
    await until("under water", async () => (await place(page)).above === "water")
    const onFiord = await frame(page)
    await basemap("dark")
    const where = await place(page)
    const drawn = await frame(page)
    note(`fiord: ${onFiord.count} blue under its water; dark: under ${where.above}, ${drawn.count} blue (${underWater.count} before the switches)`)
    await page.click("#example-custom-layer-before-id-nil")
    await until("on top", async () => { const w = await place(page); return w.index === w.of - 1 })
    expect(where.above === "water", json(where))
    expect(drawn.count > 0 && drawn.count < top.count * 0.6, `blue ${drawn.count}`)
  })
  await step("style (probe): a before_id the new style lacks (landcover_glacier) puts it on top with a warning, and under it again on dark", async () => {
    await keepConfig()
    await probeConfig(page, "c => ({...c, beforeId: 'landcover_glacier'})")
    await until("under glacier", async () => (await place(page)).above === "landcover_glacier")
    const warned = p.warnings.length
    await basemap("fiord")
    const onFiord = await place(page)
    const drawn = await frame(page)
    const added = p.warnings.slice(warned)
    await basemap("dark")
    const onDark = await place(page)
    note(`fiord: layer ${onFiord.index + 1} of ${onFiord.of}, ${drawn.count} blue; warnings ${json(added.map(w => w.slice(0, 160)))}; dark: under ${onDark.above}`)
    expect(onFiord.index === onFiord.of - 1 && drawn.count > 100, json(onFiord))
    expect(added.some(w => /landcover_glacier/.test(w)), "no warning naming the layer")
    expect(onDark.above === "landcover_glacier", json(onDark))
    for (const w of added) p.warnings.splice(p.warnings.indexOf(w), 1)
    const real = await page.evaluate(() => window.__realConfig)
    await hookEval(page, LAYER, MAP, "hook.el.dataset.config = arg; hook.updated(); return true", real)
    await until("on top", async () => { const w = await place(page); return w.index === w.of - 1 })
  })
  await step("style (probe, set_style/2's event with a style object): diffed in at once, the layer on top and drawn", async () => {
    await mapEval(page, MAP, `window.__style = map.style; return fetch("https://tiles.openfreemap.org/styles/fiord").then(r => r.json()).then(style => {
      style.layers.find(l => l.id === "background").paint["background-color"] = "#2a2f3a"
      map.getContainer().dispatchEvent(new CustomEvent("maplibrex:set_style", {detail: {style}}))
      return true })`)
    await settle(page, MAP)
    const rebuilt = await mapEval(page, MAP, "return map.style !== window.__style")
    const where = await place(page)
    const drawn = await frame(page)
    note(`rebuilt from scratch: ${rebuilt}; layer ${where.index + 1} of ${where.of}; blue ${drawn.count}`)
    expect(where.index === where.of - 1 && drawn.count > top.count * 0.6, json({where, drawn: drawn.count}))
    await basemap("fiord")
    await basemap("dark")
  })
  await page.screenshot({path: `${outDir}example-after-styles.png`})

  await step("navigation: live-navigating away removes map and layer with no console error", async () => {
    const before = p.errors.length
    await page.click("#nav-scenarios")
    await page.waitForURL(/\/scenarios$/, {timeout: 15000})
    await wait(2500)
    const left = await page.$(`#${MAP}`)
    expect(!left, "the map is still there")
    expect(p.errors.length === before, json(p.errors.slice(before)))
  })
  report("custom_layer example", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// A CustomLayerHook mounted on an element of the probe's own, as LiveView
// would mount it: `el` with a data-config, and handleEvent.
const mountProbe = (page, mapId, cfg) => page.evaluate(([mapId, cfg]) => {
  const el = document.createElement("div")
  el.id = cfg.id
  el.dataset.config = JSON.stringify({mapId, type: "particle_system", ...cfg})
  const ctx = {el, events: {}, handleEvent(event, cb) { this.events[event] = cb }}
  window.liveSocket.hooks.CustomLayerHook.mounted.call(ctx)
  window.__probes = window.__probes || {}
  window.__probes[cfg.id] = ctx
  return true
}, [mapId, cfg])
const probe = (page, id, mapId, body, arg) => page.evaluate(([id, mapId, body, arg]) =>
  new Function("ctx", "map", "arg", body)(window.__probes[id], window.__liveMap(mapId), arg), [id, mapId, body, arg])
const listeners = (page, mapId) => mapEval(page, mapId, `
  const out = {}
  for (const [k, v] of Object.entries(map._listeners || {})) if (v.length) out[k] = v.length
  for (const [k, v] of Object.entries(map._oneTimeListeners || {})) if (v.length) out["once:" + k] = v.length
  return out`)
const MAGENTA = {u_color: [1, 0, 1], u_opacity: 1.0, u_point_size: 6.0}

checks.removal = async () => {
  const p = await open("/components/custom_layer", MAP)
  const {page} = p
  await step("(probe) a second layer mounted with min_zoom 1 and max_zoom 2 has that range at mount, and is drawn", async () => {
    await page.evaluate(() => { window.__baseline = null })
    const baseline = await listeners(page, MAP)
    await page.evaluate(b => { window.__baseline = b }, baseline)
    await mountProbe(page, MAP, {id: "probe-layer", ...STILL_SHADERS, uniforms: MAGENTA, minZoom: 1, maxZoom: 2})
    await until("probe layer on the map", async () => (await order(page)).includes("probe-layer"))
    await wait(500)
    const range = await mapEval(page, MAP, `const l = map.getLayer("probe-layer"); return [l.minzoom, l.maxzoom]`)
    const drawn = await frame(page, "magenta")
    note(`zoom range ${json(range)}; magenta pixels ${drawn.count}, mean ${json(drawn.mean)}`)
    expect(json(range) === json([1, 2]) && drawn.count > 200, json({range, drawn: drawn.count}))
    await mapEval(page, MAP, "map.jumpTo({zoom: 2.2}); return true")
    await wait(1000)
    const hidden = await frame(page, "magenta")
    note(`zoom 2.2 (past max_zoom 2): magenta ${hidden.count}`)
    expect(hidden.count === 0, `magenta ${hidden.count}`)
    await mapEval(page, MAP, "map.jumpTo({zoom: 1.6}); return true")
    await wait(1000)
  })
  await step("(probe) removing it deletes its program and buffer and leaves no map listener behind", async () => {
    const kept = await probe(page, "probe-layer", MAP, `
      const r = ctx._maplibrex_custom_layer.layer.resources
      window.__probeResources = r
      return !!r`)
    const mounted = await listeners(page, MAP)
    await probe(page, "probe-layer", MAP, "window.liveSocket.hooks.CustomLayerHook.destroyed.call(ctx); return true")
    await wait(500)
    const after = await listeners(page, MAP)
    const baseline = await page.evaluate(() => window.__baseline)
    const gone = await mapEval(page, MAP, `const gl = map.painter.context.gl, r = window.__probeResources
      return {layer: !!map.getLayer("probe-layer"), program: gl.isProgram(r.program.program), buffer: gl.isBuffer(r.buffer)}`)
    const drawn = await frame(page, "magenta")
    note(`resources kept ${kept}; after removal ${json(gone)}, magenta ${drawn.count}`)
    note(`listeners before mount ${json(baseline)}`)
    note(`with the layer ${json(mounted)}`)
    note(`after removal ${json(after)}`)
    expect(!gone.layer && !gone.program && !gone.buffer && drawn.count === 0, json(gone))
    expect(json(after) === json(baseline), "listeners differ from before the mount")
  })
  // The last animated layer gone, map.repaint is the page's own value again
  // (#81): false, as the map had it before the example's layer came.
  await step("(probe) the example's own layer removed: gone from the map, program and buffer deleted, map.repaint back to false", async () => {
    await hookEval(page, LAYER, MAP, "window.__own = hook._maplibrex_custom_layer.layer.resources; hook.destroyed(); return true")
    await wait(500)
    const gone = await mapEval(page, MAP, `const gl = map.painter.context.gl, r = window.__own
      return {layer: !!map.getLayer("${LAYER}"), program: gl.isProgram(r.program.program), buffer: gl.isBuffer(r.buffer), repaint: map.repaint}`)
    const drawn = await frame(page)
    note(`${json(gone)}; blue ${drawn.count}`)
    expect(!gone.layer && !gone.program && !gone.buffer && drawn.count === 0, json(gone))
    expect(gone.repaint === false, `repaint ${gone.repaint}`)
  })
  report("removal probes", p)
  await p.context.close()
}

// ---------------------------------------------------------------------------
// A style change with terrain on: the terrain example, whose basemap follows
// the theme, with its <.terrain> on. MapLibre used to rebuild the style from
// scratch on such a switch, with its "Unable to perform style diff" warning;
// since #78 the terrain goes off for the change and the style is diffed in,
// so a custom layer goes back to its place without being added again. A probe
// layer, animated (u_time), stands in for a <.custom_layer> on that map; the
// map is zoomed out to 2 so that its particles, spread over the world, are
// in view.
checks.terrain = async () => {
  const mapId = "example-terrain-map"
  const p = await open("/components/terrain", mapId)
  const {page} = p
  const terrain = () => mapEval(page, mapId, "const t = map.getTerrain(); return t ? t.source : null")
  await until("terrain on", async () => (await terrain()) === "example-terrain-dem", 30000)
  await mapEval(page, mapId, "map.jumpTo({zoom: 2, pitch: 0, bearing: 0}); return true")
  await settle(page, mapId)
  await mountProbe(page, mapId, {id: "probe-terrain-layer", ...STILL_SHADERS, uniforms: {...MAGENTA, u_time: 0}})
  await until("probe layer on the map", async () => (await order(page, mapId)).includes("probe-terrain-layer"))
  await wait(800)
  const own = () => probe(page, "probe-terrain-layer", mapId, `
    const r = ctx._maplibrex_custom_layer.layer.resources
    window.__terrainKept = window.__terrainKept || []
    window.__terrainKept.push(r)
    return window.__terrainKept.length - 1`)
  const aliveAt = n => mapEval(page, mapId, `const gl = map.painter.context.gl, r = window.__terrainKept[arg]
    return {program: gl.isProgram(r.program.program), buffer: gl.isBuffer(r.buffer)}`, n)

  let first
  await step("terrain: the animated probe layer is drawn on top over the terrain map", async () => {
    first = await frame(page, "magenta", mapId)
    const layers = await order(page, mapId)
    note(`terrain ${await terrain()}; layer ${layers.indexOf("probe-terrain-layer") + 1} of ${layers.length}; magenta ${first.count}, repaint ${await mapEval(page, mapId, "return map.repaint")}`)
    expect(layers[layers.length - 1] === "probe-terrain-layer" && first.count > 100, json({count: first.count}))
  })
  await page.screenshot({path: `${outDir}terrain-light.png`})
  // One theme switch; what was thrown or warned meanwhile.
  const switchTheme = async choice => {
    const errorsBefore = p.errors.length, warningsBefore = p.warnings.length
    await mapEval(page, mapId, "window.__style = map.style; window.__sheet = map.style.stylesheet; return true")
    await page.click(`#theme-switch [data-theme-choice="${choice}"]`)
    await until("new style", async () => mapEval(page, mapId, "return map.style.stylesheet !== window.__sheet && map.isStyleLoaded()"), 30000)
    await settle(page, mapId)
    await until("terrain back", async () => (await terrain()) === "example-terrain-dem", 30000)
    await until("layer back", async () => (await order(page, mapId)).includes("probe-terrain-layer"))
    await wait(800)
    const diffWarnings = p.warnings.slice(warningsBefore).filter(w => /Unable to perform style diff/.test(w))
    return [...p.errors.slice(errorsBefore), ...diffWarnings]
  }
  for (const choice of ["dark", "light"]) {
    let thrown = []
    await step(`terrain: a theme switch to ${choice} diffs the style in (#78); the same layer goes back on top, drawn, its program kept`, async () => {
      const before = await own()
      await mapEval(page, mapId, `window.__layerBefore = map.getLayer("probe-terrain-layer").implementation; return true`)
      thrown = await switchTheme(choice)
      const after = await own()
      const layers = await order(page, mapId)
      const drawn = await frame(page, "magenta", mapId)
      const earlier = await aliveAt(before), now = await aliveAt(after)
      const kept = await mapEval(page, mapId, `return {style: map.style === window.__style, layer: map.getLayer("probe-terrain-layer").implementation === window.__layerBefore}`)
      note(`style ${await mapEval(page, mapId, "return map.getStyle().name || map.getStyle().sprite")}; terrain ${await terrain()}; layer ${layers.indexOf("probe-terrain-layer") + 1} of ${layers.length}; magenta ${drawn.count}; same style object ${kept.style}, same layer object ${kept.layer}; program before the switch ${json(earlier)}, after ${json(now)}`)
      expect(layers[layers.length - 1] === "probe-terrain-layer" && drawn.count > 100, json({count: drawn.count}))
      expect(kept.style && kept.layer, `rebuilt or added again: ${json(kept)}`)
      expect(before === after - 1 && earlier.program && earlier.buffer && now.program && now.buffer && (await probe(page, "probe-terrain-layer", mapId, "return ctx._maplibrex_custom_layer.layer.resources === window.__terrainKept[arg]", before)), json({earlier, now}))
    })
    // The #51 and #78 TypeError: an animated layer keeps map.repaint on, and
    // MapLibre drew frames while it rebuilt the style with the terrain on.
    await step(`terrain: nothing is thrown from MapLibre's render loop during that switch to ${choice} (animated layer), and no style diff warning`, async () => {
      expect(thrown.length === 0, json(thrown.map(e => e.slice(0, 200))))
    })
    await page.screenshot({path: `${outDir}terrain-${choice}.png`})
  }
  await step("terrain: the same switch with the layer still (no u_time, map.repaint off) throws nothing", async () => {
    await probe(page, "probe-terrain-layer", mapId, `
      const config = JSON.parse(ctx.el.dataset.config); delete config.uniforms.u_time
      ctx.el.dataset.config = JSON.stringify(config)
      window.liveSocket.hooks.CustomLayerHook.updated.call(ctx); return true`)
    await wait(500)
    const repaint = await mapEval(page, mapId, "return map.repaint")
    const thrown = [...await switchTheme("dark"), ...await switchTheme("light")]
    const drawn = await frame(page, "magenta", mapId)
    note(`repaint ${repaint}; thrown ${thrown.length}; magenta ${drawn.count}`)
    expect(repaint === false && thrown.length === 0 && drawn.count > 100, json(thrown.map(e => e.slice(0, 200))))
  })
  await step("terrain: removing the probe layer deletes its program; map.repaint stays the page's (false)", async () => {
    const n = await own()
    await probe(page, "probe-terrain-layer", mapId, "window.liveSocket.hooks.CustomLayerHook.destroyed.call(ctx); return true")
    await wait(500)
    const gone = await aliveAt(n)
    const layer = await mapEval(page, mapId, `return !!map.getLayer("probe-terrain-layer")`)
    const repaint = await mapEval(page, mapId, "return map.repaint")
    note(`layer ${layer}; ${json(gone)}; repaint ${repaint}`)
    expect(!layer && !gone.program && !gone.buffer, json(gone))
    expect(repaint === false, `repaint ${repaint}`)
  })
  report("terrain example", p)
  await p.context.close()
}

await runChecks(checks)
await finish(browser)
