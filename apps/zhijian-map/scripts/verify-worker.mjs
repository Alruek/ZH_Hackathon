import assert from 'node:assert/strict';
import worker from '../dist/server/index.js';
const base='https://test.example';
for(const [pathname,type] of [['/','text/html'],['/app.js','javascript'],['/assets/liu-kanshan-official.png','image/png']]){
 const r=await worker.fetch(new Request(base+pathname),{});assert.equal(r.status,200,pathname);assert.ok(r.headers.get('content-type').includes(type),pathname);assert.ok((await r.arrayBuffer()).byteLength>0);
}
const health=await worker.fetch(new Request(base+'/api/health'),{});assert.equal((await health.json()).configured,false);
const missing=await worker.fetch(new Request(base+'/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query:'学习问题'})}),{});assert.equal(missing.status,503);assert.ok(!(await missing.text()).includes('Bearer'));
assert.equal((await worker.fetch(new Request(base+'/server/index.js'),{})).status,404);
console.log('PASS Worker ESM: HTML, JS and official mascot served; missing-secret API is explicit; private bundle is not public.');
