defmodule MaplibrexDemoWeb.Examples.DrawExample do
  @moduledoc """
  The example of `<.draw>`: a geofence editor. A toolbar of
  `<.control_button>`s in a `<.control_group>` sets the mode the drawing
  follows; two geofences, a polygon and a circle given by its centre and
  radius, come from `features` under integer ids; a shape the user draws is
  stored under the next id, which the reply to `draw:created` gives it on the
  map; edits and deletions come back as `draw:updated` and `draw:deleted`.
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
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/positron"

  # The modes the toolbar offers, in its order: the drawing sets up these.
  @draw_modes ~w(polygon rectangle circle select)

  @colors [
    {"purple", "#7c5cd6"},
    {"teal", "#0f8b8d"},
    {"orange", "#d9480f"}
  ]

  # Two stored geofences, as GeoJSON features under the ids a database would
  # give them. The station is stored as a centre and a radius in metres: a
  # Point of mode "circle", which the drawing shows as the circle.
  @geofences [
    %{
      "type" => "Feature",
      "id" => 1,
      "geometry" => %{
        "type" => "Polygon",
        "coordinates" => [
          [
            [4.851, 45.7655],
            [4.8625, 45.7668],
            [4.8648, 45.7578],
            [4.8545, 45.7552],
            [4.851, 45.7655]
          ]
        ]
      },
      "properties" => %{"mode" => "polygon"}
    },
    %{
      "type" => "Feature",
      "id" => 2,
      "geometry" => %{"type" => "Point", "coordinates" => [4.8262, 45.7497]},
      "properties" => %{"mode" => "circle", "radius" => 400}
    }
  ]

  @impl true
  def mount(_params, _session, socket) do
    {:ok,
     assign(socket,
       mode: nil,
       geofences: @geofences,
       next_id: 3,
       fill_color: "#7c5cd6",
       map_error: nil
     )}
  end

  # From the toolbar: a tool sets the mode, and a second click on the active
  # one stops drawing. The guard keeps a mode the drawing does not have, sent
  # by a crafted click, from reaching it: <.draw> raises on one.

  @impl true
  def handle_event("draw_mode", %{"mode" => mode}, socket) when mode in @draw_modes do
    {:noreply, assign(socket, :mode, if(socket.assigns.mode == mode, do: nil, else: mode))}
  end

  def handle_event("draw_mode", _params, socket), do: {:noreply, socket}

  def handle_event("fill_color", %{"color" => color}, socket) do
    if Enum.any?(@colors, fn {_name, hex} -> hex == color end) do
      {:noreply, assign(socket, :fill_color, color)}
    else
      {:noreply, socket}
    end
  end

  # Events from the drawing. A shape the user drew arrives with an id of
  # Terra Draw's; the reply gives it the next id of the LiveView's, under
  # which it is stored. The shape on the map takes that id before the
  # re-render that names it, so it never shows twice, and its later events
  # carry it.

  def handle_event("draw:created", %{"feature" => feature}, socket) do
    id = socket.assigns.next_id
    stored = Map.put(feature, "id", id)

    {:reply, %{id: id},
     socket
     |> assign(:next_id, id + 1)
     |> update(:geofences, &(&1 ++ [stored]))}
  end

  # An edit ends: the feature as it is now, a circle with its new "center"
  # and "radius". Put back in `features`, the edit stays on the map.
  def handle_event("draw:updated", %{"feature" => %{"id" => id} = feature}, socket) do
    {:noreply, update(socket, :geofences, &replace(&1, id, feature))}
  end

  def handle_event("draw:deleted", %{"feature" => %{"id" => id}}, socket) do
    {:noreply, update(socket, :geofences, &Enum.reject(&1, fn fence -> fence["id"] == id end))}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  defp replace(fences, id, feature) do
    Enum.map(fences, fn fence -> if fence["id"] == id, do: feature, else: fence end)
  end

  defp draw_modes, do: @draw_modes
  defp colors, do: @colors

  defp tooltip("polygon"), do: gettext("Draw a polygon")
  defp tooltip("rectangle"), do: gettext("Draw a rectangle")
  defp tooltip("circle"), do: gettext("Draw a circle")
  defp tooltip("select"), do: gettext("Select, move, reshape and delete geofences")

  # What the readout says of a geofence: its mode, and a circle's radius.
  defp kind(fence), do: fence["properties"]["mode"]

  defp radius(%{"properties" => %{"radius" => radius}}) when is_number(radius),
    do: "#{round(radius)} m"

  defp radius(_fence), do: nil

  # The toolbar's icons, drawn for the demo: a pentagon, a rectangle, a
  # circle and an arrow, in the button's colour.
  attr :mode, :string, required: true

  defp tool_icon(assigns) do
    ~H"""
    <svg
      viewBox="0 0 20 20"
      class="size-5"
      fill="none"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path :if={@mode == "polygon"} d="M10 2.75 17.25 8l-2.75 8.25h-9L2.75 8z" />
      <rect :if={@mode == "rectangle"} x="3" y="5" width="14" height="10" rx="0.5" />
      <circle :if={@mode == "circle"} cx="10" cy="10" r="7" />
      <path
        :if={@mode == "select"}
        d="M5 3v12.5l3.5-3.25 2.25 5 2.25-1-2.25-5H15z"
        fill="currentColor"
        stroke-width="1"
      />
    </svg>
    """
  end
end
