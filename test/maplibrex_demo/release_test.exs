defmodule MaplibrexDemo.ReleaseTest do
  # What `mix release` keeps of the compiled code (the Dockerfile builds the
  # image from it).
  use ExUnit.Case, async: true

  # A release strips the documentation chunk from every module unless told
  # to keep it, and the catalogue reads MaplibreX's documentation at run time
  # (MaplibrexDemoWeb.LibraryDocs, MaplibrexDemoWeb.Catalogue): without it the
  # Events tab and the attributes' descriptions would be empty in production.
  test "keeps the documentation the catalogue reads from MaplibreX" do
    options =
      case Mix.Project.config()[:releases][:maplibrex_demo][:strip_beams] do
        options when is_list(options) -> options
        _strip_everything -> []
      end

    {:ok, beam} = File.read(:code.which(MaplibreX.Components))
    {:ok, stripped} = Mix.Release.strip_beam(beam, options)

    assert {:ok, {MaplibreX.Components, [{~c"Docs", _docs}]}} =
             :beam_lib.chunks(stripped, [~c"Docs"])
  end
end
