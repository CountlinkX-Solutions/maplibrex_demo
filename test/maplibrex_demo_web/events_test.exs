defmodule MaplibrexDemoWeb.EventsTest do
  # Since MaplibreX 0.4.0 (#45) a component pushes only the events its
  # `events` attribute names, and none without it. Every example and
  # scenario names the events its LiveView handles, component by component,
  # and no other: these are the lists, by DOM id, of every component that
  # renders an `events` config when the page mounts.
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples
  alias MaplibrexDemoWeb.Scenarios

  @source_error ["source:error"]
  @map_error ["map:error"]
  @moved ["map:moved", "map:error"]

  @pages %{
    Examples.AttributionControlExample => %{"example-attribution-map" => @map_error},
    Examples.BackgroundLayerExample => %{
      "example-background-map" => @map_error,
      "example-background-layer" => [],
      "example-background-countries" => @source_error,
      "example-background-land" => []
    },
    Examples.CircleLayerExample => %{
      "example-circle-map" => @map_error,
      "example-circle-countries" => @source_error,
      "example-circle-layer" => ["layer:feature_clicked"]
    },
    Examples.ControlButtonExample => %{"example-control-button-map" => @moved},
    Examples.ControlExample => %{"example-control-map" => @map_error},
    Examples.CustomLayerExample => %{"example-custom-layer-map" => @map_error},
    Examples.ControlGroupExample => %{"example-control-group-map" => @moved},
    Examples.DrawExample => %{
      "example-draw-map" => @map_error,
      "example-draw" => [
        "draw:created",
        "draw:updated",
        "draw:deleted",
        "draw:started",
        "draw:cancelled",
        "draw:mode_changed"
      ]
    },
    Examples.FillExtrusionLayerExample => %{
      "example-extrusion-map" => @map_error,
      "example-extrusion-osm" => @source_error,
      "example-extrusion-buildings" => ["layer:feature_clicked"]
    },
    Examples.FillLayerExample => %{
      "example-fill-map" => @map_error,
      "example-fill-osm" => @source_error,
      "example-fill-water" => ["layer:feature_clicked"]
    },
    Examples.FullscreenControlExample => %{
      "example-fullscreen-map" => @map_error,
      "example-fullscreen" => ["fullscreen:entered", "fullscreen:exited"]
    },
    Examples.GeojsonLayerExample => %{
      "example-geojson-map" => @map_error,
      "example-geojson-points" => ["layer:feature_clicked"]
    },
    Examples.GeolocateControlExample => %{
      "example-geolocate-map" => @map_error,
      "example-geolocate" => [
        "geolocate:location_found",
        "geolocate:user_location_updated",
        "geolocate:location_error",
        "geolocate:tracking_started",
        "geolocate:tracking_stopped"
      ]
    },
    Examples.HeatmapLayerExample => %{
      "example-heatmap-map" => @map_error,
      "example-heatmap-osm" => @source_error,
      "example-heatmap-layer" => ["layer:added"]
    },
    Examples.HillshadeLayerExample => %{
      "example-hillshade-map" => @map_error,
      "example-hillshade-dem" => @source_error,
      "example-hillshade-layer" => ["layer:added", "layer:removed"]
    },
    Examples.ImageExample => %{
      "example-image-map" => @map_error,
      "example-image-vehicle" => [],
      "example-image-alert" => [],
      "example-image-vehicles" => [],
      "example-image-alerts" => []
    },
    Examples.ImageSourceExample => %{
      "example-image-map" => @map_error,
      "example-image-radar" => ["source:added", "source:error"],
      "example-image-layer" => []
    },
    Examples.LayerSwitcherExample => %{
      "example-layer-switcher-map" => @map_error,
      "example-layer-switcher-osm" => @source_error,
      "example-layer-switcher-water" => [],
      "example-layer-switcher-buildings" => [],
      "example-layer-switcher-roads" => [],
      "example-layer-switcher-rail" => [],
      "example-layer-switcher" => [
        "layer_switcher:base_changed",
        "layer_switcher:overlay_toggled"
      ]
    },
    Examples.LegendExample => %{
      "example-legend-map" => @map_error,
      "example-legend-osm" => @source_error,
      "example-legend-parks" => [],
      "example-legend-rail" => [],
      "example-legend-districts" => [],
      "example-legend-stations" => [],
      "example-legend-depot" => [],
      "example-legend" => ["legend:layer_toggled"]
    },
    Examples.LineLayerExample => %{
      "example-line-map" => @map_error,
      "example-line-osm" => @source_error,
      "example-line-roads" => ["layer:feature_clicked"]
    },
    Examples.MapExample => %{
      "example-map" => ["map:moved", "map:clicked", "map:error", "map:follow_ended"],
      "example-map-place-madrid" => [],
      "example-map-place-buenos_aires" => [],
      "example-map-place-nairobi" => []
    },
    Examples.MarkerExample => %{
      "example-marker-map" => @moved,
      "example-marker" => ["marker:drag_end"]
    },
    Examples.NavigationControlExample => %{
      "example-navigation-map" => @map_error,
      "example-navigation-fullscreen" => []
    },
    Examples.PopupExample => %{
      "example-popup-map" => @map_error,
      "example-popup" => ["popup:opened", "popup:closed"]
    },
    Examples.RasterDemSourceExample => %{
      "example-dem-map" => @map_error,
      "example-dem" => ["source:added", "source:data", "source:error"],
      "example-dem-hillshade" => []
    },
    Examples.RasterLayerExample => %{
      "example-raster-layer-map" => @map_error,
      "example-raster-layer-tiles" => @source_error,
      "example-raster-layer-imagery" => []
    },
    Examples.RasterTileSourceExample => %{
      "example-raster-map" => @map_error,
      "example-raster-tiles" => ["source:added", "source:data", "source:error"],
      "example-raster-tiles-layer" => []
    },
    Examples.ScaleControlExample => %{"example-scale-map" => @moved},
    Examples.SkyExample => %{
      "example-sky-map" => @moved,
      "sky-example-sky-map" => ["sky:enabled", "sky:disabled"]
    },
    Examples.SymbolLayerExample => %{
      "example-symbol-map" => @map_error,
      "example-symbol-osm" => @source_error,
      "example-symbol-labels" => ["layer:feature_clicked"]
    },
    Examples.TerrainExample => %{
      "example-terrain-map" => @moved,
      "example-terrain-dem" => [],
      "terrain-example-terrain-map" => ["terrain:enabled", "terrain:disabled", "terrain:error"]
    },
    Examples.VectorTileSourceExample => %{
      "example-vector-map" => @map_error,
      "example-vector-countries" => [
        "source:added",
        "source:data",
        "source:removed",
        "source:error"
      ],
      "example-vector-fill" => [],
      "example-vector-borders" => []
    },
    Examples.TrailExample => %{
      "example-trail-map" => ["map:loaded", "map:error"],
      "example-trail-courier" => []
    },
    Examples.ZoomRangeExample => %{"example-zoom-range-map" => @moved},
    Scenarios.BuildingsScenario => %{
      "scenario-buildings-map" => @map_error,
      "scenario-buildings-layer" => ["layer:feature_clicked"]
    },
    Scenarios.DeckglScenario => %{
      "scenario-deckgl-map" => @map_error,
      "scenario-deckgl-arcs" => ["deckgl:layer_loaded", "deckgl:click", "deckgl:error"]
    },
    Scenarios.HeatmapScenario => %{
      "scenario-heatmap-map" => @map_error,
      "scenario-heatmap-layer" => []
    },
    Scenarios.FlowScenario => %{
      "scenario-flow-map" => @map_error,
      "scenario-flow-layer" => ["flow:clicked", "flow:error"]
    },
    Scenarios.FleetScenario => %{
      "scenario-fleet-map" => ["map:loaded", "map:follow_ended", "map:error"],
      "scenario-fleet-truck" => [],
      "scenario-fleet-trucks" => ["layer:feature_clicked"],
      "scenario-fleet-VAN-1" => ["marker:clicked"],
      "scenario-fleet-VAN-2" => ["marker:clicked"],
      "scenario-fleet-VAN-3" => ["marker:clicked"],
      "scenario-fleet-legend" => []
    },
    Scenarios.ClustersScenario => %{
      "scenario-clusters-map" => @map_error,
      "scenario-clusters-places" => ["layer:feature_clicked"],
      "scenario-clusters-counts" => [],
      "scenario-clusters-legend" => []
    },
    Scenarios.ZonesScenario => %{
      "scenario-zones-map" => @map_error,
      "scenario-zones-areas" => ["layer:feature_clicked"],
      "scenario-zones-outlines" => [],
      "scenario-zones-names" => [],
      "scenario-zones-legend" => []
    },
    Scenarios.TerrainScenario => %{
      "scenario-terrain-map" => @moved,
      "scenario-terrain-dem" => @source_error,
      "scenario-hillshade-dem" => @source_error,
      "scenario-hillshade" => [],
      "terrain-scenario-terrain-map" => ["terrain:error"]
    }
  }

  # Every element with a hook config that has an `events` key, by id.
  defp events_by_id(html) do
    html
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("[phx-hook][data-config]")
    |> Enum.flat_map(fn element ->
      [id] = LazyHTML.attribute(element, "id")
      [config] = LazyHTML.attribute(element, "data-config")

      case Jason.decode!(config) do
        %{"events" => events} -> [{id, events}]
        _config -> []
      end
    end)
    |> Map.new()
  end

  for {module, expected} <- @pages do
    @module module
    @expected expected

    test "#{inspect(module)} names the events its LiveView handles", %{conn: conn} do
      {:ok, view, _html} = live_isolated(conn, @module, session: %{"locale" => "en"})

      assert events_by_id(render(view)) == @expected
    end
  end

  test "every example and scenario is listed" do
    examples =
      for %{example: example} when example != nil <- MaplibrexDemoWeb.Catalogue.components(),
          do: example

    scenarios = Enum.map(MaplibrexDemoWeb.Catalogue.scenarios(), & &1.module)

    assert Enum.sort(examples ++ scenarios) == Enum.sort(Map.keys(@pages))
  end

  test "the terrain control of the terrain example names its events", %{conn: conn} do
    {:ok, view, _html} =
      live_isolated(conn, Examples.TerrainExample, session: %{"locale" => "en"})

    view
    |> element("#example-terrain-options")
    |> render_change(%{
      "exaggeration" => "1.5",
      "pitch" => "70",
      "enabled" => "true",
      "control" => "true"
    })

    assert %{"example-terrain-control" => ["terrain_control:toggled", "terrain_control:error"]} =
             events_by_id(render(view))
  end
end
