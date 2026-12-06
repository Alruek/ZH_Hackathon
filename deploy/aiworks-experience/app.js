import {layoutMapLabels, prepareUtilityDialogs} from './map-layout.js';
import {examples} from './data.js';
import {viewpointThemes} from './viewpoint-theme.js';
import {apiConfigured, apiFetch, unconfiguredMessage} from './api-client.js';
import {initProduct, productState, routeTo, updateProductRecord, markRecordsChanged} from './product.js';
const $=selector=>document.querySelector(selector);
const el=(tag,cls,text)=>{const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;};
const colors=viewpointThemes.map(theme=>theme.color);
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
prepareUtilityDialogs();
let custom=[],historyMaps=[],savedMaps=[],saved=[],topic=examples[0],selected=topic.nodes[0].id,condition='all',view='map',scene,paused=reduced.matches,portalBusy=false,returnFocus=null,toastTimer;

const text=(value,max=1500)=>typeof value==='string'?value.slice(0,max):'';
function safeZhihuUrl(value){try{const url=new URL(value);return url.protocol==='https:'&&(url.hostname==='zhihu.com'||url.hostname.endsWith('.zhihu.com'))?url.href:null;}catch{return null;}}
function safeLegacyUrl(value){try{const url=new URL(value);return ['https:','http:'].includes(url.protocol)?url.href:null;}catch{return null;}}
function normalizeMap(raw,{imported=false,preserveId=false,realtime=false}={}){
  if(realtime&&raw?.sample===true)throw Error('分析服务没有返回真实材料地图，请重试。');
  const required=['title','description','central','consensus','category'];
  for(const key of required)if(typeof raw?.[key]!=='string'||!raw[key].trim()||raw[key].length>3000)throw Error(`缺少有效的 ${key} 文本字段。`);
  if(!Array.isArray(raw.nodes)||raw.nodes.length!==4)throw Error('当前地图需要恰好四个观点节点。');
  const ids=new Set();
  const nodes=raw.nodes.map(n=>{
    for(const key of ['id','category','title','summary','tradeoff','evidence'])if(typeof n?.[key]!=='string'||!n[key].trim()||n[key].length>3000)throw Error(`观点缺少有效的 ${key} 字段。`);
    if(n.id.length>160)throw Error('观点 id 过长。');if(ids.has(n.id))throw Error('观点 id 不能重复。');ids.add(n.id);
    if(!Array.isArray(n.conditions)||!n.conditions.length||n.conditions.length>6||!n.conditions.every(c=>typeof c==='string'&&c.trim()&&c.length<=80))throw Error('每个观点需要 1—6 个有效条件。');
    if(n.url&&!safeLegacyUrl(n.url))throw Error('来源仅支持 HTTP 或 HTTPS 链接。');
    return {id:text(n.id,160),category:text(n.category,120),title:text(n.title,300),summary:text(n.summary),conditions:n.conditions.map(c=>text(c,80)),tradeoff:text(n.tradeoff),evidence:text(n.evidence),sourceIds:Array.isArray(n.sourceIds)?[...new Set(n.sourceIds.filter(id=>typeof id==='string'))].slice(0,12):[],verification:n.verification==='source-backed'?'source-backed':'needs-review',url:raw.sample||imported?safeLegacyUrl(n.url):null};
  });
  if(raw.sources!==undefined&&!Array.isArray(raw.sources))throw Error('sources 必须是来源数组。');
  const sourceIds=new Set(),sources=[];
  for(const s of (raw.sources||[]).slice(0,30)){
    if(!s||typeof s.id!=='string'||s.id.length>160||sourceIds.has(s.id))continue;
    const url=safeZhihuUrl(s.url);if(!url){if(imported)throw Error('来源库仅支持 HTTPS 知乎原文链接。');continue;}
    sourceIds.add(s.id);sources.push({id:text(s.id,160),title:text(s.title,350)||'知乎原始材料',url,author:text(s.author,120)||'作者信息未提供',type:text(s.type,50),excerpt:text(s.excerpt,440),publishedAt:typeof s.publishedAt==='number'||typeof s.publishedAt==='string'?s.publishedAt:null,votes:Number.isFinite(s.votes)?s.votes:undefined});
  }
  if(realtime&&(!sources.length||nodes.some(node=>!node.sourceIds.length||node.sourceIds.some(id=>!sourceIds.has(id)))))throw Error('分析结果缺少完整的知乎依据，请重试。');
  return {id:imported&&!preserveId?'import-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,10)):text(raw.id,160)||'analysis-'+Date.now().toString(36),title:text(raw.title,300),short:text(raw.short,120)||text(raw.title,80),description:text(raw.description),central:text(raw.central,300),category:text(raw.category,120),consensus:text(raw.consensus),sample:raw.sample===true,precomputed:!realtime&&raw.precomputed===true,origin:imported?'imported':raw.sample?'sample':'live',nodes,sources,generatedAt:typeof raw.generatedAt==='string'?raw.generatedAt:null,query:typeof raw.query==='string'?Array.from(raw.query).slice(0,160).join(''):'',context:typeof raw.context==='string'?Array.from(raw.context).slice(0,800).join(''):'',analysisMode:text(raw.analysisMode,80),limitations:Array.isArray(raw.limitations)?raw.limitations.filter(v=>typeof v==='string').map(v=>text(v,600)).slice(0,12):text(raw.limitations,2000),requestId:text(raw.requestId,160)};
}
let dossierGeneration=0;
const allTopics=()=>[...new Map([...examples,...custom].map(t=>[t.id,t])).values()];
const visibleNodes=()=>topic.nodes.filter(n=>condition==='all'||n.conditions.includes(condition));
function notify(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3200);}
function foxMessage(message){$('#fox-message').textContent=message;}
function rememberAnalysis(map){custom=[map,...custom.filter(t=>t.id!==map.id)].slice(0,20);markRecordsChanged();}
function writeHash(){const params=new URLSearchParams({topic:topic.id,view,condition,node:selected});history.replaceState(null,'','#'+params.toString());}
function prettyDate(value){if(value===null||value===undefined||value==='')return '';const date=new Date(typeof value==='number'?(value<1e12?value*1000:value):value);return Number.isNaN(date.getTime())?'':date.toLocaleString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});}
function modeLabel(t){if(t.sample)return '交互推演示例';if(t.origin==='imported')return '本地导入';if(t.precomputed)return '预生成的知乎材料归纳（非实时）';return t.analysisMode==='sources-only'?'本次材料整理（未完成模型归纳）':'本次知乎材料分析';}
function renderTopics(){const box=$('#topic-buttons');box.replaceChildren();for(const t of allTopics()){const b=el('button');b.type='button';b.setAttribute('aria-pressed',String(t.id===topic.id));const shape=el('span','topic-shape');shape.dataset.topic=t.id;shape.setAttribute('aria-hidden','true');b.append(shape,el('span','',t.short),el('small','example-marker',t.origin==='imported'?'本地导入':t.sample?'推演示例':t.precomputed?'预生成材料':'本次分析'));b.onclick=()=>{cancelAnalysis();loadTopic(t);};box.append(b);}}
function updateSaved(){}
function renderHistory(){}
function limitationsText(t){return Array.isArray(t.limitations)?t.limitations.join('；'):t.limitations||'';}
function loadTopic(t,{sync=true}={}){
  interruptDossier();if(t.sample||t.origin==='imported')updateProductRecord(null);
  topic=t;selected=t.nodes[0].id;condition='all';
  $('#condition').replaceChildren(new Option('全部条件','all'));for(const c of new Set(t.nodes.flatMap(n=>n.conditions)))$('#condition').append(new Option(c,c));
  $('#topic-title').textContent=t.title;$('#topic-category').textContent=t.category;$('#topic-description').textContent=t.description;$('#central-question').textContent=t.central;$('#consensus-text').textContent=t.consensus;
  $('#data-label').textContent=t.sample?'推演示例':t.origin==='imported'?'导入地图':t.precomputed?'预生成材料':'本次分析';
  $('#data-note').textContent=t.sample?'当前是交互推演示例，尚未关联真实来源，不代表真实知乎用户观点。':t.origin==='imported'?'当前地图由本地文件导入，来源与归纳均需核对。':t.precomputed?'这是知乎开放接口预生成的真实材料示例，非实时分析。观点、前提与共同点为模型整理结果，请按生成时间与原文核对。':'本次分析根据知乎检索材料生成。观点、前提与共同点为模型整理结果，请结合生成时间和知乎原文核对；地图仅保留在当前页面，导出后可留存。';
  $('#map-disclosure').hidden=t.analysisMode!=='sources-only';$('#map-disclosure').textContent=t.analysisMode==='sources-only'?'模型归纳未完成。当前仅整理检索材料，不能视为已验证结论。':'';
  $('#analysis-record').hidden=!!t.sample;$('#analysis-mode').textContent=modeLabel(t);$('#analysis-time').textContent=prettyDate(t.generatedAt)?'生成于 '+prettyDate(t.generatedAt):'';$('#analysis-limitations').textContent=limitationsText(t);
  renderTopics();renderNodes();renderDetail();updateSaved();renderEvidenceLibrary();scene?.setTopic(t.id);scene?.setFilter([0,1,2,3]);
  foxMessage(t.sample?'先看依据，再下结论。':t.analysisMode==='sources-only'?'材料已找到，暂未完成模型归纳。':'观点已整理，记得回到知乎原文核对。');if(sync)writeHash();
}
function renderNodes(){const nodes=$('#nodes'),list=$('#reading-list');nodes.replaceChildren();list.replaceChildren();const matching=visibleNodes();topic.nodes.forEach((n,i)=>{const b=el('button','map-node');const theme=viewpointThemes[i];b.dataset.position=i;b.dataset.viewpoint=theme.id;b.style.setProperty('--node-color',theme.color);b.style.setProperty('--node-label-color',theme.labelColor);b.type='button';b.classList.toggle('is-filtered',!matching.includes(n));b.setAttribute('aria-pressed',String(n.id===selected));b.setAttribute('aria-label','打开观点卷宗：'+n.title+'，适用条件：'+n.conditions.join('、'));const category=el('span','node-category'),categoryLabel=el('span','node-category-label',n.category),icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');const path=document.createElementNS(icon.namespaceURI,'path');path.setAttribute('d','M6 18 18 6M6 6h12v12');icon.append(path);category.append(categoryLabel,icon);b.append(category,el('strong','',n.title),el('span','node-condition',n.conditions.join(' / ')));b.onclick=e=>selectNode(n.id,{open:true,target:e.currentTarget});nodes.append(b);if(matching.includes(n)){const row=el('button','reading-item');row.dataset.position=i;row.style.setProperty('--node-color',theme.color);row.style.setProperty('--node-label-color',theme.labelColor);row.append(el('strong','',n.title),el('span','',n.summary));row.onclick=e=>selectNode(n.id,{open:true,target:e.currentTarget});list.append(row);}});$('#map-hint').textContent=condition==='all'?'拖动装置旋转，点击观点进入卷宗。':`与“${condition}”相关的观点已突出。`;scene?.setFilter(topic.nodes.flatMap((n,i)=>matching.includes(n)?[i]:[]));positionLabels();}
function uniqueSources(t=topic){return [...new Map((t.sources||[]).filter(s=>safeZhihuUrl(s.url)).map(s=>[s.url,s])).values()];}
function sourcesFor(node){const ids=new Set(node.sourceIds||[]);return [...new Map((topic.sources||[]).filter(source=>ids.has(source.id)&&safeZhihuUrl(source.url)).map(source=>[source.url,source])).values()];}
function sourceCard(source){const card=el('article','source-card');card.append(el('span','source-author',source.author||'作者信息未提供'),el('h5','source-title',source.title));const meta=[];const date=prettyDate(source.publishedAt);if(date)meta.push('发布或更新 '+date);if(source.type)meta.push(source.type==='Answer'?'知乎回答':source.type==='Article'?'知乎文章':source.type);if(meta.length)card.append(el('p','source-meta',meta.join(' / ')));card.append(el('p','source-excerpt',source.excerpt||'接口未返回摘要，请直接查看知乎原文。'),el('p','source-excerpt-label','检索摘要，不是回答全文'));const link=el('a','source-link','打开知乎原文');link.href=safeZhihuUrl(source.url);link.target='_blank';link.rel='noopener noreferrer';card.append(link);return card;}
function renderEvidenceLibrary(){const box=$('#evidence-list'),sources=uniqueSources();$('#source-count').textContent=sources.length;box.replaceChildren();if(!sources.length){box.append(el('p','empty-state',topic.sample?'这是一张交互推演示例，尚未关联真实来源。可切换到“自学编程”真实材料示例查看知乎原文链接。':'这张地图没有可用的知乎来源链接，相关归纳需要补充核验。'));return;}for(const source of sources)box.append(sourceCard(source));}
function renderDetail(){const n=topic.nodes.find(n=>n.id===selected)||topic.nodes[0],i=topic.nodes.indexOf(n);const eligible=visibleNodes(),eligibleIndex=eligible.findIndex(item=>item.id===n.id);$('#detail-index').textContent=eligibleIndex>=0?`${eligibleIndex+1} / ${eligible.length}`:`${i+1} / ${topic.nodes.length}`;$('#art-category').textContent=n.category;const theme=viewpointThemes[i];$('#detail-art').dataset.viewpoint=theme.id;$('#detail-art').style.setProperty('--art-color',theme.color);$('#detail-art').style.setProperty('--art-ink',theme.ink);$('#detail-mascot').src=theme.mascotSrc;const box=$('#detail-content');box.replaceChildren();const title=el('h3','detail-title',n.title);title.id='detail-title';title.tabIndex=-1;box.append(title,el('p','detail-summary',n.summary));const conditions=el('section','note-section');conditions.append(el('h4','','在哪些条件下成立'));const tags=el('div','condition-tags');n.conditions.forEach(c=>tags.append(el('span','',c)));conditions.append(tags);const tradeoff=el('section','note-section');tradeoff.append(el('h4','','需要接受的取舍'),el('p','',n.tradeoff));const source=el('section','source-note'),linked=sourcesFor(n),missing=(n.sourceIds||[]).some(id=>!(topic.sources||[]).some(s=>s.id===id));let label=topic.sample?'交互示例，待补充真实来源':linked.length&&!missing?'关联原始材料，归纳待核对':'待核验：尚无完整的原始材料关联';if(topic.origin==='imported')label='本地导入：来源与归纳未经核验';if(topic.analysisMode==='sources-only')label='原始材料整理：未完成模型归纳';source.append(el('span','verification-label',label),el('p','',n.evidence));if(!topic.sample)source.append(el('p','source-reading-note','以下摘要来自检索接口，不是原文全文。关联材料不代表作者完全支持这里的归纳。'));for(const item of linked)source.append(sourceCard(item));if(!linked.length&&n.url&&(topic.sample||topic.origin==='imported')){const href=safeLegacyUrl(n.url);if(href){const a=el('a','source-link','查看提供的来源（未经核验）');a.href=href;a.target='_blank';a.rel='noopener noreferrer';source.append(a);}}if(!topic.sample&&!linked.length)source.append(el('p','unverified-note','这条观点暂缺可点击的知乎原始依据，请勿将其当作已证实结论。'));const next=el('button','quiet detail-next',eligible.length===1&&eligibleIndex>=0?'当前条件下仅此观点':'换一个角度看');next.disabled=eligible.length<2&&eligibleIndex>=0;next.onclick=()=>{const nextNode=eligible[(eligibleIndex+1)%eligible.length];if(!nextNode)return;selected=nextNode.id;renderDetail();renderNodes();scene?.select(topic.nodes.findIndex(item=>item.id===selected));writeHash();$('#detail-dialog').scrollTop=0;$('#detail-title').focus({preventScroll:true});};box.append(conditions,tradeoff,source,next);}
function selectNode(id,{open=false,target=null}={}){if(open&&portalBusy)return;const origin=target?.getBoundingClientRect();selected=id;const i=topic.nodes.findIndex(n=>n.id===id);scene?.select(i);renderNodes();renderDetail();writeHash();if(open)openDossier(origin,i);}
function interruptDossier(){
  dossierGeneration++;
  const wipe=$('#portal-wipe');
  for(const animation of wipe.getAnimations?.()||[])animation.cancel();
  wipe.hidden=true;
  if($('#detail-dialog').open)$('#detail-dialog').close();
}
async function openDossier(target,index){
  if(portalBusy||$('#detail-dialog').open)return;
  portalBusy=true;
  const generation=++dossierGeneration;
  returnFocus={id:selected};
  const wipe=$('#portal-wipe');
  const rect=target||{left:innerWidth/2,top:innerHeight/2,width:80,height:80};
  const sx=Math.max(.06,rect.width/innerWidth),sy=Math.max(.05,rect.height/innerHeight);
  const tx=rect.left+rect.width/2-innerWidth/2,ty=rect.top+rect.height/2-innerHeight/2;
  wipe.style.background=colors[index];
  try{
    if(!reduced.matches&&typeof wipe.animate==='function'){
      wipe.hidden=false;
      await wipe.animate([{transform:`translate(${tx}px,${ty}px) scale(${sx},${sy}) rotate(-3deg)`,borderRadius:'24px'},{transform:'translate(0,0) scale(1,1) rotate(0deg)',borderRadius:'0px'}],{duration:430,easing:'cubic-bezier(.7,0,.2,1)',fill:'forwards'}).finished;
    }
    if(generation!==dossierGeneration||productState.page!=='explore')return;
    $('#detail-dialog').showModal();
    $('#detail-dialog').scrollTop=0;
    $('#detail-title').focus({preventScroll:true});
    scene?.pause(true);
  }catch(error){if(error.name!=='AbortError')throw error;}
  finally{
    for(const animation of wipe.getAnimations?.()||[])animation.cancel();
    wipe.hidden=true;
    portalBusy=false;
  }
}
function closeDossier(){$('#detail-dialog').close();}
$('#detail-close').onclick=closeDossier;
$('#detail-dialog').addEventListener('close',()=>{scene?.pause(paused||view!=='map'||productState.page!=='explore');const b=$(`.map-node[data-position="${topic.nodes.findIndex(n=>n.id===returnFocus?.id)}"]`);const row=$(`.reading-item[data-position="${topic.nodes.findIndex(n=>n.id===returnFocus?.id)}"]`);(view==='map'?b:row)?.focus({preventScroll:true});});
function setView(next){view=next;$('#map-canvas').hidden=next!=='map';$('#reading-list').hidden=next!=='list';$('#map-view').setAttribute('aria-pressed',String(next==='map'));$('#list-view').setAttribute('aria-pressed',String(next==='list'));scene?.pause(paused||next!=='map');writeHash();if(next==='map')requestAnimationFrame(positionLabels);}
function positionLabels(){if(view==='map'&&productState.page==='explore')layoutMapLabels($('#map-canvas'),scene?.getPositions());}

let labelFrame=0;function trackLabels(){labelFrame=0;if(document.hidden||productState.page!=='explore')return;if(view==='map'&&!$('#detail-dialog').open)positionLabels();labelFrame=requestAnimationFrame(trackLabels);}function wakeLabels(){if(!labelFrame&&!document.hidden&&productState.page==='explore')labelFrame=requestAnimationFrame(trackLabels);}document.addEventListener('product:route',()=>{cancelAnimationFrame(labelFrame);labelFrame=0;wakeLabels();});document.addEventListener('visibilitychange',()=>{cancelAnimationFrame(labelFrame);labelFrame=0;wakeLabels();});

function download(content,extension,type){const url=URL.createObjectURL(new Blob([content],{type})),a=el('a');a.href=url;a.download=`知见地图-${topic.id}.${extension}`;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function exportJson(){download(JSON.stringify(topic,null,2),'json','application/json;charset=utf-8');}
function exportNotes(){const lines=[`# ${topic.title}`,'',`分析方式：${modeLabel(topic)}`,`生成时间：${prettyDate(topic.generatedAt)||'未记录'}`,topic.sample?'交互演示，不代表真实知乎用户观点。':'归纳需要与原文核对；检索摘要不是全文。','',topic.description];if(topic.context)lines.push('',`本次处境：${topic.context}`);lines.push('','## 材料中的共同点（非权威结论）',topic.consensus);for(const n of topic.nodes){lines.push('',`## ${n.title}`,n.summary,'',`适用条件：${n.conditions.join('、')}`,`取舍：${n.tradeoff}`,`依据说明：${n.evidence}`);const linked=sourcesFor(n);for(const source of linked)lines.push(`- [${source.title}](${source.url}) / ${source.author}`);if(!linked.length)lines.push('原始来源：尚未关联，需补充核验。');}const sources=uniqueSources();if(sources.length){lines.push('','## 原始材料');for(const source of sources)lines.push('',`### ${source.title}`,`作者：${source.author}`,source.url,`检索摘要（非全文）：${source.excerpt}`);}const limitations=limitationsText(topic);if(limitations)lines.push('','## 限制与待核验项',limitations);download(lines.join('\n'),'md','text/markdown;charset=utf-8');notify('笔记已生成，已请求浏览器下载。');}
function validateMap(raw){return normalizeMap(raw,{imported:true});}
let activeAnalysis=null;
const questionForms=()=>[...document.querySelectorAll('[data-question-form]')];
function analysisFeedback(message,{retry=false}={}){
  for(const form of questionForms()){
    form.querySelector('[data-analysis-feedback]').textContent=message;
    form.querySelector('[data-analysis-retry]').hidden=!retry;
  }
}
function analysisBusy(busy){
  for(const form of questionForms()){
    form.setAttribute('aria-busy',String(busy));
    const submit=form.querySelector('[type=submit]');submit.disabled=busy||!apiConfigured;submit.setAttribute('aria-busy',String(busy));
    submit.querySelector('[data-submit-label]').textContent=busy?'正在整理材料…':'生成我的观点地图';
    form.querySelector('[data-analysis-cancel]').hidden=!busy;
    form.querySelectorAll('textarea').forEach(field=>field.readOnly=busy);
    if(busy)form.querySelector('[data-analysis-retry]').hidden=true;
  }
}
function cancelAnalysis(){
  const job=activeAnalysis;if(!job)return;
  job.cancelled=true;activeAnalysis=null;job.controller.abort();analysisBusy(false);
  analysisFeedback('已停止等待本次分析，原有地图仍保留。本次结果不会替换地图。');
}
function failureMessage(status,code){
  if(status===429)return '本次提问较多，请稍等一会儿再重试。原有地图仍保留。';
  if(/NO_.*(RESULT|SOURCE|MATERIAL)|INSUFFICIENT_(SOURCE|EVIDENCE)|EMPTY_SEARCH/i.test(code))return '暂未找到足够的知乎依据。请换一个更具体的问题；原有地图仍保留。';
  if(status===400||status===422)return '问题暂时无法分析。请写出具体的疑问，并把问题和处境控制在字数范围内。';
  if(status===403)return '当前页面暂时无法使用提问服务，请稍后重试。可以继续阅读已有地图。';
  if(/TIMEOUT|DEADLINE/i.test(code)||status===504)return '这次整理材料用时较长，请稍后重试。原有地图仍保留。';
  return '这次分析未能完成，请稍后重试。原有地图仍保留。';
}
async function analyzeQuestion({query,context}){
  if(activeAnalysis)return;
  if(!apiConfigured){analysisFeedback(unconfiguredMessage);return;}
  query=query.trim();context=context.trim();
  if(!query){analysisFeedback('先写下一个具体问题，也可以点选桌面上的问题卡。');return;}
  if(Array.from(query).length>160||Array.from(context).length>800){analysisFeedback('问题请控制在 160 字以内，处境说明请控制在 800 字以内。');return;}
  const job={controller:new AbortController(),cancelled:false,timedOut:false,page:productState.page};
  activeAnalysis=job;analysisBusy(true);analysisFeedback('正在检索知乎材料并整理四个角度，完成后附上原文依据。原有地图会保留。');
  const timer=setTimeout(()=>{job.timedOut=true;job.controller.abort();},120000);
  try{
    const response=await apiFetch('/api/analyze',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,context}),signal:job.controller.signal});
    let payload;try{payload=await response.json();}catch{throw Error('分析服务暂未返回有效结果，请稍后重试。');}
    if(!response.ok)throw Error(failureMessage(response.status,text(payload?.error?.code||payload?.code,100)));
    if(activeAnalysis!==job||job.cancelled)return;
    let map;try{map=normalizeMap(payload.map,{realtime:true});}catch{throw Error('本次结果缺少完整的观点或原文依据，请重试。原有地图仍保留。');}
    map.id='analysis-'+(globalThis.crypto?.randomUUID?.()||Date.now().toString(36));
    map.query=query;map.context=context;map.requestId=text(payload.requestId||map.requestId,160);
    if(!map.generatedAt||Number.isNaN(new Date(map.generatedAt).getTime()))throw Error('本次结果缺少有效的生成时间，请重试。原有地图仍保留。');
    rememberAnalysis(map);activeAnalysis=null;analysisBusy(false);routeTo('/explore');loadTopic(map);
    analysisFeedback(`已整理 ${uniqueSources(map).length} 份知乎材料。${payload.cacheHit?'本次复用了近期分析，请结合生成时间核对。':'点击观点即可查看原文依据。'} 刷新前可导出留存。`);
    $('#topic-title').tabIndex=-1;$('#topic-title').focus({preventScroll:true});
  }catch(error){
    if(job.cancelled||activeAnalysis!==job)return;
    const message=job.timedOut?'这次整理材料用时较长，已停止等待。请稍后重试，原有地图仍保留。':error.name==='TypeError'?'暂时连不上提问服务，请检查网络后重试。原有地图仍保留。':error.message;
    analysisFeedback(message,{retry:true});foxMessage('这次没能完成，已有地图还在。');
  }finally{
    clearTimeout(timer);
    if(activeAnalysis===job){activeAnalysis=null;analysisBusy(false);}
  }
}
function bindQuestionForms(){
  for(const form of questionForms()){
    form.onsubmit=event=>{event.preventDefault();const query=form.querySelector('[data-question]').value,context=form.querySelector('[data-context]').value;if(!query.trim()){analysisFeedback('先写下一个具体问题，也可以点选桌面上的问题卡。');form.querySelector('[data-question]').focus();return;}void analyzeQuestion({query,context});};
    form.querySelector('[data-analysis-cancel]').onclick=cancelAnalysis;
    form.querySelector('[data-analysis-retry]').onclick=()=>form.requestSubmit();
    for(const field of form.querySelectorAll('textarea')){
      const limit=field.hasAttribute('data-question')?160:800;
      const update=()=>{
        if(field.composing)return;
        field.value=Array.from(field.value).slice(0,limit).join('');
        form.querySelector(`[data-count="${field.hasAttribute('data-question')?'question':'context'}"]`).textContent=Array.from(field.value).length+' / '+limit;
        const selector=field.hasAttribute('data-question')?'[data-question]':'[data-context]';
        for(const other of questionForms().filter(other=>other!==form)){
          other.querySelector(selector).value=field.value;
          other.querySelector(`[data-count="${field.hasAttribute('data-question')?'question':'context'}"]`).textContent=Array.from(field.value).length+' / '+limit;
        }
      };
      field.addEventListener('compositionstart',()=>field.composing=true);
      field.addEventListener('compositionend',()=>{field.composing=false;update();});
      field.addEventListener('input',update);update();
    }
  }
  analysisBusy(false);
}
let healthGeneration=0;
function serviceStatus(message,state){for(const node of document.querySelectorAll('[data-service-status]')){node.textContent=message;node.dataset.state=state;}}
async function checkHealth(){
  const generation=++healthGeneration;
  if(!apiConfigured){serviceStatus(unconfiguredMessage,'unavailable');return;}
  serviceStatus('正在连接提问服务…','checking');
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
  try{
    const response=await apiFetch('/api/health',{signal:controller.signal});const payload=await response.json();
    if(generation!==healthGeneration)return;
    if(!response.ok||payload.configured!==true)throw Error('unavailable');
    serviceStatus('提问服务已连接 · 基于知乎材料生成','connected');
  }catch{if(generation===healthGeneration)serviceStatus('提问服务暂未连接，可重试或先看示例。','unavailable');}
  finally{clearTimeout(timer);}
}
bindQuestionForms();
document.querySelectorAll('[data-service-retry]').forEach(button=>button.onclick=()=>void checkHealth());
window.addEventListener('online',()=>void checkHealth());
window.addEventListener('offline',()=>{healthGeneration++;serviceStatus('网络已断开，已有地图仍可阅读。','unavailable');});
void checkHealth();
$('#map-view').onclick=()=>setView('map');$('#list-view').onclick=()=>setView('list');
$('#condition').onchange=event=>{condition=event.target.value;const matching=visibleNodes();if(matching.length&&!matching.some(n=>n.id===selected))selected=matching[0].id;renderNodes();renderDetail();scene?.select(topic.nodes.findIndex(n=>n.id===selected));scene?.impulse();writeHash();};
$('#evidence-open').onclick=()=>{renderEvidenceLibrary();$('#evidence-dialog').showModal();};$('#explore').onclick=()=>routeTo('/explore');$('#about').onclick=()=>$('#about-dialog').showModal();$('#import-open').onclick=()=>$('#import-dialog').showModal();document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.closest('dialog').close());
document.addEventListener('product:record',updateSaved);
document.addEventListener('product:route',event=>{if(activeAnalysis&&activeAnalysis.page!==event.detail.page)cancelAnalysis();scene?.pause(paused||view!=='map'||event.detail.page!=='explore');if(event.detail.page==='explore')void ensureScene();else{interruptDossier();document.querySelectorAll('.utility-dialog[open]').forEach(dialog=>dialog.close());}});
$('#export').onclick=exportNotes;$('#download-json').onclick=exportJson;$('#import-template').onclick=exportJson;
$('#map-file').onchange=async event=>{const file=event.target.files[0];if(!file)return;try{if(file.size>300000)throw Error('文件超过 300 KB，请缩减文本后重新导入。');const map=validateMap(JSON.parse(await file.text()));cancelAnalysis();custom=[map,...custom.filter(item=>item.id!==map.id)].slice(0,20);routeTo('/explore');loadTopic(map);$('#import-dialog').close();$('#import-status').textContent='导入成功。';notify('地图已导入当前页面；刷新前请导出留存，文件未上传。');}catch(error){$('#import-status').textContent=error instanceof SyntaxError?'文件不是有效的 JSON，请检查格式后重试。':error.message;}finally{event.target.value='';}};
function syncPauseButton(){$('#scene-pause').setAttribute('aria-pressed',String(paused));$('#scene-pause').setAttribute('aria-label',paused?'恢复空间动效':'暂停空间动效');$('#scene-pause').title=paused?'恢复动效':'暂停动效';}
$('#scene-pause').onclick=()=>{paused=!paused;scene?.pause(paused);syncPauseButton();};$('#scene-reset').onclick=()=>scene?.reset();$('#scene-kick').onclick=()=>scene?.impulse();reduced.addEventListener('change',e=>{paused=e.matches;scene?.pause(paused||view!=='map'||productState.page!=='explore');syncPauseButton();});syncPauseButton();
function restoreHash(){const p=new URLSearchParams(location.hash.slice(1)),t=allTopics().find(t=>t.id===p.get('topic'))||examples[0],v=p.get('view'),c=p.get('condition'),n=p.get('node');loadTopic(t,{sync:false});if(c&&[...$('#condition').options].some(o=>o.value===c)){condition=c;$('#condition').value=c;}if(topic.nodes.some(x=>x.id===n))selected=n;renderNodes();renderDetail();setView(v==='list'?'list':'map');}
window.addEventListener('hashchange',restoreHash);window.addEventListener('resize',positionLabels);restoreHash();
// Account pages do not need to allocate a WebGL context or compile scene shaders.
let sceneTask;
async function ensureScene(){
  if(scene||sceneTask)return sceneTask;
  sceneTask=(async()=>{
    try{
      const {createScene}=await import('./scene.js');
      if(productState.page!=='explore')return;
      scene=createScene($('#scene-host'),{onSelect:i=>selectNode(topic.nodes[i].id,{open:true,target:$(`.map-node[data-position="${i}"]`)}),onReady:()=>$('#scene-loading').hidden=true});
      scene.setTopic(topic.id);scene.setFilter(topic.nodes.flatMap((n,i)=>visibleNodes().includes(n)?[i]:[]));scene.select(topic.nodes.findIndex(n=>n.id===selected));scene.pause(paused||view!=='map'||productState.page!=='explore');window.__gravityReady=true;positionLabels();
    }catch(error){
      console.warn('三维舞台未能启动，平面阅读仍可使用。',error);$('#scene-host').classList.add('is-fallback');$('#scene-loading').hidden=true;$('#map-hint').textContent='三维场景不可用，仍可点击观点阅读卷宗。';window.__gravityReady=false;
    }
  })();
  try{await sceneTask;}finally{sceneTask=null;}
}

// Put the interactive stage before the full question ticket on small screens.
const ticket=$('.question-ticket'),fox=$('.fox-assistant'),mobileLayout=matchMedia('(max-width:700px)');
function placeTicket(){if(mobileLayout.matches){$('.universe-panel').after(ticket);ticket.after(fox);}else{$('.intro-rail').insertBefore(ticket,$('.rail-note'));$('.intro-rail').append(fox);}positionLabels();}
mobileLayout.addEventListener('change',placeTicket);placeTicket();

await initProduct({
  openMap(map,record){const normalized=normalizeMap(map);updateProductRecord(record);rememberAnalysis(normalized);loadTopic(normalized);},
  resetToExample(){custom=[];updateProductRecord(null);loadTopic(examples[0]);},
  openExample(id){const next=examples.find(item=>item.id===id)||examples[0];cancelAnalysis();loadTopic(next);},
  cancel:cancelAnalysis,notify
});
