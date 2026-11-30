defmodule MaplibrexDemoWeb.Examples.SkyExample do
  @moduledoc """
  The example of `<.sky>`: MapLibre's sky above the horizon of a pitched
  map, its colours and blends set from assigns, turned off and on with
  `:if`. 3D terrain can join it, to show the fog the sky draws over it.

  MapLibre draws the sky above the horizon only: on a flat map from a pitch
  of about 69 degrees, past its default maximum pitch of 60, so the map has
  a `max_pitch` and opens at 80. `atmosphere_blend`, the last attribute, is
  drawn around a globe only, and keeps MapLibre's default here.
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

  # The sky, horizon and fog colours of each palette.
  @palettes [
    {"day", %{sky_color: "#199EF3", horizon_color: "#ffffff", fog_color: "#d6e4f0"}},
    {"dusk", %{sky_color: "#2b3a67", horizon_color: "#f4a261", fog_color: "#e9c46a"}},
    {"night", %{sky_color: "#0b1026", horizon_color: "#3d5a80", fog_color: "#293241"}}
  ]

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign_palette("day")
      |> assign(pitch: 80, sky_horizon_blend: 0.5, horizon_fog_blend: 0.8, fog_ground_blend: 0.5)
      |> assign(enabled: true, terrain: false, status: "waiting", map_error: nil)
      |> assign_options()

    {:ok, socket}
  end

  # Driven from the server: the sky follows its colours and blends, the map
  # follows pitch, :if takes the sky off and puts it back, and the last
  # checkbox adds or removes the terrain.

  @impl true
  def handle_event("palette", %{"palette" => palette}, socket) do
    if List.keymember?(@palettes, palette, 0) do
      {:noreply, assign_palette(socket, palette)}
    else
      {:noreply, socket}
    end
  end

  def handle_event("options", params, socket) do
    {:noreply,
     socket
     |> assign(
       pitch: number(params["pitch"]),
       sky_horizon_blend: blend(params["sky_horizon_blend"]),
       horizon_fog_blend: blend(params["horizon_fog_blend"]),
       fog_ground_blend: blend(params["fog_ground_blend"]),
       enabled: params["enabled"] == "true",
       terrain: params["terrain"] == "true"
     )
     |> assign_options()}
  end

  # Events from the sky: set the first time, taken off when it goes. Its
  # changes in place and its return after a style change send neither.

  def handle_event("sky:enabled", _payload, socket) do
    {:noreply, assign(socket, :status, "enabled")}
  end

  def handle_event("sky:disabled", _payload, socket) do
    {:noreply, assign(socket, :status, "disabled")}
  end

  # The camera from the map, so the pitch slider follows a pitch set by
  # dragging the map, and errors from the map and the terrain.

  def handle_event("map:moved", %{"pitch" => pitch}, socket) do
    {:noreply, socket |> assign(:pitch, pitch) |> assign_options()}
  end

  def handle_event(event, %{"error" => message}, socket)
      when event in ["map:error", "terrain:error"] do
    {:noreply, assign(socket, :map_error, message)}
  end

  defp assign_palette(socket, palette) do
    {^palette, colors} = List.keyfind(@palettes, palette, 0)
    assign(socket, Map.put(colors, :palette, palette))
  end

  defp assign_options(socket) do
    form =
      socket.assigns
      |> Map.take([
        :pitch,
        :sky_horizon_blend,
        :horizon_fog_blend,
        :fog_ground_blend,
        :enabled,
        :terrain
      ])
      |> Map.new(fn {key, value} -> {Atom.to_string(key), value} end)
      |> to_form()

    assign(socket, :options, form)
  end

  defp palettes, do: @palettes

  # Slider values arrive as strings: "0.5", "1", "80".
  defp blend(value) do
    case Float.parse(value || "") do
      {float, _rest} -> min(max(float, 0.0), 1.0)
      :error -> 0.5
    end
  end

  defp number(value) do
    case Integer.parse(value) do
      {integer, ""} -> integer
      _ -> value |> Float.parse() |> elem(0)
    end
  end
end
