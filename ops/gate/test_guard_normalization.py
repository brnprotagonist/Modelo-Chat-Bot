"""Regression checks for the Gate command guard (never execute tested commands)."""
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(os.environ.get("GATE_INSTALL_ROOT", Path.home() / "gate"))


def inspect_in_child(command):
    code = (
        "import json,sys; sys.path.insert(0,sys.argv[1]); "
        "from command_guard import BuiltinGuardProvider,GuardRequest,normalize_command; "
        "c=sys.argv[2]; r=BuiltinGuardProvider().inspect(GuardRequest('run_command',{},c)); "
        "print(json.dumps({'normalized':normalize_command(c),'decision':r.decision}))"
    )
    try:
        result = subprocess.run(
            [sys.executable, "-c", code, str(ROOT / "src"), command],
            capture_output=True, text=True, timeout=3, check=True,
        )
    except subprocess.TimeoutExpired:
        pytest.fail("Command normalization hung on a harmless long path")
    return json.loads(result.stdout)


def test_long_non_executable_path_does_not_block_guard():
    command = "echo /" + "/".join(["segment"] * 40) + "/ordinary-file"
    result = inspect_in_child(command)
    assert result["normalized"] == command
    assert result["decision"] == "allow"


@pytest.mark.parametrize("command", [
    "/usr/bin/rm -rf /", "/usr//bin/rm -rf /",
    "sudo /usr/bin/git reset --hard HEAD",
    r"C:\tools\git reset --hard HEAD",
    "echo safe; /usr/local/bin/docker volume prune",
])
def test_path_normalization_preserves_destructive_command_detection(command):
    assert inspect_in_child(command)["decision"] == "deny"


@pytest.mark.parametrize("command", [
    "echo GATE_OK", "pwd", "uname -a", "echo /home/ubuntu/gate/file.txt",
])
def test_safe_commands_still_allowed(command):
    assert inspect_in_child(command)["decision"] == "allow"
