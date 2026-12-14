from pathlib import Path


def login(client, username, password):
    return client.post("/api/auth/login", json={"username": username, "password": password})


def test_wrong_password_never_creates_an_account(client, make_user):
    make_user()
    assert login(client, "alex", "wrong-password").status_code == 401
    assert login(client, "somebody", "whatever-1").status_code == 401
    login(client, "alex", "secret-pw")
    assert [a["username"] for a in client.get("/api/accounts").json()] == ["alex"]


def test_signup_only_while_the_app_is_empty(client):
    assert client.get("/api/auth/signup").json() == {"open": True}
    r = client.post("/api/auth/signup", json={"username": " Dana ", "password": "long-enough", "displayName": "Dana"})
    assert r.status_code == 200 and r.json()["user"]["username"] == "dana"
    assert client.get("/api/auth/me").json()["user"]["displayName"] == "Dana"  # signed in right away
    assert client.get("/api/auth/signup").json() == {"open": False}
    r = client.post("/api/auth/signup", json={"username": "eve", "password": "long-enough"})
    assert r.status_code == 403 and "closed" in r.json()["detail"]


def test_signup_checks_name_and_password(client):
    assert client.post("/api/auth/signup", json={"username": "a b", "password": "long-enough"}).status_code == 400
    r = client.post("/api/auth/signup", json={"username": "dana", "password": "short"})
    assert r.status_code == 400 and "8 characters" in r.json()["detail"]
    assert client.get("/api/auth/signup").json() == {"open": True}


def test_add_and_delete_an_account(client, make_user, tmp_path, monkeypatch):
    from app.config import get_settings

    monkeypatch.setattr(get_settings(), "garmin_data_dir", str(tmp_path))
    make_user()
    assert client.post("/api/accounts", json={"username": "x", "password": "long-enough"}).status_code == 401
    login(client, "alex", "secret-pw")
    r = client.post("/api/accounts", json={"username": "Sam", "password": "long-enough", "displayName": "Sam"})
    assert r.status_code == 200
    rows = {a["username"]: a for a in r.json()}
    assert rows["alex"]["isMe"] and not rows["sam"]["isMe"]
    assert client.post("/api/accounts", json={"username": "sam", "password": "long-enough"}).status_code == 400

    sam = rows["sam"]["id"]
    (tmp_path / str(sam)).mkdir()
    (tmp_path / str(sam) / "api-key").write_text("k")
    assert client.post(f"/api/accounts/{sam}/delete", json={"password": "nope"}).status_code == 403
    me = rows["alex"]["id"]
    assert client.post(f"/api/accounts/{me}/delete", json={"password": "secret-pw"}).status_code == 400
    r = client.post(f"/api/accounts/{sam}/delete", json={"password": "secret-pw"})
    assert r.status_code == 200 and [a["username"] for a in r.json()] == ["alex"]
    assert not Path(tmp_path / str(sam)).exists()
    assert login(client, "sam", "long-enough").status_code == 401


def test_deleting_an_account_removes_its_data(client, make_user):
    from sqlalchemy import text

    from app.db import get_engine

    make_user()
    make_user("sam", "long-enough", "Sam")
    login(client, "sam", "long-enough")
    assert client.put("/api/profile", json={"statement": "Run a 10k"}).status_code == 200
    client.post("/api/auth/logout")
    login(client, "alex", "secret-pw")
    sam = next(a["id"] for a in client.get("/api/accounts").json() if a["username"] == "sam")
    assert client.post(f"/api/accounts/{sam}/delete", json={"password": "secret-pw"}).status_code == 200
    with get_engine().begin() as c:
        assert c.execute(text("select count(*) from users")).scalar() == 1
        assert c.execute(text("select count(*) from profiles where user_id = :u"), {"u": sam}).scalar() == 0
        assert c.execute(text("select count(*) from auth_sessions where user_id = :u"), {"u": sam}).scalar() == 0


def test_cli_list_and_delete_user(client, make_user, capsys):
    from app.cli import main

    make_user()
    make_user("sam", "long-enough", "Sam")
    assert main(["list-users"]) == 0
    out = capsys.readouterr().out
    assert "alex" in out and "sam" in out
    assert main(["delete-user", "nobody", "--yes"]) == 1
    assert main(["delete-user", "Sam", "--yes"]) == 0
    assert login(client, "sam", "long-enough").status_code == 401
    assert login(client, "alex", "secret-pw").status_code == 200


def test_bootstrap_adds_no_second_account(client, make_user, monkeypatch):
    from app.cli import main

    make_user()
    monkeypatch.setenv("APP_USER", "other")
    monkeypatch.setenv("APP_PASSWORD", "other-pw-1")
    assert main(["bootstrap"]) == 0
    assert login(client, "other", "other-pw-1").status_code == 401


def test_edit_own_account(client, make_user):
    make_user()
    make_user("sam", "long-enough", "Sam")
    login(client, "alex", "secret-pw")
    r = client.put("/api/accounts/me", json={"displayName": "Alexandra", "username": "Alexa"})
    assert r.status_code == 200 and r.json()["user"] == {**r.json()["user"], "username": "alexa", "displayName": "Alexandra"}
    assert client.get("/api/auth/me").json()["user"]["username"] == "alexa"
    assert client.put("/api/accounts/me", json={"username": "sam"}).status_code == 400
    assert client.put("/api/accounts/me", json={"displayName": "  "}).status_code == 400
    # the body map of the muscle pictures: male by default, female on request, nothing else
    assert client.get("/api/auth/me").json()["user"]["bodyMap"] == "male"
    assert client.put("/api/accounts/me", json={"bodyMap": "female"}).json()["user"]["bodyMap"] == "female"
    assert client.get("/api/auth/me").json()["user"]["bodyMap"] == "female"
    assert client.put("/api/accounts/me", json={"bodyMap": "other"}).status_code == 422
    client.post("/api/auth/logout")
    assert login(client, "alexa", "secret-pw").status_code == 200


def test_change_password_signs_out_other_logins(client, make_user):
    from fastapi.testclient import TestClient

    from app.main import create_app

    make_user()
    other = TestClient(create_app())
    assert login(other, "alex", "secret-pw").status_code == 200
    login(client, "alex", "secret-pw")
    body = {"currentPassword": "nope", "newPassword": "brand-new-pw"}
    assert client.post("/api/accounts/me/password", json=body).status_code == 403
    body = {"currentPassword": "secret-pw", "newPassword": "short"}
    assert client.post("/api/accounts/me/password", json=body).status_code == 400
    body = {"currentPassword": "secret-pw", "newPassword": "brand-new-pw"}
    assert client.post("/api/accounts/me/password", json=body).status_code == 204
    assert client.get("/api/auth/me").status_code == 200  # this login stays
    assert other.get("/api/auth/me").status_code == 401  # the other one is signed out
    client.post("/api/auth/logout")
    assert login(client, "alex", "secret-pw").status_code == 401
    assert login(client, "alex", "brand-new-pw").status_code == 200
