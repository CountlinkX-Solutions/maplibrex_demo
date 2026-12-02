defmodule MaplibrexDemoWeb.Scenarios.FleetScenario do
  @moduledoc """
  A live fleet, driven from the server: on the LiveView's clock, a report
  of every vehicle's position every interval, from `MaplibrexDemo.Fleet`,
  a sample fleet that stands in for a real one's reports.

  The vans are markers: each moves and turns to its new position over the
  interval (`transition`), leaves a trail, and a click on it makes the map
  follow it (`follow`) until the user drags the map (`map:follow_ended`).
  The trucks are the points of one symbol layer, assigned once, at mount:
  each report pushes their new positions alone (`layer:update_data`), and
  the layer moves them and turns their icons over the interval too, with
  one trail for all of them.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  alias MaplibrexDemo.Fleet

  # Demo plumbing, not needed in an application: applies the page's locale
  # and keeps @theme on the page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/positron"

  # The truck icon's halo takes the colour of the page's ground.
  defp halo("dark"), do: "#12141b"
  defp halo("light"), do: "#ffffff"

  # How often the fleet reports, in milliseconds. Each move takes the whole
  # interval, so a vehicle reaches a position as the next one arrives.
  @intervals [1000, 2000, 5000]

  # A move longer than this many metres would be a jump, and break the
  # trail: a vehicle that reappears far away does not fly across the map.
  @max_move 1_000

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(seconds: 0, reports: 0, interval: 2000, map_error: nil)
      |> assign(playing: true, loaded: false, clock: nil)
      |> assign(followed: nil, follow_ended: nil)
      |> assign(:vans, Fleet.vans(0))
      # The trucks' full state, once: the reports push only what changed,
      # and this assign never changes, so LiveView never sends it again.
      |> assign(:trucks, feature_collection(Fleet.trucks(0)))

    {:ok, socket}
  end

  # The clock starts once the map has loaded, so that the first push finds
  # the trucks' layer on the map.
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

  # Paused: the next report, one at a time.
  def handle_event("report", _params, socket), do: {:noreply, report(socket)}

  # A new interval: the next report comes after it, and every move takes it.
  def handle_event("interval", %{"ms" => ms}, socket) do
    case Enum.find(@intervals, &(Integer.to_string(&1) == ms)) do
      nil ->
        {:noreply, socket}

      interval ->
        socket = assign(socket, :interval, interval)
        {:noreply, if(socket.assigns.clock, do: schedule(socket), else: socket)}
    end
  end

  # A click on a van, or its button, follows it; dragging the map ends it.
  def handle_event("marker:clicked", %{"markerId" => "scenario-fleet-" <> id}, socket) do
    {:noreply, follow(socket, id)}
  end

  def handle_event("marker:clicked", _params, socket), do: {:noreply, socket}

  def handle_event("follow", %{"van" => id}, socket), do: {:noreply, follow(socket, id)}

  def handle_event("stop_following", _params, socket) do
    {:noreply, assign(socket, :followed, nil)}
  end

  # The map stopped following: the user took the map ("user"), or a camera
  # command moved it ("command"). Clearing `follow` lets the next click
  # follow again.
  def handle_event("map:follow_ended", %{"reason" => reason}, socket) do
    {:noreply, assign(socket, followed: nil, follow_ended: reason)}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # A tick of the running clock is a report, and sets the next tick. A tick
  # of a clock paused or reset since carries another ref, and is dropped.
  @impl true
  def handle_info({:tick, clock}, %{assigns: %{clock: clock}} = socket) when clock != nil do
    {:noreply, socket |> report() |> schedule()}
  end

  def handle_info({:tick, _stale}, socket), do: {:noreply, socket}

  # A report: the vans get new positions, rendered as their lng_lat; the
  # trucks' new positions are pushed to their layer, and nothing else.
  defp report(socket) do
    seconds = socket.assigns.seconds + socket.assigns.interval / 1000

    socket
    |> assign(seconds: seconds, reports: socket.assigns.reports + 1)
    |> assign(:vans, Fleet.vans(seconds))
    |> push_event("layer:update_data", %{
      layer_id: "scenario-fleet-trucks",
      update: Enum.map(Fleet.trucks(seconds), &feature/1)
    })
  end

  defp start_clock(%{assigns: %{playing: true, loaded: true, clock: nil}} = socket),
    do: schedule(socket)

  defp start_clock(socket), do: socket

  defp schedule(socket) do
    clock = make_ref()
    Process.send_after(self(), {:tick, clock}, socket.assigns.interval)
    assign(socket, :clock, clock)
  end

  defp follow(socket, id) do
    if Enum.any?(socket.assigns.vans, &(&1.id == id)),
      do: assign(socket, :followed, id),
      else: socket
  end

  # Each truck is a feature whose `vehicle_id` the layer takes as its id
  # (promote_id), so that a push, a move and a trail all find it by that.
  defp feature_collection(trucks) do
    %{type: "FeatureCollection", features: Enum.map(trucks, &feature/1)}
  end

  defp feature(truck) do
    %{
      type: "Feature",
      geometry: %{type: "Point", coordinates: truck.lng_lat},
      properties: %{vehicle_id: truck.id, heading: truck.heading}
    }
  end

  defp marker_id(nil), do: nil
  defp marker_id(id), do: "scenario-fleet-#{id}"

  defp intervals, do: @intervals
  defp max_move, do: @max_move
end
