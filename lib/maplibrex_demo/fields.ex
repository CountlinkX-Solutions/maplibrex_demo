defmodule MaplibrexDemo.Fields do
  @moduledoc """
  Turns a vector field on a regular latitude/longitude grid, such as wind or
  ocean currents, into the image `<.flow_layer>` reads (see "The field image"
  in `MaplibreX.Components.FlowLayer`).

  The points come from an ERDDAP `griddap` table (`parse_csv/1`), one per
  grid point with its eastward (`u`) and northward (`v`) components. The
  image has a pixel per point:

    * red is `u` and green is `v`, each scaled over its range, the minimum
      and maximum of the field rounded outwards to hundredths: byte
      `round((u - min) / (max - min) * 255)`. Blue is 0.
    * alpha is 255 where the point has data and 0 where it has none (land,
      in a field of currents), with red and green 0 too.
    * rows go from north (the top row) to south and columns from west to
      east, whatever order the table lists them in. A point the table does
      not list has no data.
    * `bounds` are the outer edges of the pixels, half a grid step beyond
      the outer points. Columns are placed so that the west edge is from
      -180 to under 180 degrees: a global grid given from 0 to 359°E starts
      at 179°W, and a regional one across the antimeridian goes on east of
      180, as the flow layer takes it.

  `mix demo.fields` downloads the demo's fields and writes them with this
  module.
  """

  alias MaplibrexDemo.Fields.PNG

  @typedoc "A grid point: latitude, longitude, and `u` and `v`, `nil` without data."
  @type point :: {number(), number(), number() | nil, number() | nil}

  @type image :: %{
          width: pos_integer(),
          height: pos_integer(),
          bounds: [float()],
          u_range: [float()],
          v_range: [float()],
          pixels: binary()
        }

  # Coordinates closer than this are the same grid line.
  @epsilon 1.0e-6

  @doc """
  Reads an ERDDAP `griddap` `.csv` response: a line of column names, a line
  of units, then a row per point of `time`, `latitude`, `longitude` and the
  two components. `NaN` is a point without data.

  Returns the time of the first row and the points.
  """
  @spec parse_csv(String.t()) :: %{time: String.t() | nil, points: [point()]}
  def parse_csv(text) do
    [names, _units | rows] = String.split(text, ["\r\n", "\n"], trim: true)

    case String.split(names, ",") do
      ["time", "latitude", "longitude", _u, _v] ->
        rows = Enum.map(rows, &String.split(&1, ","))
        time = with [[time | _] | _] <- rows, do: time, else: (_ -> nil)

        points =
          for [_time, lat, lon, u, v] <- rows, do: {number(lat), number(lon), value(u), value(v)}

        %{time: time, points: points}

      other ->
        raise ArgumentError,
              "expected the columns time, latitude, longitude, u and v, got: #{Enum.join(other, ", ")}"
    end
  end

  defp number(text) do
    {float, ""} = Float.parse(text)
    float
  end

  defp value("NaN"), do: nil
  defp value(text), do: number(text)

  @doc """
  The image of the field given by `points`, with its `bounds` and the
  ranges its red (`u_range`) and green (`v_range`) bytes cover.

  Raises an `ArgumentError` when the points are not on an evenly spaced
  grid, when a row's pixels would go past a pole, or when no point has
  data.
  """
  @spec image([point()]) :: image()
  def image(points) do
    valid = for {_lat, _lon, u, v} = point <- points, is_number(u) and is_number(v), do: point
    if valid == [], do: raise(ArgumentError, "the field has no data")

    {lats, lons} = {axis(points, 0), axis(points, 1)}
    {dlat, dlon} = steps(lats, lons)
    columns = columns(lons, dlon)
    rows = Enum.sort(lats, :desc)
    regular!(rows, -dlat, "latitude")
    regular!(columns, dlon, "longitude")

    [west, east] = [hd(columns) - dlon / 2, List.last(columns) + dlon / 2]
    [north, south] = [hd(rows) + dlat / 2, List.last(rows) - dlat / 2]

    if north > 90 + @epsilon or south < -90 - @epsilon do
      raise ArgumentError,
            "rows at #{inspect(hd(rows))} to #{inspect(List.last(rows))} degrees north give pixels " <>
              "that go past a pole (#{north} to #{south}): leave out the rows at the poles"
    end

    u_range = range(for {_, _, u, _} <- valid, do: u)
    v_range = range(for {_, _, _, v} <- valid, do: v)

    values =
      Map.new(valid, fn {lat, lon, u, v} -> {{key(lat), key(column(lon, dlon))}, {u, v}} end)

    pixels =
      for lat <- rows, lon <- columns, into: <<>> do
        case Map.fetch(values, {key(lat), key(lon)}) do
          {:ok, {u, v}} -> <<byte(u, u_range), byte(v, v_range), 0, 255>>
          :error -> <<0, 0, 0, 0>>
        end
      end

    %{
      width: length(columns),
      height: length(rows),
      bounds: Enum.map([west, south, east, north], &round6/1),
      u_range: u_range,
      v_range: v_range,
      pixels: pixels
    }
  end

  @doc "The PNG of an image from `image/1`."
  @spec png(image()) :: binary()
  def png(%{width: width, height: height, pixels: pixels}), do: PNG.encode(width, height, pixels)

  # The distinct values of one coordinate, sorted.
  defp axis(points, index) do
    points
    |> Enum.map(&elem(&1, index))
    |> Enum.sort()
    |> Enum.dedup_by(&key/1)
  end

  # The grid steps. A grid of one row or one column takes the other axis's
  # step: its pixels are square.
  defp steps([_], [_]), do: raise(ArgumentError, "a field of one point has no grid step")
  defp steps([_], [a, b | _]), do: {b - a, b - a}
  defp steps([a, b | _], [_]), do: {b - a, b - a}
  defp steps([a, b | _], [c, d | _]), do: {b - a, d - c}

  # The longitude of each column, from west to east, each placed so that the
  # west edge of its pixel is from -180 to under 180. When the columns then
  # leave a gap wider than a step (a regional field across the antimeridian),
  # the image starts after the gap and the columns before it go on east of
  # 180.
  defp columns(lons, dlon) do
    sorted = lons |> Enum.map(&column(&1, dlon)) |> Enum.sort() |> Enum.dedup_by(&key/1)
    wrapped = tl(sorted) ++ [hd(sorted) + 360]
    gaps = Enum.zip_with(wrapped, sorted, &(&1 - &2))
    {widest, index} = gaps |> Enum.with_index() |> Enum.max_by(&elem(&1, 0))

    if widest > dlon * 1.5 and index < length(sorted) - 1 do
      {before, after_gap} = Enum.split(sorted, index + 1)
      after_gap ++ Enum.map(before, &(&1 + 360))
    else
      sorted
    end
  end

  defp column(lon, dlon), do: wrap(lon - dlon / 2) + dlon / 2

  # A longitude from -180 to under 180.
  defp wrap(lon), do: lon - 360 * Float.floor((lon + 180) / 360)

  defp regular!(values, step, name) do
    regular? =
      values
      |> Enum.zip(tl(values))
      |> Enum.all?(fn {a, b} -> abs(b - a - step) < @epsilon * max(1, abs(step)) end)

    unless regular? do
      raise ArgumentError, "the #{name} of the points is not evenly spaced"
    end
  end

  # From the minimum to the maximum, rounded outwards to hundredths.
  defp range(values) do
    {min, max} = Enum.min_max(values)
    low = Float.floor(min * 100) / 100
    high = Float.ceil(max * 100) / 100
    if high > low, do: [low, high], else: [low, low + 0.01]
  end

  defp byte(value, [min, max]) do
    (value - min) |> Kernel./(max - min) |> Kernel.*(255) |> round() |> max(0) |> min(255)
  end

  defp key(coordinate), do: round(coordinate / @epsilon)

  defp round6(value), do: Float.round(value * 1.0, 6)
end
