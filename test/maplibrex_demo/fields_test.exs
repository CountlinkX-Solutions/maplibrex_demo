defmodule MaplibrexDemo.FieldsTest do
  use ExUnit.Case, async: true

  alias MaplibrexDemo.Fields

  # ERDDAP griddap's .csv: a line of names, a line of units, then a row per
  # grid point.
  defp csv(rows) do
    lines =
      for {lat, lon, u, v} <- rows do
        "2026-11-28T00:00:00Z,#{lat},#{lon},#{u},#{v}"
      end

    Enum.join(
      ["time,latitude,longitude,u_current,v_current", "UTC,degrees_north,degrees_east,m/s,m/s"] ++
        lines,
      "\n"
    ) <> "\n"
  end

  # The RGBA bytes of the pixel in `column` and `row` (row 0 at the top).
  defp pixel(%{width: width, pixels: pixels}, column, row) do
    :binary.part(pixels, (row * width + column) * 4, 4)
  end

  describe "parse_csv/1" do
    test "reads the time and each point; NaN is no data" do
      text = csv([{-1.5, 10.5, 0.25, -0.5}, {-1.5, 11.5, "NaN", "NaN"}])

      assert %{time: "2026-11-28T00:00:00Z", points: points} = Fields.parse_csv(text)
      assert points == [{-1.5, 10.5, 0.25, -0.5}, {-1.5, 11.5, nil, nil}]
    end

    test "refuses a table that is not latitude, longitude, u and v" do
      text = "time,longitude,latitude,u,v\nUTC,degrees_east,degrees_north,m/s,m/s\n"

      assert_raise ArgumentError, ~r/time, latitude, longitude/, fn -> Fields.parse_csv(text) end
    end
  end

  describe "image/1" do
    test "scales u to red and v to green over their ranges" do
      # u from -2 to 2, v from -1 to 3: 0 is in the middle of u's range.
      points = [{0.5, 0.5, -2.0, -1.0}, {0.5, 1.5, 2.0, 3.0}, {0.5, 2.5, 0.0, 1.0}]
      image = Fields.image(points)

      assert image.u_range == [-2.0, 2.0]
      assert image.v_range == [-1.0, 3.0]
      assert <<0, 0, 0, 255>> = pixel(image, 0, 0)
      assert <<255, 255, 0, 255>> = pixel(image, 1, 0)
      # 127.5 rounds to 128, which reads back as 0.0157 (the layer's own example).
      assert <<128, 128, 0, 255>> = pixel(image, 2, 0)
    end

    test "rounds the ranges outwards to hundredths" do
      image = Fields.image([{0.5, 0.5, -1.234, 0.001}, {0.5, 1.5, 4.561, 2.999}])

      assert image.u_range == [-1.24, 4.57]
      assert image.v_range == [0.0, 3.0]
    end

    test "widens a range whose minimum and maximum are equal" do
      image = Fields.image([{0.5, 0.5, 1.0, 0.0}, {0.5, 1.5, 1.0, 0.0}])

      assert image.u_range == [1.0, 1.01]
      assert image.v_range == [0.0, 0.01]
    end

    test "puts the northernmost row first, whatever order the rows come in" do
      # Rows from south to north, as the currents dataset gives them.
      points = [
        {-0.5, 0.5, 1.0, 1.0},
        {-0.5, 1.5, 1.0, 1.0},
        {0.5, 0.5, 2.0, 2.0},
        {0.5, 1.5, 2.0, 2.0}
      ]

      image = Fields.image(points)

      assert {image.width, image.height} == {2, 2}
      assert <<255, 255, _, _>> = pixel(image, 0, 0)
      assert <<0, 0, _, _>> = pixel(image, 0, 1)
    end

    test "gives the bounds of the outer edges of the pixels, half a step beyond the points" do
      points = for lat <- [10.0, 9.0], lon <- [20.0, 21.0, 22.0], do: {lat, lon, 1.0, 1.0}

      assert Fields.image(points).bounds == [19.5, 8.5, 22.5, 10.5]
    end

    test "marks a point without data transparent, and leaves it out of the ranges" do
      image = Fields.image([{0.5, 0.5, 1.0, 1.0}, {0.5, 1.5, nil, nil}, {0.5, 2.5, 3.0, 2.0}])

      assert <<0, 0, 0, 0>> = pixel(image, 1, 0)
      assert image.u_range == [1.0, 3.0]
      assert <<_, _, _, 255>> = pixel(image, 2, 0)
    end

    test "marks a point missing from the table transparent" do
      image = Fields.image([{0.5, 0.5, 1.0, 1.0}, {0.5, 2.5, 3.0, 2.0}, {-0.5, 1.5, 2.0, 2.0}])

      assert {image.width, image.height} == {3, 2}
      assert <<0, 0, 0, 0>> = pixel(image, 1, 0)
      assert <<0, 0, 0, 0>> = pixel(image, 0, 1)
    end

    test "a global field from 0 to 359 degrees east starts west of the antimeridian" do
      # A column every 90 degrees, from 0°E; the cell of 180°E would start at
      # 135°E and end at 225°E, so it stays east, and 270°E becomes 90°W.
      points =
        for lat <- [45.0, -45.0], lon <- [0.0, 90.0, 180.0, 270.0], do: {lat, lon, lon / 90, 0.0}

      image = Fields.image(points)

      assert image.bounds == [-135.0, -90.0, 225.0, 90.0]
      # Columns from west to east: 270°E (as -90), 0, 90, 180.
      assert <<255, _, _, _>> = pixel(image, 0, 0)
      assert <<0, _, _, _>> = pixel(image, 1, 0)
      assert <<85, _, _, _>> = pixel(image, 2, 0)
      assert <<170, _, _, _>> = pixel(image, 3, 0)
    end

    test "a field 360 degrees wide stays within the bounds the flow layer takes" do
      # One-degree columns centred on 0, 1, ... 359°E, like GFS.
      points = for lon <- 0..359, do: {0.0, lon * 1.0, lon * 1.0, 0.0}
      %{bounds: [west, _, east, _]} = image = Fields.image(points)

      assert {west, east} == {-179.5, 180.5}
      assert east - west == 360
      assert image.width == 360
      # 181°E is the first column, 180°E the last.
      assert <<byte, _, _, _>> = pixel(image, 0, 0)
      assert byte == round(181 / 359 * 255)
      assert <<last, _, _, _>> = pixel(image, 359, 0)
      assert last == round(180 / 359 * 255)
    end

    test "a regional field across the antimeridian goes on east of 180" do
      points = for lon <- [170.0, 175.0, 180.0, -175.0, -170.0], do: {0.5, lon, 1.0, 0.0}
      %{bounds: [west, _, east, _]} = image = Fields.image(points)

      assert {west, east} == {167.5, 192.5}
      assert image.width == 5
    end

    test "refuses rows whose cells go past a pole" do
      points = for lat <- [90.0, 89.0], lon <- [0.0, 1.0], do: {lat, lon, 1.0, 1.0}

      assert_raise ArgumentError, ~r/past a pole/, fn -> Fields.image(points) end
    end

    test "refuses a grid that is not evenly spaced" do
      points = for lon <- [0.0, 1.0, 3.0], do: {0.5, lon, 1.0, 1.0}

      assert_raise ArgumentError, ~r/evenly spaced/, fn -> Fields.image(points) end
    end

    test "refuses a field without data" do
      assert_raise ArgumentError, ~r/no data/, fn -> Fields.image([{0.5, 0.5, nil, nil}]) end
    end
  end

  test "png/1 encodes the image" do
    image = Fields.image([{0.5, 0.5, 1.0, 1.0}, {0.5, 1.5, 2.0, 2.0}])

    assert <<137, "PNG", 13, 10, 26, 10, _::binary>> = Fields.png(image)
  end

  # What `mix demo.fields` wrote, committed so that the demo runs offline.
  describe "the committed fields" do
    @dir Path.expand("../../priv/static/fields", __DIR__)

    setup do
      %{fields: @dir |> Path.join("fields.json") |> File.read!() |> Jason.decode!()}
    end

    test "are the wind and the currents", %{fields: fields} do
      assert fields |> Map.keys() |> Enum.sort() == ["currents", "wind"]
    end

    test "each image is a PNG of the size fields.json gives, a few tens of KB", %{fields: fields} do
      for {_id, %{"file" => file, "width" => width, "height" => height}} <- fields do
        png = File.read!(Path.join(@dir, file))

        assert <<137, "PNG", 13, 10, 26, 10, _::32, "IHDR", ^width::32, ^height::32, 8, 6,
                 _::binary>> = png

        assert byte_size(png) < 150_000, "#{file} is #{byte_size(png)} bytes"
      end
    end

    test "each covers the whole width of the world, a pixel a degree", %{fields: fields} do
      for {_id, %{"width" => width, "bounds" => [west, _, east, _]}} <- fields do
        assert {width, east - west} == {360, 360}
      end
    end

    test "each says its time, units, source, licence and attribution", %{fields: fields} do
      for {_id, field} <- fields do
        assert {:ok, _time, 0} = DateTime.from_iso8601(field["time"])
        assert field["units"] == "m/s"

        for key <- ~w(source license license_url attribution dataset dataset_url request) do
          assert is_binary(field[key]) and field[key] != "", "#{key} missing"
        end

        assert field["request"] =~ field["time"]
      end
    end
  end
end
