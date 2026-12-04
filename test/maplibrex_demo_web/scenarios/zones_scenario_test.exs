defmodule MaplibrexDemoWeb.Scenarios.ZonesScenarioTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Scenarios.ZonesScenario

  # The hooks only run in a browser. These tests drive the LiveView the way
  # the layers and the rows would, and check what reaches each component's
  # data-config and data-feature-state, what the rows carry for their hooks,
  # and what is pushed to the zones' layer. What MaplibreX 0.7.0 adds:
  # feature state from an attribute and from pushes (#170), hover from the
  # pointer and from outside the map (#171), and the hollow polygon that
  # answers in its whole area, with an outline that answers around it (#173).

  @areas "scenario-zones-areas"
  @outlines "scenario-zones-outlines"
  @codes ~w(Z-1 Z-2 Z-3 Z-4 Z-5 Z-6)

  defp mount_scenario(conn) do
    {:ok, view, _html} = live_isolated(conn, ZonesScenario, session: %{"locale" => "en"})
    view
  end

  defp attribute(view, selector, name) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query(selector)
    |> LazyHTML.attribute(name)
    |> hd()
  end

  defp config(view, id), do: view |> attribute("##{id}", "data-config") |> Jason.decode!()

  defp feature_state(view),
    do: view |> attribute("##{@areas}", "data-feature-state") |> Jason.decode!()

  defp row(code), do: "#scenario-zones-row-#{code}"

  defp select(view, code), do: view |> element(row(code)) |> render_click()

  @selected ["boolean", ["feature-state", "selected"], false]
  @hovered ["boolean", ["feature-state", "hover"], false]
  @alert ["boolean", ["feature-state", "alert"], false]

  describe "the zones" do
    test "are six areas with ids, that answer in their whole area and draw nothing at rest", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      assert %{
               "source" => %{"promoteId" => "code"},
               "events" => ["layer:feature_clicked"],
               "cursor" => "pointer",
               "hover" => true,
               "layer" => %{"type" => "fill", "paint" => paint}
             } = config(view, @areas)

      assert paint["fill-opacity"] == ["case", @selected, 0.2, 0]

      features = view |> attribute("##{@areas}", "data-geojson") |> Jason.decode!()

      assert Enum.map(features["features"], & &1["properties"]["code"]) == @codes
      assert Enum.all?(features["features"], &(&1["geometry"]["type"] == "Polygon"))
    end

    test "are drawn by their outlines, a line layer over the zones' source that hover and hit_width widen",
         %{conn: conn} do
      view = mount_scenario(conn)

      assert %{
               "sourceId" => "scenario-zones-areas-source",
               "hover" => true,
               "hitWidth" => 8,
               "events" => [],
               "paint" => paint
             } = config(view, @outlines)

      lit = ["any", @selected, @hovered]
      assert paint["line-color"] == ["case", @alert, "#c92a2a", lit, "#7c5cd6", "#0f8b8d"]
      assert paint["line-width"] == ["case", lit, 4, 2]
    end

    test "are labelled as sample data", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(view, "#scenario-zones-sample-data")
    end
  end

  describe "selecting a zone" do
    test "a row selects its zone through feature_state, and selecting it again takes it off",
         %{conn: conn} do
      view = mount_scenario(conn)
      assert feature_state(view) == %{}

      select(view, "Z-3")

      assert feature_state(view) == %{"Z-3" => %{"selected" => true}}
      assert has_element?(view, ~s(#{row("Z-3")}[aria-pressed="true"]))
      assert has_element?(view, "#assign-selected", "Z-3")

      select(view, "Z-4")
      assert feature_state(view) == %{"Z-4" => %{"selected" => true}}

      select(view, "Z-4")
      assert feature_state(view) == %{}
      assert has_element?(view, "#assign-selected", "—")
    end

    test "a click inside a zone selects it", %{conn: conn} do
      view = mount_scenario(conn)

      render_hook(view, "layer:feature_clicked", %{
        "layer_id" => @areas,
        "feature" => %{"id" => "Z-5", "properties" => %{"code" => "Z-5"}},
        "lngLat" => [-0.37, 39.46],
        "point" => [10, 20]
      })

      assert feature_state(view) == %{"Z-5" => %{"selected" => true}}
    end

    test "a zone it does not have is ignored", %{conn: conn} do
      view = mount_scenario(conn)

      render_click(view, "select", %{"code" => "Z-9"})

      assert feature_state(view) == %{}
    end
  end

  describe "hover" do
    test "each row lights its zone from outside the map as the pointer enters and leaves it", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      for code <- @codes do
        assert has_element?(
                 view,
                 ~s(#{row(code)}[phx-hook="HoverRow"][data-feature-id="#{code}"])
               )

        hover = attribute(view, row(code), "data-hover")
        assert hover =~ "maplibrex:layer_hover"
        assert hover =~ ~s("feature_id":"#{code}")
        assert hover =~ ~s("layer_id":"#{@areas}")

        assert attribute(view, row(code), "data-unhover") =~ "maplibrex:layer_unhover"
      end
    end

    test "the list lights the row of the zone under the pointer, for both layers", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(
               view,
               ~s(#scenario-zones-list[phx-hook="HoveredRows"][data-layers="#{@areas} #{@outlines}"])
             )
    end
  end

  describe "alerts" do
    test "wait for a zone to be selected", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(view, "#scenario-zones-raise[disabled]")
      assert has_element?(view, "#scenario-zones-clear[disabled]")
    end

    test "Raise pushes the alert to the selected zone alone, and Clear takes it off", %{
      conn: conn
    } do
      view = mount_scenario(conn)
      select(view, "Z-2")

      view |> element("#scenario-zones-raise") |> render_click()

      assert_push_event(view, "layer:set_feature_state", %{
        layer_id: @areas,
        states: %{"Z-2" => %{alert: true}}
      })

      assert has_element?(view, "#{row("Z-2")} [data-alert]")
      assert has_element?(view, "#assign-alerts", "Z-2")
      assert has_element?(view, "#scenario-zones-raise[disabled]")
      # The alert goes as a push: the attribute still holds the selection alone.
      assert feature_state(view) == %{"Z-2" => %{"selected" => true}}

      view |> element("#scenario-zones-clear") |> render_click()

      assert_push_event(view, "layer:set_feature_state", %{
        layer_id: @areas,
        states: %{"Z-2" => %{alert: nil}}
      })

      refute has_element?(view, "#{row("Z-2")} [data-alert]")
      assert has_element?(view, "#assign-alerts", "—")
    end

    test "an alert stays with its zone when another is selected", %{conn: conn} do
      view = mount_scenario(conn)
      select(view, "Z-1")
      view |> element("#scenario-zones-raise") |> render_click()

      select(view, "Z-6")
      view |> element("#scenario-zones-raise") |> render_click()

      assert has_element?(view, "#{row("Z-1")} [data-alert]")
      assert has_element?(view, "#{row("Z-6")} [data-alert]")
      assert has_element?(view, "#assign-alerts", "Z-1, Z-6")
    end
  end

  # MaplibreX 0.8.0: label points (#174), one point well inside each zone
  # for its name, and a legend (#177) built from the outlines' palette.
  describe "names and legend" do
    test "each zone has a name, drawn once and inside it from the areas' label points", %{
      conn: conn
    } do
      view = mount_scenario(conn)

      assert %{"labelPoints" => true} = config(view, @areas)

      features = view |> attribute("##{@areas}", "data-geojson") |> Jason.decode!()
      names = Enum.map(features["features"], & &1["properties"]["name"])
      assert Enum.all?(names, &(is_binary(&1) and &1 != ""))
      assert "North-west" in names

      assert %{
               "sourceId" => "scenario-zones-areas-labels",
               "layout" => %{"text-field" => ["get", "name"]}
             } = config(view, "scenario-zones-names")
    end

    test "the names are in the page's language", %{conn: conn} do
      {:ok, view, _html} = live_isolated(conn, ZonesScenario, session: %{"locale" => "es"})

      features = view |> attribute("##{@areas}", "data-geojson") |> Jason.decode!()
      assert "Noroeste" in Enum.map(features["features"], & &1["properties"]["name"])
    end

    test "the legend's lines are the outlines' colours, from one palette", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(view, ~s(#scenario-zones-legend[phx-hook="LegendHook"]))
      # A top corner: at phone width the attribution covers a bottom one.
      assert %{"position" => "top-left"} = config(view, "scenario-zones-legend")

      ["case", @alert, alert, _lit, lit, zone] = config(view, @outlines)["paint"]["line-color"]

      lines =
        view
        |> render()
        |> LazyHTML.from_fragment()
        |> LazyHTML.query("#scenario-zones-legend-items .maplibrex-legend-shape-line")
        |> LazyHTML.attribute("style")

      assert lines == Enum.map([zone, lit, alert], &"background-color: #{&1}")
    end

    test "the legend's names entry hides and shows the names", %{conn: conn} do
      view = mount_scenario(conn)

      assert has_element?(
               view,
               ~s(#scenario-zones-legend button[data-legend-layers='["scenario-zones-names"]'])
             )
    end
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#scenario-zones-map-error[role="alert"]), "Failed to fetch")
  end
end
