import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {createAnalysisService} from './lib/analysis.mjs';
import {createApiHandler,staticHeaders} from './lib/http.mjs';
const root=path.resolve(fileURLToPath(new URL('./dist/',import.meta.url)));
const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.webp':'image/webp','.svg':'image/svg+xml','.txt':'text/plain; charset=utf-8'};
const port=Number(process.env.PORT||4173);
const api=createApiHandler(createAnalysisService({getSecret:()=>process.env.ZHIHU_ACCESS_SECRET}));
const server=createServer(async(req,res)=>{
  const host=req.headers.host;
  if(!['127.0.0.1:'+port,'localhost:'+port].includes(host)){res.writeHead(403);res.end('Forbidden host');return;}
  const controller=new AbortController();
  req.on('aborted',()=>controller.abort());res.on('close',()=>{if(!res.writableEnded)controller.abort();});
  try{
    const url=new URL(req.url,'http://'+host);
    if(url.pathname.startsWith('/api/')){
      let body;let size=0;const chunks=[];
      for await(const chunk of req){size+=chunk.length;if(size>12288){res.writeHead(413,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'BODY_TOO_LARGE',message:'问题材料过长，请缩短后重试。',retryable:false}}));return;}chunks.push(chunk);}
      if(chunks.length)body=Buffer.concat(chunks);
      const headers=new Headers();for(const [k,v] of Object.entries(req.headers))if(v!==undefined)headers.set(k,Array.isArray(v)?v.join(', '):v);
      const request=new Request(url,{method:req.method,headers,body,signal:controller.signal});
      const response=await api(request);res.writeHead(response.status,Object.fromEntries(response.headers));res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    if(!['GET','HEAD'].includes(req.method)){res.writeHead(405,{Allow:'GET, HEAD'});res.end();return;}
    let name=decodeURIComponent(url.pathname);if(name==='/')name='/index.html';
    const file=path.resolve(root,'.'+name);
    if(!file.startsWith(root+path.sep)||name.startsWith('/server/')||name.includes('/.')){res.writeHead(403);res.end('Forbidden');return;}
    const data=await readFile(file);res.writeHead(200,staticHeaders(types[path.extname(file)]||'application/octet-stream','no-cache'));res.end(req.method==='HEAD'?undefined:data);
  }catch{if(!res.headersSent){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});res.end('Not found');}}
});
server.requestTimeout=120000;
server.listen(port,'127.0.0.1',()=>console.log(`Local: http://127.0.0.1:${port}`));
