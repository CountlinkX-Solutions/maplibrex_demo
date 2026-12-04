defmodule MaplibrexDemoWeb.Examples.LayerSwitcherExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.LayerSwitcherExample

  # The switcher's hook only runs in a browser: it opens the panel, changes
  # the map's style and hides and shows layers. These tests check the
  # switcher the server renders, what reaches its data-config, and the
  # events it pushes as the readout shows them. What MaplibreX 0.8.0 adds
  # (#206).

  @switcher "example-layer-switcher"

  defp mount_example(conn, locale \\ "en") do
    {:ok, view, _html} =
      live_isolated(conn, LayerSwitcherExample, session: %{"locale" => locale})

    view
  end

  defp config(view, id) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("##{id}")
    |> LazyHTML.attribute("data-config")
    |> hd()
    |> Jason.decode!()
  end

  @light "https://tiles.openfreemap.org/styles/positron"
  @bright "https://tiles.openfreemap.org/styles/liberty"
  @dark "https://tiles.openfreemap.org/styles/dark"

  test "renders a switcher in the map's top-right corner that remembers the choice", %{
    conn: conn
  } do
    view = mount_example(conn)

    assert has_element?(view, ~s(##{@switcher}[phx-hook="LayerSwitcherHook"]))

    assert %{
             "mapId" => "example-layer-switcher-map",
             "position" => "top-right",
             "remember" => true,
             "events" => ["layer_switcher:base_changed", "layer_switcher:overlay_toggled"]
           } = config(view, @switcher)
  end

  test "offers three bases, the styles the page's themes use, by keys of their own", %{
    conn: conn
  } do
    view = mount_example(conn)

    assert config(view, @switcher)["bases"] == [
             %{"key" => "light", "style" => @light},
             %{"key" => "bright", "style" => @bright},
             %{"key" => "dark", "style" => @dark}
           ]

    for key <- ~w(light bright dark) do
      assert has_element?(view, ~s(input[type="radio"][data-layer-switcher-base="#{key}"]))
    end
  end

  test "the map starts on the base of the page's theme", %{conn: conn} do
    view = mount_example(conn)
    assert config(view, "example-layer-switcher-map")["style"] == @light

    render_hook(view, "theme", %{"theme" => "dark"})
    assert config(view, "example-layer-switcher-map")["style"] == @dark
  end

  test "groups the roads and the railways under Transport, and leaves water and buildings apart",
       %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(input[type="checkbox"][data-layer-switcher-group="Transport"]))

    for {key, layer} <- [
          roads: "example-layer-switcher-roads",
          rail: "example-layer-switcher-rail",
          water: "example-layer-switcher-water",
          buildings: "example-layer-switcher-buildings"
        ] do
      assert has_element?(
               view,
               ~s(input[data-layer-switcher-overlay="#{key}"][data-layer-switcher-layers='["#{layer}"]'])
             )
    end

    assert has_element?(
             view,
             ~s(input[data-layer-switcher-overlay="buildings"][data-layer-switcher-visible="false"])
           )

    assert has_element?(
             view,
             ~s(input[data-layer-switcher-overlay="water"][data-layer-switcher-visible="true"])
           )
  end

  test "speaks the page's language, with the same keys", %{conn: conn} do
    view = mount_example(conn, "es")

    assert has_element?(view, ~s(##{@switcher}-button[aria-label="Capas"]))
    assert has_element?(view, "##{@switcher}-panel legend", "Mapa base")
    assert has_element?(view, ~s(input[data-layer-switcher-group="Transporte"]))
    assert Enum.map(config(view, @switcher)["bases"], & &1["key"]) == ~w(light bright dark)
  end

  test "open, from the assigns, opens and closes the panel", %{conn: conn} do
    view = mount_example(conn)
    assert has_element?(view, "##{@switcher}-panel[hidden]")

    view |> element("#example-layer-switcher-options") |> render_change(%{"open" => "true"})

    refute has_element?(view, "##{@switcher}-panel[hidden]")
    assert has_element?(view, "#assign-open", "true")
  end

  test "the base chosen and the overlay turned off come back as events", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "layer_switcher:base_changed", %{
      "switcher_id" => @switcher,
      "key" => "bright",
      "style" => @bright
    })

    assert has_element?(view, "#assign-base", "bright")

    render_hook(view, "layer_switcher:overlay_toggled", %{
      "switcher_id" => @switcher,
      "key" => "rail",
      "layers" => ["example-layer-switcher-rail"],
      "visible" => false
    })

    assert has_element?(view, "#assign-overlay", "rail: false")
  end

  test "the note says the theme switch wins over the base chosen", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, "#example-layer-switcher-theme", "theme")
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(
             view,
             ~s(#example-layer-switcher-map-error[role="alert"]),
             "Failed to fetch"
           )
  end
end
