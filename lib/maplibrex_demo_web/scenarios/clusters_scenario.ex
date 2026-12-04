defmodule MaplibrexDemoWeb.Scenarios.ClustersScenario do
  @moduledoc """
  Clustered places: 400 sample places around Lisbon, made up for the demo,
  drawn by one clustered GeoJSON circle layer, with each cluster's count
  drawn by a `<.symbol_layer>` over the layer's source.

    * A click on a cluster opens it: the camera moves to where MapLibre
      breaks it apart, in the browser (`cluster_expand_on_click`).
    * The same click pushes `layer:feature_clicked`, which names the
      cluster (`"cluster_id"`, `"point_count"`). The LiveView asks the layer
      for the cluster's places, ten at a time, with the push
      `layer:cluster_leaves`, and lists those the layer gives back in
      `layer:cluster_leaves_loaded`. Each request carries a `ref`, which the
      answer gives back, so that an answer to an earlier request is dropped.
    * A click on a single place lists it alone, from its feature.
    * The clusters are drawn by the layer's paint, or, with a
      `:cluster_marker` slot, as HTML of the page's own: the count, a badge
      of the new places it holds, and a pie of its cafés and shops, filled
      in the browser from each cluster's properties, which
      `cluster_properties` sums.

  The places are generated with a fixed seed, so every visit draws the same
  map. They are not real places.
  """
  use MaplibrexDemoWeb, :live_view

  import MaplibreX.Components
  import MaplibrexDemoWeb.Examples.ExampleComponents

  # Demo plumbing, not needed in an application: applies the page's locale
  # and keeps @theme on the page's light or dark theme.
  on_mount MaplibrexDemoWeb.Examples.Plumbing

  # OpenFreeMap's basemap for the page's theme: the map's style follows @theme.
  defp basemap("dark"), do: "https://tiles.openfreemap.org/styles/dark"
  defp basemap("light"), do: "https://tiles.openfreemap.org/styles/positron"

  @centre [-9.1460, 38.7340]
  @count 400

  # How many places a request asks for, and the page of the list.
  @limit 10

  # The palette, once: a café, a shop, and a cluster drawn by paint. The
  # layer's paint, the HTML clusters and the legend all read it.
  @kinds [{"cafe", "#7c5cd6"}, {"shop", "#0f8b8d"}]
  @cluster_color "#d9480f"
  @new_color "#c92a2a"

  # How the clusters are drawn: by the layer's paint, or as HTML.
  @drawings ~w(paint html)

  # Centre and spread, in degrees, of each part of Lisbon the sample places
  # gather around.
  @hotspots [
    {[-9.1420, 38.7260], 0.005},
    {[-9.1640, 38.7220], 0.004},
    {[-9.1200, 38.7420], 0.005},
    {[-9.1780, 38.7480], 0.005},
    {[-9.1420, 38.7560], 0.004}
  ]

  @impl true
  def mount(_params, _session, socket) do
    socket =
      socket
      |> assign(cluster: nil, listed: [], request: 0, error: nil, map_error: nil)
      |> assign(:drawn, "paint")
      # The places, once: they never change, so LiveView never sends them again.
      |> assign(:places, sample_places())

    {:ok, socket}
  end

  # A click on a cluster names it: ask for its first places. The layer opens
  # the cluster in the browser by itself.
  @impl true
  def handle_event(
        "layer:feature_clicked",
        %{"cluster_id" => id, "point_count" => count},
        socket
      )
      when is_integer(id) and is_integer(count) do
    {:noreply, socket |> assign(:cluster, %{id: id, count: count, offset: 0}) |> ask()}
  end

  # A click on a single place carries it: list it alone.
  def handle_event("layer:feature_clicked", %{"feature" => place}, socket) do
    {:noreply, assign(socket, cluster: nil, listed: [row(place)], error: nil)}
  end

  # The answer to the last request: its places, or why there are none.
  # An answer to an earlier one carries another ref, and is dropped.
  def handle_event("layer:cluster_leaves_loaded", %{"ref" => ref} = answer, socket)
      when ref == socket.assigns.request do
    case answer do
      %{"features" => places} -> {:noreply, assign(socket, listed: Enum.map(places, &row/1))}
      %{"error" => error} -> {:noreply, assign(socket, listed: [], error: error)}
    end
  end

  def handle_event("layer:cluster_leaves_loaded", _stale, socket), do: {:noreply, socket}

  # Paging through the cluster: the next or the previous ten places.
  def handle_event("page", %{"to" => to}, %{assigns: %{cluster: %{} = cluster}} = socket) do
    offset =
      case to do
        "next" -> cluster.offset + @limit
        _previous -> cluster.offset - @limit
      end

    if offset >= 0 and offset < cluster.count do
      {:noreply, socket |> assign(:cluster, %{cluster | offset: offset}) |> ask()}
    else
      {:noreply, socket}
    end
  end

  def handle_event("page", _params, socket), do: {:noreply, socket}

  # How the clusters are drawn. The layer keeps its source: only the slot
  # comes and goes.
  def handle_event("drawn", %{"drawn" => drawn}, socket) when drawn in @drawings do
    {:noreply, assign(socket, :drawn, drawn)}
  end

  def handle_event("drawn", _params, socket), do: {:noreply, socket}

  def handle_event("map:error", %{"error" => message}, socket) do
    {:noreply, assign(socket, :map_error, message)}
  end

  # Asks the layer for a page of the cluster's places, under a new ref.
  defp ask(socket) do
    %{cluster: cluster, request: request} = socket.assigns

    socket
    |> assign(request: request + 1, error: nil)
    |> push_event("layer:cluster_leaves", %{
      layer_id: "scenario-clusters-places",
      cluster_id: cluster.id,
      limit: @limit,
      offset: cluster.offset,
      ref: request + 1
    })
  end

  # A place as the list shows it: its id and where MapLibre's clustering
  # index has it, which can differ from the data in the last decimals.
  defp row(%{"properties" => %{"place_id" => id}, "geometry" => %{"coordinates" => [lng, lat]}}) do
    %{id: id, lng_lat: "#{coordinate(lat)}, #{coordinate(lng)}"}
  end

  defp coordinate(value) when is_float(value), do: Float.round(value, 5)
  defp coordinate(value), do: value

  # "11–20 / 25": the places of the cluster listed, of how many.
  defp listing(%{offset: offset, count: count}) do
    "#{offset + 1}–#{min(offset + @limit, count)} / #{count}"
  end

  defp first_page?(cluster), do: cluster == nil or cluster.offset == 0
  defp last_page?(cluster), do: cluster == nil or cluster.offset + @limit >= cluster.count

  # Clusters are purple and grow with their count; single places are teal.
  defp paint do
    cluster? = ["has", "point_count"]

    %{
      "circle-color" => ["case", cluster?, @cluster_color, kind_color()],
      "circle-radius" => [
        "case",
        cluster?,
        ["step", ["get", "point_count"], 14, 10, 18, 50, 24],
        6
      ],
      "circle-stroke-color" => "#ffffff",
      "circle-stroke-width" => 2
    }
  end

  # ["match", ["get", "kind"], "cafe", "#7c5cd6", "shop", "#0f8b8d", ...]:
  # the last colour is for any other kind.
  defp kind_color do
    ["match", ["get", "kind"]] ++ Enum.flat_map(@kinds, &Tuple.to_list/1) ++ ["#63637a"]
  end

  # What each cluster sums of its places: its cafés and its new places.
  # Each is a property of the cluster, which the HTML reads.
  defp cluster_properties do
    %{
      "cafes" => ["+", ["case", ["==", ["get", "kind"], "cafe"], 1, 0]],
      "new" => ["+", ["case", ["get", "new"], 1, 0]]
    }
  end

  # The pie of a cluster drawn as HTML: its share of cafés, in the cafés'
  # colour, the rest in the shops', from the CSS custom properties the
  # browser sets on each cluster.
  defp pie_style do
    [{"cafe", cafe}, {"shop", shop}] = @kinds

    "--share: calc(var(--cluster-cafes) / var(--cluster-point-count) * 100%); " <>
      "background: conic-gradient(#{cafe} 0 var(--share), #{shop} var(--share) 100%)"
  end

  # The legend's swatch of a cluster: a pie of so many cafés in so many places.
  defp pie_style_of(cafes, places) do
    [{"cafe", cafe}, {"shop", shop}] = @kinds
    share = round(cafes / places * 100)
    "background: conic-gradient(#{cafe} 0 #{share}%, #{shop} #{share}% 100%)"
  end

  defp kind_label("cafe"), do: gettext("Café")
  defp kind_label("shop"), do: gettext("Shop")

  defp kinds, do: @kinds
  defp drawings, do: @drawings
  defp cluster_color, do: @cluster_color
  defp new_color, do: @new_color

  defp drawing_label("paint"), do: "paint"
  defp drawing_label("html"), do: ":cluster_marker"

  # Sample data, generated with a fixed seed: the same places on every visit.
  defp sample_places do
    hotspots = List.to_tuple(@hotspots)

    {features, _seed} =
      Enum.map_reduce(1..@count, :rand.seed_s(:exsss, 2027), fn i, seed ->
        {[lng, lat], spread} = elem(hotspots, rem(i, tuple_size(hotspots)))
        {dx, seed} = :rand.normal_s(seed)
        {dy, seed} = :rand.normal_s(seed)

        feature = %{
          "type" => "Feature",
          "geometry" => %{
            "type" => "Point",
            "coordinates" => [
              Float.round(lng + dx * spread, 5),
              Float.round(lat + dy * spread, 5)
            ]
          },
          "properties" => %{
            "place_id" => "P-" <> String.pad_leading("#{i}", 3, "0"),
            # About two in five places are cafés, by a hash of its number
            # (its hotspot is its number modulo 5), and one in seventeen is
            # new: the positions stay as the seed gives them.
            "kind" => if(:erlang.phash2({i, :kind}, 5) < 2, do: "cafe", else: "shop"),
            "new" => rem(i * 13, 17) == 0
          }
        }

        {feature, seed}
      end)

    %{"type" => "FeatureCollection", "features" => features}
  end

  defp centre, do: @centre

  defp cluster_value(nil, _key), do: "nil"
  defp cluster_value(cluster, key), do: Map.fetch!(cluster, key)
end
