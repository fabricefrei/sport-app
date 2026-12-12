from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse

from app.api import activities, auth, coach, exercises, health, plan, profile, progress, settings
from app.services.plan import NotFound


def create_app() -> FastAPI:
    app = FastAPI(title="Sport app", docs_url="/api/docs", openapi_url="/api/openapi.json")

    @app.exception_handler(NotFound)
    def not_found(_: Request, exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Not found"}, status_code=404)

    api = APIRouter(prefix="/api")
    for module in (health, auth, profile, plan, exercises, activities, progress, coach, settings):
        api.include_router(module.router)
    app.include_router(api)
    return app


app = create_app()
