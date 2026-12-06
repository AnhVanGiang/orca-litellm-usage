# Changelog

## 0.1.1

- Listing images: cover and three screenshots.

## 0.1.0

First release.

- Sidebar panel and status-bar item showing spend, budget, remaining amount and reset time for LiteLLM virtual keys.
- Up to 8 connections, each a gateway URL plus its own key. Optional label that adopts the key alias.
- Import a connection from LITELLM environment variables, by variable name.
- Keys live in Orca's secret store and are read only by the plugin worker.
- Capabilities requested: `storage:own`, `secrets:own`, `settings:own`. The worker is trusted code running as the user; it makes HTTPS requests to connection hosts and reads the environment for the optional import.
