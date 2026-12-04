defmodule MaplibrexDemoWeb.Catalogue do
  @moduledoc """
  The single source of truth for what the demo shows: every MaplibreX
  component, grouped by family, with a one-sentence summary, its status and the
  example that demonstrates it; plus the scenarios that combine components and
  the library work the roadmap reports.

  ## Keeping it in step with the library

  The list is written by hand, because summaries and statuses are editorial.
  `MaplibrexDemoWeb.CatalogueTest` fails when `MaplibreX.Components` delegates a
  component this module does not list, or when this module lists one the
  library does not have. Everything structural (attributes, defaults, events)
  is read from the library itself by `MaplibrexDemoWeb.LibraryDocs`.

  ## Statuses

    * `:stable` — works as documented in the library version the demo runs.
    * `:limited` — works, but an open library issue documents a part of its
      behaviour that does not. The issue is linked.
    * `:planned` — cannot be used yet; the linked issue tracks the fix.

  Statuses follow the release the demo runs, derived from the library's open
  issues. Problems that affect every component the same way do not change
  individual statuses; the roadmap lists what the latest release fixes.

  Text is translated when these functions are called, so call them per render
  rather than caching their result across locales.
  """

  use Gettext, backend: MaplibrexDemoWeb.Gettext

  alias MaplibrexDemoWeb.Catalogue.Component
  alias MaplibreX.Components, as: Lib

  @issues_url "https://github.com/CountlinkX-Solutions/maplibrex/issues"

  # The latest MaplibreX version published on Hex, the one mix.exs depends on
  # by default. It is written here rather than read from the library because
  # MAPLIBREX_PATH can run a checkout that is ahead of it. Bump it with the
  # dependency whenever the library publishes a release on Hex: the overview's
  # install step and the roadmap compare it with the version the demo runs.
  @hex_release "0.8.0"

  # The families of the library's README, in its order.
  @family_ids ~w(map markers layers sources images controls three_d drawing advanced)a

  @typedoc "A family with its components and computed counts."
  @type family :: %{
          id: atom(),
          label: String.t(),
          components: [Component.t()],
          count: non_neg_integer(),
          statuses: %{
            stable: non_neg_integer(),
            limited: non_neg_integer(),
            planned: non_neg_integer()
          }
        }

  @doc "Every component, in catalogue order (family by family)."
  @spec components() :: [Component.t()]
  def components do
    [
      # Map
      %Component{
        name: :map,
        family: :map,
        module: Lib.Map,
        example: MaplibrexDemoWeb.Examples.MapExample,
        summary:
          gettext(
            "A MapLibre GL JS map whose center, zoom, pitch, bearing and style follow the LiveView's assigns."
          ),
        status: :stable
      },

      # Markers & popups
      %Component{
        name: :marker,
        family: :markers,
        module: Lib.Marker,
        example: MaplibrexDemoWeb.Examples.MarkerExample,
        summary:
          gettext(
            "A marker at a coordinate, with an optional popup and dragging that reports the new position."
          ),
        status: :stable
      },
      %Component{
        name: :popup,
        family: :markers,
        module: Lib.Popup,
        example: MaplibrexDemoWeb.Examples.PopupExample,
        summary: gettext("A popup with text or HTML content, placed at a coordinate."),
        status: :stable
      },

      # Layers
      %Component{
        name: :geojson_layer,
        family: :layers,
        module: Lib.GeoJSONLayer,
        example: MaplibrexDemoWeb.Examples.GeojsonLayerExample,
        summary:
          gettext(
            "Draws GeoJSON data as a fill, line, circle, symbol, heatmap or fill-extrusion layer, with optional clustering and feature events."
          ),
        status: :stable
      },
      %Component{
        name: :circle_layer,
        family: :layers,
        module: Lib.CircleLayer,
        example: MaplibrexDemoWeb.Examples.CircleLayerExample,
        summary: gettext("Draws points from a source as circles."),
        status: :stable
      },
      %Component{
        name: :line_layer,
        family: :layers,
        module: Lib.LineLayer,
        example: MaplibrexDemoWeb.Examples.LineLayerExample,
        summary: gettext("Draws lines from a source, such as roads, routes or boundaries."),
        status: :stable
      },
      %Component{
        name: :fill_layer,
        family: :layers,
        module: Lib.FillLayer,
        example: MaplibrexDemoWeb.Examples.FillLayerExample,
        summary: gettext("Fills polygons from a source."),
        status: :stable
      },
      %Component{
        name: :symbol_layer,
        family: :layers,
        module: Lib.SymbolLayer,
        example: MaplibrexDemoWeb.Examples.SymbolLayerExample,
        summary: gettext("Places icons and text labels from a source."),
        status: :stable
      },
      %Component{
        name: :heatmap_layer,
        family: :layers,
        module: Lib.HeatmapLayer,
        example: MaplibrexDemoWeb.Examples.HeatmapLayerExample,
        summary: gettext("Shows the density of points from a source as a heatmap."),
        status: :stable
      },
      %Component{
        name: :fill_extrusion_layer,
        family: :layers,
        module: Lib.FillExtrusionLayer,
        example: MaplibrexDemoWeb.Examples.FillExtrusionLayerExample,
        summary: gettext("Extrudes polygons from a source into 3D shapes, such as buildings."),
        status: :stable
      },
      %Component{
        name: :background_layer,
        family: :layers,
        module: Lib.BackgroundLayer,
        example: MaplibrexDemoWeb.Examples.BackgroundLayerExample,
        summary: gettext("Paints the map background with a colour or a pattern."),
        status: :stable
      },
      %Component{
        name: :hillshade_layer,
        family: :layers,
        module: Lib.HillshadeLayer,
        example: MaplibrexDemoWeb.Examples.HillshadeLayerExample,
        summary: gettext("Shades relief from a raster DEM source."),
        status: :stable
      },
      %Component{
        name: :raster_layer,
        family: :layers,
        module: Lib.RasterLayer,
        example: MaplibrexDemoWeb.Examples.RasterLayerExample,
        summary: gettext("Shows raster tiles, an image or a video from a source."),
        status: :stable
      },
      %Component{
        name: :trail,
        family: :layers,
        module: Lib.Trail,
        example: MaplibrexDemoWeb.Examples.TrailExample,
        summary:
          gettext(
            "Draws where a moving marker, or each moving point of a GeoJSON layer, has just been, as a line kept in the browser."
          ),
        status: :stable
      },

      # Sources
      %Component{
        name: :vector_tile_source,
        family: :sources,
        module: Lib.VectorTileSource,
        example: MaplibrexDemoWeb.Examples.VectorTileSourceExample,
        summary:
          gettext(
            "Adds vector tiles, from a TileJSON URL or a tile template, for layers to draw."
          ),
        status: :stable
      },
      %Component{
        name: :raster_tile_source,
        family: :sources,
        module: Lib.RasterTileSource,
        example: MaplibrexDemoWeb.Examples.RasterTileSourceExample,
        summary: gettext("Adds raster image tiles for a raster layer to draw."),
        status: :stable
      },
      %Component{
        name: :raster_dem_source,
        family: :sources,
        module: Lib.RasterDEMSource,
        example: MaplibrexDemoWeb.Examples.RasterDemSourceExample,
        summary: gettext("Adds elevation tiles for hillshading and 3D terrain."),
        status: :stable
      },
      %Component{
        name: :image_source,
        family: :sources,
        module: Lib.ImageSource,
        example: MaplibrexDemoWeb.Examples.ImageSourceExample,
        summary: gettext("Places an image at four coordinates for a raster layer to draw."),
        status: :stable
      },
      %Component{
        name: :video_source,
        family: :sources,
        module: Lib.VideoSource,
        summary: gettext("Places a video at four coordinates for a raster layer to draw."),
        status: :stable,
        example_note:
          gettext(
            "No openly licensed video could be found that is hosted to stay available and whose picture lines up with four points on a map."
          )
      },

      # Images
      %Component{
        name: :image,
        family: :images,
        module: Lib.Image,
        example: MaplibrexDemoWeb.Examples.ImageExample,
        summary:
          gettext(
            "An image of your own on the map for symbol layers to draw: an icon from a URL, one icon in any colour with sdf, or a pulsing dot."
          ),
        status: :stable
      },

      # Controls
      %Component{
        name: :navigation_control,
        family: :controls,
        module: Lib.NavigationControl,
        example: MaplibrexDemoWeb.Examples.NavigationControlExample,
        summary: gettext("Zoom buttons and a compass."),
        status: :stable
      },
      %Component{
        name: :scale_control,
        family: :controls,
        module: Lib.ScaleControl,
        example: MaplibrexDemoWeb.Examples.ScaleControlExample,
        summary: gettext("A scale bar for the current zoom level."),
        status: :stable
      },
      %Component{
        name: :fullscreen_control,
        family: :controls,
        module: Lib.FullscreenControl,
        example: MaplibrexDemoWeb.Examples.FullscreenControlExample,
        summary: gettext("A button that shows the map in full screen."),
        status: :stable
      },
      %Component{
        name: :geolocate_control,
        family: :controls,
        module: Lib.GeolocateControl,
        example: MaplibrexDemoWeb.Examples.GeolocateControlExample,
        summary:
          gettext("A button that centres the map on the user's location, with optional tracking."),
        status: :stable
      },
      %Component{
        name: :attribution_control,
        family: :controls,
        module: Lib.AttributionControl,
        example: MaplibrexDemoWeb.Examples.AttributionControlExample,
        summary: gettext("Shows the attribution of the map's sources."),
        status: :stable
      },
      %Component{
        name: :terrain_control,
        family: :controls,
        module: Lib.TerrainControl,
        summary: gettext("A button that turns 3D terrain on and off."),
        status: :stable
      },
      %Component{
        name: :control,
        family: :controls,
        module: Lib.Control,
        example: MaplibrexDemoWeb.Examples.ControlExample,
        summary: gettext("Places your own HEEx content in a corner of the map as a control."),
        status: :stable
      },
      %Component{
        name: :control_button,
        family: :controls,
        module: Lib.ControlButton,
        example: MaplibrexDemoWeb.Examples.ControlButtonExample,
        summary:
          gettext("A map control button with an icon or your own content, and an active state."),
        status: :stable
      },
      %Component{
        name: :control_group,
        family: :controls,
        module: Lib.ControlGroup,
        example: MaplibrexDemoWeb.Examples.ControlGroupExample,
        summary: gettext("Groups several controls into one map control."),
        status: :stable
      },
      %Component{
        name: :zoom_range,
        family: :controls,
        module: Lib.ZoomRange,
        example: MaplibrexDemoWeb.Examples.ZoomRangeExample,
        summary: gettext("Shows its content only between a minimum and a maximum zoom level."),
        status: :stable
      },
      %Component{
        name: :legend,
        family: :controls,
        module: Lib.Legend,
        example: MaplibrexDemoWeb.Examples.LegendExample,
        summary:
          gettext(
            "Says what the colours and symbols of the map mean, in a corner of the map, and hides and shows layers from its entries."
          ),
        status: :stable
      },
      %Component{
        name: :layer_switcher,
        family: :controls,
        module: Lib.LayerSwitcher,
        example: MaplibrexDemoWeb.Examples.LayerSwitcherExample,
        summary:
          gettext(
            "A button in a corner of the map that opens a panel to choose the base map and turn overlays on and off."
          ),
        status: :stable
      },

      # 3D
      %Component{
        name: :terrain,
        family: :three_d,
        module: Lib.Terrain,
        example: MaplibrexDemoWeb.Examples.TerrainExample,
        summary:
          gettext("Renders 3D terrain from a raster DEM source, with adjustable exaggeration."),
        status: :stable
      },
      %Component{
        name: :sky,
        family: :three_d,
        module: Lib.Sky,
        example: MaplibrexDemoWeb.Examples.SkyExample,
        summary:
          gettext(
            "MapLibre's sky above the horizon of a pitched map, with fog over 3D terrain and an atmosphere around a globe."
          ),
        status: :stable
      },

      # Drawing
      %Component{
        name: :draw,
        family: :drawing,
        module: Lib.Draw,
        example: MaplibrexDemoWeb.Examples.DrawExample,
        summary:
          gettext(
            "Lets the user draw and edit shapes on the map, such as geofences, from a toolbar of its own or the application's buttons, sends them to the LiveView as GeoJSON, and shows the shapes the LiveView gives it."
          ),
        status: :stable
      },

      # Advanced
      %Component{
        name: :deckgl_layer,
        family: :advanced,
        module: Lib.DeckGlLayer,
        summary:
          gettext(
            "Renders a deck.gl layer over the map; deck.gl is loaded the first time one mounts."
          ),
        status: :stable
      },
      %Component{
        name: :flow_layer,
        family: :advanced,
        module: Lib.FlowLayer,
        summary:
          gettext(
            "Particles that follow a vector field, such as wind or ocean currents, with trails coloured by speed, and the flow at a clicked point."
          ),
        status: :stable,
        example_note:
          gettext(
            "It runs in the wind and ocean currents scenario, on real data. Its events and attributes are listed here."
          )
      },
      %Component{
        name: :custom_layer,
        family: :advanced,
        module: Lib.CustomLayer,
        example: MaplibrexDemoWeb.Examples.CustomLayerExample,
        summary:
          gettext(
            "A custom WebGL layer drawn with your own GLSL shaders, whose uniforms follow the LiveView's assigns."
          ),
        status: :stable
      }
    ]
  end

  @doc "The families in reading order, each with its components and counts."
  @spec families() :: [family()]
  def families do
    by_family = Enum.group_by(components(), & &1.family)

    for id <- @family_ids do
      members = Map.get(by_family, id, [])

      %{
        id: id,
        label: family_label(id),
        components: members,
        count: length(members),
        statuses: count_statuses(members)
      }
    end
  end

  @doc "The translated name of a family."
  @spec family_label(atom()) :: String.t()
  def family_label(:map), do: gettext("Map")
  def family_label(:markers), do: gettext("Markers & popups")
  def family_label(:layers), do: gettext("Layers")
  def family_label(:sources), do: gettext("Sources")
  def family_label(:images), do: gettext("Images")
  def family_label(:controls), do: gettext("Controls")
  def family_label(:three_d), do: gettext("3D")
  def family_label(:drawing), do: gettext("Drawing")
  def family_label(:advanced), do: gettext("Advanced")

  @doc "How many components have each status."
  @spec status_counts() :: %{
          stable: non_neg_integer(),
          limited: non_neg_integer(),
          planned: non_neg_integer()
        }
  def status_counts, do: count_statuses(components())

  @doc """
  Looks a component up by the name a URL carries.

  Never converts the string to an atom, so unknown names cannot grow the atom
  table.
  """
  @spec fetch(String.t()) :: {:ok, Component.t()} | :error
  def fetch(name) when is_binary(name) do
    case Enum.find(components(), &(Atom.to_string(&1.name) == name)) do
      nil -> :error
      component -> {:ok, component}
    end
  end

  @doc "Looks a component up by its atom name; raises if it is not catalogued."
  @spec fetch!(atom()) :: Component.t()
  def fetch!(name) when is_atom(name) do
    Enum.find(components(), &(&1.name == name)) ||
      raise ArgumentError, "#{inspect(name)} is not in the catalogue"
  end

  @doc """
  The components whose name contains the query.

  Case is ignored and spaces or hyphens count as underscores, so
  `"tile source"` finds `vector_tile_source`. A blank query returns everything.
  """
  @spec search(String.t()) :: [Component.t()]
  def search(query) when is_binary(query) do
    needle =
      query
      |> String.trim()
      |> String.downcase()
      |> String.replace(~r/[\s-]+/, "_")

    if needle == "" do
      components()
    else
      Enum.filter(components(), &String.contains?(Atom.to_string(&1.name), needle))
    end
  end

  @doc "The components before and after `name` in catalogue order."
  @spec neighbours(atom()) :: {Component.t() | nil, Component.t() | nil}
  def neighbours(name) when is_atom(name) do
    all = components()
    index = Enum.find_index(all, &(&1.name == name))

    previous = if index > 0, do: Enum.at(all, index - 1)
    {previous, Enum.at(all, index + 1)}
  end

  @doc """
  The scenarios that combine several components, each a page at
  `/scenarios/:id` that runs `module` above its source.

  `sample_data` is true when the scenario draws data generated for the demo
  rather than real measurements. `notes` are library issues the scenario
  depends on, each with a one-sentence note.
  """
  @spec scenarios() :: [map()]
  def scenarios do
    [
      %{
        id: :terrain_3d,
        title: gettext("3D terrain flight"),
        summary:
          gettext(
            "Hillshading and 3D terrain from a public elevation service, with the exaggeration set from the server and camera flights between mountain ranges."
          ),
        components: [
          :map,
          :raster_dem_source,
          :hillshade_layer,
          :terrain,
          :navigation_control
        ],
        sample_data: false,
        module: MaplibrexDemoWeb.Scenarios.TerrainScenario,
        notes: []
      },
      %{
        id: :heatmap,
        title: gettext("Earthquake-style heatmap"),
        summary:
          gettext(
            "Sample points around six seismic zones of the United States, drawn as a heatmap whose radius, intensity and opacity are set from the server."
          ),
        components: [:map, :geojson_layer, :navigation_control],
        sample_data: true,
        module: MaplibrexDemoWeb.Scenarios.HeatmapScenario,
        notes: []
      },
      %{
        id: :buildings,
        title: gettext("Extruded buildings"),
        summary:
          gettext(
            "A synthetic grid of blocks extruded in 3D, whose height, opacity and colours are set from the server. They are not real buildings."
          ),
        components: [:map, :geojson_layer, :navigation_control],
        sample_data: true,
        module: MaplibrexDemoWeb.Scenarios.BuildingsScenario,
        notes: []
      },
      %{
        id: :flow,
        title: gettext("Wind and ocean currents"),
        summary:
          gettext(
            "Particles that follow the wind at 10 m from a NOAA forecast, or the ocean surface currents NOAA measures from space, coloured by speed, with the flow at a clicked point."
          ),
        components: [:map, :flow_layer, :attribution_control, :navigation_control],
        sample_data: false,
        module: MaplibrexDemoWeb.Scenarios.FlowScenario,
        notes: []
      },
      %{
        id: :deckgl,
        title: gettext("deck.gl layers"),
        summary:
          gettext(
            "deck.gl arc, hexagon and scatterplot layers drawn over the map from sample data, alone or together, with each click coming back to the server from the layer clicked."
          ),
        components: [:map, :deckgl_layer, :navigation_control],
        sample_data: true,
        module: MaplibrexDemoWeb.Scenarios.DeckglScenario,
        notes: []
      },
      %{
        id: :fleet,
        title: gettext("Live fleet"),
        summary:
          gettext(
            "Sample vans and trucks that report their positions from the server and move between reports, with trails behind them, the trucks pushed to their layer alone, and any of them to follow with the camera."
          ),
        components: [:map, :marker, :geojson_layer, :image, :trail, :navigation_control],
        sample_data: true,
        module: MaplibrexDemoWeb.Scenarios.FleetScenario,
        notes: []
      },
      %{
        id: :zones,
        title: gettext("Delivery zones"),
        summary:
          gettext(
            "Sample delivery zones drawn by their outline, picked from a list beside the map or with a click inside them, lit under the pointer and from the list, with alerts raised from the server."
          ),
        components: [:map, :geojson_layer, :line_layer, :navigation_control],
        sample_data: true,
        module: MaplibrexDemoWeb.Scenarios.ZonesScenario,
        notes: []
      },
      %{
        id: :clusters,
        title: gettext("Clustered places"),
        summary:
          gettext(
            "Sample places drawn as clusters where they are close together on the screen: a click opens a cluster, and the places it held are listed beside the map, ten at a time."
          ),
        components: [:map, :geojson_layer, :symbol_layer, :navigation_control],
        sample_data: true,
        module: MaplibrexDemoWeb.Scenarios.ClustersScenario,
        notes: []
      }
    ]
  end

  @doc """
  Looks a scenario up by the id a URL carries.

  Never converts the string to an atom, so unknown ids cannot grow the atom
  table.
  """
  @spec fetch_scenario(String.t()) :: {:ok, map()} | :error
  def fetch_scenario(id) when is_binary(id) do
    case Enum.find(scenarios(), &(Atom.to_string(&1.id) == id)) do
      nil -> :error
      scenario -> {:ok, scenario}
    end
  end

  @doc "The scenarios before and after `id`."
  @spec scenario_neighbours(atom()) :: {map() | nil, map() | nil}
  def scenario_neighbours(id) when is_atom(id) do
    all = scenarios()
    index = Enum.find_index(all, &(&1.id == id))

    previous = if index > 0, do: Enum.at(all, index - 1)
    {previous, Enum.at(all, index + 1)}
  end

  @doc """
  The release whose fixes the roadmap lists, and what it fixes, each item
  with the issues it closes.

  `state` is `:merged` while the release is on the library's `main` branch
  but not yet published on Hex (`hex`, by default `hex_release/0`), and
  `:published` once Hex has it. Source: the library's 0.8.0 changelog and
  the issues of its Added, Changed and Fixed sections: label points (#174),
  `<.legend>` (#177), clusters drawn as HTML (#194), `events={:all}` of
  `<.draw>` (#202), `<.layer_switcher>` (#206), and the focus kept on a
  patched control (#212), with a fix that names no issue, a layer's data
  drawn after quick changes. #168 and #179, which it closes too, are
  documentation, as #141 was for 0.6.0. The demo shows the legend and the
  layer switcher in examples of their own, the legend in the delivery
  zones, the live fleet and the clustered places too, label points in the
  delivery zones and clusters drawn as HTML in the clustered places.
  What 0.7.1 and earlier releases added is in their changelogs.
  """
  @spec next_release(String.t()) :: %{
          version: String.t(),
          state: :merged | :published,
          items: [%{issues: [pos_integer()], text: String.t()}]
        }
  def next_release(hex \\ @hex_release) do
    version = "0.8.0"

    %{
      version: version,
      state: if(unreleased?(version, hex), do: :merged, else: :published),
      items: [
        %{
          issues: [174],
          text:
            gettext(
              "`label_points` on `<.geojson_layer>` keeps one point well inside each polygon, in a source of its own, `\"<id>-labels\"`, so that a `<.symbol_layer>` draws each polygon's name once and inside it."
            )
        },
        %{
          issues: [177],
          text:
            gettext(
              "`<.legend>` says, in a corner of the map, what its colours and symbols mean: items drawn as a square, a circle, a line or content of their own, and gradients. An item with `layers` hides and shows them, and `collapsible` folds the legend."
            )
        },
        %{
          issues: [194],
          text:
            gettext(
              "A `:cluster_marker` slot draws the clusters of a `<.geojson_layer cluster>` as HTML of the application's own, filled in the browser from each cluster's properties: a count, a badge, a pie drawn with CSS."
            )
        },
        %{
          issues: [202],
          text:
            gettext(
              "`<.draw events={:all}>` pushes `draw:started`, `draw:cancelled` and `draw:mode_changed` too. This asks for code: a LiveView that uses `:all` adds a clause for each of the three. One that names its events, as the demo's draw example does, sees no change."
            )
        },
        %{
          issues: [206],
          text:
            gettext(
              "`<.layer_switcher>` lets the user choose the base map, a style of the map, and turn overlays of layers on and off, in groups, and can remember the choice in the browser. A new `style` from the LiveView wins over the base the user chose."
            )
        },
        %{
          issues: [212],
          text:
            gettext(
              "A `<.control_button>`, or a focused element inside a `<.control>` or a `<.control_group>`, keeps the keyboard focus when LiveView patches it."
            )
        },
        %{
          issues: [],
          text:
            gettext(
              "A `<.geojson_layer>` whose features have ids no longer goes on drawing an earlier version of its data after changes that come in quick succession, and neither does a `<.trail>` whose marker or points jump."
            )
        }
      ]
    }
  end

  @doc """
  The components `MaplibreX.Components` delegates, as `%{name => module}`.

  Read from the library's documentation chunk, where `defdelegate` records its
  target. This is what the catalogue is checked against.
  """
  @spec library_components() :: %{atom() => module()}
  def library_components do
    case Code.fetch_docs(Lib) do
      {:docs_v1, _, _, _, _, _, docs} ->
        for {{:function, name, 1}, _, _, _, %{delegate_to: {module, _fun, 1}}} <- docs,
            into: %{},
            do: {name, module}

      {:error, reason} ->
        raise "cannot read the documentation of MaplibreX.Components: #{inspect(reason)}"
    end
  end

  @doc "The latest MaplibreX version published on Hex."
  @spec hex_release() :: String.t()
  def hex_release, do: @hex_release

  @doc """
  The version requirement that installs `hex` (by default `hex_release/0`)
  and its later patch releases: `"~> 0.8.0"` for 0.8.0, as the library README
  shows it. The patch is kept because features the install steps use (the
  `maplibrex.copy_worker` task, the `events` attribute) arrived in a patch
  release, 0.2.1.
  """
  @spec hex_requirement(String.t()) :: String.t()
  def hex_requirement(hex \\ @hex_release) do
    %Version{major: major, minor: minor, patch: patch} = Version.parse!(hex)
    "~> #{major}.#{minor}.#{patch}"
  end

  @doc """
  Whether `version` is ahead of the release on Hex, `hex` (by default
  `hex_release/0`): true while the demo runs a checkout (`MAPLIBREX_PATH`)
  that carries work not published yet. A version that cannot be parsed is
  not ahead.
  """
  @spec unreleased?(String.t(), String.t()) :: boolean()
  def unreleased?(version, hex \\ @hex_release) do
    with {:ok, version} <- Version.parse(version),
         {:ok, hex} <- Version.parse(hex) do
      Version.compare(version, hex) == :gt
    else
      :error -> false
    end
  end

  @doc "The URL of a library issue."
  @spec issue_url(pos_integer()) :: String.t()
  def issue_url(number), do: "#{@issues_url}/#{number}"

  @doc "The URL of the library's open issue list."
  @spec issues_url() :: String.t()
  def issues_url, do: @issues_url

  defp count_statuses(components) do
    base = %{stable: 0, limited: 0, planned: 0}

    Enum.reduce(components, base, fn %{status: status}, acc ->
      Map.update!(acc, status, &(&1 + 1))
    end)
  end
end
