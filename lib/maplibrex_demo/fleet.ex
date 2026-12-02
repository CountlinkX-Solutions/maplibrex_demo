defmodule MaplibrexDemo.Fleet do
  @moduledoc """
  The sample fleet of the fleet scenario: three vans and five trucks going
  round four loops around Valencia, made up for the demo, each at a steady
  speed, faster than city traffic, in straight lines between the corners of
  its loop.

  Where a vehicle is depends only on the time, in seconds from the start,
  so the fleet is the same on every visit. It stands in for whatever
  reports a real fleet's positions to the server, from an HTTP endpoint or
  a message queue; a real fleet would send positions matched to the roads.
  """

  @typedoc "A vehicle at a time: where it is and where it heads, clockwise from north."
  @type vehicle :: %{
          id: String.t(),
          kind: :van | :truck,
          lng_lat: [float()],
          heading: 0..359
        }

  @centre [-0.3763, 39.4699]

  # Metres per degree of longitude and of latitude around the centre.
  @east_metres 111_320 * :math.cos(39.4699 * :math.pi() / 180)
  @north_metres 110_574

  # The corners of each loop, in metres east and north of the centre.
  @loops %{
    north_west: [{-2600, 500}, {-2300, 1900}, {-1000, 2300}, {-400, 1300}, {-1100, 400}],
    north_east: [{500, 700}, {800, 2100}, {2300, 2300}, {2900, 1100}, {1900, 300}],
    south_east: [{-300, -600}, {1200, -400}, {2600, -1300}, {1900, -2500}, {300, -2200}],
    south_west: [{-800, -300}, {-2800, -700}, {-3000, -2000}, {-1600, -2700}, {-600, -1700}]
  }

  # Each vehicle: its id, its kind, its loop, its speed in metres per second
  # and where it starts, as a part of its loop. The two vehicles of a loop
  # start half a loop apart.
  @vehicles [
    {"VAN-1", :van, :north_west, 40, 0.0},
    {"VAN-2", :van, :north_east, 40, 0.0},
    {"VAN-3", :van, :south_east, 40, 0.0},
    {"TRK-1", :truck, :north_west, 30, 0.5},
    {"TRK-2", :truck, :north_east, 30, 0.5},
    {"TRK-3", :truck, :south_east, 30, 0.5},
    {"TRK-4", :truck, :south_west, 30, 0.0},
    {"TRK-5", :truck, :south_west, 30, 0.5}
  ]

  @doc "The centre of the fleet's area, as `[longitude, latitude]`."
  @spec centre() :: [float()]
  def centre, do: @centre

  @doc "Every vehicle, `seconds` after the start."
  @spec vehicles(number()) :: [vehicle()]
  def vehicles(seconds) when is_number(seconds) and seconds >= 0 do
    for {id, kind, loop, speed, start} <- @vehicles do
      corners = Map.fetch!(@loops, loop)
      {point, heading} = along(corners, start * perimeter(corners) + speed * seconds)

      %{id: id, kind: kind, lng_lat: lng_lat(point), heading: heading}
    end
  end

  @doc "The vans, `seconds` after the start."
  @spec vans(number()) :: [vehicle()]
  def vans(seconds), do: Enum.filter(vehicles(seconds), &(&1.kind == :van))

  @doc "The trucks, `seconds` after the start."
  @spec trucks(number()) :: [vehicle()]
  def trucks(seconds), do: Enum.filter(vehicles(seconds), &(&1.kind == :truck))

  @doc "The corners of the loop the vehicle `id` goes round, as `[longitude, latitude]`."
  @spec route(String.t()) :: [[float()]]
  def route(id) do
    {^id, _kind, loop, _speed, _start} = List.keyfind!(@vehicles, id, 0)
    Enum.map(Map.fetch!(@loops, loop), &lng_lat/1)
  end

  # Where a vehicle is after `metres` round a loop, the loop's first corner
  # its start, and its heading on the side it is on.
  defp along(corners, metres) do
    metres = :math.fmod(metres, perimeter(corners))

    Enum.reduce_while(sides(corners), metres, fn {{x1, y1}, {x2, y2}}, left ->
      side = :math.sqrt(:math.pow(x2 - x1, 2) + :math.pow(y2 - y1, 2))

      if left < side do
        f = left / side
        {:halt, {{x1 + f * (x2 - x1), y1 + f * (y2 - y1)}, heading(x2 - x1, y2 - y1)}}
      else
        {:cont, left - side}
      end
    end)
  end

  defp sides([first | _] = corners) do
    Enum.zip(corners, tl(corners) ++ [first])
  end

  defp perimeter(corners) do
    corners
    |> sides()
    |> Enum.map(fn {{x1, y1}, {x2, y2}} ->
      :math.sqrt(:math.pow(x2 - x1, 2) + :math.pow(y2 - y1, 2))
    end)
    |> Enum.sum()
  end

  # Whole degrees clockwise from north, as a marker's `rotation` takes them.
  defp heading(east, north) do
    degrees = round(:math.atan2(east, north) * 180 / :math.pi())
    rem(degrees + 360, 360)
  end

  defp lng_lat({east, north}) do
    [lng, lat] = @centre
    [Float.round(lng + east / @east_metres, 6), Float.round(lat + north / @north_metres, 6)]
  end
end
