import Config

# config/runtime.exs is executed for all environments, including
# during releases. It is executed after compilation and before the
# system starts, so it is typically used to load production configuration
# and secrets from environment variables or elsewhere. Do not define
# any compile-time configuration in here, as it won't be applied.
# The block below contains prod specific runtime configuration.

# ## Using releases
#
# If you use `mix release`, you need to explicitly enable the server
# by passing the PHX_SERVER=true when you start it:
#
#     PHX_SERVER=true bin/maplibrex_demo start
#
# Alternatively, you can use `mix phx.gen.release` to generate a `bin/server`
# script that automatically sets the env var above.
if System.get_env("PHX_SERVER") do
  config :maplibrex_demo, MaplibrexDemoWeb.Endpoint, server: true
end

if config_env() == :prod do
  # The secret key base is used to sign/encrypt cookies and other secrets.
  # A default value is used in config/dev.exs and config/test.exs but you
  # want to use a different value for prod and you most likely don't want
  # to check this value into version control, so we use an environment
  # variable instead.
  secret_key_base =
    System.get_env("SECRET_KEY_BASE") ||
      raise """
      environment variable SECRET_KEY_BASE is missing.
      You can generate one by calling: mix phx.gen.secret
      """

  # The public host name, for example maplibrex.countlinkxsolutions.com. The
  # links the app writes and the origin LiveView's WebSocket accepts are
  # made from it, so a wrong or missing one breaks every page: it is
  # required.
  host =
    System.get_env("PHX_HOST") ||
      raise """
      environment variable PHX_HOST is missing.
      Set it to the host name the demo is served at, for example maplibrex.example.com
      """

  port = String.to_integer(System.get_env("PORT") || "4000")

  config :maplibrex_demo, :dns_cluster_query, System.get_env("DNS_CLUSTER_QUERY")

  config :maplibrex_demo, MaplibrexDemoWeb.Endpoint,
    # The reverse proxy in front terminates HTTPS on port 443 and talks plain
    # HTTP to `port`: the app's links are https://host/...
    url: [host: host, port: 443, scheme: "https"],
    # LiveView's WebSocket only from the demo's own pages, by host alone:
    # the proxy decides the scheme and the port.
    check_origin: ["//" <> host],
    http: [
      # Enable IPv6 and bind on all interfaces.
      # Set it to  {0, 0, 0, 0, 0, 0, 0, 1} for local network only access.
      # See the documentation on https://hexdocs.pm/bandit/Bandit.html#t:options/0
      # for details about using IPv6 vs IPv4 and loopback vs public addresses.
      ip: {0, 0, 0, 0, 0, 0, 0, 0},
      port: port
    ],
    secret_key_base: secret_key_base

  # HTTPS is the reverse proxy's (deploy/Caddyfile): the app serves plain
  # HTTP to it, and force_ssl in config/prod.exs trusts its X-Forwarded-Proto.
end
