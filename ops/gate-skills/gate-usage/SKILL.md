---
name: gate-usage
description: Use the current Gate connection for local computer or repository operations and recover safely from Gate/MCP failures; trigger for command execution, Gate health checks, connector recovery, or choosing the correct Gate tool.
---

# Gate usage

Use the current Gate as the source of truth for this computer.

1. Search and read a relevant installed skill before a complex or repeatable task.
2. Use Gate's command runner for local shell and repository work. Set an explicit working directory for repo tasks, a concise purpose, and a bounded timeout.
3. Use MCP discovery only when an MCP capability is actually needed. Refresh server state only when connection state is stale or a tool is missing.
4. Treat security denials as guardrails. Follow the remediation or choose a non-destructive alternative; do not bypass the guard.
5. Recovery is bounded: run one trivial health command such as `echo GATE_OK`; if that fails, refresh Gate/MCP state once and retry one trivial command. If it still fails, stop and report the connector failure instead of switching to another machine, host, or hidden fallback.
6. Before Git changes, inspect branch, HEAD, working tree, diff, relevant untracked files, and worktrees. Preserve unrelated changes and reuse the task worktree when one exists.
7. Treat the current Gate configuration as authoritative. Do not import or restore configuration from a different Gate unless the user explicitly asks for that migration.

Completion: the requested operation ran through the current Gate, or a concrete Gate blocker is reported without a bypass.
