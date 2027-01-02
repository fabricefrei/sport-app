from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, HTTPException, Query, Response

import datetime as dt

from app.api.deps import CurrentUser, DbDep
from app.schemas.training import AmountsIn, DaysOffIn, DeletePlannedIn, EveryWeekIn, MoveIn, OwnProgramIn, FeelIn, FinishIn, KeptSessionIn, PlanIn, SessionEditIn, SessionGymIn, SetIn, SwapIn, TrainingDayIn, TrainNowIn, UndoIn, WorkoutDoneIn, WorkoutEditIn
from app.services import any_day, by_hand, clock, coach_ai, delete_planned, exercises, planning, programs
from app.services import plan as svc
from app.services import training, widget

router = APIRouter(tags=["plan"])


@router.get("/plan/week")
def get_week(db: DbDep, user: CurrentUser, offset: Annotated[int, Query(ge=-520, le=520)] = 0):
    return svc.week_view(db, user, offset)


@router.post("/plan/still-fits", status_code=204)
def plan_still_fits(db: DbDep, user: CurrentUser):
    """The user looked at it: what changed in the profile needs no other plan. The hint goes for every week."""
    svc.still_fits(db, user)


@router.post("/plan/delete")
def delete_from_plan(body: DeletePlannedIn, db: DbDep, user: CurrentUser):
    """Take one planned workout, or one date of an own activity, out of the plan. `rework` also adapts the rest of the
    week, without AI. Returns {"message"}."""
    return delete_planned.delete(db, user, body.id, body.date, body.rework)


@router.post("/plan/restore", status_code=204)
def restore_to_plan(body: DeletePlannedIn, db: DbDep, user: CurrentUser):
    """Undo of /plan/delete."""
    delete_planned.restore(db, user, body.id, body.date)


@router.post("/plan/move")
def move_workout(body: MoveIn, db: DbDep, user: CurrentUser):
    """A workout on another day of its week, or every week of the program. {"message", "undo"} like the next ones."""
    return by_hand.move(db, user, body.id, body.to, body.every)


@router.post("/plan/training-day")
def set_training_day(body: TrainingDayIn, db: DbDep, user: CurrentUser):
    """A weekday to train on or not; the program's workouts of a day switched off go where the user says."""
    return by_hand.training_day(db, user, body.day, body.on, body.workouts)


@router.post("/plan/undo", status_code=204)
def undo_change(body: UndoIn, db: DbDep, user: CurrentUser):
    """Take back the last change made by /plan/move, /plan/training-day or /sessions/{id}/every-week."""
    by_hand.undo(db, user, body.id)


@router.put("/plan/amounts")
def set_amounts(body: AmountsIn, db: DbDep, user: CurrentUser):
    """Training without fixed days: how often each workout comes in that one week; the program stays."""
    return any_day.set_amounts(db, user, body.week, body.amounts)


@router.get("/plan/days-off")
def get_days_off(db: DbDep, user: CurrentUser):
    return by_hand.days_off_view(db, user)


@router.post("/plan/days-off")
def mark_days_off(body: DaysOffIn, db: DbDep, user: CurrentUser):
    """Keep these dates free and fit the training into the days left (no AI)."""
    return by_hand.mark_days_off(db, user, body.first, body.last, body.allow, body.dry)


@router.delete("/plan/days-off/{entry_id}", status_code=204)
def drop_days_off(entry_id: str, db: DbDep, user: CurrentUser):
    by_hand.drop_days_off(db, user, entry_id)


@router.post("/plan/train-now")
def train_now(body: TrainNowIn, db: DbDep, user: CurrentUser):
    """A workout today that the plan does not have. {"id", "detail"}: the screen to open."""
    return by_hand.train_now(db, user, body.copy_of, body.title, body.exercises)


@router.post("/sessions/{slug}/every-week")
def repeat_change(slug: str, db: DbDep, user: CurrentUser, body: EveryWeekIn | None = None):
    """What the user changed in this session (also an endurance one) goes into the program, or only one swap."""
    return by_hand.every_week(db, user, slug, body.exercise if body else None)


@router.get("/widget")
def get_widget(db: DbDep, user: CurrentUser):
    """The next days as the Android app's home screen widgets show them."""
    return widget.view(db, user)


@router.post("/plan/generate", status_code=202)
def generate_plan(body: PlanIn, db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    """Plan this week (from today) or next week from the program; without one the coach writes it first. Runs in
    the background: poll GET /plan/job."""
    week_start = clock.monday(clock.today()) + dt.timedelta(weeks=1 if body.week == "next" else 0)
    view, job_id = planning.start_job(db, user, week_start, body.note.strip())
    if job_id is not None:
        tasks.add_task(planning.run_job, job_id)
    return view


@router.get("/program")
def get_program(db: DbDep, user: CurrentUser):
    """The training program the weeks are filled from, for Me › Your program. {"program": null} without one."""
    return programs.view(db, user)


@router.get("/program/draft")
def get_program_draft(db: DbDep, user: CurrentUser):
    """The active program as the editor needs it (raw numbers, exercise names). {"program": null} without one."""
    return programs.draft_view(db, user)


@router.put("/program")
def put_program(body: OwnProgramIn, db: DbDep, user: CurrentUser):
    """Save a program the user wrote themselves and plan its weeks (no AI). 422 lists what is wrong."""
    from app.ai.planner import ToolRejected

    try:
        programs.save_own(db, user, body)
    except ToolRejected as err:
        raise HTTPException(status_code=422, detail=str(err)) from err
    return programs.view(db, user)


@router.get("/plan/job")
def get_plan_job(db: DbDep, user: CurrentUser):
    return planning.job_view(db, user) or {"id": 0, "status": "none", "message": "", "weekStart": ""}


@router.get("/sessions/{slug}")
def get_session(slug: str, db: DbDep, user: CurrentUser):
    return svc.session_view(db, user, slug)


@router.put("/sessions/{slug}/plan")
def edit_session(slug: str, body: SessionEditIn, db: DbDep, user: CurrentUser):
    """Change a gym or stretching session before it starts: exercises, sets, reps, seconds, weights."""
    return training.edit_session(db, user, slug, body.exercises, minutes=body.minutes)


@router.get("/sessions/{slug}/result")
def get_session_result(slug: str, db: DbDep, user: CurrentUser):
    return svc.result_view(db, user, slug)


@router.get("/workouts/{slug}")
def get_workout(slug: str, db: DbDep, user: CurrentUser):
    return svc.workout_view(db, user, slug)


@router.put("/workouts/{slug}/plan")
def edit_workout(slug: str, body: WorkoutEditIn, db: DbDep, user: CurrentUser):
    """Change an endurance workout before it is done: its steps (warm-up, intervals, cool-down)."""
    return training.edit_workout(db, user, slug, body.steps)


@router.post("/workouts/{slug}/done")
def workout_done(slug: str, body: WorkoutDoneIn, db: DbDep, user: CurrentUser):
    """Mark an endurance or stretching session as done by hand (no watch recording)."""
    training.workout_done(db, user, slug, body.minutes, body.distanceKm, body.avgHr, body.feel, body.doneSecondsAgo,
                          intervals=[{"at": i.at, "s": i.seconds} for i in body.intervals])
    return {"ok": True, "status": "done"}


@router.delete("/workouts/{slug}/done")
def workout_undo(slug: str, db: DbDep, user: CurrentUser):
    training.workout_undo(db, user, slug)
    return {"ok": True, "status": "planned"}


@router.get("/sessions/{slug}/log")
def get_session_log(slug: str, db: DbDep, user: CurrentUser):
    return training.log_view(db, user, slug)


@router.post("/sessions/{slug}/sets")
def log_set(slug: str, body: SetIn, db: DbDep, user: CurrentUser):
    return training.log_set(db, user, slug, body.exercise, body.set, body.weight, body.reps)


@router.delete("/sessions/{slug}/sets/{exercise}/{set_number}")
def delete_set(slug: str, exercise: str, set_number: int, db: DbDep, user: CurrentUser):
    return training.delete_set(db, user, slug, exercise, set_number)


@router.get("/sessions/{slug}/swaps/{exercise}")
def get_swaps(slug: str, exercise: str, db: DbDep, user: CurrentUser):
    return exercises.swaps(db, user, slug, exercise)


@router.post("/sessions/{slug}/swap")
def swap_exercise(slug: str, body: SwapIn, db: DbDep, user: CurrentUser):
    return training.swap(db, user, slug, body.exercise, body.name, body.missing)


@router.put("/sessions/{slug}/gym")
def set_session_gym(slug: str, body: SessionGymIn, db: DbDep, user: CurrentUser):
    return training.set_gym(db, user, slug, body.gym)


@router.post("/sessions/{slug}/finish")
def finish_session(slug: str, body: FinishIn, db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    # The phone sends a Finish again when it did not hear the answer: no second call to the coach for that.
    again = training.is_finished(db, user, slug)
    training.finish(db, user, slug, body.durationSeconds, body.feel, body.endedSecondsAgo)
    if not again:
        # After the response: the summary shows at once, the coach note appears once the AI is done.
        tasks.add_task(coach_ai.next_weights_in_background, user.id, slug)
    return svc.result_view(db, user, slug)


@router.post("/sessions/{slug}/corrected", status_code=204)
def session_corrected(slug: str, db: DbDep, user: CurrentUser, tasks: BackgroundTasks):
    """The user corrected sets or exercises of a finished gym session and is through with it: later weights follow."""
    if training.corrected(db, user, slug):
        tasks.add_task(coach_ai.next_weights_in_background, user.id, slug)


@router.put("/sessions/{slug}/feel")
def set_feel(slug: str, body: FeelIn, db: DbDep, user: CurrentUser):
    return training.set_feel(db, user, slug, body.feel)


@router.post("/sessions/{slug}/keep", status_code=204)
def keep_session(slug: str, body: KeptSessionIn, db: DbDep, user: CurrentUser):
    """Trained without a connection, and the plan changed here meanwhile: the session is there again as it was done."""
    training.keep(db, user, slug, body)
    return Response(status_code=204)


@router.post("/sessions/{slug}/stop", status_code=204)
def stop_session(slug: str, db: DbDep, user: CurrentUser):
    training.stop(db, user, slug)
    return Response(status_code=204)
