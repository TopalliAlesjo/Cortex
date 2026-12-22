import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { resolveFeatures, extendedDefinitions, normalizeExtendedResult } from '../src/extended/contracts.js';
import { createBudget, BoundedStore } from '../src/extended/store.js';
import { OperationLedger, executeScript } from '../src/extended/execution.js';
import { CaptureCollector } from '../src/extended/capture.js';
import { migrateProfile, design } from '../src/extended/design.js';
import { validateCortexArguments, redact, redactData, result } from '../src/core/cortex-utils.js';
import { createCortexRuntime } from '../src/index.js';
import { acquireResponse, boundedRedactedText, requestPayload } from '../src/extended/response-body.js';

test('payload HTTP: form ripetuti, redazione, esclusione file, JSON invalido e limite reale',()=>{
  const read=(mime,body)=>requestPayload({headers:()=>({'content-type':mime}),postDataBuffer:()=>Buffer.from(body)},256);
  const form=read('application/x-www-form-urlencoded; charset=UTF-8','n=1&n=2&access%5Ftoken=private&user%5Bpassword%5D=private');
  assert.deepEqual(JSON.parse(form.text).n,['1','2']);
  assert.doesNotMatch(form.text,/private/);
  assert.equal(read('multipart/form-data','private').state,'omitted-policy');
  assert.equal(read('application/json','{"secret":"private"').state,'unavailable');
  assert.equal(read('application/json','€'.repeat(100)).reason,'size');
});

test('body streaming: ripristina byte originali, redige JSON e abortisce oltre quota',async()=>{
  const raw='{"password":"body-fixture-secret","error":"bad"}',calls=[];
  const cdp={send:async(method,args)=>{calls.push([method,args]);if(method==='Fetch.takeResponseBodyAsStream')return {stream:'s'};if(method==='IO.read')return {data:raw,eof:true};return {};}};
  const body=await acquireResponse(cdp,{requestId:'r',responseStatusCode:500,responseHeaders:[]},{maxBytes:256});
  assert.equal(body.state,'available-redacted');assert.doesNotMatch(body.text,/body-fixture-secret/);
  assert.equal(Buffer.from(calls.find(([m])=>m==='Fetch.fulfillRequest')[1].body,'base64').toString(),raw);assert.ok(calls.some(([m])=>m==='IO.close'));
  calls.length=0;const excessive=await acquireResponse(cdp,{requestId:'r',responseStatusCode:200},{maxBytes:8});
  assert.equal(excessive.requestAborted,true);assert.ok(calls.some(([m])=>m==='Fetch.failRequest'));assert.equal(calls.some(([m])=>m==='Fetch.fulfillRequest'),false);
  const bounded=boundedRedactedText('€'.repeat(200),256);assert.ok(Buffer.byteLength(JSON.stringify(bounded.text))<=256);assert.equal(bounded.truncated,true);
});

test('body streaming: deadline include fulfill e abort non confermato resta esplicito',async()=>{
  for(const abortFails of [false,true]) {
    const calls=[],never=new Promise(()=>{});
    const cdp={send:async(method)=>{
      calls.push(method);
      if(method==='Fetch.takeResponseBodyAsStream')return {stream:'s'};
      if(method==='IO.read')return {data:'ok',eof:true};
      if(method==='Fetch.fulfillRequest')return never;
      if(method==='Fetch.failRequest'&&abortFails)throw Error('disconnected');
      return {};
    }};
    const body=await acquireResponse(cdp,{requestId:'r',responseStatusCode:200},{maxBytes:256,timeoutMs:25});
    assert.equal(body.state,'unavailable');assert.equal(body.abortRequested,true);
    assert.equal(body.requestAborted,!abortFails);assert.ok(calls.includes('IO.close'));
  }
});

test('body streaming: stream arrivato dopo deadline viene chiuso senza lettura o fulfill',async()=>{
  const calls=[];let release;
  const cdp={send:async(method)=>{calls.push(method);if(method==='Fetch.takeResponseBodyAsStream')return new Promise(resolve=>{release=resolve;});return {};}};
  const body=await acquireResponse(cdp,{requestId:'r',responseStatusCode:200},{maxBytes:256,timeoutMs:25});
  assert.equal(body.state,'unavailable');release({stream:'late'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.ok(calls.includes('IO.close'));assert.equal(calls.includes('IO.read'),false);assert.equal(calls.includes('Fetch.fulfillRequest'),false);
});

test('catalogo host stabile: base 4, diagnostico 7, esteso 10 solo con capability script',async()=>{
  for(const [profile,policy,count] of [['base',{},4],['diagnostic',{},7],['extended',{},9],['extended',{allowScripts:true},10]]) {
    const runtime=createCortexRuntime({config:{toolProfile:profile},policy,env:{}});
    assert.equal(runtime.definitions.length,count);await runtime.close();
  }
  assert.throws(()=>resolveFeatures({config:{toolProfile:'unknown'},env:{}}));
  assert.throws(()=>resolveFeatures({config:{modules:['arbitrary']},env:{}}));
});
test('schema chiusi, array/items e numeri finiti, nessun pass-through CDP',()=>{
  const tools=extendedDefinitions(resolveFeatures({config:{toolProfile:'extended'},policy:{allowScripts:true},env:{}}));
  const visit=s=>{if(s.type==='array'){assert.ok(s.items);visit(s.items);}if(s.properties)for(const c of Object.values(s.properties))visit(c);};
  for(const tool of tools){visit(tool.inputSchema);visit(tool.outputSchema);assert.equal(tool.inputSchema.additionalProperties,false);assert.equal(tool.inputSchema.properties.method,undefined);}
  const spec=tools.find(t=>t.name==='cortex_observe').inputSchema;
  assert.throws(()=>validateCortexArguments({clip:{x:NaN,y:0,width:20,height:20}},spec));
  assert.throws(()=>validateCortexArguments({clip:{x:Infinity,y:0,width:20,height:20}},spec));
  assert.throws(()=>validateCortexArguments({clip:{x:0,y:0,width:20,height:20,execute:'bad'}},spec));
});
test('budget condiviso: rifiuto prima di superare quota, rilascio esatto',()=>{
  const budget=createBudget(100);budget.reserve(70);assert.throws(()=>budget.reserve(31),{name:'BudgetExceeded'});assert.equal(budget.used,70);
  budget.release(70);assert.equal(budget.used,0);assert.throws(()=>budget.reserve(-1));
});
test('error envelope v1 coerente anche per validation/cancel/SessionClosed',()=>{
  for(const kind of ['StaleObservation','AbortError','SessionClosed','QueueFull']) {
    const response=normalizeExtendedResult({content:[],structuredContent:{ok:false,error:{kind,message:'fixture'},phase:'validation',sessionId:'s',isolated:true},isError:true});
    assert.equal(response.structuredContent.contractVersion,1);assert.equal(response.structuredContent.error.kind,kind);assert.equal(response.structuredContent.data.phase,'validation');
    assert.deepEqual(JSON.parse(response.content[0].text),response.structuredContent);assert.equal(response.isError,true);
  }
});
test('store TTL/evizione e isolamento non riutilizzano identificatori sconosciuti',()=>{
  let now=0;const budget=createBudget(1000),a=new BoundedStore({budget,maxEntries:1,ttlMs:100,now:()=>now}),b=new BoundedStore({budget});
  try {
    a.put({state:'first'},'a');a.put({state:'second'},'b');assert.throws(()=>a.get('a'),{name:'StaleObservation'});
    assert.throws(()=>b.get('b'),{name:'StaleObservation'});now=101;assert.throws(()=>a.get('b'),{name:'StaleObservation'});assert.equal(budget.used,0);
  } finally{a.close();b.close();}
});
test('ledger idempotenza e conflitto argomenti: nessuna riesecuzione implicita',()=>{
  const budget=createBudget(),ledger=new OperationLedger(budget);
  ledger.begin('operation',{step:'click'});ledger.finish('operation',{structuredContent:{ok:true}});
  assert.equal(ledger.begin('operation',{step:'click'}).replay,true);
  assert.throws(()=>ledger.begin('operation',{step:'fill'}),{name:'PolicyDenied'});
  assert.throws(()=>ledger.get('another'),{name:'ExecutionUncertain'});
  ledger.close();assert.equal(budget.used,0);
});
test('ledger: il JSON speculare pesa una volta, testo diverso e metadati restano intatti',()=>{
  const budget=createBudget(),ledger=new OperationLedger(budget);
  try{
    const args={step:'click'},response=result({ok:false,data:'€'.repeat(12000)},true);
    assert.ok(Buffer.byteLength(JSON.stringify(response))>65536);
    ledger.begin('dual',args);ledger.finish('dual',response,'failed');
    assert.deepEqual(ledger.begin('dual',args).record.response,response);
    assert.ok(budget.used<40000);
    const custom={content:[{type:'text',text:'sintesi',annotations:{priority:1}}],structuredContent:{ok:true}};
    ledger.begin('custom',args);ledger.finish('custom',custom);
    assert.deepEqual(ledger.begin('custom',args).record.response,custom);
    ledger.begin('large',args);ledger.finish('large',result({data:'€'.repeat(24000)}));
    assert.equal(ledger.get('large').resultUnavailable,'result-size');
    const known=ledger.begin('large',args);
    assert.equal(known.replay,true);assert.equal(known.record.response,undefined);
  }finally{ledger.close();assert.equal(budget.used,0);}
});
test('ledger: gli id automatici non esauriscono la sessione e non tolgono quelli espliciti',()=>{
  const budget=createBudget(),ledger=new OperationLedger(budget);
  ledger.begin('mio',{n:1});ledger.finish('mio',result({ok:true}));
  const running=ledger.begin(undefined,{});
  let last;
  for(let n=0;n<600;n++){last=ledger.begin(undefined,{n}).id;ledger.dispatch(last,{step:1,op:'click'});ledger.finish(last,result({ok:true,n}));}
  assert.ok(ledger.records.size<=130);assert.ok(budget.used<400000);
  assert.equal(ledger.begin('mio',{n:1}).replay,true);assert.equal(ledger.get(last).executionState,'completed');
  assert.equal(ledger.get(running.id).executionState,'not-started','an unfinished operation is never dropped');
  assert.deepEqual(['automatic','bytes','hash'].filter(key=>key in ledger.get(last)),[]);
  ledger.close();assert.equal(budget.used,0);
});
test('ledger quota conserva tombstone, rifiuta nuova azione',()=>{
  const ledger=new OperationLedger(createBudget());for(let n=0;n<256;n++)ledger.begin(String(n),{});
  assert.throws(()=>ledger.begin('257',{}),{name:'BudgetExceeded'});assert.equal(ledger.begin('0',{}).replay,true);ledger.close();
});
function fixtureCollector() {
  const budget=createBudget(),page=new EventEmitter(),context=new EventEmitter();page.url=()=> 'https://allowed.test/';context.pages=()=>[page];
  const collector=new CaptureCollector({budget,pageIdentity:()=>({pageId:'p',documentEpoch:1}),origins:()=>['https://allowed.test']});
  const request=(url='https://allowed.test/api')=>({url:()=>url,frame:()=>({page:()=>page}),redirectedFrom:()=>null,method:()=> 'GET',resourceType:()=> 'fetch',failure:()=>({errorText:'blocked'})});
  return {budget,page,context,collector,request};
}
test('capture automatica passiva, stop manuale durante IO e immutabilità dopo consegna',async()=>{
  const {collector,page,context,budget}=fixtureCollector();
  const event={request:{url:page.url(),method:'GET'},requestId:'r',resourceType:'Fetch',responseStatusCode:500,
    responseHeaders:[{name:'content-type',value:'application/json'},{name:'content-length',value:'2'}]};
  const calls=[];
  let release,started;
  const reading=new Promise(resolve=>{started=resolve;});
  const bytes=new Promise(resolve=>{release=resolve;});
  const cdp={send:async method=>{
    calls.push(method);
    if(method==='Fetch.takeResponseBodyAsStream')return {stream:'s'};
    if(method==='IO.read'){started();return bytes;}
    return {};
  }};
  try{
    collector.allowRequestBodies=true;collector.allowResponseBodies=true;
    collector.armAuto(page,'auto');
    collector.autoEvent(page,'console',{text:()=> 'error'});
    assert.equal(await collector.responseBody(cdp,event,page),false);
    assert.deepEqual(calls,[]);collector.finishAuto();
    const {captureId}=collector.start(context,{bodies:true});
    const transfer=collector.responseBody(cdp,event,page);
    await Promise.race([reading,transfer.then(()=>{throw Error('stream non iniziato');})]);
    assert.equal(collector.call(context,{action:'status'}).pendingBodies,1);
    assert.equal(collector.stop().pendingBodies,0);
    const list=()=>collector.call(context,{action:'list',captureId});
    const snapshot=list();
    assert.deepEqual(snapshot.events[0].body,{state:'unavailable',reason:'stopped'});
    release({data:'{}',eof:true});assert.equal(await transfer,true);
    assert.ok(calls.includes('Fetch.fulfillRequest'));assert.ok(!calls.includes('Fetch.failRequest'));
    assert.deepEqual(list(),snapshot);
  }finally{collector.close();assert.equal(budget.used,0);}
});

test('console e pageerror: JSON redatto prima dei tagli, input incompleto o troppo grande omesso',()=>{
  const {collector,context,page,budget}=fixtureCollector();
  try{
    collector.allowRequestBodies=true;collector.allowResponseBodies=true;
    const text=JSON.stringify({nested:{clientSecret:'private-example'},padding:'x'.repeat(4500)});
    for(const auto of [true,false])for(const headers of [false,true]){
      if(auto)collector.armAuto(page,'logs');else collector.start(context);
      const samples=headers?['Authorization: Basic private-example','Cookie: a=1; b=private-example','[API] Offline','[API] '+text]
        :[text,text.slice(0,200),'Error: '+text,'€'.repeat(6000)+'private-example'];
      for(const value of samples){
        const message={type:()=> 'error',location:()=>({}),text:()=>value};
        const error={message:value,stack:value};
        if(auto){collector.autoEvent(page,'console',message);collector.autoEvent(page,'pageerror',error);}
        else {page.emit('console',message);page.emit('pageerror',error);}
      }
      const {captureId}=collector.active;
      if(auto)collector.finishAuto();else collector.stop();
      const {events}=collector.call(context,{captureId,action:'list',compact:false});
      assert.equal(events.length,8);assert.match(events[0].text,/redacted/);
      if(headers){
        assert.ok(events.slice(0,4).every(e=>e.text.endsWith('[redacted]')));
        assert.equal(events[4].text,'[API] Offline');
        assert.equal(events[6].text,'[API] [omitted:prefixed-log]');
      }else{
        assert.equal(events[0].text.length,auto?512:2048);
        assert.ok(events.slice(2).every(e=>e.text.startsWith('[omitted:')));
      }
      for(const {eventId} of events)assert.doesNotMatch(JSON.stringify(collector.call(context,{captureId,action:'detail',eventId})),/private-example/);
      assert.doesNotMatch(JSON.stringify(events),/private-example/);
    }
  }finally{collector.close();assert.equal(budget.used,0);}
});

test('capture automatica: permessi separati, priorità manuale e limiti di conservazione',()=>{
  const {collector,context,page,budget}=fixtureCollector();
  try{
    const signal=()=>collector.autoEvent(page,'console',{text:()=> 'test'});
    collector.allowResponseBodies=true;
    collector.armAuto(page,'no-payload');signal();assert.equal(collector.active,null);
    collector.allowRequestBodies=true;
    collector.armAuto(page,'clean');assert.equal(collector.unexpected('https://allowed.test/api','GET',200),false);
    collector.auto.expected={url:'https://allowed.test/api',status:404};
    assert.equal(collector.unexpected('https://allowed.test/api','GET',404),false);
    assert.equal(collector.unexpected('https://allowed.test/api','GET',200),true);
    collector.finishAuto();assert.equal(collector.captures.size,0);
    const manual=collector.start(context);
    collector.armAuto(page,'manual');signal();collector.finishAuto();
    assert.equal(collector.active.captureId,manual.captureId);assert.equal(collector.active.events.size,0);
    collector.stop();
    for(let i=0;i<6;i++){collector.armAuto(page,'error-'+i);signal();collector.finishAuto();}
    assert.equal(collector.captures.size,4);assert.ok(collector.get(manual.captureId));
    for(let i=0;i<3;i++){collector.start(context);collector.stop();}
    collector.armAuto(page,'no-slot');signal();collector.finishAuto();
    assert.ok([...collector.captures.values()].every(c=>!c.automatic));
  }finally{collector.close();assert.equal(budget.used,0);}
});
test('capture preventiva: pre-start escluso, 500 distinto da failure, stop immutabile',()=>{
  const {budget,context,collector,request}=fixtureCollector();const r=request();context.emit('request',r);
  try {
    assert.throws(()=>collector.start(context,{payloads:true}),{name:'PolicyDenied'});
    assert.throws(()=>collector.start(context,{headers:['content-type']}),{name:'PolicyDenied'});
    const c=collector.start(context,{durationMs:10000});context.emit('request',r);
    context.emit('response',{request:()=>r,status:()=>500,fromServiceWorker:()=>false});context.emit('requestfinished',r);
    collector.stop();context.emit('request',request());
    const list=collector.call(context,{action:'list',captureId:c.captureId});assert.equal(list.events.length,1);assert.equal(list.events[0].status,500);assert.equal(list.events[0].state,'completed');
    assert.equal(list.events[0].body.state,'omitted-policy');assert.equal(context.listenerCount('request'),0);
  }finally {collector.close();assert.equal(budget.used,0);}
});
test('capture: pagine entro quota, filtro stabile e nessun testo nella lista compatta',()=>{
  const {page,context,collector}=fixtureCollector();
  try{
    const {captureId}=collector.start(context);
    collector.operation='run-a';
    for(let i=0;i<30;i++)page.emit('console',{type:()=> 'warning',text:()=> '€'.repeat(2000),location:()=>({})});
    collector.operation='run-b';
    page.emit('console',{type:()=> 'log',text:()=> 'other',location:()=>({})});
    collector.stop();
    const args={action:'list',captureId,operationId:'run-a',errorsOnly:true,limit:100};
    let cursor,count=0;
    do{
      const result=collector.call(context,{...args,cursor});
      assert.ok(Buffer.byteLength(JSON.stringify(result))<65536);
      count+=result.events.length;cursor=result.nextCursor;
      if(cursor)assert.throws(()=>collector.call(context,{...args,cursor,operationId:'run-b'}),{name:'CaptureExpired'});
    }while(cursor&&count<=30);
    assert.equal(count,30);
    const compact=collector.call(context,{...args,compact:true});
    assert.equal(compact.events.length,30);assert.equal(compact.nextCursor,null);
    assert.doesNotMatch(JSON.stringify(compact),/€|other/);
  }finally{collector.close();}
});
test('capture: richieste interrotte allo stop, stato terminale anche a quota esaurita',()=>{
  const {context,collector,request,budget}=fixtureCollector();
  try{
    let now=0;collector.now=()=>now;
    const {captureId}=collector.start(context),r=request();
    context.emit('request',r);
    assert.equal(collector.call(context,{action:'status'}).pending,1);
    const sealed=collector.stop();
    assert.equal(sealed.state,'sealed');assert.equal(sealed.pending,0);assert.equal(sealed.unfinished,1);
    assert.equal(sealed.coverage.enumeratedEventsComplete,false);
    context.emit('requestfinished',r);
    const list=collector.call(context,{action:'list',captureId,compact:true});
    assert.equal(list.events[0].state,'stopped');assert.equal(list.unfinished,1);
    now=600000;
    assert.throws(()=>collector.get(captureId),{name:'CaptureExpired'});
    for(const [event,state] of [['requestfinished','completed'],['requestfailed','failed']]){
      const current=collector.start(context);
      context.emit('request',r);
      collector.active.maxBytes=collector.active.bytes;
      context.emit(event,r);
      const status=collector.stop();
      assert.equal(status.pending,0);assert.equal(status.dropped,1);
      assert.equal(collector.call(context,{action:'list',captureId:current.captureId}).events[0].state,state);
    }
  }finally{collector.close();assert.equal(budget.used,0);}
});
test('capture: non legge il testo della console oltre il limite di eventi',()=>{
  const {page,context,collector}=fixtureCollector();
  let reads=0;
  const msg={type:()=> 'error',location:()=>({}),text:()=>{reads++;return 'test';}};
  try{
    collector.start(context,{maxEvents:1});
    for(let i=0;i<1000;i++)page.emit('console',msg);
    assert.equal(collector.stop().dropped,999);assert.equal(reads,1);
    collector.allowRequestBodies=true;collector.allowResponseBodies=true;
    collector.armAuto(page,'burst');
    for(let i=0;i<1000;i++)collector.autoEvent(page,'console',msg);
    assert.equal(collector.active.dropped,988);assert.equal(reads,13);
    collector.finishAuto();
  }finally{collector.close();}
});
test('capture quote/perdite, origin negato e paginazione stabile senza filtri mutevoli',()=>{
  const {context,collector,request}=fixtureCollector();
  try {
    const c=collector.start(context,{maxEvents:2});context.emit('request',request('https://denied.test/'));for(let i=0;i<4;i++)context.emit('request',request());
    assert.throws(()=>collector.call(context,{action:'list',captureId:c.captureId}),{name:'PolicyDenied'});
    const status=collector.stop();assert.equal(status.events,2);assert.equal(status.dropped,2);assert.equal(status.coverage.complete,false);
    const list=collector.call(context,{action:'list',captureId:c.captureId,limit:1});assert.ok(list.nextCursor);
    assert.throws(()=>collector.call(context,{action:'list',captureId:c.captureId,cursor:list.nextCursor,kind:'console'}),{name:'CaptureExpired'});
    assert.throws(()=>collector.call(context,{action:'detail',captureId:'other',eventId:'x'}),{name:'CaptureExpired'});
    assert.throws(()=>collector.call(context,{action:'start',eventId:'x'}),{name:'PolicyDenied'});
  }finally{collector.close();}
});
test('capture console redatta, errori non leggono argomenti/getter',()=>{
  const {page,context,collector}=fixtureCollector();
  try{
    const c=collector.start(context);page.emit('console',{type:()=> 'warn',text:()=> 'password=fixture-secret Bearer opaque',location:()=>({url:'https://allowed.test/a?token=fixture-secret',lineNumber:1,columnNumber:2})});
    collector.stop();const events=collector.call(context,{action:'list',captureId:c.captureId}).events;
    assert.doesNotMatch(JSON.stringify(events),/fixture-secret|opaque/);assert.equal(events[0].stack.state,'unsupported');
  }finally{collector.close();}
});
test('profili: migrazione legacy non distruttiva e approvazioni importate rifiutate',()=>{
  const input={samples:[{tag:'button',fontSize:'16px'}],evidence:[],status:'approved',approval:{approver:'model'}};
  const migrated=migrateProfile(input);assert.equal(migrated.schemaVersion,1);assert.equal(migrated.status,'draft');assert.equal(migrated.approval,null);assert.equal(input.status,'approved');
  assert.throws(()=>migrateProfile({...input,schemaVersion:99}),{name:'UnsupportedCapability'});
  assert.throws(()=>migrateProfile({...input,samples:[{password:'bad'}]}),{name:'PolicyDenied'});
});

test('redazione JSON: chiavi quotate/escape, strutture annidate e valori con spazi',()=>{
  for(const text of ['{"password":"fixture secret with spaces","n":2}', 'log: {"token":"fixture secret with spaces"}', '{"pass\\u0077ord":"fixture-secret"}', 'password="fixture secret with spaces"', '{"password":"fixture secret with spaces']) {
    assert.doesNotMatch(redact(text),/fixture|secret with spaces/);
  }
  const data=redactData({properties:{password:{type:'string',value:'fixture-secret'},nested:{token:['fixture-secret']}},safe:2});
  assert.equal(data.properties.password,'[redacted]');assert.equal(data.safe,2);assert.doesNotMatch(JSON.stringify(data),/fixture/);
});

test('capture console elimina segreti JSON prima dello storage',()=>{
  const {page,context,collector}=fixtureCollector();
  try {
    const c=collector.start(context);
    page.emit('console',{type:()=> 'log',text:()=> '{"password":"fixture secret","nested":{"api_key":"fixture-secret"}}',location:()=>({})});
    collector.stop();assert.doesNotMatch(JSON.stringify(collector.call(context,{action:'list',captureId:c.captureId})),/fixture/);
  } finally {collector.close();}
});

test('serializer limita in UTF-8 il risultato prima del trasferimento browser',async()=>{
  const run=code=>runInNewContext(`(${executeScript.toString()})({code,argument:null})`,{code,Element:class {},TextEncoder});
  const small=await run('return {n:42}');assert.equal(small.state,'available');assert.equal(small.value.properties.n,42);
  for(const code of ['return Array(10).fill("x".repeat(8192))','return Array(10).fill("€".repeat(8192))','return {["k".repeat(40000)]:1}']) {
    const result=await run(code);assert.equal(result.state,'truncated');assert.ok(Buffer.byteLength(JSON.stringify(result))<32768);
  }
});

test('design invalida e persiste revoca approvazione dopo cambio dipendenze',()=>{
  const budget=createBudget(),snapshots=new BoundedStore({budget}),profiles=new BoundedStore({budget});
  const samples=[{tag:'button',fontSize:'16px'}];
  const snapshot=(id,sources)=>({snapshotId:id,sources,designSample:samples,target:{pageId:'p',documentEpoch:1},state:{viewport:{width:800,height:600}}});
  try {
    snapshots.put(snapshot('a',[{url:'a.css'}]),'a');snapshots.put(snapshot('b',[{url:'b.css'}]),'b');
    const features={approvedDesign:{samplesHash:createHash('sha256').update(JSON.stringify(samples)).digest('hex'),approver:'fixture-host',version:'1'}};
    const call=args=>design({args,snapshots,profiles,features});
    const profile=call({action:'build',snapshotIds:['a']});assert.equal(profile.status,'approved');
    assert.equal(call({action:'compare',profileId:profile.profileId,snapshotIds:['a']}).approvedReference,true);
    const comparison=call({action:'compare',profileId:profile.profileId,snapshotIds:['b']});
    assert.equal(comparison.stale,true);assert.equal(comparison.approvedReference,false);assert.equal(comparison.verdict,'review-required');
    const saved=call({action:'get',profileId:profile.profileId});assert.equal(saved.status,'draft');assert.equal(saved.approval,null);
    assert.equal(call({action:'compare',profileId:profile.profileId,snapshotIds:['a']}).approvedReference,false);
  }finally {snapshots.close();profiles.close();assert.equal(budget.used,0);}
});
