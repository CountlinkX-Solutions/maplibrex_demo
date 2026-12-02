defmodule MaplibrexDemoWeb.Examples.MapExample do
  @moduledoc """
  The reference example for `<.map>`: an opening flight, a camera driven from
  the server, limits and options that follow the assigns after mount,
  commands that run in the browser, the map's events coming back, and
  components nested in the map that follow the assigns. `follow` keeps the
  chosen place's marker at the centre until the user drags the map, which
  `map:follow_ended` reports.

  An example is a LiveView of its own, with its template next to it
  (`map_example.html.heex`). The component page runs it with `live_render/3`
  and shows both files, read at compile time, so the code on the page is the
  code that runs.

  To add the example of another component, copy this module and its template
  to `<component>_example.ex` and `<component>_example.html.heex`, and set
  `example:` on the component in `MaplibrexDemoWeb.Catalogue`.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  alias MaplibreX.Components.Map, as: MapCmd

  # Demo plumbing, not needed in an application: applies the page's locale,
  # copies each map event to the page's Events tab and keeps @theme on the
  # page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/liberty"

  @places [
    %{id: "madrid", center: [-3.7038, 40.4168], zoom: 11},
    %{id: "buenos_aires", center: [-58.3816, -34.6037], zoom: 11},
    %{id: "nairobi", center: [36.8219, -1.2921], zoom: 11}
  ]

  @home hd(@places)

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(home: @home, place: @home.id, markers: true, last_click: nil, map_error: nil)
      |> assign(:markers_form, to_form(%{"markers" => true}))
      |> assign(:follow_ended, nil)
      |> assign_follow(false)
      |> assign(:mounted, true)
      |> assign_camera(center: @home.center, zoom: @home.zoom, pitch: 0, bearing: 0)
      |> assign_limits(max_zoom: 22, interactive: true, attribution_control: true)

    {:ok, socket}
  end

  # Driven from the server: these only change assigns, and <.map> follows.

  @impl true
  def handle_event("go", %{"place" => id}, socket) do
    case Enum.find(@places, &(&1.id == id)) do
      nil ->
        {:noreply, socket}

      place ->
        {:noreply,
         socket
         |> assign(:place, place.id)
         |> assign_camera(center: place.center, zoom: place.zoom)}
    end
  end

  # :if on the nested markers: they mount and unmount with this assign.
  def handle_event("markers", %{"markers" => markers}, socket) do
    markers = markers == "true"
    {:noreply, assign(socket, markers: markers, markers_form: to_form(%{"markers" => markers}))}
  end

  # follow: the camera keeps the chosen place's marker at its centre, through
  # zooming and turning, until the user drags the map.
  def handle_event("follow", %{"follow" => follow}, socket) do
    {:noreply, assign_follow(socket, follow == "true")}
  end

  def handle_event("camera", %{"zoom" => zoom, "pitch" => pitch, "bearing" => bearing}, socket) do
    {:noreply,
     assign_camera(socket, zoom: number(zoom), pitch: number(pitch), bearing: number(bearing))}
  end

  # The limits and options follow their assigns after mount too: a lower
  # max_zoom zooms the map out into the new range (and map:moved reports it),
  # interactive turns the mouse, touch and keyboard off and on.
  def handle_event("limits", params, socket) do
    %{"max_zoom" => max_zoom, "interactive" => interactive, "attribution_control" => attribution} =
      params

    max_zoom =
      case Integer.parse(max_zoom) do
        {max_zoom, ""} -> max_zoom
        _ -> socket.assigns.max_zoom
      end

    {:noreply,
     assign_limits(socket,
       max_zoom: max_zoom,
       interactive: interactive == "true",
       attribution_control: attribution == "true"
     )}
  end

  # `fly` is read when the map mounts, so the replay mounts a new map: this
  # reply takes the map out of the page, and the next one (handle_info below)
  # puts it back. The new map flies to the camera in the assigns.
  def handle_event("replay", _params, socket) do
    send(self(), :remount)
    {:noreply, assign(socket, :mounted, false)}
  end

  # Events from the map, the ones its `events` attribute names. MaplibreX
  # debounces map:moved by 150 ms, so keeping the camera in the assigns does
  # not flood the socket while panning.

  def handle_event("map:moved", camera, socket) do
    %{"center" => center, "zoom" => zoom, "pitch" => pitch, "bearing" => bearing} = camera

    {:noreply,
     socket
     |> assign(:map_error, nil)
     |> assign_camera(center: center, zoom: zoom, pitch: pitch, bearing: bearing)}
  end

  # Following has ended: the user took the map ("user"), or a new center
  # moved it ("command"). follow goes back to false, so that checking it
  # again follows again.
  def handle_event("map:follow_ended", %{"reason" => reason}, socket) do
    {:noreply, socket |> assign(:follow_ended, reason) |> assign_follow(false)}
  end

  def handle_event("map:clicked", %{"lngLat" => lng_lat}, socket) do
    {:noreply, assign(socket, :last_click, lng_lat)}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  @impl true
  def handle_info(:remount, socket), do: {:noreply, assign(socket, :mounted, true)}

  # The camera lives in plain assigns, which <.map> reads, and in a form for
  # the sliders.
  defp assign_camera(socket, camera) do
    socket = assign(socket, camera)

    form =
      to_form(%{
        "zoom" => socket.assigns.zoom,
        "pitch" => socket.assigns.pitch,
        "bearing" => socket.assigns.bearing
      })

    assign(socket, :camera, form)
  end

  defp assign_limits(socket, limits) do
    socket = assign(socket, limits)

    %{max_zoom: max_zoom, interactive: interactive, attribution_control: attribution} =
      socket.assigns

    form =
      to_form(%{
        "max_zoom" => max_zoom,
        "interactive" => interactive,
        "attribution_control" => attribution
      })

    assign(socket, :limits, form)
  end

  defp assign_follow(socket, follow) do
    assign(socket, follow: follow, follow_form: to_form(%{"follow" => follow}))
  end

  # The id of the marker to follow: the chosen place's, or nil.
  defp followed(true, place), do: "example-map-place-#{place}"
  defp followed(false, _place), do: nil

  defp place_list, do: @places

  defp marker_color(id, id), do: "#7c5cd6"
  defp marker_color(_id, _current), do: "#63637a"

  defp places do
    names = %{
      "madrid" => gettext("Madrid"),
      "buenos_aires" => gettext("Buenos Aires"),
      "nairobi" => gettext("Nairobi")
    }

    Enum.map(@places, &{&1.id, names[&1.id]})
  end

  # Slider values arrive as strings: "14.5", "45", "-30".
  defp number(value) do
    case Integer.parse(value) do
      {integer, ""} -> integer
      _ -> value |> Float.parse() |> elem(0)
    end
  end

  defp lng_lat(nil), do: "—"
  defp lng_lat([lng, lat]), do: "#{Float.round(lng / 1, 4)}, #{Float.round(lat / 1, 4)}"
end
