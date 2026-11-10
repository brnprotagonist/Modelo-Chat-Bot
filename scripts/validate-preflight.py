#!/usr/bin/env python3
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_PARTS = {'.git', 'node_modules', 'dist', 'coverage', 'playwright-report', 'test-results'}


def fail(message: str) -> None:
    print(f"ERROR: {message}", file=sys.stderr)
    raise SystemExit(1)


def validate_json() -> None:
    for path in ROOT.rglob("*.json"):
        if SKIP_PARTS.intersection(path.parts):
            continue
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except Exception as exc:
            fail(f"invalid JSON: {path.relative_to(ROOT)}: {exc}")


def validate_markdown_links() -> None:
    pattern = re.compile(r"\[[^\]]*\]\(([^)]+)\)")
    broken: list[str] = []
    for path in ROOT.rglob("*.md"):
        if SKIP_PARTS.intersection(path.parts):
            continue
        # Skills de terceiros ficam em .claude/skills com links relativos ao repositório de origem.
        if path.relative_to(ROOT).parts[:2] == (".claude", "skills"):
            continue
        text = path.read_text(encoding="utf-8")
        for raw in pattern.findall(text):
            target = raw.strip()
            if not target or target.startswith(("#", "http://", "https://", "mailto:")):
                continue
            target = target.split("#", 1)[0]
            if not target:
                continue
            dest = (path.parent / target).resolve()
            try:
                dest.relative_to(ROOT)
            except ValueError:
                continue
            if not dest.exists():
                broken.append(f"{path.relative_to(ROOT)} -> {target}")
    if broken:
        fail("broken local Markdown links:\n" + "\n".join(broken))


def validate_secret_files() -> None:
    tracked = subprocess.check_output(
        ["git", "ls-files"], cwd=ROOT, text=True
    ).splitlines()
    forbidden = [
        path
        for path in tracked
        if Path(path).name == ".env" or (Path(path).name.startswith(".env.") and Path(path).name != ".env.example")
    ]
    if forbidden:
        fail("tracked secret environment files: " + ", ".join(forbidden))


def validate_gate() -> None:
    gate = (ROOT / "docs/PRODUCT-DEFINITION-GATE.md").read_text(encoding="utf-8")
    owner = (
        ROOT / "docs/clients/tapecaria-robinson-robinson/OWNER-VALIDATION.md"
    ).read_text(encoding="utf-8")
    if "Status: **APROVADO**" in gate and "aguardando confirmação" in owner.lower():
        fail("Product Definition Gate cannot be APROVADO while owner validation is pending")


REQUIRED_PLUGINS = {"mattpocock-skills@mattpocock", "context-mode@context-mode"}
REQUIRED_SKILLS = {"caveman", "caveman-commit", "ponytail", "ponytail-review"}


def validate_claude_skills() -> None:
    settings = json.loads((ROOT / ".claude/settings.json").read_text(encoding="utf-8"))
    enabled = {k for k, v in settings.get("enabledPlugins", {}).items() if v}
    if missing := REQUIRED_PLUGINS - enabled:
        fail("Claude plugins not enabled in .claude/settings.json: " + ", ".join(sorted(missing)))
    if missing := {s for s in REQUIRED_SKILLS if not (ROOT / ".claude/skills" / s / "SKILL.md").is_file()}:
        fail("missing Claude skills in .claude/skills: " + ", ".join(sorted(missing)))
    agents = (ROOT / "AGENTS.md").read_text(encoding="utf-8")
    if "Como trabalhamos (obrigatório)" not in agents:
        fail("AGENTS.md must keep the mandatory skills section 'Como trabalhamos (obrigatório)'")
    if missing := {s for s in REQUIRED_SKILLS if f"`{s}`" not in agents}:
        fail("AGENTS.md does not reference required skills: " + ", ".join(sorted(missing)))


def main() -> None:
    validate_json()
    validate_markdown_links()
    validate_secret_files()
    validate_gate()
    validate_claude_skills()
    print("preflight: ok")


if __name__ == "__main__":
    main()
