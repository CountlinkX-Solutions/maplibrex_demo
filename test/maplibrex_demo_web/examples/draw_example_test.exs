defmodule MaplibrexDemoWeb.Examples.DrawExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.DrawExample

  # The drawing's hook only runs in a browser, with Terra Draw. These tests
  # send the events it pushes and check what reaches the component's
  # data-config and data-features, which is what the hook reads.

  @draw ~s(#example-draw[phx-hook="DrawHook"])

  defp mount_example(conn, locale \\ "en") do
    {:ok, view, _html} = live_isolated(conn, DrawExample, session: %{"locale" => locale})
    view
  end

  defp config(view), do: data(view, "data-config")
  defp features(view), do: data(view, "data-features")

  defp data(view, attribute) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("#example-draw")
    |> LazyHTML.attribute(attribute)
    |> hd()
    |> Jason.decode!()
  end

  defp tool(mode), do: "#example-draw-tools-content #example-draw-tool-#{mode}"

  # Who sets the mode: the drawing's toolbar, the LiveView asked by the
  # toolbar, or the page's own buttons.
  defp set_by(view, setter),
    do: view |> element("#example-draw-setter-#{setter}") |> render_click()

  @events ~w(draw:created draw:updated draw:deleted draw:started draw:cancelled draw:mode_changed)

  # A polygon as Terra Draw delivers it: its own UUID, and its mode.
  defp drawn(id \\ "6c1f1f43-8e2f-4c1e-9c3b-3a0f4b2d9e51") do
    %{
      "type" => "Feature",
      "id" => id,
      "geometry" => %{
        "type" => "Polygon",
        "coordinates" => [[[4.84, 45.77], [4.85, 45.77], [4.85, 45.775], [4.84, 45.77]]]
      },
      "properties" => %{"mode" => "polygon"}
    }
  end

  test "renders the drawing next to its map, with the modes of the toolbar", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#example-draw-map[phx-hook="MapHook"]))
    assert has_element?(view, @draw)

    assert %{"mapId" => "example-draw-map", "mode" => nil} = config(view)
    assert config(view)["modes"] == ~w(polygon rectangle circle select)
    assert config(view)["events"] == @events
  end

  # MaplibreX 0.7.1 (#175): <.draw> has a toolbar of its own. Without
  # `mode`, it sets the mode in the browser and says so with
  # draw:mode_changed; with `mode`, it asks the LiveView for it.
  describe "the drawing's toolbar" do
    test "is on the map at first, in the top-left corner, and sets the mode itself", %{
      conn: conn
    } do
      view = mount_example(conn)

      assert %{"position" => "top-left", "setsMode" => true, "labels" => labels} =
               config(view)["toolbar"]

      assert labels["polygon"] == "Draw a polygon"
      assert labels["select"] == "Select, move, reshape and delete geofences"
      assert labels["cancel"] == "Give up the shape being drawn"
      refute has_element?(view, "#example-draw-tools")
      assert has_element?(view, ~s(#example-draw-setter-toolbar[aria-pressed="true"]))
    end

    test "speaks the page's language through toolbar_labels", %{conn: conn} do
      view = mount_example(conn, "es")

      assert %{"polygon" => "Dibujar un polígono", "cancel" => cancel} =
               config(view)["toolbar"]["labels"]

      assert cancel == "Abandonar la forma que se está dibujando"
    end

    test "tells the LiveView the mode it set, with draw:mode_changed", %{conn: conn} do
      view = mount_example(conn)

      render_hook(view, "draw:mode_changed", %{"draw_id" => "example-draw", "mode" => "circle"})

      assert has_element?(view, "#assign-mode", "circle")
      # The mode stays the toolbar's: the drawing is given none.
      assert config(view)["mode"] == nil
      assert config(view)["toolbar"]["setsMode"]
    end

    test "with the mode from the LiveView, asks for a mode, which the LiveView sets", %{
      conn: conn
    } do
      view = mount_example(conn)
      set_by(view, "toolbar_mode")

      assert %{"setsMode" => false} = config(view)["toolbar"]

      render_hook(view, "draw:mode_changed", %{"draw_id" => "example-draw", "mode" => "circle"})
      assert config(view)["mode"] == "circle"

      render_hook(view, "draw:mode_changed", %{"draw_id" => "example-draw", "mode" => nil})
      assert config(view)["mode"] == nil

      render_hook(view, "draw:mode_changed", %{"draw_id" => "example-draw", "mode" => "point"})
      assert config(view)["mode"] == nil
    end

    test "gives way to the page's own buttons, and each change of who sets it starts with none",
         %{conn: conn} do
      view = mount_example(conn)
      render_hook(view, "draw:mode_changed", %{"draw_id" => "example-draw", "mode" => "polygon"})

      set_by(view, "buttons")

      refute Map.has_key?(config(view), "toolbar")
      assert config(view)["mode"] == nil
      assert has_element?(view, "#example-draw-tools")
      assert has_element?(view, "#assign-mode", "nil")

      render_click(view, "set_by", %{"setter" => "nobody"})
      assert has_element?(view, ~s(#example-draw-setter-buttons[aria-pressed="true"]))
    end
  end

  # MaplibreX 0.7.1 (#176): draw:started as the first point of a shape is
  # placed, and draw:cancelled when it is given up; draw:created otherwise.
  describe "the new geofence's form" do
    defp started(view, mode \\ "polygon"),
      do: render_hook(view, "draw:started", %{"draw_id" => "example-draw", "mode" => mode})

    test "opens when a shape is started, for its name", %{conn: conn} do
      view = mount_example(conn)
      refute has_element?(view, "#example-draw-draft-form")
      assert has_element?(view, "#example-draw-draft-idle")

      started(view, "rectangle")

      assert has_element?(view, "#example-draw-draft-form")
      assert has_element?(view, "#example-draw-draft", "rectangle")
      assert has_element?(view, "#example-draw-draft-name")
      assert has_element?(view, "#assign-drawing", "rectangle")
    end

    test "closes when the shape is finished, which is stored under the name typed", %{
      conn: conn
    } do
      view = mount_example(conn)
      started(view)

      view |> element("#example-draw-draft-form") |> render_change(%{"name" => "North dock"})
      render_hook(view, "draw:created", %{"draw_id" => "example-draw", "feature" => drawn()})

      refute has_element?(view, "#example-draw-draft-form")

      assert %{"mode" => "polygon", "name" => "North dock"} =
               List.last(features(view))["properties"]

      assert has_element?(view, "#example-draw-fence-3", "North dock")
      assert has_element?(view, "#assign-drawing", "nil")
    end

    test "closes when the shape is given up, and counts it", %{conn: conn} do
      view = mount_example(conn)
      started(view)
      view |> element("#example-draw-draft-form") |> render_change(%{"name" => "Gone"})

      render_hook(view, "draw:cancelled", %{"draw_id" => "example-draw", "mode" => "polygon"})

      refute has_element?(view, "#example-draw-draft-form")
      assert has_element?(view, "#assign-cancelled", "1")
      assert length(features(view)) == 2

      started(view)
      refute has_element?(view, ~s(#example-draw-draft-name[value="Gone"]))
    end

    test "a shape finished without a name is stored without one", %{conn: conn} do
      view = mount_example(conn)
      started(view)

      render_hook(view, "draw:created", %{"draw_id" => "example-draw", "feature" => drawn()})

      refute Map.has_key?(List.last(features(view))["properties"], "name")
    end
  end

  test "gives the drawing two geofences under integer ids, one a circle from its centre",
       %{conn: conn} do
    view = mount_example(conn)

    assert [%{"id" => 1} = depot, %{"id" => 2} = station] = features(view)
    assert depot["geometry"]["type"] == "Polygon"
    assert %{"type" => "Point", "coordinates" => [_lng, _lat]} = station["geometry"]
    assert %{"mode" => "circle", "radius" => 400} = station["properties"]

    assert has_element?(view, "#example-draw-fence-1", "polygon")
    assert has_element?(view, "#example-draw-fence-2", "circle")
    assert has_element?(view, "#example-draw-fence-2", "400 m")
    assert has_element?(view, "#assign-geofences", "2")
  end

  test "puts a toolbar of control buttons on the map, one per mode", %{conn: conn} do
    view = mount_example(conn)
    set_by(view, "buttons")

    assert has_element?(
             view,
             ~s(#example-draw-tools[phx-hook="ControlGroupHook"][data-config*='"position":"top-left"'])
           )

    for mode <- ~w(polygon rectangle circle select) do
      assert has_element?(
               view,
               ~s(#{tool(mode)}[phx-hook="ControlButtonHook"][phx-click="draw_mode"][phx-value-mode="#{mode}"])
             )

      assert has_element?(view, ~s(#{tool(mode)}[data-config*='"active":false']))
    end

    assert has_element?(view, ~s(#example-draw-tool-polygon-button[title="Draw a polygon"]))
  end

  test "a tool sets the mode and shows as active; a second click stops drawing", %{conn: conn} do
    view = mount_example(conn)
    set_by(view, "buttons")

    view |> element("#example-draw-tool-polygon") |> render_click()

    assert config(view)["mode"] == "polygon"
    assert has_element?(view, ~s(#{tool("polygon")}[data-config*='"active":true']))
    assert has_element?(view, ~s(#{tool("select")}[data-config*='"active":false']))
    assert has_element?(view, "#assign-mode", "polygon")

    view |> element("#example-draw-tool-select") |> render_click()
    assert config(view)["mode"] == "select"

    view |> element("#example-draw-tool-select") |> render_click()
    assert config(view)["mode"] == nil
    assert has_element?(view, "#assign-mode", "nil")
  end

  # MaplibreX 0.6.1: dragging the midpoint of an edge adds a vertex (#155).
  test "the hint says how to move, reshape and delete a geofence", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, "#example-draw-hint", "drag a geofence or its corners")
    assert has_element?(view, "#example-draw-hint", "the middle of a polygon's edge")
    assert has_element?(view, "#example-draw-hint", "press Delete")
  end

  test "a mode the drawing does not have is ignored", %{conn: conn} do
    view = mount_example(conn)
    set_by(view, "buttons")

    render_click(view, "draw_mode", %{"mode" => "point"})

    assert config(view)["mode"] == nil
  end

  test "draw:created is answered with the next integer id, under which it is stored",
       %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "draw:created", %{"draw_id" => "example-draw", "feature" => drawn()})
    assert_reply(view, %{id: 3})

    assert [1, 2, 3] = Enum.map(features(view), & &1["id"])
    assert %{"mode" => "polygon"} = List.last(features(view))["properties"]
    assert has_element?(view, "#example-draw-fence-3", "polygon")
    assert has_element?(view, "#assign-geofences", "3")

    render_hook(view, "draw:created", %{"draw_id" => "example-draw", "feature" => drawn("b2")})
    assert_reply(view, %{id: 4})
    assert [1, 2, 3, 4] = Enum.map(features(view), & &1["id"])
  end

  test "draw:updated replaces the geofence, a circle with its new centre and radius",
       %{conn: conn} do
    view = mount_example(conn)

    circle = %{
      "type" => "Feature",
      "id" => 2,
      "geometry" => %{"type" => "Polygon", "coordinates" => [[[4.82, 45.75], [4.83, 45.75]]]},
      "properties" => %{"mode" => "circle", "center" => [4.8262, 45.7497], "radius" => 612.37}
    }

    render_hook(view, "draw:updated", %{"draw_id" => "example-draw", "feature" => circle})

    assert [_depot, %{"id" => 2, "properties" => %{"radius" => 612.37}}] = features(view)
    assert has_element?(view, "#example-draw-fence-2", "612 m")
  end

  test "draw:deleted takes the geofence out of features", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "draw:deleted", %{
      "draw_id" => "example-draw",
      "feature" => %{"id" => 1, "properties" => %{"mode" => "polygon"}}
    })

    assert [%{"id" => 2}] = features(view)
    refute has_element?(view, "#example-draw-fence-1")
    assert has_element?(view, "#assign-geofences", "1")
  end

  test "a colour button sets the drawing's fill and outline", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-draw-color-teal") |> render_click()

    assert %{"fillColor" => "#0f8b8d", "outlineColor" => "#0f8b8d"} = config(view)["styles"]
    assert has_element?(view, ~s(#example-draw-color-teal[aria-pressed="true"]))
    assert has_element?(view, "#assign-fill_color", "#0f8b8d")

    render_click(view, "fill_color", %{"color" => "#000000"})
    assert has_element?(view, "#assign-fill_color", "#0f8b8d")
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#example-draw-map-error[role="alert"]), "Failed to fetch")
  end

  # The demo is public: the geofences a visitor draws are kept in the
  # LiveView, so there is a cap. The two given ones count.
  test "stores at most 50 geofences", %{conn: conn} do
    view = mount_example(conn)

    for n <- 1..48 do
      render_hook(view, "draw:created", %{
        "draw_id" => "example-draw",
        "feature" => drawn("d#{n}")
      })
    end

    assert length(features(view)) == 50
    assert has_element?(view, "#example-draw-fence-50")

    render_hook(view, "draw:created", %{"draw_id" => "example-draw", "feature" => drawn("d49")})

    assert length(features(view)) == 50
    refute has_element?(view, "#example-draw-fence-51")
    assert has_element?(view, "#assign-geofences", "50")
  end
end
