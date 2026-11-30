// Drives the D2 examples and scenarios in a browser and checks that the map
// itself changed, not only the assigns.
//   node test/browser/checks/scenarios-and-examples.mjs [check ...]
import {base, outDir, launchBrowser, step, wait, waitForMap, expect, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

async function open(path, mapId) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}})
  const page = await context.newPage()
  const errors = []
  page.on("console", m => { if (["error", "warning"].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`) })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 20000})
  await waitForMap(page, mapId)
  await wait(4000)
  return {page, context, errors}
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element, reached through its LiveView hook.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => {
    const map = window.__liveMap(mapId)
    return new Function("map", "arg", body)(map, arg)
  }, [mapId, body, arg])

const checks = {
  async marker() {
    const {page, context, errors} = await open("/components/marker", "example-marker-map")
    const markerFill = () => page.$$eval("#example-marker-map .maplibregl-marker svg g[fill]", els => els.map(e => e.getAttribute("fill")))
    await step("marker: attribution visible", async () => {
      const text = await page.$eval("#example-marker-map .maplibregl-ctrl-attrib", el => el.innerText)
      expect(text.trim(), "no attribution")
    })
    await step("marker: one marker on the map in the start colour", async () => {
      const fills = await markerFill()
      expect(fills.includes("#7c5cd6"), `fills ${fills}`)
    })
    await page.screenshot({path: `${outDir}marker-loaded.png`})
    await step("marker: colour button recolours the marker on the map", async () => {
      await page.click("#example-marker-color-teal")
      await wait(800)
      const fills = await markerFill()
      expect(fills.includes("#0f8b8d") && !fills.includes("#7c5cd6"), `fills ${fills}`)
    })
    await step("marker: scale slider resizes the marker", async () => {
      const before = (await (await page.$("#example-marker-map .maplibregl-marker svg")).boundingBox()).height
      await page.$eval("#example-marker-options input[name=scale]", el => { el.value = "2"; el.dispatchEvent(new Event("input", {bubbles: true})) })
      await wait(800)
      const after = (await (await page.$("#example-marker-map .maplibregl-marker svg")).boundingBox()).height
      expect(after > before * 1.5, `height ${before} -> ${after}`)
    })
    // The popup is closed with its own button before the marker is used
    // again. (Until MaplibreX 0.3.0, #35, it opened over the marker, so a
    // click on the marker could not close it.)
    const closePopup = () => page.click("#example-marker-map .maplibregl-popup-close-button")
    await step("marker: click opens the popup with its text", async () => {
      await page.click("#example-marker-map .maplibregl-marker")
      await wait(500)
      const text = await page.$eval("#example-marker-map .maplibregl-popup-content", el => el.innerText)
      expect(text.includes("Drag me"), `popup ${text}`)
      await page.screenshot({path: `${outDir}marker-popup.png`})
      await closePopup()
    })
    await step("marker: popup text follows the assign", async () => {
      await page.fill("#example-marker-options input[name=popup_text]", "Changed from the server")
      await wait(900)
      await page.click("#example-marker-map .maplibregl-marker")
      await wait(400)
      const text = await page.$eval("#example-marker-map .maplibregl-popup-content", el => el.innerText)
      expect(text.includes("Changed from the server"), `popup ${text}`)
      await closePopup()
    })
    await step("marker: drag reports the drop position (marker:drag_end)", async () => {
      const before = await page.$eval("#assign-lng_lat", el => el.innerText.trim())
      const box = await (await page.$("#example-marker-map .maplibregl-marker")).boundingBox()
      const x = box.x + box.width / 2, y = box.y + box.height * 0.3
      await page.mouse.move(x, y)
      await page.mouse.down()
      for (let i = 1; i <= 10; i++) await page.mouse.move(x + i * 12, y + i * 6)
      await page.mouse.up()
      await wait(1200)
      const after = await page.$eval("#assign-lng_lat", el => el.innerText.trim())
      expect(after !== before, `lng_lat stayed ${after}`)
    })
    await step("marker: add and remove markers from the server", async () => {
      await page.click("#example-marker-add")
      await page.click("#example-marker-add")
      await wait(800)
      let n = await page.$$eval("#example-marker-map .maplibregl-marker", els => els.length)
      expect(n === 3, `markers ${n}`)
      await page.click("#example-marker-remove")
      await wait(800)
      n = await page.$$eval("#example-marker-map .maplibregl-marker", els => els.length)
      expect(n === 2, `markers after remove ${n}`)
    })
    await page.screenshot({path: `${outDir}marker-after.png`})
    await step("marker: events tab got marker:drag_end", async () => {
      await page.click("#tab-events")
      await page.waitForSelector("#payload-marker-drag_end-code", {timeout: 5000})
    })
    report(errors); await context.close()
  }
}

checks.geojson = async () => {
  const mapId = "example-geojson-map", layer = "example-geojson-points"
  const {page, context, errors} = await open("/components/geojson_layer", mapId)
  const paint = prop => mapEval(page, mapId, `return map.getLayer("${layer}") ? map.getPaintProperty("${layer}", "${prop}") : "absent"`)
  await step("geojson: the circle layer is on the map with its paint", async () => {
    expect((await paint("circle-radius")) === 8, `radius ${await paint("circle-radius")}`)
    expect((await paint("circle-color")) === "#7c5cd6", `color ${await paint("circle-color")}`)
  })
  await page.screenshot({path: `${outDir}geojson-loaded.png`})
  await step("geojson: colour button repaints the layer", async () => {
    await page.click("#example-geojson-color-orange")
    await wait(800)
    expect((await paint("circle-color")) === "#d9480f", `color ${await paint("circle-color")}`)
  })
  await step("geojson: radius slider repaints the layer", async () => {
    await page.$eval("#example-geojson-options input[name=radius]", el => { el.value = "16"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await wait(800)
    expect((await paint("circle-radius")) === 16, `radius ${await paint("circle-radius")}`)
  })
  await step("geojson: a click on a point comes back as layer:feature_clicked", async () => {
    const [x, y] = await mapEval(page, mapId, `const f = map.querySourceFeatures("${layer}-source")[0]; const p = map.project(f.geometry.coordinates); const r = map.getCanvas().getBoundingClientRect(); return [r.left + p.x, r.top + p.y]`)
    await page.mouse.click(x, y)
    await wait(1000)
    const selected = await page.$eval("#assign-selected", el => el.innerText.trim())
    expect(selected.startsWith("Point"), `selected ${selected}`)
  })
  await page.screenshot({path: `${outDir}geojson-after.png`})
  await step("geojson: unchecking visible removes the layer and its source", async () => {
    await page.click("#example-geojson-options input[type=checkbox]")
    await wait(800)
    const state = await mapEval(page, mapId, `return [!!map.getLayer("${layer}"), !!map.getSource("${layer}-source")]`)
    expect(!state[0] && !state[1], `layer, source ${state}`)
    await page.click("#example-geojson-options input[type=checkbox]")
    await wait(1500)
    expect((await paint("circle-radius")) === 16, `back with radius ${await paint("circle-radius")}`)
  })
  await step("geojson: events tab got layer:feature_clicked", async () => {
    await page.click("#tab-events")
    await page.waitForSelector("#payload-layer-feature_clicked-code", {timeout: 5000})
  })
  report(errors); await context.close()
}

checks.controls = async () => {
  {
    const mapId = "example-navigation-map"
    const {page, context, errors} = await open("/components/navigation_control", mapId)
    const corners = () => page.$$eval(`#${mapId} .maplibregl-ctrl-group`, els => els.filter(e => e.querySelector(".maplibregl-ctrl-zoom-in, .maplibregl-ctrl-compass")).map(e => e.parentElement.className.replace("maplibregl-ctrl-", "").trim()))
    await step("navigation: one control, top right, zoom and compass", async () => {
      const c = await corners()
      expect(c.length === 1 && c[0] === "top-right", `controls ${c}`)
      expect(await page.$(`#${mapId} .maplibregl-ctrl-top-right .maplibregl-ctrl-compass`), "no compass")
    })
    await page.screenshot({path: `${outDir}navigation-loaded.png`})
    await step("navigation: position button moves the control on the map", async () => {
      await page.click("#example-navigation-position-bottom-left")
      await wait(800)
      const c = await corners()
      expect(c.length === 1 && c[0] === "bottom-left", `controls ${c}`)
    })
    await step("navigation: unchecking show_compass removes the compass", async () => {
      await page.click("#example-navigation-options input[name=show_compass][type=checkbox]")
      await wait(800)
      expect(!(await page.$(`#${mapId} .maplibregl-ctrl-compass`)), "compass still there")
      expect(await page.$(`#${mapId} .maplibregl-ctrl-zoom-in`), "zoom buttons gone")
    })
    await step("navigation: its zoom button zooms the map", async () => {
      const before = await mapEval(page, mapId, "return map.getZoom()")
      await page.click(`#${mapId} .maplibregl-ctrl-zoom-in`)
      await wait(1200)
      const after = await mapEval(page, mapId, "return map.getZoom()")
      expect(after > before, `zoom ${before} -> ${after}`)
    })
    await page.screenshot({path: `${outDir}navigation-after.png`})
    report(errors); await context.close()
  }
  {
    const mapId = "example-scale-map"
    const {page, context, errors} = await open("/components/scale_control", mapId)
    const scales = () => page.$$eval(`#${mapId} .maplibregl-ctrl-scale`, els => els.map(e => [e.parentElement.className.replace("maplibregl-ctrl-", "").trim(), e.innerText.trim(), e.style.width]))
    await step("scale: one metric scale bar, bottom left", async () => {
      const s = await scales()
      expect(s.length === 1 && s[0][0] === "bottom-left" && /\d\s*(m|km)$/.test(s[0][1]), JSON.stringify(s))
    })
    await step("scale: imperial unit shows miles or feet", async () => {
      await page.click("#example-scale-unit-imperial")
      await wait(800)
      const s = await scales()
      expect(s.length === 1 && /\d\s*(mi|ft)$/.test(s[0][1]), JSON.stringify(s))
    })
    await step("scale: position and zoom move and rescale the bar", async () => {
      const before = (await scales())[0][1]
      await page.click("#example-scale-position-top-right")
      await page.$eval("#example-scale-options input[name=zoom]", el => { el.value = "5"; el.dispatchEvent(new Event("input", {bubbles: true})) })
      await wait(1500)
      const s = await scales()
      expect(s.length === 1 && s[0][0] === "top-right" && s[0][1] !== before, JSON.stringify(s) + " was " + before)
    })
    await page.screenshot({path: `${outDir}scale-after.png`})
    report(errors); await context.close()
  }
  {
    const mapId = "example-fullscreen-map"
    const {page, context, errors} = await open("/components/fullscreen_control", mapId)
    await step("fullscreen: one button, top right", async () => {
      const n = await page.$$eval(`#${mapId} .maplibregl-ctrl-top-right .maplibregl-ctrl-fullscreen`, els => els.length)
      expect(n === 1, `buttons ${n}`)
    })
    await step("fullscreen: container_id puts the whole example in full screen and reports it", async () => {
      await page.click("#example-fullscreen-container-example")
      await wait(800)
      await page.click(`#${mapId} .maplibregl-ctrl-fullscreen`)
      await wait(1200)
      const el = await page.evaluate(() => document.fullscreenElement && document.fullscreenElement.id)
      const state = await page.$eval("#assign-fullscreen", e => e.innerText.trim())
      await page.screenshot({path: `${outDir}fullscreen-on.png`})
      expect(el === "fullscreen-example", `fullscreen element ${el}`)
      expect(state === "true", `assign ${state}`)
      await page.keyboard.press("Escape")
      await page.evaluate(() => document.fullscreenElement && document.exitFullscreen())
      await wait(1000)
      const after = await page.$eval("#assign-fullscreen", e => e.innerText.trim())
      expect(after === "false", `after exit ${after}`)
    })
    report(errors); await context.close()
  }
}

checks.dem = async () => {
  {
    const mapId = "example-dem-map"
    const {page, context, errors} = await open("/components/raster_dem_source", mapId)
    await wait(3000)
    await step("dem: the raster-dem source and its hillshade are on the map", async () => {
      const s = await mapEval(page, mapId, `const s = map.getSource("example-dem"); return [s && s.type, !!map.getLayer("example-dem-hillshade")]`)
      expect(s[0] === "raster-dem" && s[1], JSON.stringify(s))
    })
    await step("dem: source events report it loaded", async () => {
      const status = await page.$eval("#assign-status", el => el.innerText.trim())
      const n = Number(await page.$eval("#assign-data_events", el => el.innerText.trim()))
      expect(status === "loaded" && n > 0, `status ${status}, events ${n}`)
    })
    await step("dem: attribution names the elevation source", async () => {
      const text = await page.$eval(`#${mapId} .maplibregl-ctrl-attrib`, el => el.innerText)
      console.log(`     attribution: ${text.replace(/\s+/g, " ").slice(0, 160)}`)
      expect(/mapterhorn/i.test(text), "no Mapterhorn attribution")
    })
    await page.screenshot({path: `${outDir}dem-loaded.png`})
    await step("dem: a place moves the map and new tiles load", async () => {
      const before = Number(await page.$eval("#assign-data_events", el => el.innerText.trim()))
      await page.click("#example-dem-place-himalaya")
      await wait(5000)
      const center = await mapEval(page, mapId, "return map.getCenter().toArray()")
      const n = Number(await page.$eval("#assign-data_events", el => el.innerText.trim()))
      expect(Math.abs(center[0] - 86.925) < 0.01 && n > before, `center ${center}, events ${before} -> ${n}`)
    })
    await page.screenshot({path: `${outDir}dem-himalaya.png`})
    report(errors); await context.close()
  }
  {
    const mapId = "example-hillshade-map"
    const {page, context, errors} = await open("/components/hillshade_layer", mapId)
    await wait(3000)
    const hillshades = () => mapEval(page, mapId, `return map.getStyle().layers.filter(l => l.type === "hillshade").map(l => [l.id, l.paint && l.paint["hillshade-shadow-color"]])`)
    await step("hillshade: one hillshade layer on the map, reported by layer:added", async () => {
      const h = await hillshades()
      const onMap = await page.$eval("#assign-on_map", el => el.innerText.trim())
      expect(h.length === 1 && h[0][0] === "example-hillshade-layer" && onMap === "true", JSON.stringify(h) + " on_map " + onMap)
    })
    await page.screenshot({path: `${outDir}hillshade-plain.png`})
    await step("hillshade: a look replaces the layer with its paint", async () => {
      await page.click("#example-hillshade-look-warm")
      await wait(1500)
      const h = await hillshades()
      const onMap = await page.$eval("#assign-on_map", el => el.innerText.trim())
      expect(h.length === 1 && h[0][0] === "example-hillshade-layer" && h[0][1] === "#473b24" && onMap === "true", JSON.stringify(h) + " on_map " + onMap)
    })
    await page.screenshot({path: `${outDir}hillshade-warm.png`})
    await step("hillshade: unchecking visible removes it, checking brings it back", async () => {
      await page.click("#example-hillshade-options input[type=checkbox]")
      await wait(1000)
      expect((await hillshades()).length === 0, "still there")
      await page.click("#example-hillshade-options input[type=checkbox]")
      await wait(1500)
      expect((await hillshades()).length === 1, "not back")
    })
    report(errors); await context.close()
  }
}

checks.terrain = async () => {
  const mapId = "example-terrain-map"
  const {page, context, errors} = await open("/components/terrain", mapId)
  await wait(3000)
  const terrain = () => mapEval(page, mapId, "const t = map.getTerrain(); return t ? [t.source, t.exaggeration] : null")
  await step("terrain: on the map with exaggeration 1.5, reported by terrain:enabled", async () => {
    const t = await terrain()
    const status = await page.$eval("#assign-status", el => el.innerText.trim())
    expect(t && t[0] === "example-terrain-dem" && t[1] === 1.5 && status === "enabled", JSON.stringify(t) + " " + status)
  })
  await page.screenshot({path: `${outDir}terrain-loaded.png`})
  await step("terrain: the sliders change exaggeration and pitch on the map", async () => {
    await page.$eval("#example-terrain-options input[name=exaggeration]", el => { el.value = "2.5"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await page.$eval("#example-terrain-options input[name=pitch]", el => { el.value = "75"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await wait(2000)
    const t = await terrain()
    const pitch = await mapEval(page, mapId, "return map.getPitch()")
    expect(t && t[1] === 2.5 && Math.abs(pitch - 75) < 0.5, JSON.stringify(t) + " pitch " + pitch)
  })
  await page.screenshot({path: `${outDir}terrain-after.png`})
  await step("terrain: :if turns it off and back on", async () => {
    await page.click("#example-terrain-options input[type=checkbox]")
    await wait(1200)
    const off = await terrain()
    const status = await page.$eval("#assign-status", el => el.innerText.trim())
    expect(off === null && status === "disabled", JSON.stringify(off) + " " + status)
    await page.click("#example-terrain-options input[type=checkbox]")
    await wait(2000)
    const on = await terrain()
    expect(on && on[1] === 2.5, JSON.stringify(on))
  })
  report(errors); await context.close()
}

checks.terrain3d = async () => {
  const mapId = "scenario-terrain-map"
  const {page, context, errors} = await open("/scenarios/terrain_3d", mapId)
  await wait(4000)
  await step("terrain_3d: terrain, hillshade and navigation on the map", async () => {
    const s = await mapEval(page, mapId, `const t = map.getTerrain(); return [t && t.source, t && t.exaggeration, !!map.getLayer("scenario-hillshade"), !!map.getSource("scenario-hillshade-dem")]`)
    const nav = await page.$(`#${mapId} .maplibregl-ctrl-compass`)
    expect(s[0] === "scenario-terrain-dem" && s[1] === 1.5 && s[2] && s[3] && nav, JSON.stringify(s))
  })
  // Like the one after the flight: SwiftShader can take over 30 s to give a
  // frame of the 3D terrain on a CI runner. A screenshot is not a step.
  await page.screenshot({path: `${outDir}terrain3d-loaded.png`, timeout: 90000}).catch(e => console.log("     screenshot skipped: " + String(e).slice(0, 60)))
  await step("terrain_3d: the exaggeration slider reaches the terrain", async () => {
    await page.$eval("#scenario-terrain-options input[name=exaggeration]", el => { el.value = "2.4"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await wait(1500)
    const e = await mapEval(page, mapId, "return map.getTerrain().exaggeration")
    expect(e === 2.4, `exaggeration ${e}`)
  })
  await step("terrain_3d: a flight moves the camera and map:moved reports it", async () => {
    await page.click("#scenario-terrain-fly-matterhorn")
    await wait(12000)
    const c = await mapEval(page, mapId, "return [map.getCenter().toArray(), map.getPitch(), map.getBearing(), map.getZoom()]")
    const zoom = await page.$eval("#assign-zoom", el => el.innerText.trim()); console.log("     readout", await page.$$eval("dd[id^=assign-]", els => els.map(e => e.id + "=" + e.innerText.trim()).join(" ")))
    expect(Math.abs(c[0][0] - 7.6586) < 0.01 && Math.abs(c[2] + 125) < 5 && Number(zoom) > 11, JSON.stringify(c) + " zoom " + zoom)
  })
  await page.screenshot({path: `${outDir}terrain3d-matterhorn.png`, timeout: 90000}).catch(e => console.log("     screenshot skipped: " + String(e).slice(0, 60)))
  report(errors); await context.close()
}

checks.heatmap = async () => {
  const mapId = "scenario-heatmap-map", layer = "scenario-heatmap-layer"
  const {page, context, errors} = await open("/scenarios/heatmap", mapId)
  const prop = p => mapEval(page, mapId, `return map.getLayer("${layer}") ? map.getPaintProperty("${layer}", "${p}") : "absent"`)
  await step("heatmap: the heatmap layer is on the map", async () => {
    const t = await mapEval(page, mapId, `return map.getLayer("${layer}") && map.getLayer("${layer}").type`)
    expect(t === "heatmap" && (await prop("heatmap-opacity")) === 0.8, `type ${t}`)
  })
  await page.screenshot({path: `${outDir}heatmap-loaded.png`})
  await step("heatmap: the sliders repaint the layer", async () => {
    await page.$eval("#scenario-heatmap-options input[name=opacity]", el => { el.value = "0.45"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await page.$eval("#scenario-heatmap-options input[name=radius]", el => { el.value = "45"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await wait(1500)
    const o = await prop("heatmap-opacity"), r = await prop("heatmap-radius")
    expect(o === 0.45 && JSON.stringify(r).endsWith("45]"), `opacity ${o}, radius ${JSON.stringify(r)}`)
  })
  await page.screenshot({path: `${outDir}heatmap-after.png`})
  report(errors); await context.close()
}

checks.buildings = async () => {
  const mapId = "scenario-buildings-map", layer = "scenario-buildings-layer"
  const {page, context, errors} = await open("/scenarios/buildings", mapId)
  const prop = p => mapEval(page, mapId, `return map.getLayer("${layer}") ? map.getPaintProperty("${layer}", "${p}") : "absent"`)
  await step("buildings: the fill-extrusion layer is on the map", async () => {
    const t = await mapEval(page, mapId, `return map.getLayer("${layer}") && map.getLayer("${layer}").type`)
    expect(t === "fill-extrusion", `type ${t}`)
  })
  await page.screenshot({path: `${outDir}buildings-loaded.png`})
  await step("buildings: scheme and sliders repaint the layer", async () => {
    await page.click("#scenario-buildings-scheme-type")
    await page.$eval("#scenario-buildings-options input[name=height_scale]", el => { el.value = "2.2"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await wait(1500)
    const c = await prop("fill-extrusion-color"), h = await prop("fill-extrusion-height")
    expect(Array.isArray(c) && c[0] === "match" && JSON.stringify(h).includes("2.2"), `color ${JSON.stringify(c).slice(0, 40)}, height ${JSON.stringify(h)}`)
  })
  await step("buildings: a click on a block reports its type and height", async () => {
    const [x, y] = await mapEval(page, mapId, `const r = map.getCanvas().getBoundingClientRect(); const f = map.queryRenderedFeatures({layers: ["${layer}"]}); const c = f[Math.floor(f.length / 2)].geometry.coordinates[0]; const p = map.project([(c[0][0] + c[2][0]) / 2, (c[0][1] + c[2][1]) / 2]); return [r.left + p.x, r.top + p.y]`)
    await page.mouse.click(x, y)
    await wait(1000)
    const sel = await page.$eval("#assign-selected", el => el.innerText.trim())
    expect(/ m$/.test(sel), `selected ${sel}`)
  })
  await page.screenshot({path: `${outDir}buildings-after.png`})
  report(errors); await context.close()
}

checks.particles = async () => {
  const mapId = "scenario-particles-map", layer = "scenario-particles-layer"
  const {page, context, errors} = await open("/scenarios/particles", mapId)
  const hookUniforms = () => page.evaluate(id => {
    // The uniforms the layer draws with: since #34 the hook keeps them on
    // its CustomLayer, where it kept a `currentConfig` before.
    return window.__liveHook(id)._maplibrex_custom_layer.uniforms
  }, layer)
  await step("particles: the custom layer is on the map and animating", async () => {
    const s = await mapEval(page, mapId, `return [map.getLayer("${layer}") && map.getLayer("${layer}").type, map.repaint]`)
    expect(s[0] === "custom" && s[1] === true, JSON.stringify(s))
  })
  await page.screenshot({path: `${outDir}particles-loaded.png`})
  await step("particles: a preset reaches the layer's uniforms", async () => {
    await page.click("#scenario-particles-preset-lava_flow")
    await wait(1000)
    const u = await hookUniforms()
    expect(JSON.stringify(u.u_color) === "[1,0.3,0.1]" && u.u_speed === 0.5, JSON.stringify(u))
  })
  await step("particles: the direction slider points the flow east at 90", async () => {
    await page.$eval("#scenario-particles-options input[name=direction]", el => { el.value = "90"; el.dispatchEvent(new Event("input", {bubbles: true})) })
    await wait(1000)
    const u = await hookUniforms()
    expect(u.u_flow_direction[0] === 1 && Math.abs(u.u_flow_direction[1]) < 0.001, JSON.stringify(u.u_flow_direction))
  })
  await page.screenshot({path: `${outDir}particles-after.png`})
  report(errors); await context.close()
}

checks.deckgl = async () => {
  const mapId = "scenario-deckgl-map"
  const {page, context, errors} = await open("/scenarios/deckgl", mapId)
  await wait(4000)
  // The map's deck.gl overlay (a MapLibreOverlay, one per map, a map
  // control) and the ids of the layers it draws.
  const deckLayers = () => mapEval(page, mapId, `const c = map._controls.find(c => c._deck); return c ? c._deck.props.layers.map(l => l.id) : map._controls.map(c => c.constructor.name)`)
  const status = () => page.$eval("#assign-status", el => el.innerText.trim())
  // Waits until the readout says every layer shown has loaded and the
  // overlay draws exactly `ids`.
  const drawn = async ids => {
    const end = Date.now() + 30000
    let now, st
    for (;;) {
      [now, st] = [await deckLayers(), await status()]
      if (st === "loaded" && JSON.stringify(now) === JSON.stringify(ids)) return
      if (Date.now() > end) throw new Error(`status ${st}, layers ${JSON.stringify(now)}, not ${JSON.stringify(ids)}`)
      await wait(250)
    }
  }
  await step("deckgl: the arc layer loads and draws", async () => {
    await drawn(["scenario-deckgl-arcs"])
  })
  await page.screenshot({path: `${outDir}deckgl-arcs.png`})
  await step("deckgl: the hexagons join the arcs, then the arcs go: the hexagons are left", async () => {
    await page.click("#scenario-deckgl-layer-hexagons")
    await drawn(["scenario-deckgl-hexagons", "scenario-deckgl-arcs"])
    await page.click("#scenario-deckgl-layer-arcs")
    await drawn(["scenario-deckgl-hexagons"])
  })
  await page.screenshot({path: `${outDir}deckgl-hexagons.png`})
  await step("deckgl: a click on a hexagon comes back as deckgl:click", async () => {
    await page.$eval(`#${mapId}`, el => el.scrollIntoView({block: "center"}))
    await wait(500)
    // The sample events cluster around Los Angeles; probe around it.
    for (const [dx, dy] of [[0, 0], [6, 4], [-6, -4], [10, -6], [-10, 6], [3, -9]]) {
      const [x, y] = await mapEval(page, mapId, `const r = map.getCanvas().getBoundingClientRect(); const p = map.project([-118.2, 34.0]); return [r.left + p.x, r.top + p.y]`)
      await page.mouse.click(x + dx, y + dy)
      await wait(700)
      const sel = await page.$eval("#assign-selected", el => el.innerText.trim())
      if (sel !== "—") { console.log(`     selected: ${sel}`); return }
    }
    throw new Error("no deckgl:click received")
  })
  report(errors); await context.close()
}

function report(errors) {
  const relevant = errors.filter(e => !e.includes("favicon"))
  console.log(`     console errors/warnings: ${relevant.length}`)
  for (const e of relevant) console.log(`       ${e.slice(0, 300)}`)
}

await runChecks(checks)
await finish(browser)
