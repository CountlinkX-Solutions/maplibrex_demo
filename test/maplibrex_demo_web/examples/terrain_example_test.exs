defmodule MaplibrexDemoWeb.Examples.TerrainExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.TerrainExample

  @terrain "#terrain-example-terrain-map"
  @control "#example-terrain-control"

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, TerrainExample, session: %{"locale" => "en"})
    view
  end

  defp set_options(view, options) do
    view
    |> element("#example-terrain-options")
    |> render_change(
      Map.merge(
        %{"exaggeration" => "1.5", "pitch" => "70", "enabled" => "true", "control" => "false"},
        options
      )
    )
  end

  test "renders terrain over a DEM source, next to a pitched map", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(
             view,
             ~s(#example-terrain-map[phx-hook="MapHook"][data-config*="\\"pitch\\":70"])
           )

    assert has_element?(view, ~s(#example-terrain-map[data-config*="\\"maxPitch\\":85"]))
    assert has_element?(view, ~s(#example-terrain-dem[phx-hook="RasterDEMSourceHook"]))

    assert has_element?(
             view,
             ~s(#{@terrain}[phx-hook="TerrainHook"][data-config*="\\"sourceId\\":\\"example-terrain-dem\\""])
           )

    assert has_element?(view, ~s(#{@terrain}[data-config*="\\"exaggeration\\":1.5"]))
  end

  test "the sliders set the terrain's exaggeration and the map's pitch", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"exaggeration" => "2.5", "pitch" => "75"})

    assert has_element?(view, ~s(#{@terrain}[data-config*="\\"exaggeration\\":2.5"]))
    assert has_element?(view, ~s(#example-terrain-map[data-config*="\\"pitch\\":75"]))
    assert has_element?(view, "#assign-exaggeration", "2.5")
    assert has_element?(view, "#assign-pitch", "75")
  end

  test "a whole-number exaggeration still reaches the terrain as a float", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"exaggeration" => "2"})

    assert has_element?(view, ~s(#{@terrain}[data-config*="\\"exaggeration\\":2.0"]))
  end

  test "the enabled checkbox removes and brings back the terrain with :if", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"enabled" => "false"})
    refute has_element?(view, @terrain)
    assert has_element?(view, "#example-terrain-dem")

    set_options(view, %{"enabled" => "true"})
    assert has_element?(view, @terrain)
  end

  test "terrain:enabled and terrain:disabled keep the status", %{conn: conn} do
    view = mount_example(conn)
    assert has_element?(view, "#assign-status", "waiting")

    render_hook(view, "terrain:enabled", %{
      "source_id" => "example-terrain-dem",
      "exaggeration" => 1.5
    })

    assert has_element?(view, "#assign-status", "enabled")

    render_hook(view, "terrain:disabled", %{})
    assert has_element?(view, "#assign-status", "disabled")
  end

  test "map:moved brings the pitch back into the assigns", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:moved", %{
      "center" => [11.4, 47.3],
      "zoom" => 12,
      "pitch" => 42.5,
      "bearing" => 0
    })

    assert has_element?(view, "#assign-pitch", "42.5")
  end

  test "the terrain_control checkbox adds a terrain button for the same DEM source",
       %{conn: conn} do
    view = mount_example(conn)
    refute has_element?(view, @control)

    set_options(view, %{"control" => "true", "exaggeration" => "2.5"})

    assert has_element?(
             view,
             ~s(#{@control}[phx-hook="TerrainControlHook"][data-config*='"terrainSourceId":"example-terrain-dem"'])
           )

    assert has_element?(view, ~s(#{@control}[data-config*='"exaggeration":2.5']))
    assert has_element?(view, ~s(#{@control}[data-config*='"enabled":true']))
    assert has_element?(view, "#assign-control", "true")

    set_options(view, %{"control" => "false"})
    refute has_element?(view, @control)
  end

  test "terrain_control:toggled keeps the button's state, rendered back to it", %{conn: conn} do
    view = mount_example(conn)
    set_options(view, %{"control" => "true"})

    render_hook(view, "terrain_control:toggled", %{
      "enabled" => false,
      "source_id" => "example-terrain-dem",
      "exaggeration" => 1.5
    })

    assert has_element?(view, "#assign-control_enabled", "false")
    assert has_element?(view, ~s(#{@control}[data-config*='"enabled":false']))
  end

  test "terrain_control:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)
    set_options(view, %{"control" => "true"})

    render_hook(view, "terrain_control:error", %{"error" => "source not found"})

    assert has_element?(view, ~s(#example-terrain-map-error[role="alert"]), "source not found")
  end

  test "terrain:error and map:error are shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "terrain:error", %{"error" => "WebGL unavailable"})

    assert has_element?(view, ~s(#example-terrain-map-error[role="alert"]), "WebGL unavailable")
    assert has_element?(view, "#assign-status", "error")
  end
end
