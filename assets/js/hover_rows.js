// Rows of a list beside a map that light a feature of a layer, and light up
// while the pointer is over that feature on the map. Both are in the
// library's JavaScript API guide ("Hover"); the delivery zones scenario uses
// them.

// LiveView has no binding for the pointer entering an element: this runs the
// JS command a row renders in `data-hover` as the pointer enters it, and the
// one in `data-unhover` as it leaves. The row renders them with a layer
// component's `hover/2` and `unhover/1`, such as
// `data-hover={GeoJSONLayer.hover("zones", zone.code)}`.
export const HoverRow = {
  mounted() {
    const run = attribute => this.liveSocket.execJS(this.el, this.el.getAttribute(attribute))
    this.el.addEventListener("mouseenter", () => run("data-hover"))
    this.el.addEventListener("mouseleave", () => run("data-unhover"))
  }
}

// On a list whose rows carry `data-feature-id`: lights the row of the feature
// under the pointer on the map, for the layers `data-layers` names, from the
// `maplibrex:feature_hovered` event each layer dispatches when that feature
// changes, with `null` for none. Several layers can hover the same features,
// such as a zone's fill and its outline: a row is lit while any of them
// holds its feature. The light is a style rule outside the LiveView, which
// a patch of the list leaves alone, as a class added to a row would not be.
// It looks like the pointer over the row itself; a pressed row stays as it is.
export const HoveredRows = {
  mounted() {
    this.layers = new Set(this.el.dataset.layers.split(" "))
    this.hovered = new Map()
    this.style = document.head.appendChild(document.createElement("style"))

    this.onHovered = ({detail}) => {
      if (!this.layers.has(detail.layer_id)) return
      this.hovered.set(detail.layer_id, detail.feature_id)

      const lit = new Set([...this.hovered.values()].filter(id => id !== null))
      const list = `#${CSS.escape(this.el.id)}`
      this.style.textContent = [...lit]
        .map(id => `${list} [data-feature-id="${CSS.escape(String(id))}"]:not([aria-pressed="true"])`)
        .map(row => `${row} { border-color: var(--color-ink-subtle); background-color: var(--color-surface); }`)
        .join("\n")
    }

    window.addEventListener("maplibrex:feature_hovered", this.onHovered)
  },

  destroyed() {
    window.removeEventListener("maplibrex:feature_hovered", this.onHovered)
    this.style.remove()
  }
}
