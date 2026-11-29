defmodule MaplibrexDemoWeb.Examples.AttributionControlExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.AttributionControlExample

  @control ~s([phx-hook="AttributionControlHook"])

  defp mount_example(conn) do
    {:ok, view, _html} =
      live_isolated(conn, AttributionControlExample, session: %{"locale" => "en"})

    view
  end

  defp control(fragment), do: ~s(#{@control}[data-config*='#{fragment}'])

  defp set_options(view, options) do
    view
    |> element("#example-attribution-options")
    |> render_change(
      Map.merge(
        %{"enabled" => "true", "compact" => "false", "custom" => "false", "map" => "true"},
        options
      )
    )
  end

  test "renders the component next to a map that keeps its own attribution on",
       %{conn: conn} do
    view = mount_example(conn)

    # The component takes the place of the map's own: no attribution_control={false}.
    assert has_element?(
             view,
             ~s(#example-attribution-map[data-config*='"attributionControl":true'])
           )

    assert has_element?(view, ~s(#example-attribution#{@control}))
    assert has_element?(view, control(~s("mapId":"example-attribution-map")))
    assert has_element?(view, control(~s("position":"bottom-right")))
    assert has_element?(view, control(~s("compact":false)))
    assert has_element?(view, control(~s("customAttribution":null)))
  end

  test "a position button moves the same control to that corner", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-attribution-position-bottom-left") |> render_click()

    assert has_element?(view, ~s(#example-attribution#{@control}))
    assert has_element?(view, control(~s("position":"bottom-left")))
    assert has_element?(view, ~s(#example-attribution-position-bottom-left[aria-pressed="true"]))
    assert has_element?(view, "#assign-position", "bottom-left")
  end

  test "an unknown position is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "position", %{"position" => "middle"})

    assert has_element?(view, "#assign-position", "bottom-right")
  end

  test "the checkboxes set compact and a custom attribution", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"compact" => "true", "custom" => "true"})

    assert has_element?(view, ~s(#example-attribution#{@control}))
    assert has_element?(view, control(~s("compact":true)))
    assert has_element?(view, control(~s("customAttribution":"MaplibreX demo")))
    assert has_element?(view, "#assign-compact", "true")
    assert has_element?(view, "#assign-custom_attribution", "MaplibreX demo")
  end

  test ":if removes the component, and the map shows its own again", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"enabled" => "false"})

    refute has_element?(view, @control)
    assert has_element?(view, "#assign-enabled", "false")

    assert has_element?(
             view,
             ~s(#example-attribution-map[data-config*='"attributionControl":true'])
           )

    set_options(view, %{"enabled" => "true"})

    assert has_element?(view, ~s(#example-attribution#{@control}))
  end

  test "a checkbox turns the map's own attribution off and on", %{conn: conn} do
    view = mount_example(conn)

    set_options(view, %{"enabled" => "false", "map" => "false"})

    assert has_element?(
             view,
             ~s(#example-attribution-map[data-config*='"attributionControl":false'])
           )

    assert has_element?(view, "#assign-map_attribution", "false")

    set_options(view, %{"enabled" => "false", "map" => "true"})

    assert has_element?(
             view,
             ~s(#example-attribution-map[data-config*='"attributionControl":true'])
           )
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "style failed"})

    assert has_element?(view, ~s(#example-attribution-map-error[role="alert"]), "style failed")
  end
end
