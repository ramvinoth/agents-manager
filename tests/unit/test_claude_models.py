"""Gateway catalog freshness without contacting providers or reading credentials."""
import json
from types import SimpleNamespace

import pytest

from orchestrator import claude_models as models
from orchestrator.routes import capabilities as routes


@pytest.fixture(autouse=True)
def isolated(monkeypatch):
    monkeypatch.setattr(models, "_MODELS_CACHE", {})
    monkeypatch.setattr(models, "_models_local", lambda: [])


def rows(*ids):
    return [{"v": i, "label": i} for i in ids]


def test_catalog_preserves_all_families_and_deduplicates():
    ids = ["claude-new", "gpt-new", "gemini-new", "qwen-new"]
    assert models._pick_models({"data": [{"id": i} for i in ids + ids] + [None, {}, {"id": 7}]}) == rows(*ids)
    assert models._pick_models([{"id": "x", "display_name": "Friendly"}]) == [{"v": "x", "label": "Friendly"}]
    with pytest.raises(ValueError):
        models._pick_models({"error": "not a catalogue"})


def test_refresh_bypasses_unexpired_cache(monkeypatch):
    calls = []
    def fetch():
        calls.append(1)
        return rows("old") if len(calls) == 1 else rows("old", "new")
    monkeypatch.setattr(models, "_models_local", fetch)
    assert models.claude_models() == rows("old")
    assert models.claude_models() == rows("old")
    assert len(calls) == 1
    assert models.claude_models(refresh=True) == rows("old", "new")
    assert len(calls) == 2


def test_failure_retains_last_good_and_immediate_retry_recovers(monkeypatch):
    monkeypatch.setattr(models, "_models_local", lambda: rows("old"))
    models.claude_models()
    def fail():
        raise RuntimeError("secret token must not escape")
    monkeypatch.setattr(models, "_models_local", fail)
    result = models.discover_models(refresh=True)
    assert result["models"] == rows("old")
    assert result["modelsError"] and "secret" not in result["modelsError"]
    monkeypatch.setattr(models, "_models_local", lambda: rows("new"))
    assert models.discover_models(refresh=True) == {"models": rows("new"), "modelsError": ""}


def test_first_failure_is_not_cached(monkeypatch):
    monkeypatch.setattr(models, "_models_local", lambda: None)
    assert models.discover_models()["modelsError"]
    assert not models._MODELS_CACHE
    monkeypatch.setattr(models, "_models_local", lambda: rows("recovered"))
    assert models.claude_models() == rows("recovered")


def test_successful_empty_catalog_replaces_old_rows(monkeypatch):
    monkeypatch.setattr(models, "_models_local", lambda: rows("old"))
    models.claude_models()
    monkeypatch.setattr(models, "_models_local", lambda: [])
    assert models.discover_models(refresh=True) == {"models": [], "modelsError": ""}


def test_no_gateway_is_normal_fallback(monkeypatch):
    monkeypatch.undo()
    monkeypatch.setattr(models, "_MODELS_CACHE", {})
    monkeypatch.setattr(models, "_settings_endpoint", lambda path: ("", ""))
    assert models.discover_models() == {"models": [], "modelsError": ""}


def test_remote_hosts_remain_isolated_and_failures_keep_rows(monkeypatch):
    monkeypatch.setattr(models, "remote_run_python", lambda host, script: json.dumps(rows(host)))
    assert models.claude_models("a") == rows("a")
    assert models.claude_models("b") == rows("b")
    monkeypatch.setattr(models, "remote_run_python", lambda host, script: "null")
    assert models.discover_models("a", refresh=True)["models"] == rows("a")
    assert models.discover_models("b")["modelsError"] == ""


@pytest.mark.parametrize("query,refresh", [("", False), ("refresh_models=1", True), ("refresh_models=0", False)])
def test_route_parses_explicit_refresh(query, refresh):
    seen = []
    class Handler(routes.CapabilitiesMixin):
        def compute_capabilities(self, host, agent, rel, cwd, refresh_models=False):
            seen.append(refresh_models)
            return {}, None
        def send_json(self, data, status):
            assert status == 200
    Handler().serve_capabilities(query)
    assert seen == [refresh]


def test_capabilities_propagates_refresh_and_discovery_status(monkeypatch):
    monkeypatch.setattr(routes, "get_host", lambda host: SimpleNamespace(capabilities=lambda cwd: {"skills": [], "mcp": []}))
    calls = []
    def discover(host, refresh=False):
        calls.append((host, refresh))
        return {"models": rows("all-families"), "modelsError": "offline"}
    monkeypatch.setattr(models, "discover_models", discover)
    handler = routes.CapabilitiesMixin()
    caps, status = handler.compute_capabilities("local", "claude", "", refresh_models=True)
    assert status is None and caps["models"] == rows("all-families") and caps["modelsError"] == "offline"
    handler.compute_capabilities("remote", "claude", "")
    assert calls == [("local", True), ("remote", False)]
