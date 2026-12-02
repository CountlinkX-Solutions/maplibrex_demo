defmodule MaplibrexDemoWeb.Examples.TrailExample do
  @moduledoc """
  The example of `<.trail>`: a courier, a marker that the server sends to
  the next corner of its round every second and that takes the second to
  get there, with `transition`, and the line of where it has just been,
  which the trail keeps in the browser. `max_points`, `max_age` and
  `max_distance` bound the line and break it where the courier jumps, and a
  `"line-gradient"` fades it towards its tail.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  # Demo plumbing, not needed in an application: applies the page's locale,
  # copies each map event to the page's Events tab and keeps @theme on the
  # page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/liberty"

  @centre [-8.611, 41.1466]

  # Sample route: the twelve corners of a round in the centre of Porto, made
  # up for this example, in metres east and north of @centre.
  @round [
    {0, 180},
    {110, 160},
    {200, 90},
    {230, 0},
    {190, -100},
    {100, -170},
    {0, -190},
    {-120, -160},
    {-210, -80},
    {-230, 20},
    {-180, 110},
    {-90, 170}
  ]

  # Every second the server sends the courier's next corner, and the marker
  # takes that second to get there: `transition` is the interval.
  @interval 1000

  # A move longer than this many metres is a jump. Across the round is
  # longer; from one corner to the next is not.
  @jump 300

  @max_ages [nil, 10, 30]
  @max_distances [nil, @jump]

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(centre: @centre, corner: 0, map_error: nil)
      |> assign(playing: true, loaded: false, clock: nil)
      |> assign(max_age: nil, max_distance: @jump)
      |> assign_options(20, true)

    {:ok, socket}
  end

  # The courier moves on the server's clock, from the moment the map has
  # loaded. Each tick is a new lng_lat for the marker; the trail follows it
  # in the browser, so the LiveView never sends the path.

  @impl true
  def handle_event("map:loaded", _params, socket) do
    {:noreply, socket |> assign(:loaded, true) |> start_clock()}
  end

  def handle_event("play", _params, socket) do
    if socket.assigns.playing do
      {:noreply, assign(socket, playing: false, clock: nil)}
    else
      {:noreply, socket |> assign(:playing, true) |> start_clock()}
    end
  end

  def handle_event("step", _params, socket), do: {:noreply, advance(socket, 1)}

  # Across the round: a move longer than transition_max_distance, so the
  # courier jumps, and the trail breaks there with max_distance.
  def handle_event("jump", _params, socket), do: {:noreply, advance(socket, 6)}

  def handle_event("options", params, socket) do
    max_points =
      case Integer.parse(Map.get(params, "max_points", "")) do
        {count, ""} when count in 2..50 -> count
        _invalid -> socket.assigns.max_points
      end

    gradient = Map.get(params, "gradient", to_string(socket.assigns.gradient)) == "true"

    {:noreply, assign_options(socket, max_points, gradient)}
  end

  def handle_event("max_age", %{"seconds" => seconds}, socket) do
    case Enum.find(@max_ages, :none, &(shown(&1) == seconds)) do
      :none -> {:noreply, socket}
      max_age -> {:noreply, assign(socket, :max_age, max_age)}
    end
  end

  def handle_event("max_distance", %{"metres" => metres}, socket) do
    case Enum.find(@max_distances, :none, &(shown(&1) == metres)) do
      :none -> {:noreply, socket}
      max_distance -> {:noreply, assign(socket, :max_distance, max_distance)}
    end
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # A tick of the running clock moves the courier and sets the next one. A
  # tick of a clock stopped since carries another ref, and is dropped.
  @impl true
  def handle_info({:tick, clock}, %{assigns: %{clock: clock}} = socket) when clock != nil do
    {:noreply, socket |> advance(1) |> schedule()}
  end

  def handle_info({:tick, _stale}, socket), do: {:noreply, socket}

  defp start_clock(%{assigns: %{playing: true, loaded: true, clock: nil}} = socket),
    do: schedule(socket)

  defp start_clock(socket), do: socket

  defp schedule(socket) do
    clock = make_ref()
    Process.send_after(self(), {:tick, clock}, @interval)
    assign(socket, :clock, clock)
  end

  defp advance(socket, corners) do
    update(socket, :corner, &rem(&1 + corners, length(@round)))
  end

  defp assign_options(socket, max_points, gradient) do
    form = to_form(%{"max_points" => max_points, "gradient" => gradient})
    assign(socket, max_points: max_points, gradient: gradient, options: form)
  end

  # The corner as [longitude, latitude].
  defp corner(index) do
    {east, north} = Enum.at(@round, index)
    [lng, lat] = @centre
    metres_per_degree = 111_320 * :math.cos(lat * :math.pi() / 180)

    [Float.round(lng + east / metres_per_degree, 6), Float.round(lat + north / 110_574, 6)]
  end

  # The line fades from nothing at its tail (line-progress 0) to the
  # courier's colour at its head (1): the trail's source has line metrics.
  defp paint(true) do
    %{
      "line-width" => 4,
      "line-gradient" => [
        "interpolate",
        ["linear"],
        ["line-progress"],
        0,
        "rgba(124, 92, 214, 0)",
        1,
        "rgba(124, 92, 214, 1)"
      ]
    }
  end

  defp paint(false), do: %{"line-width" => 4, "line-color" => "#7c5cd6"}

  defp interval, do: @interval
  defp jump, do: @jump
  defp max_ages, do: @max_ages
  defp max_distances, do: @max_distances

  defp shown(nil), do: "nil"
  defp shown(number), do: Integer.to_string(number)
end
