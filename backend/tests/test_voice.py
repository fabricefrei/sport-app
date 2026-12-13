"""Voice input for the coach: status, transcription through a fake server, refusals, manual mode."""
import httpx
import openai
import pytest

from app.ai.providers.base import ProviderError
from app.ai.providers.speech import Transcriber
from app.config import get_settings
from app.services import voice
from tests.test_ai_features import calls
from tests.test_read_endpoints import demo  # noqa: F401  (fixture)

M4A = {"Content-Type": "audio/mp4"}


class FakeTranscriber:
    name, model = "voice", "whisper-test"
    instances: list["FakeTranscriber"] = []

    def __init__(self, model, base_url, api_key=None, timeout=None):
        self.args, self.got = (model, base_url, api_key), []
        FakeTranscriber.instances.append(self)

    def transcribe(self, audio, filename, mime, language=None):
        self.got.append((audio, filename, mime, language))
        if audio == b"fail":
            raise ProviderError("The voice server could not be reached", code="connection")
        return "" if audio == b"silence" else "Heute nur 20 Minuten, bitte"


@pytest.fixture
def voice_on(monkeypatch):
    s = get_settings()
    monkeypatch.setattr(s, "voice_base_url", "http://whisper:8000/v1")
    monkeypatch.setattr(s, "voice_model", "whisper-test")
    FakeTranscriber.instances = []
    monkeypatch.setattr(voice, "Transcriber", FakeTranscriber)
    return FakeTranscriber.instances


def test_off_by_default_says_how_to_set_it_up(demo, monkeypatch):
    monkeypatch.setattr(get_settings(), "voice_base_url", "")
    st = demo.get("/api/coach/voice").json()
    assert st["available"] is False and "VOICE_BASE_URL" in st["reason"]
    r = demo.post("/api/coach/voice", content=b"abc", headers=M4A)
    assert r.status_code == 409 and "not set up" in r.json()["detail"]


def test_status_when_on_tells_where_audio_goes(demo, voice_on):
    assert demo.get("/api/coach/voice").json() == {"available": True, "model": "whisper-test", "leavesNetwork": False}


def test_transcribes_and_records_the_call_without_audio(demo, voice_on):
    before = len(calls(purpose="voice"))
    r = demo.post("/api/coach/voice?language=de", content=b"\x00audio", headers={"Content-Type": "audio/mp4;codecs=mp4a"})
    assert r.status_code == 200 and r.json() == {"text": "Heute nur 20 Minuten, bitte"}
    assert voice_on[0].got == [(b"\x00audio", "voice.m4a", "audio/mp4", "de")]
    rows = calls(purpose="voice")
    assert len(rows) == before + 1 and rows[-1].outcome == "ok" and "not stored" in rows[-1].sent_summary
    # Only text for the box: nothing is sent to the coach or stored in the conversation.
    assert all(m["text"] != "Heute nur 20 Minuten, bitte" for m in demo.get("/api/coach/messages").json())


def test_language_is_optional_and_checked(demo, voice_on):
    assert demo.post("/api/coach/voice", content=b"a", headers={"Content-Type": "audio/webm"}).status_code == 200
    assert voice_on[-1].got[0][1:] == ("voice.webm", "audio/webm", None)
    assert demo.post("/api/coach/voice?language=fr", content=b"a", headers=M4A).status_code == 409


@pytest.mark.parametrize("body,ctype,needle", [
    (b"", "audio/mp4", "empty"), (b"a", "text/plain", "cannot be read"), (b"silence", "audio/mp4", "Nothing was understood")])
def test_refusals(demo, voice_on, body, ctype, needle):
    r = demo.post("/api/coach/voice", content=body, headers={"Content-Type": ctype})
    assert r.status_code == 409 and needle in r.json()["detail"]


def test_server_failure_is_a_clear_error_and_recorded(demo, voice_on):
    r = demo.post("/api/coach/voice", content=b"fail", headers=M4A)
    assert r.status_code == 502 and "could not be reached" in r.json()["detail"]
    assert calls(purpose="voice")[-1].outcome == "error"


def test_manual_mode_makes_no_call(demo, voice_on):
    demo.put("/api/ai/settings", json={"mode": "manual"})
    assert demo.get("/api/coach/voice").json()["available"] is False
    assert demo.post("/api/coach/voice", content=b"a", headers=M4A).status_code == 409
    assert voice_on == []


def test_needs_login(client):
    assert client.post("/api/coach/voice", content=b"a", headers=M4A).status_code == 401


# ---- the adapter against a stand-in OpenAI-compatible server -------------------------------------
def test_transcriber_sends_multipart_to_audio_transcriptions():
    seen = {}

    def handler(request: httpx.Request) -> httpx.Response:
        seen["url"], seen["body"] = str(request.url), request.read()
        seen["auth"] = request.headers.get("authorization")
        return httpx.Response(200, json={"text": "  Only twenty minutes today \n"})

    client = openai.OpenAI(base_url="http://nas:9000/v1", api_key="k", http_client=httpx.Client(transport=httpx.MockTransport(handler)))
    t = Transcriber("Systran/faster-whisper-small", "http://nas:9000/v1", client=client)
    assert t.transcribe(b"AUDIO", "voice.m4a", "audio/mp4", "en") == "Only twenty minutes today"
    assert seen["url"] == "http://nas:9000/v1/audio/transcriptions" and seen["auth"] == "Bearer k"
    for part in (b'name="model"', b"Systran/faster-whisper-small", b'name="language"', b'filename="voice.m4a"', b"AUDIO"):
        assert part in seen["body"]


def test_transcriber_maps_http_errors():
    client = openai.OpenAI(base_url="http://nas:9000/v1", api_key="k", max_retries=0,
                           http_client=httpx.Client(transport=httpx.MockTransport(lambda r: httpx.Response(404, json={"error": "no"}))))
    with pytest.raises(ProviderError, match="404"):
        Transcriber("m", "http://nas:9000/v1", client=client).transcribe(b"a", "v.m4a", "audio/mp4")
