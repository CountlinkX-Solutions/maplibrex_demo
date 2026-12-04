defmodule MaplibrexDemoWeb.Scenarios.FleetScenarioTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemo.Fleet
  alias MaplibrexDemoWeb.Scenarios.FleetScenario

  # The hooks only run in a browser. These tests drive the LiveView the way
  # the map, the markers and the clock would, and check what reaches each
  # component's data-config and data-geojson, and what is pushed to the
  # trucks' layer. The reports run on the server's clock, which starts once
  # the map has loaded: until then, "One report" sends them.

  @map "scenario-fleet-map"
  @trucks "scenario-fleet-trucks"

  defp mount_scenario(conn) do
    {:ok, view, _html} = live_isolated(conn, FleetScenario, session: %{"locale" => "en"})
    view
  end

  defp attribute(view, id, name) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("##{id}")
    |> LazyHTML.attribute(name)
    |> hd()
    |> Jason.decode!()
  end

  defp config(view, id), do: attribute(view, id, "data-config")

  defp van(id), do: "scenario-fleet-#{id}"

  defp pause(view), do: view |> element("#scenario-fleet-play") |> render_click()
  defp report(view), do: view |> element("#scenario-fleet-report") |> render_click()

  defp position(vehicles, id), do: Enum.find(vehicles, &(&1.id == id))

  describe "the fleet" do
    test "draws the vans as markers that move and turn over the report interval", %{conn: conn} do
      view = mount_scenario(conn)
      first = position(Fleet.vans(0), "VAN-1")

      assert has_element?(view, ~s(##{van("VAN-1")}[phx-hook="MarkerHook"]))

      assert %{
               "lngLat" => lng_lat,
               "rotation" => rotation,
               "transition" => 2000,
               "transitionMaxDistance" => 1000,
               "events" => ["marker:clicked"]
             } = config(view, van("VAN-1"))

      assert lng_lat == first.lng_lat
      assert rotation == first.heading

      for id <- ~w(VAN-2 VAN-3), do: assert(has_element?(view, "##{van(id)}"))
    end

    test "draws the trucks as one layer, an id on each, that moves its points and turns their icons",
         %{conn: conn} do
      view = mount_scenario(conn)

      assert %{
               "transition" => 2000,
               "transitionHeading" => "heading",
               "transitionMaxDistance" => 1000,
               "source" => %{"promoteId" => "vehicle_id"}
             } = config(view, @trucks)

      features = attribute(view, @trucks, "data-geojson")["features"]

      assert Enum.map(features, & &1["properties"]["vehicle_id"]) ==
               ~w(TRK-1 TRK-2 TRK-3 TRK-4 TRK-5)

      assert %{
               "layout" => %{
                 "icon-image" => "scenario-fleet-truck",
                 "icon-rotate" => ["get", "heading"]
               }
             } =
               config(view, @trucks)["layer"]
    end

    test "draws a trail behind each van, and one for the trucks' layer", %{conn: conn} do
      view = mount_scenario(conn)

      for id <- ~w(VAN-1 VAN-2 VAN-3) do
        assert %{"marker" => marker, "maxDistance" => 1000} = config(view, "#{van(id)}-trail")
        assert marker == van(id)
      end

      assert %{"layer" => @trucks, "beforeId" => @trucks} =
               config(view, "scenario-fleet-truck-trails")
    end

    test "labels its vehicles as sample data", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(view, "#scenario-fleet-sample-data")
    end
  end

  describe "reports" do
    test "a report moves the vans and pushes the trucks alone, leaving data as it was", %{
      conn: conn
    } do
      view = mount_scenario(conn)
      data = attribute(view, @trucks, "data-geojson")
      pause(view)

      report(view)

      assert config(view, van("VAN-1"))["lngLat"] == position(Fleet.vans(2), "VAN-1").lng_lat

      assert_push_event(view, "layer:update_data", %{layer_id: @trucks, update: features})
      assert length(features) == 5

      for feature <- features do
        truck = position(Fleet.trucks(2), feature.properties.vehicle_id)
        assert feature.geometry.coordinates == truck.lng_lat
        assert feature.properties.heading == truck.heading
      end

      assert attribute(view, @trucks, "data-geojson") == data
      assert has_element?(view, "#assign-reports", "1")
    end

    test "once the map has loaded, the server's clock sends a report every interval", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      render_hook(view, "map:loaded", %{})

      assert_push_event(view, "layer:update_data", %{layer_id: @trucks}, 5_000)
      refute config(view, van("VAN-1"))["lngLat"] == position(Fleet.vans(0), "VAN-1").lng_lat
    end

    test "paused, the clock sends nothing, and One report is the next one", %{conn: conn} do
      view = mount_scenario(conn)
      assert has_element?(view, "#scenario-fleet-report[disabled]")

      pause(view)
      assert has_element?(view, ~s(#scenario-fleet-play[aria-pressed="false"]))
      refute has_element?(view, "#scenario-fleet-report[disabled]")

      send(view.pid, {:tick, make_ref()})
      refute_push_event(view, "layer:update_data", _payload)
      assert has_element?(view, "#assign-reports", "0")
    end

    test "the interval is the time between reports and the transition", %{conn: conn} do
      view = mount_scenario(conn)
      pause(view)

      view |> element("#scenario-fleet-interval-5000") |> render_click()

      assert %{"transition" => 5000} = config(view, van("VAN-2"))
      assert %{"transition" => 5000} = config(view, @trucks)
      assert has_element?(view, ~s(#scenario-fleet-interval-5000[aria-pressed="true"]))
      assert has_element?(view, "#assign-interval", "5000")

      report(view)
      assert config(view, van("VAN-2"))["lngLat"] == position(Fleet.vans(5), "VAN-2").lng_lat
    end

    test "an interval it does not offer is ignored", %{conn: conn} do
      view = mount_scenario(conn)

      render_click(view, "interval", %{"ms" => "10"})

      assert has_element?(view, "#assign-interval", "2000")
    end
  end

  describe "following a van" do
    test "a click on a van follows it", %{conn: conn} do
      view = mount_scenario(conn)
      refute Map.has_key?(config(view, @map), "follow")
      assert has_element?(view, ~s(#scenario-fleet-following[data-following="false"]))

      render_hook(view, "marker:clicked", %{
        "markerId" => van("VAN-2"),
        "lngLat" => [-0.36, 39.48]
      })

      assert %{"follow" => follow} = config(view, @map)
      assert follow == van("VAN-2")
      assert has_element?(view, ~s(#scenario-fleet-following[data-following="true"]), "VAN-2")
      assert has_element?(view, ~s(#scenario-fleet-follow-VAN-2[aria-pressed="true"]))
      assert has_element?(view, ~s(##{van("VAN-2")} [data-followed]))
    end

    test "a button follows a van, and Stop following stops", %{conn: conn} do
      view = mount_scenario(conn)
      assert has_element?(view, "#scenario-fleet-stop[disabled]")

      view |> element("#scenario-fleet-follow-VAN-3") |> render_click()
      assert config(view, @map)["follow"] == van("VAN-3")

      view |> element("#scenario-fleet-stop") |> render_click()
      refute Map.has_key?(config(view, @map), "follow")
      assert has_element?(view, ~s(#scenario-fleet-following[data-following="false"]))
    end

    test "map:follow_ended clears following and says the user took the map", %{conn: conn} do
      view = mount_scenario(conn)
      view |> element("#scenario-fleet-follow-VAN-1") |> render_click()

      render_hook(view, "map:follow_ended", %{
        "mapId" => @map,
        "markerId" => van("VAN-1"),
        "reason" => "user"
      })

      refute Map.has_key?(config(view, @map), "follow")
      assert has_element?(view, ~s(#scenario-fleet-following[data-following="false"]))
      assert has_element?(view, "#assign-follow_ended", "user")
      refute has_element?(view, "[data-followed]")
    end

    test "a click on anything but a vehicle follows nothing", %{conn: conn} do
      view = mount_scenario(conn)

      render_hook(view, "marker:clicked", %{"markerId" => "elsewhere", "lngLat" => [0, 0]})
      render_click(view, "follow", %{"vehicle" => "TRK-9"})

      render_hook(view, "layer:feature_clicked", %{
        "layer_id" => "elsewhere",
        "feature" => %{"properties" => %{"vehicle_id" => "TRK-1"}}
      })

      refute Map.has_key?(config(view, @map), "follow")
    end
  end

  # MaplibreX 0.7.0: `follow` takes a feature of a <.geojson_layer> too,
  # as {layer_id, feature_id} (#172), and map:follow_ended then names the
  # layer and the feature. The truck followed is marked with feature state
  # (#170), and the small icons answer the pointer a little around them (#173).
  describe "following a truck" do
    defp click_truck(view, id) do
      render_hook(view, "layer:feature_clicked", %{
        "layer_id" => @trucks,
        "feature" => %{"id" => id, "properties" => %{"vehicle_id" => id, "heading" => 90}},
        "lngLat" => [-0.36, 39.48],
        "point" => [10, 20]
      })
    end

    test "the trucks' layer reports a click on a truck, with a pointer and a wider target", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      assert %{"events" => ["layer:feature_clicked"], "cursor" => "pointer", "hitWidth" => 10} =
               config(view, @trucks)
    end

    test "a click on a truck follows it, by the layer's id and the truck's vehicle_id", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      click_truck(view, "TRK-2")

      assert config(view, @map)["follow"] == %{"layerId" => @trucks, "featureId" => "TRK-2"}
      assert has_element?(view, ~s(#scenario-fleet-following[data-following="true"]), "TRK-2")
      assert has_element?(view, ~s(#scenario-fleet-follow-TRK-2[aria-pressed="true"]))
      assert has_element?(view, "#assign-followed", ~s({"#{@trucks}", "TRK-2"}))
    end

    test "a button follows a truck, and another a van, as markers and features take turns", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      view |> element("#scenario-fleet-follow-TRK-5") |> render_click()
      assert config(view, @map)["follow"] == %{"layerId" => @trucks, "featureId" => "TRK-5"}

      view |> element("#scenario-fleet-follow-VAN-1") |> render_click()
      assert config(view, @map)["follow"] == van("VAN-1")

      view |> element("#scenario-fleet-stop") |> render_click()
      refute Map.has_key?(config(view, @map), "follow")
    end

    test "the truck followed has the feature state followed, which its colour reads", %{
      conn: conn
    } do
      view = mount_scenario(conn)
      assert attribute(view, @trucks, "data-feature-state") == %{}

      followed? = ["boolean", ["feature-state", "followed"], false]
      paint = config(view, @trucks)["layer"]["paint"]
      assert ["case", ^followed?, "#d9480f", "#0f8b8d"] = paint["icon-color"]

      click_truck(view, "TRK-4")
      assert attribute(view, @trucks, "data-feature-state") == %{"TRK-4" => %{"followed" => true}}

      view |> element("#scenario-fleet-follow-VAN-2") |> render_click()
      assert attribute(view, @trucks, "data-feature-state") == %{}
    end

    test "map:follow_ended for a truck clears following and says the user took the map", %{
      conn: conn
    } do
      view = mount_scenario(conn)
      view |> element("#scenario-fleet-follow-TRK-1") |> render_click()

      render_hook(view, "map:follow_ended", %{
        "mapId" => @map,
        "layerId" => @trucks,
        "featureId" => "TRK-1",
        "reason" => "user"
      })

      refute Map.has_key?(config(view, @map), "follow")
      assert attribute(view, @trucks, "data-feature-state") == %{}
      assert has_element?(view, ~s(#scenario-fleet-following[data-following="false"]))
      assert has_element?(view, "#assign-follow_ended", "user")
    end
  end

  # MaplibreX 0.8.0 (#177): a legend, built from the fleet's palette, which
  # the vehicles, their trails and the legend's entries all read.
  describe "the legend" do
    defp legend_styles(view, selector) do
      view
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query("#scenario-fleet-legend-items #{selector}")
      |> LazyHTML.attribute("style")
    end

    test "is on the map, collapsible, in its bottom-left corner", %{conn: conn} do
      view = mount_scenario(conn)

      # The attribution goes to the top-right corner, so that at phone width
      # it does not open over the legend; the top-left corner has the label
      # that says what the map follows.
      assert %{"attributionControl" => false} = config(view, @map)
      assert %{"position" => "top-right"} = config(view, "scenario-fleet-attribution")

      assert has_element?(view, ~s(#scenario-fleet-legend[phx-hook="LegendHook"]))
      assert %{"position" => "bottom-left"} = config(view, "scenario-fleet-legend")
      assert has_element?(view, "#scenario-fleet-legend-title button[data-legend-toggle]")
    end

    test "draws the van, the truck and the truck followed in the colours the map draws them",
         %{conn: conn} do
      view = mount_scenario(conn)

      icons = legend_styles(view, "svg")
      assert icons == ["color: #7c5cd6", "color: #0f8b8d", "color: #d9480f"]

      ["case", _followed?, followed, truck] =
        config(view, @trucks)["layer"]["paint"]["icon-color"]

      assert {truck, followed} == {"#0f8b8d", "#d9480f"}
      assert has_element?(view, ~s(##{van("VAN-1")} svg[style="color: #7c5cd6"]))
    end

    test "draws the trails in their colours, and each trail entry hides and shows them", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      assert legend_styles(view, ".maplibrex-legend-shape-line") == [
               "background-color: #7c5cd6",
               "background-color: #0f8b8d"
             ]

      assert %{"line-color" => "#0f8b8d"} =
               config(view, "scenario-fleet-truck-trails")["paint"]

      vans = Jason.encode!(for id <- ~w(VAN-1 VAN-2 VAN-3), do: "#{van(id)}-trail")

      assert has_element?(view, ~s(#scenario-fleet-legend button[data-legend-layers='#{vans}']))

      assert has_element?(
               view,
               ~s(#scenario-fleet-legend button[data-legend-layers='["scenario-fleet-truck-trails"]'])
             )
    end
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#scenario-fleet-map-error[role="alert"]), "Failed to fetch")
  end
end
