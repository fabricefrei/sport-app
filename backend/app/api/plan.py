from fastapi import APIRouter, BackgroundTasks, Response

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import FeelIn, FinishIn, SetIn, SwapIn
from app.services import coach_ai
from app.services import plan as svc
from app.services import training

router = APIRouter(tags=["plan"])


@router.get("/plan/week")
def get_week(db: DbDep, user: CurrentUser, offset: int = 0):
    return svc.week_view(db, user, offset)


@router.get("/sessions/{slug}")
def get_session(slug: str, db: DbDep, user: CurrentUser):
    return svc.session_view(db, user, slug)


@router.get("/sessions/{slug}/result")
def get_session_result(slug: str, db: DbDep, user: CurrentUser):
    return svc.result_view(db, user, slug)


@router.get("/workouts/{slug}")
def get_workout(slug: str, db: DbDep, user: CurrentUser):
    return svc.workout_view(db, user, slug)


@router.get("/sessions/{slug}/log")
def get_session_log(slug: str, db: DbDep, user: CurrentUser):
    return training.log_view(db, user, slug)


@router.post("/sessions/{slug}/sets")
def log_set(slug: str, body: SetIn, db: DbDep, user: CurrentUser):
    return training.log_set(db, user, slug, body.exercise, body.set, body.weight, body.reps)


@router.delete("/sessions/{slug}/sets/{exercise}/{set_number}")
def delete_set(slug: str, exercise: str, set_number: int, db: DbDep, user: CurrentUser):
    return training.delete_set(db, user, slug, exercise, set_number)


@router.post("/sessions/{slug}/swap")
def swap_exercise(slug: str, body: SwapIn, db: DbDep, user: CurrentUser):
    return training.swap(db, user, slug, body.exercise, body.name, body.missing)


@router.post("/sessions/{slug}/finish")
def finish_session(slug: str, body: FinishIn, db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    training.finish(db, user, slug, body.durationSeconds, body.feel)
    # After the response: the summary shows at once, the coach note appears once the AI is done.
    tasks.add_task(coach_ai.next_weights_in_background, user.id, slug)
    return svc.result_view(db, user, slug)


@router.put("/sessions/{slug}/feel")
def set_feel(slug: str, body: FeelIn, db: DbDep, user: CurrentUser):
    return training.set_feel(db, user, slug, body.feel)


@router.post("/sessions/{slug}/stop", status_code=204)
def stop_session(slug: str, db: DbDep, user: CurrentUser):
    training.stop(db, user, slug)
    return Response(status_code=204)
