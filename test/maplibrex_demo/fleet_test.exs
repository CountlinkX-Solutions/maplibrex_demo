defmodule MaplibrexDemo.FleetTest do
  use ExUnit.Case, async: true

  alias MaplibrexDemo.Fleet

  # Metres between two [lng, lat] positions, on a sphere.
  defp metres([lng1, lat1], [lng2, lat2]) do
    rad = &(&1 * :math.pi() / 180)
    dlat = rad.(lat2 - lat1)
    dlng = rad.(lng2 - lng1)

    a =
      :math.pow(:math.sin(dlat / 2), 2) +
        :math.cos(rad.(lat1)) * :math.cos(rad.(lat2)) * :math.pow(:math.sin(dlng / 2), 2)

    2 * 6_371_000 * :math.asin(:math.sqrt(a))
  end

  # Degrees clockwise from north, from one position to another nearby.
  defp bearing([lng1, lat1], [lng2, lat2]) do
    east = (lng2 - lng1) * :math.cos(lat1 * :math.pi() / 180)
    north = lat2 - lat1
    degrees = :math.atan2(east, north) * 180 / :math.pi()
    if degrees < 0, do: degrees + 360, else: degrees
  end

  # The shortest distance, in metres, from a position to a closed loop.
  defp off_route(position, corners) do
    [first | _] = corners

    (corners ++ [first])
    |> Enum.chunk_every(2, 1, :discard)
    |> Enum.map(fn [a, b] -> off_segment(position, a, b) end)
    |> Enum.min()
  end

  defp off_segment(p, a, b) do
    {px, py} = local(p, a)
    {bx, by} = local(b, a)
    length2 = bx * bx + by * by
    t = if length2 == 0, do: 0, else: max(0, min(1, (px * bx + py * by) / length2))
    :math.sqrt(:math.pow(px - t * bx, 2) + :math.pow(py - t * by, 2))
  end

  # Metres east and north of `origin`.
  defp local([lng, lat], [lng0, lat0]) do
    {(lng - lng0) * 111_320 * :math.cos(lat0 * :math.pi() / 180), (lat - lat0) * 110_574}
  end

  describe "vehicles/1" do
    test "is a fleet of three vans and five trucks, by id" do
      vehicles = Fleet.vehicles(0)

      assert Enum.map(vehicles, & &1.id) ==
               ~w(VAN-1 VAN-2 VAN-3 TRK-1 TRK-2 TRK-3 TRK-4 TRK-5)

      assert Enum.map(Fleet.vans(0), & &1.id) == ~w(VAN-1 VAN-2 VAN-3)
      assert Enum.map(Fleet.trucks(0), & &1.id) == ~w(TRK-1 TRK-2 TRK-3 TRK-4 TRK-5)
    end

    test "depends only on the time" do
      assert Fleet.vehicles(37.5) == Fleet.vehicles(37.5)
      refute Fleet.vehicles(37.5) == Fleet.vehicles(39.5)
    end

    test "puts every vehicle within a few kilometres of the centre of Valencia" do
      for t <- [0, 2, 61, 3600], %{lng_lat: position} <- Fleet.vehicles(t) do
        assert metres(position, Fleet.centre()) < 5_000
      end
    end

    test "keeps every vehicle on its loop, lap after lap" do
      for t <- [0, 1, 2.5, 100, 777, 86_400], %{id: id, lng_lat: position} <- Fleet.vehicles(t) do
        assert off_route(position, Fleet.route(id)) < 1, "#{id} off its loop at #{t} s"
      end
    end

    test "moves each vehicle at a steady speed, vans faster than trucks" do
      speeds =
        for {now, later} <- Enum.zip(Fleet.vehicles(10), Fleet.vehicles(11)), into: %{} do
          {now.id, metres(now.lng_lat, later.lng_lat)}
        end

      for id <- ~w(VAN-1 VAN-2 VAN-3), do: assert_in_delta(speeds[id], 40, 2)
      for id <- ~w(TRK-1 TRK-2 TRK-3 TRK-4 TRK-5), do: assert_in_delta(speeds[id], 30, 2)
    end

    test "heads each vehicle the way it goes, in whole degrees" do
      for {now, soon} <- Enum.zip(Fleet.vehicles(20), Fleet.vehicles(20.5)) do
        assert now.heading in 0..359
        assert_in_delta now.heading, bearing(now.lng_lat, soon.lng_lat), 2
      end
    end

    test "starts the two vehicles of a loop half a loop apart" do
      [van | _] = Fleet.vans(0)
      truck = Enum.find(Fleet.trucks(0), &(Fleet.route(&1.id) == Fleet.route(van.id)))

      assert metres(van.lng_lat, truck.lng_lat) > 1_000
    end
  end

  describe "route/1" do
    test "is the loop a vehicle goes round, as [longitude, latitude] corners" do
      for %{id: id} <- Fleet.vehicles(0) do
        assert [[lng, lat] | _] = corners = Fleet.route(id)
        assert length(corners) >= 4
        assert is_float(lng) and is_float(lat)
      end
    end
  end
end
