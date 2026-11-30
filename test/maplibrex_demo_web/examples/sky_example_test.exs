defmodule MaplibrexDemoWeb.Examples.SkyExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.SkyExample

  # A map has one sky component, whose element's id is "sky-" <> map_id.
  @sky "#sky-example-sky-map"
  @map "#example-sky-map"

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, SkyExample, session: %{"locale" => "en"})
    view
  end

  defp sky_config(view) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query(@sky)
    |> LazyHTML.attribute("data-config")
    |> Enum.map(&Jason.decode!/1)
  end

  defp map_config(view) do
    [config] =
      view
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query(@map)
      |> LazyHTML.attribute("data-config")

    Jason.decode!(config)
  end

  defp set_options(view, options) do
    view
    |> element("#example-sky-options")
    |> render_change(
      Map.merge(
        %{
          "pitch" => "80",
          "sky_horizon_blend" => "0.5",
          "horizon_fog_blend" => "0.8",
          "fog_ground_blend" => "0.5",
          "enabled" => "true",
          "terrain" => "false"
        },
        options
      )
    )
  end

  test "sets a sky on a map pitched far enough to show it", %{conn: conn} do
    view = mount_example(conn)

    # MapLibre draws the sky above the horizon only: on a flat map from a
    # pitch of about 69 degrees, past its default maximum of 60.
    assert %{"pitch" => pitch, "maxPitch" => 85} = map_config(view)
    assert pitch > 69

    assert [%{"mapId" => "example-sky-map", "sky" => sky}] = sky_config(view)

    assert %{
             "sky-color" => "#199EF3",
             "horizon-color" => "#ffffff",
             "fog-color" => "#d6e4f0",
             "sky-horizon-blend" => 0.5,
             "horizon-fog-blend" => 0.8,
             "fog-ground-blend" => 0.5
           } = sky
  end

  test "a palette sets the sky, horizon and fog colours", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-sky-palette-dusk") |> render_click()

    assert [%{"sky" => %{"sky-color" => "#2b3a67", "horizon-color" => "#f4a261"}}] =
             sky_config(view)

    assert has_element?(view, ~s(#example-sky-palette-dusk[aria-pressed="true"]))
    assert has_element?(view, "#assign-palette", "dusk")
  end

  test "an unknown palette is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "palette", %{"palette" => "noon"})

    assert has_element?(view, "#assign-palette", "day")
  end

  test "the sliders set the blends and the map's pitch", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{
      "sky_horizon_blend" => "0.9",
      "horizon_fog_blend" => "0.2",
      "pitch" => "50"
    })

    assert [%{"sky" => %{"sky-horizon-blend" => 0.9, "horizon-fog-blend" => 0.2}}] =
             sky_config(view)

    assert %{"pitch" => 50} = map_config(view)
    assert has_element?(view, "#assign-sky_horizon_blend", "0.9")
  end

  test "the enabled checkbox removes and brings back the sky with :if", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"enabled" => "false"})
    refute has_element?(view, @sky)

    set_options(view, %{"enabled" => "true"})
    assert has_element?(view, @sky)
  end

  test "the terrain checkbox adds 3D terrain, over which the fog is drawn", %{conn: conn} do
    view = mount_example(conn)
    refute has_element?(view, "#terrain-example-sky-map")

    set_options(view, %{"terrain" => "true"})

    assert has_element?(view, ~s(#example-sky-dem[phx-hook="RasterDEMSourceHook"]))
    assert has_element?(view, ~s(#terrain-example-sky-map[phx-hook="TerrainHook"]))
  end

  test "sky:enabled and sky:disabled keep the status", %{conn: conn} do
    view = mount_example(conn)
    assert has_element?(view, "#assign-status", "waiting")

    render_hook(view, "sky:enabled", %{})
    assert has_element?(view, "#assign-status", "enabled")

    render_hook(view, "sky:disabled", %{})
    assert has_element?(view, "#assign-status", "disabled")
  end

  test "map:moved brings the pitch back into the assigns", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:moved", %{
      "center" => [11.4, 47.3],
      "zoom" => 11,
      "pitch" => 72.5,
      "bearing" => 0
    })

    assert has_element?(view, "#assign-pitch", "72.5")
  end

  test "map:error and terrain:error are shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})
    assert has_element?(view, ~s(#example-sky-map-error[role="alert"]), "Failed to fetch")

    render_hook(view, "terrain:error", %{"error" => "source not found"})
    assert has_element?(view, ~s(#example-sky-map-error[role="alert"]), "source not found")
  end
end
