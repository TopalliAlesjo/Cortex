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
import { permitted, sensitive, result, safeUrl, redactVisible, errorInfo, fail, validateCortexArguments as validate } from './cortex-utils.js';
import { createExtensions } from '../extended/index.js';
import { extendedDefinitions, resolveFeatures, domainError } from '../extended/contracts.js';
import { createBudget } from '../extended/store.js';
import { OperationLedger } from '../extended/execution.js';
import { waitReady, armResponse } from './ajax.js';

const operations = ['click','fill','select','press','check','uncheck','wait','expect_url','expect_visible','expect_hidden','expect_count','expect_text','expect_value','expand','extract','each','hover','focus','scroll','resize','wait_ready',
  'dblclick','rightclick','type','upload','drag','back','forward','reload','dialog','mock','offline','expect_attribute','expect_checked','expect_no_errors','close'];
// Operations on the page or on the batch, without a target element.
const pageOperations=['back','forward','reload','dialog','mock','offline','expect_no_errors','close'];
const actionOperations=['click','dblclick','rightclick','fill','type','upload','select','press','check','uncheck','expand','hover','focus','scroll','drag'];
const settleMs=2000;
const unstarted=message=>Object.assign(fail(message),{cortexNotStarted:true});
const str = maxLength => ({type:'string',maxLength});
const flag = {type:'boolean',default:false};
const fieldSchema={type:'object',additionalProperties:false,required:['name'],properties:{name:{...str(32),pattern:'^[a-zA-Z][a-zA-Z0-9_]*$'},selector:str(350),attribute:{type:'string',enum:['text','name','href','title','alt','aria-label','datetime','checked']},maxLength:{type:'integer',minimum:1,maximum:500,description:'Default 300.'}}};
const fieldsSchema={type:'array',minItems:1,maxItems:8,items:fieldSchema};
const readProperties={scope:{...str(350),description:'CSS di un solo contenitore verificato; per elementi ripetuti usare items o each.'},frame:str(350),timeout:{type:'integer',minimum:100,maximum:30000},waitForReady:{type:'boolean',default:true,description:'Attende fetch/XHR attivi, jQuery e aria-busy. false consente fotografia parziale, segnalata incomplete.'},offset:{type:'integer',minimum:0},limit:{type:'integer',minimum:1,maximum:100,default:20}};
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
const schema = properties => ({type:'object',additionalProperties:false,properties:{...properties,project_path:str(4096)}});
const mutating = {readOnlyHint:false,destructiveHint:true,idempotentHint:false,openWorldHint:true};
export const cortexToolDefinitions = [
  {name:'cortex_open',description:'Apri URL autorizzato nella sessione condivisa; nessuno snapshot automatico.',annotations:mutating,
    inputSchema:{...schema({url:{type:'string',format:'uri',maxLength:4096},observe:flag}),required:['url']}},
  {name:'cortex_peek',description:'Controlli/griglie o estrazione mirata. Usa i ref restituiti; dopo navigazione o sostituzione AJAX aggiorna quelli necessari. items: CSS dei record ripetuti. Niente HTML o valori input.',
    annotations:{readOnlyHint:true,destructiveHint:false,idempotentHint:true,openWorldHint:true},
    inputSchema:schema({mode:{type:'string',enum:['controls','grid','extract','actions'],default:'controls',description:'Preferisci actions per cercare controlli e ref senza anteprime delle tabelle.'},query:{...str(150),description:'Filtra anche per testo della riga: cerca il record e usa il ref restituito.'},...readProperties,tableOffset:{type:'integer',minimum:0},items:str(350),fields:fieldsSchema})},
  {name:'cortex_run',description:'Esegue un batch, stop al primo errore. Raggruppa azioni, assert ed extract nello STESSO batch. Target: CSS, ref s1-e1, role:button|Nome, label:, text:, placeholder:, testid:. withinRow: testo visibile della riga. wait_ready dopo AJAX. each ripete steps su tutti gli elementi CSS (max 50, altrimenti limit/offset); extract legge fields, expectTotal attende il totale. type digita tasti; upload value=file degli artifact o di CORTEX_UPLOAD_ROOTS; drag to=destinazione; click download:true salva il file; expect_attribute name+value; expect_no_errors: nessun errore console/HTTP nel batch (value all: da inizio pagina); close chiude il popup e torna alla pagina che l’ha aperto. frame: CSS, iframe annidati con >>>. Prima dell’azione, validi nel batch: dialog value accept|accept:testo|dismiss; mock response{url,status}, value=body; offline value on|off. timeout esplicito se un elemento tarda oltre 2 s a pagina ferma. url solo se cambia. Su errore usa candidates e riprendi senza ripetere i completati. Max 25 step/200 azioni/60s.',annotations:mutating,
    inputSchema:{...schema({steps:{type:'array',minItems:1,maxItems:25,items:stepSchema},allowDestructive:flag,observeAfter:flag,failureScreenshot:flag,frame:str(350),operationId:{...str(128),minLength:1}}),required:['steps']}},
  {name:'cortex_debug',description:'preflight=true verifica configurazione/origin/permessi senza avviare browser. Diagnostica compatta; screenshot locale solo se richiesto.',annotations:mutating,
    inputSchema:schema({screenshot:flag,
      diagnostics:{type:'string',enum:['all','events','performance','audit'],description:'all oppure eventi/errori e rete, tempi, audit layout/accessibilità/form. Solo su richiesta.'},
      target:{...str(350),minLength:1,description:'Ref o selettore come run per diagnosticare visibilità, focus e ostacoli al click, senza azioni.'}})}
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

async function until(check,timeout) {
  const deadline = performance.now()+timeout;let interval=10;
  do {
    if (await check(timeLeft(deadline))) return;
    // Condition polling, not a fixed post-action sleep.
    await new Promise(resolve=>setTimeout(resolve,Math.min(interval,Math.max(0,deadline-performance.now()))));
    interval=Math.min(75,interval*2);
  } while (performance.now() < deadline);
  const error=fail('Condizione attesa non raggiunta entro il timeout.');error.name='TimeoutError';throw error;
}

async function execute(p,s,allowDestructive,timeout,describeMatches,describeMissing,findTarget,settled,saveDownload) {
  const deadline=performance.now()+timeout,t=()=>timeLeft(deadline);
  let pinned,node,newTab=false,performed=false,retry=false;
  try {
  if(s.op==='resize') {if(typeof p.setViewportSize!=='function')throw fail('Resize solo su pagina top-level.');await p.setViewportSize({width:s.width,height:s.height});return;}
  if (s.op === 'expect_url') { await until(()=>p.url().includes(s.value || ''),timeout); return; }
  if (!s.target) throw fail('Target mancante.');
  let l = await findTarget(p,s);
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
    },t()).catch(error=>{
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
  if (s.op === 'expect_count') { await until(async()=>await (await current()).count() === s.count,t()); return; }
  if (['wait','expect_hidden','expect_visible'].includes(s.op)) {
    const state = s.op === 'wait' ? s.state || 'visible' : s.op === 'expect_hidden' ? 'hidden' : 'visible';
    if (state === 'enabled' || state === 'disabled') await until(async remaining=>await (await current()).count() === 1 && await l.isEnabled({timeout:remaining}) === (state === 'enabled'),t());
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
    },t()); return;
  }
  if (s.op === 'expect_checked' || s.op === 'expect_attribute') {
    await until(async remaining=> {
      if (await (await current()).count() !== 1) return false;
      const timeout=Math.min(remaining,1000);
      if (s.op === 'expect_checked') return await l.isChecked({timeout}) === (s.value !== 'false');
      const value=await l.getAttribute(s.name,{timeout});
      return value === s.value || s.name === 'class' && Boolean(value?.split(/\s+/).includes(s.value));
    },t()); return;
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
    },t());return;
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
      const opened=owner.waitForEvent('popup',{timeout:Math.min(1000,t())}).catch(()=>null);
      await pressOn();
      await (await opened)?.waitForLoadState('domcontentloaded',{timeout:t()});
    } else await pressOn();
  } else if (s.op === 'fill') await actor.fill(s.value || '',{timeout:t()});
  else if (s.op === 'dblclick') await pressOn('dblclick');
  else if (s.op === 'rightclick') await pressOn('click',{button:'right'});
  else if (s.op === 'type') await (pinned?pinned.type(s.value,{timeout:t()}):l.pressSequentially(s.value,{timeout:t()}));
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
        return {found:all.some(o=>!off(o)&&plain(o.label)===plain(wanted)),options:all.filter(o=>!o.hidden).slice(0,20).map(o=>plain(o.label).slice(0,60)+(off(o)?' (disabilitata)':'')),total:all.length};
      },s.value,{timeout:t()});
      options=state;return state.found;
    },'Opzione assente o disabilitata').catch(error=>{
      if(options?.options)error.cortexOptions=[...options.options.map(redactVisible),...(options.total>20?[`… ${options.total} opzioni`]:[])];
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
    await until(async remaining=>fixed?await pinned.isChecked()===wanted:await (await current()).count()===1&&await l.isChecked({timeout:remaining})===wanted,t());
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
  const dialogs=[],traffic=new WeakMap();
  const refHints=new Map(),pendingRequests=new WeakMap(),histories=new WeakMap();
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
  function watch(p) {
    if(features.modules.length)extended().watch(p);
    if (watched.has(p)) return;
    watched.add(p);batch.pages.add(p);
    const requests=new Set();requests.revision=0;pendingRequests.set(p,requests);
    p.on('request',r=>{if(['xhr','fetch'].includes(r.resourceType())){requests.add(r);requests.revision++;}});
    const finished=r=>{if(requests.delete(r))requests.revision++;};
    p.on('requestfinished',finished);p.on('requestfailed',finished);
    const history=pageHistory();histories.set(p,history);
    const record=(type,status,counted)=>{history.add(type,status,counted);push({type,...(status?{status}:{})});};
    p.on('pageerror',error=>{record('pageerror');extensions?.capture.autoEvent(p,'pageerror',error);});
    p.on('console',m=>{
      if(m.type()==='error'){record('console');extensions?.capture.autoEvent(p,'console',m);}
      if(m.type()==='warning')history.add('warning');
    });
    // A navigation or the page itself cancels requests: not an error to report.
    p.on('requestfailed',request=>{record('network',undefined,request.failure()?.errorText!=='net::ERR_ABORTED');extensions?.capture.autoEvent(p,'failed',request);});
    p.on('response',r=>{
      if(r.status()>=400)record('http',r.status());
      if(r.status()>=400||extensions?.capture.auto?.expected)extensions?.capture.autoEvent(p,'response',r);
    });
    p.on('crash',()=>history.add('crash'));
    const load={active:new Set(),last:performance.now()};traffic.set(p,load);
    // An event stream stays open as long as the page: its headers are the answer.
    p.on('response',response=>{if(/^text\/event-stream/i.test(response.headers()['content-type']??'')){finished(response.request());load.active.delete(response.request());}});
    const ended=request=>{load.active.delete(request);load.last=performance.now();};
    p.on('request',request=>{load.active.add(request);load.last=performance.now();});
    p.on('requestfinished',ended);p.on('requestfailed',ended);
    p.on('framenavigated',frame=>{load.last=performance.now();if(frame===p.mainFrame())history.add('navigation');});
    // Same answer as Playwright without listeners, but visible to the caller.
    p.on('dialog',dialog=>{
      const type=dialog.type(),message=redactVisible(dialog.message()).slice(0,200);
      const plan=type==='beforeunload'?{accept:true}:batch.plans.shift();
      const blocked=Boolean(plan?.accept&&type!=='beforeunload'&&!batch.allowDestructive&&sensitive(message));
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
      try {await cdp.send('Fetch.enable',{patterns:[{urlPattern:'*',requestStage:'Response'}]});}
      catch(error) {await cdp.detach().catch(()=>{});throw error;}
      p.once('close',()=>{void cdp.detach().catch(()=>{});});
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
    session.context.on('page',p=>{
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
      const mock=batch.mocks.findLast(item=>item.url===request.url()&&(!item.method||item.method===request.method()));
      if(mock)return route.fulfill({status:mock.status??200,body:mock.body,headers:{'content-type':/^\s*[[{]/.test(mock.body)?'application/json':/^\s*</.test(mock.body)?'text/html; charset=utf-8':'text/plain; charset=utf-8',
        'access-control-allow-origin':request.headers().origin??'*','access-control-allow-credentials':'true'}});
      // Exact Cortex origins govern this flow, including cross-origin redirects and assets.
      return route.continue();
    });
  }
  async function inScope(p) {
    if(blockedPages.has(p)) throw fail('Navigazione esterna agli origin consentiti bloccata.');
    if (p.url() === 'about:blank') return;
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
    const {frame,...projection}=options;
    const deadline=Math.min(callDeadline,performance.now()+(options.timeout||8000));
    const doc=await documentFor(p,frame,timeLeft(deadline));
    const owner=typeof doc.page==='function'?doc.page():doc;
    const readyCheck=options.mode!=='candidates'&&options.waitForReady!==false;
    let data,observedTotal,waiting;
    for(let attempt=0;attempt<3;attempt++) {
      try {
      await doc.waitForLoadState('domcontentloaded',{timeout:timeLeft(deadline)});await inScope(doc);
      do {
        if(readyCheck)await until(()=>!(pendingRequests.get(owner)?.size),timeLeft(deadline)).catch(error=>{
          if(error.name==='TimeoutError')error.cortexMessage='Richieste ancora attive allo scadere del timeout. Se la pagina le tiene aperte (long-polling) usare waitForReady:false.';
          throw error;
        });
        data=await doc.evaluate(readCortexPage,{...projection,readyCheck,prefix:'s'+(++revision)});timeLeft(deadline);
        waiting=data.waiting;
        if(options.expectTotal!==undefined&&Number.isInteger(data.total))observedTotal=data.total;
        if(!data.cortexWaiting&&(!readyCheck||!pendingRequests.get(owner)?.size))break;
        await new Promise(resolve=>setTimeout(resolve,Math.min(40,timeLeft(deadline))));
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
        if(/CortexFieldAmbiguous/.test(error.message))throw fail('Campo ambiguo: restringere il selettore.');
        if(/CortexRecordTooLarge/.test(error.message))throw fail('Record oltre il budget disponibile. Ridurre fields o maxLength oppure separare le letture.');
        const cutGroup=error.message.match(/CortexGroupTooLarge:(\d+)/);
        if(cutGroup)throw fail(`Gruppo each oltre il budget: nessuna azione del gruppo eseguita. Ridurre fields o maxLength oppure usare limit:${cutGroup[1]} e proseguire con offset.`);
        if(attempt===2||!/execution context was destroyed|cannot find context with specified id/i.test(error.message))throw error;
        observedTotal=undefined;waiting=undefined;
      }
    }
    await inScope(doc);
    const clean=value=>typeof value==='string'?redactVisible(value):Array.isArray(value)?value.map(clean):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clean(v)])):value;
    const cleaned=clean(data);
    if(options.waitForReady===false){cleaned.pending=true;cleaned.incomplete=true;}
    for(const control of [...(cleaned.controls||[]),...(cleaned.candidates||[])])refHints.set(control.ref,control);
    while(refHints.size>5000)refHints.delete(refHints.keys().next().value);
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
  async function pageStep(p,{context,target},step,timeout,before) {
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
    else if(op==='offline'){batch.offline=value==='on';await context.setOffline(batch.offline);}
    else {
      // Every page of the flow counts, including an opener and closed popups.
      const pages=new Set([...before.keys(),...batch.pages,p]),found={};
      // Console and network events precede this answer on the same connection.
      await Promise.all([...pages].filter(page=>!page.isClosed()).map(page=>page.evaluate(()=>0).catch(()=>{})));
      for(const page of pages)for(const [kind,total] of histories.get(page)?.issues(value==='all'?{}:before.get(page))??[])found[kind]=(found[kind]??0)+total;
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
    let completed=0, failurePage=null, validated=false,actions=0,innerFailure=null,atomicContext=null,watchdog,aborting,timedOut=false,eventStart;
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
    const checkCancelled=()=>{if(signal?.aborted)throw cancelled();};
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
            if(s.op==='expect_checked'&&![undefined,'true','false'].includes(s.value))throw fail('expect_checked: value true oppure false.');
            if(s.op==='expect_attribute'&&!s.name)throw fail('expect_attribute richiede name e value.');
            if(s.op==='drag'&&!s.to?.trim())throw fail('drag richiede to, target di destinazione.');
            if(s.op==='dialog'&&!/^(accept(:[\s\S]*)?|dismiss)$/.test(s.value??''))throw fail('dialog: value accept, accept:testo oppure dismiss.');
            if(s.op==='offline'&&!['on','off'].includes(s.value))throw fail('offline: value on oppure off.');
            if(s.download&&s.op!=='click')throw fail('download richiede click.');
            if(s.op==='expect_url'&&!s.value.trim())throw fail('URL atteso vuoto: specificare una destinazione verificabile.');
            validateFields(s.fields);
            if(s.op==='each'&&s.fields?.some(f=>f.name==='data'))throw fail('Nome campo riservato in each: data.');
            if(['each','extract'].includes(s.op)&&(!s.target?.startsWith('css:')||s.withinRow))throw fail('each/extract richiedono target CSS.');
            if(s.op==='extract'&&!s.fields)throw fail('Estrazione senza fields.');
            if(s.expectTotal!==undefined&&s.op!=='extract')throw fail('expectTotal e ammesso soltanto in extract.');
            if(s.op==='each'&&(!s.steps||s.limit>50))throw fail('each richiede steps e limit massimo 50.');
            if(s.op!=='each'&&s.steps)throw fail('steps annidati ammessi solo in each.');
          }
          if(step.steps?.some(s=>s.frame||s.scope||s.popup||['expect_url','back','forward','reload','mock','offline','close'].includes(s.op)))throw fail('each opera nello stesso scope/frame, senza popup o navigazioni attese.');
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
      if (name==='cortex_open' && !permitted(args.url,currentConfig.origins)) throw fail('Origin non consentito: configura CORTEX_ALLOWED_ORIGINS.');
      active=true;
      let s=await session(name!=='cortex_open' && name!=='cortex_debug'), p=s.page;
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
      if (name==='cortex_open') {
        if(args.capture)extended().capture.start(s.context,{});
        // Only a page just created by our provider can skip recovery. Blank
        // popups, reused pages and injected providers keep the guarded path.
        if(!(s.freshPage===true&&p.url()==='about:blank'&&!blockedPages.has(p))) {
          // A denied popup may still be committing its error document. Explicit
          // open replaces that navigation, including before the popup has a URL.
          const oldCdp=await responsePolicy(p);
          let recover=blockedPages.has(p) || p.url()==='about:blank' || !permitted(p.url(),currentConfig.origins) || lastFailure?.tool==='cortex_open';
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
        const status=(await navigate(p,args.url,25000))?.status();await inScope(p);
        lastFailure=null;
          const observation=args.observe ? await observe(p,{limit:15},name) : {};
          // The page opened, but it is the error page of the server.
          return success({ok:true,...(status>=400?{status}:{}),url:safeUrl(p.url()),...observation});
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
      const before=new Map(s.context.pages().map(page=>[page,histories.get(page)?.counts()]));
      offlineContext=s.context;
      const started=performance.now(), deadline=callDeadline;
      startUrl=safeUrl(p.url());
      let incomplete=false,readChars=0,acted;
      const runAtomic=async(step,scope,frame)=>{
        atomicContext=null;
        eventStart=histories.get(p)?.sequence;
        checkCancelled();
        const timeout=Math.min(step.timeout||8000,Math.floor(deadline-performance.now()));
        if(timeout<=0)throw fail('Timeout complessivo del batch (60 secondi).');
        if(++actions>200)throw fail('Limite complessivo di 200 azioni raggiunto.');
        if(readChars>=18000)throw fail('Limite raccolta raggiunto: continuare con una lettura mirata.');
        const scopeRef=scope?.match(/^\[data-cortex-ref="(s\d+-e\d+)"\]$/)?.[1];
        const effective={...step,...(scope?{scope,scopeRef}:{})},selectedFrame=step.frame||frame;
        const stepDeadline=Math.min(deadline,performance.now()+timeout);
        const doc=await documentFor(p,selectedFrame,timeLeft(stepDeadline));
        atomicContext={doc,step:effective,timeout,frame:selectedFrame};
        if(step.op==='wait_ready'||step.ready)await waitReady(doc,{...step.ready,scope:effective.scope},()=>pendingRequests.get(p)?.size??0,timeLeft(stepDeadline),()=>pendingRequests.get(p)?.revision??0,acted?.page===p?acted.revision:undefined);
        if(actionOperations.includes(step.op)||pageOperations.includes(step.op))acted={page:p,revision:pendingRequests.get(p)?.revision??0};
        if(operation){extended().ledger.dispatch(operation.id,{step:completed+1,op:step.op});extended().capture.operation=operation.id;}
        if(pageOperations.includes(step.op)) {
          await pageStep(p,s,step,timeLeft(stepDeadline),before);
          if(operation)operation.record.steps.at(-1).state='completed';
          checkCancelled();
          s=await session();p=s.page;failurePage=p;return;
        }
        if(step.op==='upload')effective.files=await uploadFiles(step.value);
        if(effective.scope) {
          const anchor=doc.locator(effective.scope),{count,current}=await anchor.evaluateAll(identify);
          if(count!==1)throw fail(count?'Scope ambiguo: specificare un contenitore unico.':'Scope non trovato o rimosso.');
          if(scope&&!current)throw fail('Scope each sostituito o rimosso.');
        }
        if(step.op==='extract') {
          const value=await peek(p,{mode:'extract',scope:effective.scope,expectedScopeRef:scopeRef,frame:selectedFrame,items:step.target.slice(4),fields:step.fields,offset:step.offset,limit:step.limit,expectTotal:step.expectTotal,waitForReady:step.waitForReady,timeout:timeLeft(stepDeadline),maxChars:Math.min(8000,18000-readChars)});
          readChars+=JSON.stringify(value.records).length;
          incomplete ||= Boolean(value.incomplete);
          if(operation)operation.record.steps.at(-1).state='completed';
          return {records:value.records,total:value.total,...(value.nextOffset!==undefined?{nextOffset:value.nextOffset}:{}),...(value.incomplete?{incomplete:true}:{})};
        }
        if(extensions?.capture.auto)extensions.capture.auto.expected=step.response;
        let value;
        const responseWait=step.response?armResponse(p,step.response,timeLeft(stepDeadline)):null;
        try {
          if(step.op!=='wait_ready')value=await execute(doc,effective,Boolean(args.allowDestructive),timeLeft(stepDeadline),describeMatches,describeMissing,findTarget,settled,saveDownload);
          await responseWait?.promise;
        }finally{
          responseWait?.cancel();
          if(extensions?.capture.auto)extensions.capture.auto.expected=undefined;
        }
        if(operation)operation.record.steps.at(-1).state='completed';
        checkCancelled();
        if(scopeRef) {
          const anchor=doc.locator(scope);
          if(!(await anchor.evaluateAll(identify,scopeRef)).current)throw fail('Scope each sostituito o rimosso.');
        }
        s=await session();p=s.page;failurePage=p;
        return value;
      };
      for(const step of args.steps) {
        atomicContext=null;
        eventStart=histories.get(p)?.sequence;
        checkCancelled();
        if(step.op==='each') {
          const frame=step.frame||args.frame;
          const selection=await peek(p,{mode:'refs',scope:step.scope,frame,items:step.target.slice(4),fields:step.fields||[],limit:step.limit||50,offset:step.offset,waitForReady:step.waitForReady,timeout:Math.min(step.timeout||8000,timeLeft(deadline))});
          // Without an explicit page each means every element: never act on a part.
          if(step.limit===undefined&&selection.nextOffset!==undefined)throw fail(`each: ${selection.total} elementi, massimo 50 per step. Nessuna azione del gruppo eseguita: indicare limit e offset.`);
          if(actions+selection.records.length*step.steps.length>200)throw fail(`each: ${selection.records.length} elementi superano il limite di 200 azioni. Nessuna azione del gruppo eseguita: ridurre limit.`);
          const groups=[],collects=Boolean(step.fields)||step.steps.some(child=>child.op==='extract'||child.download);
          const collection={step:completed+1,...(collects?{groups}:{count:0}),total:selection.total,...(selection.nextOffset!==undefined?{nextOffset:selection.nextOffset}:{}),...(selection.incomplete?{incomplete:true}:{})};
          collected.push(collection);
          for(const [index,item] of selection.records.entries()) {
            atomicContext=null;
            innerFailure={itemIndex:(step.offset||0)+index+1,innerStep:1};
            const scope=`[data-cortex-ref="${item.ref}"]`,data=[];
            const {ref,...fields}=item;
            groups.push({...fields,data});
            const doc=await documentFor(p,frame,timeLeft(deadline));
            atomicContext={doc,step:{op:'each',target:`ref:${item.ref}`},timeout:Math.min(step.timeout||8000,timeLeft(deadline)),frame};
            if(!(await doc.locator(scope).evaluateAll(identify,item.ref)).current)throw fail('Elemento each sostituito: ripetere una lettura mirata.');
            for(const [inner,child] of step.steps.entries()) {
              innerFailure={itemIndex:(step.offset||0)+index+1,innerStep:inner+1};
              const value=await runAtomic(child,scope,frame);if(value)data.push(value);
            }
            innerFailure=null;if(!collects)collection.count++;
          }
          incomplete ||= Boolean(selection.incomplete);
        }else {
          const value=await runAtomic(step,undefined,args.frame);if(value)collected.push({step:completed+1,...value});
        }
        // Stop before another top-level operation; never silently replay actions.
        completed++;
        if(JSON.stringify(collected).length>24000){incomplete=true;break;}
      }
      lastFailure=null;
      const observation=args.observeAfter ? await observe(p,{limit:12,frame:args.frame},name) : {};
      const url=safeUrl(p.url());
      return success({ok:true,completed,ms:Math.round(performance.now()-started),...(url!==startUrl?{url}:{}),...(collected.length?{data:collected}:{}),...(incomplete?{incomplete:true}:{}),...observation});
    } catch(e) {
      if(signal?.aborted)e=cancelled();
      if(timedOut){e=fail('Budget di 60 secondi superato: pagine del flusso chiuse per interrompere le operazioni.');e.name='TimeoutError';}
      const failedIndex=e.cortexFailedAt ? e.cortexFailedAt-1 : completed;
      const op=args?.steps?.[failedIndex]?.op;
      const body={ok:false,phase:!validated?'validation':name==='cortex_peek'?'read':'execution',...(name==='cortex_run'?{completed,failedAt:e.cortexFailedAt || completed+1,...(operations.includes(op)?{op}:{}),...(innerFailure||{}),...(collected.length?{data:collected}:{}),...(e.cortexAmbiguity?{ambiguity:e.cortexAmbiguity}:{}),...(e.cortexRecovery?{recovery:e.cortexRecovery}:{}),...(e.cortexOptions?{options:e.cortexOptions}:{})}:{}),error:errorInfo(e)};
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
      const step=atomicContext?.step||args?.steps?.[failedIndex];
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
            const found=await (await findTarget(doc,step)).evaluateAll(([e],attribute)=>{
              if(!e||!attribute&&e.matches('input,textarea,select'))return null;
              // Like every reading: a credential typed in the page is never repeated.
              let shown=attribute?e.getAttribute(attribute):e.innerText;
              for(const field of document.querySelectorAll('input,textarea'))if(shown&&field.value&&(field.type==='password'||/password|token|secret|cookie|session|api.?key/i.test(`${field.name} ${field.id}`)))shown=shown.split(field.value).join('[redacted]');
              return shown;
            },step.op==='expect_attribute'?step.name:null);
            if(typeof found==='string'&&!/^(value|srcdoc|on.*|.*(token|nonce|secret|passw|session|cookie|auth|key).*)$/i.test(step.op==='expect_attribute'?step.name:''))body.actual=redactVisible(found.replace(/\s+/g,' ').trim()).slice(0,160);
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
