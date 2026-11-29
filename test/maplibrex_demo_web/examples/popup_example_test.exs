defmodule MaplibrexDemoWeb.Examples.PopupExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.PopupExample

  @popup ~s(#example-popup[phx-hook="PopupHook"])

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, PopupExample, session: %{"locale" => "en"})
    view
  end

  test "renders a popup next to the map, open at the first place", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#example-popup-map[phx-hook="MapHook"]))
    assert has_element?(view, ~s(#{@popup}[data-config*='"mapId":"example-popup-map"']))
    assert has_element?(view, ~s(#{@popup}[data-config*='"open":true']))
    assert has_element?(view, ~s(#{@popup}[data-config*='"lngLat":[12.4922,41.8902]']))
    assert has_element?(view, "#example-popup-content", "Colosseum")
    assert has_element?(view, "#assign-open", "true")
  end

  test "a place button moves the popup there and opens it", %{conn: conn} do
    view = mount_example(conn)
    view |> element("#example-popup-options") |> render_change(%{"open" => "false"})

    view |> element("#example-popup-place-trevi") |> render_click()

    assert has_element?(view, ~s(#{@popup}[data-config*='"lngLat":[12.4833,41.9009]']))
    assert has_element?(view, ~s(#example-popup-map[data-config*='"center":[12.4833,41.9009]']))
    assert has_element?(view, ~s(#{@popup}[data-config*='"open":true']))
    assert has_element?(view, "#example-popup-content", "Trevi Fountain")
    assert has_element?(view, ~s(#example-popup-place-trevi[aria-pressed="true"]))
    assert has_element?(view, "#assign-place", "trevi")
  end

  test "an unknown place is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "place", %{"place" => "atlantis"})

    assert has_element?(view, "#assign-place", "colosseum")
  end

  test "the open checkbox closes and reopens the popup", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-popup-options") |> render_change(%{"open" => "false"})
    assert has_element?(view, ~s(#{@popup}[data-config*='"open":false']))
    assert has_element?(view, "#assign-open", "false")

    view |> element("#example-popup-options") |> render_change(%{"open" => "true"})
    assert has_element?(view, ~s(#{@popup}[data-config*='"open":true']))
  end

  test "popup:closed and popup:opened from the browser keep open in step", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "popup:closed", %{"popupId" => "example-popup"})
    assert has_element?(view, "#assign-open", "false")
    assert has_element?(view, "#assign-last_event", "popup:closed")
    assert has_element?(view, ~s(#{@popup}[data-config*='"open":false']))

    render_hook(view, "popup:opened", %{"popupId" => "example-popup", "lngLat" => [12.49, 41.89]})
    assert has_element?(view, "#assign-open", "true")
    assert has_element?(view, "#assign-last_event", "popup:opened")
  end

  test "leaves the anchor to MapLibre until an anchor is chosen", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(view, ~s(#{@popup}[data-config*='"anchor":"auto"']))
    assert has_element?(view, ~s(#example-popup-anchor-auto[aria-pressed="true"]))

    view |> element("#example-popup-anchor-top") |> render_click()

    assert has_element?(view, ~s(#{@popup}[data-config*='"anchor":"top"']))
    assert has_element?(view, ~s(#example-popup-anchor-top[aria-pressed="true"]))
    assert has_element?(view, "#assign-anchor", "top")
  end

  test "an unknown anchor is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "anchor", %{"anchor" => "sideways"})

    assert has_element?(view, "#assign-anchor", "auto")
  end

  test "the commands act on the popup in the browser, with no event to the server",
       %{conn: conn} do
    view = mount_example(conn)

    for {id, event} <- [
          {"example-popup-cmd-open", "maplibrex:popup_open"},
          {"example-popup-cmd-close", "maplibrex:popup_close"},
          {"example-popup-cmd-toggle", "maplibrex:popup_toggle"}
        ] do
      assert has_element?(view, ~s(##{id}[phx-click*="#{event}"]))
      assert has_element?(view, ~s(##{id}[phx-click*="#example-popup"]))
      refute has_element?(view, ~s(##{id}[phx-click*='"push"']))
    end

    assert has_element?(view, ~s(#example-popup-cmd-open[phx-click*="[12.4922,41.8902]"]))
  end

  describe "LiveView bindings in the popup's content" do
    test "the like button counts, and the popup shows the count", %{conn: conn} do
      view = mount_example(conn)

      assert has_element?(view, "#example-popup-content #example-popup-like[phx-click=like]")
      assert has_element?(view, "#example-popup-content #example-popup-likes", "0 likes")

      view |> element("#example-popup-like") |> render_click()
      assert has_element?(view, "#example-popup-likes", "1 like")

      view |> element("#example-popup-like") |> render_click()
      assert has_element?(view, "#example-popup-likes", "2 likes")
      assert has_element?(view, "#assign-likes", "2")
    end

    test "the note form has a labelled input, its length follows phx-change", %{conn: conn} do
      view = mount_example(conn)

      assert has_element?(view, "#example-popup-content form#example-popup-note[phx-change=note]")
      assert has_element?(view, ~s(#example-popup-note label[for="example-popup-note-text"]))
      assert has_element?(view, ~s(label[for="example-popup-note-text"]), "Note")
      assert has_element?(view, ~s(#example-popup-note input#example-popup-note-text[type=text]))
      assert has_element?(view, "#example-popup-note-length", "0/40")

      view
      |> element("#example-popup-note")
      |> render_change(%{"note" => %{"text" => "Lovely place"}})

      assert has_element?(view, ~s(#example-popup-note-text[value="Lovely place"]))
      assert has_element?(view, "#example-popup-note-length", "12/40")
      assert has_element?(view, "#assign-note", "—")
    end

    test "phx-submit saves the note, shown next to the map", %{conn: conn} do
      view = mount_example(conn)

      view
      |> element("#example-popup-note")
      |> render_submit(%{"note" => %{"text" => "  Lovely place "}})

      assert has_element?(view, "#assign-note", "Lovely place")

      view |> element("#example-popup-note") |> render_submit(%{"note" => %{"text" => "   "}})
      assert has_element?(view, "#assign-note", "—")
    end

    test "the content stays with the popup through a move", %{conn: conn} do
      view = mount_example(conn)
      view |> element("#example-popup-like") |> render_click()
      view |> element("#example-popup-note") |> render_submit(%{"note" => %{"text" => "Ciao"}})

      view |> element("#example-popup-place-pantheon") |> render_click()

      assert has_element?(view, "#example-popup-content", "Pantheon")
      assert has_element?(view, "#example-popup-likes", "1 like")
      assert has_element?(view, ~s(#example-popup-note-text[value="Ciao"]))
    end

    test "is translated", %{conn: conn} do
      {:ok, view, _html} = live_isolated(conn, PopupExample, session: %{"locale" => "es"})

      assert has_element?(view, "#example-popup-like", "Me gusta")
      assert has_element?(view, "#example-popup-likes", "0 me gusta")
      assert has_element?(view, ~s(label[for="example-popup-note-text"]), "Nota")
      assert has_element?(view, "#example-popup-note-save", "Guardar")
    end
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "style failed"})

    assert has_element?(view, ~s(#example-popup-map-error[role="alert"]), "style failed")
  end
end
