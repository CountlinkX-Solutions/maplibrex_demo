defmodule MaplibrexDemo.LibraryCheckoutTest do
  # The demo compiles MaplibreX's Elixir code with Mix and bundles its hooks and
  # stylesheet with esbuild and Tailwind. These tests keep both sides on the
  # same checkout: MAPLIBREX_PATH when it is set, deps/maplibrex otherwise.
  use ExUnit.Case, async: true

  @moduletag :tmp_dir

  defp project, do: Mix.Project.get!()

  describe "mix.lock" do
    # The demo runs the MaplibreX release published on Hex; `mix deps.update
    # maplibrex` (run without MAPLIBREX_PATH) moves it to a later patch release.
    test "locks MaplibreX to a release published on Hex" do
      assert {:hex, :maplibrex, version, _hash, _managers, _deps, "hexpm", _outer} =
               maplibrex_lock()

      assert {:ok, _version} = Version.parse(version)
    end

    # The overview's install steps follow the library README of this release,
    # 0.8.0: only the lines to add to the esbuild profile, the
    # `mix maplibrex.copy_worker` task in the asset aliases (#48), deckgl_layer
    # on maplibre-gl 6 from 6.9.1 (#11), and the `events` attribute with no
    # catch-all clause (#45). 0.8.0 changes none of them: its README differs
    # from 0.7.1's in the version it asks for, in the hooks it lists as
    # MapHooks', LegendHook and LayerSwitcherHook among them, which the
    # overview takes whole (`...MapHooks`), and in what it says of the legend
    # (#177), the layer switcher (#206) and their events, and of the guide to
    # installing as an npm package (#168). 0.7.1's differed from 0.7.0's in the
    # version, the toolbar of `draw` (#175) and its table of events. 0.6.0 made
    # `TrailHook`, the hook of <.trail> (#140), one more of `MapHooks`, and
    # 0.5.0 added Terra Draw and `DrawHooks` for an application that draws
    # (#121), as optional as deck.gl, which the overview leaves to the README
    # too. When the lock moves on, check those steps against the README and
    # move this with it.
    test "locks MaplibreX at the release the overview's install steps follow" do
      assert {:hex, :maplibrex, "0.8.0", _hash, _managers, _deps, "hexpm", _outer} =
               maplibrex_lock()
    end
  end

  defp maplibrex_lock do
    # Read as Mix does: the lock quotes every key.
    {lock, _binding} =
      "../../mix.lock"
      |> Path.expand(__DIR__)
      |> File.read!()
      |> Code.string_to_quoted!(emit_warnings: false)
      |> Code.eval_quoted()

    lock[:maplibrex]
  end

  describe "precommit" do
    # `mix compile` ignores an unknown switch such as --warning-as-errors, so a
    # misspelt flag would let warnings through without a word.
    test "compiles with warnings as errors" do
      assert "compile --warnings-as-errors" in project().project()[:aliases][:precommit]
    end
  end

  describe "the maplibre-gl 6 worker" do
    # esbuild does not copy the worker that maplibre-gl 6 starts; every alias
    # that builds app.js or starts the server copies it next to app.js, where
    # assets/js/app.js points setWorkerUrl.
    test "is copied by the asset aliases and before the server starts" do
      aliases = project().project()[:aliases]

      for name <- [:"assets.build", :"assets.deploy", :"phx.server"] do
        assert "maplibrex.copy_worker" in aliases[name], "#{name} does not copy the worker"
      end

      assert Enum.find_index(aliases[:"phx.server"], &(&1 == "maplibrex.copy_worker")) <
               Enum.find_index(aliases[:"phx.server"], &(&1 == "phx.server"))

      assert Enum.find_index(aliases[:"assets.deploy"], &(&1 == "maplibrex.copy_worker")) <
               Enum.find_index(aliases[:"assets.deploy"], &(&1 == "phx.digest"))
    end

    test "is where assets/js/app.js points MapLibre" do
      app = File.read!(Path.expand("../../assets/js/app.js", __DIR__))
      assert app =~ "setWorkerUrl(`/assets/js/maplibre-gl-worker.mjs?v=${getVersion()}`)"
    end
  end

  describe "the drawing's hook" do
    # <.draw>'s hook is not in MapHooks: it comes from `maplibrex/draw`, which
    # imports Terra Draw and its MapLibre adapter, the application's to install.
    test "is registered from maplibrex/draw, after MapHooks" do
      app = File.read!(Path.expand("../../assets/js/app.js", __DIR__))

      assert app =~ ~s(import {DrawHooks} from "maplibrex/draw")
      assert app =~ "...MapHooks, ...DrawHooks"
    end

    test "has Terra Draw and its MapLibre adapter installed" do
      dependencies =
        "../../assets/package.json"
        |> Path.expand(__DIR__)
        |> File.read!()
        |> Jason.decode!()
        |> Map.fetch!("dependencies")

      assert dependencies["terra-draw"] == "^1.40.0"
      assert dependencies["terra-draw-maplibre-gl-adapter"] == "^1.5.0"
    end
  end

  describe "maplibrex_checkout/0" do
    test "is the checkout Mix compiles the :maplibrex dependency from" do
      assert project().maplibrex_checkout() == Mix.Project.deps_paths()[:maplibrex]
    end
  end

  describe "maplibrex_linked?/2" do
    test "is true when the link points at the checkout", %{tmp_dir: tmp} do
      checkout = Path.join(tmp, "maplibrex")
      File.mkdir_p!(checkout)
      link = Path.join(tmp, "node_modules/maplibrex")
      File.mkdir_p!(Path.dirname(link))
      File.ln_s!("../maplibrex", link)

      assert project().maplibrex_linked?(link, checkout)
    end

    test "is false when the link points at another checkout", %{tmp_dir: tmp} do
      File.mkdir_p!(Path.join(tmp, "deps/maplibrex"))
      checkout = Path.join(tmp, "maplibrex")
      File.mkdir_p!(checkout)
      link = Path.join(tmp, "node_modules/maplibrex")
      File.mkdir_p!(Path.dirname(link))
      File.ln_s!("../deps/maplibrex", link)

      refute project().maplibrex_linked?(link, checkout)
    end

    test "is false when there is no link", %{tmp_dir: tmp} do
      refute project().maplibrex_linked?(Path.join(tmp, "node_modules/maplibrex"), tmp)
    end
  end

  describe "assets/tsconfig.json" do
    # esbuild applies tsconfig "paths" before node_modules. A catch-all such as
    # "*": ["../deps/*"] sent `import "maplibrex"` to whatever deps/maplibrex
    # held, even with MAPLIBREX_PATH pointing elsewhere.
    test "maps only Phoenix's own packages to deps/" do
      paths =
        "../../assets/tsconfig.json"
        |> Path.expand(__DIR__)
        |> File.read!()
        |> String.replace(~r{^\s*//.*$}m, "")
        |> Jason.decode!()
        |> get_in(["compilerOptions", "paths"])

      assert Map.keys(paths) |> Enum.sort() == ["phoenix", "phoenix_html", "phoenix_live_view"]
    end
  end
end
