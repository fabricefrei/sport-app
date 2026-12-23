"""MCP server: the coach's tools for an AI app the user runs themselves ("plan with me").

Streamable HTTP at `/mcp` inside the api, on the official MCP SDK (stateless, JSON answers; the SDK serves both the
2026-07-28 protocol and apps that still open with the older handshake). A request must carry an access key the user
made in Settings (`Authorization: Bearer sport_…`); the key decides whose data the tools see.

The tools are the coach chat's tools, from `ai/tools.py`, with the same handlers (`coach_ai.chat_tools`): the same
checks, the same confirm-first proposals and the same minimised data. Nothing here may offer a tool the in-app coach
lacks."""
import contextlib
import json
import logging
from collections.abc import AsyncIterator
from typing import Any
from urllib.parse import urlsplit

import anyio
import mcp_types as types
from mcp.server import Server, ServerRequestContext
from mcp.server.streamable_http_manager import StreamableHTTPSessionManager
from mcp.server.transport_security import TransportSecuritySettings
from starlette.requests import Request
from starlette.responses import JSONResponse
from starlette.types import Receive, Scope, Send

from app.ai import planner
from app.ai.planner import ToolRejected
from app.ai.tools import ToolArgumentError, tool_defs, validate_args
from app.db import SessionLocal
from app.models import AiCall, User
from app.services import coach_ai, mcp_tokens

log = logging.getLogger(__name__)

# In a fixed order (clients cache the list). The same set the coach chat has.
TOOL_NAMES = ["get_profile", "get_intake", "get_week_plan", "get_recent_training", "search_exercises", "update_profile",
              "add_own_activity", "propose_week_plan", "propose_approach", "get_program", "propose_program", "get_progress",
              "get_sample_plans"]
READ_ONLY = {"get_profile", "get_intake", "get_week_plan", "get_recent_training", "search_exercises", "get_program", "get_progress",
             "get_sample_plans"}
USER_KEY = "sport_app_user_id"  # where the endpoint leaves the key's user for the tool handlers


def _text(text: str, is_error: bool = False) -> types.CallToolResult:
    return types.CallToolResult(content=[types.TextContent(text=text)], is_error=is_error)


def call_tool(user_id: int, name: str, arguments: dict[str, Any], client: str = "") -> tuple[str, bool]:
    """Run one tool for one user. Returns (text for the AI app, is_error). Runs in a worker thread."""
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is None:
            return "This access key no longer belongs to a user.", True
        if not coach_ai.ai_on(db, user):
            return "AI is switched off in the app (manual mode), so nothing is shared. The user can switch it on in Settings.", True
        handlers = coach_ai.chat_tools(db, user, coach_ai.pending_proposals(db, user), [], mcp=True)
        if name not in handlers:
            return f"Unknown tool {name!r}. Available: {', '.join(TOOL_NAMES)}", True
        try:
            text, is_error = json.dumps(handlers[name](validate_args(name, arguments)), default=str, ensure_ascii=False), False
        except (ToolArgumentError, ToolRejected) as e:
            text, is_error = str(e), True
        # What left the app, for the "What the coach sees" screen and the call log.
        db.add(AiCall(user_id=user.id, provider="mcp", model=(client or "AI app")[:128], purpose="mcp", tokens_in=0,
                      tokens_out=0, outcome="error" if is_error else "ok", error=coach_ai.clean(text) if is_error else None,
                      sent_summary=json.dumps({"tool": name, "answer": text}, ensure_ascii=False)))
        db.commit()
        return text, is_error


def build_server() -> Server[Any]:
    async def on_list_tools(ctx: ServerRequestContext[Any], params: types.PaginatedRequestParams | None
                            ) -> types.ListToolsResult:
        return types.ListToolsResult(tools=[
            types.Tool(name=d.name, description=d.description, input_schema=d.input_schema,
                       annotations=types.ToolAnnotations(read_only_hint=d.name in READ_ONLY, open_world_hint=False))
            for d in tool_defs(TOOL_NAMES)])

    async def on_call_tool(ctx: ServerRequestContext[Any], params: types.CallToolRequestParams) -> types.CallToolResult:
        request = ctx.request
        user_id = request.scope.get(USER_KEY) if isinstance(request, Request) else None
        if user_id is None:
            return _text("No access key came with this request.", True)
        info = (ctx.meta or {}).get(types.CLIENT_INFO_META_KEY) or {}
        client = str(info.get("name", "")) if isinstance(info, dict) else ""
        text, is_error = await anyio.to_thread.run_sync(call_tool, user_id, params.name, dict(params.arguments or {}), client)
        return _text(text, is_error)

    return Server("sport-app", version="1", title="Sport App training planner",
                  instructions=planner.load_prompt("mcp") + "\n\n" + planner.load_prompt("guidelines"), on_list_tools=on_list_tools, on_call_tool=on_call_tool)


def _refuse(status: int, message: str, headers: dict[str, str] | None = None) -> JSONResponse:
    return JSONResponse({"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": message}},
                        status_code=status, headers=headers)


def _key_user(key: str) -> int | None:
    with SessionLocal() as db:
        user = mcp_tokens.user_for(db, key)
        return user.id if user else None


class McpEndpoint:
    """ASGI endpoint for `/mcp`: checks the access key and the Origin, then hands over to the SDK's transport."""

    def __init__(self) -> None:
        self.manager: StreamableHTTPSessionManager | None = None

    @contextlib.asynccontextmanager
    async def run(self) -> AsyncIterator[None]:
        # A manager runs once, so every start of the app gets a new one.
        manager = StreamableHTTPSessionManager(
            app=build_server(), json_response=True, stateless=True,
            # Host and Origin are checked below: the app's address is the user's own (Tailscale), not known here.
            security_settings=TransportSecuritySettings(enable_dns_rebinding_protection=False))
        async with manager.run():
            self.manager = manager
            try:
                yield
            finally:
                self.manager = None

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        request = Request(scope, receive)
        if request.method != "POST":  # no server-sent stream: this server only answers requests
            await _refuse(405, "Only POST is used here.", {"Allow": "POST"})(scope, receive, send)
            return
        # A web page on another site must not reach the server through the user's browser.
        origin = request.headers.get("origin")
        hosts = {request.headers.get("host", ""), request.headers.get("x-forwarded-host", "")}
        if origin and urlsplit(origin).netloc not in hosts:
            await _refuse(403, "Requests from another website are not accepted.")(scope, receive, send)
            return
        scheme, _, key = request.headers.get("authorization", "").partition(" ")
        user_id = await anyio.to_thread.run_sync(_key_user, key.strip()) if scheme.lower() == "bearer" and key.strip() else None
        if user_id is None:
            await _refuse(401, "An access key is needed: make one in the app under Settings, Connections, and send it "
                               "as 'Authorization: Bearer <key>'.", {"WWW-Authenticate": "Bearer"})(scope, receive, send)
            return
        if self.manager is None:
            await _refuse(503, "The MCP server is starting. Try again in a moment.")(scope, receive, send)
            return
        scope[USER_KEY] = user_id
        await self.manager.handle_request(scope, receive, send)
