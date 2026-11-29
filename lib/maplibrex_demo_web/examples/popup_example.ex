defmodule MaplibrexDemoWeb.Examples.PopupExample do
  @moduledoc """
  The example of `<.popup>`: a popup on its own, not attached to a marker,
  whose place, content, anchor and open state are assigns, opened and closed
  in the browser by commands too, with `popup:opened` and `popup:closed`
  keeping the server in step. Its content is LiveView content: a like
  button and a note form in it talk to the server like any other.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  alias MaplibreX.Components.Popup, as: PopupCmd

  # Demo plumbing, not needed in an application: applies the page's locale,
  # copies each map event to the page's Events tab and keeps @theme on the
  # page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/liberty"

  @places [
    %{id: "colosseum", lng_lat: [12.4922, 41.8902]},
    %{id: "pantheon", lng_lat: [12.4769, 41.8986]},
    %{id: "trevi", lng_lat: [12.4833, 41.9009]}
  ]

  # "auto", the default, lets MapLibre choose the side that keeps the popup
  # in view; the others pin the popup's top or bottom to its place.
  @anchors ~w(auto top bottom)

  @impl true
  def mount(_params, _session, socket) do
    {:ok,
     socket
     |> assign(place: hd(@places), anchor: "auto", last_event: nil, map_error: nil)
     |> assign(likes: 0, note: nil, note_form: note_form(""))
     |> assign_open(true)}
  end

  # Driven from the server: a place moves the popup and opens it; the
  # checkbox opens and closes it.

  @impl true
  def handle_event("place", %{"place" => id}, socket) do
    case Enum.find(@places, &(&1.id == id)) do
      nil -> {:noreply, socket}
      place -> {:noreply, socket |> assign(:place, place) |> assign_open(true)}
    end
  end

  def handle_event("options", %{"open" => open}, socket) do
    {:noreply, assign_open(socket, open == "true")}
  end

  # A new anchor replaces the popup with one anchored there, open if it was.
  def handle_event("anchor", %{"anchor" => anchor}, socket) when anchor in @anchors do
    {:noreply, assign(socket, :anchor, anchor)}
  end

  def handle_event("anchor", _params, socket), do: {:noreply, socket}

  # From the popup's content: its bindings reach this LiveView as any other.

  def handle_event("like", _params, socket) do
    {:noreply, update(socket, :likes, &(&1 + 1))}
  end

  def handle_event("note", %{"note" => %{"text" => text}}, socket) do
    {:noreply, assign(socket, :note_form, note_form(text))}
  end

  def handle_event("save_note", %{"note" => %{"text" => text}}, socket) do
    note = if String.trim(text) != "", do: String.trim(text)
    {:noreply, assign(socket, note: note, note_form: note_form(text))}
  end

  # Events from the popup. Its close button, a click on the map and the
  # commands open and close it in the browser; popup:opened and popup:closed
  # tell the server, so `open` stays true to what the visitor sees.

  def handle_event("popup:opened", _payload, socket) do
    {:noreply, socket |> assign(:last_event, "popup:opened") |> assign_open(true)}
  end

  def handle_event("popup:closed", _payload, socket) do
    {:noreply, socket |> assign(:last_event, "popup:closed") |> assign_open(false)}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # The map's other events arrive too; this example does not use them.
  def handle_event("map:" <> _event, _payload, socket), do: {:noreply, socket}

  defp assign_open(socket, open) do
    assign(socket, open: open, options: to_form(%{"open" => open}))
  end

  defp note_form(text), do: to_form(%{"text" => text}, as: :note)

  defp places, do: @places
  defp anchors, do: @anchors

  defp name("colosseum"), do: gettext("Colosseum")
  defp name("pantheon"), do: gettext("Pantheon")
  defp name("trevi"), do: gettext("Trevi Fountain")

  defp lng_lat([lng, lat]), do: "#{lng}, #{lat}"
end
