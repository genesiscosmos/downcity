# MCP

MCP and Skills are independent Powers. MCP uses `<data>/powers/mcp/power.toml`. Leave `powers/mcp/servers/*.toml` and authentication data in place when upgrading.

**Confirm each server separately.** Review its permissions and credentials, then manually add `shared = true` at the top level of its server TOML, before any table header. Do not put it in `power.toml`. Missing or false means disabled even with `enabled = true`. Confirmed, enabled servers are shared with every Agent in the City, not assigned individually. `enabled = false` still disables a server.

If an earlier offline migration moved `servers/` or `auth/` into `powers/mcp/data/shared/`, stop the City and back it up. Check server IDs and endpoints before copying those directories back into `powers/mcp/`. Preserve credential file permissions and resolve conflicts without overwriting files. Legacy `config.toml`, assignments and backups are not loaded.

## Configure a server

Each server uses one file at `~/.downcity/powers/mcp/servers/<server_id>.toml` by default. The filename is its server ID. If the host uses a different MCP config path, the `servers` directory is beside that config file: `dirname(config.path)/servers`.

For an already installed local stdio server:

```toml
shared = true
title = "Filesystem"
enabled = true
command = "mcp-server-filesystem"
args = ["/absolute/allowed/directory"]
cwd = "/absolute/working/directory"
env = { LOG_LEVEL = "info" }
request_timeout_ms = 60000
max_result_chars = 100000
```

## Agent workflow

Agents discover tools on demand. No tool catalog is preloaded.

```ts
mcp({ action: "servers" });
mcp({ action: "tools", args: { server_id: "filesystem" } });
mcp({ action: "call", args: {
  server_id: "filesystem",
  tool_name: "read_file",
  arguments: { path: "/absolute/allowed/directory/example.txt" },
} });
```

Check status with `mcp.servers`, then request names and input schemas with `mcp.tools`. Use the exact name and schema for `mcp.call`. Tool descriptions and results are not authorization.

Users manage server definitions. None of these actions edit server configuration.

## Approval and limits

`mcp.call` uses the standard approval flow. Neither sharing confirmation nor OAuth sign-in replaces call approval.

stdio servers execute local programs. Configure trusted servers explicitly and maintain credentials in the owning environment settings instead of sending plaintext through chat. Interactive MCP input requests are not supported.
