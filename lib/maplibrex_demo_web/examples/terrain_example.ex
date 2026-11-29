defmodule MaplibrexDemoWeb.Examples.TerrainExample do
  @moduledoc """
  The example of `<.terrain>`: 3D terrain from a raster DEM source, with its
  exaggeration and the map's pitch set from assigns, turned off and on with
  `:if`. A `<.terrain_control>` can join it: while that button is on the
  map, it decides the terrain.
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

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(exaggeration: 1.5, pitch: 70, enabled: true, status: "waiting", map_error: nil)
      |> assign(control: false, control_enabled: true)
      |> assign_options()

    {:ok, socket}
  end

  # Driven from the server: the terrain follows exaggeration, the map
  # follows pitch, :if turns the terrain off and on, and the last checkbox
  # adds or removes the terrain control.

  @impl true
  def handle_event("options", params, socket) do
    %{"exaggeration" => exaggeration, "pitch" => pitch, "enabled" => enabled} = params

    {:noreply,
     socket
     |> assign(
       exaggeration: float(exaggeration),
       pitch: number(pitch),
       enabled: enabled == "true",
       control: params["control"] == "true"
     )
     |> assign_options()}
  end

  # From the terrain control's button, once the terrain is on or off as the
  # click asked. Rendered back as enabled, it keeps the button's state when
  # the control is removed and added again.
  def handle_event("terrain_control:toggled", %{"enabled" => enabled}, socket) do
    {:noreply, assign(socket, :control_enabled, enabled)}
  end

  def handle_event("terrain_control:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # Events from the terrain, and the camera from the map, so the pitch slider
  # follows a pitch set by dragging the map.

  def handle_event("terrain:enabled", _payload, socket) do
    {:noreply, assign(socket, :status, "enabled")}
  end

  def handle_event("terrain:disabled", _payload, socket) do
    {:noreply, assign(socket, :status, "disabled")}
  end

  def handle_event("terrain:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, status: "error", map_error: message)}
  end

  def handle_event("map:moved", %{"pitch" => pitch}, socket) do
    {:noreply, socket |> assign(:pitch, pitch) |> assign_options()}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # The source's events and the map's other events arrive too; this example
  # does not use them.
  def handle_event("source:" <> _event, _payload, socket), do: {:noreply, socket}
  def handle_event("map:" <> _event, _payload, socket), do: {:noreply, socket}

  defp assign_options(socket) do
    %{exaggeration: exaggeration, pitch: pitch, enabled: enabled, control: control} =
      socket.assigns

    form =
      to_form(%{
        "exaggeration" => exaggeration,
        "pitch" => pitch,
        "enabled" => enabled,
        "control" => control
      })

    assign(socket, :options, form)
  end

  # Slider values arrive as strings. The terrain's exaggeration is a float,
  # "2" included; the pitch may be either.
  defp float(value) do
    case Float.parse(value) do
      {float, _rest} -> float
      :error -> 1.0
    end
  end

  defp number(value) do
    case Integer.parse(value) do
      {integer, ""} -> integer
      _ -> float(value)
    end
  end
end
