defmodule MaplibrexDemoWeb.EndpointTest do
  # The limits of LiveView's WebSocket, which every visitor of the public
  # demo holds open (see "Deploying the demo" in the README for the
  # measurements behind them).
  use ExUnit.Case, async: true

  defp websocket do
    {"/live", Phoenix.LiveView.Socket, opts} =
      List.keyfind(MaplibrexDemoWeb.Endpoint.__sockets__(), "/live", 0)

    Keyword.fetch!(opts, :websocket)
  end

  # Bandit closes the connection on a larger frame (1009, message too big).
  # The largest the browser checks send is 62 KB; without the option
  # WebSockAdapter allows 10 MB.
  test "refuses a frame larger than 256 KB" do
    assert websocket()[:max_frame_size] == 256 * 1024
  end

  # The connection process copies each join reply, the whole page, into its
  # heap to encode it, and a generational collection keeps that garbage:
  # 670 KB per open tab of a scenario. A full sweep at every collection
  # keeps it under 60 KB.
  test "collects the connection process's garbage with a full sweep" do
    assert websocket()[:fullsweep_after] == 0
  end

  test "keeps the session in connect_info" do
    assert [session: _] = websocket()[:connect_info]
  end
end
