from fastapi import APIRouter, FastAPI

from app.api import auth, health


def create_app() -> FastAPI:
    app = FastAPI(title="Sport app", docs_url="/api/docs", openapi_url="/api/openapi.json")
    api = APIRouter(prefix="/api")
    api.include_router(health.router)
    api.include_router(auth.router)
    app.include_router(api)
    return app


app = create_app()
