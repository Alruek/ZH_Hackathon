import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import puppeteer from 'puppeteer-core';

const root=path.resolve(import.meta.dirname,'../../../deploy/aiworks-experience');
const temporary=await mkdtemp(path.join(os.tmpdir(),'zhijian-experience-'));
const errors=[],networkCalls=[];
const types={'.html':'text/html; charset=utf-8','.css':'text/css','.js':'application/javascript','.png':'image/png','.svg':'image/svg+xml'};
const server=createServer(async(req,res)=>{
  const url=new URL(req.url,'http://localhost');
  if(url.pathname.startsWith('/api/'))networkCalls.push(url.pathname);
  const file=path.resolve(root,'.'+(url.pathname==='/'?'/index.html':decodeURIComponent(url.pathname)));
  if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
  try{const bytes=await readFile(file);res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream'});res.end(bytes);}catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+server.address().port;
const browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:process.env.CI?['--no-sandbox','--disable-setuid-sandbox']:[]});
const page=await browser.newPage();page.setDefaultTimeout(20000);page.setDefaultNavigationTimeout(30000);
page.on('pageerror',error=>errors.push(error.message));
await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
try{
  for(const [width,height] of [[300,568],[320,568],[390,844],[700,600],[768,1024],[1024,768],[1440,900]]){
    await page.setViewport({width,height});
    await page.goto(origin+'/?page=explore',{waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>document.documentElement.dataset.productReady==='true'&&window.__gravityReady!==undefined);
    const result=await page.evaluate(()=>{
      const nodes=[...document.querySelectorAll('.map-node')].map(e=>e.getBoundingClientRect());
      const overlap=(a,b)=>Math.min(a.right,b.right)>Math.max(a.left,b.left)+1&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top)+1;
      const arena=document.querySelector('#map-canvas').getBoundingClientRect(),caption=document.querySelector('.arena-caption').getBoundingClientRect(),footer=document.querySelector('.arena-foot').getBoundingClientRect();
      return {overflow:document.documentElement.scrollWidth>innerWidth+1,collisions:nodes.some((a,i)=>nodes.slice(i+1).some(b=>overlap(a,b))),chromeOverlap:nodes.some(a=>overlap(a,caption)||overlap(a,footer)),outside:nodes.some(a=>a.left<arena.left-1||a.right>arena.right+1||a.top<arena.top-1||a.bottom>arena.bottom+1)};
    });
    assert.deepEqual(result,{overflow:false,collisions:false,chromeOverlap:false,outside:false},'Map labels at '+width);
  }
  console.log('PASS map labels remain separate at seven viewport sizes');
  await page.setViewport({width:390,height:844});
  await page.goto(origin+'/?page=explore#'+new URLSearchParams({topic:'career',view:'list',condition:'需要收入'}),{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.reading-item',{visible:true});await page.click('.reading-item');await page.waitForSelector('#detail-dialog[open]',{visible:true});
  for(let i=0;i<3;i++){
    assert.ok(await page.$$eval('.condition-tags span',elements=>elements.some(e=>e.textContent==='需要收入')));
    assert.match(await page.$eval('#detail-index',e=>e.textContent),/\/ 2$/);
    await page.click('.detail-next');
  }
  await page.$eval('#detail-dialog',e=>{e.scrollTop=e.scrollHeight;});
  assert.ok(await page.$eval('#detail-close',e=>{const r=e.getBoundingClientRect(),d=e.closest('dialog').getBoundingClientRect();return r.top>=d.top&&r.bottom<=d.bottom;}),'Dossier close remains visible');
  await page.click('#detail-close');await page.waitForFunction(()=>!document.querySelector('#detail-dialog').open);
  console.log('PASS dossier navigation respects its condition and retains a close control');
  const fixture=JSON.parse((await readFile(new URL('./fixtures/map.json',import.meta.url),'utf8')).replace(/^\uFEFF/,''));
  const imported=fixture.map||fixture;imported.title='导入地图切换回归';imported.nodes[0].conditions=['唯一条件'];
  for(const node of imported.nodes.slice(1))node.conditions=['其他条件'];
  const file=path.join(temporary,'import.json');await writeFile(file,JSON.stringify(imported));
  await page.click('#import-open');await (await page.$('#map-file')).uploadFile(file);
  await page.waitForFunction(()=>document.querySelector('#topic-title').textContent==='导入地图切换回归'&&!document.querySelector('#import-dialog').open);
  assert.equal(await page.$$eval('#topic-buttons button',elements=>elements.length),5);
  await page.$$eval('#topic-buttons button',elements=>elements[1].click());
  await page.$$eval('#topic-buttons button',elements=>elements.find(e=>e.querySelector('.example-marker')?.textContent==='本地导入').click());
  assert.equal(await page.$eval('#topic-title',e=>e.textContent),imported.title);
  await page.select('#condition','唯一条件');await page.click('#list-view');await page.click('.reading-item');await page.waitForSelector('#detail-dialog[open]',{visible:true});
  assert.equal(await page.$eval('.detail-next',e=>e.disabled),true);assert.match(await page.$eval('#detail-index',e=>e.textContent),/^1 \/ 1$/);
  await page.keyboard.press('Escape');
  console.log('PASS imported maps stay selectable and a single matching viewpoint is explained');
  await page.$$eval('#topic-buttons button',elements=>elements[0].click());await page.click('#evidence-open');await page.waitForSelector('#evidence-dialog[open]',{visible:true});
  await page.$eval('#evidence-dialog',e=>{e.scrollTop=e.scrollHeight;});
  assert.ok(await page.$eval('#evidence-dialog .dialog-close',e=>{const r=e.getBoundingClientRect(),d=e.closest('dialog').getBoundingClientRect();return r.top>=d.top&&r.bottom<=d.bottom;}),'Evidence close remains visible');
  await page.click('#evidence-dialog .dialog-close');
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'no-preference'}]);
  await page.goto(origin+'/?page=explore',{waitUntil:'domcontentloaded'});
  await page.waitForSelector('.map-node',{visible:true});
  await page.click('.map-node');
  await page.$eval('a[data-nav-page="home"]',element=>element.click());
  await new Promise(resolve=>setTimeout(resolve,600));
  assert.equal(await page.evaluate(()=>document.body.dataset.page),'home');
  assert.equal(await page.$eval('#detail-dialog',e=>e.open),false,'Leaving during a transition must not reopen the old dossier');
  assert.deepEqual(errors,[]);assert.deepEqual(networkCalls,[]);
  console.log('PASS source-library exit, runtime errors and offline boundary');
}finally{
  await browser.close();server.closeIdleConnections();await new Promise(resolve=>server.close(resolve));
  assert.ok(path.dirname(path.resolve(temporary))===path.resolve(os.tmpdir())&&path.basename(temporary).startsWith('zhijian-experience-'));
  await rm(temporary,{recursive:true,force:true});
}
