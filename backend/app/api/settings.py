"""Gyms (read and equipment writes), integrations and AI provider cards."""
from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.schemas.ai import AiSettingsIn
from app.schemas.training import MissingIn
from app.services import ai_settings, coach_ai, gyms, integrations

router = APIRouter(tags=["settings"])


@router.get("/gyms")
def get_gyms(db: DbDep, user: CurrentUser):
    return gyms.gyms_view(db, user)


@router.get("/integrations")
def get_integrations(db: DbDep, user: CurrentUser):
    return integrations.integrations_view(db, user)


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
