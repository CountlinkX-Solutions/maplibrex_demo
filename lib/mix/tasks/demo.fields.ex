defmodule Mix.Tasks.Demo.Fields do
  @shortdoc "Downloads the wind and currents the flow scenario draws, as field images"

  @moduledoc """
  Downloads the two fields the "Wind and ocean currents" scenario draws, and
  writes them where the scenario reads them, in `priv/static/fields/`:

    * `wind-10m.png` and `currents.png`, the images `<.flow_layer>` reads
      (`MaplibrexDemo.Fields` describes them);
    * `fields.json`, for each field: its image's size, `bounds`, `u_range`
      and `v_range`, its units, its time, and where it comes from: the
      dataset, the request, the licence and the attribution to show.

  The files are committed, so that the demo runs offline and in CI. Run the
  task to refresh them, then commit them:

      mix demo.fields
      mix demo.fields --wind-time 2026-11-30T00:00:00Z --currents-time 2026-11-28T00:00:00Z

  ## Options

    * `--wind-time` - The forecast time of the wind, in UTC. Today at 00:00
      by default.
    * `--currents-time` - The day of the currents, in UTC. The latest the
      dataset has by default (`last`).

  ## Sources

  Both are public NOAA data on ERDDAP servers, which need no account or
  key, and whose licence lets anyone use and redistribute them. The task
  asks each server for one subset as CSV, so no GRIB or NetCDF decoder is
  needed: two requests in all, one after the other, of about 3 MB each.

    * **Wind at 10 m**: NOAA/NCEP's Global Forecast System (GFS), dataset
      `ncep_global` on the ERDDAP of PacIOOS, the Pacific Islands Ocean
      Observing System, which republishes it. `ugrd10m` and `vgrd10m` in
      m/s on a 0.5° grid, taken every other point: a 1° grid from 89°N to
      89°S. The rows at the poles are left out: their pixels would go past
      them, and Mercator maps stop at 85°.
    * **Ocean surface currents**: NOAA CoastWatch's near-real-time
      geostrophic currents from satellite altimetry, dataset
      `noaacwBLENDEDNRTcurrentsDaily`, daily. `u_current` and `v_current` in
      m/s on a 0.25° grid, taken every fourth point: a 1° grid from 79.375°S
      to 79.625°N. NaN (land, ice) is no data.

  The licence and attribution in `fields.json` are those the datasets state
  in their metadata (the `license` attribute, at `license_url`), as they
  read when this task was written.
  """

  use Mix.Task

  alias MaplibrexDemo.Fields

  @output "priv/static/fields"

  @sources [
    %{
      id: "wind",
      file: "wind-10m.png",
      name: "Wind at 10 m",
      server: "https://pae-paha.pacioos.hawaii.edu/erddap",
      dataset: "ncep_global",
      variables: ["ugrd10m", "vgrd10m"],
      # Every other point of the 0.5° grid, from 89°N to 89°S, 0°E to 359°E.
      latitude: "(89):2:(-89)",
      longitude: "(0):2:(359)",
      units: "m/s",
      source:
        "NOAA/NCEP Global Forecast System (GFS), 10 m wind, 0.5° grid taken every 1°; republished by PacIOOS",
      license:
        "The data may be used and redistributed for free but is not intended for legal use, " <>
          "since it may contain inaccuracies. Neither the data Contributor, University of Hawaii, " <>
          "PacIOOS, NOAA, State of Hawaii nor the United States Government, nor any of their " <>
          "employees or contractors, makes any warranty, express or implied, including warranties " <>
          "of merchantability and fitness for a particular purpose, or assumes any legal liability " <>
          "for the accuracy, completeness, or usefulness, of this information.",
      license_url: "https://pae-paha.pacioos.hawaii.edu/erddap/info/ncep_global/index.html",
      attribution:
        ~s(Wind: <a href="https://www.nco.ncep.noaa.gov/pmb/products/gfs/">NOAA/NCEP GFS</a>, ) <>
          ~s(via <a href="https://www.pacioos.hawaii.edu">PacIOOS</a>)
    },
    %{
      id: "currents",
      file: "currents.png",
      name: "Ocean surface currents",
      server: "https://coastwatch.noaa.gov/erddap",
      dataset: "noaacwBLENDEDNRTcurrentsDaily",
      variables: ["u_current", "v_current"],
      # Every fourth point of the 0.25° grid: pixels whose edges are within
      # 80°S and 80°N, and from 179.875°W to 180.125°E.
      latitude: "(-79.375):4:(79.625)",
      longitude: "(-179.375):4:(179.625)",
      units: "m/s",
      source:
        "NOAA NESDIS CoastWatch, sea surface geostrophic currents from satellite altimetry, " <>
          "near real time, daily, 0.25° grid taken every 1°",
      license:
        "Data courtesy of NOAA; Sentinel data courtesy of Copernicus Program; Generated using " <>
          "AVISO+ products. The data may be used and redistributed for free but is not intended " <>
          "for legal use, since it may contain inaccuracies. Neither the data Contributor, ERD, " <>
          "NOAA, nor the United States Government, nor any of their employees or contractors, " <>
          "makes any warranty, express or implied, including warranties of merchantability and " <>
          "fitness for a particular purpose, or assumes any legal liability for the accuracy, " <>
          "completeness, or usefulness, of this information.",
      license_url:
        "https://coastwatch.noaa.gov/erddap/info/noaacwBLENDEDNRTcurrentsDaily/index.html",
      attribution:
        ~s(Currents: data courtesy of <a href="https://coastwatch.noaa.gov">NOAA CoastWatch</a>; ) <>
          "Sentinel data courtesy of Copernicus Program; generated using AVISO+ products"
    }
  ]

  @switches [wind_time: :string, currents_time: :string, output: :string]

  @impl Mix.Task
  def run(args) do
    {opts, _rest} = OptionParser.parse!(args, strict: @switches)
    {:ok, _} = Application.ensure_all_started(:req)

    output = Keyword.get(opts, :output, @output)
    File.mkdir_p!(output)

    times = %{
      "wind" => opts[:wind_time] || today(),
      "currents" => opts[:currents_time] || "last"
    }

    # In the order of @sources, each field's keys in the order of metadata/4,
    # so that a refresh changes only what changed.
    fields =
      Enum.map(@sources, fn source ->
        url = request_url(source, times[source.id])
        Mix.shell().info("Downloading #{source.name}: #{url}")
        %{time: time, points: points} = url |> download!() |> Fields.parse_csv()

        image = Fields.image(points)
        png = Fields.png(image)
        File.write!(Path.join(output, source.file), png)

        Mix.shell().info(
          "Wrote #{source.file}: #{image.width} x #{image.height}, #{byte_size(png)} bytes, #{time}"
        )

        # The request as it reproduces this field: with its time, not `last`.
        {source.id, metadata(source, image, time, request_url(source, time))}
      end)

    path = Path.join(output, "fields.json")

    File.write!(path, [
      Jason.encode_to_iodata!(Jason.OrderedObject.new(fields), pretty: true),
      "\n"
    ])

    Mix.shell().info("Wrote #{path}")
  end

  # griddap: each variable with its [time][latitude][longitude] subset. The
  # brackets are percent-encoded, as ERDDAP asks.
  defp request_url(source, time) do
    query =
      Enum.map_join(source.variables, ",", fn variable ->
        "#{variable}[(#{time})][#{source.latitude}][#{source.longitude}]"
      end)

    encoded = URI.encode(query, &(&1 not in ~c"[] "))
    "#{source.server}/griddap/#{source.dataset}.csv?#{encoded}"
  end

  defp download!(url) do
    case Req.get(url, receive_timeout: 300_000, max_retries: 1, decode_body: false) do
      {:ok, %Req.Response{status: 200, body: body}} ->
        body

      {:ok, %Req.Response{status: status, body: body}} ->
        Mix.raise("#{url} answered #{status}: #{String.slice(to_string(body), 0, 500)}")

      {:error, exception} ->
        Mix.raise("#{url} could not be downloaded: #{Exception.message(exception)}")
    end
  end

  defp metadata(source, image, time, url) do
    Jason.OrderedObject.new(
      name: source.name,
      file: source.file,
      width: image.width,
      height: image.height,
      bounds: image.bounds,
      u_range: image.u_range,
      v_range: image.v_range,
      units: source.units,
      time: time,
      source: source.source,
      attribution: source.attribution,
      license: source.license,
      license_url: source.license_url,
      dataset: source.dataset,
      dataset_url: "#{source.server}/griddap/#{source.dataset}.html",
      request: url,
      retrieved: DateTime.utc_now() |> DateTime.truncate(:second) |> DateTime.to_iso8601()
    )
  end

  defp today do
    Date.utc_today() |> DateTime.new!(~T[00:00:00]) |> DateTime.to_iso8601()
  end
end
