defmodule MaplibrexDemoWeb.Scenarios.FlowScenarioTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Scenarios.FlowScenario

  @layer "#scenario-flow-layer"
  @fields Path.expand("../../../priv/static/fields/fields.json", __DIR__)
          |> File.read!()
          |> Jason.decode!()

  defp mount_scenario(conn) do
    {:ok, view, _html} = live_isolated(conn, FlowScenario, session: %{"locale" => "en"})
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

  defp set_options(view, options) do
    defaults = %{"particles" => "8000", "speed_factor" => "4.0", "trail" => "0.97"}

    view
    |> element("#scenario-flow-options")
    |> render_change(Map.merge(Map.put(defaults, "opacity", "0.9"), options))
  end

  defp click(view, payload) do
    render_hook(view, "flow:clicked", Map.merge(%{"layer_id" => "scenario-flow-layer"}, payload))
  end

  test "draws the wind field with the wind_flow preset over its map", %{conn: conn} do
    view = mount_scenario(conn)
    wind = @fields["wind"]

    assert has_element?(view, ~s(#scenario-flow-map[phx-hook="MapHook"]))
    assert has_element?(view, ~s(#{@layer}[phx-hook="FlowLayerHook"]))

    config = config(view)
    assert config["mapId"] == "scenario-flow-map"
    assert config["field"] == "/fields/wind-10m.png"
    assert config["bounds"] == wind["bounds"]
    assert config["uRange"] == wind["u_range"]
    assert config["vRange"] == wind["v_range"]
    assert config["events"] == ["flow:clicked", "flow:error"]

    assert %{"particles" => 8000, "speedFactor" => 4.0, "trail" => 0.97, "opacity" => 0.9} =
             config

    assert has_element?(view, ~s(#scenario-flow-variable-wind[aria-pressed="true"]))
    assert has_element?(view, "#assign-preset", "wind_flow")
  end

  test "serves the field images it names", %{conn: conn} do
    for {_id, %{"file" => file}} <- @fields do
      assert conn |> get("/fields/#{file}") |> response(200) |> byte_size() > 0
    end
  end

  test "the legend is the colour ramp the preset draws with, in m/s and knots", %{conn: conn} do
    view = mount_scenario(conn)

    for variable <- ["wind", "currents"] do
      view |> element("#scenario-flow-variable-#{variable}") |> render_click()

      ramp = config(view)["colorRamp"]
      speeds = Enum.map(ramp, &hd/1)
      html = render(view)

      for [_speed, color] <- ramp do
        assert html =~ color, "#{color} of #{variable} not in the legend"
      end

      ticks =
        html
        |> LazyHTML.from_fragment()
        |> LazyHTML.query("#scenario-flow-legend-ms span")
        |> Enum.map(&(&1 |> LazyHTML.text() |> String.trim() |> Float.parse() |> elem(0)))

      assert ticks == Enum.map(speeds, &(&1 * 1.0))

      # The stops are evenly spaced, the colours between them interpolated
      # by speed as the layer does: a scale linear from stop to stop.
      positions =
        html
        |> LazyHTML.from_fragment()
        |> LazyHTML.query("#scenario-flow-legend-ms span")
        |> LazyHTML.attribute("style")
        |> Enum.map(fn style ->
          [_, left] = Regex.run(~r/left: ([\d.]+)%/, style)
          String.to_float(left)
        end)

      last = length(ramp) - 1
      assert positions == for(i <- 0..last, do: Float.round(i / last * 100, 2))
    end

    # 30 m/s, the top of the wind ramp, is 58 knots; 2 m/s, of the currents', 3.9.
    view |> element("#scenario-flow-variable-wind") |> render_click()
    assert has_element?(view, "#scenario-flow-legend-kn", "58")
    refute has_element?(view, "#scenario-flow-legend-kn", "58.3")
    view |> element("#scenario-flow-variable-currents") |> render_click()
    assert has_element?(view, "#scenario-flow-legend-kn", "3.9")
  end

  test "the variable buttons switch field, bounds, ranges and preset on the same layer",
       %{conn: conn} do
    view = mount_scenario(conn)
    currents = @fields["currents"]

    view |> element("#scenario-flow-variable-currents") |> render_click()

    config = config(view)
    assert config["id"] == "scenario-flow-layer"
    assert config["field"] == "/fields/currents.png"
    assert config["bounds"] == currents["bounds"]
    assert config["uRange"] == currents["u_range"]
    assert config["vRange"] == currents["v_range"]
    assert %{"particles" => 10_000, "speedFactor" => 40.0} = config
    assert has_element?(view, "#assign-preset", "ocean_currents")
    assert has_element?(view, ~s(#scenario-flow-variable-currents[aria-pressed="true"]))

    view |> element("#scenario-flow-variable-wind") |> render_click()
    assert config(view)["field"] == "/fields/wind-10m.png"
  end

  test "an unknown variable is ignored", %{conn: conn} do
    view = mount_scenario(conn)

    render_click(view, "variable", %{"variable" => "waves"})

    assert config(view)["field"] == "/fields/wind-10m.png"
  end

  test "the sliders set particles, speed_factor, trail and opacity", %{conn: conn} do
    view = mount_scenario(conn)

    set_options(view, %{
      "particles" => "20000",
      "speed_factor" => "6.5",
      "trail" => "0.9",
      "opacity" => "0.5"
    })

    assert %{"particles" => 20_000, "speedFactor" => 6.5, "trail" => 0.9, "opacity" => 0.5} =
             config(view)
  end

  test "slider values out of range are clamped, and others keep the value", %{conn: conn} do
    view = mount_scenario(conn)

    set_options(view, %{"particles" => "5000000", "trail" => "1", "speed_factor" => "fast"})

    assert %{"particles" => 30_000, "trail" => 0.99, "speedFactor" => 4.0} = config(view)
  end

  test "a click on the wind reports its speed, where it goes and where it comes from",
       %{conn: conn} do
    view = mount_scenario(conn)

    click(view, %{
      "lngLat" => [-30.5, 41.2],
      "u" => 7.1,
      "v" => -2.4,
      "speed" => 7.49,
      "direction" => 108.7
    })

    assert has_element?(view, "#assign-point", "41.20° N, 30.50° W")
    assert has_element?(view, "#assign-speed", "7.5 m/s · 14.6 kn")
    assert has_element?(view, "#assign-towards", "109°")
    assert has_element?(view, "#assign-from", "289°")
  end

  test "a click on the currents gives only where they go, with two decimals", %{conn: conn} do
    view = mount_scenario(conn)
    view |> element("#scenario-flow-variable-currents") |> render_click()

    click(view, %{
      "lngLat" => [-74.0, 36.5],
      "u" => 1.2,
      "v" => 0.9,
      "speed" => 1.5,
      "direction" => 53.13
    })

    assert has_element?(view, "#assign-speed", "1.50 m/s · 2.92 kn")
    assert has_element?(view, "#assign-towards", "53°")
    assert has_element?(view, "#assign-from", "—")
  end

  test "a direction that rounds to 360 is 0, and the wind comes from 180", %{conn: conn} do
    view = mount_scenario(conn)

    click(view, %{"lngLat" => [0.0, 0.0], "speed" => 2.0, "direction" => 359.6})

    assert has_element?(view, "#assign-towards", ~r/(?<![0-9])0°/)
    assert has_element?(view, "#assign-from", "180°")
  end

  test "where the flow is still there is no direction", %{conn: conn} do
    view = mount_scenario(conn)

    click(view, %{"lngLat" => [10.0, -5.0], "u" => 0, "v" => 0, "speed" => 0, "direction" => nil})

    assert has_element?(view, "#assign-point", "5.00° S, 10.00° E")
    assert has_element?(view, "#assign-towards", "—")
    assert has_element?(view, "#assign-from", "—")
  end

  test "switching field forgets the click, which was on the other one", %{conn: conn} do
    view = mount_scenario(conn)
    click(view, %{"lngLat" => [0.0, 0.0], "speed" => 3.0, "direction" => 90.0})

    view |> element("#scenario-flow-variable-currents") |> render_click()

    assert has_element?(view, "#assign-speed", "—")
  end

  test "a click payload it does not know is ignored", %{conn: conn} do
    view = mount_scenario(conn)

    click(view, %{"lngLat" => "here", "speed" => 3.0, "direction" => 90.0})

    assert has_element?(view, "#assign-point", "—")
  end

  test "flow:error is shown, until another field is chosen", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "flow:error", %{
      "layer_id" => "scenario-flow-layer",
      "field" => "/fields/wind-10m.png",
      "error" => "Failed to fetch"
    })

    assert has_element?(view, ~s(#scenario-flow-field-error[role="alert"]), "Failed to fetch")

    view |> element("#scenario-flow-variable-currents") |> render_click()
    refute has_element?(view, "#scenario-flow-field-error")
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#scenario-flow-map-error[role="alert"]), "Failed to fetch")
  end

  test "says when each field is for and where it comes from", %{conn: conn} do
    view = mount_scenario(conn)

    assert has_element?(view, "#scenario-flow-source", "2026-11-30 00:00 UTC")
    assert has_element?(view, "#scenario-flow-source", "GFS")

    assert has_element?(
             view,
             ~s(#scenario-flow-source a[href="#{@fields["wind"]["license_url"]}"])
           )

    view |> element("#scenario-flow-variable-currents") |> render_click()

    assert has_element?(view, "#scenario-flow-source", "2026-11-28 00:00 UTC")
    assert has_element?(view, "#scenario-flow-source", "CoastWatch")
  end

  test "credits the field drawn on the map, next to the basemap's", %{conn: conn} do
    view = mount_scenario(conn)
    attribution = fn -> config(view, "#scenario-flow-attribution")["customAttribution"] end

    assert attribution.() == @fields["wind"]["attribution"]
    assert attribution.() =~ "NOAA/NCEP GFS"
    assert config(view, "#scenario-flow-attribution")["compact"] == false

    view |> element("#scenario-flow-variable-currents") |> render_click()

    assert attribution.() == @fields["currents"]["attribution"]
    assert attribution.() =~ "AVISO+"
  end

  test "keeps a dark basemap in both themes", %{conn: conn} do
    view = mount_scenario(conn)

    render_hook(view, "theme", %{"theme" => "light"})

    assert config(view, "#scenario-flow-map")["style"] ==
             "https://tiles.openfreemap.org/styles/dark"
  end
end
