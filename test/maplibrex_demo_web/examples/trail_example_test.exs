defmodule MaplibrexDemoWeb.Examples.TrailExampleTest do
  use MaplibrexDemoWeb.ConnCase, async: true

  import Phoenix.LiveViewTest

  alias MaplibrexDemoWeb.Examples.TrailExample

  # The marker and trail hooks only run in a browser. These tests drive the
  # LiveView and check what reaches each component's data-config, which is
  # what the hooks read. The courier moves on the server's clock, which
  # starts once the map has loaded: until then, "One step" moves it.

  @courier "example-trail-courier"
  @trail "example-trail"

  defp mount_example(conn) do
    {:ok, view, _html} = live_isolated(conn, TrailExample, session: %{"locale" => "en"})
    view
  end

  defp config(view, id) do
    view
    |> render()
    |> LazyHTML.from_fragment()
    |> LazyHTML.query("##{id}")
    |> LazyHTML.attribute("data-config")
    |> hd()
    |> Jason.decode!()
  end

  defp pause_and_step(view, steps) do
    view |> element("#example-trail-play") |> render_click()
    for _step <- 1..steps//1, do: view |> element("#example-trail-step") |> render_click()
    view
  end

  test "draws the trail of a courier that moves over a second", %{conn: conn} do
    view = mount_example(conn)

    assert %{"transition" => 1000, "transitionMaxDistance" => 300} = config(view, @courier)

    assert %{"marker" => @courier, "mapId" => "example-trail-map", "maxPoints" => 20} =
             config(view, @trail)

    assert has_element?(view, ~s(##{@trail}[phx-hook="TrailHook"]))
    assert has_element?(view, "#example-trail-sample-data")
  end

  test "a step moves the courier to the next corner of its round, and round again", %{
    conn: conn
  } do
    view = mount_example(conn)
    start = config(view, @courier)["lngLat"]

    pause_and_step(view, 1)
    refute config(view, @courier)["lngLat"] == start
    assert has_element?(view, "#assign-corner", "1")

    for _step <- 2..12, do: view |> element("#example-trail-step") |> render_click()
    assert config(view, @courier)["lngLat"] == start
    assert has_element?(view, "#assign-corner", "0")
  end

  test "pauses and plays; a tick while paused moves nothing", %{conn: conn} do
    view = mount_example(conn)
    assert has_element?(view, ~s(#example-trail-play[aria-pressed="true"]))
    assert has_element?(view, "#example-trail-step[disabled]")

    pause_and_step(view, 0)
    assert has_element?(view, ~s(#example-trail-play[aria-pressed="false"]))
    assert has_element?(view, "#assign-playing", "false")

    send(view.pid, {:tick, make_ref()})
    assert has_element?(view, "#assign-corner", "0")
  end

  test "once the map has loaded, the clock moves the courier on its own", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:loaded", %{})

    assert eventually(fn -> has_element?(view, "#assign-corner", "1") end)
  end

  test "jumping across makes a move longer than transition_max_distance", %{conn: conn} do
    view = mount_example(conn)
    pause_and_step(view, 0)

    view |> element("#example-trail-jump") |> render_click()

    assert has_element?(view, "#assign-corner", "6")
  end

  test "the slider sets max_points", %{conn: conn} do
    view = mount_example(conn)

    view |> element("#example-trail-options") |> render_change(%{"max_points" => "5"})

    assert %{"maxPoints" => 5} = config(view, @trail)
    assert has_element?(view, "#assign-max_points", "5")

    render_change(view, "options", %{"max_points" => "1"})
    assert %{"maxPoints" => 5} = config(view, @trail)
  end

  test "max_age keeps only the last seconds of the path, nil all of them", %{conn: conn} do
    view = mount_example(conn)
    refute Map.has_key?(config(view, @trail), "maxAge")

    view |> element("#example-trail-max-age-10") |> render_click()
    assert %{"maxAge" => 10} = config(view, @trail)
    assert has_element?(view, ~s(#example-trail-max-age-10[aria-pressed="true"]))

    render_click(view, "max_age", %{"seconds" => "45"})
    assert %{"maxAge" => 10} = config(view, @trail)

    view |> element("#example-trail-max-age-nil") |> render_click()
    refute Map.has_key?(config(view, @trail), "maxAge")
  end

  test "max_distance breaks the line where the courier jumps, nil joins it", %{conn: conn} do
    view = mount_example(conn)
    assert %{"maxDistance" => 300} = config(view, @trail)

    view |> element("#example-trail-max-distance-nil") |> render_click()
    refute Map.has_key?(config(view, @trail), "maxDistance")
    assert has_element?(view, "#assign-max_distance", "nil")

    view |> element("#example-trail-max-distance-300") |> render_click()
    assert %{"maxDistance" => 300} = config(view, @trail)
  end

  test "line-gradient fades the line towards its tail, or one colour paints it", %{conn: conn} do
    view = mount_example(conn)
    assert %{"paint" => %{"line-gradient" => ["interpolate" | _]}} = config(view, @trail)

    view |> element("#example-trail-options") |> render_change(%{"gradient" => "false"})

    paint = config(view, @trail)["paint"]
    refute Map.has_key?(paint, "line-gradient")
    assert paint["line-color"] == "#7c5cd6"
  end

  test "map:error is shown over the map", %{conn: conn} do
    view = mount_example(conn)

    render_hook(view, "map:error", %{"error" => "Failed to fetch"})

    assert has_element?(view, ~s(#example-trail-map-error[role="alert"]), "Failed to fetch")
  end

  # Polls `fun` for up to five seconds: the clock ticks once a second.
  defp eventually(fun, tries \\ 50) do
    cond do
      fun.() -> true
      tries == 0 -> false
      true -> Process.sleep(100) && eventually(fun, tries - 1)
    end
  end
end
