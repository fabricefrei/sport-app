"""A conversation for the test user (no card waits for Apply, so the keyboard opens with the coach)."""
from sqlalchemy import select

from app.db import SessionLocal
from app.models import CoachMessage, User

with SessionLocal() as db:
    user = db.scalar(select(User).where(User.username == "alex"))
    for n in range(8):
        db.add(CoachMessage(user_id=user.id, role="user", text=f"Question {n + 1}: can I ride hard tomorrow?", payload=None))
        db.flush()
        db.add(CoachMessage(user_id=user.id, role="coach", text=f"Answer {n + 1}: keep it easy.\n\n" + "Two easy days help more than one more hard ride. " * 6, payload=None))
        db.flush()
    db.commit()
