defmodule MaplibrexDemoWeb.Scenarios.ClustersScenarioTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Scenarios.ClustersScenario

  # The hooks only run in a browser. These tests drive the LiveView the way
  # the layer would, and check what reaches each component's data-config and
  # what is pushed to the layer. What MaplibreX 0.7.0 adds (#178): a cluster
  # opens on a click (cluster_expand_on_click), the click names the cluster,
  # and the push layer:cluster_leaves asks for its places, which the layer
  # gives back in layer:cluster_leaves_loaded.

  @layer "scenario-clusters-places"

  defp mount_scenario(conn) do
    {:ok, view, _html} = live_isolated(conn, ClustersScenario, session: %{"locale" => "en"})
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

  defp click_cluster(view, id, count) do
    render_hook(view, "layer:feature_clicked", %{
      "layer_id" => @layer,
      "feature" => %{
        "id" => id,
        "properties" => %{"cluster" => true, "cluster_id" => id, "point_count" => count}
      },
      "cluster_id" => id,
      "point_count" => count,
      "lngLat" => [-9.14, 38.72],
      "point" => [10, 20]
    })
  end

  defp place(id, [lng, lat]) do
    %{
      "type" => "Feature",
      "id" => id,
      "geometry" => %{"type" => "Point", "coordinates" => [lng, lat]},
      "properties" => %{"place_id" => id}
    }
  end

  defp leaves_loaded(view, cluster_id, ref, places, offset \\ 0) do
    render_hook(view, "layer:cluster_leaves_loaded", %{
      "layer_id" => @layer,
      "layerId" => @layer,
      "cluster_id" => cluster_id,
      "limit" => 10,
      "offset" => offset,
      "ref" => ref,
      "features" => places
    })
  end

  describe "the places" do
    test "are one clustered circle layer, with ids, that opens a cluster on a click", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      assert %{
               "source" => %{"cluster" => true, "promoteId" => "place_id"},
               "clusterExpandOnClick" => true,
               "events" => ["layer:feature_clicked"],
               "cursor" => "pointer"
             } = config(view, @layer)

      features = attribute(view, @layer, "data-geojson")["features"]

      assert length(features) == 400
      assert hd(features)["properties"]["place_id"] == "P-001"
      assert List.last(features)["properties"]["place_id"] == "P-400"
    end

    test "tell clusters from single places by point_count", %{conn: conn} do
      view = mount_scenario(conn)

      paint = config(view, @layer)["layer"]["paint"]

      assert ["case", ["has", "point_count"] | _] = paint["circle-radius"]
      assert ["case", ["has", "point_count"] | _] = paint["circle-color"]
    end

    test "have each cluster's count drawn by a symbol layer over the layer's source", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      assert %{
               "sourceId" => "scenario-clusters-places-source",
               "filter" => ["has", "point_count"],
               "layout" => %{"text-field" => ["get", "point_count_abbreviated"]}
             } = config(view, "scenario-clusters-counts")
    end

    test "are labelled as sample data", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(view, "#scenario-clusters-sample-data")
    end
  end

  describe "listing a cluster's places" do
    test "a click on a cluster asks the layer for its first ten places", %{conn: conn} do
      view = mount_scenario(conn)

      click_cluster(view, 7, 42)

      assert_push_event(view, "layer:cluster_leaves", %{
        layer_id: @layer,
        cluster_id: 7,
        limit: 10,
        offset: 0,
        ref: 1
      })

      assert has_element?(view, "#assign-cluster_id", "7")
      assert has_element?(view, "#assign-point_count", "42")
    end

    test "the places the layer gives are listed beside the map", %{conn: conn} do
      view = mount_scenario(conn)
      click_cluster(view, 7, 42)

      leaves_loaded(view, 7, 1, [
        place("P-003", [-9.14562, 38.72011]),
        place("P-017", [-9.1, 38.7])
      ])

      assert has_element?(view, "#scenario-clusters-place-P-003", "38.72011, -9.14562")
      assert has_element?(view, "#scenario-clusters-place-P-017")
      assert has_element?(view, "#scenario-clusters-listing", "1–10 / 42")
      assert has_element?(view, "#assign-listed", "2")
    end

    test "an answer to an earlier request is dropped", %{conn: conn} do
      view = mount_scenario(conn)
      click_cluster(view, 7, 42)
      click_cluster(view, 9, 12)

      leaves_loaded(view, 7, 1, [place("P-003", [-9.14, 38.72])])

      refute has_element?(view, "#scenario-clusters-place-P-003")

      leaves_loaded(view, 9, 2, [place("P-005", [-9.14, 38.72])])

      assert has_element?(view, "#scenario-clusters-place-P-005")
    end

    test "Next and Previous page through the cluster, ten places at a time", %{conn: conn} do
      view = mount_scenario(conn)
      click_cluster(view, 7, 25)
      leaves_loaded(view, 7, 1, [place("P-003", [-9.14, 38.72])])
      assert has_element?(view, "#scenario-clusters-previous[disabled]")

      view |> element("#scenario-clusters-next") |> render_click()

      assert_push_event(view, "layer:cluster_leaves", %{cluster_id: 7, offset: 10, ref: 2})
      leaves_loaded(view, 7, 2, [place("P-004", [-9.14, 38.72])], 10)
      assert has_element?(view, "#scenario-clusters-listing", "11–20 / 25")

      view |> element("#scenario-clusters-next") |> render_click()
      assert_push_event(view, "layer:cluster_leaves", %{offset: 20, ref: 3})
      leaves_loaded(view, 7, 3, [place("P-008", [-9.14, 38.72])], 20)
      assert has_element?(view, "#scenario-clusters-listing", "21–25 / 25")
      assert has_element?(view, "#scenario-clusters-next[disabled]")

      view |> element("#scenario-clusters-previous") |> render_click()
      assert_push_event(view, "layer:cluster_leaves", %{offset: 10, ref: 4})
    end

    test "a click on a single place lists it alone, without asking the layer", %{conn: conn} do
      view = mount_scenario(conn)

      render_hook(view, "layer:feature_clicked", %{
        "layer_id" => @layer,
        "feature" => place("P-012", [-9.13, 38.71]),
        "lngLat" => [-9.13, 38.71],
        "point" => [10, 20]
      })

      refute_push_event(view, "layer:cluster_leaves", _payload)
      assert has_element?(view, "#scenario-clusters-place-P-012", "38.71, -9.13")
      assert has_element?(view, "#assign-cluster_id", "nil")
    end

    test "an answer with an error says the cluster is gone", %{conn: conn} do
      view = mount_scenario(conn)
      click_cluster(view, 7, 42)

      render_hook(view, "layer:cluster_leaves_loaded", %{
        "layer_id" => @layer,
        "cluster_id" => 7,
        "limit" => 10,
        "offset" => 0,
        "ref" => 1,
        "error" => "no cluster with that id"
      })

      assert has_element?(view, "#scenario-clusters-error", "no cluster with that id")
    end
  end

  # MaplibreX 0.8.0 (#194): clusters drawn as HTML of the application's own,
  # with a :cluster_marker slot, filled in the browser from each cluster's
  # properties.
  describe "clusters drawn as HTML" do
    defp template(view) do
      view
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query("##{@layer}")
      |> LazyHTML.attribute("data-cluster-template")
      |> List.first()
    end

    test "each place is a café or a shop, and some are new, which the clusters sum", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      features = attribute(view, @layer, "data-geojson")["features"]

      assert features |> Enum.map(& &1["properties"]["kind"]) |> Enum.uniq() |> Enum.sort() ==
               ~w(cafe shop)

      assert Enum.any?(features, & &1["properties"]["new"])
      refute Enum.all?(features, & &1["properties"]["new"])

      assert %{"cafes" => _, "new" => _} = config(view, @layer)["source"]["clusterProperties"]
    end

    test "are drawn by the layer's paint at first, the counts by the symbol layer", %{conn: conn} do
      view = mount_scenario(conn)

      assert template(view) == nil
      assert has_element?(view, "#scenario-clusters-counts")
      assert has_element?(view, ~s(#scenario-clusters-drawn-paint[aria-pressed="true"]))
    end

    test "HTML clusters: a template with the count, a badge of new places and a pie of cafés", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      view |> element("#scenario-clusters-drawn-html") |> render_click()

      html = template(view)
      assert html =~ ~s(data-cluster-text="point_count_abbreviated")
      assert html =~ ~s(data-cluster-show="new")
      assert html =~ ~s(data-cluster-text="new")
      assert html =~ "var(--cluster-cafes)"
      assert html =~ "var(--cluster-point-count)"
      assert html =~ "aria-label"
      refute has_element?(view, "#scenario-clusters-counts")
      assert has_element?(view, "#assign-drawn", "html")

      view |> element("#scenario-clusters-drawn-paint") |> render_click()
      assert template(view) == nil
    end

    test "a way of drawing it does not offer is ignored", %{conn: conn} do
      view = mount_scenario(conn)

      render_click(view, "drawn", %{"drawn" => "svg"})

      assert has_element?(view, "#assign-drawn", "paint")
    end

    test "the points are coloured by kind, and the legend says so from the same palette", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      ["case", ["has", "point_count"], _cluster, ["match", ["get", "kind"] | pairs]] =
        config(view, @layer)["layer"]["paint"]["circle-color"]

      assert Enum.take(pairs, 4) == ["cafe", "#7c5cd6", "shop", "#0f8b8d"]
      assert has_element?(view, ~s(#scenario-clusters-legend[phx-hook="LegendHook"]))
    end
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#scenario-clusters-map-error[role="alert"]), "Failed to fetch")
  end
end
