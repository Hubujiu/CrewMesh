// Local MCP facade for the read-only Notion REST endpoints. This source is run
// in Electron's Node mode with a per-account token in its child environment.
// https://developers.notion.com/reference/post-search
// https://developers.notion.com/reference/retrieve-a-page
// https://developers.notion.com/reference/get-block-children
export const notionReadOnlyBridge = String.raw`
const readline = require('node:readline');
const token = process.env.CREWMESH_NOTION_BRIDGE_TOKEN || '';
delete process.env.CREWMESH_NOTION_BRIDGE_TOKEN;
const tools = [
  { name:'notion_search', description:'Search titles of pages and data sources shared with this Notion integration.', inputSchema:{type:'object',properties:{query:{type:'string',maxLength:200},cursor:{type:'string',maxLength:128}},additionalProperties:false} },
  { name:'notion_get_page', description:'Read metadata and properties of one accessible Notion page.', inputSchema:{type:'object',properties:{page_id:{type:'string'}},required:['page_id'],additionalProperties:false} },
  { name:'notion_get_block_children', description:'Read one page of blocks for an accessible Notion page or block.', inputSchema:{type:'object',properties:{block_id:{type:'string'},cursor:{type:'string',maxLength:128}},required:['block_id'],additionalProperties:false} }
].map(t => ({...t,annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:true}}));
const output = value => process.stdout.write(JSON.stringify(value)+'\n');
const idValid = value => typeof value === 'string' && /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(value);
async function request(path, method, body) {
  const res = await fetch('https://api.notion.com'+path,{method,redirect:'error',signal:AbortSignal.timeout(8000),headers:{Authorization:'Bearer '+token,'Notion-Version':'2025-09-03','Content-Type':'application/json'},...(body ? {body:JSON.stringify(body)} : {})});
  if (!res.ok) { await res.body?.cancel(); throw new Error('Notion 请求失败（HTTP '+res.status+'）。请检查权限或稍后重试。'); }
  const reader = res.body?.getReader(); if (!reader) throw new Error('Notion 响应为空。');
  const chunks=[]; let size=0;
  try { while (true) { const {done,value}=await reader.read(); if(done) break; size+=value.length; if(size>512000) throw new Error('Notion 响应过大。'); chunks.push(value); } } finally { await reader.cancel().catch(()=>{}); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
async function call(name,args) {
  if (!token || !args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Notion 令牌或参数无效。');
  const cursor = args.cursor;
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor.length || cursor.length>128 || /[\u0000-\u0020\u007f]/.test(cursor))) throw new Error('分页游标无效。');
  if (name === 'notion_search') {
    if (Object.keys(args).some(k=>!['query','cursor'].includes(k)) || (args.query !== undefined && (typeof args.query !== 'string' || args.query.length>200))) throw new Error('搜索参数无效。');
    return request('/v1/search','POST',{page_size:30,...(args.query ? {query:args.query} : {}),...(cursor ? {start_cursor:cursor} : {})});
  }
  if (name === 'notion_get_page') {
    if (Object.keys(args).some(k=>k!=='page_id') || !idValid(args.page_id)) throw new Error('页面 ID 无效。');
    return request('/v1/pages/'+args.page_id,'GET');
  }
  if (name === 'notion_get_block_children') {
    if (Object.keys(args).some(k=>!['block_id','cursor'].includes(k)) || !idValid(args.block_id)) throw new Error('块 ID 无效。');
    const query = new URLSearchParams({page_size:'30',...(cursor ? {start_cursor:cursor} : {})});
    return request('/v1/blocks/'+args.block_id+'/children?'+query,'GET');
  }
  throw new Error('工具不可用。');
}
readline.createInterface({input:process.stdin,crlfDelay:Infinity}).on('line',line=>{
  if (Buffer.byteLength(line)>65536) return;
  let req; try { req=JSON.parse(line); } catch { return; }
  if (!req || typeof req !== 'object' || Array.isArray(req) || req.id === undefined) return;
  const reply = result => output({jsonrpc:'2.0',id:req.id,result});
  if (req.method === 'initialize') return reply({protocolVersion:'2025-03-26',capabilities:{tools:{}},serverInfo:{name:'crewmesh-notion-readonly',version:'1.0.0'}});
  if (req.method === 'ping') return reply({});
  if (req.method === 'tools/list') return reply({tools});
  if (req.method !== 'tools/call') return output({jsonrpc:'2.0',id:req.id,error:{code:-32601,message:'Method not found'}});
  call(req.params?.name,req.params?.arguments ?? {}).then(value=>reply({content:[{type:'text',text:JSON.stringify(value)}]})).catch(()=>reply({isError:true,content:[{type:'text',text:'Notion 读取失败，请检查连接权限、参数及网络。'}]}));
});
`
