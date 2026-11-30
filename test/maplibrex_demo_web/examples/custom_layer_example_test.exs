defmodule MaplibrexDemoWeb.Examples.CustomLayerExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.CustomLayerExample

  @layer "#example-custom-layer"

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, CustomLayerExample, session: %{"locale" => "en"})
    view
  end

  defp config(view, selector \\ @layer) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query(selector)
    |> LazyHTML.attribute("data-config")
    |> hd()
    |> Jason.decode!()
  end

  defp uniforms(view), do: config(view)["uniforms"]
  defp map_style(view), do: config(view, "#example-custom-layer-map")["style"]

  # `target` is the slider that changed, as LiveView names it in "_target".
  defp set_options(view, options, target \\ "speed") do
    defaults = %{"speed" => "1.0", "point_size" => "3.0", "opacity" => "0.8"}

    view
    |> element("#example-custom-layer-options")
    |> render_change(Map.merge(defaults, Map.put(options, "_target", [target])))
  end

  test "draws a custom WebGL layer with its own shaders, next to its map", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#example-custom-layer-map[phx-hook="MapHook"]))
    assert has_element?(view, ~s(#{@layer}[phx-hook="CustomLayerHook"]))

    config = config(view)
    assert config["mapId"] == "example-custom-layer-map"
    assert config["vertexShader"] =~ "gl_Position"
    assert config["fragmentShader"] =~ "gl_FragColor"
    refute Map.has_key?(config, "preset")
    refute Map.has_key?(config, "beforeId")
    refute Map.has_key?(config, "minZoom")
    refute Map.has_key?(config, "maxZoom")
  end

  test "every uniform the shaders declare is set, u_matrix aside, which MapLibre gives",
       %{conn: conn} do
    %{"vertexShader" => vertex, "fragmentShader" => fragment, "uniforms" => uniforms} =
      conn |> mount_example() |> config()

    declared =
      for [_, name] <- Regex.scan(~r/uniform \w+ (\w+);/, vertex <> fragment),
          name != "u_matrix",
          uniq: true,
          do: name

    assert Enum.sort(declared) == uniforms |> Map.keys() |> Enum.sort()
    assert Map.has_key?(uniforms, "u_time")
  end

  test "the layer comes before its map in the page", %{conn: conn} do
    ids =
      conn
      |> mount_example()
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query(~s([phx-hook="CustomLayerHook"], [phx-hook="MapHook"]))
      |> LazyHTML.attribute("id")

    assert ids == ["example-custom-layer", "example-custom-layer-map"]
  end

  test "a colour button sets u_color; an unknown colour is ignored", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-custom-layer-color-green") |> render_click()

    assert uniforms(view)["u_color"] == [0.3, 0.85, 0.45]
    assert has_element?(view, ~s(#example-custom-layer-color-green[aria-pressed="true"]))

    render_click(view, "color", %{"color" => "plasma"})
    assert uniforms(view)["u_color"] == [0.3, 0.85, 0.45]
  end

  test "the sliders set speed and size in the layer's uniforms", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"speed" => "2.5", "point_size" => "6.5"})

    assert %{"u_speed" => 2.5, "u_point_size" => 6.5} = uniforms(view)
    assert has_element?(view, "#assign-speed", "2.5")
  end

  test "a slider value that is not a number keeps the value it had", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"speed" => "fast"})

    assert uniforms(view)["u_speed"] == 1.0
  end

  test "the opacity slider pushes u_opacity alone, and the next uniforms carry it", %{conn: conn} do
    view = mount_example(conn)
    before = uniforms(view)

    set_options(view, %{"opacity" => "0.4"}, "opacity")

    assert_push_event(view, "update_uniforms_example-custom-layer", %{
      uniforms: %{"u_opacity" => 0.4} = pushed
    })

    assert map_size(pushed) == 1
    assert uniforms(view) == before
    assert has_element?(view, "#assign-opacity", "0.4")

    view |> element("#example-custom-layer-color-green") |> render_click()

    assert uniforms(view)["u_opacity"] == 0.4
  end

  test "the basemap buttons change the map's style", %{conn: conn} do
    view = mount_example(conn)
    assert map_style(view) == "https://tiles.openfreemap.org/styles/dark"

    view |> element("#example-custom-layer-basemap-fiord") |> render_click()

    assert map_style(view) == "https://tiles.openfreemap.org/styles/fiord"
    assert has_element?(view, ~s(#example-custom-layer-basemap-fiord[aria-pressed="true"]))

    render_click(view, "basemap", %{"basemap" => "liberty"})
    assert map_style(view) == "https://tiles.openfreemap.org/styles/fiord"
  end

  test "before_id puts the layer under the basemap's water, and back on top", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-custom-layer-before-id-water") |> render_click()
    assert config(view)["beforeId"] == "water"
    assert has_element?(view, "#assign-before_id", ~s("water"))

    view |> element("#example-custom-layer-before-id-nil") |> render_click()
    refute Map.has_key?(config(view), "beforeId")

    render_click(view, "before_id", %{"before_id" => "background"})
    refute Map.has_key?(config(view), "beforeId")
  end

  test "min_zoom and max_zoom set the layer's zoom range, and nil lifts a bound", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-custom-layer-min-zoom-2") |> render_click()
    view |> element("#example-custom-layer-max-zoom-3") |> render_click()
    assert %{"minZoom" => 2, "maxZoom" => 3} = config(view)

    view |> element("#example-custom-layer-min-zoom-nil") |> render_click()
    refute Map.has_key?(config(view), "minZoom")
    assert config(view)["maxZoom"] == 3

    render_click(view, "max_zoom", %{"zoom" => "7"})
    render_click(view, "max_zoom", %{"zoom" => "x"})
    assert config(view)["maxZoom"] == 3
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(
             view,
             ~s(#example-custom-layer-map-error[role="alert"]),
             "Failed to fetch"
           )
  end
end
