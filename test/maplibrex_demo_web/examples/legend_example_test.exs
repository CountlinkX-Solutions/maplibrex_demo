defmodule MaplibrexDemoWeb.Examples.LegendExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.LegendExample

  # The legend's hook only runs in a browser: it moves the legend onto the
  # map and hides and shows layers. These tests check the legend the server
  # renders, what reaches its data-config, and the paint of the layers its
  # entries describe, built from the same palettes. What MaplibreX 0.8.0 adds
  # (#177).

  @legend "#example-legend"
  @entries "#example-legend-items li"

  defp mount_example(conn, locale \\ "en") do
    {:ok, view, _html} = live_isolated(conn, LegendExample, session: %{"locale" => locale})
    view
  end

  defp attribute(view, selector, name) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query(selector)
    |> LazyHTML.attribute(name)
  end

  defp config(view, id), do: view |> attribute("##{id}", "data-config") |> hd() |> Jason.decode!()

  # In a top corner: at phone width MapLibre's attribution opens across the
  # bottom of the map and covers a bottom corner (see "A long legend" in
  # MaplibreX.Components.Legend).
  test "renders a legend on the example's map, titled, in the top-left corner", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#{@legend}[phx-hook="LegendHook"]))

    assert %{"mapId" => "example-legend-map", "position" => "top-left"} =
             config(view, "example-legend")

    assert has_element?(view, "#{@legend}-title", "Madrid, sample map")
  end

  describe "the entries" do
    test "a square, a line and a circle for each kind of station, in their colours", %{
      conn: conn
    } do
      view = mount_example(conn)

      assert has_element?(view, "#{@entries} .maplibrex-legend-shape-square")
      assert has_element?(view, "#{@entries} .maplibrex-legend-shape-line")

      circles = attribute(view, "#{@entries} .maplibrex-legend-shape-circle", "style")
      assert length(circles) == 3

      for color <- ~w(#7c5cd6 #0f8b8d #d9480f) do
        assert Enum.any?(circles, &(&1 =~ color)), "no circle of #{color}"
      end

      for label <- ["Parks", "Railways", "Metro", "Train", "Bus"] do
        assert has_element?(view, @entries, label)
      end
    end

    test "the depot's item is drawn with the depot's own marker", %{conn: conn} do
      view = mount_example(conn)

      assert has_element?(view, "#{@entries} .maplibrex-legend-swatch-custom svg")
      assert has_element?(view, @entries, "Depot")
      assert has_element?(view, ~s(#example-legend-depot[phx-hook="MarkerHook"]))
    end

    test "a gradient for the noise, with the colours of the districts' scale", %{conn: conn} do
      view = mount_example(conn)

      [ramp] = attribute(view, "#{@legend}-items .maplibrex-legend-ramp", "style")
      paint = config(view, "example-legend-districts")["layer"]["paint"]
      ["interpolate", ["linear"], ["get", "noise"] | stops] = paint["fill-color"]
      colors = stops |> Enum.chunk_every(2) |> Enum.map(&List.last/1)

      assert length(colors) >= 2
      assert ramp == "background-image: linear-gradient(to right, #{Enum.join(colors, ", ")})"
      assert has_element?(view, "#{@legend}-items .maplibrex-legend-range", "45 dB")
      assert has_element?(view, "#{@legend}-items .maplibrex-legend-range", "75 dB")
    end

    test "the stations' colours come from the palette the legend reads", %{conn: conn} do
      view = mount_example(conn)

      paint = config(view, "example-legend-stations")["layer"]["paint"]

      assert paint["circle-color"] ==
               [
                 "match",
                 ["get", "kind"],
                 "metro",
                 "#7c5cd6",
                 "train",
                 "#0f8b8d",
                 "bus",
                 "#d9480f",
                 "#63637a"
               ]
    end

    test "parks and railways hide and show their layers, as buttons", %{conn: conn} do
      view = mount_example(conn)

      assert has_element?(
               view,
               ~s(#{@legend} button[data-legend-layers='["example-legend-parks"]'][aria-pressed="true"])
             )

      assert has_element?(
               view,
               ~s(#{@legend} button[data-legend-layers='["example-legend-rail"]'][aria-pressed="true"])
             )
    end

    test "are in the page's language", %{conn: conn} do
      view = mount_example(conn, "es")

      assert has_element?(view, @entries, "Parques")
      assert has_element?(view, "#{@legend}-title", "Madrid, mapa de ejemplo")
    end
  end

  describe "the controls" do
    test "the position buttons move the legend to another corner", %{conn: conn} do
      view = mount_example(conn)

      view |> element("#example-legend-position-top-right") |> render_click()

      assert config(view, "example-legend")["position"] == "top-right"
      assert has_element?(view, ~s(#example-legend-position-top-right[aria-pressed="true"]))
      refute has_element?(view, ~s(#example-legend-position-top-left[aria-pressed="true"]))
      assert has_element?(view, "#assign-position", "top-right")

      render_click(view, "position", %{"position" => "middle"})
      assert config(view, "example-legend")["position"] == "top-right"
    end

    test "collapsible makes the title a button that folds the legend", %{conn: conn} do
      view = mount_example(conn)
      refute has_element?(view, "#{@legend}-title button[data-legend-toggle]")

      view |> element("#example-legend-options") |> render_change(%{"collapsible" => "true"})

      assert has_element?(view, "#{@legend}-title button[data-legend-toggle]")
      assert has_element?(view, "#assign-collapsible", "true")
    end

    test "legend:layer_toggled says which layers were hidden or shown", %{conn: conn} do
      view = mount_example(conn)
      assert config(view, "example-legend")["events"] == ["legend:layer_toggled"]

      render_hook(view, "legend:layer_toggled", %{
        "legend_id" => "example-legend",
        "layers" => ["example-legend-rail"],
        "visible" => false
      })

      assert has_element?(view, "#assign-toggled", "example-legend-rail: false")
    end
  end

  test "labels its stations and districts as sample data", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, "#example-legend-sample-data")
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#example-legend-map-error[role="alert"]), "Failed to fetch")
  end
end
