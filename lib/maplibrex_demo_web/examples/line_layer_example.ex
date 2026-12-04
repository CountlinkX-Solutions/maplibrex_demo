defmodule MaplibrexDemoWeb.Examples.LineLayerExample do
  @moduledoc """
  The example of `<.line_layer>`: the main roads of OpenStreetMap, from
  OpenFreeMap's vector tiles, drawn over the basemap. Colour, width and
  dashes are paint set from the assigns. `hit_width` widens the roads'
  pointer target, so that a thin road is clicked without aiming at it: a
  pointer cursor shows where a click reaches, and the readout counts the
  clicks that arrive.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  # Demo plumbing, not needed in an application: applies the page's locale,
  # copies each map event to the page's Events tab and keeps @theme on the
  # page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/positron"

  @colors [
    {"purple", "#7c5cd6"},
    {"teal", "#0f8b8d"},
    {"orange", "#d9480f"},
    {"red", "#c92a2a"}
  ]

  # How far from a road, in pixels, the layer answers the pointer: nil
  # answers exactly over the line it draws.
  @hit_widths [nil, 8, 16]

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(color: "#7c5cd6", selected: nil, map_error: nil)
      |> assign(hit_width: nil, clicks: 0)
      |> assign_options(3, false)

    {:ok, socket}
  end

  @impl true
  def handle_event("color", %{"color" => color}, socket) do
    if Enum.any?(@colors, fn {_name, hex} -> hex == color end) do
      {:noreply, assign(socket, :color, color)}
    else
      {:noreply, socket}
    end
  end

  def handle_event("options", %{"width" => width, "dashed" => dashed}, socket) do
    case Integer.parse(width) do
      {width, _rest} -> {:noreply, assign_options(socket, width, dashed == "true")}
      :error -> {:noreply, socket}
    end
  end

  def handle_event("hit_width", %{"width" => width}, socket) do
    case Enum.find(@hit_widths, :none, &(hit_width_label(&1) == width)) do
      :none -> {:noreply, socket}
      hit_width -> {:noreply, assign(socket, :hit_width, hit_width)}
    end
  end

  # A click on a road, or within hit_width of one, carries its feature;
  # OpenMapTiles names its kind "class".
  def handle_event("layer:feature_clicked", %{"feature" => feature}, socket) do
    {:noreply,
     socket
     |> assign(:selected, feature["properties"]["class"])
     |> update(:clicks, &(&1 + 1))}
  end

  def handle_event(event, %{"error" => message}, socket)
      when event in ["map:error", "source:error"] do
    {:noreply, assign(socket, :map_error, message)}
  end

  # Without dashes the property is left out, and MaplibreX sets it back to
  # MapLibre's default: a solid line.
  defp paint(color, width, dashed) do
    paint = %{"line-color" => color, "line-width" => width, "line-opacity" => 0.85}
    if dashed, do: Map.put(paint, "line-dasharray", [2, 1]), else: paint
  end

  defp assign_options(socket, width, dashed) do
    assign(socket,
      width: width,
      dashed: dashed,
      options: to_form(%{"width" => width, "dashed" => dashed})
    )
  end

  defp colors, do: @colors

  defp hit_widths, do: @hit_widths

  defp hit_width_label(nil), do: "nil"
  defp hit_width_label(width), do: Integer.to_string(width)
end
