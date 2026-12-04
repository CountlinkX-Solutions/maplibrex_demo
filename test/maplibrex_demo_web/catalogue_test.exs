defmodule MaplibrexDemoWeb.CatalogueTest do
  use ExUnit.Case, async: true

  alias MaplibrexDemoWeb.Catalogue
  alias MaplibrexDemoWeb.Catalogue.Component

  describe "sync with the library" do
    # The catalogue is written by hand, so this is what keeps it honest: every
    # component MaplibreX.Components delegates must be listed, and every listed
    # component must exist in the library.
    test "lists exactly the components MaplibreX.Components delegates" do
      library = Catalogue.library_components()
      catalogued = Map.new(Catalogue.components(), &{&1.name, &1.module})

      missing = Map.keys(library) -- Map.keys(catalogued)
      unknown = Map.keys(catalogued) -- Map.keys(library)

      assert missing == [], "components missing from the catalogue: #{inspect(missing)}"
      assert unknown == [], "catalogued components the library does not have: #{inspect(unknown)}"
    end

    test "points every component at the module the library delegates to" do
      library = Catalogue.library_components()

      for %Component{name: name, module: module} <- Catalogue.components() do
        assert library[name] == module,
               "#{name} is catalogued as #{inspect(module)}, the library delegates to #{inspect(library[name])}"
      end
    end

    test "every catalogued module documents its component with attrs" do
      for %Component{name: name, module: module} <- Catalogue.components() do
        assert %{^name => %{attrs: [_ | _]}} = module.__components__()
      end
    end
  end

  describe "components/0" do
    test "holds 38 components with unique names" do
      names = Enum.map(Catalogue.components(), & &1.name)

      assert length(names) == 38
      assert names == Enum.uniq(names)
    end

    test "gives every component a family, a summary and a known status" do
      family_ids = Enum.map(Catalogue.families(), & &1.id)

      for component <- Catalogue.components() do
        assert component.family in family_ids
        assert is_binary(component.summary) and component.summary != ""
        assert component.status in [:stable, :limited, :planned]
      end
    end

    test "justifies every non-stable status with at least one library issue" do
      for %Component{status: status} = component <- Catalogue.components(), status != :stable do
        assert [%{number: number, note: note} | _] = component.issues,
               "#{component.name} is #{status} without an issue"

        assert is_integer(number) and number > 0
        assert is_binary(note) and note != ""
      end
    end

    # Statuses on MaplibreX 0.8.0, the Hex release the demo runs, derived from
    # the library's open issues.
    test "records the statuses the library's open issues justify" do
      for component <- Catalogue.components() do
        assert component.status == :stable, "#{component.name} is #{component.status}"
      end
    end

    # #140: <.trail> is new in 0.6.0, and follows a marker or the points of a
    # geojson layer.
    test "marks stable what 0.6.0 added and no open issue limits" do
      assert %{status: :stable, issues: []} = Catalogue.fetch!(:trail)
    end

    # #121: <.draw> is new in 0.5.0, and #131 gives a drawn shape the
    # LiveView's id; #123: <.image> is new in 0.5.0, its pulse included.
    test "marks stable what 0.5.0 added and no open issue limits" do
      for name <- [:draw, :image] do
        assert %{status: :stable, issues: []} = Catalogue.fetch!(name)
      end
    end

    # #11: deck.gl draws with @deck.gl/maplibre, on maplibre-gl 5 and 6.
    # #14: the sky is MapLibre's, set with map.setSky().
    # #86: <.flow_layer> is new in 0.4.0.
    test "marks stable what 0.4.0 fixed or added and no open issue limits" do
      for name <- [:deckgl_layer, :sky, :flow_layer] do
        assert %{status: :stable, issues: []} = Catalogue.fetch!(name)
      end
    end

    test "marks stable what 0.2.0 fixed and no open issue limits" do
      for name <- ~w(circle_layer line_layer fill_layer symbol_layer heatmap_layer
                     fill_extrusion_layer background_layer hillshade_layer raster_layer
                     vector_tile_source raster_dem_source terrain control_button)a do
        assert %{status: :stable, issues: []} = Catalogue.fetch!(name)
      end
    end

    test "marks stable what 0.3.0 fixed and no open issue limits" do
      for name <- ~w(map marker popup geojson_layer raster_tile_source navigation_control
                     scale_control fullscreen_control geolocate_control attribution_control
                     terrain_control control control_group zoom_range custom_layer)a do
        assert %{status: :stable, issues: []} = Catalogue.fetch!(name)
      end
    end

    # 0.2.1 fixed the part of #28 about these two: their docs now list the
    # events their hooks send. The rest of #28 is about marker's docs.
    test "marks stable the image and video sources, whose events 0.2.1 documents" do
      for name <- [:image_source, :video_source] do
        assert %{status: :stable, issues: []} = Catalogue.fetch!(name)
      end
    end

    test "cites no issue the library has closed" do
      closed =
        [2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27] ++
          [28, 29, 34, 35, 36, 37, 38, 39, 40, 41, 42, 46, 48, 49, 50, 51, 56, 57, 58, 59] ++
          [60, 61, 65, 66, 67, 68, 72, 74, 75, 76, 77, 78, 80, 81, 82, 91] ++
          [11, 14, 45, 94, 114, 115, 120, 121, 122, 123, 125, 131] ++
          [136, 137, 138, 139, 140, 155, 156, 157, 161, 167, 180, 181, 185] ++
          [170, 171, 172, 173, 178, 163, 164, 175, 176, 193] ++
          [174, 177, 194, 202, 206, 212]

      for component <- Catalogue.components(), %{number: number} <- component.issues do
        refute number in closed, "#{component.name} cites closed issue ##{number}"
      end
    end
  end

  describe "examples" do
    test "the map has the reference example" do
      assert Catalogue.fetch!(:map).example == MaplibrexDemoWeb.Examples.MapExample
    end

    test "the components migrated from the old pages have their examples" do
      examples = %{
        marker: MaplibrexDemoWeb.Examples.MarkerExample,
        geojson_layer: MaplibrexDemoWeb.Examples.GeojsonLayerExample,
        navigation_control: MaplibrexDemoWeb.Examples.NavigationControlExample,
        scale_control: MaplibrexDemoWeb.Examples.ScaleControlExample,
        fullscreen_control: MaplibrexDemoWeb.Examples.FullscreenControlExample,
        raster_dem_source: MaplibrexDemoWeb.Examples.RasterDemSourceExample,
        hillshade_layer: MaplibrexDemoWeb.Examples.HillshadeLayerExample,
        terrain: MaplibrexDemoWeb.Examples.TerrainExample
      }

      for {name, example} <- examples do
        assert Catalogue.fetch!(name).example == example
      end
    end

    test "the components whose examples came with the 0.2.0 statuses have them" do
      examples = %{
        popup: MaplibrexDemoWeb.Examples.PopupExample,
        attribution_control: MaplibrexDemoWeb.Examples.AttributionControlExample,
        geolocate_control: MaplibrexDemoWeb.Examples.GeolocateControlExample,
        control: MaplibrexDemoWeb.Examples.ControlExample,
        control_button: MaplibrexDemoWeb.Examples.ControlButtonExample,
        control_group: MaplibrexDemoWeb.Examples.ControlGroupExample,
        zoom_range: MaplibrexDemoWeb.Examples.ZoomRangeExample,
        vector_tile_source: MaplibrexDemoWeb.Examples.VectorTileSourceExample,
        raster_tile_source: MaplibrexDemoWeb.Examples.RasterTileSourceExample,
        image_source: MaplibrexDemoWeb.Examples.ImageSourceExample,
        circle_layer: MaplibrexDemoWeb.Examples.CircleLayerExample,
        line_layer: MaplibrexDemoWeb.Examples.LineLayerExample,
        fill_layer: MaplibrexDemoWeb.Examples.FillLayerExample,
        symbol_layer: MaplibrexDemoWeb.Examples.SymbolLayerExample,
        heatmap_layer: MaplibrexDemoWeb.Examples.HeatmapLayerExample,
        fill_extrusion_layer: MaplibrexDemoWeb.Examples.FillExtrusionLayerExample,
        background_layer: MaplibrexDemoWeb.Examples.BackgroundLayerExample,
        raster_layer: MaplibrexDemoWeb.Examples.RasterLayerExample
      }

      for {name, example} <- examples do
        assert Catalogue.fetch!(name).example == example, "#{name} has no example"
      end
    end

    test "the components 0.5.0 adds have their examples" do
      assert Catalogue.fetch!(:draw).example == MaplibrexDemoWeb.Examples.DrawExample
      assert Catalogue.fetch!(:image).example == MaplibrexDemoWeb.Examples.ImageExample
    end

    # MaplibreX 0.8.0 adds a legend (#177) and a layer switcher (#206), with
    # the controls, after zoom_range, where the library's README lists them.
    test "lists the components 0.8.0 adds, stable, with the controls after zoom_range" do
      assert %{status: :stable, issues: [], family: :controls} = Catalogue.fetch!(:legend)
      assert %{status: :stable, issues: [], family: :controls} = Catalogue.fetch!(:layer_switcher)

      assert {%Component{name: :zoom_range}, %Component{name: :layer_switcher}} =
               Catalogue.neighbours(:legend)

      assert {%Component{name: :legend}, %Component{name: :terrain}} =
               Catalogue.neighbours(:layer_switcher)
    end

    test "the legend and the layer switcher have their examples" do
      assert Catalogue.fetch!(:legend).example == MaplibrexDemoWeb.Examples.LegendExample

      assert Catalogue.fetch!(:layer_switcher).example ==
               MaplibrexDemoWeb.Examples.LayerSwitcherExample
    end

    test "the component 0.6.0 adds has its example" do
      assert Catalogue.fetch!(:trail).example == MaplibrexDemoWeb.Examples.TrailExample
    end

    test "says why a working component has no example when its status does not" do
      assert %{example: nil, example_note: note} = Catalogue.fetch!(:video_source)
      assert note =~ "video"

      for %Component{example: example, example_note: note} <- Catalogue.components(), example do
        assert note == nil
      end
    end

    test "every example is a LiveView with its source on hand" do
      for %Component{example: example} <- Catalogue.components(), example do
        assert Code.ensure_loaded?(example)
        assert function_exported?(example, :mount, 3)
        assert [_ | _] = MaplibrexDemoWeb.Examples.Sources.files(example)
      end
    end
  end

  describe "families/0" do
    # The families of the library's README: 0.5.0 adds Images and Drawing.
    test "lists the nine families in reading order" do
      assert Enum.map(Catalogue.families(), & &1.id) ==
               ~w(map markers layers sources images controls three_d drawing advanced)a
    end

    test "puts the image under Images and the drawing under Drawing" do
      families = Map.new(Catalogue.families(), &{&1.id, &1})

      assert Enum.map(families.images.components, & &1.name) == [:image]
      assert Enum.map(families.drawing.components, & &1.name) == [:draw]
      assert families.images.label == "Images"
      assert families.drawing.label == "Drawing"
    end

    test "counts the components of each family and their statuses" do
      layers = Enum.find(Catalogue.families(), &(&1.id == :layers))

      assert layers.count == 11
      assert layers.statuses == %{stable: 11, limited: 0, planned: 0}
      assert Enum.map(layers.components, & &1.name) |> hd() == :geojson_layer

      assert Enum.sum(Enum.map(Catalogue.families(), & &1.count)) == 38
    end

    # The library's README lists `trail` with the layers, after raster_layer.
    test "puts the trail last among the layers" do
      layers = Enum.find(Catalogue.families(), &(&1.id == :layers))

      assert layers.components |> List.last() |> Map.fetch!(:name) == :trail
    end
  end

  describe "fetch/1" do
    test "finds a component by its string name" do
      assert {:ok, %Component{name: :marker}} = Catalogue.fetch("marker")
    end

    test "does not create atoms for unknown names" do
      assert Catalogue.fetch("no_such_component_xyz") == :error
    end
  end

  describe "status_counts/0" do
    test "adds up to the size of the catalogue" do
      counts = Catalogue.status_counts()

      assert counts.stable + counts.limited + counts.planned == 38
    end
  end

  describe "search/1" do
    test "matches on part of the name, ignoring case" do
      assert Enum.map(Catalogue.search("CIRCLE"), & &1.name) == [:circle_layer]
    end

    test "treats spaces as underscores" do
      assert Enum.map(Catalogue.search("tile source"), & &1.name) ==
               [:vector_tile_source, :raster_tile_source]
    end

    test "returns everything for a blank query" do
      assert length(Catalogue.search("  ")) == 38
    end

    test "returns nothing when no name matches" do
      assert Catalogue.search("zzz") == []
    end
  end

  describe "neighbours/1" do
    test "returns the previous and next component in catalogue order" do
      assert {nil, %Component{name: :marker}} = Catalogue.neighbours(:map)
      assert {%Component{name: :map}, %Component{name: :popup}} = Catalogue.neighbours(:marker)
      assert {%Component{name: :flow_layer}, nil} = Catalogue.neighbours(:custom_layer)
    end

    test "places the new families' components between their neighbours' families" do
      assert {%Component{name: :video_source}, %Component{name: :navigation_control}} =
               Catalogue.neighbours(:image)

      assert {%Component{name: :sky}, %Component{name: :deckgl_layer}} =
               Catalogue.neighbours(:draw)
    end

    test "places the trail between the raster layer and the first source" do
      assert {%Component{name: :raster_layer}, %Component{name: :vector_tile_source}} =
               Catalogue.neighbours(:trail)
    end
  end

  describe "scenarios/0" do
    test "names only catalogued components" do
      names = MapSet.new(Catalogue.components(), & &1.name)

      for scenario <- Catalogue.scenarios() do
        assert Enum.all?(scenario.components, &MapSet.member?(names, &1))
      end
    end

    test "every rebuilt scenario is a LiveView with its source on hand" do
      for %{module: module} <- Catalogue.scenarios(), module do
        assert Code.ensure_loaded?(module)
        assert function_exported?(module, :mount, 3)
        assert [_template, _module] = MaplibrexDemoWeb.Examples.Sources.files(module)
      end
    end

    test "every scenario of the old pages is rebuilt, and the later ones follow them" do
      assert Enum.map(Catalogue.scenarios(), & &1.id) ==
               [:terrain_3d, :heatmap, :buildings, :flow, :deckgl, :fleet, :zones, :clusters]

      for scenario <- Catalogue.scenarios() do
        assert scenario.module, "#{scenario.id} has no page"
        refute Map.has_key?(scenario, :legacy_path)
      end
    end
  end

  # The live fleet combines what MaplibreX 0.6.0 adds (#136 to #140), on
  # sample vehicles.
  test "the live fleet uses the marker, the layer and the trail, on sample data" do
    {:ok, fleet} = Catalogue.fetch_scenario("fleet")

    assert fleet.module == MaplibrexDemoWeb.Scenarios.FleetScenario
    assert fleet.sample_data
    assert [:map, :marker, :geojson_layer, :image, :trail] -- fleet.components == []
  end

  # The delivery zones show what MaplibreX 0.7.0 adds to the features of a
  # layer (#170, #171, #173), on sample zones.
  test "the delivery zones use the layer and a line layer over its source, on sample data" do
    {:ok, zones} = Catalogue.fetch_scenario("zones")

    assert zones.module == MaplibrexDemoWeb.Scenarios.ZonesScenario
    assert zones.sample_data
    assert [:map, :geojson_layer, :line_layer] -- zones.components == []
  end

  # The clustered places show what MaplibreX 0.7.0 adds to clusters (#178),
  # on sample places.
  test "the clustered places use the layer and a symbol layer over its source, on sample data" do
    {:ok, clusters} = Catalogue.fetch_scenario("clusters")

    assert clusters.module == MaplibrexDemoWeb.Scenarios.ClustersScenario
    assert clusters.sample_data
    assert [:map, :geojson_layer, :symbol_layer] -- clusters.components == []
  end

  describe "next_release/0" do
    # The issues of its Added, Changed and Fixed sections: #168 and #179,
    # which 0.8.0 closes too, are documentation, as #141 was for 0.6.0.
    test "reports 0.8.0 as published on Hex, with the issues it closes" do
      release = Catalogue.next_release()

      assert release.version == "0.8.0"
      assert release.state == :published

      assert release.items |> Enum.flat_map(& &1.issues) |> Enum.uniq() |> Enum.sort() ==
               [174, 177, 194, 202, 206, 212]
    end

    test "reports the release as published once Hex has it" do
      assert Catalogue.next_release("0.7.1").state == :merged
      assert Catalogue.next_release("0.8.0").state == :published
    end
  end

  describe "hex_release/0 and unreleased?/2" do
    test "the Hex release is a version" do
      assert {:ok, _version} = Version.parse(Catalogue.hex_release())
    end

    test "the Hex release is 0.8.0, the one the demo depends on" do
      assert Catalogue.hex_release() == "0.8.0"
    end

    test "a version ahead of the Hex release is unreleased" do
      assert Catalogue.unreleased?("0.2.0", "0.1.1")
      refute Catalogue.unreleased?("0.2.0", "0.2.0")
      refute Catalogue.unreleased?("0.1.1", "0.2.0")
    end

    test "a version that cannot be read is not called unreleased" do
      refute Catalogue.unreleased?("?", "0.1.1")
    end

    test "compares with the Hex release by default" do
      assert Catalogue.unreleased?("999.0.0")
      refute Catalogue.unreleased?(Catalogue.hex_release())
    end
  end

  describe "hex_requirement/1" do
    test "allows the release's minor version and later ones" do
      assert Catalogue.hex_requirement("0.2.0") == "~> 0.2.0"
      assert Catalogue.hex_requirement("0.3.1") == "~> 0.3.1"
      assert Catalogue.hex_requirement("1.4.2") == "~> 1.4.2"
    end

    test "is derived from the Hex release by default" do
      assert Catalogue.hex_requirement() == "~> #{Catalogue.hex_release()}"
    end
  end

  describe "fetch_scenario/1" do
    test "finds a scenario by its string id" do
      assert {:ok, %{id: :terrain_3d}} = Catalogue.fetch_scenario("terrain_3d")
    end

    test "does not create atoms for unknown ids" do
      assert Catalogue.fetch_scenario("no_such_scenario_xyz") == :error
    end
  end
end
