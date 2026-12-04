defmodule MaplibrexDemoWeb.Scenarios.ZonesScenario do
  @moduledoc """
  Delivery zones: six sample zones around Valencia, made up for the demo,
  drawn by their outline and listed beside the map.

  The zones are one GeoJSON fill layer whose fill draws nothing at rest
  (`fill-opacity` 0) yet answers the pointer in the whole of each zone,
  and a `<.line_layer>` over its source that draws their outlines, as the
  library documents hollow polygons. Each zone's id is its code
  (`promote_id`).

    * The zone selected, from its row or with a click inside it, has the
      feature state `selected`, given by the layer's `feature_state`.
    * An alert is raised and cleared on the selected zone with the push
      `layer:set_feature_state`, which sends that zone's state alone.
    * `hover` on both layers lights the zone under the pointer, inside it
      or within the outline's `hit_width`; a row lights its zone from
      outside the map with `GeoJSONLayer.hover/2` and `unhover/1`, and the
      row of the zone under the pointer lights up, from the
      `maplibrex:feature_hovered` event the window hears. Both run in the
      browser (the `HoverRow` and `HoveredRows` hooks of
      `assets/js/hover_rows.js`), with nothing sent to the server.
    * Each zone's name is drawn once, well inside it, by a symbol layer
      over the areas' label points (`label_points`, `"<id>-labels"`).
    * A legend says what the outlines' colours mean: the outlines' paint
      and the legend's lines come from one palette.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  alias MaplibreX.Components.GeoJSONLayer

  # Demo plumbing, not needed in an application: applies the page's locale
  # and keeps @theme on the page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/positron"

  @centre [-0.3763, 39.4699]

  # Metres per degree of longitude and of latitude around the centre.
  @east_metres 111_320 * :math.cos(39.4699 * :math.pi() / 180)
  @north_metres 110_574

  # Sample data: each zone's code and its centre, in metres east and north
  # of the centre of Valencia. A zone is a hexagon about 1.6 km across,
  # made irregular by the scale of each corner.
  @zones [
    {"Z-1", {-1900, 950}},
    {"Z-2", {0, 1100}},
    {"Z-3", {1900, 950}},
    {"Z-4", {-1900, -950}},
    {"Z-5", {0, -1100}},
    {"Z-6", {1900, -950}}
  ]
  @radius 800
  @corners [1.0, 0.88, 1.06, 0.94, 1.0, 0.9]

  # The outlines' palette, once: a zone at rest, one selected or under the
  # pointer, one with an alert. The outline's paint and the legend's lines
  # both read it.
  @outline_colors %{zone: "#0f8b8d", lit: "#7c5cd6", alert: "#c92a2a"}

  # The names' ink and halo, of the page's theme.
  defp ink("dark"), do: "#e8e9f1"
  defp ink("light"), do: "#1f2330"
  defp halo("dark"), do: "#12141b"
  defp halo("light"), do: "#ffffff"

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(selected: nil, alerts: MapSet.new(), map_error: nil)
      # The zones, once: they never change, so LiveView never sends them again.
      |> assign(:zones, feature_collection())

    {:ok, socket}
  end

  # A row selects its zone, or, when it is selected, takes the selection
  # off: the layer's feature_state follows @selected.
  @impl true
  def handle_event("select", %{"code" => code}, socket) do
    cond do
      code == socket.assigns.selected -> {:noreply, assign(socket, :selected, nil)}
      code in codes() -> {:noreply, assign(socket, :selected, code)}
      true -> {:noreply, socket}
    end
  end

  # A click anywhere inside a zone carries its feature, whose code is its id.
  def handle_event("layer:feature_clicked", %{"feature" => feature}, socket) do
    code = feature["properties"]["code"]
    {:noreply, if(code in codes(), do: assign(socket, :selected, code), else: socket)}
  end

  # An alert on the selected zone goes to the layer as a push of that zone's
  # state alone; a nil value takes the key off. @alerts keeps them for the
  # rows and the buttons.
  def handle_event("raise_alert", _params, socket) do
    %{selected: code, alerts: alerts} = socket.assigns

    if code && code not in alerts do
      {:noreply,
       socket
       |> assign(:alerts, MapSet.put(alerts, code))
       |> push_event("layer:set_feature_state", %{
         layer_id: "scenario-zones-areas",
         states: %{code => %{alert: true}}
       })}
    else
      {:noreply, socket}
    end
  end

  def handle_event("clear_alert", _params, socket) do
    %{selected: code, alerts: alerts} = socket.assigns

    if code in alerts do
      {:noreply,
       socket
       |> assign(:alerts, MapSet.delete(alerts, code))
       |> push_event("layer:set_feature_state", %{
         layer_id: "scenario-zones-areas",
         states: %{code => %{alert: nil}}
       })}
    else
      {:noreply, socket}
    end
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # The selected zone as feature state: its code to `selected: true`. An
  # empty map when none is selected, so the layer takes the state off.
  defp selection(nil), do: %{}
  defp selection(code), do: %{code => %{selected: true}}

  # The fill draws nothing but the selected zone's tint: at fill-opacity 0
  # it still answers the pointer in the whole zone, as MapLibre looks at no
  # opacity when it finds the features under the pointer.
  defp area_paint do
    %{
      "fill-color" => "#7c5cd6",
      "fill-opacity" => ["case", ["boolean", ["feature-state", "selected"], false], 0.2, 0]
    }
  end

  # The outline reads the state the layers set on the zones' source: red
  # for an alert, purple while the zone is selected or under the pointer,
  # teal otherwise.
  defp outline_paint do
    lit = [
      "any",
      ["boolean", ["feature-state", "selected"], false],
      ["boolean", ["feature-state", "hover"], false]
    ]

    %{
      "line-color" => [
        "case",
        ["boolean", ["feature-state", "alert"], false],
        @outline_colors.alert,
        lit,
        @outline_colors.lit,
        @outline_colors.zone
      ],
      "line-width" => ["case", lit, 4, 2]
    }
  end

  # What the legend says of each colour, in its order.
  defp outline_entries do
    [
      {@outline_colors.zone, gettext("Zone")},
      {@outline_colors.lit, gettext("Selected or under the pointer")},
      {@outline_colors.alert, gettext("Alert")}
    ]
  end

  # The names: the paint follows the page's theme, the halo its ground.
  defp name_paint(theme) do
    %{"text-color" => ink(theme), "text-halo-color" => halo(theme), "text-halo-width" => 1.5}
  end

  defp feature_collection do
    %{"type" => "FeatureCollection", "features" => Enum.with_index(@zones, &feature/2)}
  end

  defp zone_name("Z-1"), do: gettext("North-west")
  defp zone_name("Z-2"), do: gettext("North")
  defp zone_name("Z-3"), do: gettext("North-east")
  defp zone_name("Z-4"), do: gettext("South-west")
  defp zone_name("Z-5"), do: gettext("South")
  defp zone_name("Z-6"), do: gettext("South-east")

  # A hexagon around the zone's centre, each corner at its own scale of the
  # radius, the scales turned by the zone's place in the list.
  defp feature({code, {east, north}}, index) do
    scales = Enum.slice(@corners ++ @corners, index, 6)
    [lng, lat] = @centre

    ring =
      for {scale, corner} <- Enum.with_index(scales) do
        angle = corner * :math.pi() / 3
        x = east + @radius * scale * :math.cos(angle)
        y = north + @radius * scale * :math.sin(angle)
        [Float.round(lng + x / @east_metres, 6), Float.round(lat + y / @north_metres, 6)]
      end

    %{
      "type" => "Feature",
      "geometry" => %{"type" => "Polygon", "coordinates" => [ring ++ [hd(ring)]]},
      "properties" => %{"code" => code, "name" => zone_name(code)}
    }
  end

  defp codes, do: Enum.map(@zones, &elem(&1, 0))

  defp centre, do: @centre

  defp alerts_label(alerts) do
    if Enum.empty?(alerts), do: "—", else: alerts |> Enum.sort() |> Enum.join(", ")
  end
end
