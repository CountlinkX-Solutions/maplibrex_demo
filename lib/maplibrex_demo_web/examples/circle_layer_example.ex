defmodule MaplibrexDemoWeb.Examples.CircleLayerExample do
  @moduledoc """
  The example of `<.circle_layer>`: the point of every country in MapLibre's
  demo tiles drawn as a circle, whose colour and radius are paint set from
  the assigns, with a click coming back as `layer:feature_clicked`.

  The country clicked is selected through feature state: the layer's
  `feature_state` gives its point `selected: true`, which the ring's paint
  reads, and the source takes each point's id from its name (`promote_id`).
  With `hover`, the point under the pointer is lit in the browser, with
  nothing sent to the server.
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

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(color: "#7c5cd6", selected: nil, map_error: nil)
      |> assign_radius(6)

    {:ok, socket}
  end

  # Driven from the server: paint is an assign, so a new value repaints the
  # layer in place.

  @impl true
  def handle_event("color", %{"color" => color}, socket) do
    if Enum.any?(@colors, fn {_name, hex} -> hex == color end) do
      {:noreply, assign(socket, :color, color)}
    else
      {:noreply, socket}
    end
  end

  def handle_event("options", %{"radius" => radius}, socket) do
    case Integer.parse(radius) do
      {radius, _rest} -> {:noreply, assign_radius(socket, radius)}
      :error -> {:noreply, socket}
    end
  end

  # A click on a circle carries the feature under the pointer: its country
  # is selected.
  def handle_event("layer:feature_clicked", %{"feature" => feature}, socket) do
    {:noreply, assign(socket, :selected, feature["properties"]["NAME"])}
  end

  def handle_event("clear", _params, socket), do: {:noreply, assign(socket, :selected, nil)}

  def handle_event(event, %{"error" => message}, socket)
      when event in ["map:error", "source:error"] do
    {:noreply, assign(socket, :map_error, message)}
  end

  # The selected country as feature state: its id, the name the source
  # promotes, to `selected: true`. An empty map when none is selected, so
  # the layer takes the state off.
  defp selection(nil), do: %{}
  defp selection(name), do: %{name => %{selected: true}}

  # The ring: the ink of the page's theme around the selected point, and a
  # wider white one around the point under the pointer.
  defp paint(color, radius, theme) do
    selected? = ["boolean", ["feature-state", "selected"], false]
    hovered? = ["boolean", ["feature-state", "hover"], false]

    %{
      "circle-color" => color,
      "circle-radius" => radius,
      "circle-stroke-color" => ["case", selected?, ink(theme), "#ffffff"],
      "circle-stroke-width" => ["case", selected?, 3, hovered?, 3, 1.5]
    }
  end

  defp ink("dark"), do: "#e8e9f1"
  defp ink("light"), do: "#1f2330"

  defp assign_radius(socket, radius) do
    assign(socket, radius: radius, options: to_form(%{"radius" => radius}))
  end

  defp colors, do: @colors
end
