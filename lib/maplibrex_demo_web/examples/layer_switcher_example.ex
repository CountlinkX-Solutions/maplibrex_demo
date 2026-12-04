defmodule MaplibrexDemoWeb.Examples.LayerSwitcherExample do
  @moduledoc """
  The example of `<.layer_switcher>`: Amsterdam from OpenFreeMap's tiles,
  with a switcher in the map's top-right corner. Its bases are three styles
  of OpenFreeMap, the two the page's themes use and a brighter one; its
  overlays are layers of the example, the main roads and the railways
  grouped under Transport, the water and the buildings on their own, the
  buildings off at first. Each entry has a `key` of its own, so that the
  events and what `remember` keeps do not change with the page's language.

  The page's theme switch gives the map a new `style`, as any LiveView may:
  that wins over the base the user chose, and the switcher shows the base
  of that style. A base chosen in the switcher stands as long as the theme
  does not change.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  # Demo plumbing, not needed in an application: applies the page's locale,
  # copies each map event to the page's Events tab and keeps @theme on the
  # page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  @openfreemap "https://tiles.openfreemap.org/styles/"

  # The bases: OpenFreeMap's styles by key. The map starts on the one of
  # the page's theme, which follows @theme.
  @bases [{"light", "positron"}, {"bright", "liberty"}, {"dark", "dark"}]

  defp basemap("dark"), do: @openfreemap <> "dark"
  defp basemap("light"), do: @openfreemap <> "positron"

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(base: nil, overlay: nil, map_error: nil)
      |> assign_options(false)

    {:ok, socket}
  end

  @impl true
  def handle_event("options", %{"open" => open}, socket) do
    {:noreply, assign_options(socket, open == "true")}
  end

  # The switcher changed the map in the browser, and says so.
  def handle_event("layer_switcher:base_changed", %{"key" => key}, socket) do
    {:noreply, assign(socket, :base, key)}
  end

  def handle_event(
        "layer_switcher:overlay_toggled",
        %{"key" => key, "visible" => visible},
        socket
      ) do
    {:noreply, assign(socket, :overlay, "#{key}: #{visible}")}
  end

  def handle_event(event, %{"error" => message}, socket)
      when event in ["map:error", "source:error"] do
    {:noreply, assign(socket, :map_error, message)}
  end

  defp assign_options(socket, open) do
    assign(socket, open: open, options: to_form(%{"open" => open}))
  end

  defp bases do
    for {key, style} <- @bases, do: {key, base_label(key), @openfreemap <> style}
  end

  defp base_label("light"), do: gettext("Light")
  defp base_label("bright"), do: gettext("Bright")
  defp base_label("dark"), do: gettext("Dark")
end
