import { performance } from 'node:perf_hooks';
import { fail } from './cortex-utils.js';

export async function waitReady(doc,{scope,overlays=[],quietMs},pending,timeout,activity=()=>0,since=activity()) {
  // The long default waits for a request that may still start. Once the action
  // has produced its traffic, half of it is enough to notice a chained one.
  const quiet=()=>quietMs??(activity()!==since?50:100);
  const deadline=performance.now()+timeout;let quietSince=null,revision=activity(),waiting;
  while(performance.now()<deadline) {
    const before=activity();
    if(before!==revision){revision=before;quietSince=null;}
    // Request events already arrive on the Node lane. Do not spend renderer
    // round trips checking the DOM while network readiness is impossible.
    if(pending()) {
      waiting='network';
      quietSince=null;
      // Only a local counter is read here: a short interval costs nothing.
      await new Promise(resolve=>setTimeout(resolve,Math.min(10,Math.max(1,deadline-performance.now()))));
      continue;
    }
    const ready=await doc.evaluate(({scope,overlays})=>{
      const visible=e=>Boolean(e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden'&&getComputedStyle(e).display!=='none');
      const roots=scope?[...document.querySelectorAll(scope)]:[document.body];
      if(roots.length!==1||!roots[0])return 'scope';
      const root=roots[0];
      if(globalThis.jQuery?.active>0)return 'jquery';
      if([root,...root.querySelectorAll('[aria-busy="true"]')].some(e=>e.getAttribute('aria-busy')==='true'&&visible(e)))return 'aria-busy';
      return overlays.some(selector=>[...document.querySelectorAll(selector)].some(visible))?'overlay':true;
    },{scope,overlays});
    const now=performance.now();
    if(now>=deadline)break;
    const after=activity();
    if(after!==revision){revision=after;quietSince=null;}
    waiting=ready===true?'quiet':ready;
    if(ready===true&&!pending()) {quietSince??=now;if(now-quietSince>=quiet())return;}
    else quietSince=null;
    // Wake at the quiet deadline instead of rounding 100 ms up to 120 ms.
    const remainingQuiet=quietSince===null?40:Math.max(1,quiet()-(performance.now()-quietSince));
    await new Promise(resolve=>setTimeout(resolve,Math.min(40,remainingQuiet,Math.max(1,deadline-performance.now()))));
  }
  const error=fail('Timeout AJAX: richieste, overlay o aria-busy non pronti; nessun replay automatico.');
  error.name='TimeoutError';error.waiting=waiting;throw error;
}

export function armResponse(page,expected,timeout) {
  let timer,resolve,reject,lastStatus;
  const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});
  promise.catch(()=>{});
  const listener=response=>{
    if(response.url()!==expected.url||expected.method&&response.request().method()!==expected.method)return;
    if(expected.status!==undefined&&response.status()!==expected.status){lastStatus=response.status();return;}
    cleanup();resolve();
  };
  const closed=()=>{cleanup();reject(fail('Pagina chiusa durante attesa della risposta HTTP.'));};
  const cleanup=()=>{clearTimeout(timer);page.off('response',listener);page.off('close',closed);};
  page.on('response',listener);page.on('close',closed);
  timer=setTimeout(()=>{cleanup();const error=fail('Risposta HTTP attesa non ricevuta entro timeout; verificare gli effetti prima di riprendere.');
    error.name='TimeoutError';error.waiting='response';error.lastStatus=lastStatus;reject(error);},timeout);
  return {promise,cancel(){cleanup();resolve();}};
}
