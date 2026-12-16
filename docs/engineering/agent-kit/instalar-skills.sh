#!/usr/bin/env bash
# Instala, no escopo global do Claude Code, as skills que o Brian usa na Pulso.
# Todas vêm de repositórios públicos do GitHub. Rode no Git Bash (Windows) ou num shell POSIX.
set -euo pipefail

add() { npx -y skills add "$1" --skill "$2" -g -a claude-code -y; }

# Desenvolvimento (obrigatórias)
for s in coding to-pr orchestrator project-wiki create-verification-skill create-formal-verification-skill friction-review no-comments; do
  add sooskca/skills "$s"
done
for s in writing-for-agents grilling grill-me handoff improve-codebase-architecture retro; do
  add mattpocock/skills "$s"
done
add vercel-labs/skills find-skills
add vercel-labs/agent-browser agent-browser
add vercel-labs/agent-desktop agent-desktop

# Vídeos de marketing (opcionais): rode com VIDEO=1
if [ "${VIDEO:-0}" = "1" ]; then
  for s in hyperframes hyperframes-cli hyperframes-registry media-use reverse-any-video; do
    add heygen-com/hyperframes "$s"
  done
  for s in remotion-best-practices remotion-captions remotion-create remotion-render; do
    add remotion-dev/skills "$s"
  done
  add JimLiu/baoyu-skills baoyu-youtube-transcript
fi
