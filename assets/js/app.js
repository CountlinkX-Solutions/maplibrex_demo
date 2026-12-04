// Include phoenix_html to handle method=PUT/DELETE in forms and buttons.
import "phoenix_html"
// Establish Phoenix Socket and LiveView configuration.
import {Socket} from "phoenix"
import {LiveSocket} from "phoenix_live_view"
import topbar from "../vendor/topbar"
import {getVersion, setWorkerUrl} from "maplibre-gl"
import {MapHooks} from "maplibrex"
// <.draw>'s hook is not in MapHooks: it comes from its own entry point, which
// imports Terra Draw when the first <.draw> mounts. With esbuild's code
// splitting, Terra Draw is a chunk of its own that only the draw example loads.
import {DrawHooks} from "maplibrex/draw"
import {initTheme, effectiveTheme, ExampleTheme} from "./theme"
import {initShell} from "./shell"
import {PageRail} from "./page_rail"
import {HoverRow, HoveredRows} from "./hover_rows"

// maplibre-gl 6 starts its worker from maplibre-gl-worker.mjs, which
// `mix maplibrex.copy_worker` copies next to app.js. Left to itself, MapLibre
// looks for it next to the file its own code is in, which esbuild's code
// splitting can put in a chunk under chunks/. The `v` parameter keeps
// browsers from using a worker cached from another release.
setWorkerUrl(`/assets/js/maplibre-gl-worker.mjs?v=${getVersion()}`)

let csrfToken = document.querySelector("meta[name='csrf-token']").getAttribute("content")
let liveSocket = new LiveSocket("/live", Socket, {
  longPollFallbackMs: 2500,
  // A function, so every LiveView that joins, an example included, gets the
  // theme in effect at that moment: its basemap starts in the right theme.
  params: () => ({_csrf_token: csrfToken, theme: effectiveTheme()}),
  hooks: {...MapHooks, ...DrawHooks, PageRail, ExampleTheme, HoverRow, HoveredRows}
})

// Show progress bar on live navigation and form submits, in the accent colour.
topbar.config({barColors: {0: "#5b3fa6"}, shadowColor: "rgba(0, 0, 0, .2)"})
window.addEventListener("phx:page-loading-start", _info => topbar.show(300))
window.addEventListener("phx:page-loading-stop", _info => topbar.hide())

// No custom map glue is needed here: MaplibreX registers its own LiveView
// handlers, so `push_event(socket, "map:fly_to", %{...})` from a LiveView
// reaches the map directly.

initTheme()
initShell()

// connect if there are any LiveViews on the page
liveSocket.connect()

// expose liveSocket on window for web console debug logs and latency simulation:
// >> liveSocket.enableDebug()
// >> liveSocket.enableLatencySim(1000)  // enabled for duration of browser session
// >> liveSocket.disableLatencySim()
window.liveSocket = liveSocket
