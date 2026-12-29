// Calls one tool of the app's MCP server, as an AI app would. A refusal is an error: the step that asked was written wrong.
const keys = new Map(); // request context -> access key

export async function callTool(request, url, name, args) {
  if (!keys.has(request)) keys.set(request, (await (await request.post(`${url}/api/mcp/keys`, { data: { name: 'Screen check' } })).json()).key);
  const answer = await request.post(`${url}/mcp`, {
    headers: { Authorization: `Bearer ${keys.get(request)}`, Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-06-18' },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  });
  const { result, error } = await answer.json();
  if (error || result.isError) throw new Error(`${name} was refused: ${error?.message ?? result.content[0].text}`);
}
