defmodule MaplibrexDemoWeb.Scenarios.DeckglScenario do
  @moduledoc """
  deck.gl layers: an arc, a hexagon and a scatterplot layer drawn over the
  map by `<.deckgl_layer>`, each turned on and off with `:if`, so that
  several are drawn at once, the arcs over the others. A click on an object
  comes back as `deckgl:click` from the component whose layer it is.

  deck.gl is loaded the first time a layer mounts, and draws with
  `MapLibreOverlay` from `@deck.gl/maplibre` (deck.gl 9.4), on the demo's
  maplibre-gl 6 (library issue #11).

  The data is sample data generated with a fixed seed: connections between
  twenty US cities, events around four Californian centres and points
  spread over the country. None of it is real.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  # Demo plumbing, not needed in an application: applies the page's locale
  # and reports each map event to the page.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # In the order of the components in the template, which is the order
  # deck.gl draws them in: the arcs last, over the others.
  @layers [{"hexagons", "HexagonLayer"}, {"scatter", "ScatterplotLayer"}, {"arcs", "ArcLayer"}]

  @cities [
    {"New York", [-74.0, 40.7]},
    {"Los Angeles", [-118.2, 34.0]},
    {"Chicago", [-87.6, 41.9]},
    {"Houston", [-95.4, 29.8]},
    {"Phoenix", [-112.1, 33.4]},
    {"Philadelphia", [-75.2, 39.9]},
    {"San Antonio", [-98.5, 29.4]},
    {"San Diego", [-117.2, 32.7]},
    {"Dallas", [-96.8, 32.8]},
    {"San Jose", [-121.9, 37.3]},
    {"Austin", [-97.7, 30.3]},
    {"Jacksonville", [-81.7, 30.3]},
    {"San Francisco", [-122.4, 37.8]},
    {"Columbus", [-83.0, 40.0]},
    {"Indianapolis", [-86.2, 39.8]},
    {"Seattle", [-122.3, 47.6]},
    {"Denver", [-104.9, 39.7]},
    {"Boston", [-71.1, 42.4]},
    {"Portland", [-122.7, 45.5]},
    {"Las Vegas", [-115.1, 36.2]}
  ]

  @impl true
  def mount(_params, _session, socket) do
    seed = :rand.seed_s(:exsss, 1984)
    {routes, seed} = sample_routes(seed)

    {events, seed} =
      sample_points(
        800,
        [[-122.2, 37.8], [-118.2, 34.0], [-116.5, 33.4], [-120.6, 36.1]],
        0.6,
        seed
      )

    {points, _seed} = sample_points(500, [[-98.0, 38.5]], 9.0, seed)

    {:ok,
     assign(socket,
       shown: MapSet.new(["arcs"]),
       loaded: MapSet.new(),
       routes: routes,
       events: events,
       points: points,
       error: false,
       selected: nil,
       clicked_layer: nil,
       map_error: nil
     )}
  end

  # Driven from the server: a button turns its layer on or off, with :if.

  @impl true
  def handle_event("layer", %{"layer" => layer}, socket) do
    if List.keymember?(@layers, layer, 0) do
      %{shown: shown, loaded: loaded} = socket.assigns

      # A layer turned on again is a new component, which reports again.
      {shown, loaded} =
        if layer in shown,
          do: {MapSet.delete(shown, layer), MapSet.delete(loaded, layer)},
          else: {MapSet.put(shown, layer), loaded}

      {:noreply, assign(socket, shown: shown, loaded: loaded)}
    else
      {:noreply, socket}
    end
  end

  # Events from deck.gl, each from the component of the layer concerned: it
  # has loaded, an object of it was clicked, or it failed (for example
  # without @deck.gl/maplibre installed).

  def handle_event("deckgl:layer_loaded", %{"layerId" => "scenario-deckgl-" <> layer}, socket) do
    if List.keymember?(@layers, layer, 0),
      do: {:noreply, update(socket, :loaded, &MapSet.put(&1, layer))},
      else: {:noreply, socket}
  end

  def handle_event("deckgl:click", %{"object" => object} = payload, socket) do
    {:noreply, assign(socket, selected: describe(object), clicked_layer: payload["layerId"])}
  end

  def handle_event("deckgl:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, error: true, map_error: message)}
  end

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  defp describe(%{"from_city" => from, "to_city" => to}), do: "#{from} → #{to}"
  defp describe(%{"count" => count}), do: "count: #{count}"
  defp describe(%{"value" => value}), do: "value: #{value}"
  defp describe(_object), do: "—"

  defp layers, do: @layers

  # The layers on the map, in the order they are drawn.
  defp layer_types(shown) do
    case for({layer, type} <- @layers, layer in shown, do: type) do
      [] -> "—"
      types -> Enum.join(types, ", ")
    end
  end

  defp records(%{shown: shown} = assigns) do
    Enum.sum(for layer <- shown, do: length(data(layer, assigns)))
  end

  defp data("arcs", %{routes: routes}), do: routes
  defp data("hexagons", %{events: events}), do: events
  defp data("scatter", %{points: points}), do: points

  defp status(%{error: true}), do: "error"

  defp status(%{shown: shown, loaded: loaded}) do
    cond do
      MapSet.size(shown) == 0 -> "—"
      MapSet.subset?(shown, loaded) -> "loaded"
      true -> "loading"
    end
  end

  # Sample data, generated with a fixed seed: a quarter of the possible
  # connections between the cities above.
  defp sample_routes(seed) do
    pairs =
      for {from, i} <- Enum.with_index(@cities),
          {to, j} <- Enum.with_index(@cities),
          i < j,
          do: {from, to}

    Enum.flat_map_reduce(pairs, seed, fn {{from_city, from}, {to_city, to}}, seed ->
      {pick, seed} = :rand.uniform_s(seed)
      route = %{"from" => from, "to" => to, "from_city" => from_city, "to_city" => to_city}
      {if(pick < 0.25, do: [route], else: []), seed}
    end)
  end

  # Sample data: `count` points scattered around the given centres, each
  # with a value between 0 and 1.
  defp sample_points(count, centres, spread, seed) do
    centres = List.to_tuple(centres)

    Enum.map_reduce(1..count, seed, fn i, seed ->
      [lng, lat] = elem(centres, rem(i, tuple_size(centres)))
      {dx, seed} = :rand.normal_s(seed)
      {dy, seed} = :rand.normal_s(seed)
      {value, seed} = :rand.uniform_s(seed)

      point = %{
        "coordinates" => [
          Float.round(lng + dx * spread, 3),
          Float.round(lat + dy * spread / 2, 3)
        ],
        "value" => Float.round(value, 2)
      }

      {point, seed}
    end)
  end
end
