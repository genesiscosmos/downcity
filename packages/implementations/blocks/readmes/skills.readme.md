# Skills

`skills` is independent of MCP. Its configuration is `<data>/blocks/skills/block.toml`. All Agents can search and read skills on demand without assignments. No inventory is preloaded into the system prompt.

## Migrate City skills

Review `<data>/skills/` and manually copy the skill directories you want to share into `<data>/blocks/skills/skills/`, for example `blocks/skills/skills/reports/SKILL.md`. Nothing moves automatically. Leave project and home directories unchanged.

The old `blocks/skill/config.toml` is not merged. To retain an ignore list, set `ignore = ["example"]` under `[config]` in the new `block.toml`, with `schema_version = 2` at the top level. Reload Skills to apply it.

## Search and read

`skills.list` searches metadata. `skills.lookup` reads one `SKILL.md`. The default `scope: "all"` searches City, the current local project `.agents/skills`, then `~/.agents/skills`. The first matching directory ID wins. Restrict the scope to `city`, `project`, or `home` as needed. Use the directory ID and source returned by the search.

```ts
skills({ action: "list", args: { query: "reports" } });
skills({ action: "lookup", args: { name: "reports", scope: "city" } });
```

Skill content does not grant permission. Ask before installing, editing or removing skills.
