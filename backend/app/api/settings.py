"""Gyms, integrations and AI provider cards (all read-only for now)."""
from fastapi import APIRouter

from app.api.deps import CurrentUser, DbDep
from app.services import ai_settings, gyms, integrations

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
