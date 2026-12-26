"""Gyms (read and equipment writes), integrations and AI provider cards."""
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, HTTPException
from pydantic import BaseModel, Field

from app.api.deps import CurrentUser, DbDep
from app.schemas.ai import AiSettingsIn
from app.schemas.health import HealthListIn, HealthSessionIn
from app.schemas.training import GymEditIn, GymIn, MissingIn
from app.services import ai_settings, coach_ai, gyms, health_connect, health_export, integrations, mcp_tokens

router = APIRouter(tags=["settings"])


@router.get("/gyms")
def get_gyms(db: DbDep, user: CurrentUser):
    return gyms.gyms_view(db, user)


@router.post("/gyms")
def add_gym(body: GymIn, db: DbDep, user: CurrentUser):
    return gyms.add(db, user, body.name, body.note)


@router.put("/gyms/{gym_id}")
def change_gym(gym_id: str, body: GymEditIn, db: DbDep, user: CurrentUser):
    return gyms.change(db, user, gym_id, name=body.name, note=body.note, missing=body.missing)


@router.delete("/gyms/{gym_id}")
def remove_gym(gym_id: str, db: DbDep, user: CurrentUser):
    return gyms.remove(db, user, gym_id)


@router.get("/integrations")
def get_integrations(db: DbDep, user: CurrentUser):
    return integrations.integrations_view(db, user)


class GarminKeyIn(BaseModel):
    apiKey: str = Field(min_length=8, max_length=4096)


@router.put("/integrations/garmin")
def connect_garmin(body: GarminKeyIn, db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    try:
        integrations.connect_garmin(db, user, body.apiKey)
    except integrations.GarminKeyError as exc:
        raise HTTPException(400, str(exc)) from exc
    tasks.add_task(integrations.garmin_sync_in_background, user.id)
    return integrations.integrations_view(db, user)


@router.delete("/integrations/garmin")
def disconnect_garmin(db: DbDep, user: CurrentUser):
    integrations.disconnect_garmin(db, user)
    return integrations.integrations_view(db, user)


@router.post("/integrations/garmin/sync", status_code=202)
def sync_garmin(db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    if not integrations.garmin_connected(user):
        raise HTTPException(status_code=409, detail="Garmin is not connected. Paste your key in Settings, Connections.")
    tasks.add_task(integrations.garmin_sync_in_background, user.id)
    return {"detail": "Import started"}


# Health Connect: the Android app reads the phone's health store and sends what is new (js/components/health-sync.js).
@router.put("/integrations/health")
def connect_health(db: DbDep, user: CurrentUser):
    health_connect.connect(db, user)
    return integrations.integrations_view(db, user)


@router.delete("/integrations/health")
def disconnect_health(db: DbDep, user: CurrentUser):
    health_connect.disconnect(db, user)
    return integrations.integrations_view(db, user)


@router.post("/integrations/health/wanted")
def wanted_from_health(body: HealthListIn, db: DbDep, user: CurrentUser):
    return {"ids": health_connect.wanted(db, user, body.sessions)}


@router.post("/integrations/health/sessions")
def import_from_health(body: HealthSessionIn, db: DbDep, user: CurrentUser):
    return health_connect.import_session(db, user, body)


@router.get("/integrations/health/export")
def export_to_health(db: DbDep, user: CurrentUser):
    """What the Android app writes into Health Connect (js/components/health-export.js)."""
    return health_export.view(db, user)


class RuleIn(BaseModel):
    kind: str = Field(max_length=16)
    rule: Literal["always", "manual"]


@router.put("/integrations/health/export/rules")
def set_health_rule(body: RuleIn, db: DbDep, user: CurrentUser):
    return health_export.set_rule(db, user, body.kind, body.rule)


class ShareIn(BaseModel):
    share: bool
    rule: Literal["always", "manual"] | None = None  # for this kind of training from now on


@router.put("/integrations/health/export/{activity_id}")
def choose_for_health(activity_id: int, body: ShareIn, db: DbDep, user: CurrentUser):
    return health_export.choose(db, user, activity_id, body.share, body.rule)


class McpKeyIn(BaseModel):
    name: str = Field(default="", max_length=64)


@router.get("/mcp/keys")
def get_mcp_keys(db: DbDep, user: CurrentUser):
    return mcp_tokens.keys_view(db, user)


@router.post("/mcp/keys")
def add_mcp_key(body: McpKeyIn, db: DbDep, user: CurrentUser):
    return mcp_tokens.create(db, user, body.name)


@router.delete("/mcp/keys/{key_id}")
def remove_mcp_key(key_id: str, db: DbDep, user: CurrentUser):
    return mcp_tokens.remove(db, user, key_id)


@router.get("/ai/providers")
def get_ai_providers(db: DbDep, user: CurrentUser):
    return ai_settings.providers_view(db, user)


@router.get("/ai/settings")
def get_ai_settings(db: DbDep, user: CurrentUser):
    return ai_settings.settings_view(db, user)


@router.put("/ai/settings")
def put_ai_settings(body: AiSettingsIn, db: DbDep, user: CurrentUser):
    return ai_settings.update_settings(db, user, mode=body.mode, provider=body.provider, model=body.model,
                                       base_url=body.baseUrl)


@router.post("/ai/providers/test")
def test_ai_provider(db: DbDep, user: CurrentUser):
    return coach_ai.test_provider(db, user)


@router.put("/gyms/{gym_id}/active")
def set_active_gym(gym_id: str, db: DbDep, user: CurrentUser):
    return gyms.set_active(db, user, gym_id)


@router.post("/gyms/{gym_id}/missing")
def mark_missing(gym_id: str, body: MissingIn, db: DbDep, user: CurrentUser):
    return gyms.mark_missing(db, user, gym_id, body.item)


@router.delete("/gyms/{gym_id}/missing/{item}")
def readd_equipment(gym_id: str, item: str, db: DbDep, user: CurrentUser):
    return gyms.readd(db, user, gym_id, item)
