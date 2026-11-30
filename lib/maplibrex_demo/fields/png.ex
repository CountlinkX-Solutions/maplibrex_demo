defmodule MaplibrexDemo.Fields.PNG do
  @moduledoc """
  A PNG encoder for 8-bit RGBA images, with what OTP has: `:zlib` for the
  compression and `:erlang.crc32/1` for the chunk checksums.

  It writes the three chunks a decoder needs (`IHDR`, `IDAT`, `IEND`) and no
  colour space or gamma chunk, so a browser reads the bytes as they are.
  Each row is filtered with whichever of PNG's five filters leaves the
  smallest sum of differences, the usual heuristic, which compresses a
  smooth field well.
  """

  @signature <<137, "PNG", 13, 10, 26, 10>>

  @doc """
  The PNG of a `width` by `height` image whose `pixels` are its RGBA bytes,
  row by row from the top, each row from the left.
  """
  @spec encode(pos_integer(), pos_integer(), binary()) :: binary()
  def encode(width, height, pixels)
      when is_integer(width) and width > 0 and is_integer(height) and height > 0 and
             byte_size(pixels) == width * height * 4 do
    stride = width * 4
    # bit depth 8, colour type 6 (RGBA), deflate, adaptive filtering, no interlace
    header = <<width::32, height::32, 8, 6, 0, 0, 0>>

    IO.iodata_to_binary([
      @signature,
      chunk("IHDR", header),
      chunk("IDAT", compress(filter_rows(pixels, stride))),
      chunk("IEND", <<>>)
    ])
  end

  def encode(width, height, pixels) do
    raise ArgumentError,
          "expected #{inspect(width)} by #{inspect(height)} RGBA pixels, " <>
            "#{inspect(width)} * #{inspect(height)} * 4 bytes, got #{byte_size(pixels)} bytes"
  end

  defp chunk(type, data) do
    [<<byte_size(data)::32>>, type, data, <<:erlang.crc32([type, data])::32>>]
  end

  defp compress(data) do
    z = :zlib.open()

    try do
      :ok = :zlib.deflateInit(z, 9)
      compressed = :zlib.deflate(z, data, :finish)
      :ok = :zlib.deflateEnd(z)
      IO.iodata_to_binary(compressed)
    after
      :zlib.close(z)
    end
  end

  defp filter_rows(pixels, stride) do
    rows = for <<row::binary-size(stride) <- pixels>>, do: :binary.bin_to_list(row)
    above = [List.duplicate(0, stride) | rows]
    Enum.zip_with(rows, above, &best_filter/2)
  end

  # The bytes before the first pixel, and above the first row, count as 0.
  defp best_filter(row, up) do
    left = List.duplicate(0, 4) ++ row
    up_left = List.duplicate(0, 4) ++ up

    0..4
    |> Enum.map(fn filter -> [filter | filter(filter, row, left, up, up_left)] end)
    |> Enum.min_by(fn [_filter | bytes] -> Enum.reduce(bytes, 0, &(cost(&1) + &2)) end)
    |> :binary.list_to_bin()
  end

  defp filter(filter, row, left, up, up_left) do
    Enum.zip_with([row, left, up, up_left], fn [x, a, b, c] ->
      Bitwise.band(x - predict(filter, a, b, c), 255)
    end)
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

  # A filtered byte read as a signed difference.
  defp cost(byte) when byte < 128, do: byte
  defp cost(byte), do: 256 - byte
end
