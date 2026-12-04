defmodule MaplibrexDemoWeb.Examples.MarkerExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.MarkerExample

  # The marker hook only runs in a browser. These tests drive the LiveView the
  # way the hook would and check what reaches each marker's data-config,
  # which is what the hook reads.

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, MarkerExample, session: %{"locale" => "en"})
    view
  end

  defp config(id, fragment), do: ~s(##{id}[data-config*="#{fragment}"])

  test "renders a marker next to its map, linked by map_id", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#example-marker-map[phx-hook="MapHook"]))
    assert has_element?(view, ~s(#example-marker[phx-hook="MarkerHook"]))
    assert has_element?(view, config("example-marker", ~s(\\"mapId\\":\\"example-marker-map\\")))
    assert has_element?(view, config("example-marker", ~s(\\"draggable\\":true)))
    assert has_element?(view, config("example-marker", ~s(\\"popup\\":)))
  end

  test "a colour button sets the marker's color", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-marker-color-teal") |> render_click()

    assert has_element?(view, config("example-marker", ~s(\\"color\\":\\"#0f8b8d\\")))
    assert has_element?(view, ~s(#example-marker-color-teal[aria-pressed="true"]))
    assert has_element?(view, ~s(#example-marker-color-purple[aria-pressed="false"]))
    assert has_element?(view, "#assign-color", "#0f8b8d")
  end

  test "an unknown colour is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "color", %{"color" => "#000000"})

    assert has_element?(view, "#assign-color", "#7c5cd6")
  end

  test "the options set scale, draggable and the popup text", %{conn: conn} do
    view = mount_example(conn)

    view
    |> element("#example-marker-options")
    |> render_change(%{"scale" => "1.6", "draggable" => "false", "popup_text" => "Hello"})

    assert has_element?(view, config("example-marker", ~s(\\"scale\\":1.6)))
    assert has_element?(view, config("example-marker", ~s(\\"draggable\\":false)))
    assert has_element?(view, config("example-marker", ~s(\\"text\\":\\"Hello\\")))
    assert has_element?(view, "#assign-scale", "1.6")
    assert has_element?(view, "#assign-draggable", "false")
  end

  test "a blank popup text removes the popup, and a new text adds it back", %{conn: conn} do
    view = mount_example(conn)
    assert has_element?(view, "#assign-popup_text", "Drag me to a new place.")

    view
    |> element("#example-marker-options")
    |> render_change(%{"scale" => "1.0", "draggable" => "true", "popup_text" => "  "})

    refute has_element?(view, config("example-marker", ~s(\\"popup\\":)))
    assert has_element?(view, "#assign-popup_text", "—")

    view
    |> element("#example-marker-options")
    |> render_change(%{"scale" => "1.0", "draggable" => "true", "popup_text" => "Back again"})

    assert has_element?(view, config("example-marker", ~s(\\"text\\":\\"Back again\\")))
    assert has_element?(view, "#assign-popup_text", "Back again")
  end

  test "marker:drag_end brings the dropped position back into the assigns", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "marker:drag_end", %{
      "markerId" => "example-marker",
      "lngLat" => [-9.1512, 38.7301]
    })

    assert has_element?(view, config("example-marker", "-9.1512"))
    assert has_element?(view, "#assign-lng_lat", "-9.1512, 38.7301")
  end

  test "markers are added at the map's centre and removed from the server", %{conn: conn} do
    view = mount_example(conn)
    assert has_element?(view, "#example-marker-remove[disabled]")

    render_hook(view, "map:moved", %{
      "center" => [-9.2001, 38.7002],
      "zoom" => 12,
      "pitch" => 0,
      "bearing" => 0
    })

    view |> element("#example-marker-add") |> render_click()
    view |> element("#example-marker-add") |> render_click()

    assert has_element?(view, ~s(#example-marker-pin-1[phx-hook="MarkerHook"]))
    assert has_element?(view, config("example-marker-pin-1", "-9.2001"))
    assert has_element?(view, "#example-marker-pin-2")
    assert has_element?(view, "#assign-pins", "2")

    view |> element("#example-marker-remove") |> render_click()

    assert has_element?(view, "#example-marker-pin-1")
    refute has_element?(view, "#example-marker-pin-2")
    assert has_element?(view, "#assign-pins", "1")
  end

  # MaplibreX 0.6.0: a new lng_lat is a move over `transition` milliseconds,
  # and one longer than `transition_max_distance` metres a jump (#136).
  describe "transition" do
    test "moves the marker over a second, with no longest move, at first", %{conn: conn} do
      view = mount_example(conn)

      assert has_element?(view, config("example-marker", ~s(\\"transition\\":1000)))
      refute has_element?(view, config("example-marker", "transitionMaxDistance"))
      assert has_element?(view, "#assign-transition", "1000")
      assert has_element?(view, "#assign-transition_max_distance", "nil")
    end

    test "the slider sets transition, 0 for a jump", %{conn: conn} do
      view = mount_example(conn)

      view |> element("#example-marker-motion") |> render_change(%{"transition" => "2500"})
      assert has_element?(view, config("example-marker", ~s(\\"transition\\":2500)))
      assert has_element?(view, "#assign-transition", "2500")

      view |> element("#example-marker-motion") |> render_change(%{"transition" => "0"})
      assert has_element?(view, config("example-marker", ~s(\\"transition\\":0)))
    end

    test "a transition out of the slider's range is ignored", %{conn: conn} do
      view = mount_example(conn)

      for value <- ["-250", "60000", "soon"] do
        render_change(view, "motion", %{"transition" => value})
      end

      assert has_element?(view, "#assign-transition", "1000")
    end

    test "moves the marker to the map's centre, and back to Lisbon", %{conn: conn} do
      view = mount_example(conn)

      render_hook(view, "map:moved", %{
        "center" => [-9.2001, 38.7002],
        "zoom" => 12,
        "pitch" => 0,
        "bearing" => 0
      })

      view |> element("#example-marker-move-centre") |> render_click()
      assert has_element?(view, config("example-marker", "[-9.2001,38.7002]"))
      assert has_element?(view, "#assign-lng_lat", "-9.2001, 38.7002")

      view |> element("#example-marker-move-home") |> render_click()
      assert has_element?(view, config("example-marker", "[-9.1393,38.7223]"))
    end

    test "transition_max_distance makes a longer move a jump, nil removes it", %{conn: conn} do
      view = mount_example(conn)

      view |> element("#example-marker-max-distance-1000") |> render_click()
      assert has_element?(view, config("example-marker", ~s(\\"transitionMaxDistance\\":1000)))
      assert has_element?(view, ~s(#example-marker-max-distance-1000[aria-pressed="true"]))
      assert has_element?(view, "#assign-transition_max_distance", "1000")

      view |> element("#example-marker-max-distance-nil") |> render_click()
      refute has_element?(view, config("example-marker", "transitionMaxDistance"))

      render_click(view, "max_distance", %{"metres" => "77"})
      assert has_element?(view, "#assign-transition_max_distance", "nil")
    end

    test "the dot moves as the pin does", %{conn: conn} do
      view = mount_example(conn)

      view |> element("#example-marker-content-dot") |> render_click()
      view |> element("#example-marker-max-distance-1000") |> render_click()

      assert has_element?(view, config("example-marker", ~s(\\"transition\\":1000)))
      assert has_element?(view, config("example-marker", ~s(\\"transitionMaxDistance\\":1000)))
    end
  end

  # MaplibreX 0.5.0: a marker with a slot is drawn as its content (#122),
  # and popup_offset keeps the popup off it (#125).
  describe "content" do
    @content ~s(#example-marker > [data-marker-content])

    test "is the default pin at first: no slot, and a popup without an offset", %{conn: conn} do
      view = mount_example(conn)

      refute has_element?(view, @content)
      refute has_element?(view, config("example-marker", ~s(\\"offset\\":)))
      assert has_element?(view, ~s(#example-marker-content-pin[aria-pressed="true"]))
      assert has_element?(view, "#assign-content", "pin")
    end

    test "the dot button draws the marker as a pulsing dot, its popup moved off it",
         %{conn: conn} do
      view = mount_example(conn)

      view |> element("#example-marker-content-dot") |> render_click()

      assert has_element?(view, "#{@content} #example-marker-dot")
      assert has_element?(view, "#{@content} #example-marker-dot-ring.motion-safe\\:animate-ping")
      assert has_element?(view, "#{@content} #example-marker-dot-ring.motion-reduce\\:opacity-30")
      assert has_element?(view, config("example-marker", ~s(\\"offset\\":14)))
      assert has_element?(view, config("example-marker", "Drag me to a new place."))
      assert has_element?(view, config("example-marker", ~s(\\"draggable\\":true)))
      assert has_element?(view, ~s(#example-marker-content-dot[aria-pressed="true"]))
      assert has_element?(view, "#assign-content", "dot")
    end

    test "the dot takes the colour and scale of the assigns, the pin back drops the slot",
         %{conn: conn} do
      view = mount_example(conn)

      view |> element("#example-marker-content-dot") |> render_click()
      view |> element("#example-marker-color-teal") |> render_click()

      view
      |> element("#example-marker-options")
      |> render_change(%{"scale" => "1.5", "draggable" => "true", "popup_text" => "Hi"})

      assert has_element?(view, ~s(#example-marker-dot[style*="#0f8b8d"]))
      assert has_element?(view, ~s(#example-marker-dot[style*="scale: 1.5"]))

      view |> element("#example-marker-content-pin") |> render_click()

      refute has_element?(view, @content)
      assert has_element?(view, config("example-marker", ~s(\\"color\\":\\"#0f8b8d\\")))
      refute has_element?(view, config("example-marker", ~s(\\"offset\\":)))
    end

    test "an unknown content is ignored", %{conn: conn} do
      view = mount_example(conn)

      render_click(view, "content", %{"content" => "image"})

      assert has_element?(view, "#assign-content", "pin")
      refute has_element?(view, @content)
    end

    test "marker:drag_end keeps the dot's position", %{conn: conn} do
      view = mount_example(conn)
      view |> element("#example-marker-content-dot") |> render_click()

      render_hook(view, "marker:drag_end", %{
        "markerId" => "example-marker",
        "lngLat" => [-9.1512, 38.7301]
      })

      assert has_element?(view, config("example-marker", "-9.1512"))
      assert has_element?(view, @content)
    end
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#example-marker-map-error[role="alert"]), "Failed to fetch")
  end

  test "shows the basemap attribution", %{conn: conn} do
    view = mount_example(conn)

    refute has_element?(
             view,
             config("example-marker-map", ~s(\\"attributionControl\\":false))
           )
  end

  # The demo is public: the markers a visitor adds are kept in the LiveView,
  # so there is a cap.
  test "adds at most 50 markers", %{conn: conn} do
    view = mount_example(conn)

    for _ <- 1..50, do: view |> element("#example-marker-add") |> render_click()

    assert has_element?(view, "#example-marker-pin-50")
    assert has_element?(view, "#example-marker-add[disabled]")

    render_click(view, "add_pin", %{})

    refute has_element?(view, "#example-marker-pin-51")
    assert has_element?(view, "#assign-pins", "50")

    view |> element("#example-marker-remove") |> render_click()
    refute has_element?(view, "#example-marker-add[disabled]")
  end
end
