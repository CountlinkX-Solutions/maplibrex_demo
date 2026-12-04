defmodule MaplibrexDemoWeb.Examples.MarkerExample do
  @moduledoc """
  The example of `<.marker>`: a marker whose colour, scale, dragging and
  popup follow assigns (a blank popup text removes the popup, a new one adds
  it back), whose dropped position comes back with `marker:drag_end`, and
  markers added and removed from the server. The marker is MapLibre's
  default pin or, with a slot, its own content: a dot with a pulsing ring,
  in CSS only, whose popup `popup_offset` moves off it. A new `lng_lat`
  moves it over `transition` milliseconds, unless the move is longer than
  `transition_max_distance` metres, which makes it a jump.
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

  @lisbon [-9.1393, 38.7223]

  @colors [
    {"purple", "#7c5cd6"},
    {"teal", "#0f8b8d"},
    {"orange", "#d9480f"},
    {"red", "#c92a2a"}
  ]

  # What the marker is drawn as: the default pin, or the dot of its slot.
  @contents ~w(pin dot)

  # How long a move takes, in milliseconds, as the slider offers it, and the
  # longest move, in metres, nil for none.
  @transitions 0..3000
  @max_distances [nil, 1000]

  # The most markers the buttons add: each one is kept in the LiveView.
  @max_pins 50

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(home: @lisbon, view_center: @lisbon, lng_lat: @lisbon, pins: [], map_error: nil)
      |> assign(:content, "pin")
      |> assign(transition_max_distance: nil)
      |> assign_motion(1000)
      |> assign(color: "#7c5cd6", scale: 1.0, draggable: true)
      |> assign(popup_text: gettext("Drag me to a new place."))
      |> assign_options()

    {:ok, socket}
  end

  # Driven from the server: these only change assigns, and <.marker> follows.

  @impl true
  def handle_event("color", %{"color" => color}, socket) do
    if Enum.any?(@colors, fn {_name, hex} -> hex == color end) do
      {:noreply, assign(socket, :color, color)}
    else
      {:noreply, socket}
    end
  end

  def handle_event("content", %{"content" => content}, socket) when content in @contents do
    {:noreply, assign(socket, :content, content)}
  end

  def handle_event("content", _params, socket), do: {:noreply, socket}

  # A new lng_lat moves the marker over `transition` ms instead of jumping
  # there: to the map's centre, or back to Lisbon.
  def handle_event("move", %{"to" => "centre"}, socket) do
    {:noreply, assign(socket, :lng_lat, socket.assigns.view_center)}
  end

  def handle_event("move", %{"to" => "home"}, socket) do
    {:noreply, assign(socket, :lng_lat, socket.assigns.home)}
  end

  def handle_event("motion", %{"transition" => transition}, socket) do
    case Integer.parse(transition) do
      {ms, ""} when ms in @transitions -> {:noreply, assign_motion(socket, ms)}
      _invalid -> {:noreply, socket}
    end
  end

  # A move longer than transition_max_distance metres is a jump; nil for no
  # longest move.
  def handle_event("max_distance", %{"metres" => "nil"}, socket) do
    {:noreply, assign(socket, :transition_max_distance, nil)}
  end

  def handle_event("max_distance", %{"metres" => metres}, socket) do
    case Integer.parse(metres) do
      {metres, ""} when metres in @max_distances ->
        {:noreply, assign(socket, :transition_max_distance, metres)}

      _invalid ->
        {:noreply, socket}
    end
  end

  def handle_event("options", params, socket) do
    %{"scale" => scale, "draggable" => draggable, "popup_text" => text} = params

    # A blank popup_text gives the marker no popup: it closes and goes.
    {:noreply,
     socket
     |> assign(scale: number(scale), draggable: draggable == "true")
     |> assign(:popup_text, String.trim(text))
     |> assign_options()}
  end

  # Markers added and removed from the server: each one is an element in the
  # template, so adding or removing one is a change to a list.

  def handle_event("add_pin", _params, %{assigns: %{pins: pins}} = socket)
      when length(pins) < @max_pins do
    id = "example-marker-pin-#{length(pins) + 1}"
    pin = %{id: id, lng_lat: socket.assigns.view_center}

    {:noreply, update(socket, :pins, &(&1 ++ [pin]))}
  end

  def handle_event("add_pin", _params, socket), do: {:noreply, socket}

  def handle_event("remove_pin", _params, socket) do
    {:noreply, update(socket, :pins, &Enum.drop(&1, -1))}
  end

  # Events from the map and the marker. While the marker is dragged, MaplibreX
  # sends marker:dragging at most every 50 ms; marker:drag_end always carries
  # the final position, so it is the one to keep.

  def handle_event(
        "marker:drag_end",
        %{"markerId" => "example-marker", "lngLat" => lng_lat},
        socket
      ) do
    {:noreply, assign(socket, :lng_lat, lng_lat)}
  end

  def handle_event("map:moved", %{"center" => center}, socket) do
    {:noreply, assign(socket, :view_center, center)}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  defp assign_options(socket) do
    %{scale: scale, draggable: draggable, popup_text: text} = socket.assigns
    form = to_form(%{"scale" => scale, "draggable" => draggable, "popup_text" => text})

    assign(socket, :options, form)
  end

  defp assign_motion(socket, transition) do
    assign(socket, transition: transition, motion: to_form(%{"transition" => transition}))
  end

  defp colors, do: @colors

  defp max_distances, do: @max_distances
  defp max_pins, do: @max_pins

  defp shown_metres(nil), do: "nil"
  defp shown_metres(metres), do: Integer.to_string(metres)

  defp contents, do: @contents

  defp content_label("pin"), do: gettext("Default pin")
  defp content_label("dot"), do: gettext("Pulsing dot")

  # Slider values arrive as strings, "1.6"; the marker's scale is a float.
  defp number(value) do
    case Float.parse(value) do
      {float, _rest} -> float
      :error -> 1.0
    end
  end

  defp lng_lat([lng, lat]), do: "#{Float.round(lng / 1, 4)}, #{Float.round(lat / 1, 4)}"

  defp shown(""), do: "—"
  defp shown(text), do: text
end
