defmodule MaplibrexDemoWeb.Scenarios.DeckglScenarioTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Scenarios.DeckglScenario

  @deck ~s([phx-hook="DeckGlLayerHook"])

  defp mount_scenario(conn) do
    {:ok, view, _html} = live_isolated(conn, DeckglScenario, session: %{"locale" => "en"})
    view
  end

  # Each layer's config with its records, which MaplibreX renders in
  # data-records, apart from data-config.
  defp deck_configs(view) do
    layers = view |> render() |> LazyHTML.from_fragment() |> LazyHTML.query(@deck)

    Enum.zip_with(
      LazyHTML.attribute(layers, "data-config"),
      LazyHTML.attribute(layers, "data-records"),
      fn config, records -> Map.put(Jason.decode!(config), "data", Jason.decode!(records)) end
    )
  end

  test "draws the arc layer over its map at first", %{conn: conn} do
    view = mount_scenario(conn)

    assert has_element?(view, ~s(#scenario-deckgl-map[phx-hook="MapHook"]))

    assert has_element?(
             view,
             ~s([phx-hook="NavigationControlHook"][data-config*="scenario-deckgl-map"])
           )

    assert [%{"layerType" => "ArcLayer", "mapId" => "scenario-deckgl-map", "data" => routes}] =
             deck_configs(view)

    assert [%{"from" => [_, _], "to" => [_, _], "from_city" => _, "to_city" => _} | _] = routes
    assert has_element?(view, "#assign-records", Integer.to_string(length(routes)))
  end

  defp layer_types(view), do: Enum.map(deck_configs(view), & &1["layerType"])

  test "a layer button adds its layer to those on the map, or takes it off", %{conn: conn} do
    view = mount_scenario(conn)

    view |> element("#scenario-deckgl-layer-scatter") |> render_click()
    assert layer_types(view) == ["ScatterplotLayer", "ArcLayer"]
    assert has_element?(view, ~s(#scenario-deckgl-layer-scatter[aria-pressed="true"]))
    assert has_element?(view, ~s(#scenario-deckgl-layer-arcs[aria-pressed="true"]))
    assert has_element?(view, "#assign-layers", "ScatterplotLayer, ArcLayer")

    view |> element("#scenario-deckgl-layer-arcs") |> render_click()
    assert [%{"layerType" => "ScatterplotLayer", "data" => points}] = deck_configs(view)
    assert length(points) == 500
    assert has_element?(view, ~s(#scenario-deckgl-layer-arcs[aria-pressed="false"]))
    assert has_element?(view, "#assign-records", "500")

    view |> element("#scenario-deckgl-layer-hexagons") |> render_click()
    assert layer_types(view) == ["HexagonLayer", "ScatterplotLayer"]
    assert has_element?(view, "#assign-records", "1300")
  end

  # Layers drawn in the same place are drawn in the order of their components
  # in the template, the later over the earlier.
  test "draws the arcs over the hexagons and the scatterplot", %{conn: conn} do
    view = mount_scenario(conn)

    for layer <- ~w(hexagons scatter) do
      view |> element("#scenario-deckgl-layer-#{layer}") |> render_click()
    end

    assert layer_types(view) == ["HexagonLayer", "ScatterplotLayer", "ArcLayer"]
  end

  test "with every layer taken off, none is drawn", %{conn: conn} do
    view = mount_scenario(conn)

    view |> element("#scenario-deckgl-layer-arcs") |> render_click()

    assert deck_configs(view) == []
    assert has_element?(view, "#assign-layers", "—")
    assert has_element?(view, "#assign-records", "0")
  end

  test "an unknown layer is ignored", %{conn: conn} do
    view = mount_scenario(conn)

    render_click(view, "layer", %{"layer" => "trips"})

    assert has_element?(view, "#assign-layers", "ArcLayer")
  end

  test "generates the same sample data every time", %{conn: conn} do
    assert deck_configs(mount_scenario(conn)) == deck_configs(mount_scenario(conn))
  end

  test "labels its data as sample data and says what deck.gl draws with", %{conn: conn} do
    view = mount_scenario(conn)

    assert has_element?(view, "#scenario-deckgl-sample-data")
    assert has_element?(view, "#scenario-deckgl-requirement", "@deck.gl/maplibre")
    assert has_element?(view, "#scenario-deckgl-requirement", "maplibre-gl 6")
  end

  test "deckgl:click describes the clicked object and names its layer", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "deckgl:click", %{
      "layerId" => "scenario-deckgl-arcs",
      "object" => %{"from_city" => "Seattle", "to_city" => "Denver"},
      "coordinate" => [-110, 42]
    })

    assert has_element?(view, "#assign-selected", "Seattle → Denver")
    assert has_element?(view, "#assign-clicked_layer", "scenario-deckgl-arcs")

    render_hook(view, "deckgl:click", %{
      "layerId" => "scenario-deckgl-hexagons",
      "object" => %{"count" => 12, "position" => [-118.2, 34.0]}
    })

    assert has_element?(view, "#assign-selected", "count: 12")
  end

  test "deckgl:layer_loaded and deckgl:error report the layers' state", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "deckgl:layer_loaded", %{"layerId" => "scenario-deckgl-arcs"})
    assert has_element?(view, "#assign-status", "loaded")

    # A layer added later is loading until it reports, the others loaded.
    view |> element("#scenario-deckgl-layer-scatter") |> render_click()
    assert has_element?(view, "#assign-status", "loading")
    render_hook(view, "deckgl:layer_loaded", %{"layerId" => "scenario-deckgl-scatter"})
    assert has_element?(view, "#assign-status", "loaded")

    # Taken off and added again, a layer is loaded once more by a new component.
    view |> element("#scenario-deckgl-layer-scatter") |> render_click()
    view |> element("#scenario-deckgl-layer-scatter") |> render_click()
    assert has_element?(view, "#assign-status", "loading")

    render_hook(view, "deckgl:error", %{"error" => "map.transform is undefined"})
    assert has_element?(view, ~s(#scenario-deckgl-map-error[role="alert"]), "map.transform")
    assert has_element?(view, "#assign-status", "error")
  end

  # The demo is public: a layer the scenario does not have, reported by a
  # page that is not the demo's, is not kept.
  test "deckgl:layer_loaded of a layer the scenario does not have is ignored", %{conn: conn} do
    view = mount_scenario(conn)

    for n <- 1..20,
        do: render_hook(view, "deckgl:layer_loaded", %{"layerId" => "scenario-deckgl-x#{n}"})

    render_hook(view, "deckgl:layer_loaded", %{"layerId" => "scenario-deckgl-arcs"})

    assert has_element?(view, "#assign-status", "loaded")
    assert %{socket: %{assigns: %{loaded: loaded}}} = :sys.get_state(view.pid)
    assert loaded == MapSet.new(["arcs"])
  end
end
