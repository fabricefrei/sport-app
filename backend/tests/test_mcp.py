"""MCP server at /mcp: access keys, both protocol generations, the coach's tools and its confirm-first rule."""
import json

import pytest

from app.mcp.server import TOOL_NAMES
from tests.test_ai_features import calls
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)

NEW = "2026-07-28"
META = {"io.modelcontextprotocol/protocolVersion": NEW,
        "io.modelcontextprotocol/clientInfo": {"name": "Test AI app", "version": "1"},
        "io.modelcontextprotocol/clientCapabilities": {}}


@pytest.fixture
def key(demo):
    r = demo.post("/api/mcp/keys", json={"name": "Claude Desktop"})
    assert r.status_code == 200, r.text
    return r.json()["key"]


def rpc(c, key, method, params=None, *, new=True, headers=None):
    """One JSON-RPC request. `new` speaks the stateless 2026-07-28 protocol, else the older one after its handshake."""
    h = {"Authorization": f"Bearer {key}", "Accept": "application/json, text/event-stream"}
    params = dict(params or {})
    if new:
        h |= {"MCP-Protocol-Version": NEW, "Mcp-Method": method}
        if method == "tools/call":
            h["Mcp-Name"] = params["name"]
        params["_meta"] = META
    else:
        h["MCP-Protocol-Version"] = "2025-06-18"
    return c.post("/mcp", headers=h | (headers or {}), json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params})


def tool(c, key, name, arguments=None, **kw):
    r = rpc(c, key, "tools/call", {"name": name, "arguments": arguments or {}}, **kw)
    assert r.status_code == 200, r.text
    result = r.json()["result"]
    text = result["content"][0]["text"]
    return (text if result["isError"] else json.loads(text)), result["isError"]


# ---- access keys -----------------------------------------------------------------------------
def test_a_key_is_shown_once_and_only_its_hash_is_kept(demo):
    assert demo.get("/api/mcp/keys").json() == []
    mcp = next(i for i in demo.get("/api/integrations").json() if i["id"] == "mcp")
    assert mcp["ok"] is False and "access key" in mcp["detail"]
    made = demo.post("/api/mcp/keys", json={"name": "  Claude Desktop "}).json()
    assert made["key"].startswith("sport_") and len(made["key"]) > 40
    assert [(k["name"], k["lastUsed"]) for k in made["keys"]] == [("Claude Desktop", "")]
    assert made["key"] not in demo.get("/api/mcp/keys").text
    from app.db import SessionLocal
    from app.models import ApiToken
    with SessionLocal() as db:
        assert made["key"] not in [t.token_hash for t in db.query(ApiToken)]
    mcp = next(i for i in demo.get("/api/integrations").json() if i["id"] == "mcp")
    assert mcp["ok"] is True and mcp["status"] == "Ready" and mcp["detail"] == "1 access key, not used yet."
    # used once: the list and the card say so
    assert tool(demo, made["key"], "get_profile")[1] is False
    assert demo.get("/api/mcp/keys").json()[0]["lastUsed"] != ""
    assert "last used" in next(i for i in demo.get("/api/integrations").json() if i["id"] == "mcp")["detail"]


def test_a_removed_key_stops_working_and_keys_are_per_user(demo, key):
    assert rpc(demo, key, "tools/list").status_code == 200
    key_id = demo.get("/api/mcp/keys").json()[0]["id"]
    demo.post("/api/auth/logout")
    assert demo.post("/api/auth/login", json={"username": "other", "password": "other-pw"}).status_code == 200
    assert demo.get("/api/mcp/keys").json() == []
    assert demo.delete(f"/api/mcp/keys/{key_id}").status_code == 404
    other_key = demo.post("/api/mcp/keys", json={}).json()
    assert other_key["keys"][0]["name"] == "AI app"
    # the other user's key reads the other user's (empty) data, never Alex's
    assert tool(demo, other_key["key"], "get_profile")[0].get("goal", "") == ""
    assert "VO2max" in json.dumps(tool(demo, key, "get_profile")[0])
    demo.post("/api/auth/logout")
    assert demo.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"}).status_code == 200
    assert demo.delete(f"/api/mcp/keys/{key_id}").json() == []
    assert rpc(demo, key, "tools/list").status_code == 401


def test_there_is_a_limit_of_ten_keys(demo):
    for i in range(10):
        assert demo.post("/api/mcp/keys", json={"name": f"k{i}"}).status_code == 200
    r = demo.post("/api/mcp/keys", json={"name": "one more"})
    assert r.status_code == 409 and "Remove one" in r.json()["detail"]


# ---- the door --------------------------------------------------------------------------------
def test_no_key_no_entry(demo, key):
    body = {"jsonrpc": "2.0", "id": 1, "method": "tools/list"}
    r = demo.post("/mcp", json=body)  # the browser session alone is not enough
    assert r.status_code == 401 and r.headers["www-authenticate"] == "Bearer" and "access key" in r.json()["error"]["message"]
    for bad in ("sport_wrong", key[:-1], "Basic " + key):
        assert demo.post("/mcp", json=body, headers={"Authorization": f"Bearer {bad}"}).status_code == 401
    assert rpc(demo, key, "tools/list", headers={"Origin": "https://evil.example"}).status_code == 403
    assert rpc(demo, key, "tools/list", headers={"Origin": "http://testserver"}).status_code == 200
    r = demo.get("/mcp", headers={"Authorization": f"Bearer {key}"})
    assert r.status_code == 405 and r.headers["allow"] == "POST"


# ---- protocol --------------------------------------------------------------------------------
def test_new_protocol_discover_list_and_call(demo, key):
    r = rpc(demo, key, "server/discover")
    assert r.status_code == 200, r.text
    found = r.json()["result"]
    assert NEW in found["supportedVersions"] and "tools" in found["capabilities"]
    assert "not medical advice" in found["instructions"] and "confirm-first" in found["instructions"]
    listed = rpc(demo, key, "tools/list").json()["result"]["tools"]
    assert [t["name"] for t in listed] == TOOL_NAMES
    by_name = {t["name"]: t for t in listed}
    assert by_name["get_profile"]["annotations"]["readOnlyHint"] is True
    assert by_name["propose_week_plan"]["annotations"]["readOnlyHint"] is False
    assert "week_start" in by_name["propose_week_plan"]["inputSchema"]["properties"]
    plan, is_error = tool(demo, key, "get_week_plan")
    assert not is_error and plan["sessions"]


def test_older_protocol_with_handshake_still_works(demo, key):
    r = rpc(demo, key, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                                      "clientInfo": {"name": "Old app", "version": "1"}}, new=False)
    assert r.status_code == 200, r.text
    assert r.json()["result"]["serverInfo"]["name"] == "sport-app" and "mcp-session-id" not in r.headers
    assert [t["name"] for t in rpc(demo, key, "tools/list", new=False).json()["result"]["tools"]] == TOOL_NAMES
    profile, is_error = tool(demo, key, "get_profile", new=False)
    assert not is_error and "VO2max" in profile["goal"]


def test_the_mcp_server_has_exactly_the_coach_chats_tools(demo):
    from app.db import SessionLocal
    from app.models import User
    from app.services import coach_ai
    with SessionLocal() as db:
        user = db.query(User).filter_by(username="alex").one()
        assert set(coach_ai.chat_tools(db, user, coach_ai.pending_proposals(db, user), [])) == set(TOOL_NAMES)


# ---- tools -----------------------------------------------------------------------------------
def test_reads_are_minimised_summaries_and_every_call_is_recorded(demo, key):
    before = len(calls(purpose="mcp"))
    training, is_error = tool(demo, key, "get_recent_training", {"days": 14})
    assert not is_error and {"sessions", "recorded_workouts", "last_logged_sets"} <= set(training)
    sent = json.dumps([tool(demo, key, "get_profile")[0], training])
    assert "Alex" not in sent and "alex" not in sent  # no name leaves the app
    found, _ = tool(demo, key, "search_exercises", {"query": "squat"})
    assert found and {"id", "name", "main_muscles", "equipment"} == set(found[0])
    rows = calls(purpose="mcp")[before:]
    assert [(r.provider, r.model, r.outcome) for r in rows] == [("mcp", "Test AI app", "ok")] * 3
    assert json.loads(rows[0].sent_summary)["tool"] == "get_recent_training"
    assert demo.get("/api/coach/view").json()["lastCall"]["purpose"] == "Request from your AI app (MCP)"


def test_wrong_arguments_and_unknown_tools_come_back_as_tool_errors(demo, key):
    text, is_error = tool(demo, key, "get_recent_training", {"days": 5000})
    assert is_error and "days" in text
    text, is_error = tool(demo, key, "adjust_today", {})  # a tool of the app, but not one the chat has
    assert is_error and "Unknown tool" in text
    assert [r.outcome for r in calls(purpose="mcp")] == ["error"]  # the unknown tool shared nothing


def test_profile_change_is_confirm_first(demo, key):
    goal = demo.get("/api/profile").json()["statement"]
    text, is_error = tool(demo, key, "update_profile", {"goal": "Ride a 200 km event in June", "confirm": True})
    assert is_error and "confirm=false" in text
    shown, is_error = tool(demo, key, "update_profile", {"goal": "Ride a 200 km event in June"})
    assert not is_error and shown["saved"] is False and shown["shown_to_user"]
    assert demo.get("/api/profile").json()["statement"] == goal  # nothing saved yet
    # the same proposal waits in the app's coach chat, where the user can apply it too
    assert demo.get("/api/coach/messages").json()[-1]["proposal"]["items"]
    saved, is_error = tool(demo, key, "update_profile", {"confirm": True})
    assert not is_error and saved == {"saved": True}
    assert demo.get("/api/profile").json()["statement"] == "Ride a 200 km event in June"


def test_a_plan_the_app_rejects_is_not_saved(demo, key):
    week = demo.get("/api/plan/week").json()
    text, is_error = tool(demo, key, "propose_week_plan", {"week_start": week["weekStart"], "days": [
        {"date": week["weekStart"], "sessions": [{"kind": "strength", "title": "Made up", "minutes": 45, "why": "x", "exercises": [
            {"exercise": "no-such-exercise", "sets": 3, "reps": 8, "why": "x"}]}]}]})
    assert is_error, text
    assert demo.get("/api/plan/week").json() == week


def test_manual_mode_shares_nothing(demo, key):
    assert demo.put("/api/ai/settings", json={"mode": "manual"}).status_code == 200
    before = len(calls())
    text, is_error = tool(demo, key, "get_profile")
    assert is_error and "manual mode" in text and "VO2max" not in text
    assert len(calls()) == before


def test_an_ai_app_reads_the_program_and_learns_its_role(demo, key):
    got, is_error = tool(demo, key, "get_program")
    assert not is_error and got["program"]["name"] == "Base and VO2max" and got["week"] == 3 and got["weeks"] == 6
    assert got["target_weights"] == {"squat": "82.5 kg × 6"} and got["program"]["workouts"]
    from app.mcp.server import build_server
    instructions = build_server().instructions or ""
    assert "adjustments, not planning from scratch" in instructions and "propose_program" in instructions
    text, is_error = tool(demo, key, "propose_program", {"confirm": True, "name": "x", "weeks": 4, "summary": "x",
                                                         "goals": [{"goal": "x"}], "split": "x", "split_reason": "x",
                                                         "progression": "x", "workouts": [
                                                             {"day": "mon", "kind": "mobility", "title": "Stretch",
                                                              "minutes": 15, "exercises": [
                                                                  {"exercise": "hipflexor", "sets": 2, "hold_seconds": 30,
                                                                   "why": "x"}]}]})
    assert is_error and "confirm=false" in text  # nothing seen, nothing saved
