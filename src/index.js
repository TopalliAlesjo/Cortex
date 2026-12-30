import { createCortex } from './core/cortex.js';
import { createConfigResolver } from './config/resolve.js';
import { createPlaywrightProvider } from './browser/playwright-provider.js';
import { captureScreenshot, screenshotPath } from './artifacts/screenshots.js';
import { fail, result, errorInfo } from './core/cortex-utils.js';
import { resolveFeatures, normalizeExtendedResult } from './extended/contracts.js';
import { createBudget } from './extended/store.js';
import { performance } from 'node:perf_hooks';
import { preflight } from './config/preflight.js';
import { validateCortexArguments } from './core/cortex-utils.js';
import { parseSteps } from './core/step-text.js';

function failure(kind,message) {const error=fail(message);error.name=kind;return result({ok:false,error:errorInfo(error)},true);}
// Hosts see what call() accepts; the engine validates the steps once parsed.
function published(definitions) {
  const copy=structuredClone(definitions),steps=copy.find(definition=>definition.name==='cortex_run')?.inputSchema.properties.steps;
  if(steps)steps.items={anyOf:[{type:'string',minLength:1},steps.items]};
  return copy;
}
export function createCortexRuntime({projectPath,config,policy,env,browserProvider,sessionLimits,idleTimeoutMs=600000,maxPending=64}={}) {
  if(!Number.isInteger(maxPending)||maxPending<1||!Number.isFinite(idleTimeoutMs)||idleTimeoutMs<0)throw fail('Limiti runtime non validi.');
  const provider=browserProvider??createPlaywrightProvider();
  const resolve=createConfigResolver({projectPath,config,policy,env});
  const features=resolveFeatures({config,policy,env}),budget=createBudget();
  const broker=createCortex({
    getBrowserSession:provider.getBrowserSession?.bind(provider),
    createIsolatedSession:provider.createIsolatedSession?.bind(provider),
    getSession:options=>provider.getSession(options),
    selectPage:(target,page)=>provider.selectPage(target,page),
    screenshotPath,captureScreenshot,sessionLimits,features,budget,
    resolveConfig:async project=>{
      const resolved=await resolve(project);
      provider.assertLaunch?.(resolved.launch);return resolved;
    }
  });
  const pending=[];
  const extendedNames=new Set(broker.definitions.filter(d=>d.outputSchema).map(d=>d.name));
  const adapt=(name,response)=>extendedNames.has(name)?normalizeExtendedResult(response):response;
  // One running call per isolated session; calls without sessionId share a lane.
  const running=new Map();
  let releasing=null,idle=null,state='accepting',closePromise=null;
  const clearIdle=()=>{clearTimeout(idle);idle=null;};
  async function release(idleRelease=false) {
    let failed=false;
    try {await provider.close();}catch {failed=true;}
    try {await broker.close({idle:idleRelease});}catch {failed=true;}
    if(failed)throw fail('Chiusura delle risorse Cortex non completata.');
  }
  function armIdle() {
    if(!idleTimeoutMs||state!=='accepting'||releasing||running.size||pending.length)return;
    clearIdle();idle=setTimeout(()=>{
      if(state!=='accepting'||running.size||pending.length)return;
      releasing=release(true).catch(()=>{state='failed';for(const entry of pending.splice(0)){entry.signal?.removeEventListener('abort',entry.cancel);entry.resolve(failure('RuntimeClosed','Cleanup Cortex fallito.'));}}).finally(()=>{releasing=null;pump();});
    },idleTimeoutMs);idle.unref?.();
  }
  function pump() {
    if(releasing||state!=='accepting')return;
    for(const entry of [...pending]) {
      if(running.has(entry.lane))continue;
      pending.splice(pending.indexOf(entry),1);
      entry.signal?.removeEventListener('abort',entry.cancel);
      if(entry.signal?.aborted) {entry.resolve(failure('AbortError','Operazione annullata prima dell’esecuzione.'));continue;}
      running.set(entry.lane,entry);
      entry.done=execute(entry).finally(()=>{running.delete(entry.lane);pump();});
    }
    armIdle();
  }
  async function execute(entry) {
    const forward=()=>entry.controller.abort();
    entry.signal?.addEventListener('abort',forward,{once:true});
    try {
      const started=performance.now();let raw;
      if(entry.name==='cortex_debug'&&entry.args.preflight===true) {
        validateCortexArguments(entry.args,broker.definitions.find(d=>d.name===entry.name).inputSchema);
        if(['sessionId','closeSession','screenshot','operationId','pages','diagnostics','target'].some(key=>Object.hasOwn(entry.args,key)))throw fail('Preflight richiede solo project_path e URL opzionale, senza sessione o screenshot.');
        raw=result({ok:true,preflight:await preflight({args:entry.args,resolve,features,provider,definitions:broker.definitions})});
      }else raw=await broker.call(entry.name,entry.args,{signal:entry.controller.signal});
      const response=adapt(entry.name,raw);
      if(response.structuredContent?.contractVersion===1){
        response.structuredContent.data.timing={queueMs:Math.round((started-entry.queuedAt)*100)/100,serverCallMs:Math.round((performance.now()-started)*100)/100};
        response.content=response.content.map(block=>block.type==='text'?{type:'text',text:JSON.stringify(response.structuredContent)}:block);
      }
      entry.resolve(response);
    }
    catch(error) {entry.resolve(result({ok:false,error:errorInfo(error)},true));}
    finally {entry.signal?.removeEventListener('abort',forward);}
  }
  return {
    definitions:published(broker.definitions),
    warm(){if(state==='accepting')provider.warm?.();},
    call(name,args={},options={}) {
      const immediate=response=>Promise.resolve(adapt(name,response));
      if(state!=='accepting')return immediate(failure('RuntimeClosed','Runtime Cortex non disponibile; creare una nuova istanza.'));
      if(!broker.has(name))return immediate(failure('UnknownTool','Tool Cortex non supportato.'));
      if(options.signal?.aborted)return immediate(failure('AbortError','Operazione annullata prima dell’esecuzione.'));
      if(pending.length>=maxPending)return immediate(failure('QueueFull','Coda Cortex piena; attendere il completamento delle richieste.'));
      let snapshot;try{snapshot=structuredClone(args);if(projectPath!==undefined&&snapshot&&typeof snapshot==='object'&&!Array.isArray(snapshot)&&!Object.hasOwn(snapshot,'project_path'))snapshot.project_path=projectPath;}catch{return immediate(failure('Error','Argomenti non validi.'));}
      if(name==='cortex_run'&&Array.isArray(snapshot?.steps)) {
        try {snapshot.steps=parseSteps(snapshot.steps);}
        catch(error) {return immediate(result({ok:false,phase:'validation',completed:0,failedAt:error.cortexFailedAt,error:errorInfo(error)},true));}
      }
      clearIdle();
      return new Promise(resolveCall=>{
        const entry={name,args:snapshot,lane:typeof snapshot?.sessionId==='string'?snapshot.sessionId:'',signal:options.signal,resolve:response=>resolveCall(adapt(name,response)),controller:new AbortController(),queuedAt:performance.now()};
        entry.cancel=()=>{
          const index=pending.indexOf(entry);
          if(index>=0){pending.splice(index,1);entry.resolve(failure('AbortError','Operazione annullata prima dell’esecuzione.'));armIdle();}
        };
        entry.signal?.addEventListener('abort',entry.cancel,{once:true});
        pending.push(entry);pump();
      });
    },
    close() {
      if(closePromise)return closePromise;
      state='draining';clearIdle();for(const entry of running.values())entry.controller.abort();
      for(const entry of pending.splice(0)) {
        entry.signal?.removeEventListener('abort',entry.cancel);
        entry.resolve(failure('RuntimeClosed','Runtime Cortex in chiusura.'));
      }
      closePromise=(async()=>{await Promise.all([releasing,...[...running.values()].map(entry=>entry.done)]);try{await release();state='closed';}catch(error){state='failed';throw error;}})();
      return closePromise;
    }
  };
}
