defmodule MaplibrexDemoWeb.Examples.CircleLayerExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.CircleLayerExample

  @layer ~s(#example-circle-layer[phx-hook="CircleLayerHook"])

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, CircleLayerExample, session: %{"locale" => "en"})
    view
  end

  defp layer(fragment), do: ~s(#{@layer}[data-config*='#{fragment}'])

  test "draws the demo tiles' country centroids as circles", %{conn: conn} do
    view = mount_example(conn)

    assert has_element?(
             view,
             ~s(#example-circle-countries[phx-hook="VectorTileSourceHook"][data-config*="demotiles.maplibre.org"])
           )

    assert has_element?(view, layer(~s("sourceId":"example-circle-countries")))
    assert has_element?(view, layer(~s("sourceLayer":"centroids")))
    assert has_element?(view, layer(~s("circle-radius":6)))
    assert has_element?(view, layer(~s("circle-color":"#7c5cd6")))
  end

  test "the colour buttons and the radius slider set the paint", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-circle-color-teal") |> render_click()
    view |> element("#example-circle-options") |> render_change(%{"radius" => "10"})

    assert has_element?(view, layer(~s("circle-color":"#0f8b8d")))
    assert has_element?(view, layer(~s("circle-radius":10)))
    assert has_element?(view, ~s(#example-circle-color-teal[aria-pressed="true"]))
    assert has_element?(view, "#assign-radius", "10")
  end

  test "an unknown colour is ignored", %{conn: conn} do
    view = mount_example(conn)

    render_click(view, "color", %{"color" => "#000000"})

    assert has_element?(view, "#assign-color", "#7c5cd6")
  end

  test "a clicked circle comes back with its country's name", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "layer:feature_clicked", %{
      "layer_id" => "example-circle-layer",
      "feature" => %{"properties" => %{"NAME" => "Kenya", "ABBREV" => "Ken."}}
    })

    assert has_element?(view, "#assign-selected", "Kenya")
  end

  # MaplibreX 0.7.0: a layer over a source it names sets feature state on
  # that source's features, from its feature_state attribute (#170), and
  # lights the feature under the pointer with `hover` (#171).
  describe "feature state" do
    defp click(view, name) do
      render_hook(view, "layer:feature_clicked", %{
        "layer_id" => "example-circle-layer",
        "feature" => %{"id" => name, "properties" => %{"NAME" => name}}
      })
    end

    defp feature_state(view) do
      view
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query("#example-circle-layer")
      |> LazyHTML.attribute("data-feature-state")
      |> hd()
      |> Jason.decode!()
    end

    defp paint(view) do
      view
      |> render()
      |> LazyHTML.from_fragment()
      |> LazyHTML.query("#example-circle-layer")
      |> LazyHTML.attribute("data-config")
      |> hd()
      |> Jason.decode!()
      |> Map.fetch!("paint")
    end

    test "each country's point takes its name as its id, from the source's promote_id", %{
      conn: conn
    } do
      view = mount_example(conn)

      assert has_element?(view, ~s(#example-circle-countries[data-config*='"promoteId":"NAME"']))
    end

    test "a clicked country is selected through its feature state, which its ring reads", %{
      conn: conn
    } do
      view = mount_example(conn)
      assert feature_state(view) == %{}

      click(view, "Chile")

      assert feature_state(view) == %{"Chile" => %{"selected" => true}}
      assert has_element?(view, "#assign-selected", "Chile")

      selected? = ["boolean", ["feature-state", "selected"], false]
      assert ["case", ^selected?, "#1f2330", "#ffffff"] = paint(view)["circle-stroke-color"]
      assert ["case", ^selected?, 3, _hovered, 3, 1.5] = paint(view)["circle-stroke-width"]

      click(view, "Peru")
      assert feature_state(view) == %{"Peru" => %{"selected" => true}}
    end

    test "the pointer lights the point under it, with hover", %{conn: conn} do
      view = mount_example(conn)

      assert has_element?(view, layer(~s("hover":true)))

      hovered? = ["boolean", ["feature-state", "hover"], false]
      assert ["case", _selected, 3, ^hovered?, 3, 1.5] = paint(view)["circle-stroke-width"]
    end

    test "Clear takes the selection off", %{conn: conn} do
      view = mount_example(conn)
      assert has_element?(view, "#example-circle-clear[disabled]")

      click(view, "Chile")
      view |> element("#example-circle-clear") |> render_click()

      assert feature_state(view) == %{}
      assert has_element?(view, "#assign-selected", "—")
    end

    test "the ring of the selected point takes the ink of the dark theme", %{conn: conn} do
      view = mount_example(conn)

      render_hook(view, "theme", %{"theme" => "dark"})

      assert ["case", _selected, "#e8e9f1", "#ffffff"] = paint(view)["circle-stroke-color"]
    end
  end

  test "source:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "source:error", %{
      "source_id" => "example-circle-countries",
      "error" => "404"
    })

    assert has_element?(view, ~s(#example-circle-map-error[role="alert"]), "404")
  end
end
