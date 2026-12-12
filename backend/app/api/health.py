from fastapi import APIRouter
from sqlalchemy import text

from app.api.deps import DbDep

router = APIRouter(tags=["health"])


@router.get("/health")
def health(db: DbDep):
    try:
        db.execute(text("select 1"))
        ok = True
    except Exception:
        ok = False
    return {"status": "ok" if ok else "degraded", "db": ok}
