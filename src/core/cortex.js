import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { setTimeout, clearTimeout } from 'node:timers';
import { fastPress } from './pointer.js';
import { configFor, canonicalPath } from '../config/resolve.js';
import { createCortexProxy } from './cortex-proxy.js';
import { readCortexPage } from './cortex-page.js';
import { pageHistory, documentReport, targetReport, obstructed, expansionState, compactDiagnosis } from './diagnostics.js';
import { createCortexSessionBroker } from './cortex-sessions.js';
import { permitted, sensitive, result, safeUrl, redactVisible, redactRow, errorInfo, fail, validateCortexArguments as validate } from './cortex-utils.js';
import { createExtensions } from '../extended/index.js';
import { extendedDefinitions, resolveFeatures, domainError } from '../extended/contracts.js';
import { createBudget } from '../extended/store.js';
import { OperationLedger } from '../extended/execution.js';
import { waitReady, armResponse } from './ajax.js';
import { trackUnreadResponses, bodiesScript } from './unread-responses.js';

const operations = ['click','fill','select','press','check','uncheck','wait','expect_url','expect_visible','expect_hidden','expect_count','expect_text','expect_value','expand','extract','each','hover','focus','scroll','resize','wait_ready',
  'dblclick','rightclick','type','upload','drag','back','forward','reload','dialog','mock','offline','expect_attribute','expect_checked','expect_no_errors','close','read','errors'];
// Operations on the page or on the batch, without a target element.
const pageOperations=['back','forward','reload','dialog','mock','offline','expect_no_errors','close','errors'];
const actionOperations=['click','dblclick','rightclick','fill','type','upload','select','press','check','uncheck','expand','hover','focus','scroll','drag'];
const settleMs=2000;
const unstarted=message=>Object.assign(fail(message),{cortexNotStarted:true});
const str = maxLength => ({type:'string',maxLength});
const flag = {type:'boolean',default:false};
const fieldSchema={type:'object',additionalProperties:false,required:['name'],properties:{name:{...str(32),pattern:'^[a-zA-Z][a-zA-Z0-9_]*$'},selector:str(350),attribute:{type:'string',enum:['text','name','href','title','alt','aria-label','datetime','checked']},maxLength:{type:'integer',minimum:1,maximum:500,description:'Default 300.'}}};
const fieldsSchema={type:'array',minItems:1,maxItems:8,items:fieldSchema};
const readProperties={scope:{...str(350),description:'CSS di un solo contenitore; per elementi ripetuti items o each.'},frame:str(350),timeout:{type:'integer',minimum:100,maximum:30000},waitForReady:{type:'boolean',default:true,description:'Attende fetch/XHR, jQuery e aria-busy. false: lettura parziale, segnalata incomplete.'},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100,default:20}};
const atomicProperties={
  ready:{type:'object',additionalProperties:false,properties:{overlays:{type:'array',maxItems:10,items:str(350)},quietMs:{type:'integer',minimum:0,maximum:2000}}},
  response:{type:'object',additionalProperties:false,required:['url'],properties:{url:str(4096),method:{type:'string',enum:['GET','POST','PUT','PATCH','DELETE','HEAD']},status:{type:'integer',minimum:100,maximum:599}}},
  op:{type:'string',enum:operations.filter(op=>op!=='each')},target:{...str(350),description:'Ref da peek (s1-e1 oppure ref:s1-e1), CSS (#id oppure css:#id), role:button|Nome, label:Nome, text:Nome, placeholder:Nome, testid:id. each/extract: solo CSS.'},value:str(2000),withinRow:{...str(180),description:'Filtra la riga per testo visibile, ma puo contenere piu link/azioni. Usa il ref del controllo corretto da un peek mirato o dai candidati.'},
  count:{type:'integer',minimum:0},expectTotal:{type:'integer',minimum:0},state:{type:'string',enum:['visible','hidden','attached','detached','enabled','disabled']},
  width:{type:'integer',minimum:200,maximum:2560},height:{type:'integer',minimum:200,maximum:1440},
  x:{type:'integer',minimum:-100000,maximum:100000},y:{type:'integer',minimum:-100000,maximum:100000},
  to:str(350),name:str(100),timeout:{type:'integer',minimum:100,maximum:30000},popup:flag,download:flag,fields:fieldsSchema,...readProperties
};
// Parameter types/defaults/limits stay identical. Repeated step descriptions
// belong in the tool-level guide, rather than twice in every nested plan.
const atomicSchema=structuredClone({type:'object',additionalProperties:false,required:['op'],properties:atomicProperties});
function compactDescriptions(node) {
  if(!node||typeof node!=='object')return;
  for(const [key,value] of Object.entries(node)) {
    if(key==='description'&&typeof value==='string')delete node[key];
    else compactDescriptions(value);
  }
}
compactDescriptions(atomicSchema);
const stepSchema={...atomicSchema,properties:{...atomicSchema.properties,op:{type:'string',enum:operations},steps:{type:'array',minItems:1,maxItems:10,items:atomicSchema}}};
// Opening and acting in one call saves a round trip of the model.
const openUrl={type:'string',format:'uri',maxLength:4096};
const schema = properties => ({type:'object',additionalProperties:false,properties:{...properties,project_path:str(4096)}});
const mutating = {readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true};
export const cortexToolDefinitions = [
  {name:'cortex_open',description:'Apri URL autorizzato. Anche cortex_run apre con url.',annotations:mutating,
    inputSchema:{...schema({url:openUrl,observe:flag,list:{...flag,description:'Elenca controlli e tabelle.'},query:str(150)}),required:['url']}},
  {name:'cortex_peek',description:'Controlli/griglie o estrazione mirata. Dopo navigazione o AJAX aggiorna i ref necessari. items: CSS dei record. Niente HTML o valori input.',
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true},
    inputSchema:schema({mode:{type:'string',enum:['controls','grid','extract','actions','list'],default:'controls',description:'list: compatto.'},query:{...str(150),description:'Filtra anche per testo della riga.'},...readProperties,tableOffset:{type:'integer',minimum:0},items:str(350),fields:fieldsSchema})},
  {name:'cortex_run',description:'Esegue un batch, stop al primo errore. Azioni, assert e letture nello STESSO batch. Step testuali "op target := valore" (consigliati) o oggetti: "fill label:Nome := Anna", "click a @row testo riga", "expect #esito := Salvato", "read CSS" testo visibile, celle separate da tab; "errors" richieste fallite. Target: CSS, ref s1-e1, role:button|Nome, label:, text:, placeholder:, testid:. withinRow: testo della riga. each ripete steps su tutti gli elementi CSS (max 50, poi limit/offset); extract legge fields, expectTotal attende il totale. type digita tasti; upload value=file degli artifact o di CORTEX_UPLOAD_ROOTS; drag to=destinazione; click download:true salva il file; expect_attribute name+value; expect_no_errors: nessun errore console/HTTP nel batch (all: da inizio pagina); close torna alla pagina che ha aperto il popup. frame: CSS, iframe annidati con >>>. Prima dell’azione, validi nel batch: dialog value accept|accept:testo|dismiss; mock response{url,status}, value=body; offline value on|off. timeout esplicito se un elemento tarda oltre 2 s a pagina ferma. url solo se cambia. Su errore usa candidates e riprendi senza ripetere i completati. Max 25 step/200 azioni/60s.',annotations:mutating,
    inputSchema:{...schema({url:openUrl,steps:{type:'array',minItems:1,maxItems:25,items:stepSchema},allowDestructive:flag,observeAfter:flag,failureScreenshot:flag,frame:str(350),operationId:{...str(128),minLength:1}}),required:['steps']}},
  {name:'cortex_debug',description:'preflight=true verifica configurazione/origin/permessi senza browser. Diagnostica compatta; screenshot locale su richiesta.',annotations:mutating,
    inputSchema:schema({screenshot:flag,
      diagnostics:{type:'string',enum:['all','events','performance','audit'],description:'all oppure eventi/errori e rete, tempi, audit layout/accessibilità/form.'},
      target:{...str(350),minLength:1,description:'Ref o selettore: visibilità, focus e ostacoli al click, senza azioni.'}})}
];


function normalizeTarget(target) {
  const value=target.trim();
  if(/^s\d+-e\d+$/.test(value))return `ref:${value}`;
  if(/^(ref|role|label|placeholder|text|testid|css):/.test(value))return value;
  return `css:${value}`;
}

function normalizeStep(step) {
  return {...step,...(step.target!==undefined?{target:normalizeTarget(step.target)}:{}),...(step.steps?{steps:step.steps.map(normalizeStep)}:{})};
}

const rowSelector='tr,[role="row"]';
// rows: refs of the rows already matched on visible text, see findTarget.
export function locate(p,target,rows,scope) {
  target=normalizeTarget(target);
  const base=scope?p.locator(scope):p;
  const root = rows ? base.locator(rows.map(ref=>`[data-cortex-ref="${ref}"]`).join(',')||'[data-cortex-ref=""]') : base;
  const colon = target.indexOf(':');
  if (colon < 1) throw fail('Target non valido.');
  const mode = target.slice(0,colon), value = target.slice(colon+1);
  if (!value.trim()) throw fail('Target vuoto.');
  if (mode === 'ref') {
    if (!/^s\d+-e\d+$/.test(value)) throw fail('Ref non valido.');
    return root.locator(`[data-cortex-ref="${value}"]`);
  }
  if (mode === 'role') {
    const split = value.indexOf('|');
    if (split < 1) throw fail('Formato target: role:button|Cerca.');
    const aliases={a:'link',text:'textbox',textarea:'textbox',submit:'button',reset:'button',select:'combobox'};
    return root.getByRole(aliases[value.slice(0,split)]||value.slice(0,split),{name:value.slice(split+1),exact:true});
  }
  if (mode === 'label') {
    // The text of a label around a list also contains its options.
    const quote=value.includes("'")?'"':"'",text=quote+value.trim()+quote,exact=root.getByLabel(value,{exact:true});
    return value.includes('"')&&quote==='"'?exact:exact.or(root.locator(`xpath=.//label[.//text()[normalize-space()=${text}][not(ancestor::select or ancestor::textarea)] or translate(normalize-space(),' ','')=translate(concat(${text},normalize-space(.//*[self::select or self::textarea])),' ','')]//*[self::select or self::textarea]`));
  }
  if (mode === 'placeholder') return root.getByPlaceholder(value,{exact:true});
  if (mode === 'text') return root.getByText(value,{exact:true});
  if (mode === 'testid') return root.getByTestId(value);
  if (mode === 'css') return root.locator(`css=${value}`);
  throw fail('Tipo target non supportato.');
}

function timeLeft(deadline,max=30000) {
  const left=Math.min(max,Math.floor(deadline-performance.now()));
  if(left<=0){const error=fail('Timeout: budget dell’operazione esaurito.');error.name='TimeoutError';throw error;}
  return left;
}

// Count and identity of a marked element in one read of the page.
const identify=(nodes,ref)=>({count:nodes.length,current:nodes.length===1&&nodes[0].isConnected&&
  document[Symbol.for('cortex.refs')]?.refs.get(ref??nodes[0].getAttribute('data-cortex-ref'))?.deref()===nodes[0]});

// Resolves at the first change of the document, or after ms.
const nextChange=ms=>new Promise(resolve=>{
  const done=()=>{observer.disconnect();clearTimeout(timer);resolve();};
  const observer=new MutationObserver(done),timer=setTimeout(done,ms);
  observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true});
});
// The code of the page runs after its response ends: give it time to show the
// result. Up to 50 ms for a first change, then until it pauses for 10 ms.
// A page that has nothing to do in the next idle ms ends the wait at once: the
// time left by the browser already takes the next timer into account, ours too.
// It may give no idle period at all, for example after a mouse press.
const rendered=idle=>new Promise(resolve=>{
  let timer,due,changed=false;
  const done=()=>{observer.disconnect();clearTimeout(timer);clearTimeout(limit);resolve();};
  const arm=ms=>{clearTimeout(timer);timer=setTimeout(done,ms);due=performance.now()+ms;};
  const observer=new MutationObserver(()=>{changed=true;arm(10);}),limit=setTimeout(done,100);
  observer.observe(document,{subtree:true,childList:true,characterData:true,attributes:true});
  arm(50);
  const rest=deadline=>{
    if(changed)return;
    const left=deadline.timeRemaining();
    if(left>=idle||performance.now()+left>=due-1)done();else requestIdleCallback(rest);
  };
  if(idle)requestIdleCallback(rest);
});
const replaced=error=>/execution context was destroyed|cannot find context with specified id/i.test(error.message);
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// The page answers nothing while it is busy or its next document is awaited.
async function answeredBy(deadline,task) {
  let timer;task.catch(()=>{});
  try{return await Promise.race([task,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(fail('La pagina non risponde: script in esecuzione o nuovo documento in arrivo.'),{name:'TimeoutError'})),Math.max(1,deadline-performance.now()));})]);}
  finally{clearTimeout(timer);}
}
// Reacts to the page instead of waiting for the next poll. The timer stays in
// charge of what is not a mutation: field values, shadow roots, navigations.
const domPause=doc=>async ms=>{
  const started=performance.now();
  await Promise.race([sleep(ms),doc.evaluate(nextChange,ms).catch(()=>sleep(ms))]);
  // A page that never stops changing must not turn this into a busy loop.
  const gap=Math.min(8,ms/4)-(performance.now()-started);
  if(gap>0)await sleep(gap);
};

async function until(check,timeout,pause=sleep) {
  const deadline = performance.now()+timeout;let interval=10;
  do {
    if (await check(timeLeft(deadline))) return;
    // Condition polling, not a fixed post-action sleep.
    await pause(Math.min(interval,Math.max(0,deadline-performance.now())));
    interval=Math.min(75,interval*2);
  } while (performance.now() < deadline);
  const error=fail('Condizione attesa non raggiunta entro il timeout.');error.name='TimeoutError';throw error;
}

// Credentials typed by Cortex, in memory only: they are hidden from the address
// of a failed request even when their field is gone.
const typed=new WeakMap();
const ordinary=value=>/^(\p{L}{1,10}|\p{N}{1,7})$/u.test(value);
// Ordinary ones whose field is still there, in any frame, with its frame.
const held=new WeakMap();
async function checkHeld(context) {
  const values=held.get(context);if(!values?.size)return;
  await Promise.all([...values].map(async([value,frame])=>{
    let timer;
    const present=!frame.isDetached()&&await Promise.race([frame.evaluate(value=>{
      const places=[document];
      for(let place;(place=places.pop());)for(const e of place.querySelectorAll('*')){if(e.shadowRoot)places.push(e.shadowRoot);if(e.matches('input,textarea')&&e.value.trim()===value)return true;}
      return false;
    },value).catch(()=>false),new Promise(resolve=>{timer=setTimeout(resolve,500,true);})]);
    clearTimeout(timer);if(!present&&values.get(value)===frame)values.delete(value);
  }));
}
// true, false or undefined when the page did not say.
async function isCredential(actor,value,timeout) {
  let timer;const answer=await Promise.race([actor.evaluate((node,typed)=>{const e=node.matches?.('input,textarea,select')?node:node.closest?.('label')?.control??node;if(e.type==='password')return true;
    // What stays hidden for good must be a credential, not the title of a session.
    const named=words=>[e.name,e.id].some(name=>words.test(name));
    // The name of a token, or of a secretary, is not a credential.
    const strong=[e.name,e.id].some(name=>/password|token|secret(?!ar)|api.?key/i.test(name)&&!/(name|hint|question|label|title|count|type|policy|length|expir\w*)\]?$/i.test(name));
    return strong||!/\s/.test(typed)&&!/^\p{L}*$/u.test(typed)&&named(/(session|cookie)([-_. ]?(id|key|value))?\]?$/i);
  },value).catch(()=>undefined),new Promise(resolve=>{timer=setTimeout(resolve,timeout);})]);
  clearTimeout(timer);return answer;
}
// Known before typing, since the page can use the value at once. If the page did
// not say, it is asked again after, and its silence leaves only the shape.
async function typing(p,actor,value,time,write) {
  const text=value?.trim();if(!text)return write();
  const remember=(text)=>{
    const context=contextOf(p),values=typed.get(context)??new Set();
    values.add(text);if(values.size>50)values.delete(values.values().next().value);
    typed.set(context,values);
    if(ordinary(text))held.set(context,(held.get(context)??new Map()).set(text,p.mainFrame?.()??p));
  };
  const secret=await isCredential(actor,text,time());if(secret)remember(text);
  await write();
  // Typed in pieces: the whole value counts too.
  if(secret) {
    let timer;const whole=await Promise.race([actor.evaluate(node=>{const e=node.matches?.('input,textarea')?node:node.closest?.('label')?.control??node;return String(e.value??'').trim();}).catch(()=>''),new Promise(resolve=>{timer=setTimeout(resolve,Math.min(500,time()),'');})]);clearTimeout(timer);
    if(whole&&whole!==text)remember(whole);
  }
  if(secret===undefined&&(await isCredential(actor,text,Math.min(500,time()))??(/\d/.test(text)&&/^\S{8,}$/.test(text))))remember(text);
}
// The event of a new size, or of the network, reaches the page with a frame.
const nextFrame=p=>Promise.race([p.evaluate(()=>new Promise(resolve=>{requestAnimationFrame(()=>setTimeout(resolve));setTimeout(resolve,100);})).catch(()=>{}),new Promise(resolve=>setTimeout(resolve,500))]);
// The page can also write it somewhere else, once its field is gone. An ordinary
// word or a short number would then hide other data: "demo", "1234". So a weak
// password is not hidden there, as documented.
// everything: in the address of a failed request. cut: the end can be missing.
function hideTypedText(context,text,cut=false,everything=false) {
  // Longest first: a shorter one can be the beginning of another.
  const values=[...typed.get(context)??[]].filter(value=>value.length>3&&(everything||!ordinary(value)||held.get(context)?.has(value))).sort((a,b)=>b.length-a.length);
  for(const value of values) {
    const own=value.slice(0,5000).replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+'),word=/^(\p{L}+|\p{N}+)$/u.test(value)&&value.length<=5000;
    if(!everything&&ordinary(value)){text=text.split(value).join('[redacted]');continue;}
    text=text.replace(new RegExp(word?`(?<![\\p{L}\\p{N}])${own}(?![\\p{L}\\p{N}])`:own,'giu'),'[redacted]');
  }
  if(cut)for(const value of values) {
    const plain=value.replace(/\s+/g,' ').toLowerCase(),end=text.toLowerCase();
    for(let size=Math.min(plain.length-1,end.length);size>3;size--)if(end.endsWith(plain.slice(0,size)))return text.slice(0,-size)+'[redacted]';
  }
  return text;
}
function hideTyped(context,line) {
  const plain=line.split('/').map(part=>{try{return decodeURIComponent(part);}catch{return part;}}).join('/');
  // A very short one, like a digit of a code, is hidden only as a whole part.
  const brief=new Set([...typed.get(context)??[]].filter(value=>value.length<4));
  const safe=hideTypedText(context,plain,false,true).split('/').map(part=>brief.has(part)?'[redacted]':part).join('/');
  return safe===plain?line:safe;
}
// The address of a link is used as it is: ordinary words stay.
function hideInLink(context,address) {
  const values=[...typed.get(context)??[]].filter(value=>value.length>3&&(!ordinary(value)||held.get(context)?.has(value))).map(value=>value.toLowerCase());
  if(!values.length)return address;
  const parts=address.split('/');
  // By parts, but a value can contain the separator too.
  const plain=parts.map(part=>{try{return decodeURIComponent(part);}catch{return part;}}).map(part=>part.toLowerCase()),whole=plain.join('/'),hidden=new Set();
  for(const value of values)for(let at=whole.indexOf(value);at>=0;at=whole.indexOf(value,at+1)) {
    let start=0;for(const [i,part] of plain.entries()){if(start<at+value.length&&start+part.length>at)hidden.add(i);start+=part.length+1;}
  }
  return parts.map((part,i)=>hidden.has(i)?'[redacted]':part).join('/');
}
const contextOf=p=>(typeof p.page==='function'?p.page():p).context();
async function execute(p,s,allowDestructive,timeout,describeMatches,describeMissing,findTarget,settled,saveDownload,onWait) {
  const deadline=performance.now()+timeout,t=()=>timeLeft(deadline);
  let pinned,node,newTab=false,performed=false,retry=false;
  try {
  if(s.op==='resize') {if(typeof p.setViewportSize!=='function')throw fail('Resize solo su pagina top-level.');await p.setViewportSize({width:s.width,height:s.height});await nextFrame(p);return;}
  if (s.op === 'expect_url') { await until(()=>p.url().includes(s.value || ''),timeout); return; }
  if (!s.target) throw fail('Target mancante.');
  let l = await findTarget(p,s);
  const changes=domPause(p),pause=ms=>{onWait?.();return changes(ms);};
  // Rows can appear, change or be re-rendered while waiting: match them again.
  const current=async()=>s.withinRow?l=await findTarget(p,s):l;
  const isAction=actionOperations.includes(s.op);
  // On a page at rest a wrong selector or option would only consume the default
  // timeout; an explicit timeout is always honoured.
  const appears=async(check,subject)=>{
    let since,sample;
    await until(async()=>{
      if(await check())return true;
      if(s.timeout===undefined&&(since===undefined||performance.now()-since>=settleMs)) {
        const state=await settled(p).catch(()=>null); // Null also while navigating.
        if(state&&state===sample)throw Object.assign(fail(`${subject} e pagina ferma da 2 s: step non eseguito. Se compare più tardi indicare timeout.`),{name:'TimeoutError',cortexNotStarted:true});
        sample=state;since=performance.now();
      }
      return false;
    },t(),pause).catch(error=>{
      if(error.name==='TimeoutError'&&!error.cortexNotStarted)throw Object.assign(fail(`Timeout: ${subject[0].toLowerCase()+subject.slice(1)}, step non eseguito.`),{name:'TimeoutError',cortexNotStarted:true});
      throw error;
    });
  };
  if(s.target.startsWith('ref:')) {
    const matches=await l.count(),id=s.target.slice(4);
    const permitsMissing=s.op==='expect_hidden'||s.op==='wait'&&['hidden','detached'].includes(s.state)||s.op==='expect_count'&&s.count===0;
    let valid=matches===0&&permitsMissing;
    if(matches===1) {
      pinned=await l.elementHandle({timeout:t()});
      valid=Boolean(pinned)&&await pinned.evaluate((e,id)=>e.isConnected&&document[Symbol.for('cortex.refs')]?.refs.get(id)?.deref()===e,id);
    }
    if(!valid) {
      let candidates=[];try{candidates=await describeMissing(p,s,id,Math.min(1500,t()));}catch{/* A current peek remains available. */}
      const error=fail('Ref obsoleto o sconosciuto. Step non eseguito: scegli un ref corrente dai candidati o ripeti un peek mirato.');
      error.name='StaleRef';error.cortexRecovery={action:'refresh_ref',failedStepExecuted:false,candidates};throw error;
    }
  }
  if(isAction) {
    let matches=1;
    if(!pinned)await appears(async()=>(matches=await (await current()).count())>0,'Target assente');
    if(matches>1) {
      let candidates=[];
      try{candidates=await describeMatches(p,l,matches,t());}catch{/* Preserve the original ambiguity if the document changes. */}
      const error=fail(`Target ambiguo (${matches} elementi). Step non eseguito. Scegli il ref corretto dai candidati o da un peek mirato; non ripetere gli step completati.`);
      error.name='AmbiguousTarget';error.cortexAmbiguity={matches,candidates,failedStepExecuted:false,...(matches>candidates.length?{moreCandidates:true}:{})};throw error;
    }
  }
  if(isAction&&s.scopeRef) {
    if(!pinned)pinned=await l.elementHandle({timeout:t()});
    const valid=pinned&&await pinned.evaluate((e,{scope,id})=>{
      const root=e.closest(scope);return root?.isConnected&&document[Symbol.for('cortex.refs')]?.refs.get(id)?.deref()===root;
    },{scope:s.scope,id:s.scopeRef});
    if(!valid)throw fail('Scope each sostituito o rimosso.');
  }
  if(isAction&&s.withinRow) {
    if(!pinned)pinned=await l.elementHandle({timeout:t()});
    if(!await pinned.evaluate(readCortexPage,{mode:'inRow',withinRow:s.withinRow}))throw unstarted('Riga cambiata prima dell’azione: step non eseguito. Ripetere un peek mirato.');
  }
  if(s.op==='expect_present'){await appears(()=>answeredBy(deadline,l.evaluateAll(readCortexPage,{mode:'visible'})).catch(error=>{
    // The previous action is replacing the document: look again in the new one.
    if(replaced(error))return false;throw error;
  }),'Target assente o nascosto');return;}
  const actor=isAction&&pinned?pinned:l;
  // Label, checks and press share one resolved element. The press takes the
  // fast path when it is safe, otherwise the complete Playwright action.
  const pressed=async()=>node??=pinned??await l.elementHandle({timeout:t()});
  const usable=async editing=>{
    if(s.timeout===undefined)await appears(async()=>!await (await pressed()).evaluate(obstructed,editing),'Elemento non utilizzabile');
  };
  const pressOn=async(method='click',options={})=>{
    if(await fastPress(await pressed(),handle=>handle[method]({...options,force:true,timeout:t()})))return;
    await usable(false);await actor[method]({...options,timeout:t()});
  };
  if (s.op === 'expect_count') { await until(async()=>await (await current()).count() === s.count,t(),pause); return; }
  if (['wait','expect_hidden','expect_visible'].includes(s.op)) {
    const state = s.op === 'wait' ? s.state || 'visible' : s.op === 'expect_hidden' ? 'hidden' : 'visible';
    // Playwright waits by itself: note here whether it had to.
    if(s.op==='expect_visible') {
      let timer;const probe=(await current()).isVisible().catch(()=>true);
      if(!await Promise.race([probe,new Promise(resolve=>{timer=setTimeout(resolve,t(),true);})]))onWait?.();
      clearTimeout(timer);
    }
    if (state === 'enabled' || state === 'disabled') await until(async remaining=>await (await current()).count() === 1 && await l.isEnabled({timeout:remaining}) === (state === 'enabled'),t(),pause);
    else if(s.withinRow) await until(async remaining=>{
      try {await (await current()).waitFor({state,timeout:Math.min(remaining,250)});return true;}
      catch(error) {if(error.name!=='TimeoutError')throw error;return false;}
    },t());
    else await l.waitFor({state,timeout:t()});
    return;
  }
  if (s.op === 'expect_text' || s.op === 'expect_value') {
    await until(async remaining=> {
      if (await (await current()).count() !== 1) return false;
      return s.op === 'expect_text' ? (await l.innerText({timeout:Math.min(remaining,1000)})).includes(s.value || '') : await l.inputValue({timeout:Math.min(remaining,1000)}) === s.value;
    },t(),pause); return;
  }
  if (s.op === 'expect_checked' || s.op === 'expect_attribute') {
    await until(async remaining=> {
      if (await (await current()).count() !== 1) return false;
      const timeout=Math.min(remaining,1000);
      if (s.op === 'expect_checked') return await l.isChecked({timeout}) === (s.value !== 'false');
      const value=await l.getAttribute(s.name,{timeout});
      return value === s.value || s.name === 'class' && Boolean(value?.split(/\s+/).includes(s.value));
    },t(),pause); return;
  }
  if (['click','dblclick','rightclick','press','expand'].includes(s.op)) {
    // An icon acts through its button, and Bootstrap tooltips empty the title.
    const readLabel=e=>{const controls='button,a,summary,[role="button"],[role="link"],[role="menuitem"]';
      // The press lands on the centre: a row can have another button there.
      e.scrollIntoViewIfNeeded?.();
      const box=[...e.getClientRects()].find(rect=>rect.width*rect.height>1),point=box&&[box.x+box.width/2,box.y+box.height/2];
      let aimed=box&&e.getRootNode().elementFromPoint(...point);
      for(let inner;aimed?.shadowRoot&&(inner=aimed.shadowRoot.elementFromPoint(...point))&&inner!==aimed;)aimed=inner;
      // What covers the element from outside never receives this press.
      let up=aimed;while(up&&up!==e)up=up.parentNode??up.host;
      if(!up)aimed=null;
      // Adjacent elements are separate words: "3" and "Elimina", not "3Elimina".
      const words=e=>{const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),parts=[];while(walker.nextNode())parts.push(walker.currentNode.data);return parts.join(' ');};
      return {blank:Boolean(e.closest('a[href][target="_blank"]:not([download])')),label:[e,e.closest(controls),aimed?.closest(controls)].filter(Boolean).flatMap(e=>[e.textContent,words(e),
      ...['aria-label','title','value','data-original-title','data-bs-original-title'].map(name=>e.getAttribute(name)),
      ...(e.getAttribute('aria-labelledby')||'').split(/\s+/).filter(Boolean).map(id=>document.getElementById(id)?.textContent),
      // Not the icons of other buttons, as in a clickable row.
      ...Array.from(e.querySelectorAll('img,[title],[aria-label]')).filter(i=>i.matches('img')||i.closest(controls)===e.closest(controls)).flatMap(i=>[i.getAttribute('alt'),i.getAttribute('title'),i.getAttribute('aria-label')])]).join(' ')};};
    const {label,blank}=await (await pressed()).evaluate(readLabel);
    newTab=blank&&s.op==='click'&&!s.popup&&!s.download&&!s.scopeRef;
    if (!allowDestructive && !(s.op==='press'&&/^(Escape|Tab|Home|End|Page(Up|Down)|Arrow(Up|Down|Left|Right))$/.test(s.value??'')) && sensitive(`${s.target} ${label}`)) throw unstarted('Possibile azione sensibile; richiede autorizzazione esplicita.');
  }
  if(s.op==='expand') {
    const state=await (await pressed()).evaluate(expansionState);
    if(state.open||!state.explicit&&state.panel==='open')return;
    if(!state.explicit&&(!state.panel||state.panel==='empty'))throw unstarted('Espansione senza stato verificabile: usare click e assert espliciti.');
    await pressOn();performed=true;
    await until(async remaining=>{
      const target=await current();
      if(s.withinRow&&await target.count()!==1)return false;
      const after=await target.evaluate(expansionState,undefined,{timeout:remaining});
      return after.open||['open','empty'].includes(after.panel);
    },t(),pause);return;
  }
  if(['fill','type','select'].includes(s.op))await usable(true);
  if(['hover','drag'].includes(s.op))await usable(false);
  if(s.op==='hover')await actor.hover({timeout:t()});
  else if(s.op==='focus')await actor.focus({timeout:t()});
  else if(s.op==='scroll')await actor.evaluate((e,delta)=>e.scrollBy({left:delta.x,top:delta.y,behavior:'instant'}),{x:s.x??0,y:s.y??0},{timeout:t()});
  else if (s.op === 'click') {
    if (s.popup) {
      const owner=typeof p.page==='function'?p.page():p;
      const popup = owner.waitForEvent('popup',{timeout:t()});
      await Promise.all([popup,pressOn()]);
      await (await popup).waitForLoadState('domcontentloaded',{timeout:t()});
    } else if (s.download) {
      const owner=typeof p.page==='function'?p.page():p;
      const [file]=await Promise.all([owner.waitForEvent('download',{timeout:t()}),pressOn()]);
      return {download:await saveDownload(file,t())};
    } else if(newTab) {
      // The batch continues in the tab opened by the link, unless a handler of
      // the page replaces the default behaviour.
      const owner=typeof p.page==='function'?p.page():p;
      const seen=await (await pressed()).evaluateHandle(e=>{const state={};e.ownerDocument.defaultView.addEventListener('click',event=>{state.event=event;},{capture:true,once:true});return state;}).catch(()=>null);
      const opened=owner.waitForEvent('popup',{timeout:t()}).catch(()=>null);
      await pressOn();
      // A slow computer can announce the tab late: a short wait is enough only
      // when the page held the link back.
      const held=await Promise.race([seen?.evaluate(state=>state.event?.defaultPrevented!==false).catch(()=>false),opened.then(()=>false)]);
      seen?.dispose().catch(()=>{});
      let limit;const late=new Promise(resolve=>{limit=setTimeout(resolve,Math.min(held?1000:5000,t()),null);});
      const tab=await Promise.race([opened,late]);clearTimeout(limit);
      await tab?.waitForLoadState('domcontentloaded',{timeout:t()});
    } else await pressOn();
  } else if (s.op === 'fill') {
    await typing(p,actor,s.value,t,()=>actor.fill(s.value || '',{timeout:t()}));
  }
  else if (s.op === 'dblclick') await pressOn('dblclick');
  else if (s.op === 'rightclick') await pressOn('click',{button:'right'});
  else if (s.op === 'type') {
    await typing(p,actor,s.value,t,()=>pinned?pinned.type(s.value,{timeout:t()}):l.pressSequentially(s.value,{timeout:t()}));
  }
  else if (s.op === 'upload') await actor.setInputFiles(s.files,{timeout:t()});
  else if (s.op === 'drag') {
    // Inside each prefer the item, then accept a drop zone shared by all items.
    let destination=locate(p,s.to,undefined,s.scope),matches=await destination.count();
    if(!matches&&s.scopeRef)matches=await (destination=locate(p,s.to)).count();
    if(matches!==1)throw unstarted(`Destinazione drag ${matches?'ambigua':'assente'} (${matches} elementi). Step non eseguito.`);
    await l.dragTo(destination,{timeout:t()});
  }
  else if (s.op === 'select') {
    let options;
    await appears(async()=>{
      const state=await (pinned??await current()).evaluate((e,wanted)=>{
        const off=o=>o.disabled||o.parentElement.matches('optgroup:disabled');
        if(!e.options)return {found:true};
        const plain=text=>text.replace(/\s+/g,' ').trim(),all=[...e.options];
        return {found:all.some(o=>!off(o)&&plain(o.label)===plain(wanted)),options:all.filter(o=>!o.hidden).slice(0,20).map(o=>({label:plain(o.label).slice(0,60),cut:plain(o.label).length>60,disabled:off(o)})),total:all.length};
      },s.value,{timeout:t()});
      options=state;return state.found;
    },'Opzione assente o disabilitata').catch(error=>{
      if(options?.options)error.cortexOptions=[...options.options.map(({label,cut,disabled})=>redactVisible(hideTypedText(contextOf(p),label,cut))+(disabled?' (disabilitata)':'')),...(options.total>20?[`… ${options.total} opzioni`]:[])];
      throw error;
    });
    await actor.selectOption({label:s.value},{timeout:t()});
  }
  else if (s.op === 'press') await actor.press(s.value || 'Enter',{timeout:t()});
  else if (['check','uncheck'].includes(s.op)) {
    // Playwright repeats the click when a handler replaces the control with an
    // unchanged one. Click once, then only read: refs and each follow their node.
    const wanted=s.op==='check',fixed=pinned&&(!s.withinRow||s.target.startsWith('ref:'));
    if(await (await pressed()).isChecked()===wanted)return;
    await pressOn();performed=true;
    await until(async remaining=>fixed?await pinned.isChecked()===wanted:await (await current()).count()===1&&await l.isChecked({timeout:remaining})===wanted,t(),pause);
  }
  } catch(error) {
    // Like a locator, resolve a row re-rendered before the action. Playwright
    // reports a detached node only while the action has not been performed.
    if(!s.withinRow||performed||s.target.startsWith('ref:')||!/not attached to the DOM/i.test(error.message))throw error;
    retry=true;
  } finally {for(const handle of new Set([pinned,node]))if(handle)void handle.dispose().catch(()=>{});}
  if(retry)return execute(p,s,allowDestructive,t(),describeMatches,describeMissing,findTarget,settled,saveDownload);
}

export function createCortexEngine({getSession,getBrowserSession,selectPage,screenshotPath,captureScreenshot,proxyFactory=createCortexProxy,resolveConfig=configFor,features=resolveFeatures({env:{}}),budget=createBudget(),terminateTarget}) {
  let revision = 0, currentConfig, active = false, lastFailure = null, queue = Promise.resolve();
  let proxyPromise=null,callDeadline=Infinity;
  // Dialog answers, simulated responses and offline mode live for one batch only.
  let batch={plans:[],mocks:[],pages:new Set(),offline:false,allowDestructive:false};
  const dialogs=[],traffic=new WeakMap(),arriving=new WeakMap();
  const refHints=new Map(),pendingRequests=new WeakMap(),histories=new WeakMap(),settleUnread=new WeakMap(),trackers=new WeakMap();
  const contexts = new WeakSet(), watched = new WeakSet(), owned = new WeakSet(), blockedPages = new WeakSet(), responsePolicies = new WeakMap(), errors = [];
  const extraTools=extendedDefinitions(features);
  const definitions=[...structuredClone(cortexToolDefinitions),...extraTools];
  Object.assign(definitions.find(d=>d.name==='cortex_debug').inputSchema.properties,{preflight:{type:'boolean',description:'Con project_path e url opzionale, senza sessionId.'},url:{type:'string',maxLength:4096}});
  if(features.modules.includes('diagnostic'))definitions.find(d=>d.name==='cortex_open').inputSchema.properties.capture={type:'boolean'};
  if(features.modules.length) {
    definitions.find(d=>d.name==='cortex_debug').inputSchema.properties.operationId={type:'string',minLength:1,maxLength:128};
    definitions.find(d=>d.name==='cortex_debug').inputSchema.properties.pages={type:'boolean'};
  }
  let extensions=null;
  const operationLedger=new OperationLedger(budget);
  const extended=()=>extensions??=createExtensions({features,budget,origins:()=>currentConfig.origins,locate,peek,documentFor,operationLedger,terminateTarget});
  const push = entry => {
    // Repeated background failures must not evict useful diagnostic categories.
    const index=errors.findIndex(previous=>previous.type===entry.type&&previous.status===entry.status);
    if(index>=0){const [previous]=errors.splice(index,1);entry={...entry,count:(previous.count||1)+1};}
    errors.push(entry);if(errors.length>30)errors.shift();
  };
  // Path only, without its parameters: like a query string they can carry personal data or credentials.
  const originOf=url=>{try{return new URL(url).origin;}catch{return '';}};
  // The origin alone says enough of an address that cannot be checked.
  const originOnly=line=>line.replace(/^((?:https?:\/\/[^/]+)?\/).+$/,'$1…');
  const redactIn=(frame,texts,ms=500)=>Promise.race([frame.evaluate(readCortexPage,{mode:'redact',texts,prefix:'s'+(++revision)}).catch(()=>null),sleep(ms)]);
  // An address can carry a credential of the page, which can leave right after.
  function failedRequest(p,request) {
    const method=request.method(),path=requestPath(request.url(),p.url());
    return {short:`${method} ${originOnly(path)}`,async checked() {
      let texts=[path];
      // That of a document is the address of the page, shown anyway.
      if(!request.isNavigationRequest())for(const frame of p.frames()) {
        const safe=await redactIn(frame,texts);
        if(safe)texts=safe;else if(!frame.isDetached()||frame===request.frame())return;
      }
      return `${method} ${texts[0]}`;
    }};
  }
  const requestPath=(url,page)=>{try{const target=new URL(url);return ((target.origin===originOf(page)?'':target.origin)+target.pathname.split('/').map(part=>redactVisible(part.replace(/;.*/,';…'))).join('/')).slice(0,4000);}catch{return '';}};
  const reloading=(page,doc)=>[...pendingRequests.get(page)?.frames.values()??[]].some(({frame})=>frame===doc);
  const idlePause=owner=>ms=>new Promise(resolve=>{
    const waiting=pendingRequests.get(owner)?.waiting,done=()=>{clearTimeout(timer);waiting?.delete(done);resolve();},timer=setTimeout(done,ms);
    waiting?.add(done);
  });
  function watch(p) {
    if(features.modules.length)extended().watch(p);
    if (watched.has(p)) return;
    watched.add(p);batch.pages.add(p);
    const requests=new Set();requests.revision=0;requests.waiting=new Set();requests.frames=new Map();pendingRequests.set(p,requests);
    // The next document of an inner frame, until it replaces the one shown.
    const settledFrame=match=>{for(const [request,item] of requests.frames)if(match(request,item))requests.frames.delete(request);for(const wake of [...requests.waiting])wake();};
    p.on('request',r=>{if(!r.isNavigationRequest())return;try{const frame=r.frame();if(frame===p.mainFrame())return;
      // Only the last one counts: a redirect, or a newer choice, replaces it.
      for(const [old,item] of requests.frames)if(item.frame===frame)requests.frames.delete(old);
      requests.frames.set(r,{frame});}catch{/* a new tab */}});
    // Before the answer it is the old document changing its own address.
    p.on('response',response=>{const item=requests.frames.get(response.request());if(item)item.answered=true;});
    p.on('framenavigated',done=>settledFrame((r,{frame,answered})=>frame===done&&answered));p.on('framedetached',done=>settledFrame((r,{frame})=>frame===done));
    p.on('requestfinished',done=>{if(requests.frames.has(done))setTimeout(()=>settledFrame(r=>r===done),500).unref?.();});p.on('requestfailed',done=>settledFrame(r=>r===done));
    p.on('request',r=>{if(['xhr','fetch'].includes(r.resourceType())){requests.add(r);requests.revision++;}});
    const finished=r=>{if(!requests.delete(r))return;requests.revision++;if(!requests.size)for(const wake of [...requests.waiting])wake();};
    p.on('requestfinished',finished);p.on('requestfailed',finished);
    // A new document leaves the responses of the previous one behind.
    let leaving=0;const started=new WeakMap(),documents=[],recent=[];
    p.on('request',request=>{if(request.resourceType()==='fetch'){recent.push(request);if(recent.length>200)recent.shift();}});
    p.on('request',request=>started.set(request,performance.now()));
    p.on('request',request=>{if(request.isNavigationRequest()&&request.frame()===p.mainFrame())documents.push(request);});
    p.on('requestfailed',request=>{const index=documents.indexOf(request);if(index>=0)documents.splice(index,1);});
    // A download or an empty answer fails its request: the page stays.
    p.on('domcontentloaded',()=>{
      const index=documents.findLastIndex(request=>answered.has(request));
      if(index>=0){leaving=started.get(documents[index]);documents.splice(0,index+1);}
      for(const request of [...requests])if(started.get(request)<leaving){finished(request);ended(request);}
    });
    const history=pageHistory();histories.set(p,history);
    const record=(type,status,counted,request)=>{history.add(type,status,counted,request&&failedRequest(p,request));push({type,...(status?{status}:{})});};
    p.on('pageerror',error=>{record('pageerror');extensions?.capture.autoEvent(p,'pageerror',error);});
    p.on('console',m=>{
      if(m.type()==='error'){record('console');if(/^Failed to load resource/.test(m.text()))history.resourceLine();extensions?.capture.autoEvent(p,'console',m);}
      if(m.type()==='warning')history.add('warning');
    });
    // A navigation or the page itself cancels requests: not an error to report.
    p.on('requestfailed',request=>{record('network',undefined,request.failure()?.errorText!=='net::ERR_ABORTED',request);extensions?.capture.autoEvent(p,'failed',request);});
    p.on('response',r=>{
      if(r.status()>=400)record('http',r.status(),true,r.request());
      if(r.status()>=400||extensions?.capture.auto?.expected)extensions?.capture.autoEvent(p,'response',r);
    });
    p.on('crash',()=>history.add('crash'));
    const load={active:new Set(),last:performance.now()};traffic.set(p,load);
    // An event stream stays open as long as the page: its headers are the answer.
    p.on('response',response=>{if(/^text\/event-stream/i.test(response.headers()['content-type']??'')){finished(response.request());load.active.delete(response.request());}});
    const ended=request=>{load.active.delete(request);load.last=performance.now();};
    p.on('request',request=>{load.active.add(request);load.last=performance.now();});
    p.on('requestfinished',ended);p.on('requestfailed',ended);
    const over=new WeakSet();for(const event of ['requestfinished','requestfailed'])p.on(event,request=>over.add(request));
    const answered=new WeakSet();p.on('response',response=>answered.add(response.request()));
    // CDP and Playwright share no request ID: the measured offsets, copied from
    // the same response, tell equal requests apart. When in doubt release none,
    // rather than one still loading.
    settleUnread.set(p,{
      find({url,method,timing}) {
        const matches=recent.filter(r=>answered.has(r)&&r.method()===method&&r.url().split('#')[0]===url);
        const same=timing?matches.filter(r=>{const own=r.timing();return own.requestStart===timing.sendStart&&own.responseStart===timing.receiveHeadersEnd;}):matches;
        return same.length===1?same[0]:undefined;
      },
      settle(request){finished(request);ended(request);},
      resume(request) {
        if(over.has(request)||started.get(request)<leaving)return;
        requests.add(request);requests.revision++;load.active.add(request);load.last=performance.now();
      }
    });
    p.on('framenavigated',frame=>{load.last=performance.now();if(frame===p.mainFrame())history.add('navigation');});
    // Same answer as Playwright without listeners, but visible to the caller.
    p.on('dialog',dialog=>{
      const type=dialog.type(),said=redactVisible(dialog.message()).slice(0,200),message=redactVisible(hideTypedText(p.context(),dialog.message())).slice(0,200);
      // The page being left does not use what was meant for the next one.
      const plan=type==='beforeunload'?{accept:true}:batch.leaving===p?undefined:batch.plans.shift();
      const blocked=Boolean(plan?.accept&&type!=='beforeunload'&&!batch.allowDestructive&&sensitive(said));
      const accept=Boolean(plan?.accept&&!blocked);
      if(active&&dialogs.length>=5)batch.omitted=(batch.omitted??0)+1;
      else if(active)dialogs.push({type,message,action:blocked?'blocked-sensitive':accept?'accepted':'dismissed'});
      void (accept?dialog.accept(plan.text):dialog.dismiss()).catch(()=>{});
    });
  }
  async function responsePolicy(p) {
    if(!responsePolicies.has(p)) {
      const pending=(async()=>{
      // Chromium/Playwright skips the route callback for redirected requests.
      // Check Location BEFORE the browser follows it, including chained redirects.
      const cdp=await p.context().newCDPSession(p);
      cdp.on('Fetch.requestPaused',event=>{
        void (async()=>{
          const location=event.responseHeaders?.find(h=>h.name.toLowerCase()==='location')?.value;
          if(active && event.responseStatusCode>=300 && event.responseStatusCode<400 && location) {
            let destination='';
            try {destination=new URL(location,event.request.url).href;} catch { /* fail closed */ }
            if(!permitted(destination,currentConfig.origins)) {
              blockedPages.add(p);push({type:'blocked_redirect'});
              await cdp.send('Fetch.failRequest',{requestId:event.requestId,errorReason:'BlockedByClient'});return;
            }
          }
          if(active&&extensions?.capture.active?.bodies){
            // Optional diagnostics must never strand a response after the origin check.
            try{if(await extensions.capture.responseBody(cdp,event,p))return;}
            catch{if(extensions.capture.active)extensions.capture.active.listenerErrors++;}
          }
          await cdp.send('Fetch.continueResponse',{requestId:event.requestId});
        })().catch(()=>{}); // A page/context close also invalidates paused requests.
      });
      const unread=trackUnreadResponses(cdp,{find:entry=>settleUnread.get(p)?.find(entry),settle:request=>settleUnread.get(p)?.settle(request),resume:request=>settleUnread.get(p)?.resume(request)});
      // Not awaited, like the command below, but in order before the next document.
      if(!trackers.has(p)){void p.addInitScript(bodiesScript).catch(()=>{});for(const frame of p.frames())void frame.evaluate(bodiesScript).catch(()=>{});}
      trackers.get(p)?.stop();trackers.set(p,unread);
      // Not awaited: the first navigation of a popup can hold back its reply.
      void cdp.send('Network.enable').catch(()=>{});
      try {await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Response'}]});}
      catch(error) {unread.stop();await cdp.detach().catch(()=>{});throw error;}
      p.once('close',()=>{unread.stop();void cdp.detach().catch(()=>{});});
      return cdp;
      })();
      responsePolicies.set(p,pending);
      void pending.catch(()=>{if(responsePolicies.get(p)===pending)responsePolicies.delete(p);});
    }
    return responsePolicies.get(p);
  }
  async function guard(session) {
    owned.add(session.page); watch(session.page);
    await responsePolicy(session.page);
    if (contexts.has(session.context)) return;
    contexts.add(session.context);
    // The first document of a new tab is answered before the tab is announced.
    const early=[],opening=new Map();arriving.set(session.context,opening);
    // Such a tab is already loading, though nothing announces it yet.
    session.context.on('request',request=>{if(request.isNavigationRequest())try {request.frame();}catch {opening.set(request,performance.now());}});
    // Once answered it still counts until the tab is announced, a moment later.
    const settling=new Set();
    session.context.on('response',response=>{const request=response.request();if(!opening.has(request))return;try {request.frame();opening.delete(request);}catch {settling.add(request);}});
    session.context.on('requestfailed',request=>{opening.delete(request);settling.delete(request);});
    const arrived=(request,status)=>{
      if(!request.isNavigationRequest())return;
      try {request.frame();}catch {early.push({url:request.url(),method:request.method(),status,at:performance.now()});if(early.length>20)early.shift();}
    };
    session.context.on('response',response=>{if(response.status()>=400)arrived(response.request(),response.status());});
    session.context.on('requestfailed',request=>{if(request.failure()?.errorText!=='net::ERR_ABORTED')arrived(request);});
    session.context.on('page',p=>{
      for(const request of settling)try {if(request.frame().page()===p){opening.delete(request);settling.delete(request);}}catch {/* another tab */}
      // Newer browsers announce the tab before its address is known.
      const url=p.url().split('#')[0],index=early.findIndex(entry=>performance.now()-entry.at<10000&&(entry.url.split('#')[0]===url||!url&&early.length===1||!entry.status&&/^chrome-error:/.test(url)));
      if(index>=0) {
        const [entry]=early.splice(index,1);if(active)watch(p);
        histories.get(p)?.add(entry.status?'http':'network',entry.status,true,{short:`${entry.method} ${requestPath(entry.url,'')}`,checked:async()=>undefined});
      }
      if(active) { watch(p);void responsePolicy(p).catch(()=>push({type:'policy_error'})); }
      void p.opener().then(opener=>{
        if (active && opener && owned.has(opener)) { owned.add(p); watch(p); selectPage(session.target,p); }
      }).catch(()=>{});
    });
    await session.context.route('**/*',async route=>{
      const request = route.request();
      if (!active) return route.fallback();
      // The very first popup request can have no frame/page yet. Validate its
      // origin before trying to attribute it, otherwise it bypasses the guard.
      if (!permitted(request.url(),currentConfig.origins)) {
        try {if(request.isNavigationRequest()) blockedPages.add(request.frame().page());} catch { /* popup frame not created yet */ }
        push({type:'blocked_request'});return route.abort('blockedbyclient');
      }
      let p;
      try { p = request.frame().page(); } catch { return route.fallback(); }
      if (!owned.has(p)) {
        const opener = await p.opener();
        if (!opener || !owned.has(opener)) return route.fallback();
        owned.add(p); watch(p);
      }
      try { await responsePolicy(p); }
      catch {push({type:'policy_error'});return route.abort('blockedbyclient').catch(()=>{});}
      const mock=(!batch.leaving||request.isNavigationRequest()||request.frame().page()!==batch.leaving)&&batch.mocks.findLast(item=>item.url===request.url()&&(!item.method||item.method===request.method()));
      if(mock)return route.fulfill({status:mock.status??200,body:mock.body,headers:{'content-type':/^\s*[[{]/.test(mock.body)?'application/json':/^\s*</.test(mock.body)?'text/html; charset=utf-8':'text/plain; charset=utf-8',
        'access-control-allow-origin':request.headers().origin??'*','access-control-allow-credentials':'true'}});
      // Exact Cortex origins govern this flow, including cross-origin redirects and assets.
      return route.continue();
    });
  }
  async function inScope(p) {
    if(blockedPages.has(p)) throw fail('Navigazione esterna agli origin consentiti bloccata.');
    // Newer Chromium announces a popup before its first document: no address yet.
    if (['','about:blank'].includes(p.url())) return;
    if (!permitted(p.url(),currentConfig.origins)) throw fail('Navigazione esterna agli origin consentiti bloccata.');
  }
  async function launchProxy() {
    if(!proxyPromise) {
      const pending=Promise.resolve().then(()=>proxyFactory(()=>push({type:'blocked_proxy'})));
      proxyPromise=pending;
      void pending.catch(()=>{if(proxyPromise===pending)proxyPromise=null;});
    }
    const proxy=await proxyPromise;proxy.setPolicy(true,currentConfig.origins);return proxy;
  }
  async function session(checkScope=true) {
    const proxy=await launchProxy();
    const s = await getSession({...currentConfig.launch,proxy:proxy.proxy});
    if(!s.cortexProxy) throw fail('Chiudere il browser legacy o CDP e avviare Cortex prima, per attivare la policy di rete.');
    await guard(s); if(checkScope) await inScope(s.page); return s;
  }
  async function documentFor(p,frame,timeout=timeLeft(callDeadline,8000)) {
    let document=p;
    for(const selector of frame?.split('>>>')??[]) {
      const locator=document.locator(selector.trim());
      if(await locator.count()!==1)throw fail('Iframe assente o ambiguo.');
      const handle=await locator.elementHandle({timeout});
      document=await handle.contentFrame();await handle.dispose();
      if(!document)throw fail('Iframe non disponibile.');
      await inScope(document);
    }
    return document;
  }
  async function peek(p,options={}) {
    const {frame,locator,fresh,...projection}=options;
    const deadline=Math.min(callDeadline,performance.now()+(options.timeout||8000));
    const doc=await documentFor(p,frame,timeLeft(deadline));
    const owner=typeof doc.page==='function'?doc.page():doc;
    const readyCheck=options.mode!=='candidates'&&options.waitForReady!==false;
    const quota={ms:2000};
    let data,observedTotal,waiting,renders=0;
    for(let attempt=0;attempt<3;attempt++) {
      try {
      await doc.waitForLoadState('domcontentloaded',{timeout:timeLeft(deadline)});await inScope(doc);
      do {
        const late=readyCheck&&renders<3&&await trackers.get(owner)?.confirm(deadline-500,quota);
        // fresh: nothing has shown the result of the last action yet.
        const moving=reloading(owner,doc),pending=moving||pendingRequests.get(owner)?.size>0,loading=readyCheck&&(late||pending||fresh&&data===undefined);
        if(readyCheck)await until(()=>!pendingRequests.get(owner)?.size&&!reloading(owner,doc),timeLeft(deadline),idlePause(owner)).catch(error=>{
          if(error.name==='TimeoutError')error.cortexMessage='Richieste ancora attive allo scadere del timeout. Se la pagina le tiene aperte (long-polling) usare waitForReady:false.';
          throw error;
        });
        if(moving)await doc.waitForLoadState('domcontentloaded',{timeout:timeLeft(deadline)});
        // A page that polls would start a new request during every wait.
        if(loading&&renders++<3) {
          // The timers of the page may be simulated: ours limits the wait.
          const shown=doc.evaluate(rendered,pending?0:fresh==='opened'?14:fresh==='idle'?30:0);shown.catch(()=>{});
          await Promise.race([shown,sleep(timeLeft(deadline,150))]);
          if(await trackers.get(owner)?.confirm(deadline-500,quota))await Promise.race([doc.evaluate(rendered,0).catch(()=>{}),sleep(150)]);
        }
        const settings={...projection,...(options.mode==='list'?{mode:'controls'}:{}),readyCheck,prefix:'s'+(++revision)};
        data=await answeredBy(deadline,locator?locator.evaluateAll(readCortexPage,settings):doc.evaluate(readCortexPage,settings));timeLeft(deadline);
        waiting=data.waiting;
        if(options.expectTotal!==undefined&&Number.isInteger(data.total))observedTotal=data.total;
        if(!data.cortexWaiting&&(!readyCheck||!pendingRequests.get(owner)?.size&&!reloading(owner,doc)))break;
        await domPause(doc)(Math.min(40,timeLeft(deadline)));
      }while(true);
      break;
      }
      catch(error) {
        if(error.name==='TimeoutError')error.waiting=waiting;
        if(error.name==='TimeoutError'&&options.expectTotal!==undefined) {
          // Only in-budget count samples, never records, survive this read.
          // Busy/network-blocked reads may have produced no valid count at all.
          error.cortexMessage=`Timeout extract: expectTotal=${options.expectTotal}; ${observedTotal===undefined?'nessun totale visibile osservato entro il timeout':`ultimo totale visibile=${observedTotal} (campione precedente, non stato corrente)`}. Nessun record restituito dallo step.`;
        }
        if(/CortexScopeStale/.test(error.message))throw fail('Scope each sostituito o rimosso durante la lettura.');
        if(/CortexScopeMissing/.test(error.message))throw fail('Scope non trovato (0 elementi). Omettere scope o usare un contenitore CSS verificato.');
        const ambiguousScope=error.message.match(/CortexScopeAmbiguous:(\d+)/);
        if(ambiguousScope)throw fail(`Scope ambiguo (${ambiguousScope[1]} elementi). Restringere scope; per gruppi ripetuti usare items o each.`);
        if(/CortexReadField/.test(error.message))throw fail('read non restituisce i valori dei campi: usare expect_value o expect_checked.');
        if(/CortexFieldAmbiguous/.test(error.message))throw fail('Campo ambiguo: restringere il selettore.');
        if(/CortexRecordTooLarge/.test(error.message))throw Object.assign(fail('Record oltre il budget disponibile. Ridurre fields o maxLength oppure separare le letture.'),{cortexTooLarge:true});
        const cutGroup=error.message.match(/CortexGroupTooLarge:(\d+)/);
        if(cutGroup)throw fail(`Gruppo each oltre il budget: nessuna azione del gruppo eseguita. Ridurre fields o maxLength oppure usare limit:${cutGroup[1]} e proseguire con offset.`);
        if(attempt===2||!replaced(error))throw error;
        observedTotal=undefined;waiting=undefined;
      }
    }
    await inScope(doc);
    await checkHeld(owner.context());
    const shown=(text,label,cut)=>redactRow(hideTypedText(owner.context(),text,cut),label);
    // What the next steps use as it is, not text of the page.
    const fixed=new Set(['ref','role','ariaRole']);
    const clean=(value,key)=>typeof value==='string'?key==='href'?hideInLink(owner.context(),redactRow(value)):fixed.has(key)?redactRow(value):shown(value.replace(/\x02$/,''),undefined,value.endsWith('\x02')):Array.isArray(value)?value.map(item=>clean(item,key)):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clean(v,k)])):value;
    const {labels,records,cut,...content}=data,cleaned=clean(content);
    const links=new Set(options.fields?.filter(({attribute})=>attribute==='href').map(({name})=>name));
    if(records)cleaned.records=records.map((record,i)=>Object.fromEntries(Object.entries(record).map(([name,value])=>[name,typeof value!=='string'?value:name==='ref'?value:links.has(name)?hideInLink(owner.context(),redactRow(value)):shown(value,labels?.[i]?.[name],record.truncatedFields?.includes(name))])));
    if(data.text)cleaned.text=data.text.map((text,i)=>shown(text,labels[i],data.cut?.[i]));
    if(options.waitForReady===false){cleaned.pending=true;cleaned.incomplete=true;}
    for(const control of [...(cleaned.controls||[]),...(cleaned.candidates||[])])refHints.set(control.ref,control);
    while(refHints.size>5000)refHints.delete(refHints.keys().next().value);
    // One role per control: the accessible one, which role: targets accept.
    if(['actions','list'].includes(options.mode))cleaned.controls=cleaned.controls.map(({role,ariaRole,...control})=>{
      const {ref,...rest}=control;return {ref,role:ariaRole??role,...rest};
    });
    return {url:safeUrl(doc.url()),...cleaned};
  }
  function diagnose(page,since,error,step,report){
    return compactDiagnosis(error,step,report,pendingRequests.get(page)?.size,histories.get(page)?.recentIssue(since));
  }
  async function observe(p,options,tool) {
    const since=histories.get(p)?.sequence;
    try { return {state:await peek(p,options)}; }
    catch(error) {
      const observationError=errorInfo(error);
      if(error.name==='TimeoutError'){
        const diagnosis=diagnose(p,since,error);
        if(diagnosis)observationError.diagnosis=diagnosis;
      }
      lastFailure={tool,phase:'observation',error:observationError};
      return {observationError};
    }
  }
  async function describeMatches(doc,locator,matches,timeout) {
    const deadline=Math.min(callDeadline,performance.now()+timeout);
    const handles=[];
    try {
      for(let index=0;index<Math.min(matches,5);index++) {
        const handle=await locator.nth(index).elementHandle({timeout:timeLeft(deadline,1000)});if(handle)handles.push(handle);
      }
      const data=await peek(doc,{mode:'candidates',nodes:handles,timeout:timeLeft(deadline)});return data.candidates;
    } finally {await Promise.all(handles.map(handle=>handle.dispose().catch(()=>{})));}
  }
  // Playwright hasText also reads hidden text: match rows on what a user sees.
  async function findTarget(doc,step) {
    if(!step.withinRow)return locate(doc,step.target,undefined,step.scope);
    const base=step.scope?doc.locator(step.scope):doc;
    const rows=await base.locator(rowSelector).evaluateAll(readCortexPage,{mode:'rows',withinRow:step.withinRow,prefix:'s'+(++revision)});
    return locate(doc,step.target,rows,step.scope);
  }
  // A comparable value when nothing is loading, otherwise null.
  async function settled(doc) {
    // An answer kept until now can be under reading.
    await trackers.get(typeof doc.page==='function'?doc.page():doc)?.confirm(0);
    const load=traffic.get(typeof doc.page==='function'?doc.page():doc);
    if(!load||load.active.size)return null;
    const elements=await doc.evaluate(()=>document.readyState!=='complete'||globalThis.jQuery?.active>0||
      [...document.querySelectorAll('[aria-busy="true"]')].some(e=>e.getClientRects().length)?null:document.getElementsByTagName('*').length);
    return elements===null?null:`${load.last}:${elements}`;
  }
  async function saveDownload(download,timeout) {
    const directory=currentConfig.artifacts??path.dirname(screenshotPath('cortex'));
    await fs.mkdir(directory,{recursive:true,mode:0o700});
    const name=path.basename(download.suggestedFilename()).replace(/[^\p{L}\p{N}._-]+/gu,'_').slice(-80);
    const file=path.join(directory,`${randomUUID()}-${name}`);
    let timer;
    try {
      await Promise.race([download.saveAs(file),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(fail('Download non completato entro il timeout.'),{name:'TimeoutError'})),timeout);})]);
    }catch(error){await download.cancel().catch(()=>{});throw error.cortexMessage?error:fail('Download non riuscito.');}
    finally{clearTimeout(timer);}
    return {file,bytes:(await fs.stat(file)).size};
  }
  // Only ordinary files of the folders chosen for uploads reach the page: a
  // project also contains configuration files with credentials.
  async function uploadFiles(value) {
    const roots=await Promise.all([currentConfig.artifacts,...currentConfig.uploads??[]].filter(Boolean).map(canonicalPath));
    return Promise.all(value.split('|').map(async item=>{
      const file=await canonicalPath(path.resolve(currentConfig.project??'',item.trim()));
      const allowed=roots.some(root=>{
        const relative=path.relative(root,file);
        return relative&&!path.isAbsolute(relative)&&!relative.split(path.sep).some(part=>part.startsWith('.'));
      });
      if(!allowed)throw unstarted('upload: file non ammesso. Usare file non nascosti nella cartella artifact o in CORTEX_UPLOAD_ROOTS.');
      if(!(await fs.stat(file).catch(()=>null))?.isFile())throw unstarted('upload: file non trovato.');
      return file;
    }));
  }
  // Chromium keeps a document cut off by the server in the loading state. Fail
  // when its request does; goto keeps precedence for the errors it reports.
  async function navigate(p,url,timeout) {
    let failed,timer;
    const cut=new Promise((_,reject)=>{
      failed=request=>{
        if(!request.isNavigationRequest()||request.frame()!==p.mainFrame()||request.failure()?.errorText==='net::ERR_ABORTED')return;
        timer??=setTimeout(()=>reject(fail('Documento interrotto dal server durante il caricamento; riaprire la pagina.')),250);
      };
    });
    p.on('requestfailed',failed);
    const loading=p.goto(url,{waitUntil:'domcontentloaded',timeout});loading.catch(()=>{});
    try {return await Promise.race([loading,cut]);}
    finally {clearTimeout(timer);p.off('requestfailed',failed);}
  }
  // Where the next `errors` starts from: the last list, so that what fails
  // between two calls is not lost.
  const unreported=new WeakMap();
  async function pageStep(p,{context,target},step,timeout,before,marks,confirmed) {
    const {op,value}=step;
    if(op==='close') {
      const others=context.pages().filter(page=>page!==p&&!page.isClosed());
      if(!others.length)throw unstarted('close: nessun popup aperto, la pagina è l’unica della sessione.');
      const opener=await p.opener();
      await p.close();selectPage(target,others.includes(opener)?opener:others.at(-1));return;
    }
    if(op==='reload')await p.reload({waitUntil:'domcontentloaded',timeout});
    else if(op==='back'||op==='forward') {
      const url=p.url(),options={waitUntil:'domcontentloaded',timeout};
      // A null response is also normal for a history change in the same document.
      if(!await (op==='back'?p.goBack(options):p.goForward(options))&&p.url()===url)throw fail('Nessuna pagina in questa direzione della cronologia.');
    }
    else if(op==='dialog')batch.plans.push({accept:value.startsWith('accept'),text:value.startsWith('accept:')?value.slice(7):undefined});
    else if(op==='mock'){if(step.response)batch.mocks.push({...step.response,body:value??''});else batch.mocks.length=0;}
    else if(op==='offline'){batch.offline=value==='on';await context.setOffline(batch.offline);await nextFrame(p);}
    else {
      // Every page of the flow counts, including an opener and closed popups.
      const pages=new Set([...before.keys(),...batch.pages,p]),found={},notes=[],from=page=>value==='all'?undefined:op==='errors'?before.listed?.has(page)?before.listed.get(page):marks===before?before.earlier.get(page):before.get(page):before.get(page);
      const pending=()=>[...pages].reduce((total,page)=>total+(page.isClosed()?0:pendingRequests.get(page)?.size??0),0);
      const others=()=>[...pages].reduce((total,page)=>total+(page.isClosed()?0:traffic.get(page)?.active.size??0),0)-pending()+[...arriving.get(context)?.values()??[]].filter(at=>performance.now()-at<10000).length;
      // Console and network events precede this answer on the same connection.
      // A page still running its script can be about to fail.
      const limit=performance.now()+timeout-200;let silent=false;
      const delivered=()=>Promise.all([...pages].filter(page=>!page.isClosed()).map(page=>{
        let timer;
        return Promise.race([page.evaluate(()=>0).catch(()=>0),new Promise(resolve=>{timer=setTimeout(resolve,Math.max(100,limit-performance.now()),'silent');})]).then(answer=>{clearTimeout(timer);silent||=answer==='silent';});
      }));
      // The answer to the last action may still be on its way.
      if(op==='errors') {
        // The same reading asked for the fourth time meanwhile is a page that
        // polls: it always has a new one, only the others are worth waiting for.
        // Alike but not the same, they can be a series of savings: it is waited
        // for longer, and an answer that does not wait for its end says so.
        const repeats=new Map(),watched=new Set(),exact=request=>`${request.method()} ${request.url().split('#')[0]}`,key=request=>exact(request).split('?')[0]+' *';
        let since=performance.now(),series=false;
        const polled=request=>{
          if(request.method()==='GET'&&repeats.get(exact(request))>3)return true;
          return repeats.get(key(request))>3&&performance.now()-begun>=5000&&(series=true);
        };
        const asked=request=>{for(const name of [exact(request),key(request)])repeats.set(name,(repeats.get(name)??0)+1);ended(request);},ended=request=>{if(!polled(request))since=performance.now();};
        const listen=()=>{for(const page of pages)if(!watched.has(page)){watched.add(page);page.on('request',asked);page.on('requestfinished',ended);page.on('requestfailed',ended);}};
        const busy=()=>[...pages].some(page=>!page.isClosed()&&[...pendingRequests.get(page)??[]].some(request=>!polled(request)));
        const answered=()=>[...pages].some(page=>(marks.has(page)||!page.isClosed())&&histories.get(page)?.requests(marks.get(page)).lines.length);
        let verified=false,expired=false;
        const begun=performance.now(),first=[...pages].flatMap(page=>[...pendingRequests.get(page)??[]].map(request=>[page,request]));
        const quotas=new Map([...pages].map(page=>[page,{ms:2000}]));
        // One more round if a request started while the last one was ending.
        try {
        do {
        await until(()=>{
          for(const page of batch.pages)pages.add(page);
          listen();
          // A failure after the last action, whose result was verified, is the
          // answer once the requests open until now have ended: a page that
          // polls always has a new one.
          if(confirmed&&answered()&&!first.some(([page,request])=>!page.isClosed()&&pendingRequests.get(page)?.has(request)))return verified=true;
          // Images, scripts and documents can fail too, but a video never ends.
          if(busy()||others()>0&&performance.now()-begun<3000)return false;
          // Check that no request follows after a debounce.
          return performance.now()-since>=100;
        },Math.max(150,timeout-500-(performance.now()-begun))).catch(error=>{if(error.name!=='TimeoutError')throw error;expired=true;});
        await Promise.all([...pages].filter(page=>!page.isClosed()).map(page=>trackers.get(page)?.confirm(begun+timeout-500,quotas.get(page))));
        await delivered();
        }while(!verified&&!expired&&!silent&&(busy()||others()>0&&performance.now()-begun<3000));
        if(series)notes.push('richieste ripetute: esito delle prossime non atteso');
        }finally{for(const page of watched){page.off('request',asked);page.off('requestfinished',ended);page.off('requestfailed',ended);}}
      }
      if(op!=='errors') {
        await delivered();
        if(silent)throw Object.assign(fail('La pagina non risponde: impossibile escludere errori.'),{name:'TimeoutError'});
      }
      for(const page of pages)for(const [kind,total] of histories.get(page)?.issues(from(page))??[])found[kind]=(found[kind]??0)+total;
      if(op==='errors') {
        const lines=new Map();let omitted=0;
        for(const page of batch.pages)pages.add(page);
        await Promise.race([Promise.all([...pages].map(page=>histories.get(page)?.checked())),sleep(1000)]);
        for(const page of pages) {
          const history=histories.get(page),since=from(page);if(!history)continue;
          const failed=history.requests(since);omitted+=failed.omitted;
          for(const line of failed.lines)lines.set(line,(lines.get(line)??0)+1);
          // Only for requests listed here: a new tab can fail before being watched.
          if(found.console)found.console-=Math.min(history.resourceLines(since),failed.lines.length+failed.omitted);
        }
        for(const line of [...lines.keys()].slice(20)){omitted+=lines.get(line);lines.delete(line);}
        // An address can carry what was typed in the page.
        // The status and the method are not: a short one could match them.
        const heads=[...lines.keys()].map(line=>line.match(/^\S+ \S+ /)?.[0]??'');
        let texts=[...lines.keys()].map((line,i)=>hideTyped(context,line.slice(heads[i].length)));const totals=[...lines.values()],checkedBy=performance.now()+1000;
        if(texts.length)for(const page of pages)for(const frame of page.isClosed()?[]:page.frames()) {
          const left=checkedBy-performance.now(),safe=left>0?await redactIn(frame,texts,Math.min(500,left)):null;
          if(safe)texts=safe;else if(!frame.isDetached())texts=texts.map(originOnly);
        }
        // One line each, whatever the address contains.
        texts=texts.map((line,i)=>(heads[i]+line.replace(/[\u0000-\u001f\u007f\u2028\u2029]/g,encodeURIComponent)).slice(0,200));
        // Failures of earlier calls that nobody has listed are only counted here.
        const older=value==='all'||marks===before||before.listed?0:[...before.keys()].reduce((sum,page)=>sum+(before.get(page)?.failures??0)-(before.earlier.get(page)?.failures??0),0);
        if(older>0)notes.push(`richieste fallite prima di questo batch: ${older} (errors all)`);
        before.listed??=new Map();
        for(const page of pages)if(histories.get(page)){const mark=histories.get(page).mark();before.listed.set(page,mark);unreported.set(page,mark);}
        lines.clear();for(const [i,text] of texts.entries())lines.set(text,(lines.get(text)??0)+totals[i]);
        const times=([kind,total])=>total>1?`${kind} ×${total}`:kind,open=pending()+Math.max(0,others());
        return {errors:[...[...lines].map(times),...(omitted?[`altre richieste fallite: ${omitted}`]:[]),
          ...Object.entries(found).filter(([kind,total])=>total>0&&!/^(http|network)/.test(kind)).map(times),...(open?[`richieste ancora in corso: ${open}`]:[]),...(silent?['pagina che non risponde: possono mancare errori']:[]),...notes]};
      }
      const issues=Object.entries(found);
      if(issues.length)throw fail(`Errori rilevati: ${issues.slice(0,8).map(([kind,total])=>`${kind} ×${total}`).join(', ')}.`);
    }
  }
  async function describeMissing(doc,step,id,timeout) {
    const hint=refHints.get(id);
    const data=await peek(doc,{mode:'recovery',action:step.op,hint:hint?.name||'',rowHint:hint?.row||'',withinRow:step.withinRow,scope:step.scope,expectedScopeRef:step.scopeRef,limit:5,timeout});
    return data.controls;
  }
  async function invoke(name,args,{signal}={}) {
    const definition = definitions.find(t=>t.name===name);
    let completed=0, failurePage=null, validated=false,actions=0,innerFailure=null,atomicContext=null,watchdog,aborting,timedOut=false,opening=false,opened,prepared=0,eventStart;
    callDeadline=performance.now()+60000;
    const collected=[];
    let cancellation=Promise.resolve(),flowPages=null,operation=null,startUrl;
    batch={plans:[],mocks:[],pages:new Set(),offline:false,allowDestructive:Boolean(args?.allowDestructive)};dialogs.length=0;
    let offlineContext=null;
    const closeDialogs=body=>{
      if(batch.plans.length)dialogs.push({action:'not-shown',count:batch.plans.length});
      if(batch.omitted)dialogs.push({action:'omitted',count:batch.omitted});
      batch.omitted=0;
      if(dialogs.length)body.dialogs=dialogs.splice(0);
    };
    const cancelled=()=>{const error=fail('Operazione annullata; verificare lo stato prima di riprendere.');error.name='AbortError';return error;};
    const checkCancelled=()=>{if(signal?.aborted||timedOut)throw cancelled();};
    const onAbort=()=>{const pages=flowPages?flowPages():failurePage?[failurePage]:[];cancellation=Promise.all(pages.filter(page=>!page.isClosed()).map(page=>page.close().catch(()=>{})));};
    const success=body=>{
      checkCancelled();
      const capture=extensions?.capture.active;
      if(capture?.automatic)body.captureId=capture.captureId;
      closeDialogs(body);
      // An automatic id is useful only to filter a capture or to query a failure.
      const response=result({...body,...(operation&&(args.operationId||capture)?{operationId:operation.id}: {})});
      if(operation)extended().ledger.finish(operation.id,response);
      return response;
    };
    signal?.addEventListener('abort',onAbort,{once:true});
    try {
      checkCancelled();
      validate(args,definition.inputSchema);
      if(name==='cortex_debug'&&(args.diagnostics||args.target)&&(args.operationId||args.preflight))
        throw fail('Usare diagnostics o target separatamente da operationId e preflight.');
      const validateFields=fields=>{
        if(fields&&new Set(fields.map(f=>f.name)).size!==fields.length)throw fail('Nomi dei campi duplicati.');
        if(fields?.some(f=>['constructor','prototype','ref','truncatedFields'].includes(f.name)))throw fail('Nome campo riservato.');
      };
      if(name==='cortex_peek') {
        validateFields(args.fields);
        if(args.mode==='extract'&&(!args.items||!args.fields))throw fail('Estrazione: specificare items CSS e fields.');
      }
      if (name==='cortex_run') args={...args,steps:args.steps.map(normalizeStep)};
      if (name==='cortex_run') for(const [index,step] of args.steps.entries()) {
        try {
          for(const s of [step,...(step.steps||[])]) {
            if(!['expect_url','resize','wait_ready',...pageOperations].includes(s.op)&&!s.target||s.op==='expect_count'&&s.count===undefined)throw fail('Step incompleto.');
            if(s.response&&!['click','dblclick','rightclick','fill','type','upload','drag','select','press','check','uncheck','mock'].includes(s.op))throw fail('response richiede una singola azione browser.');
            if(s.op==='resize'&&(!s.width||!s.height||s.width*s.height>4000000))throw fail('Resize richiede width/height entro 4 megapixel.');
            if(['expect_url','expect_text','expect_value','expect_attribute','select','type','upload'].includes(s.op)&&s.value===undefined)throw fail('Valore atteso mancante.');
            if(s.op==='errors'&&![undefined,'all'].includes(s.value))throw fail('errors: nessun valore oppure all.');
            if(s.op==='expect_checked'&&![undefined,'true','false'].includes(s.value))throw fail('expect_checked: value true oppure false.');
            if(s.op==='expect_attribute'&&!s.name)throw fail('expect_attribute richiede name e value.');
            if(s.op==='drag'&&!s.to?.trim())throw fail('drag richiede to, target di destinazione.');
            if(s.op==='dialog'&&!/^(accept(:[\s\S]*)?|dismiss)$/.test(s.value??''))throw fail('dialog: value accept, accept:testo oppure dismiss.');
            if(s.op==='offline'&&!['on','off'].includes(s.value))throw fail('offline: value on oppure off.');
            if(s.download&&s.op!=='click')throw fail('download richiede click.');
            if(s.op==='expect_url'&&!s.value.trim())throw fail('URL atteso vuoto: specificare una destinazione verificabile.');
            validateFields(s.fields);
            if(s.op==='each'&&s.fields?.some(f=>f.name==='data'))throw fail('Nome campo riservato in each: data.');
            if(['each','extract','read'].includes(s.op)&&(!s.target?.startsWith('css:')||s.withinRow))throw fail('each/extract/read richiedono target CSS.');
            if(s.op==='extract'&&!s.fields)throw fail('Estrazione senza fields.');
            if(s.expectTotal!==undefined&&s.op!=='extract')throw fail('expectTotal e ammesso soltanto in extract.');
            if(s.op==='each'&&(!s.steps||s.limit>50))throw fail('each richiede steps e limit massimo 50.');
            if(s.op!=='each'&&s.steps)throw fail('steps annidati ammessi solo in each.');
          }
          if(step.steps?.some(s=>s.frame||s.scope||s.popup||['expect_url','back','forward','reload','mock','offline','close','errors'].includes(s.op)))throw fail('each opera nello stesso scope/frame, senza popup o navigazioni attese.');
        }catch(error){error.cortexFailedAt=index+1;throw error;}
      }
      validated=true;
      if((name==='cortex_run'&&(args.operationId||features.modules.length))||name==='cortex_evaluate') {
        operation=extended().ledger.begin(args.operationId,args);
        if(operation.replay) {
          if(operation.record.response)return structuredClone(operation.record.response);
          return result({ok:false,operationId:operation.id,error:{kind:'ExecutionUncertain',message:'Operazione già registrata: nessun replay.'},operation:extended().ledger.get(operation.id)},true);
        }
      }
      currentConfig = await resolveConfig(args.project_path);
      for(const step of args.steps??[])for(const item of [step,...(step.steps??[])])if(item.response&&!permitted(item.response.url,currentConfig.origins))throw fail('Origin della risposta attesa non autorizzato.');
      checkCancelled();
      if (args.url!==undefined && name!=='cortex_debug' && !permitted(args.url,currentConfig.origins)) throw fail('Origin non consentito: configura CORTEX_ALLOWED_ORIGINS.');
      active=true;
      let s=await session(args.url===undefined && name!=='cortex_debug'), p=s.page;
      if(args.pageId)p=await extended().select(s.context,args.pageId);
      failurePage=p;
      eventStart=histories.get(p)?.sequence;
       if(signal?.aborted){onAbort();throw cancelled();}
      const initialPages=new Set(s.context.pages());
      if(features.modules.includes('diagnostic')&&['cortex_open','cortex_run','cortex_peek'].includes(name)&&!args.capture)
        extended().capture.armAuto(p,operation?.id);
      flowPages=()=>s.context.pages().filter(page=>page===failurePage||!initialPages.has(page));
      watchdog=setTimeout(()=>{timedOut=true;aborting=Promise.all(s.context.pages().filter(page=>page===failurePage||!initialPages.has(page)).map(page=>page.close().catch(()=>{})));},timeLeft(callDeadline,60000));watchdog.unref?.();
      if(extraTools.some(tool=>tool.name===name)) {
        if(operation)extended().capture.operation=operation.id;
        const response=await extended().call(name,args,{page:p,context:s.context,signal,onDispatch:()=>operation&&extended().ledger.dispatch(operation.id)});
        if(dialogs.length&&response.structuredContent.data) {
          closeDialogs(response.structuredContent.data);
          response.content=response.content.map(block=>block.type==='text'?{type:'text',text:JSON.stringify(response.structuredContent)}:block);
        }
        if(operation)extended().ledger.finish(operation.id,response,response.structuredContent.data.executionState??'completed');
        return response;
      }
      // Errors while opening belong to the batch that asked for the page.
      const markPages=()=>new Map(s.context.pages().map(page=>[page,histories.get(page)?.mark()]));
      const before=markPages();let marks=before,confirmed=false;
      // Without a start, as for a tab opened meanwhile, its whole life counts.
      before.earlier=new Map([...before].map(([page])=>[page,unreported.get(page)]));
      if(name!=='cortex_debug'&&args.url!==undefined) {
        opening=true;
        // Leaving the current page is already an effect of the batch.
        if(operation){extended().ledger.dispatch(operation.id,{step:0,op:'open'});extended().capture.operation=operation.id;}
        if(name==='cortex_open'&&args.capture)extended().capture.start(s.context,{});
        // Only a page just created by our provider can skip recovery. Blank
        // popups, reused pages and injected providers keep the guarded path.
        if(!(s.freshPage===true&&p.url()==='about:blank'&&!blockedPages.has(p))) {
          // A denied popup may still be committing its error document. Explicit
          // open replaces that navigation, including before the popup has a URL.
          const oldCdp=await responsePolicy(p);
          let recover=blockedPages.has(p) || p.url()==='about:blank' || !permitted(p.url(),currentConfig.origins) || lastFailure?.tool==='cortex_open' || lastFailure?.phase==='open';
          try { await oldCdp.send('Page.stopLoading'); }
          catch(error) {
            // Chromium can replace the renderer target while creating an error
            // document. The Page survives but its previous CDP session is stale.
            if(!/not attached to an active page/i.test(error.message)) throw error;
            recover=true;
          }
          if(recover) {
          // An aborted redirect can still be committing Chromium's error document.
          // Cancel it and wait for a blank document before starting another navigation;
          // keep the same page/context so cookies and per-tab sessionStorage survive.
          await oldCdp.detach().catch(()=>{});responsePolicies.delete(p);
          for(let attempt=0;attempt<3;attempt++) {
            try {await p.goto('about:blank',{waitUntil:'load',timeout:8000});break;}
            catch(error) {if(attempt===2) throw error;}
          }
          await responsePolicy(p);
        }
        }
        blockedPages.delete(p);
        // The first requests and dialogs of the page need them already.
        while(['mock','dialog'].includes(args.steps?.[prepared]?.op))await pageStep(p,s,args.steps[prepared++],1000,before,marks,false);
        // Until the new document arrives the old one keeps running: its errors do
        // not count, unlike a failure of the new document itself.
        const history=histories.get(p);let own,arrived=false;
        const answer=response=>{
          const request=response.request(),status=response.status();
          if(!request.isNavigationRequest()||request.frame()!==p.mainFrame()||status>=300&&status<400&&status!==304)return;
          arrived=true;batch.leaving=undefined;if(status<400)return;
          own=history.mark();own.sequence--;own.failures--;own.counts[`http ${status}`]--;
        };
        // Before that, only the address of the old document can change.
        const commit=frame=>{if(arrived&&frame===p.mainFrame()&&history)before.set(p,own??=history.mark()),before.earlier.set(p,own),unreported.set(p,own);};
        p.on('response',answer);p.on('framenavigated',commit);
        // Another place of the same document leaves nothing behind.
        if(!args.url.includes('#')||args.url.split('#')[0]!==p.url().split('#')[0])batch.leaving=p;
        try {opened=(await navigate(p,args.url,25000))?.status();}
        finally {batch.leaving=undefined;p.off('response',answer);p.off('framenavigated',commit);}
        await inScope(p);
        lastFailure=null;
        opening=false;
        if(operation)operation.record.steps.at(-1).state='completed';
        if(name!=='cortex_open'){s=await session();p=s.page;failurePage=p;}
      }
      const status=opened>=400?{status:opened}:{};
      if (name==='cortex_open') {
          const list=args.list||args.query!==undefined;
          const observation=list||args.observe ? await observe(p,list?{mode:'list',...(args.query!==undefined?{query:args.query}:{}),fresh:'opened'}:{limit:15},name) : {};
          // The page opened, but it is the error page of the server.
          return success({ok:true,...status,url:safeUrl(p.url()),...observation});
      }
      if (name==='cortex_peek') return success({ok:true,...await peek(p,args)});
      if (name==='cortex_debug') {
        if(args.operationId)return success({ok:true,operation:extended().ledger.get(args.operationId)});
        let diagnostics;
        if(args.diagnostics||args.target){
          await inScope(p);
          const mode=args.diagnostics;
          diagnostics=mode&&mode!=='events'?await p.evaluate(documentReport,mode):{};
          if(args.target){
            const target=normalizeTarget(args.target);
            diagnostics.target=await locate(p,target).evaluateAll(targetReport,target.startsWith('ref:')?target.slice(4):null);
          }
          if(mode==='events'||mode==='all'){
            diagnostics.events=histories.get(p).snapshot();
            diagnostics.pendingFetchXHR=pendingRequests.get(p).size;
          }
          await inScope(p);
        }
        let screenshotLocal=null;
        if(args.screenshot) {
          await inScope(p);
          const filename=currentConfig.artifacts ? path.join(currentConfig.artifacts,`cortex-${randomUUID()}.png`) : screenshotPath('cortex');
          await fs.mkdir(path.dirname(filename),{recursive:true,mode:0o700});
          // Explicit screenshot artifacts can include visible business data; never inline.
          await captureScreenshot(p,filename);screenshotLocal=filename;
        }
        let failure=lastFailure;
        if(diagnostics&&lastFailure?.data){
          failure={...lastFailure,dataOmitted:true};
          delete failure.data;
        }
        return success({ok:true,url:safeUrl(p.url()),errors:errors.slice(-5),lastFailure:failure,screenshotLocal,...(diagnostics?{diagnostics}:{}),
          ...(args.pages?{pages:s.context.pages().filter(page=>!page.isClosed()).map(page=>({...extended().identity(page),url:safeUrl(page.url()),selected:page===p}))}:{})});
      }
      offlineContext=s.context;
      const started=performance.now(), deadline=callDeadline;
      // A redirect while opening is reported like any other change of address.
      startUrl=safeUrl(args.url??p.url());
      let incomplete=false,cut=false,squeezed=false,readChars=0,acted=args.url===undefined?undefined:{page:p,opened:true};
      // An assertion after the action has already seen the page change.
      // Otherwise its requests, or their result, may still have to appear.
      const revisionOf=page=>pendingRequests.get(page)?.revision??0;
      const fresh=()=>!confirmed&&acted?.page===p&&!acted.seen&&(acted.opened?'opened':revisionOf(p)===acted.revision?'idle':'changed');
      const seen=()=>{if(acted?.page===p)acted.seen=true;};
      const spent=new Error('CortexBudgetSpent');
      const runAtomic=async(step,scope,frame,stage)=>{
        atomicContext=null;
        eventStart=histories.get(p)?.sequence;
        checkCancelled();
        const timeout=Math.min(step.timeout||8000,Math.floor(deadline-performance.now()));
        if(timeout<=0)throw fail('Timeout complessivo del batch (60 secondi).');
        if(++actions>200)throw fail('Limite complessivo di 200 azioni raggiunto.');
        // The actions of an element are complete even without room for its text.
        // stage, inside each: 'last' if nothing follows that may rely on it,
        // 'first' before any action of the element, which can then be left for
        // later, 'acting' after one: it must be completed, even without its texts.
        const omitted={...(step.op==='read'?{text:[]}:{records:[]}),incomplete:true};
        if(readChars>=18000&&['read','extract'].includes(step.op)&&stage!=='acting'){
          if(stage==='last'){incomplete=true;return omitted;}
          if(stage==='first')throw spent;
          throw fail('Limite raccolta raggiunto: continuare con una lettura mirata.');
        }
        const scopeRef=scope?.match(/^\[data-cortex-ref="(s\d+-e\d+)"\]$/)?.[1];
        const effective={...step,...(scope?{scope,scopeRef}:{})},selectedFrame=step.frame||frame;
        const stepDeadline=Math.min(deadline,performance.now()+timeout);
        // The whole page needs no frame: the action may have removed it.
        const doc=pageOperations.includes(step.op)&&!step.ready?p:await documentFor(p,selectedFrame,timeLeft(stepDeadline));
        atomicContext={doc,step:effective,timeout,frame:selectedFrame};
        if(step.op==='wait_ready'||step.ready) {
          // An answer that arrived meanwhile can still be read.
          const quota={ms:2000};let late;
          do {
          await trackers.get(p)?.confirm(stepDeadline-500,quota);
          await waitReady(doc,{...step.ready,scope:effective.scope},()=>(pendingRequests.get(p)?.size??0)+(reloading(p,doc)?1:0),timeLeft(stepDeadline),()=>pendingRequests.get(p)?.revision??0,acted?.page===p?acted.revision:undefined);
          late=await trackers.get(p)?.confirm(stepDeadline-500,quota);
          }while(late||pendingRequests.get(p)?.size);
        }
        const active=actionOperations.includes(step.op)||['back','forward','reload','close'].includes(step.op);
        // The page can also react to its size or to the network going away.
        if(active||['resize','offline'].includes(step.op))acted={page:p,revision:pendingRequests.get(p)?.revision??0};
        if(active)marks=markPages();
        if(active||['resize','offline'].includes(step.op))confirmed=false;
        if(operation){extended().ledger.dispatch(operation.id,{step:completed+1,op:step.op});extended().capture.operation=operation.id;}
        if(pageOperations.includes(step.op)) {
          const report=completed<prepared?undefined:await pageStep(p,s,step,timeLeft(stepDeadline),before,marks,confirmed);
          if(operation)operation.record.steps.at(-1).state='completed';
          checkCancelled();
          s=await session();p=s.page;failurePage=p;
          // Closing a tab goes back to the one that opened it.
          if(active&&acted.page!==p)acted={page:p,revision:revisionOf(p)};
          return report;
        }
        if(step.op==='upload')effective.files=await uploadFiles(step.value);
        if(effective.scope) {
          const anchor=doc.locator(effective.scope),{count,current}=await anchor.evaluateAll(identify);
          if(count!==1)throw fail(count?'Scope ambiguo: specificare un contenitore unico.':'Scope non trovato o rimosso.');
          if(scope&&!current)throw fail('Scope each sostituito o rimosso.');
        }
        const left=18000-readChars,room=stage==='acting'?8000:Math.min(8000,left);
        const unfit=size=>{if(stage!=='acting'||size<=left)return false;readChars=18000;incomplete=true;if(operation)operation.record.steps.at(-1).state='completed';return true;};
        if(step.op==='read') {
          // Late content is normal after an action: wait for the first match.
          let value;
          do {
          await execute(doc,{op:'expect_present',target:step.target,scope:effective.scope,timeout:step.timeout},false,timeLeft(stepDeadline),describeMatches,describeMissing,findTarget,settled,saveDownload);
          value=await peek(p,{mode:'text',fresh:fresh(),locator:locate(doc,step.target,undefined,effective.scope),scope:effective.scope,expectedScopeRef:scopeRef,frame:selectedFrame,offset:step.offset,limit:step.limit??100,waitForReady:step.waitForReady,timeout:timeLeft(stepDeadline),maxChars:room,tellFull:true});
          // The page can empty the area between the two and fill it again.
          }while(!value.present&&(await domPause(doc)(Math.min(20,timeLeft(stepDeadline))),true));
          seen();
          if(unfit(value.text.join('').length))return omitted;
          readChars+=value.text.join('').length;incomplete ||= Boolean(value.incomplete);squeezed ||= value.full&&room<8000;
          if(operation)operation.record.steps.at(-1).state='completed';
          return {text:value.text,total:value.total,...(value.truncated?{truncated:true}:{}),...(value.nextOffset!==undefined?{nextOffset:value.nextOffset}:{}),...(value.incomplete?{incomplete:true}:{})};
        }
        if(step.op==='extract') {
          const value=await peek(p,{mode:'extract',fresh:fresh(),scope:effective.scope,expectedScopeRef:scopeRef,frame:selectedFrame,items:step.target.slice(4),fields:step.fields,offset:step.offset,limit:step.limit,expectTotal:step.expectTotal,waitForReady:step.waitForReady,timeout:timeLeft(stepDeadline),maxChars:room,tellFull:true})
            .catch(error=>{
              if(!error.cortexTooLarge||!readChars||stage==='acting')throw error;
              if(stage!=='last')throw spent;
              return null;
            });
          if(!value){readChars=18000;incomplete=true;if(operation)operation.record.steps.at(-1).state='completed';return omitted;}
          seen();if(unfit(JSON.stringify(value.records).length))return omitted;
          readChars+=JSON.stringify(value.records).length;
          incomplete ||= Boolean(value.incomplete);squeezed ||= value.full&&room<8000;
          if(operation)operation.record.steps.at(-1).state='completed';
          return {records:value.records,total:value.total,...(value.nextOffset!==undefined?{nextOffset:value.nextOffset}:{}),...(value.incomplete?{incomplete:true}:{})};
        }
        if(extensions?.capture.auto)extensions.capture.auto.expected=step.response;
        let value,waited=false;
        const responseWait=step.response?armResponse(p,step.response,timeLeft(stepDeadline)):null;
        try {
          if(step.op!=='wait_ready')value=await execute(doc,effective,Boolean(args.allowDestructive),timeLeft(stepDeadline),describeMatches,describeMissing,findTarget,settled,saveDownload,()=>{waited=true;});
          await responseWait?.promise;
        }finally{
          responseWait?.cancel();
          if(extensions?.capture.auto)extensions.capture.auto.expected=undefined;
        }
        // Only a check that was false at first proves that the action had effect.
        if(waited&&['expect_text','expect_visible','expect_count'].includes(step.op))confirmed=true;
        if(operation)operation.record.steps.at(-1).state='completed';
        checkCancelled();
        if(scopeRef) {
          const anchor=doc.locator(scope);
          if(!(await anchor.evaluateAll(identify,scopeRef)).current)throw fail('Scope each sostituito o rimosso.');
        }
        s=await session();p=s.page;failurePage=p;
        // An action that opened a popup continues there.
        if(active&&acted.page!==p)acted={page:p,opened:true};
        return value;
      };
      for(const step of args.steps) {
        atomicContext=null;
        eventStart=histories.get(p)?.sequence;
        checkCancelled();
        if(step.op==='each') {
          const frame=step.frame||args.frame;
          const selection=await peek(p,{mode:'refs',fresh:fresh(),scope:step.scope,frame,items:step.target.slice(4),fields:step.fields||[],limit:step.limit||50,offset:step.offset,waitForReady:step.waitForReady,timeout:Math.min(step.timeout||8000,timeLeft(deadline))});
          seen();
          // Without an explicit page each means every element: never act on a part.
          if(step.limit===undefined&&selection.nextOffset!==undefined)throw fail(`each: ${selection.total} elementi, massimo 50 per step. Nessuna azione del gruppo eseguita: indicare limit e offset.`);
          if(actions+selection.records.length*step.steps.length>200)throw fail(`each: ${selection.records.length} elementi superano il limite di 200 azioni. Nessuna azione del gruppo eseguita: ridurre limit.`);
          const groups=[],collects=Boolean(step.fields)||step.steps.some(child=>['extract','read'].includes(child.op)||child.download);
          const collection={step:completed+1,...(collects?{groups}:{count:0}),total:selection.total,...(selection.nextOffset!==undefined?{nextOffset:selection.nextOffset}:{}),...(selection.incomplete?{incomplete:true}:{})};
          collected.push(collection);
          let largest=0;
          // After actions the same offset may mean other elements: only say how
          // many are done.
          const acts=step.steps.some(child=>actionOperations.includes(child.op)),reads=step.steps.some(child=>['read','extract'].includes(child.op));
          const stop=done=>{
            incomplete=true;cut={step:completed+1,...(acts?{done}:{nextOffset:(step.offset||0)+done})};
            delete collection.nextOffset;Object.assign(collection,acts?{done}:{nextOffset:cut.nextOffset},{incomplete:true});
          };
          for(const [index,item] of selection.records.entries()) {
            const used=readChars;squeezed=false;
            // End between two elements, never halfway through one.
            if(index&&largest&&readChars+Math.max(largest,Math.min(2000,largest*2))>18000) {
              stop(index);break;
            }
            atomicContext=null;
            innerFailure={itemIndex:(step.offset||0)+index+1,innerStep:1};
            const scope=`[data-cortex-ref="${item.ref}"]`,data=[];
            const {ref,...fields}=item;
            groups.push({...fields,data});
            const doc=await documentFor(p,frame,timeLeft(deadline));
            atomicContext={doc,step:{op:'each',target:`ref:${item.ref}`},timeout:Math.min(step.timeout||8000,timeLeft(deadline)),frame};
            if(!(await doc.locator(scope).evaluateAll(identify,item.ref)).current)throw fail('Elemento each sostituito: ripetere una lettura mirata.');
            let acting=false,postponed=false;
            for(const [inner,child] of step.steps.entries()) {
              innerFailure={itemIndex:(step.offset||0)+index+1,innerStep:inner+1};
              const needed=child.expectTotal!==undefined||step.steps.slice(inner+1).some(({op})=>actionOperations.includes(op));
              const value=await runAtomic(child,scope,frame,!needed?'last':acting?'acting':'first').catch(error=>{
                if(error!==spent)throw error;
                // An element that never fits would be postponed for ever.
                if(!used)throw fail('Limite raccolta raggiunto: i testi di un solo elemento sono troppi, leggerne meno prima delle azioni.');
                if(operation&&operation.record.steps.at(-1)?.state==='dispatched')operation.record.steps.at(-1).state='not-started';
                postponed=true;
              });
              // Acting now would leave the rest of its text unread.
              if(value&&acts&&needed&&!acting&&used&&squeezed)postponed=true;
              if(postponed)break;
              acting||=actionOperations.includes(child.op);if(value)data.push(value);
            }
            innerFailure=null;
            if(postponed){groups.pop();stop(index);break;}
            // Without actions an element that did not fit is read again later.
            if(!acts&&used&&reads&&(squeezed||readChars>=18000)){groups.pop();stop(index);break;}
            if(!collects)collection.count++;
            largest=Math.max(largest,readChars-used);
          }
          incomplete ||= Boolean(selection.incomplete);
        }else {
          const value=await runAtomic(step,undefined,args.frame).catch(error=>{if(error!==spent)throw error;return spent;});
          // Alone in the next batch it has all the room.
          if(value===spent){incomplete=true;if(operation)operation.record.steps.at(-1).state='not-started';break;}
          if(value)collected.push({step:completed+1,...value});
        }
        // Stop before another top-level operation; never silently replay actions.
        if(!cut)completed++;
        const next=args.steps[completed];
        // The next reading needs room for a whole record.
        if(cut||readChars>16000&&[next,...next?.steps??[]].some(item=>['read','extract'].includes(item?.op))||JSON.stringify(collected).length>24000){incomplete=true;break;}
      }
      lastFailure=null;
      const observation=args.observeAfter ? await observe(p,{limit:12,frame:args.frame},name) : {};
      const url=safeUrl(p.url());
      return success({ok:true,...status,completed,...(cut?{partialStep:cut}:{}),...(completed+(cut?1:0)<args.steps.length?{remainingSteps:args.steps.length-completed-(cut?1:0)}:{}),ms:Math.round(performance.now()-started),...(url!==startUrl?{url}:{}),...(collected.length?{data:collected}:{}),...(incomplete?{incomplete:true}:{}),...observation});
    } catch(e) {
      if(signal?.aborted)e=cancelled();
      if(timedOut){e=fail('Budget di 60 secondi superato: pagine del flusso chiuse per interrompere le operazioni.');e.name='TimeoutError';}
      const failedIndex=e.cortexFailedAt ? e.cortexFailedAt-1 : completed;
      const op=args?.steps?.[failedIndex]?.op;
      const body={ok:false,phase:!validated?'validation':opening&&name!=='cortex_open'?'open':name==='cortex_peek'?'read':'execution',...(name==='cortex_run'&&!opening?{completed,failedAt:e.cortexFailedAt || completed+1,...(operations.includes(op)?{op}:{}),...(innerFailure||{}),...(collected.length?{data:collected}:{}),...(e.cortexAmbiguity?{ambiguity:e.cortexAmbiguity}:{}),...(e.cortexRecovery?{recovery:e.cortexRecovery}:{}),...(e.cortexOptions?{options:e.cortexOptions}:{})}:{}),...(opened>=400?{status:opened}:{}),error:errorInfo(e)};
      if(name!=='cortex_run'&&extensions?.capture.active?.automatic)body.captureId=extensions.capture.active.captureId;
      if(validated&&name==='cortex_run') {
        const evidence=failurePage&&extensions?extensions.evidence(failurePage,operation?.id):{capture:{state:'not-armed'}};
        // An empty evidence record tells nothing and costs tokens on every failure.
        if(evidence.capture.state!=='not-armed'||args.failureScreenshot)body.evidence={evidenceId:randomUUID(),operationId:operation?.id??null,failedAt:body.failedAt,
          ...evidence,...(args.failureScreenshot?{screenshot:{state:'unavailable'}}:{})};
        if(args.failureScreenshot&&failurePage&&!failurePage.isClosed()&&currentConfig) {
          try {
            await inScope(failurePage);
            const filename=path.join(currentConfig.artifacts,`failure-${body.evidence.evidenceId}.png`);
            await fs.mkdir(path.dirname(filename),{recursive:true,mode:0o700});await captureScreenshot(failurePage,filename);
            body.evidence.screenshot={state:'available',path:filename,privacy:'visible-page-data-local-artifact'};
          }catch {body.evidence.screenshot={state:'unavailable',reason:'capture-failed-or-target-closed'};}
        }
      }
      const auto=validated&&failurePage&&!signal?.aborted&&!timedOut&&!e.cortexAmbiguity&&!e.cortexRecovery&&
        (e.name==='TimeoutError'||!e.cortexMessage);
      let report;
      const failure={tool:name,...body};
      if(name!=='cortex_debug'||!lastFailure)lastFailure=failure;
      const step=opening?undefined:atomicContext?.step||args?.steps?.[failedIndex];
      if(validated && name==='cortex_run' && typeof step?.target==='string' && failurePage && !failurePage.isClosed()) {
        const kind=step.target.split(':',1)[0];
        lastFailure.locator={type:['ref','role','label','placeholder','text','testid','css'].includes(kind)?kind:'invalid',timeout:atomicContext?.timeout||step.timeout||8000,...(atomicContext?.frame?{inFrame:true}:{}),...(step.scope?{scoped:true}:{})};
        let timer;
        try {
          const doc=atomicContext?.doc;
          if(!doc||signal?.aborted||timedOut)throw fail('Contesto non disponibile.');
          await inScope(doc);
          const probe=auto&&!e.waiting&&!['each','extract','expect_count','expect_text','expect_value','expect_attribute','expect_checked'].includes(step.op);
          const budget=timeLeft(callDeadline,200);
          const sample=await Promise.race([
            findTarget(doc,step).then(locator=>probe?locator.evaluateAll(targetReport,kind==='ref'?step.target.slice(4):null):locator.count().then(matches=>({matches}))),
            new Promise(resolve=>{timer=setTimeout(resolve,budget);})
          ]);
          await inScope(doc);
          if(!Number.isInteger(sample?.matches))throw fail('Contesto non disponibile.');
          lastFailure.locator.matches=sample.matches;
          // What the page really shows saves the reading that would follow.
          if(sample.matches===1&&['expect_text','expect_attribute'].includes(step.op)) {
            // Only attributes known to be harmless, or plain words: any other can
            // carry a code.
            // Read like everything else: a credential of the page is never repeated.
            const attribute=step.op==='expect_attribute'?step.name:undefined;
            const {text,labels}=await (await findTarget(doc,step)).evaluateAll(readCortexPage,{mode:attribute?'attribute':'text',attribute,limit:20,maxChars:1000,prefix:'s'+(++revision)}).catch(()=>({text:[]}));
            // Of an address only the path: the rest can carry codes and names.
            if(['href','src','srcset','action','formaction','poster','data','cite','ping','xlink:href'].includes(attribute?.toLowerCase()))for(const [i,url] of text.entries())text[i]=url.replace(/[^\s,?#]+/g,part=>hideInLink(failurePage.context(),part)).replace(/^(?!https?:)([a-z][a-z0-9+.-]*:).+/i,'$1…').replace(/([?#])[^\s,]+/g,'$1…').replace(/;([^;=/?#\s,]*(?:sess|sid|token|secret|passw|auth|key)[^;=/?#\s,]*)=[^;/?#\s,]*/gi,';$1=[redacted]');
            if(text.length&&(!attribute||/^(href|src|srcset|action|formaction|poster|cite|xlink:href|id|name|class|role|title|alt|placeholder|type|target|rel|lang|dir|method|for|width|height|min|max|step|maxlength|rows|cols|colspan|rowspan|scope|tabindex|disabled|hidden|open|checked|selected|readonly|required|multiple|download|loading|media|sizes|aria-.*|data-(state|status|testid|test-id))$/i.test(attribute)||/^data-(?!.*(token|nonce|secret|passw|session|cookie|auth|key|csrf|xsrf|otp|pin|code|credential))/i.test(attribute)&&text.every(line=>/^[\p{L} _-]{0,40}$/u.test(line))))body.actual=redactVisible(text.map((line,i)=>redactRow(hideTypedText(failurePage.context(),line),labels[i])).join(' ').replace(/\s+/g,' ')).slice(0,160);
          }
          if(probe||['expect_count','expect_text','expect_value','expect_attribute','expect_checked'].includes(step.op))report=sample;
          // Similar current controls save the peek that would follow a wrong selector.
          if(probe&&sample.matches===0&&kind!=='ref'&&actionOperations.includes(step.op)) {
            const {controls}=await peek(doc,{mode:'recovery',action:step.op,near:step.target,withinRow:step.withinRow,scope:step.scope,limit:3,waitForReady:false,timeout:500}).catch(()=>({}));
            if(controls?.length)body.candidates=controls;
          }
        } catch {lastFailure.locator.contextUnavailable=true;}
        finally {clearTimeout(timer);}
      }
      if(auto){
        const diagnosis=diagnose(failurePage,eventStart,e,step,report);
        if(diagnosis){
          body.diagnosis=failure.diagnosis=diagnosis;
          if(e.name==='TimeoutError'&&!e.cortexMessage)body.error.message='Timeout dello step.';
        }
      }
      // A window opened by a script is already the page of the next call.
      if(auto&&e.name==='TimeoutError'&&startUrl!==undefined&&!failurePage.isClosed()) {
        const next=await session(false).then(current=>current.page,()=>null);
        if(next&&next!==failurePage&&permitted(next.url(),currentConfig.origins)){failurePage=next;body.newPage=true;body.error.message='Si è aperta una nuova pagina, ora attiva: proseguire da qui senza ripetere il click. In futuro usare popup:true.';}
        else if(next&&next!==failurePage&&await inScope(next).then(()=>false,()=>true))body.error.message='Aperta una finestra verso un origin non consentito, bloccata: riprendere con cortex_open.';
      }
      if(startUrl!==undefined&&failurePage&&!failurePage.isClosed()&&safeUrl(failurePage.url())!==startUrl)body.url=safeUrl(failurePage.url());
      closeDialogs(body);
      if(operation){
        const notStarted=!validated||Boolean(e.cortexAmbiguity||e.cortexRecovery||e.cortexNotStarted)||operation.record.executionState==='not-started';
        const previousEffects=completed>0||operation.record.steps.some(step=>step.state==='completed');
        body.operationId=operation.id;body.failedStepExecutionState=notStarted?'not-started':'unknown';body.executionState=notStarted?(previousEffects?'failed':'not-started'):'unknown';body.effects=notStarted&&!previousEffects?'none-known':'possible';
        if(operation.record.steps.at(-1)?.state==='dispatched')operation.record.steps.at(-1).state=body.failedStepExecutionState;
        const response=result(body,true);extended().ledger.finish(operation.id,response,body.executionState);return response;
      }
      return result(body,true);
    } finally {
      if(batch.offline)await offlineContext?.setOffline(false).catch(()=>{});
      batch.mocks.length=0;batch.plans.length=0;
      if(extensions){extensions.capture.finishAuto();extensions.capture.operation=null;}
      signal?.removeEventListener('abort',onAbort);clearTimeout(watchdog);if(aborting)await aborting;await cancellation;
    }
  }
  return {
    definitions,
    async prepare(args,{browserOnly=false}={}) {
      validate(args,definitions.find(tool=>tool.name==='cortex_open').inputSchema);
      currentConfig=await resolveConfig(args.project_path);
      if(!permitted(args.url,currentConfig.origins))throw fail('Origin non consentito.');
      active=true;callDeadline=performance.now()+30000;
      if(browserOnly&&getBrowserSession) {
        const proxy=await launchProxy(),s=await getBrowserSession({...currentConfig.launch,proxy:proxy.proxy});
        if(!s.cortexProxy)throw fail('Provider senza policy proxy Cortex.');
        if(s.page)await guard(s);
        return s;
      }
      return session(false);
    },
    has:name=>definitions.some(t=>t.name===name),
    suspend:async()=>{active=false;const proxy=await proxyPromise?.catch(()=>null);proxy?.setPolicy(false);},
    close:async({idle=false}={})=>{
      if(extensions){await extensions.close({preserveLedger:idle});extensions=null;}
      if(!idle)operationLedger.close();
      active=false;const pending=proxyPromise;proxyPromise=null;const proxy=await pending?.catch(()=>null);
      if(proxy)try {await proxy.close();}catch(error) {if(!proxyPromise)proxyPromise=pending;throw error;}
    },
    call(name,args={},options={}) {
      // Concurrent MCP calls cannot interleave batches, policy changes or peek revisions.
      const next=queue.then(()=>invoke(name,args,options));queue=next.catch(()=>{});return next;
    }
  };
}

export function createCortex(options) {return createCortexSessionBroker(options,createCortexEngine);}
