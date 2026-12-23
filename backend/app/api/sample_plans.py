from fastapi import APIRouter, HTTPException

from app.ai.planner import ToolRejected
from app.api.deps import CurrentUser, DbDep
from app.schemas.training import SamplePlanStartIn
from app.services import programs, sample_plans, training_base

router = APIRouter(prefix="/sample-plans", tags=["sample plans"])


@router.get("")
def get_sample_plans(db: DbDep, user: CurrentUser):
    """Every sample plan in one line, and the one that would complete the user's training (`fit`, or null)."""
    hint = training_base.suggestion(db, user)
    fit = None
    if hint:
        p = sample_plans.find(hint["plan"])
        fit = {"id": p["id"], "kind": p["kind"], "name": p["name"], "why": hint["why"]}
    return {"plans": sample_plans.index(), "fit": fit}


@router.get("/{plan_id}")
def get_sample_plan(plan_id: str, db: DbDep, user: CurrentUser):
    try:
        return sample_plans.view(db, user, plan_id)
    except ToolRejected as err:
        raise HTTPException(status_code=404, detail="Not found") from err


@router.post("/{plan_id}/start")
def start_sample_plan(plan_id: str, body: SamplePlanStartIn, db: DbDep, user: CurrentUser):
    """Make the plan the user's program and plan its weeks (no AI). 422 says what does not fit."""
    try:
        sample_plans.start(db, user, plan_id, body)
    except ToolRejected as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    return programs.view(db, user)
