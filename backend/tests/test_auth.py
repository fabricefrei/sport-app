def test_health(client):
    r = client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "db": True}


def test_login_me_logout(client, make_user):
    username, password = make_user()
    r = client.post("/api/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200
    body = r.json()["user"]
    assert body["username"] == "alex" and body["displayName"] == "Alex" and "id" in body
    cookie = r.headers["set-cookie"].lower()
    assert "httponly" in cookie and "samesite=lax" in cookie

    assert client.get("/api/auth/me").json()["user"]["username"] == "alex"
    assert client.post("/api/auth/logout").status_code == 204
    assert client.get("/api/auth/me").status_code == 401


def test_wrong_password(client, make_user):
    make_user()
    r = client.post("/api/auth/login", json={"username": "alex", "password": "nope"})
    assert r.status_code == 401
    assert "set-cookie" not in r.headers
    assert client.post("/api/auth/login", json={"username": "x", "password": "y"}).status_code == 401


def test_me_without_cookie(client):
    assert client.get("/api/auth/me").status_code == 401


def test_expired_session_rejected(client, make_user):
    from sqlalchemy import text

    from app.db import get_engine

    make_user()
    client.post("/api/auth/login", json={"username": "alex", "password": "secret-pw"})
    with get_engine().begin() as c:
        c.execute(text("update auth_sessions set expires_at = now() - interval '1 day'"))
    assert client.get("/api/auth/me").status_code == 401


def test_login_ignores_username_case(client, make_user):
    make_user("alex", "pw-123456")
    r = client.post("/api/auth/login", json={"username": "Alex", "password": "pw-123456"})
    assert r.status_code == 200


def test_bootstrap_creates_app_user_once(client, monkeypatch):
    from app.cli import main

    monkeypatch.setenv("APP_USER", "Boot")
    monkeypatch.setenv("APP_PASSWORD", "boot-pw-1")
    monkeypatch.setenv("SEED_SAMPLE_DATA", "true")
    assert main(["bootstrap"]) == 0
    assert main(["bootstrap"]) == 0  # second start changes nothing
    assert client.post("/api/auth/login", json={"username": "boot", "password": "boot-pw-1"}).status_code == 200
    assert client.get("/api/plan/week").status_code == 200
