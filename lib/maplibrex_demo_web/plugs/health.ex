defmodule MaplibrexDemoWeb.Plugs.Health do
  @moduledoc """
  Answers `GET /healthz` with a plain `200 ok`, for the container's health
  check and the reverse proxy.

  It sits at the top of the endpoint, before `Plug.Telemetry`, the session
  and the router: the answer costs no session cookie, and the request log,
  which `Phoenix.Logger` writes from the endpoint's telemetry, does not get a
  line for every check. Any other request goes on down the endpoint.
  `config/prod.exs` keeps the path out of `force_ssl`, because the check
  asks over plain HTTP from inside the container.
  """
  @behaviour Plug

  import Plug.Conn

  @impl true
  def init(opts), do: opts

  @impl true
  def call(%Plug.Conn{method: method, path_info: ["healthz"]} = conn, _opts)
      when method in ["GET", "HEAD"] do
    conn
    |> put_resp_content_type("text/plain")
    |> send_resp(200, "ok")
    |> halt()
  end

  def call(conn, _opts), do: conn
end
