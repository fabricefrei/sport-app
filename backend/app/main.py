import contextlib
from collections.abc import AsyncIterator

from fastapi import APIRouter, FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.routing import Route

from app.api import accounts, activities, auth, backup, body_weight, checkins, coach, exercises, health, heart_rate, plan, profile, progress, settings, sample_plans, sports
from app.config import get_settings
from app.mcp.server import McpEndpoint
from app.services.coach_ai import AiError
from app.services.plan import NotFound
from app.services.training import Conflict


def create_app() -> FastAPI:
    mcp = McpEndpoint()

    @contextlib.asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        async with mcp.run():
            yield

    app = FastAPI(title="Sport app", docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)

    @app.exception_handler(NotFound)
    def not_found(_: Request, exc: NotFound) -> JSONResponse:
        return JSONResponse({"detail": "Not found"}, status_code=404)

    @app.exception_handler(Conflict)
    def conflict(_: Request, exc: Conflict) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=409)

    @app.exception_handler(AiError)
    def ai_error(_: Request, exc: AiError) -> JSONResponse:
        return JSONResponse({"detail": str(exc)}, status_code=exc.status)

    api = APIRouter(prefix="/api")
    for module in (health, auth, accounts, backup, profile, plan, exercises, activities, progress, coach, checkins, settings, body_weight, heart_rate, sample_plans, sports):
        api.include_router(module.router)
    app.include_router(api)
    # The MCP server ("plan with me" from an AI app): its own protocol, its own access keys.
    app.router.routes.append(Route("/mcp", endpoint=mcp))
    # Dev only: serve the static frontend from the same origin (in production Caddy does this).
    if frontend_dir := get_settings().serve_frontend_dir:
        app.mount("/", StaticFiles(directory=frontend_dir, html=True), name="frontend")
    return app


app = create_app()
