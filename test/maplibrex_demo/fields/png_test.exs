defmodule MaplibrexDemo.Fields.PNGTest do
  use ExUnit.Case, async: true

  alias MaplibrexDemo.Fields.PNG

  # A reference decoder for what PNG.encode/3 writes: 8-bit RGBA, not
  # interlaced, one zlib stream in IDAT chunks, a filter byte per row.
  defp decode(<<137, "PNG", 13, 10, 26, 10, chunks::binary>>) do
    chunks = read_chunks(chunks, [])
    [{"IHDR", ihdr} | _] = chunks
    {"IEND", ""} = List.last(chunks)
    <<width::32, height::32, 8, 6, 0, 0, 0>> = ihdr

    data =
      for({"IDAT", part} <- chunks, do: part)
      |> IO.iodata_to_binary()
      |> :zlib.uncompress()

    {width, height, unfilter(data, width * 4, <<0::size(width * 4 * 8)>>, [])}
  end

  defp read_chunks(<<>>, acc), do: Enum.reverse(acc)

  defp read_chunks(<<length::32, type::binary-4, rest::binary>>, acc) do
    <<data::binary-size(length), crc::32, rest::binary>> = rest
    assert crc == :erlang.crc32(type <> data), "bad CRC in #{type}"
    read_chunks(rest, [{type, data} | acc])
  end

  defp unfilter(<<>>, _stride, _previous, rows),
    do: rows |> Enum.reverse() |> IO.iodata_to_binary()

  defp unfilter(<<filter, rest::binary>>, stride, previous, rows) do
    <<line::binary-size(stride), rest::binary>> = rest
    row = unfilter_row(filter, :binary.bin_to_list(line), :binary.bin_to_list(previous))
    unfilter(rest, stride, row, [row | rows])
  end

  defp unfilter_row(filter, line, up) do
    {bytes, _} =
      line
      |> Enum.zip(up)
      |> Enum.with_index()
      |> Enum.reduce({[], %{}}, fn {{x, b}, i}, {out, done} ->
        a = Map.get(done, i - 4, 0)
        c = if i >= 4, do: Enum.at(up, i - 4), else: 0
        byte = rem(x + predict(filter, a, b, c), 256)
        {[byte | out], Map.put(done, i, byte)}
      end)

    bytes |> Enum.reverse() |> :binary.list_to_bin()
  end

  defp predict(0, _a, _b, _c), do: 0
  defp predict(1, a, _b, _c), do: a
  defp predict(2, _a, b, _c), do: b
  defp predict(3, a, b, _c), do: div(a + b, 2)

  defp predict(4, a, b, c) do
    p = a + b - c
    {pa, pb, pc} = {abs(p - a), abs(p - b), abs(p - c)}

    cond do
      pa <= pb and pa <= pc -> a
      pb <= pc -> b
      true -> c
    end
  end

  test "writes an 8-bit RGBA PNG whose pixels decode to the ones given" do
    # Smooth rows, noisy rows and empty rows, so that every filter can win.
    pixels =
      for y <- 0..6, x <- 0..9, into: <<>> do
        case rem(y, 3) do
          0 -> <<x * 20, y * 30, 0, 255>>
          1 -> <<rem(x * 97 + y * 31, 256), rem(x * 13 + 7, 256), 0, 255>>
          2 -> <<0, 0, 0, 0>>
        end
      end

    assert {10, 7, ^pixels} = decode(PNG.encode(10, 7, pixels))
  end

  test "writes one pixel" do
    assert {1, 1, <<1, 2, 3, 4>>} = decode(PNG.encode(1, 1, <<1, 2, 3, 4>>))
  end

  test "refuses pixels that do not fill the image" do
    assert_raise ArgumentError, ~r/2 by 2 RGBA pixels/, fn -> PNG.encode(2, 2, <<0, 0, 0>>) end
  end
end
