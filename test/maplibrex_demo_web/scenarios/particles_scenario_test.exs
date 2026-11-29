defmodule MaplibrexDemoWeb.Scenarios.ParticlesScenarioTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Scenarios.ParticlesScenario

  @layer "#scenario-particles-layer"

  defp mount_scenario(conn) do
    {:ok, view, _html} = live_isolated(conn, ParticlesScenario, session: %{"locale" => "en"})
    view
  end

  defp config(view) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query(@layer)
    |> LazyHTML.attribute("data-config")
    |> hd()
    |> Jason.decode!()
  end

  defp uniforms(view), do: config(view)["uniforms"]

  defp map_style(view) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("#scenario-particles-map")
    |> LazyHTML.attribute("data-config")
    |> hd()
    |> Jason.decode!()
    |> Map.fetch!("style")
  end

  # `target` is the slider that changed, as LiveView names it in "_target".
  defp set_options(view, options, target \\ "speed") do
    defaults = %{
      "speed" => "1.0",
      "turbulence" => "0.3",
      "direction" => "90",
      "point_size" => "3.0",
      "opacity" => "0.8"
    }

    view
    |> element("#scenario-particles-options")
    |> render_change(Map.merge(defaults, Map.put(options, "_target", [target])))
  end

  defp assert_close([x, y], [ex, ey]) do
    assert_in_delta x, ex, 0.001
    assert_in_delta y, ey, 0.001
  end

  test "draws a custom WebGL layer with its own shaders, next to its map", %{conn: conn} do
    view = mount_scenario(conn)

    assert has_element?(view, ~s(#scenario-particles-map[phx-hook="MapHook"]))
    assert has_element?(view, ~s(#{@layer}[phx-hook="CustomLayerHook"]))

    config = config(view)
    assert config["mapId"] == "scenario-particles-map"
    assert config["vertexShader"] =~ "gl_Position"
    assert config["fragmentShader"] =~ "gl_FragColor"
    assert Map.has_key?(config["uniforms"], "u_time")
    refute Map.has_key?(config, "beforeId")
    refute Map.has_key?(config, "minZoom")
    refute Map.has_key?(config, "maxZoom")
  end

  test "the layer comes before its map in the page", %{conn: conn} do
    ids =
      conn
      |> mount_scenario()
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query(~s([phx-hook="CustomLayerHook"], [phx-hook="MapHook"]))
      |> LazyHTML.attribute("id")

    assert ids == ["scenario-particles-layer", "scenario-particles-map"]
  end

  test "a preset sets every uniform at once", %{conn: conn} do
    view = mount_scenario(conn)

    view |> element("#scenario-particles-preset-lava_flow") |> render_click()

    uniforms = uniforms(view)
    assert uniforms["u_color"] == [1.0, 0.3, 0.1]
    assert uniforms["u_speed"] == 0.5
    assert_close(uniforms["u_flow_direction"], [0.0, -1.0])
    assert has_element?(view, ~s(#scenario-particles-preset-lava_flow[aria-pressed="true"]))
    assert has_element?(view, "#assign-preset", "lava_flow")
  end

  test "an unknown preset is ignored", %{conn: conn} do
    view = mount_scenario(conn)

    render_click(view, "preset", %{"preset" => "plasma"})

    assert has_element?(view, "#assign-preset", "ocean_currents")
  end

  test "a colour button sets u_color", %{conn: conn} do
    view = mount_scenario(conn)

    view |> element("#scenario-particles-color-green") |> render_click()

    assert uniforms(view)["u_color"] == [0.3, 0.85, 0.45]
  end

  test "the direction is a compass bearing: its labels and the flow agree", %{conn: conn} do
    view = mount_scenario(conn)

    assert has_element?(view, "#scenario-particles-direction-labels", "N")

    # MapLibre's Mercator y grows southwards, so north is -y.
    for {degrees, flow} <- [{"0", [0, -1]}, {"90", [1, 0]}, {"180", [0, 1]}, {"270", [-1, 0]}] do
      set_options(view, %{"direction" => degrees}, "direction")
      assert_close(uniforms(view)["u_flow_direction"], flow)
    end

    assert has_element?(view, "#assign-direction", "270°")
  end

  test "the sliders set speed, turbulence and size in the layer's uniforms", %{conn: conn} do
    view = mount_scenario(conn)

    set_options(view, %{"speed" => "2.5", "turbulence" => "0.75", "point_size" => "6.5"})

    uniforms = uniforms(view)
    assert uniforms["u_speed"] == 2.5
    assert uniforms["u_turbulence"] == 0.75
    assert uniforms["u_point_size"] == 6.5
  end

  test "the opacity slider pushes u_opacity alone, and the next uniforms carry it", %{conn: conn} do
    view = mount_scenario(conn)
    before = uniforms(view)

    set_options(view, %{"opacity" => "0.4"}, "opacity")

    assert_push_event(view, "update_uniforms_scenario-particles-layer", %{
      uniforms: %{"u_opacity" => 0.4} = pushed
    })

    assert map_size(pushed) == 1
    assert uniforms(view) == before
    assert has_element?(view, "#assign-opacity", "0.4")

    view |> element("#scenario-particles-color-green") |> render_click()

    assert uniforms(view)["u_opacity"] == 0.4
  end

  test "the basemap buttons change the map's style", %{conn: conn} do
    view = mount_scenario(conn)
    assert map_style(view) == "https://tiles.openfreemap.org/styles/dark"

    view |> element("#scenario-particles-basemap-fiord") |> render_click()

    assert map_style(view) == "https://tiles.openfreemap.org/styles/fiord"
    assert has_element?(view, ~s(#scenario-particles-basemap-fiord[aria-pressed="true"]))

    render_click(view, "basemap", %{"basemap" => "liberty"})
    assert map_style(view) == "https://tiles.openfreemap.org/styles/fiord"
  end

  test "before_id puts the layer under the basemap's water, and back on top", %{conn: conn} do
    view = mount_scenario(conn)

    view |> element("#scenario-particles-before-id-water") |> render_click()
    assert config(view)["beforeId"] == "water"
    assert has_element?(view, "#assign-before_id", ~s("water"))

    view |> element("#scenario-particles-before-id-nil") |> render_click()
    refute Map.has_key?(config(view), "beforeId")

    render_click(view, "before_id", %{"before_id" => "background"})
    refute Map.has_key?(config(view), "beforeId")
  end

  test "min_zoom and max_zoom set the layer's zoom range, and nil lifts a bound", %{conn: conn} do
    view = mount_scenario(conn)

    view |> element("#scenario-particles-min-zoom-2") |> render_click()
    view |> element("#scenario-particles-max-zoom-3") |> render_click()
    assert %{"minZoom" => 2, "maxZoom" => 3} = config(view)

    view |> element("#scenario-particles-min-zoom-nil") |> render_click()
    refute Map.has_key?(config(view), "minZoom")
    assert config(view)["maxZoom"] == 3

    render_click(view, "max_zoom", %{"zoom" => "7"})
    render_click(view, "max_zoom", %{"zoom" => "x"})
    assert config(view)["maxZoom"] == 3
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#scenario-particles-map-error[role="alert"]), "Failed to fetch")
  end
end
