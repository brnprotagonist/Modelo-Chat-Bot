from environment_config import load_gateway_environment


def test_loads_first_variable_from_windows_utf8_bom(tmp_path, monkeypatch):
    config = tmp_path / "config"
    config.mkdir()
    (config / ".env").write_text("GATE_BOM_TEST=loaded\n", encoding="utf-8-sig")
    monkeypatch.delenv("MCP_CONFIG_ROOT", raising=False)
    monkeypatch.delenv("GATE_BOM_TEST", raising=False)

    assert load_gateway_environment(tmp_path)
    assert __import__("os").environ["GATE_BOM_TEST"] == "loaded"
