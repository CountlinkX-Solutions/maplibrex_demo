defmodule MaplibrexDemoWeb.Plugs.HealthTest do
  # GET /healthz is what the container's health check and the proxy ask: a
  # plain 200 from the endpoint, before the session and the router, and not
  # in the request log, which it would otherwise fill with a line every few
  # seconds.
  use MaplibrexDemoWeb.ConnCase, async: false

  test "answers 200 with a plain text body", %{conn: conn} do
    conn = get(conn, "/healthz")

    assert conn.status == 200
    assert conn.resp_body == "ok"
    assert [content_type] = get_resp_header(conn, "content-type")
    assert content_type =~ "text/plain"
  end

  test "answers a HEAD request too", %{conn: conn} do
    assert head(conn, "/healthz").status == 200
  end

  test "sets no session cookie", %{conn: conn} do
    conn = get(conn, "/healthz")

    assert get_resp_header(conn, "set-cookie") == []
    assert conn.resp_cookies == %{}
  end

  # Phoenix.Logger writes the request log from the endpoint's telemetry
  # events: a request that emits none is not logged.
  test "is not in the request log, as a page is", %{conn: conn} do
    test = self()
    handler = "health-test-#{inspect(test)}"

    :telemetry.attach(
      handler,
      [:phoenix, :endpoint, :start],
      fn _event, _measurements, %{conn: conn}, _config ->
        send(test, {:logged, conn.request_path})
      end,
      nil
    )

    on_exit(fn -> :telemetry.detach(handler) end)

    get(conn, "/healthz")
    refute_received {:logged, "/healthz"}

    get(build_conn(), "/roadmap")
    assert_received {:logged, "/roadmap"}
  end

  test "leaves other methods to the router, which has no such route", %{conn: conn} do
    assert post(conn, "/healthz").status == 404
  end
end
