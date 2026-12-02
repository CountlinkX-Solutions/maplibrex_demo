defmodule MaplibrexDemoWeb.Examples.GeojsonLayerExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.GeojsonLayerExample

  # The layer hook only runs in a browser. These tests drive the LiveView the
  # way the hook would and check what reaches the layer's data-config.

  @layer "example-geojson-points"

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, GeojsonLayerExample, session: %{"locale" => "en"})
    view
  end

  defp config(fragment), do: ~s(##{@layer}[data-config*="#{fragment}"])

  defp set_options(view, options) do
    view
    |> element("#example-geojson-options")
    |> render_change(Map.merge(%{"radius" => "8", "visible" => "true"}, options))
  end

  test "renders a circle layer next to its map, linked by map_id", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#example-geojson-map[phx-hook="MapHook"]))
    assert has_element?(view, ~s(##{@layer}[phx-hook="GeoJSONLayerHook"]))
    assert has_element?(view, config(~s(\\"mapId\\":\\"example-geojson-map\\")))
    assert has_element?(view, config(~s(\\"type\\":\\"circle\\")))
    assert has_element?(view, config(~s(\\"circle-radius\\":8)))
  end

  test "labels its points as sample data", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, "#example-geojson-sample-data")
  end

  test "a colour button sets the circle-color paint property", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-geojson-color-orange") |> render_click()

    assert has_element?(view, config(~s(\\"circle-color\\":\\"#d9480f\\")))
    assert has_element?(view, ~s(#example-geojson-color-orange[aria-pressed="true"]))
    assert has_element?(view, "#assign-color", "#d9480f")
  end

  test "the radius slider sets the circle-radius paint property", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"radius" => "14"})

    assert has_element?(view, config(~s(\\"circle-radius\\":14)))
    assert has_element?(view, "#assign-radius", "14")
  end

  # `cursor` (MaplibreX 0.4.1, #114) goes into data-config as given; on this
  # layer, which asks for layer:feature_clicked, it shows instead of the
  # pointer.
  test "a cursor button sets the cursor shown over the points", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, config(~s(\\"cursor\\":\\"pointer\\")))
    assert has_element?(view, ~s(#example-geojson-cursor-pointer[aria-pressed="true"]))

    view |> element("#example-geojson-cursor-crosshair") |> render_click()

    assert has_element?(view, config(~s(\\"cursor\\":\\"crosshair\\")))
    assert has_element?(view, ~s(#example-geojson-cursor-crosshair[aria-pressed="true"]))
    assert has_element?(view, "#assign-cursor", "crosshair")
  end

  test "a cursor the example does not offer is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "cursor", %{"cursor" => "wait"})

    assert has_element?(view, config(~s(\\"cursor\\":\\"pointer\\")))
    assert has_element?(view, "#assign-cursor", "pointer")
  end

  test "the visible checkbox removes and brings back the layer with :if", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"visible" => "false"})

    refute has_element?(view, "##{@layer}")
    assert has_element?(view, "#assign-visible", "false")

    set_options(view, %{"visible" => "true"})

    assert has_element?(view, "##{@layer}")
  end

  test "hide and show set the layer's visibility in the browser, with no event to the server",
       %{conn: conn} do
    view = mount_example(conn)

    for {id, visibility} <- [
          {"example-geojson-hide", "none"},
          {"example-geojson-show", "visible"}
        ] do
      assert has_element?(view, ~s(##{id}[phx-click*="maplibrex:layer_set_layout_property"]))
      assert has_element?(view, ~s(##{id}[phx-click*="#{@layer}"]))
      assert has_element?(view, ~s(##{id}[phx-click*="#{visibility}"]))
      refute has_element?(view, ~s(##{id}[phx-click*='"push"']))
    end
  end

  test "hide and show are disabled while :if has removed the layer", %{conn: conn} do
    view = mount_example(conn)
    refute has_element?(view, "#example-geojson-hide[disabled]")

    set_options(view, %{"visible" => "false"})

    assert has_element?(view, "#example-geojson-hide[disabled]")
    assert has_element?(view, "#example-geojson-show[disabled]")
  end

  test "layer:feature_clicked shows the clicked point", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "layer:feature_clicked", %{
      "layer_id" => @layer,
      "feature" => %{"properties" => %{"name" => "Point 3"}},
      "lngLat" => [-3.7, 40.42],
      "point" => [10, 20]
    })

    assert has_element?(view, "#assign-selected", "Point 3")
  end

  # MaplibreX 0.6.0: with an id on every feature, new data goes to the map as
  # what changed (#137), layer:update_data sends only what changed (#137),
  # and transition moves the points (#138).
  describe "changing the data" do
    defp features(view) do
      [data] =
        view
        |> render()
        |> LazyHTML.from_fragment()
        |> LazyHTML.query("##{@layer}")
        |> LazyHTML.attribute("data-geojson")

      Map.new(Jason.decode!(data)["features"], &{&1["id"], &1["geometry"]["coordinates"]})
    end

    test "gives every point an id of its own", %{conn: conn} do
      view = mount_example(conn)

      assert view |> features() |> Map.keys() |> Enum.sort() == Enum.to_list(1..12)
    end

    test "moves the points over a second at first, and the slider sets transition", %{
      conn: conn
    } do
      view = mount_example(conn)
      assert has_element?(view, config(~s(\\"transition\\":1000)))

      view |> element("#example-geojson-motion") |> render_change(%{"transition" => "2500"})

      assert has_element?(view, config(~s(\\"transition\\":2500)))
      assert has_element?(view, "#assign-transition", "2500")

      render_change(view, "motion", %{"transition" => "-1"})
      assert has_element?(view, "#assign-transition", "2500")
    end

    test "moves the next point out as new data, the others as they were", %{conn: conn} do
      view = mount_example(conn)
      before = features(view)

      view |> element("#example-geojson-move") |> render_click()

      moved = features(view)
      assert moved[1] != before[1]
      assert Map.delete(moved, 1) == Map.delete(before, 1)
      assert has_element?(view, "#assign-moved", "Point 1")
      refute_push_event(view, "layer:update_data", _payload)

      view |> element("#example-geojson-move") |> render_click()
      assert features(view)[2] != before[2]
      assert has_element?(view, "#assign-moved", "Point 2")
    end

    test "with layer:update_data, pushes the moved point alone and leaves data as it was", %{
      conn: conn
    } do
      view = mount_example(conn)
      before = features(view)

      view |> element("#example-geojson-send-push") |> render_click()
      assert has_element?(view, ~s(#example-geojson-send-push[aria-pressed="true"]))
      assert has_element?(view, "#assign-send", "layer:update_data")

      view |> element("#example-geojson-move") |> render_click()

      assert_push_event(view, "layer:update_data", %{layer_id: @layer, update: [feature]})
      assert feature["id"] == 1
      assert feature["geometry"]["coordinates"] != before[1]
      assert features(view) == before
    end

    test "a point moved out comes back in after every point has moved", %{conn: conn} do
      view = mount_example(conn)
      before = features(view)

      for _point <- 1..13, do: view |> element("#example-geojson-move") |> render_click()

      assert features(view)[1] == before[1]
      assert features(view)[2] != before[2]
    end

    test "the layer shown again by :if starts from the points as they are now", %{conn: conn} do
      view = mount_example(conn)
      before = features(view)

      view |> element("#example-geojson-send-push") |> render_click()
      view |> element("#example-geojson-move") |> render_click()
      set_options(view, %{"visible" => "false"})
      assert has_element?(view, "#example-geojson-move[disabled]")

      set_options(view, %{"visible" => "true"})
      assert features(view)[1] != before[1]
    end

    test "a way of sending it does not offer is ignored", %{conn: conn} do
      view = mount_example(conn)

      render_click(view, "send", %{"send" => "carrier pigeon"})

      assert has_element?(view, "#assign-send", "data")
    end
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#example-geojson-map-error[role="alert"]), "Failed to fetch")
  end
end
