// Checks, in a real browser, three unreleased MaplibreX changes on the demo:
//   #66 a <.popup> shows its slot's own elements (ids once, bindings work),
//   #65 a popup without a position does not open, and opens once it has one,
//   #72 the library's keyframes no longer override Tailwind's animate-spin.
//   node test/browser/checks/popup-slot.mjs [check ...]
//   BASE_URL=http://localhost:4010 node test/browser/checks/popup-slot.mjs   (another server)
// Prints ok/FAIL lines, the console errors and warnings of each page, and
// exits non-zero when a check fails. The server must run the library
// checkout under test (MAPLIBREX_PATH), restarted after its Elixir changes.
import {base, outDir, launchBrowser, step, fail, wait, waitForMap, expect, json, runChecks, finish} from "../support/harness.mjs"

const browser = await launchBrowser()

const MAP = "example-popup-map", POPUP = "example-popup", SLOT = "example-popup-content"

// Samples, every frame, whether the popup is on the map with the slot in it,
// and records each `.maplibregl-popup` taken off the map, so a check can
// tell a popup that flickered closed or showed an empty frame.
const watchFrames = () => {
  window.__watch = {on: false, frames: 0, bad: [], removed: 0}
  const tick = () => {
    const w = window.__watch
    if (w.on) {
      w.frames++
      const slot = document.getElementById("example-popup-content")
      const popup = document.querySelector("#example-popup-map .maplibregl-popup")
      if (!popup || !slot || !popup.contains(slot)) w.bad.push({t: Math.round(performance.now()), popup: !!popup, slotIn: !!(popup && slot && popup.contains(slot))})
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
  const observe = () => {
    const map = document.getElementById("example-popup-map")
    if (!map) return setTimeout(observe, 100)
    new MutationObserver(records => {
      for (const r of records) for (const n of r.removedNodes) {
        if (n.nodeType === 1 && (n.matches(".maplibregl-popup") || n.querySelector(".maplibregl-popup")) && window.__watch.on) window.__watch.removed++
      }
    }).observe(map, {childList: true, subtree: true})
  }
  document.addEventListener("DOMContentLoaded", observe)
}

async function open(path, {colorScheme = "light"} = {}) {
  const context = await browser.newContext({viewport: {width: 1440, height: 900}, colorScheme})
  const page = await context.newPage()
  page.setDefaultTimeout(30000)
  const errors = [], warnings = [], sent = []
  page.on("console", m => {
    if (m.type() === "error") errors.push(`console: ${m.text()}`)
    if (m.type() === "warning") warnings.push(m.text())
  })
  page.on("pageerror", e => errors.push(`pageerror: ${e.message}`))
  // Every LiveView event the page pushes, by name ("like", "popup:closed").
  page.on("websocket", ws => ws.on("framesent", f => {
    try {
      const [, , , kind, payload] = JSON.parse(f.payload)
      if (kind === "event") sent.push(payload.event)
    } catch (_) {}
  }))
  await page.addInitScript(watchFrames)
  await page.goto(base + path, {waitUntil: "networkidle", timeout: 60000})
  return {page, context, errors, warnings, sent}
}

async function popupPage(options) {
  const p = await open("/components/popup", options)
  await p.page.waitForSelector(`#${MAP} canvas`, {timeout: 20000})
  await p.page.waitForSelector(`#${MAP} .maplibregl-popup #${SLOT}`, {timeout: 20000})
  await waitForMap(p.page, MAP)
  await wait(1500)
  return p
}

// Runs `body` (a function body using `hook` and `arg`) with the LiveView hook of element `id`.
const hookEval = (page, id, body, arg) =>
  page.evaluate(([id, body, arg]) => {
    return new Function("hook", "arg", body)(window.__liveHook(id), arg)
  }, [id, body, arg])

const isOpen = page => hookEval(page, POPUP, "return hook._maplibrex_popup.popup.isOpen()")
const text = (page, selector) => page.$eval(selector, el => el.innerText.trim())

// Where the slot is and whether every id in it exists once in the document.
const where = page => page.evaluate(([MAP, POPUP, SLOT]) => {
  const slots = document.querySelectorAll(`[id="${SLOT}"]`)
  const slot = slots[0]
  const ids = slot ? [slot.id, ...[...slot.querySelectorAll("[id]")].map(e => e.id)] : []
  const repeated = ids.filter(id => document.querySelectorAll(`[id="${CSS.escape(id)}"]`).length !== 1)
  const all = [...document.querySelectorAll("[id]")].map(e => e.id)
  const dupes = [...new Set(all.filter((id, i) => all.indexOf(id) !== i))]
  const popup = document.querySelector(`#${MAP} .maplibregl-popup`)
  return {
    slots: slots.length,
    ids: ids.length,
    repeated,
    dupes,
    popups: document.querySelectorAll(".maplibregl-popup").length,
    inPopup: !!(popup && slot && popup.contains(slot)),
    home: !!(slot && slot.parentElement && slot.parentElement.id === POPUP),
    placeholders: document.querySelectorAll("maplibrex-popup-placeholder").length,
    bodies: document.querySelectorAll("maplibrex-popup-body").length,
    text: slot ? slot.innerText.replace(/\s+/g, " ").trim() : null
  }
}, [MAP, POPUP, SLOT])

const idsOnce = w => w.slots === 1 && w.repeated.length === 0 && w.dupes.length === 0
const shownOnce = async page => {
  const w = await where(page)
  expect(idsOnce(w) && w.inPopup && w.popups === 1, `slot ${json(w)}`)
  expect(await isOpen(page), "isOpen() is false")
  return w
}

// The point of the map the popup is anchored to: its tip, which a popup
// that moved or was rebuilt elsewhere would not keep.
const tip = page => page.$eval(`#${MAP} .maplibregl-popup`, el => {
  const r = el.getBoundingClientRect()
  const t = el.querySelector(".maplibregl-popup-tip").getBoundingClientRect()
  return {box: [r.x, r.y, r.width, r.height].map(Math.round), tip: [Math.round(t.x + t.width / 2), Math.round(t.y + t.height / 2)], cls: el.className}
})

async function until(what, test, timeout = 5000) {
  const end = Date.now() + timeout
  let last
  while (Date.now() < end) {
    last = await test()
    if (last === true) return
    await wait(50)
  }
  throw new Error(`${what}: ${json(last)} after ${timeout} ms`)
}
const untilText = (page, selector, expected, timeout) =>
  until(`${selector} is ${json(expected)}`, async () => {
    const t = await text(page, selector).catch(e => `(${e.message.split("\n")[0]})`)
    return t === expected || t
  }, timeout)

const likes = n => (n === 1 ? "1 like" : `${n} likes`)
const like = async (page, n) => {
  await page.click("#example-popup-like")
  await untilText(page, "#example-popup-likes", likes(n))
  await shownOnce(page)
}

// What the OpenFreeMap styles make MapLibre say: missing sprite images, a null in an expression.
const KNOWN_BASEMAP = [/^Image "[^"]+" could not be loaded/, /^Expected value to be of type number, but found null instead/]
function report(path, errors, warnings, {expectedWarnings = []} = {}) {
  const relevant = errors.filter(e => !e.includes("favicon"))
  const unknown = [...new Set(warnings)].filter(w => !KNOWN_BASEMAP.some(re => re.test(w)) && !expectedWarnings.some(re => re.test(w)))
  console.log(`     ${path}: ${relevant.length} console error(s), ${warnings.length} warning(s), ${unknown.length} not from the basemap`)
  for (const e of relevant) console.log(`       ${e.slice(0, 300)}`)
  for (const w of unknown) console.log(`       warning: ${w.slice(0, 300)}`)
  if (relevant.length) fail("console", `errors on ${path}`)
}

const checks = {}

checks.content = async () => {
  const {page, context, errors, warnings, sent} = await popupPage()

  await step("#66 at mount: the slot is in the MapLibre popup, a placeholder at home, every id once", async () => {
    const w = await shownOnce(page)
    expect(w.placeholders === 1 && w.bodies === 1, json(w))
    expect(await page.$eval(`#${POPUP}`, el => !!el.querySelector(":scope > maplibrex-popup-placeholder")), "no placeholder in the component's element")
    console.log(`     ${w.ids} ids in the slot, text ${json(w.text)}`)
    // The elements themselves, to tell later whether the popup still shows these or copies.
    await page.evaluate(() => { window.__nodes = {like: document.getElementById("example-popup-like"), input: document.getElementById("example-popup-note-text")} })
  })

  await step("#66 the like button is visible, inside .maplibregl-popup", async () => {
    const inside = await page.$eval("#example-popup-like", el => !!el.closest(".maplibregl-popup"))
    const box = await (await page.$("#example-popup-like")).boundingBox()
    expect(inside && box && box.width > 0 && box.height > 0, `inside ${inside}, box ${json(box)}`)
    expect(await page.isVisible("#example-popup-like"), "not visible")
  })

  await step("#66 five clicks: each sends like, the count shows in the open popup, which neither moves nor flickers", async () => {
    const before = await tip(page)
    const from = sent.length
    await page.evaluate(() => { Object.assign(window.__watch, {on: true, frames: 0, bad: [], removed: 0}) })
    for (let n = 1; n <= 5; n++) {
      await like(page, n)
      const after = await tip(page)
      expect(json(after.tip) === json(before.tip), `click ${n}: tip ${json(before.tip)} -> ${json(after.tip)} (box ${json(before.box)} -> ${json(after.box)})`)
      expect(after.box[3] === before.box[3], `click ${n}: height ${before.box[3]} -> ${after.box[3]}`)
    }
    await wait(300)
    const w = await page.evaluate(() => { window.__watch.on = false; return window.__watch })
    const events = sent.slice(from)
    expect(events.filter(e => e === "like").length === 5, `events ${json(events)}`)
    expect(!events.some(e => e.startsWith("popup:")), `popup events ${json(events)}`)
    expect(w.bad.length === 0 && w.removed === 0, `frames ${w.frames}, bad ${json(w.bad.slice(0, 5))}, popups removed ${w.removed}`)
    expect((await text(page, "#assign-likes")) === "5", `@likes ${await text(page, "#assign-likes")}`)
    console.log(`     ${w.frames} frames sampled, none without the popup or its content; tip stayed at ${json(before.tip)}`)
  })

  // The popup shows the very elements LiveView rendered, not copies of them.
  const sameNodes = async when => {
    const same = await page.evaluate(() => ({
      like: document.getElementById("example-popup-like") === window.__nodes.like,
      input: document.getElementById("example-popup-note-text") === window.__nodes.input
    }))
    expect(same.like && same.input, `${when}: ${json(same)}`)
  }
  await step("#66 after the clicks the popup still holds the elements it was mounted with", () => sameNodes("after the clicks"))

  const NOTE = "Lovely views"
  await step(`#66 typing ${json(NOTE)}: focus stays in the input through every phx-change, nothing dropped or doubled`, async () => {
    await page.click("#example-popup-note-text")
    const from = sent.length
    const seen = []
    await page.evaluate(() => { Object.assign(window.__watch, {on: true, frames: 0, bad: [], removed: 0}) })
    for (let i = 0; i < NOTE.length; i++) {
      await page.keyboard.type(NOTE[i])
      await wait(90)
      const s = await page.evaluate(() => {
        const a = document.activeElement
        return {id: a && a.id, value: a && a.value, caret: a && a.selectionStart, inPopup: !!(a && a.closest(".maplibregl-popup"))}
      })
      seen.push(s)
      expect(s.id === "example-popup-note-text" && s.inPopup, `after key ${i + 1} the focus is on ${json(s)}`)
      expect(NOTE.startsWith(s.value) && s.value.length >= i + 1 && s.caret === s.value.length, `after key ${i + 1}: ${json(s)}`)
    }
    await untilText(page, "#example-popup-note-length", `${NOTE.length}/40`)
    const final = await page.$eval("#example-popup-note-text", el => ({value: el.value, focused: document.activeElement === el}))
    const w = await page.evaluate(() => { window.__watch.on = false; return window.__watch })
    expect(final.value === NOTE && final.focused, json(final))
    const changes = sent.slice(from).filter(e => e === "note").length
    expect(changes === NOTE.length, `${changes} phx-change events for ${NOTE.length} keys`)
    expect(w.bad.length === 0 && w.removed === 0, `bad frames ${json(w.bad.slice(0, 5))}, popups removed ${w.removed}`)
    await shownOnce(page)
    console.log(`     ${changes} note events, value ${json(final.value)}, still focused`)
  })

  await page.$eval("[data-example-frame]", el => el.scrollIntoView({block: "center"}))
  await (await page.$("[data-example-frame]")).screenshot({path: `${outDir}popup-light.png`})

  await step("#66 Enter submits: save_note reaches the server, the note shows in the readout, the popup stays", async () => {
    const from = sent.length
    await page.keyboard.press("Enter")
    await untilText(page, "#assign-note", NOTE)
    expect(sent.slice(from).includes("save_note"), `events ${json(sent.slice(from))}`)
    await shownOnce(page)
    const focus = await page.evaluate(() => document.activeElement && document.activeElement.id)
    console.log(`     focus after the submit: ${json(focus)}`)
  })

  await step("#66 a click on the label focuses the input in the popup", async () => {
    await page.evaluate(() => document.activeElement && document.activeElement.blur())
    await page.click('label[for="example-popup-note-text"]')
    const id = await page.evaluate(() => document.activeElement && document.activeElement.id)
    expect(id === "example-popup-note-text", `focus on ${json(id)}`)
  })

  // Keys faster than the round trips, over a selection: patches land mid-typing.
  const FAST = "Roma, quick!"
  let typed = NOTE
  await step(`#66 fast typing ${json(FAST)} (10 ms a key) over the selected text: focus kept, value exact`, async () => {
    const from = sent.length
    await page.keyboard.press("Control+A")
    await page.keyboard.type(FAST, {delay: 10})
    await untilText(page, "#example-popup-note-length", `${FAST.length}/40`)
    await wait(500)
    const final = await page.$eval("#example-popup-note-text", el => ({value: el.value, focused: document.activeElement === el, caret: el.selectionStart}))
    expect(final.value === FAST && final.focused && final.caret === FAST.length, json(final))
    typed = FAST
    console.log(`     ${sent.slice(from).filter(e => e === "note").length} note events, ${json(final)}`)
  })

  const closed = async () => {
    await page.click(`#${MAP} .maplibregl-popup-close-button`)
    await until("closed by its X", async () => !(await isOpen(page)) || "still open")
    await wait(600)
    const w = await where(page)
    expect(w.popups === 0 && w.home && idsOnce(w), `after closing: ${json(w)}`)
    expect(w.placeholders === 0 && w.bodies === 0, `leftover elements: ${json(w)}`)
    await untilText(page, "#assign-open", "false")
  }

  await step("#66 closed with its X: no .maplibregl-popup left, the slot back home, no placeholder, ids once", closed)

  await step("#66 reopened by the open command: content back in the popup, once, and it still works", async () => {
    await page.click("#example-popup-cmd-open")
    await until("reopened", async () => (await isOpen(page)) || "closed")
    await wait(300)
    const w = await shownOnce(page)
    expect(w.text.includes(likes(5)), w.text)
    const value = await page.$eval("#example-popup-note-text", el => el.value)
    expect(value === typed, `the note's text is ${json(value)}, not ${json(typed)}`)
    await sameNodes("after closing and reopening")
    await like(page, 6)
  })

  await step("#66 closed with its X again, then reopened by the open checkbox (a server round trip): same", async () => {
    await closed()
    await page.click("#example-popup-options input[type=checkbox]")
    await until("reopened by the checkbox", async () => (await isOpen(page)) || "closed")
    await wait(300)
    await shownOnce(page)
    await like(page, 7)
  })

  await step("#66 a new anchor rebuilds the popup: still open, the content moved into the new one, once", async () => {
    await page.click("#example-popup-anchor-top")
    await until("anchor top", async () => (await tip(page)).cls.includes("anchor-top") || (await tip(page)).cls)
    await wait(300)
    await shownOnce(page)
    await like(page, 8)
    await page.click("#example-popup-anchor-auto")
    await wait(800)
    await shownOnce(page)
    await sameNodes("after two rebuilds")
  })

  await step("#66 a new place re-renders the content in the open popup", async () => {
    await page.click("#example-popup-place-pantheon")
    await until("Pantheon in the popup", async () => (await where(page)).text.includes("Pantheon") || (await where(page)).text)
    await wait(800)
    const w = await shownOnce(page)
    expect(w.text.includes(likes(8)), w.text)
  })

  await step("#66 the page's own LiveView patches (Events tab and back): the popup stays open, content intact", async () => {
    await page.click("#tab-events")
    await page.waitForURL(/tab=events/)
    await wait(500)
    await page.click("#tab-preview")
    await page.waitForURL(url => !/tab=/.test(url.href))
    await wait(800)
    await shownOnce(page)
    await like(page, 9)
  })

  // The OpenFreeMap styles have no name: the background layer tells them apart.
  const style = () => hookEval(page, MAP, "const m = hook._maplibrex.map, s = m.getStyle(); return {name: s && s.layers[0] && JSON.stringify(s.layers[0].paint), layers: s && s.layers.length, loaded: m.isStyleLoaded()}")
  await step("#66 theme switch to dark (a new basemap) with the popup open: still open, content intact", async () => {
    const before = await style()
    await page.click('#theme-switch [data-theme-choice="dark"]')
    await until("dark basemap", async () => { const s = await style(); return (s.name !== before.name && s.loaded) || s }, 15000)
    await wait(1500)
    await shownOnce(page)
    await like(page, 10)
    await sameNodes("after the basemap switch")
    console.log(`     basemap ${json(before.name)} -> ${json((await style()).name)}`)
  })
  // The focus ring in the dark theme, on the popup's white: reported, not asserted.
  await page.keyboard.press("Tab")
  const ring = await page.evaluate(() => {
    const a = document.activeElement, cs = getComputedStyle(a)
    return {on: a.id, outline: `${cs.outlineStyle} ${cs.outlineWidth} ${cs.outlineColor}`}
  })
  console.log(`     dark theme, focus on ${json(ring.on)}: outline ${ring.outline}`)
  await page.$eval("[data-example-frame]", el => el.scrollIntoView({block: "center"}))
  await (await page.$("[data-example-frame]")).screenshot({path: `${outDir}popup-dark.png`})
  await step("#66 theme switch back to light: same", async () => {
    const before = await style()
    await page.click('#theme-switch [data-theme-choice="light"]')
    await until("light basemap", async () => { const s = await style(); return (s.name !== before.name && s.loaded) || s }, 15000)
    await wait(1500)
    await shownOnce(page)
  })

  await step("live navigation away (marker) and back: the popup example works again, nothing left behind", async () => {
    await page.click("#sidebar-item-marker")
    await page.waitForSelector("#example-marker-map canvas", {timeout: 20000})
    await wait(1000)
    const left = await page.evaluate(() => ({
      popups: document.querySelectorAll(".maplibregl-popup").length,
      slots: document.querySelectorAll("#example-popup-content").length,
      placeholders: document.querySelectorAll("maplibrex-popup-placeholder").length
    }))
    expect(left.slots === 0 && left.placeholders === 0, `on the marker page: ${json(left)}`)
    await page.click("#sidebar-item-popup")
    await page.waitForSelector(`#${MAP} .maplibregl-popup #${SLOT}`, {timeout: 20000})
    await waitForMap(page, MAP)
    await wait(1500)
    await shownOnce(page)
    await like(page, 1)
  })

  await step("the language switch navigates (a full page load, not a patch): the page comes back in Spanish, popup working", async () => {
    const link = await page.$eval('a[href*="locale=es"]', a => ({href: a.getAttribute("href"), phx: a.getAttribute("data-phx-link")}))
    expect(!link.phx, `the language link is a LiveView link: ${json(link)}`)
    await Promise.all([page.waitForNavigation({waitUntil: "networkidle"}), page.click('a[href*="locale=es"]')])
    await page.waitForSelector(`#${MAP} .maplibregl-popup #${SLOT}`, {timeout: 20000})
    await waitForMap(page, MAP)
    await wait(1000)
    await shownOnce(page)
    expect((await text(page, "#example-popup-like")) === "Me gusta", await text(page, "#example-popup-like"))
    await page.click("#example-popup-like")
    await untilText(page, "#example-popup-likes", "1 me gusta")
    await Promise.all([page.waitForNavigation({waitUntil: "networkidle"}), page.click('a[href*="locale=en"]')])
  })

  report("/components/popup", errors, warnings)
  await context.close()
}

// A probe popup with no position, mounted by the library's own PopupHook on
// the example's map: the example always has a lng_lat, so #65 cannot be
// shown through it. The probe's pushEvent records what it would push. Its
// config names the events, as the component renders them for
// `events={["popup:opened", "popup:closed"]}`: since MaplibreX 0.4.0 (#45) a
// hook pushes only the events its config names.
const mountProbe = (page, id, config) => page.evaluate(([id, config]) => {
  const el = document.createElement("div")
  el.id = id
  el.style.display = "none"
  el.dataset.config = JSON.stringify({id, mapId: "example-popup-map", maxWidth: "240px", closeButton: true, closeOnClick: false, closeOnMove: false, anchor: "auto", events: ["popup:opened", "popup:closed"], ...config})
  el.innerHTML = `<div id="${id}-content" data-popup-content style="display: contents;"><p>Probe ${id}</p></div>`
  document.body.appendChild(el)
  const ctx = {el, pushed: [], pushEvent(event) { this.pushed.push(event); return Promise.resolve() }, handleEvent() {}}
  window.__probes = window.__probes || {}
  window.__probes[id] = ctx
  window.liveSocket.hooks.PopupHook.mounted.call(ctx)
}, [id, config])

const probe = (page, id, action, arg) => page.evaluate(([id, action, arg]) => {
  const ctx = window.__probes[id]
  const Hook = window.liveSocket.hooks.PopupHook
  if (action === "dispatch") ctx.el.dispatchEvent(new CustomEvent(`maplibrex:popup_${arg.name}`, {detail: {popup_id: id, ...arg.detail}}))
  if (action === "render") {
    // What a LiveView patch of the element does: the hook's beforeUpdate, a new data-config, updated.
    Hook.beforeUpdate.call(ctx)
    ctx.el.dataset.config = JSON.stringify({...JSON.parse(ctx.el.dataset.config), ...arg})
    Hook.updated.call(ctx)
  }
  if (action === "destroy") { Hook.destroyed.call(ctx); ctx.el.remove() }
  const state = ctx._maplibrex_popup
  const shown = [...document.querySelectorAll(".maplibregl-popup")].some(p => p.innerText.includes(`Probe ${id}`))
  return {open: state ? state.popup.isOpen() : null, pushed: [...ctx.pushed], shown}
}, [id, action, arg])

checks.no_position = async () => {
  const {page, context, errors, warnings} = await popupPage()
  const noPosition = id => warnings.filter(w => w.includes(`"${id}"`) && w.includes("no position"))

  await step("#65 a popup with no position: toggle leaves it closed, pushes nothing, warns once", async () => {
    await mountProbe(page, "probe-a", {open: false})
    await wait(300)
    expect(noPosition("probe-a").length === 0, `warned at mount: ${json(noPosition("probe-a"))}`)
    const s = await probe(page, "probe-a", "dispatch", {name: "toggle"})
    await wait(300)
    expect(s.open === false && !s.shown, `after toggle ${json(s)}`)
    expect(!s.pushed.includes("popup:opened"), `pushed ${json(s.pushed)}`)
    expect(noPosition("probe-a").length === 1, `${noPosition("probe-a").length} warnings: ${json(noPosition("probe-a"))}`)
    console.log(`     warning: ${noPosition("probe-a")[0]}`)
  })

  await step("#65 then a lng_lat with open true: it opens there, with popup:opened", async () => {
    const s = await probe(page, "probe-a", "render", {lngLat: [12.4922, 41.8902], open: true})
    await wait(300)
    expect(s.open === true && s.shown, json(s))
    expect(s.pushed.includes("popup:opened"), `pushed ${json(s.pushed)}`)
    expect(noPosition("probe-a").length === 1, `${noPosition("probe-a").length} warnings`)
    await probe(page, "probe-a", "destroy")
  })

  await step("#65 open true from the start, no lng_lat: stays closed (one warning), opens when the lng_lat arrives", async () => {
    await mountProbe(page, "probe-b", {open: true})
    await wait(500)
    let s = await probe(page, "probe-b", "state")
    expect(s.open === false && !s.shown && !s.pushed.includes("popup:opened"), json(s))
    expect(noPosition("probe-b").length === 1, `${noPosition("probe-b").length} warnings`)
    s = await probe(page, "probe-b", "render", {lngLat: [12.4769, 41.8986]})
    await wait(300)
    expect(s.open === true && s.shown, json(s))
    await probe(page, "probe-b", "destroy")
  })

  await step("#65 set_location then toggle: opens at that location", async () => {
    await mountProbe(page, "probe-c", {open: false})
    await probe(page, "probe-c", "dispatch", {name: "set_location", detail: {lng_lat: [12.4833, 41.9009]}})
    const s = await probe(page, "probe-c", "dispatch", {name: "toggle"})
    await wait(300)
    expect(s.open === true && s.shown && s.pushed.includes("popup:opened"), json(s))
    expect(noPosition("probe-c").length === 0, `${noPosition("probe-c").length} warnings`)
    await probe(page, "probe-c", "destroy")
  })

  report("/components/popup (#65 probes)", errors, warnings, {expectedWarnings: [/has no position to open at/]})
  await context.close()
}

checks.spin = async () => {
  const {page, context, errors, warnings} = await open("/components/popup")
  await step("#72 Tailwind's animate-spin turns about the element's centre (no translate from the library)", async () => {
    const r = await page.evaluate(() => {
      const walk = (rules, out) => {
        for (const rule of rules) {
          if (rule.type === CSSRule.KEYFRAMES_RULE) out.push({name: rule.name, css: rule.cssText.replace(/\s+/g, " ")})
          if (rule.cssRules) walk(rule.cssRules, out)
        }
        return out
      }
      const keyframes = []
      for (const sheet of document.styleSheets) { try { walk(sheet.cssRules, keyframes) } catch (_) {} }
      const el = document.createElement("span")
      el.className = "motion-safe:animate-spin"
      Object.assign(el.style, {position: "fixed", left: "200px", top: "200px", width: "40px", height: "40px", display: "block"})
      document.body.appendChild(el)
      const name = getComputedStyle(el).animationName
      const anim = el.getAnimations()[0]
      anim.pause()
      anim.currentTime = 125 // an eighth of the 1 s turn: 45 degrees
      const box = el.getBoundingClientRect()
      const transform = getComputedStyle(el).transform
      el.style.animation = "none"
      const still = el.getBoundingClientRect()
      el.remove()
      return {
        name, transform,
        centre: [box.x + box.width / 2, box.y + box.height / 2],
        still: [still.x + still.width / 2, still.y + still.height / 2],
        spin: keyframes.filter(k => k.name === "spin"),
        library: keyframes.filter(k => k.name.startsWith("maplibrex"))
      }
    })
    console.log(`     animation-name ${r.name}, transform at 45deg ${r.transform}`)
    console.log(`     @keyframes spin: ${json(r.spin.map(k => k.css))}`)
    console.log(`     library keyframes: ${json(r.library.map(k => k.name))}`)
    expect(r.name === "spin", `animation-name ${r.name}`)
    expect(r.spin.length === 1 && !/translate/.test(r.spin[0].css), `spin keyframes ${json(r.spin)}`)
    const m = r.transform.match(/matrix\(([^)]+)\)/)
    const [, , , , e, f] = m ? m[1].split(",").map(Number) : []
    expect(m && Math.abs(e) < 0.01 && Math.abs(f) < 0.01, `translation in ${r.transform}`)
    expect(Math.abs(r.centre[0] - r.still[0]) < 0.5 && Math.abs(r.centre[1] - r.still[1]) < 0.5, `centre ${json(r.centre)} vs still ${json(r.still)}`)
  })
  await step("#72 the library's .maplibrex-map.loading spinner uses maplibrex-loading-spin, centred", async () => {
    const r = await page.evaluate(() => {
      const el = document.createElement("div")
      el.className = "maplibrex-map loading"
      Object.assign(el.style, {position: "fixed", left: "300px", top: "300px", width: "200px", height: "200px"})
      document.body.appendChild(el)
      const cs = getComputedStyle(el, "::after")
      const border = parseFloat(cs.borderTopWidth), width = parseFloat(cs.width)
      const out = {name: cs.animationName, transform: cs.transform, size: cs.boxSizing === "border-box" ? width : width + 2 * border}
      el.remove()
      return out
    })
    console.log(`     ::after animation-name ${r.name}, transform ${r.transform}, ${r.size} px box`)
    expect(r.name === "maplibrex-loading-spin", json(r))
    const m = r.transform.match(/matrix\(([^)]+)\)/)
    const [, , , , e, f] = m ? m[1].split(",").map(Number) : []
    // translate(-50%, -50%) rotate(...): the translation is half the box, whatever the angle.
    expect(m && Math.abs(e + r.size / 2) < 0.5 && Math.abs(f + r.size / 2) < 0.5, `translation in ${r.transform}`)
  })
  report("/components/popup (#72)", errors, warnings)
  await context.close()
}

await runChecks(checks)
await finish(browser)
