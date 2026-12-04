defmodule MaplibrexDemoWeb.ComponentTabsTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.{Catalogue, LibraryDocs}

  defp count(view, selector) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query(selector)
    |> Enum.count()
  end

  test "opens on the preview tab", %{conn: conn} do
    {:ok, view, _html} = live(conn, ~p"/components/marker")

    assert has_element?(view, ~s(#tab-preview[aria-current="page"]))
    assert has_element?(view, "#panel-preview:not([hidden])")
    refute has_element?(view, "#panel-attributes")
  end

  test "switches tabs with a patch and keeps the preview mounted", %{conn: conn} do
    {:ok, view, _html} = live(conn, ~p"/components/marker")

    view |> element("#tab-attributes") |> render_click()

    assert_patch(view, ~p"/components/marker?tab=attributes")
    assert has_element?(view, ~s(#tab-attributes[aria-current="page"]))
    assert has_element?(view, "#panel-attributes")
    assert has_element?(view, "#panel-preview[hidden]")
  end

  test "falls back to the preview for an unknown tab", %{conn: conn} do
    {:ok, view, _html} = live(conn, ~p"/components/marker?tab=nonsense")

    assert has_element?(view, ~s(#tab-preview[aria-current="page"]))
  end

  describe "attributes tab" do
    test "has one row per attribute the library declares", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/geolocate_control?tab=attributes")
      {:ok, %{attrs: attrs}} = LibraryDocs.attributes(Catalogue.fetch!(:geolocate_control))

      assert count(view, "#attributes-table tbody tr") == length(attrs)
      assert has_element?(view, "#attr-map_id [data-required]")
      refute has_element?(view, "#attr-position [data-required]")
      assert has_element?(view, "#attr-position [data-default]", ~s("top-right"))
    end

    test "lists the slots", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/map?tab=attributes")

      assert has_element?(view, "#slot-inner_block")
    end

    # MaplibreX 0.4.1 adds `cursor` to the layers whose features it reports
    # (#114); the other layers have none.
    test "lists cursor on the layers whose features the library reports", %{conn: conn} do
      for name <- ~w(circle_layer line_layer fill_layer symbol_layer fill_extrusion_layer
                     geojson_layer) do
        {:ok, view, _html} = live(conn, ~p"/components/#{name}?tab=attributes")

        assert has_element?(view, "#attr-cursor"), "#{name} lists no cursor"
        refute has_element?(view, "#attr-cursor [data-required]")
      end

      {:ok, view, _html} = live(conn, ~p"/components/heatmap_layer?tab=attributes")
      refute has_element?(view, "#attr-cursor")
    end

    # MaplibreX 0.5.0 draws a marker as its slot content (#122) and gives its
    # popup an offset (#125).
    test "lists the marker's content slot and popup_offset", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/marker?tab=attributes")

      assert has_element?(view, "#slot-inner_block")
      assert has_element?(view, "#attr-popup_offset")
      refute has_element?(view, "#attr-popup_offset [data-required]")
    end

    # MaplibreX 0.6.0 moves a marker (#136) and the points of a geojson layer
    # (#138) over a time, and lets the map follow a marker (#139).
    test "lists the attributes 0.6.0 adds to the marker, the layer and the map", %{conn: conn} do
      added = [
        marker: ~w(transition transition_max_distance),
        geojson_layer: ~w(transition transition_heading transition_max_distance),
        map: ~w(follow)
      ]

      for {name, attrs} <- added, attr <- attrs do
        {:ok, view, _html} = live(conn, ~p"/components/#{name}?tab=attributes")

        assert has_element?(view, "#attr-#{attr}"), "#{name} lists no #{attr}"
        refute has_element?(view, "#attr-#{attr} [data-required]")
      end
    end

    # #140: <.trail> follows a marker or the points of a geojson layer.
    test "lists the attributes of the trail 0.6.0 adds", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/trail?tab=attributes")

      assert has_element?(view, "#attr-map_id [data-required]")

      for attr <- ~w(marker layer max_points max_age max_distance paint before_id) do
        assert has_element?(view, "#attr-#{attr}"), "trail lists no #{attr}"
      end

      assert has_element?(view, "#attr-max_points [data-default]", "100")
    end

    # MaplibreX 0.7.0: the layers set feature state (#170), light the feature
    # under the pointer (#171) and widen their pointer target (#173); a
    # clustered geojson layer opens a cluster on a click (#178).
    test "lists the attributes 0.7.0 adds to the layers", %{conn: conn} do
      pointer = ~w(feature_state hover hit_width)

      added = [
        geojson_layer: pointer ++ ~w(cluster_expand_on_click),
        circle_layer: pointer,
        line_layer: pointer,
        fill_layer: pointer,
        symbol_layer: pointer,
        fill_extrusion_layer: pointer,
        heatmap_layer: ~w(feature_state)
      ]

      for {name, attrs} <- added, attr <- attrs do
        {:ok, view, _html} = live(conn, ~p"/components/#{name}?tab=attributes")

        assert has_element?(view, "#attr-#{attr}"), "#{name} lists no #{attr}"
        refute has_element?(view, "#attr-#{attr} [data-required]")
      end
    end

    # MaplibreX 0.7.1 (#175): the drawing's own toolbar, and its labels.
    test "lists the attributes 0.7.1 adds to the drawing", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/draw?tab=attributes")

      for attr <- ~w(toolbar toolbar_labels) do
        assert has_element?(view, "#attr-#{attr}"), "draw lists no #{attr}"
        refute has_element?(view, "#attr-#{attr} [data-required]")
      end
    end

    test "lists the attributes of the components 0.5.0 adds", %{conn: conn} do
      added = [draw: ~w(mode modes features fill_color), image: ~w(url sdf animation)]

      for {name, attrs} <- added do
        {:ok, view, _html} = live(conn, ~p"/components/#{name}?tab=attributes")

        assert has_element?(view, "#attr-map_id [data-required]"), "#{name} has no map_id"

        for attr <- attrs do
          assert has_element?(view, "#attr-#{attr}"), "#{name} lists no #{attr}"
        end
      end
    end
  end

  describe "events tab" do
    test "lists the events the library documents", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/marker?tab=events")

      for name <- ~w(marker-clicked marker-drag_start marker-dragging marker-drag_end) do
        assert has_element?(view, "#event-#{name}")
      end
    end

    test "lists the events an image source sends, as 0.2.1 documents them", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/image_source?tab=events")

      assert has_element?(view, "#event-source-added")
      assert has_element?(view, "#event-source-error")
      refute has_element?(view, "#event-source-loaded")
    end

    # Since MaplibreX 0.4.0 a component pushes only the events its `events`
    # attribute names (#45): the example's payloads are those of its list.
    test "lists the events of the drawing and of the image", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/draw?tab=events")

      for name <- ~w(draw-created draw-updated draw-deleted) do
        assert has_element?(view, "#event-#{name}")
      end

      {:ok, view, _html} = live(conn, ~p"/components/image?tab=events")
      assert has_element?(view, "#event-image-error")
    end

    # #139: the map says when following a marker ends.
    test "lists the event that ends following a marker", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/map?tab=events")

      assert has_element?(view, "#event-map-follow_ended")
    end

    # #178: the layer answers a request for the points of a cluster.
    test "lists the event that gives the points of a cluster", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/geojson_layer?tab=events")

      assert has_element?(view, "#event-layer-cluster_leaves_loaded")
    end

    # #176: a shape started and given up; #175: the mode the toolbar set or
    # asks for.
    test "lists the events 0.7.1 adds to the drawing", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/draw?tab=events")

      for name <- ~w(draw-started draw-cancelled draw-mode_changed) do
        assert has_element?(view, "#event-#{name}"), "draw lists no #{name}"
      end
    end

    test "says the example receives only the events it asks for", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/marker?tab=events")

      assert has_element?(view, "#events-intro", "events attribute")
    end

    test "says when a component sends no events", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/scale_control?tab=events")

      assert has_element?(view, "#events-empty")
    end
  end

  describe "HEEx tab" do
    test "shows an example source that cites no fault 0.2.1 fixed", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/image_source?tab=heex")

      source = "#source-image_source_example-ex"
      assert has_element?(view, source, "source:added")
      refute has_element?(view, source, "#28")
    end
  end

  describe "a component without an example" do
    test "says the example is coming in the preview", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/terrain_control")

      assert has_element?(view, "#example-coming")
    end

    test "has no source in the HEEx tab", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/terrain_control?tab=heex")

      assert has_element?(view, "#source-empty")
    end

    test "gives the catalogue's reason when there is one", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/video_source")

      assert has_element?(view, "#example-coming #example-coming-note", "video")
    end

    test "the sky, planned until 0.4.0, has its example now", %{conn: conn} do
      {:ok, view, _html} = live(conn, ~p"/components/sky")

      refute has_element?(view, "#example-coming")
      assert has_element?(view, "#panel-preview #sky-example")
    end
  end
end
