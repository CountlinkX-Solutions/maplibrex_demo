defmodule MaplibrexDemoWeb.Examples.ControlGroupExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.ControlGroupExample

  @group ~s(#example-control-group[phx-hook="ControlGroupHook"])

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, ControlGroupExample, session: %{"locale" => "en"})
    view
  end

  defp button(level), do: "#example-control-group-content #example-control-group-#{level}"

  test "renders one group of three control buttons on the map", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#{@group}[data-config*='"position":"top-left"']))
    assert has_element?(view, ~s(#{@group}[data-config*='"orientation":"vertical"']))

    for level <- ~w(country city street) do
      assert has_element?(
               view,
               ~s(#{button(level)}[phx-hook="ControlButtonHook"][phx-click="zoom"][phx-value-level="#{level}"])
             )

      assert has_element?(
               view,
               ~s(#{button(level)}[data-config*='"mapId":"example-control-group-map"'])
             )
    end

    assert has_element?(view, ~s(#example-control-group-city-button[title="Zoom to the city"]))
    assert has_element?(view, ~s(#{button("city")}[data-config*='"active":true']))
    assert has_element?(view, ~s(#{button("street")}[data-config*='"active":false']))
  end

  test "a button in the group sets the map's zoom and becomes the active one", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-control-group-street") |> render_click()

    assert has_element?(view, ~s(#example-control-group-map[data-config*='"zoom":16']))
    assert has_element?(view, ~s(#{button("street")}[data-config*='"active":true']))
    assert has_element?(view, ~s(#{button("city")}[data-config*='"active":false']))
    assert has_element?(view, "#assign-zoom", "16")
  end

  test "an orientation button lays the group out in a row, and back", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-control-group-orientation-horizontal") |> render_click()

    assert has_element?(view, ~s(#{@group}[data-config*='"orientation":"horizontal"']))
    assert has_element?(view, "#example-control-group-content.maplibrex-control-group-horizontal")

    assert has_element?(
             view,
             ~s(#example-control-group-orientation-horizontal[aria-pressed="true"])
           )

    assert has_element?(view, "#assign-orientation", "horizontal")

    view |> element("#example-control-group-orientation-vertical") |> render_click()

    assert has_element?(view, ~s(#{@group}[data-config*='"orientation":"vertical"']))
  end

  test "an unknown level or orientation is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "zoom", %{"level" => "orbit"})
    render_click(view, "orientation", %{"orientation" => "diagonal"})

    assert has_element?(view, "#assign-zoom", "11")
    assert has_element?(view, "#assign-orientation", "vertical")
  end

  test "map:moved keeps the zoom current, so a level can be chosen again", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:moved", %{"zoom" => 12.5})

    assert has_element?(view, "#assign-zoom", "12.5")
    refute has_element?(view, ~s(#example-control-group-content [data-config*='"active":true']))

    view |> element("#example-control-group-city") |> render_click()
    assert has_element?(view, ~s(#example-control-group-map[data-config*='"zoom":11']))
  end
end
