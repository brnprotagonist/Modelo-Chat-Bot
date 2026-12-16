Sempre fale em portuguës com o usuário.

# Coding

- For any code change, follow the coding skill.
- Use context-mode for any output you would filter, search or summarize: gather
with `ctx_batch_execute`, analyze with `ctx_execute`/`ctx_execute_file`, fetch
pages with `ctx_fetch_and_index`, and print only the answer; use Read only for
files you will edit, and Bash only to change state or view a short, fixed output.
This rule overrides any harness note that suggests reading or searching through
Bash. The `ctx-route-guard` hook enforces it; when context-mode is down, prefix
the Bash command with `CTX_UNAVAILABLE=1` and say why. On Windows, the `shell`
language is Git Bash: write POSIX syntax there, use `language: "powershell"` for
PowerShell, and run commands longer than 10 minutes with `background: true`.
- For technical prose for people (reports, PR descriptions, commit messages, docs), write in pragmatic ASD-STE100: one idea per sentence, about 25 words or fewer, active voice, consistent names, facts kept separate from assumptions; keep code, identifiers, commands and quotes exact.

# Computer Use

Use `agent-desktop` to see and operate desktop apps. Before the first use, run
`agent-desktop skills get desktop` and `agent-desktop skills get platform`, and follow them.

## Worktree Cleanup

- Find what is safe to remove, confirm nothing still in use needs it, then
reclaim the disk.
- Uncommitted work waits for a decision.
