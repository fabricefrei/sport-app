from fastapi import APIRouter, BackgroundTasks

from app.api.deps import CurrentUser, DbDep
from app.schemas.ai import CoachMessageIn
from app.services import coach as svc
from app.services import approach, coach_ai, planning

router = APIRouter(prefix="/coach", tags=["coach"])


@router.get("/extras")
def get_extras(db: DbDep, user: CurrentUser):
    return svc.extras_view(db, user)


@router.get("/view")
def get_view(db: DbDep, user: CurrentUser):
    return svc.view(db, user)


@router.get("/messages")
def get_messages(db: DbDep, user: CurrentUser):
    return coach_ai.messages_view(db, user)


def _plan_if_agreed(out: dict, db: DbDep, user: CurrentUser, tasks: BackgroundTasks) -> dict:
    """An approach was agreed: the week is planned along it in the background (poll GET /plan/job)."""
    if out.pop("planWeek", False):
        view, job_id = planning.plan_after_approach(db, user)
        if job_id is not None:
            tasks.add_task(planning.run_job, job_id)
        out["job"] = view
    return out


@router.post("/messages")
def send_message(body: CoachMessageIn, db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    return _plan_if_agreed(coach_ai.send_message(db, user, body.text.strip()), db, user, tasks)


@router.post("/approach")
def propose_approach(db: DbDep, user: CurrentUser):
    """The coach reads the goal and days and suggests a weekly structure with reasons, as a card in the chat.
    Nothing is planned until the user applies it."""
    return approach.propose(db, user)


@router.post("/proposal/confirm")
def confirm_proposal(db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    return _plan_if_agreed(coach_ai.resolve_proposal(db, user, True), db, user, tasks)


@router.post("/proposal/undo")
def undo_proposal(db: DbDep, user: CurrentUser):
    """Undo right after Apply (a week change or an own activity); 404 when there is nothing to undo."""
    return coach_ai.undo_proposal(db, user)


@router.post("/proposal/decline")
def decline_proposal(db: DbDep, user: CurrentUser):
    return coach_ai.resolve_proposal(db, user, False)
