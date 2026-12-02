defmodule MaplibrexDemoWeb.Examples.ImageExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.ImageExample

  # The image hook only runs in a browser. These tests drive the LiveView and
  # check what reaches each component's data-config, and the layers'
  # data-geojson, which is what the hooks read.

  @vehicles "example-image-vehicles"
  @alerts "example-image-alerts"

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, ImageExample, session: %{"locale" => "en"})
    view
  end

  defp attribute(view, id, name) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("##{id}")
    |> LazyHTML.attribute(name)
    |> hd()
    |> Jason.decode!()
  end

  defp config(view, id), do: attribute(view, id, "data-config")

  # The vehicles in alert, as the layers' data says.
  defp in_alert(view, layer) do
    for %{"properties" => %{"alert" => true, "id" => id}} <-
          attribute(view, layer, "data-geojson")["features"],
        do: id
  end

  test "registers the vehicle icon from the demo's SVG, as an sdf image", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#example-image-vehicle[phx-hook="ImageHook"]))

    assert %{
             "mapId" => "example-image-map",
             "url" => "/images/vehicle.svg",
             "width" => 24,
             "height" => 24,
             "sdf" => true,
             "pixelRatio" => 2
           } = config(view, "example-image-vehicle")
  end

  test "registers the pulse, with the colour and period of the assigns", %{conn: conn} do
    view = mount_example(conn)

    assert %{"animation" => %{"type" => "pulse", "color" => "#c92a2a", "period" => 1500}} =
             config(view, "example-image-alert")
  end

  test "draws the vehicles with the icon, tinted by status and turned to their heading",
       %{conn: conn} do
    view = mount_example(conn)

    assert %{"type" => "symbol", "layout" => layout, "paint" => paint} =
             config(view, @vehicles)["layer"]

    assert layout["icon-image"] == "example-image-vehicle"
    assert layout["icon-rotate"] == ["get", "heading"]
    assert layout["icon-rotation-alignment"] == "map"
    assert ["match", ["get", "status"] | _colours] = paint["icon-color"]

    features = attribute(view, @vehicles, "data-geojson")["features"]
    assert length(features) == 5

    for %{"properties" => properties} <- features do
      assert %{"heading" => heading, "status" => status} = properties
      assert is_number(heading) and status in ~w(moving idle stopped)
    end
  end

  test "draws the pulse under the vehicles in alert", %{conn: conn} do
    view = mount_example(conn)

    assert %{"layout" => %{"icon-image" => "example-image-alert"}, "filter" => ["get", "alert"]} =
             config(view, @alerts)["layer"]

    assert config(view, @alerts)["beforeId"] == @vehicles
    assert in_alert(view, @alerts) == ["TRK-3"]
    assert has_element?(view, "#assign-alerts", "TRK-3")
  end

  test "a vehicle's alert button toggles its alert, and the pulse with it", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-image-alert-VAN-1") |> render_click()

    assert in_alert(view, @alerts) == ["VAN-1", "TRK-3"]
    assert has_element?(view, ~s(#example-image-alert-VAN-1[aria-pressed="true"]))
    assert has_element?(view, "#assign-alerts", "VAN-1, TRK-3")

    view |> element("#example-image-alert-TRK-3") |> render_click()
    view |> element("#example-image-alert-VAN-1") |> render_click()

    assert in_alert(view, @vehicles) == []
    assert has_element?(view, ~s(#example-image-alert-TRK-3[aria-pressed="false"]))
    assert has_element?(view, "#assign-alerts", "—")
  end

  test "a colour button and the period slider change the pulse", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-image-color-purple") |> render_click()
    view |> element("#example-image-options") |> render_change(%{"period" => "750"})

    assert %{"color" => "#7c5cd6", "period" => 750} =
             config(view, "example-image-alert")["animation"]

    assert has_element?(view, ~s(#example-image-color-purple[aria-pressed="true"]))
    assert has_element?(view, "#assign-color", "#7c5cd6")
    assert has_element?(view, "#assign-period", "750")
  end

  test "an unknown colour, vehicle or period is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "pulse_color", %{"color" => "#000000"})
    render_click(view, "alert", %{"id" => "BUS-9"})
    render_change(view, "options", %{"period" => "0"})
    render_change(view, "options", %{"period" => "fast"})

    assert %{"color" => "#c92a2a", "period" => 1500} =
             config(view, "example-image-alert")["animation"]

    assert in_alert(view, @alerts) == ["TRK-3"]
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#example-image-map-error[role="alert"]), "Failed to fetch")
  end

  test "the demo serves the vehicle icon", %{conn: conn} do
    conn = get(conn, "/images/vehicle.svg")

    assert response(conn, 200) =~ "<svg"
    assert [content_type] = get_resp_header(conn, "content-type")
    assert content_type =~ "image/svg+xml"
  end
end
