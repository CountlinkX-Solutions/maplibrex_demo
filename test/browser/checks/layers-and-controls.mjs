// Drives the D3 examples in a browser and checks that the map itself
// changed (layer paint, source data, control presence, popup state), not
// only the assigns.
//   node test/browser/checks/layers-and-controls.mjs [check ...]
import {base, outDir, launchBrowser, step, wait, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

async function open(path, mapId, contextOptions = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, ...contextOptions})
  const page = await context.newPage()
  page.setDefaultTimeout(60000)
  const errors = []
  page.on("console", m => { if (["error", "warning"].includes(m.type())) errors.push(`${m.type()}: ${m.text()}`) })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  await page.waitForSelector(`#${mapId} canvas`, {timeout: 20000})
  await wait(4000)
  return {page, context, errors}
}

// Runs `body` (a function body using `map` and `arg`) against the MapLibre map
// behind a MaplibreX map element, reached through its LiveView hook.
const mapEval = (page, mapId, body, arg) =>
  page.evaluate(([mapId, body, arg]) => {
    const el = document.getElementById(mapId)
    let view
    window.liveSocket.owner(el, v => { view = v })
    const map = view.getHook(el)._maplibrex.map
    return new Function("map", "arg", body)(map, arg)
  }, [mapId, body, arg])

const paintOf = (page, mapId, layer, prop) =>
  mapEval(page, mapId, `return map.getLayer(arg[0]) ? map.getPaintProperty(arg[0], arg[1]) : "absent"`, [layer, prop])
const layoutOf = (page, mapId, layer, prop) =>
  mapEval(page, mapId, `return map.getLayer(arg[0]) ? map.getLayoutProperty(arg[0], arg[1]) : "absent"`, [layer, prop])
const slide = (page, selector, value) =>
  page.$eval(selector, (el, value) => { el.value = value; el.dispatchEvent(new Event("input", {bubbles: true})) }, String(value))
const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())

const checks = {}

checks.hillshade = async () => {
  const mapId = "example-hillshade-map", layer = "example-hillshade-layer"
  const {page, context, errors} = await open("/components/hillshade_layer", mapId)
  await step("hillshade: the layer is on the map", async () => {
    expect((await paintOf(page, mapId, layer, "hillshade-shadow-color")) !== "absent", "no layer")
  })
  await step("hillshade: a look repaints the same layer in place", async () => {
    await page.click("#example-hillshade-look-warm")
    await wait(1000)
    const color = await paintOf(page, mapId, layer, "hillshade-shadow-color")
    expect(color === "#473b24", `shadow ${color}`)
    const ids = await mapEval(page, mapId, `return map.getStyle().layers.filter(l => l.id.startsWith("example-hillshade")).map(l => l.id)`)
    expect(json(ids) === json([layer]), `layers ${json(ids)}`)
  })
  await step("hillshade: back to plain drops the warm paint (defaults again)", async () => {
    await page.click("#example-hillshade-look-plain")
    await wait(1000)
    const color = await paintOf(page, mapId, layer, "hillshade-shadow-color")
    expect(color === undefined, `shadow ${color}`)
  })
  await page.screenshot({path: `${outDir}hillshade.png`})
  report(errors); await context.close()
}

// Runs `body` with `hook`, the LiveView hook of element `id`.
const hookEval = (page, id, body, arg) =>
  page.evaluate(([id, body, arg]) => {
    const el = document.getElementById(id)
    let view
    window.liveSocket.owner(el, v => { view = v })
    return new Function("hook", "arg", body)(view.getHook(el), arg)
  }, [id, body, arg])

checks.popup = async () => {
  const mapId = "example-popup-map"
  const {page, context, errors} = await open("/components/popup", mapId)
  const popupText = () => page.$$eval(`#${mapId} .maplibregl-popup-content`, els => els.map(e => e.innerText.trim()))
  const popupLngLat = () => hookEval(page, "example-popup", "const p = hook._maplibrex_popup.popup; return p.isOpen() ? p.getLngLat().toArray().map(n => +n.toFixed(4)) : null")
  await step("popup: open on the map at the Colosseum on load", async () => {
    const t = await popupText()
    expect(t.length === 1 && t[0].includes("Colosseum"), `popups ${json(t)}`)
    expect(json(await popupLngLat()) === json([12.4922, 41.8902]), `at ${json(await popupLngLat())}`)
  })
  await page.screenshot({path: `${outDir}popup-loaded.png`})
  await step("popup: a place button moves the open popup and changes its content", async () => {
    await page.click("#example-popup-place-trevi")
    await wait(1000)
    const t = await popupText()
    expect(t.length === 1 && t[0].includes("Trevi Fountain") && t[0].includes("12.4833"), `popups ${json(t)}`)
    expect(json(await popupLngLat()) === json([12.4833, 41.9009]), `at ${json(await popupLngLat())}`)
  })
  await step("popup: unchecking open removes it from the map", async () => {
    await page.click("#example-popup-options input[type=checkbox]")
    await wait(800)
    expect((await popupText()).length === 0, "popup still there")
  })
  await step("popup: a place button opens it again", async () => {
    await page.click("#example-popup-place-pantheon")
    await wait(1000)
    const t = await popupText()
    expect(t.length === 1 && t[0].includes("Pantheon"), `popups ${json(t)}`)
    expect((await text(page, "#assign-open")) === "true", "open not true")
  })
  await step("popup: its close button closes it and popup:closed sets open false", async () => {
    await page.click(`#${mapId} .maplibregl-popup-close-button`)
    await wait(1000)
    expect((await popupText()).length === 0, "popup still there")
    expect((await text(page, "#assign-open")) === "false", `open ${await text(page, "#assign-open")}`)
    expect((await text(page, "#assign-last_event")) === "popup:closed", "no popup:closed")
    expect(!(await page.isChecked("#example-popup-options input[type=checkbox]")), "checkbox still checked")
  })
  await step("popup: a click on the map closes the reopened popup", async () => {
    await page.click("#example-popup-options input[type=checkbox]")
    await wait(800)
    expect((await popupText()).length === 1, "did not reopen")
    const box = await (await page.$(`#${mapId}`)).boundingBox()
    await page.mouse.click(box.x + 30, box.y + box.height - 30)
    await wait(1000)
    expect((await popupText()).length === 0, "popup still there")
    expect((await text(page, "#assign-open")) === "false", "open not false")
  })
  await step("popup: events tab got popup:closed", async () => {
    await page.click("#tab-events")
    await page.waitForSelector("#payload-popup-closed-code", {timeout: 5000})
  })
  report(errors); await context.close()
}

checks.attribution = async () => {
  const mapId = "example-attribution-map"
  const {page, context, errors} = await open("/components/attribution_control", mapId)
  const attribs = () => page.$$eval(`#${mapId} .maplibregl-ctrl-attrib`, els => els.map(e => ({corner: e.parentElement.className.replace("maplibregl-ctrl-", "").trim(), compact: e.classList.contains("maplibregl-compact"), text: e.innerText.replace(/\s+/g, " ").trim()})))
  await step("attribution: exactly one attribution, bottom right, expanded, crediting the basemap", async () => {
    const a = await attribs()
    expect(a.length === 1 && a[0].corner === "bottom-right" && !a[0].compact, json(a))
    expect(a[0].text.includes("OpenStreetMap"), a[0].text)
  })
  await page.screenshot({path: `${outDir}attribution-loaded.png`})
  await step("attribution: a position button moves it, still one", async () => {
    await page.click("#example-attribution-position-top-left")
    await wait(1000)
    const a = await attribs()
    expect(a.length === 1 && a[0].corner === "top-left", json(a))
  })
  await step("attribution: custom_attribution adds its text after the sources'", async () => {
    await page.click("#example-attribution-options input[name=custom][type=checkbox]")
    await wait(1000)
    const a = await attribs()
    expect(a.length === 1 && a[0].text.includes("MaplibreX demo") && a[0].text.includes("OpenStreetMap"), json(a))
  })
  await step("attribution: compact collapses it to its button", async () => {
    await page.click("#example-attribution-options input[name=compact][type=checkbox]")
    await wait(1000)
    const a = await attribs()
    expect(a.length === 1 && a[0].compact, json(a))
  })
  await page.screenshot({path: `${outDir}attribution-after.png`})
  report(errors); await context.close()
}

checks.geolocate = async () => {
  const mapId = "example-geolocate-map"
  {
    const {page, context, errors} = await open("/components/geolocate_control", mapId, {
      permissions: ["geolocation"], geolocation: {latitude: 40.4168, longitude: -3.7038, accuracy: 30}
    })
    await step("geolocate: the button is on the map, top right", async () => {
      expect(await page.$(`#${mapId} .maplibregl-ctrl-top-right .maplibregl-ctrl-geolocate`), "no button")
    })
    await step("geolocate: pressing it finds the position, centres the map and reports it", async () => {
      await page.click(`#${mapId} .maplibregl-ctrl-geolocate`)
      await wait(4000)
      expect((await text(page, "#assign-status")) === "found", `status ${await text(page, "#assign-status")}`)
      expect((await text(page, "#assign-location")) === "40.4168, -3.7038", `location ${await text(page, "#assign-location")}`)
      expect((await text(page, "#assign-tracking")) === "true", "not tracking")
      const c = await mapEval(page, mapId, "const c = map.getCenter(); return [c.lng, c.lat, map.getZoom()]")
      expect(Math.abs(c[0] + 3.7038) < 0.01 && Math.abs(c[1] - 40.4168) < 0.01 && c[2] > 10, `map ${json(c)}`)
      expect(await page.$(`#${mapId} .maplibregl-user-location-dot`), "no location dot")
    })
    await page.screenshot({path: `${outDir}geolocate-found.png`})
    await step("geolocate: pressing it again stops tracking", async () => {
      await page.click(`#${mapId} .maplibregl-ctrl-geolocate`)
      await wait(1500)
      expect((await text(page, "#assign-tracking")) === "false", `tracking ${await text(page, "#assign-tracking")}`)
    })
    report(errors); await context.close()
  }
  {
    const {page, context, errors} = await open("/components/geolocate_control", mapId)
    await step("geolocate: without permission the error is explained under the map", async () => {
      await page.click(`#${mapId} .maplibregl-ctrl-geolocate`)
      await wait(3000)
      expect((await text(page, "#assign-status")) === "error", `status ${await text(page, "#assign-status")}`)
      const t = await text(page, "#example-geolocate-error")
      expect(t.includes("denied"), t)
    })
    await page.screenshot({path: `${outDir}geolocate-denied.png`})
    report(errors); await context.close()
  }
}

// The controls in one corner of a map, each as "class :: text".
const corner = (page, mapId, where) =>
  page.$$eval(`#${mapId} .maplibregl-ctrl-${where} > .maplibregl-ctrl`, els => els.map(e => e.className + " :: " + e.innerText.replace(/\s+/g, " ").trim()))
const styleUrl = (page, mapId) => mapEval(page, mapId, "return map.style && map.style.stylesheet && map.style.stylesheet.sources ? Object.keys(map.style.stylesheet.sources).join(',') + '|' + (map.getStyle().name || '') : 'none'")

checks.control = async () => {
  const mapId = "example-control-map"
  const {page, context, errors} = await open("/components/control", mapId)
  await step("control: the form is a control in the top-left corner", async () => {
    const c = await corner(page, mapId, "top-left")
    expect(c.length === 1 && c[0].includes("Basemap") && c[0].includes("Positron"), json(c))
    expect(await page.isChecked("#example-control-basemap-liberty"), "liberty not checked")
  })
  // OpenFreeMap's styles have no name; Liberty draws 111 layers, Positron 55.
  const layers = () => mapEval(page, mapId, "return map.getStyle().layers.length")
  const before = await layers()
  await page.screenshot({path: `${outDir}control-loaded.png`})
  await step("control: a radio in the control changes the map's style from the server", async () => {
    await page.check("#example-control-basemap-positron")
    await wait(3000)
    const after = await layers()
    expect(before === 111 && after === 55, `layers ${before} -> ${after}`)
    expect((await text(page, "#assign-basemap")) === "positron", "assign")
    expect(await page.isChecked("#example-control-basemap-positron"), "positron not checked after re-render")
    const c = await corner(page, mapId, "top-left")
    expect(c.length === 1, `controls after re-render ${json(c)}`)
  })
  await page.screenshot({path: `${outDir}control-after.png`})
  report(errors); await context.close()
}

checks.control_button = async () => {
  const mapId = "example-control-button-map"
  const {page, context, errors} = await open("/components/control_button", mapId)
  await step("control_button: one button top left, with its tooltip", async () => {
    const title = await page.$eval(`#${mapId} .maplibregl-ctrl-top-left #example-control-button-tilt-button`, el => el.title)
    expect(title === "Tilt the map", title)
  })
  await page.screenshot({path: `${outDir}control-button-loaded.png`})
  await step("control_button: a press tilts the map from the server and marks the button active", async () => {
    await page.click("#example-control-button-tilt-button")
    await wait(2500)
    const pitch = await mapEval(page, mapId, "return map.getPitch()")
    const cls = await page.$eval("#example-control-button-tilt-button", el => el.className)
    const bg = await page.$eval("#example-control-button-tilt-button", el => getComputedStyle(el).backgroundColor)
    expect(Math.abs(pitch - 60) < 0.5, `pitch ${pitch}`)
    expect(cls.includes("maplibregl-ctrl-active"), cls)
    expect(bg !== "rgba(0, 0, 0, 0)", `background ${bg}`)
    expect((await page.$eval("#example-control-button-tilt-button", el => el.title)) === "Flatten the map", "tooltip")
  })
  await page.screenshot({path: `${outDir}control-button-tilted.png`, timeout: 120000})
  await step("control_button: a second press flattens it", async () => {
    await page.click("#example-control-button-tilt-button")
    await wait(2500)
    const pitch = await mapEval(page, mapId, "return map.getPitch()")
    expect(pitch < 0.5, `pitch ${pitch}`)
    expect((await text(page, "#assign-presses")) === "2", "presses")
  })
  report(errors); await context.close()
}

checks.control_group = async () => {
  const mapId = "example-control-group-map"
  const {page, context, errors} = await open("/components/control_group", mapId)
  await step("control_group: the three buttons are one control, top left", async () => {
    const n = await page.$$eval(`#${mapId} .maplibregl-ctrl-top-left > .maplibregl-ctrl`, els => els.map(e => e.querySelectorAll("button").length))
    expect(json(n) === "[3]", json(n))
  })
  await page.screenshot({path: `${outDir}control-group-loaded.png`})
  // The group holds <.control_button> components since MaplibreX 0.3.0
  // (#38): each button is #<id>-button, and active is its
  // maplibregl-ctrl-active class (control_button has no aria-pressed).
  await step("control_group: a button sets the zoom from the server", async () => {
    await page.click("#example-control-group-street-button")
    await wait(2500)
    const z = await mapEval(page, mapId, "return map.getZoom()")
    expect(Math.abs(z - 16) < 0.01, `zoom ${z}`)
    expect((await page.getAttribute("#example-control-group-street-button", "class")).includes("maplibregl-ctrl-active"), "not active")
    const n = await page.$$eval(`#${mapId} .maplibregl-ctrl-top-left > .maplibregl-ctrl`, els => els.length)
    expect(n === 1, `controls ${n}`)
  })
  await step("control_group: after zooming by hand, a button zooms back", async () => {
    await mapEval(page, mapId, "map.setZoom(13.3)")
    await wait(1500)
    await page.click("#example-control-group-country-button")
    await wait(2500)
    const z = await mapEval(page, mapId, "return map.getZoom()")
    expect(Math.abs(z - 5) < 0.01, `zoom ${z}`)
  })
  await page.screenshot({path: `${outDir}control-group-after.png`})
  report(errors); await context.close()
}

checks.zoom_range = async () => {
  const mapId = "example-zoom-range-map"
  const {page, context, errors} = await open("/components/zoom_range", mapId)
  const shown = () => page.$eval("#example-zoom-range-badge", el => el.offsetParent !== null && getComputedStyle(el).display !== "none").catch(() => false)
  const setZoom = async z => { await mapEval(page, mapId, `map.setZoom(${z})`); await wait(1200) }
  await step("zoom_range: min 12 at zoom 10 hides the note", async () => {
    expect(!(await shown()), "shown at 10")
  })
  await step("zoom_range: zooming past 12 shows it, and the server agrees", async () => {
    await setZoom(12.5)
    expect(await shown(), "hidden at 12.5")
    expect((await text(page, "#assign-shown")) === "true", "server says hidden")
  })
  await page.screenshot({path: `${outDir}zoom-range-shown.png`})
  await step("zoom_range: a new range applies to the same content (min 8, max 12)", async () => {
    await page.click("#example-zoom-range-preset-between")
    await wait(1000)
    expect(!(await shown()), "shown at 12.5 with max 12")
    await setZoom(9)
    expect(await shown(), "hidden at 9")
    await setZoom(7)
    expect(!(await shown()), "shown at 7")
  })
  await step("zoom_range: the zoom_in command crosses into the range", async () => {
    await page.click("#example-zoom-range-zoom-in")
    await wait(1500)
    const z = await mapEval(page, mapId, "return map.getZoom()")
    expect(Math.abs(z - 8) < 0.01 && await shown(), `zoom ${z}, shown ${await shown()}`)
  })
  report(errors); await context.close()
}

checks.vector = async () => {
  const mapId = "example-vector-map", source = "example-vector-countries"
  const {page, context, errors} = await open("/components/vector_tile_source", mapId)
  const onMap = () => mapEval(page, mapId, `return [!!map.getSource("${source}"), !!map.getLayer("example-vector-fill"), !!map.getLayer("example-vector-borders")]`)
  await step("vector: the source and both layers are on the map, tiles loaded", async () => {
    expect(json(await onMap()) === "[true,true,true]", json(await onMap()))
    const n = await mapEval(page, mapId, `return map.querySourceFeatures("${source}", {sourceLayer: "countries"}).length`)
    expect(n > 50, `features ${n}`)
    expect(["loaded", "loading"].includes(await text(page, "#assign-status")), await text(page, "#assign-status"))
  })
  await step("vector: attribution credits Natural Earth", async () => {
    const t = await text(page, `#${mapId} .maplibregl-ctrl-attrib`)
    expect(t.includes("Natural Earth"), t)
  })
  await page.screenshot({path: `${outDir}vector-loaded.png`})
  await step("vector: a continent button repaints the fill", async () => {
    await page.click("#example-vector-continent-africa")
    await wait(1000)
    const color = await paintOf(page, mapId, "example-vector-fill", "fill-color")
    expect(json(color).includes("Africa") && !json(color).includes("Europe"), json(color))
  })
  await page.screenshot({path: `${outDir}vector-africa.png`})
  await step("vector: unchecking removes the source and its layers, rechecking brings them back", async () => {
    await page.click("#example-vector-options input[type=checkbox]")
    await wait(1200)
    expect(json(await onMap()) === "[false,false,false]", `after remove ${json(await onMap())}`)
    expect((await text(page, "#assign-status")) === "removed", await text(page, "#assign-status"))
    await page.click("#example-vector-options input[type=checkbox]")
    await wait(2500)
    expect(json(await onMap()) === "[true,true,true]", `after add ${json(await onMap())}`)
  })
  report(errors); await context.close()
}

checks.raster = async () => {
  const mapId = "example-raster-map", source = "example-raster-tiles"
  const {page, context, errors} = await open("/components/raster_tile_source", mapId)
  await step("raster: the source and layer are on the map, NASA credited", async () => {
    const tiles = await mapEval(page, mapId, `const s = map.getSource("${source}"); return s && s.tiles[0]`)
    expect(tiles && tiles.includes("BlueMarble"), tiles)
    expect(await mapEval(page, mapId, `return !!map.getLayer("example-raster-tiles-layer")`), "no layer")
    const t = await text(page, `#${mapId} .maplibregl-ctrl-attrib`)
    expect(t.includes("NASA"), t)
  })
  await page.screenshot({path: `${outDir}raster-day.png`})
  await step("raster: new tiles are applied to the same source in place", async () => {
    await mapEval(page, mapId, `window.__rasterSource = map.getSource("${source}")`)
    await page.click("#example-raster-imagery-night")
    await wait(2500)
    const [tiles, same] = await mapEval(page, mapId, `const s = map.getSource("${source}"); return [s.tiles[0], s === window.__rasterSource]`)
    expect(tiles.includes("VIIRS_CityLights_2012"), tiles)
    expect(same, "the source was replaced, not updated")
  })
  await page.screenshot({path: `${outDir}raster-night.png`})
  report(errors); await context.close()
}

checks.image = async () => {
  const mapId = "example-image-map", source = "example-image-radar", layer = "example-image-layer"
  const {page, context, errors} = await open("/components/image_source", mapId)
  const url = () => mapEval(page, mapId, `const s = map.getSource("${source}"); return s ? s.url : "absent"`)
  await step("image: the first radar image is on the map, drawn at 0.8 opacity", async () => {
    expect((await url()).endsWith("radar0.gif"), await url())
    expect((await paintOf(page, mapId, layer, "raster-opacity")) === 0.8, "opacity")
    expect((await text(page, "#assign-status")) === "added", await text(page, "#assign-status"))
  })
  await page.screenshot({path: `${outDir}image-loaded.png`})
  await step("image: a frame button updates the same source's image in place", async () => {
    await mapEval(page, mapId, `window.__imageSource = map.getSource("${source}")`)
    await page.click("#example-image-frame-3")
    await wait(1500)
    const same = await mapEval(page, mapId, `return map.getSource("${source}") === window.__imageSource`)
    expect((await url()).endsWith("radar3.gif"), await url())
    expect(same, "the source was replaced")
  })
  await step("image: the opacity slider repaints the layer", async () => {
    await slide(page, "#example-image-options input[name=opacity]", 0.35)
    await wait(1000)
    expect((await paintOf(page, mapId, layer, "raster-opacity")) === 0.35, `opacity ${await paintOf(page, mapId, layer, "raster-opacity")}`)
  })
  await step("image: play animates the image from the server", async () => {
    await page.click("#example-image-play")
    const seen = new Set()
    for (let i = 0; i < 8; i++) { await wait(500); seen.add(await url()) }
    await page.click("#example-image-play")
    expect(seen.size >= 3, `urls seen ${json([...seen])}`)
  })
  report(errors); await context.close()
}

// Clicks the first point of the map, scanning a grid, where `layer` draws a
// feature; returns the point, or throws when the layer draws nothing.
async function clickRendered(page, mapId, layer) {
  const hit = await mapEval(page, mapId, `
    const canvas = map.getCanvas(), w = canvas.clientWidth, h = canvas.clientHeight
    for (let y = 40; y < h - 40; y += 12) for (let x = 40; x < w - 40; x += 12) {
      if (map.queryRenderedFeatures([x, y], {layers: [arg]}).length) {
        const r = canvas.getBoundingClientRect(); return [r.left + x, r.top + y]
      }
    }
    return null`, layer)
  if (!hit) throw new Error(`${layer} draws nothing to click`)
  await page.mouse.click(hit[0], hit[1])
  await wait(1200)
  return hit
}

const renderedCount = (page, mapId, layer) => mapEval(page, mapId, "return map.queryRenderedFeatures({layers: [arg]}).length", layer)

const colorButtons = async (page, mapId, prefix, layer, prop, name, hex) => {
  await page.click(`#${prefix}-color-${name}`)
  await wait(900)
  const v = await paintOf(page, mapId, layer, prop)
  expect(v === hex, `${prop} ${json(v)}`)
}

checks.circle = async () => {
  const mapId = "example-circle-map", layer = "example-circle-layer"
  const {page, context, errors} = await open("/components/circle_layer", mapId)
  await step("circle: draws the centroids with the start paint", async () => {
    expect((await renderedCount(page, mapId, layer)) > 50, `rendered ${await renderedCount(page, mapId, layer)}`)
    expect((await paintOf(page, mapId, layer, "circle-radius")) === 6, "radius")
  })
  await page.screenshot({path: `${outDir}circle-loaded.png`})
  await step("circle: colour button and radius slider repaint in place", async () => {
    await colorButtons(page, mapId, "example-circle", layer, "circle-color", "orange", "#d9480f")
    await slide(page, "#example-circle-options input[name=radius]", 11)
    await wait(900)
    expect((await paintOf(page, mapId, layer, "circle-radius")) === 11, `radius ${await paintOf(page, mapId, layer, "circle-radius")}`)
  })
  await step("circle: a click on a circle names its country", async () => {
    await clickRendered(page, mapId, layer)
    expect((await text(page, "#assign-selected")) !== "—", "no selection")
    console.log(`     selected: ${await text(page, "#assign-selected")}`)
  })
  await page.screenshot({path: `${outDir}circle-after.png`})
  report(errors); await context.close()
}

checks.line = async () => {
  const mapId = "example-line-map", layer = "example-line-roads"
  const {page, context, errors} = await open("/components/line_layer", mapId)
  await step("line: draws the main roads, filtered, round caps", async () => {
    expect((await renderedCount(page, mapId, layer)) > 10, `rendered ${await renderedCount(page, mapId, layer)}`)
    expect((await layoutOf(page, mapId, layer, "line-cap")) === "round", "cap")
    const classes = await mapEval(page, mapId, "return [...new Set(map.queryRenderedFeatures({layers: [arg]}).map(f => f.properties.class))]", layer)
    expect(classes.every(c => ["motorway", "trunk", "primary"].includes(c)), json(classes))
  })
  await page.screenshot({path: `${outDir}line-loaded.png`})
  await step("line: colour, width and dashes repaint in place; no dashes goes back to solid", async () => {
    await colorButtons(page, mapId, "example-line", layer, "line-color", "red", "#c92a2a")
    await slide(page, "#example-line-options input[name=width]", 7)
    await page.click("#example-line-options input[name=dashed][type=checkbox]")
    await wait(1000)
    expect((await paintOf(page, mapId, layer, "line-width")) === 7, "width")
    expect(json(await paintOf(page, mapId, layer, "line-dasharray")) === "[2,1]", json(await paintOf(page, mapId, layer, "line-dasharray")))
    await page.screenshot({path: `${outDir}line-dashed.png`})
    await page.click("#example-line-options input[name=dashed][type=checkbox]")
    await wait(1000)
    expect((await paintOf(page, mapId, layer, "line-dasharray")) === undefined, json(await paintOf(page, mapId, layer, "line-dasharray")))
  })
  await step("line: a click on a road reports its class", async () => {
    await clickRendered(page, mapId, layer)
    expect(["motorway", "trunk", "primary"].includes(await text(page, "#assign-selected")), await text(page, "#assign-selected"))
  })
  report(errors); await context.close()
}

checks.fill = async () => {
  const mapId = "example-fill-map", layer = "example-fill-water"
  const {page, context, errors} = await open("/components/fill_layer", mapId)
  await step("fill: fills the water, with an outline", async () => {
    expect((await renderedCount(page, mapId, layer)) > 0, "nothing rendered")
    expect((await paintOf(page, mapId, layer, "fill-outline-color")) === "#1f2330", "outline")
  })
  await page.screenshot({path: `${outDir}fill-loaded.png`})
  await step("fill: colour, opacity and outline repaint in place", async () => {
    await colorButtons(page, mapId, "example-fill", layer, "fill-color", "purple", "#7c5cd6")
    await slide(page, "#example-fill-options input[name=opacity]", 0.9)
    await page.click("#example-fill-options input[name=outline][type=checkbox]")
    await wait(1000)
    expect((await paintOf(page, mapId, layer, "fill-opacity")) === 0.9, "opacity")
    expect((await paintOf(page, mapId, layer, "fill-outline-color")) === undefined, "outline still set")
  })
  await step("fill: a click on the water reports its class", async () => {
    await clickRendered(page, mapId, layer)
    expect((await text(page, "#assign-selected")) !== "—", "no selection")
    console.log(`     selected: ${await text(page, "#assign-selected")}`)
  })
  await page.screenshot({path: `${outDir}fill-after.png`})
  report(errors); await context.close()
}

checks.symbol = async () => {
  const mapId = "example-symbol-map", layer = "example-symbol-labels"
  const {page, context, errors} = await open("/components/symbol_layer", mapId)
  await step("symbol: labels the points of interest by name", async () => {
    expect((await renderedCount(page, mapId, layer)) > 5, `rendered ${await renderedCount(page, mapId, layer)}`)
    expect(json(await layoutOf(page, mapId, layer, "text-field")) === '["get","name"]', json(await layoutOf(page, mapId, layer, "text-field")))
  })
  await page.screenshot({path: `${outDir}symbol-loaded.png`})
  await step("symbol: text-field and text-size (layout) and colour (paint) change in place", async () => {
    await page.click("#example-symbol-field-class")
    await slide(page, "#example-symbol-options input[name=size]", 18)
    await wait(1000)
    expect(json(await layoutOf(page, mapId, layer, "text-field")) === '["get","class"]', json(await layoutOf(page, mapId, layer, "text-field")))
    expect((await layoutOf(page, mapId, layer, "text-size")) === 18, "size")
    await colorButtons(page, mapId, "example-symbol", layer, "text-color", "red", "#c92a2a")
  })
  await page.screenshot({path: `${outDir}symbol-after.png`})
  await step("symbol: a click on a label names it", async () => {
    await page.click("#example-symbol-field-name")
    await wait(1200)
    await clickRendered(page, mapId, layer)
    expect((await text(page, "#assign-selected")) !== "—", "no selection")
    console.log(`     selected: ${await text(page, "#assign-selected")}`)
  })
  report(errors); await context.close()
}

checks.heatmap = async () => {
  const mapId = "example-heatmap-map", layer = "example-heatmap-layer"
  const {page, context, errors} = await open("/components/heatmap_layer", mapId)
  await step("heatmap: on the map over loaded points of interest", async () => {
    expect(await mapEval(page, mapId, "return !!map.getLayer(arg)", layer), "no layer")
    const n = await mapEval(page, mapId, `return map.querySourceFeatures("example-heatmap-osm", {sourceLayer: "poi"}).length`)
    expect(n > 100, `points ${n}`)
    console.log(`     points of interest loaded: ${n}`)
    expect((await text(page, "#assign-on_map")) === "true", "layer:added not received")
  })
  await page.screenshot({path: `${outDir}heatmap-loaded.png`})
  await step("heatmap: the sliders repaint radius and intensity in place", async () => {
    await slide(page, "#example-heatmap-options input[name=radius]", 40)
    await slide(page, "#example-heatmap-options input[name=intensity]", 1.5)
    await wait(1000)
    expect((await paintOf(page, mapId, layer, "heatmap-radius")) === 40, "radius")
    expect((await paintOf(page, mapId, layer, "heatmap-intensity")) === 1.5, `intensity ${await paintOf(page, mapId, layer, "heatmap-intensity")}`)
  })
  await page.screenshot({path: `${outDir}heatmap-after.png`})
  report(errors); await context.close()
}

checks.extrusion = async () => {
  const mapId = "example-extrusion-map", layer = "example-extrusion-buildings"
  const {page, context, errors} = await open("/components/fill_extrusion_layer", mapId)
  await wait(4000)
  const height = () => paintOf(page, mapId, layer, "fill-extrusion-height")
  await step("extrusion: buildings extruded to render_height", async () => {
    expect((await renderedCount(page, mapId, layer)) > 20, `rendered ${await renderedCount(page, mapId, layer)}`)
    expect(json(await height()) === '["*",["get","render_height"],1]', json(await height()))
  })
  await page.screenshot({path: `${outDir}extrusion-loaded.png`, timeout: 120000})
  await step("extrusion: the scale slider and a colour repaint in place", async () => {
    await slide(page, "#example-extrusion-options input[name=scale]", 2.5)
    await colorButtons(page, mapId, "example-extrusion", layer, "fill-extrusion-color", "teal", "#0f8b8d")
    expect(json(await height()) === '["*",["get","render_height"],2.5]', json(await height()))
  })
  await step("extrusion: a click on a building reports its height", async () => {
    await clickRendered(page, mapId, layer)
    expect((await text(page, "#assign-selected")).endsWith(" m"), await text(page, "#assign-selected"))
    console.log(`     selected: ${await text(page, "#assign-selected")}`)
  })
  await page.screenshot({path: `${outDir}extrusion-after.png`, timeout: 120000})
  report(errors); await context.close()
}

checks.background = async () => {
  const mapId = "example-background-map", layer = "example-background-layer"
  const {page, context, errors} = await open("/components/background_layer", mapId)
  const order = () => mapEval(page, mapId, "return map.getStyle().layers.map(l => l.id)")
  await step("background: under the land, in the sea colour", async () => {
    expect(json(await order()) === json([layer, "example-background-land"]), json(await order()))
    expect((await paintOf(page, mapId, layer, "background-color")) === "#b9d9eb", "colour")
  })
  await page.screenshot({path: `${outDir}background-loaded.png`})
  await step("background: a colour and the opacity repaint it in place", async () => {
    await colorButtons(page, mapId, "example-background", layer, "background-color", "ink", "#1f2330")
    await slide(page, "#example-background-options input[name=opacity]", 0.5)
    await wait(900)
    expect((await paintOf(page, mapId, layer, "background-opacity")) === 0.5, "opacity")
    expect(json(await order()) === json([layer, "example-background-land"]), json(await order()))
  })
  await page.screenshot({path: `${outDir}background-after.png`})
  report(errors); await context.close()
}

checks.raster_layer = async () => {
  const mapId = "example-raster-layer-map", layer = "example-raster-layer-imagery"
  const {page, context, errors} = await open("/components/raster_layer", mapId)
  await step("raster_layer: the imagery is on top of the basemap at 0.7", async () => {
    const ids = await mapEval(page, mapId, "return map.getStyle().layers.map(l => l.id)")
    expect(ids[ids.length - 1] === layer, `top layer ${ids[ids.length - 1]}`)
    expect((await paintOf(page, mapId, layer, "raster-opacity")) === 0.7, "opacity")
  })
  await page.screenshot({path: `${outDir}raster-layer-loaded.png`})
  await step("raster_layer: the sliders repaint opacity, saturation and hue in place", async () => {
    await slide(page, "#example-raster-layer-options input[name=opacity]", 0.4)
    await slide(page, "#example-raster-layer-options input[name=saturation]", -1)
    await slide(page, "#example-raster-layer-options input[name=hue]", 180)
    await wait(1200)
    const v = await Promise.all(["raster-opacity", "raster-saturation", "raster-hue-rotate"].map(p => paintOf(page, mapId, layer, p)))
    expect(json(v) === "[0.4,-1,180]", json(v))
  })
  await page.screenshot({path: `${outDir}raster-layer-after.png`})
  report(errors); await context.close()
}

// The nested-slot check: markers written inside <.map>…</.map> follow the
// assigns and mount and unmount with :if (MaplibreX 0.2.0, #15).
checks.nested = async () => {
  const mapId = "example-map"
  const {page, context, errors} = await open("/components/map", mapId)
  const markerColor = id => hookEval(page, `example-map-place-${id}`, "const s = hook._maplibrex_marker; return s ? s.marker._color : null")
  const markersOnMap = () => page.$$eval(`#${mapId} .maplibregl-marker`, els => els.length)
  await step("nested: the three markers are siblings of the map element, on the map", async () => {
    const siblings = await page.$$eval("#example-map ~ [phx-hook=MarkerHook]", els => els.map(e => e.id))
    expect(siblings.length === 3, json(siblings))
    expect((await markersOnMap()) === 3, `markers on map ${await markersOnMap()}`)
    expect((await markerColor("madrid")) === "#7c5cd6" && (await markerColor("nairobi")) === "#63637a", `${await markerColor("madrid")} ${await markerColor("nairobi")}`)
  })
  await page.screenshot({path: `${outDir}nested-loaded.png`})
  await step("nested: a place change recolours the nested markers on the map", async () => {
    await page.click("#example-place-nairobi")
    await wait(2500)
    expect((await markerColor("nairobi")) === "#7c5cd6", `nairobi ${await markerColor("nairobi")}`)
    expect((await markerColor("madrid")) === "#63637a", `madrid ${await markerColor("madrid")}`)
    expect((await markersOnMap()) === 3, `markers on map ${await markersOnMap()}`)
    const fills = await page.$$eval(`#${mapId} .maplibregl-marker svg g[fill]`, els => els.map(e => e.getAttribute("fill")))
    expect(fills.filter(f => f === "#7c5cd6").length === 1, json(fills))
  })
  await page.screenshot({path: `${outDir}nested-nairobi.png`})
  await step("nested: :if unmounts them from the map and mounts them again", async () => {
    await page.click("#example-markers input[type=checkbox]")
    await wait(1000)
    expect((await markersOnMap()) === 0, `markers left ${await markersOnMap()}`)
    await page.click("#example-markers input[type=checkbox]")
    await wait(1200)
    expect((await markersOnMap()) === 3, `markers back ${await markersOnMap()}`)
    expect((await markerColor("nairobi")) === "#7c5cd6", "remounted with the current assign")
  })
  report(errors); await context.close()
}

// Library issues #35 and #36 on the marker example, fixed in MaplibreX 0.3.0:
// these steps expected the bugs until then.
checks.marker_issues = async () => {
  const mapId = "example-marker-map"
  const {page, context, errors} = await open("/components/marker", mapId)
  await step("marker #35: the open popup sits above its marker (fixed in 0.3.0)", async () => {
    await page.click(`#${mapId} .maplibregl-marker`)
    await wait(800)
    const m = await (await page.$(`#${mapId} .maplibregl-marker`)).boundingBox()
    const p = await (await page.$(`#${mapId} .maplibregl-popup`)).boundingBox()
    console.log(`     marker ${json(m)} popup ${json(p)}`)
    // MapLibre's marker popup offset puts the tip a few pixels into the pin's head.
    expect(p.y + p.height <= m.y + 4, `the popup covers the marker: popup bottom ${p.y + p.height}, marker top ${m.y} (#35)`)
    await page.screenshot({path: `${outDir}marker-35.png`})
    await page.click(`#${mapId} .maplibregl-popup-close-button`)
  })
  await step("marker #36: a popup added after mount is created (fixed in 0.3.0)", async () => {
    await page.click("#example-marker-add")
    await wait(1200)
    const created = await hookEval(page, "example-marker-pin-1", `
      const cfg = JSON.parse(hook.el.dataset.config)
      cfg.popup = {text: "added later"}
      hook.el.dataset.config = JSON.stringify(cfg)
      hook.updated()
      return !!hook._maplibrex_marker.marker.getPopup()`)
    expect(created, "no popup was created (#36)")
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
