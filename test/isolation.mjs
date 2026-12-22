import http from 'node:http';
import assert from 'node:assert/strict';
import { createCortexRuntime } from '../src/index.js';
import { createPlaywrightProvider } from '../src/browser/playwright-provider.js';

const fixture=http.createServer((req,res)=>{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<main><h1>Sessione indipendente</h1></main>');});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${fixture.address().port}`;
const provider=createPlaywrightProvider(),getBrowserSession=provider.getBrowserSession,createIsolatedSession=provider.createIsolatedSession;
let sharedLaunches=0,dedicatedLaunches=0;
provider.getBrowserSession=async options=>{sharedLaunches++;return getBrowserSession(options);};
provider.createIsolatedSession=async options=>{dedicatedLaunches++;return createIsolatedSession(options);};
const runtime=createCortexRuntime({config:{origins:[origin],toolProfile:'extended'},policy:{allowScripts:true,isolateScripts:true},env:{},idleTimeoutMs:0,browserProvider:provider});
const call=async(name,args)=>{const r=await runtime.call(name,args);assert.equal(r.isError,undefined,JSON.stringify(r));return r.structuredContent;};
try {
  assert.equal((await runtime.call('cortex_open',{url:'https://denied.invalid/',newSession:true})).isError,true);
  assert.equal(sharedLaunches,0);assert.equal(dedicatedLaunches,0,'denied origin is rejected before any browser launch');
  const a=(await call('cortex_open',{url:origin,newSession:true})).sessionId;
  const b=(await call('cortex_open',{url:origin,newSession:true})).sessionId;
  assert.equal(sharedLaunches,0,'dedicated sessions do not initialize an unused root browser');
  assert.equal(dedicatedLaunches,2);
  const snapshot=(await call('cortex_observe',{sessionId:a,mode:'structure'})).data;
  const response=await runtime.call('cortex_evaluate',{sessionId:a,pageId:snapshot.target.pageId,expectedDocumentEpoch:snapshot.target.documentEpoch,operationId:'isolated-loop',timeout:150,code:'while(true){}'});
  assert.equal(response.isError,true);assert.equal(response.structuredContent.data.executionState,'unknown');
  assert.equal(response.structuredContent.data.termination,'dedicated-browser-process');assert.equal(response.structuredContent.data.terminationConfirmed,true);
  assert.equal((await call('cortex_peek',{sessionId:b})).heading,'Sessione indipendente');
  const closed=await runtime.call('cortex_peek',{sessionId:a});assert.equal(closed.isError,true);
  await call('cortex_open',{url:origin});const root=(await call('cortex_observe',{mode:'structure'})).data;
  const denied=await runtime.call('cortex_evaluate',{pageId:root.target.pageId,expectedDocumentEpoch:root.target.documentEpoch,operationId:'root-denied',code:'return 1;'});
  assert.equal(denied.isError,true);assert.equal(denied.structuredContent.error.kind,'PolicyDenied');
  await call('cortex_debug',{sessionId:b,closeSession:true});
  console.log('[PASS] Browser dedicati: loop terminato a livello processo, altra sessione integra, shared evaluate negato e cleanup');
}finally{await runtime.close();await new Promise(resolve=>fixture.close(resolve));}
