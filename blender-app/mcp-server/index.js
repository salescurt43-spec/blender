// MCP stdio bridge to a locally running scene editor. It controls the prototype,
// not a native Blender process. Do not expose the underlying API publicly.
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
const base = process.env.SCENE_API || 'http://127.0.0.1:3000';
const server = new Server({name:'blender-web-session', version:'1.0.0'}, {capabilities:{tools:{}}});
server.setRequestHandler(ListToolsRequestSchema, async () => {
  const r = await fetch(`${base}/api/tools`); if (!r.ok) throw new Error('Scene server unavailable');
  return {tools:await r.json()};
});
server.setRequestHandler(CallToolRequestSchema, async ({params}) => {
  const r = await fetch(`${base}/api/tool`, {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({name:params.name,arguments:params.arguments || {}})});
  return {content:[{type:'text',text:JSON.stringify(await r.json())}],isError:!r.ok};
});
await server.connect(new StdioServerTransport());
