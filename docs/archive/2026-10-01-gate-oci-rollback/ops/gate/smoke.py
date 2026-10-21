"""Authenticated smoke of the migrated Gate; never print credentials or tokens."""
import argparse
import asyncio
import base64
import hashlib
import json
import re
import secrets
import time
from pathlib import Path
from urllib.parse import parse_qs, urlparse

import httpx
from dotenv import dotenv_values
from fastmcp import Client


async def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="https://gate.dashblock.fun")
    parser.add_argument("--root", type=Path, default=Path.home() / "gate")
    args = parser.parse_args()
    config = dotenv_values(args.root / "config" / ".env")
    clients = json.loads((args.root / "data" / "oauth_clients.json").read_text())
    client = next(c for c in clients.values() if c.get("redirect_uris"))
    redirect = client["redirect_uris"][0]
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    async with httpx.AsyncClient(timeout=30, follow_redirects=False) as http:
        response = await http.get(args.base_url + "/mcp")
        assert response.status_code == 401, "MCP must require OAuth"
        response = await http.get(args.base_url + "/oauth/authorize", params={
            "response_type": "code", "client_id": client["client_id"],
            "redirect_uri": redirect, "code_challenge": challenge,
            "code_challenge_method": "S256", "state": "gate-migration-smoke",
        })
        assert response.status_code == 200, "OAuth login unavailable"
        pending = re.search(r'name="request"[^>]*value="([^"]+)"', response.text)
        assert pending, "OAuth login form missing"
        response = await http.post(args.base_url + "/oauth/authorize", data={
            "request": pending[1], "secret": config["OAUTH_ACCESS_SECRET"],
        })
        assert response.status_code == 302, "OAuth authorization failed"
        code = parse_qs(urlparse(response.headers["location"]).query)["code"][0]
        response = await http.post(args.base_url + "/oauth/token", data={
            "grant_type": "authorization_code", "code": code,
            "redirect_uri": redirect, "client_id": client["client_id"],
            "client_secret": client.get("client_secret") or "", "code_verifier": verifier,
        })
        assert response.status_code == 200, "OAuth token exchange failed"
        token = response.json()["access_token"]
    print("OAuth login + PKCE + token exchange: PASS; unauthenticated MCP: 401")
    async with Client(args.base_url + "/mcp", auth=token) as mcp:
        for command in ("echo GATE_OK", "pwd", "uname -a"):
            result = await mcp.call_tool("run_command", {"command": command, "timeout_seconds": 15})
            output = "\n".join(item.text for item in result.content if hasattr(item, "text"))
            print(output)
            assert not result.is_error, "MCP command failed"
            if output.startswith("{"):
                state = json.loads(output)
                deadline = time.monotonic() + 45
                while time.monotonic() < deadline:
                    if state["status"] not in ("queued", "running", "waiting"):
                        break
                    await asyncio.sleep(0.2)
                    result = await mcp.call_tool("get_command_state", {"execution_id": state["execution_id"]})
                    state = json.loads(next(item.text for item in result.content if hasattr(item, "text")))
                assert state["status"] == "success" and state["exit_code"] == 0, "Command did not succeed"
                output = "\n".join(line["text"] for line in state["lines"])
                print("OCI output:", output)
            else:
                assert "EXIT CODE: 0" in output, "Command did not succeed"
            if command == "echo GATE_OK":
                assert "GATE_OK" in output
            elif command == "pwd":
                assert "/home/ubuntu/gate" in output
            else:
                assert "Linux vnic" in output and "aarch64" in output, "Command did not run on OCI"
    print("Authenticated OCI Gate smoke: PASS")


if __name__ == "__main__":
    asyncio.run(main())
