defmodule MaplibrexDemo.ProdConfigTest do
  # The production configuration: the public host behind a reverse proxy that
  # terminates HTTPS. config/runtime.exs reads the environment, so these tests
  # set it and cannot run alongside others.
  use ExUnit.Case, async: false

  import Plug.Conn
  import Plug.Test

  @root Path.expand("../..", __DIR__)

  @env %{
    "PHX_HOST" => "maplibrex.example.org",
    "SECRET_KEY_BASE" => String.duplicate("s", 64),
    "PORT" => "4100",
    "PHX_SERVER" => nil
  }

  setup do
    saved = Map.new(@env, fn {name, _} -> {name, System.get_env(name)} end)
    on_exit(fn -> put_env(saved) end)
    put_env(@env)
    :ok
  end

  defp put_env(env) do
    for {name, value} <- env do
      if value, do: System.put_env(name, value), else: System.delete_env(name)
    end
  end

  defp runtime_endpoint do
    @root
    |> Path.join("config/runtime.exs")
    |> Config.Reader.read!(env: :prod)
    |> get_in([:maplibrex_demo, MaplibrexDemoWeb.Endpoint])
  end

  defp prod do
    @root |> Path.join("config/prod.exs") |> Config.Reader.read!(env: :prod)
  end

  describe "runtime" do
    test "serves the host from PHX_HOST, as HTTPS on port 443" do
      assert runtime_endpoint()[:url] == [
               host: "maplibrex.example.org",
               port: 443,
               scheme: "https"
             ]
    end

    # By host alone: the proxy decides the scheme and the port, and a port
    # in the allowed origin would have to match the page's own.
    test "accepts LiveView's WebSocket only from pages of that host" do
      assert runtime_endpoint()[:check_origin] == ["//maplibrex.example.org"]
    end

    test "refuses to start without PHX_HOST" do
      System.delete_env("PHX_HOST")

      assert_raise RuntimeError, ~r/PHX_HOST is missing/, fn -> runtime_endpoint() end
    end

    test "listens on PORT, on every IPv4 and IPv6 interface" do
      assert runtime_endpoint()[:http][:ip] == {0, 0, 0, 0, 0, 0, 0, 0}
      assert runtime_endpoint()[:http][:port] == 4100
    end

    test "starts the server only when PHX_SERVER is set" do
      refute Keyword.has_key?(runtime_endpoint(), :server)

      System.put_env("PHX_SERVER", "true")
      assert runtime_endpoint()[:server] == true
    end

    test "takes the secret key base from SECRET_KEY_BASE" do
      assert runtime_endpoint()[:secret_key_base] == String.duplicate("s", 64)
    end
  end

  describe "HTTPS behind the proxy" do
    # force_ssl is read at compile time, so the test runs the Plug.SSL the
    # endpoint would run, with the options config/prod.exs gives it.
    defp ssl(conn) do
      opts =
        prod()
        |> get_in([:maplibrex_demo, MaplibrexDemoWeb.Endpoint, :force_ssl])
        |> Keyword.put(:host, "maplibrex.example.org")

      Plug.SSL.call(conn, Plug.SSL.init(opts))
    end

    test "takes a request the proxy received over HTTPS as HTTPS, and sets HSTS" do
      conn =
        conn(:get, "http://maplibrex.example.org/")
        |> put_req_header("x-forwarded-proto", "https")
        |> ssl()

      refute conn.halted
      assert conn.scheme == :https
      assert [hsts] = get_resp_header(conn, "strict-transport-security")
      assert hsts =~ "max-age="
    end

    test "redirects a plain HTTP request to HTTPS" do
      conn = conn(:get, "http://maplibrex.example.org/components") |> ssl()

      assert conn.halted
      assert conn.status == 301
      assert get_resp_header(conn, "location") == ["https://maplibrex.example.org/components"]
    end

    test "leaves the health check alone: the container asks it over plain HTTP" do
      conn = conn(:get, "http://maplibrex-demo:4000/healthz") |> ssl()

      refute conn.halted
      assert get_resp_header(conn, "strict-transport-security") == []
    end
  end

  test "logs at info level" do
    assert prod()[:logger][:level] == :info
  end
end
