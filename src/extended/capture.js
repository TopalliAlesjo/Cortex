/* global structuredClone */
import { createHash, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { setInterval, clearInterval, setTimeout, clearTimeout } from 'node:timers';
import { permitted, redact, redactData, safeUrl } from '../core/cortex-utils.js';
import { domainError, instrumentation } from './contracts.js';
import { acquireResponse, requestPayload } from './response-body.js';

const selectedHeaders=(headers,names)=>Object.fromEntries(names.filter(name=>['content-type','content-length','cache-control'].includes(name)&&typeof headers[name]==='string')
  .map(name=>[name,redact(headers[name].slice(0,256))]));
const isIssue=e=>e.kind==='network'?e.status>=400||e.state==='failed':e.kind==='console'?['warning','warn','error','pageerror'].includes(e.type):e.event==='error';
// Redact the complete record before clipping. Partial JSON must never fall back
// to free-text matching, which cannot reliably recognize nested secret keys.
function logText(value,limit) {
  const text=String(value??'');
  if(text.length>16384||Buffer.byteLength(text)>16384)return '[omitted:log-size]';
  // Only fixed, known labels are safe to retain before ambiguous content.
  const prefix=text.match(/^\s*\[(API|Vue warn|React)\](?=\s|$)/);
  if(prefix){
    const rest=text.slice(prefix[0].length).trim();
    return '['+prefix[1]+'] '+(/^(Offline|Timeout|Network Error)$/i.test(rest)?rest:'[omitted:prefixed-log]');
  }
  if(/^\s*[[{]/.test(text)){
    try{return JSON.stringify(redactData(JSON.parse(text))).slice(0,limit);}
    catch{return '[omitted:invalid-json]';}
  }
  if(text.includes('{')||/\[\s*["[]/.test(text))return '[omitted:mixed-json]';
  return redact(text).slice(0,limit);
}
function compactEvent(e){
  const {eventId,kind,method,url,status,type,state,event}=e;
  return {eventId,kind,...(method?{method}:{}),...(url?{url}:{}),...(status!=null?{status}:{}),
    ...(type?{type}:{}),...(state?{state}:{}),...(event?{event}:{}),...(e.finishedAt!==undefined?{ms:Math.max(0,e.finishedAt-e.at)}:{}),
    ...(e.body?.state==='available-redacted'?{body:true}:{}),...(e.payload?.state==='available-redacted'?{payload:true}:{})};
}

export class CaptureCollector {
  constructor({budget,pageIdentity,origins,allowResponseBodies=false,allowRequestBodies=false,now=Date.now}={}) {
    Object.assign(this,{budget,pageIdentity,origins,allowResponseBodies,allowRequestBodies,now});this.captures=new Map();this.listeners=[];this.active=null;this.context=null;
    this.bytes=0;this.closed=false;this.operation=null;
    this.sweepTimer=setInterval(()=>this.sweep(),30000);this.sweepTimer.unref?.();
  }
  on(emitter,event,callback) {
    const safe=(...args)=>{try{callback(...args);}catch{if(this.active)this.active.listenerErrors++;}};
    emitter.on(event,safe);this.listeners.push(()=>emitter.off(event,safe));
  }
  sweep(){for(const [id,c] of this.captures)if(c.stoppedAt!==null&&this.now()-c.stoppedAt>=600000)this.remove(id);}
  remove(id){const c=this.captures.get(id);if(c){this.bytes-=c.bytes;this.budget.release(c.bytes);this.captures.delete(id);}}
  hasRoom(c) {
    if(this.active!==c||c.stoppedAt!==null)return false;
    if(c.events.size>=c.maxEvents||c.bytes>=c.maxBytes||this.bytes>=4194304){c.dropped++;return false;}
    return true;
  }
  add(c,entry) {
    if(!this.hasRoom(c))return null;
    entry={...entry,eventId:randomUUID(),sequence:++c.sequence,at:this.now(),operationId:this.operation??null};
    const bytes=Buffer.byteLength(JSON.stringify(entry));
    if(c.bytes+bytes>c.maxBytes||this.bytes+bytes>4194304){c.dropped++;return null;}
    try{this.budget.reserve(bytes);}catch{c.dropped++;return null;}
    c.bytes+=bytes;this.bytes+=bytes;c.events.set(entry.eventId,entry);return entry;
  }
  update(c,entry,patch) {
    if(this.active!==c||!entry||c.stoppedAt!==null)return;
    const before=Buffer.byteLength(JSON.stringify(entry)),after=Buffer.byteLength(JSON.stringify({...entry,...patch})),delta=after-before;
    if(delta>0&&(c.bytes+delta>c.maxBytes||this.bytes+delta>4194304)){c.dropped++;return;}
    try {if(delta>0)this.budget.reserve(delta);else this.budget.release(-delta);}catch{c.dropped++;return;}
    Object.assign(entry,patch);c.bytes+=delta;this.bytes+=delta;
  }
  // Use the engine's existing page listeners. Allocate storage only on a signal.
  armAuto(page,operationId) {
    if(this.active||this.closed||!this.allowRequestBodies||!this.allowResponseBodies)return;
    this.auto={page,operationId};
  }
  finishAuto() {
    if(!this.auto)return;
    this.auto=null;
    if(this.active?.automatic)this.stop('automatic');
  }
  unexpected(url,method,status){
    const expected=this.auto?.expected;
    if(expected?.url===url&&(!expected.method||expected.method===method)&&expected.status!==undefined)
      return status!==expected.status;
    return status>=400;
  }
  automatic(page){
    if(this.auto?.page!==page||this.closed)return null;
    if(!this.active){
      this.sweep();
      // Automatic evidence may replace older automatic records, never manual ones.
      if(this.captures.size>=4&&!this.evictAuto())return null;
      this.start(null,{pageId:this.pageIdentity(page).pageId,payloads:true,
        headers:['content-type','content-length','cache-control'],maxEvents:12,maxBytes:49152},true);
    }
    return this.active.automatic?this.active:null;
  }
  evictAuto(){
    for(const c of this.captures.values())if(c.automatic&&c!==this.active){this.remove(c.captureId);return true;}
    return false;
  }
  autoEvent(page,kind,value){
    if(this.auto?.page!==page)return;
    try{
      if(kind==='console'||kind==='pageerror'){
        if(!permitted(page.url(),this.origins()))return;
        const c=this.automatic(page);
        if(c&&this.hasRoom(c))this.add(c,{kind:'console',...this.pageIdentity(page),type:kind==='console'?'error':kind,
          text:logText(kind==='console'?value.text():value.message,512)});
        return;
      }
      const response=kind==='response'?value:null,request=response?response.request():value;
      if(!['fetch','xhr','document'].includes(request.resourceType())||!permitted(request.url(),this.origins()))return;
      if(response&&!this.unexpected(request.url(),request.method(),response.status()))return;
      const c=this.automatic(page);if(!c||!this.hasRoom(c))return;
      const method=request.method();
      this.add(c,{kind:'network',...this.pageIdentity(page),url:safeUrl(request.url()),method,
        state:response?'received':'failed',status:response?.status()??null,
        requestHeaders:selectedHeaders(request.headers(),c.headers),
        ...(response?{headers:selectedHeaders(response.headers(),c.headers),body:{state:'omitted-policy',reason:'passive'}}:{}),
        ...(!['GET','HEAD','OPTIONS'].includes(method)?{payload:requestPayload(request,c.maxBodyBytes)}:{})});
    }catch{if(this.active?.automatic)this.active.listenerErrors++;}
  }
  start(context,args={},automatic=false) {
    if(args.bodies&&!this.allowResponseBodies)throw domainError('PolicyDenied','Body HTTP non autorizzati dall host.');
    if(args.payloads&&!this.allowRequestBodies)throw domainError('PolicyDenied','Payload HTTP non autorizzati dall host.');
    if((args.payloads||args.bodies||args.headers)&&args.channels&&!args.channels.includes('network'))throw domainError('PolicyDenied','Per dati HTTP includere network.');
    if(args.headers&&!this.allowRequestBodies&&!this.allowResponseBodies)throw domainError('PolicyDenied','Header HTTP non autorizzati dall host.');
    if(this.active)throw domainError('PolicyDenied','Capture già attiva nella sessione.');
    this.sweep();while(this.captures.size>=4)if(!this.evictAuto())this.remove(this.captures.keys().next().value);
    const c={captureId:randomUUID(),startedAt:this.now(),stoppedAt:null,reason:null,sequence:0,dropped:0,listenerErrors:0,bytes:0,
      maxEvents:args.maxEvents??5000,maxBytes:args.maxBytes??4194304,channels:args.channels??['network','console'],events:new Map(),requests:new WeakMap(),pageId:args.pageId??null,
      payloads:args.payloads===true,payloadCount:0,bodies:args.bodies===true,maxBodyBytes:args.maxBodyBytes??4096,bodyCount:0,headers:args.headers??['content-type']};
    c.streams=new Set();c.inFlight=new Set();
    this.captures.set(c.captureId,c);this.active=c;this.context=context;
    if(automatic){c.automatic=true;this.operation=this.auto.operationId??null;return;}
    const pageInfo=request=>{try{return this.pageIdentity(request.frame().page());}catch{return {pageId:null,documentEpoch:null};}};
    const eligible=info=>!c.pageId||c.pageId===info.pageId;
    const owned=request=>permitted(request.url(),this.origins());
    if(c.channels.includes('network')) {
      this.on(context,'request',request=>{
        if(!owned(request))return;
        const info=pageInfo(request);if(!eligible(info)||!this.hasRoom(c))return;
        const previous=c.requests.get(request.redirectedFrom());
        const requestHeaders=this.allowRequestBodies&&(args.headers||c.payloads)?selectedHeaders(request.headers(),c.headers):undefined;
        const capturePayload=c.payloads&&!['GET','HEAD','OPTIONS'].includes(request.method());
        const entry=this.add(c,{kind:'network',...info,url:safeUrl(request.url()),method:request.method().slice(0,16),resourceType:request.resourceType(),
          ...(requestHeaders?{requestHeaders}:{}),
          state:'pending',status:null,redirectedFrom:previous?.eventId??null,redirectedTo:null,
          body:{state:'omitted-policy',reason:c.bodies?'separate-stream-event':'No bounded body acquisition backend enabled'},headers:{state:'omitted-policy'},initiator:{state:'unsupported'}});
        if(entry){
          c.requests.set(request,entry);c.inFlight.add(entry);if(previous)this.update(c,previous,{redirectedTo:entry.eventId});
          if(capturePayload)this.update(c,entry,{payload:c.payloadCount++<16?requestPayload(request,c.maxBodyBytes):{state:'omitted-policy',reason:'payload-count-budget'}});
        }
      });
      this.on(context,'response',response=>{
        const entry=c.requests.get(response.request());if(!entry)return;
        const headers=this.allowResponseBodies&&(args.headers||c.bodies)?selectedHeaders(response.headers(),c.headers):undefined;
        this.update(c,entry,{status:response.status(),fromServiceWorker:response.fromServiceWorker(),responseAt:this.now(),...(headers?{headers}:{})});
      });
      const finish=(request,state)=>{
        const entry=c.requests.get(request);
        if(!c.inFlight.has(entry))return;
        const failure=state==='failed'?{failure:logText(request.failure()?.errorText??'unknown',512)}:{};
        this.update(c,entry,{state,finishedAt:this.now(),...failure});
        // Even a full budget can replace pending by dropping the verbose policy hint.
        if(entry.state==='pending')this.update(c,entry,{state,body:{state:'omitted-policy'}});
        c.inFlight.delete(entry);
      };
      this.on(context,'requestfinished',request=>finish(request,'completed'));
      this.on(context,'requestfailed',request=>finish(request,'failed'));
    }
    const attached=new WeakSet();
    const watch=page=>{
      if(attached.has(page))return;attached.add(page);
      const info=()=>this.pageIdentity(page);
      if(c.channels.includes('console')) {
        this.on(page,'console',message=>{if(!permitted(page.url(),this.origins())||!eligible(info())||!this.hasRoom(c))return;const l=message.location();this.add(c,{kind:'console',...info(),type:message.type(),text:logText(message.text(),2048),location:{url:safeUrl(l.url),line:l.lineNumber,column:l.columnNumber},stack:{state:'unsupported'},arguments:{state:'omitted-policy'}});});
        this.on(page,'pageerror',error=>{if(permitted(page.url(),this.origins())&&eligible(info())&&this.hasRoom(c))this.add(c,{kind:'console',...info(),type:'pageerror',text:logText(error.message,2048),stack:logText(error.stack,4096)});});
      }
      if(c.channels.includes('websocket'))this.on(page,'websocket',ws=>{
        if(!eligible(info()))return;
        c.socketCount=(c.socketCount??0)+1;if(c.socketCount>64){c.dropped++;return;}
        let url;try{url=new URL(ws.url());url.protocol=url.protocol==='wss:'?'https:':'http:';}catch{return;}
        if(!permitted(url.href,this.origins()))return;
        const socketId=randomUUID();this.add(c,{kind:'websocket',...info(),socketId,url:safeUrl(url.href),event:'open'});
        for(const event of ['framesent','framereceived'])this.on(ws,event,frame=>this.add(c,{kind:'websocket',...info(),socketId,event,bytes:Buffer.byteLength(frame.payload),payload:{state:'omitted-policy'}}));
        this.on(ws,'close',()=>this.add(c,{kind:'websocket',...info(),socketId,event:'close'}));
        this.on(ws,'socketerror',()=>this.add(c,{kind:'websocket',...info(),socketId,event:'error'}));
      });
      if(c.channels.includes('download'))this.on(page,'download',download=>{if(eligible(info()))this.add(c,{kind:'download',...info(),url:safeUrl(download.url()),suggestedFilename:redact(download.suggestedFilename().slice(0,128)),file:{state:'omitted-policy'}});});
    };
    context.pages().forEach(watch);this.on(context,'page',watch);
    this.on(context,'close',()=>this.stop('context-closed'));
    this.timer=setTimeout(()=>this.stop('duration-limit'),args.durationMs??30000);this.timer.unref?.();
    return this.status(c);
  }
  stop(reason='requested') {
    const c=this.active;if(!c)return null;
    clearTimeout(this.timer);for(const off of this.listeners.splice(0))off();
    c.unfinished=c.inFlight.size;
    for(const entry of c.inFlight)this.update(c,entry,{state:'stopped'});
    c.inFlight.clear();
    // Seal the record, not the transport. A late read must still deliver its bytes.
    for(const entry of c.streams)this.update(c,entry,{body:{state:'unavailable',reason:'stopped'}});
    c.streams.clear();
    c.stoppedAt=this.now();c.reason=reason;this.active=null;this.context=null;return this.status(c);
  }
  async responseBody(cdp,event,page) {
    // Taking a Fetch stream requires fulfill/fail. Never do this automatically.
    if(!this.active?.bodies||this.active.automatic)return false;
    const c=this.active,info=this.pageIdentity(page);
    if(!c.channels.includes('network')||c.pageId&&c.pageId!==info.pageId||!permitted(event.request.url,this.origins()))return false;
    const headers=event.responseHeaders??[],header=name=>headers.find(h=>h.name.toLowerCase()===name)?.value??'';
    const length=Number(header('content-length'));
    if(event.responseStatusCode<200||event.responseStatusCode>=300&&event.responseStatusCode<400||[204,205].includes(event.responseStatusCode)||event.request.method==='HEAD')return false;
    const eligible=/^(application\/(?:[\w.+-]*\+)?json|text\/plain)(?:;|$)/i.test(header('content-type'))&&header('content-length')!==''&&Number.isSafeInteger(length)&&length>=0&&length<=c.maxBodyBytes&&!header('content-encoding');
    const withinLimit=c.bodyCount<16;
    const entry=this.add(c,{kind:'network',...info,url:safeUrl(event.request.url),backendRequestId:event.networkId??null,status:event.responseStatusCode,
      method:event.request.method,backend:'CDP-Fetch-stream',headers:selectedHeaders(Object.fromEntries(headers.map(h=>[h.name.toLowerCase(),h.value])),c.headers),
      body:{state:eligible&&withinLimit?'pending':'omitted-policy',reason:!eligible?'mime-length-or-encoding':withinLimit?'stream-acquisition':'body-count-budget'},perturbation:'response-interception'});
    if(!entry||!eligible||!withinLimit)return false;
    c.bodyCount++;c.streams.add(entry);
    let reserved=false;
    try {
      this.budget.reserve(c.maxBodyBytes*3);reserved=true;
      const body=await acquireResponse(cdp,event,{maxBytes:c.maxBodyBytes});this.update(c,entry,{body});return true;
    }catch {this.update(c,entry,{body:{state:'unavailable',reason:'quota'}});return false;}
    finally{
      // A refused update (event or shared byte cap) must leave a terminal marker.
      if(entry.body.state==='pending')this.update(c,entry,{body:{state:'unavailable',reason:'quota'}});
      c.streams.delete(entry);
      if(reserved)this.budget.release(c.maxBodyBytes*3);
    }
  }
  get(id){this.sweep();const c=id?this.captures.get(id):this.active;if(!c)throw domainError('CaptureExpired','Capture assente, scaduta o estranea alla sessione.');return c;}
  evidence(operationId) {
    this.sweep();
    const c=this.active??[...this.captures.values()].reverse().find(c=>[...c.events.values()].some(e=>operationId&&e.operationId===operationId));
    if(!c)return {state:'not-armed',hint:'Arma capture prima delle azioni; nessuna acquisizione retroattiva.'};
    if(c.automatic)return {state:'sealed',captureId:c.captureId,automatic:true,complete:false,dropped:c.dropped};
    return {captureId:c.captureId,state:c.stoppedAt!==null?'sealed':'armed',dropped:c.dropped,complete:false,
      events:[...c.events.values()].filter(e=>operationId&&e.operationId===operationId).slice(-10).map(e=>({eventId:e.eventId,kind:e.kind,...(e.status!==undefined?{status:e.status}:{}),...(e.type?{type:e.type}:{})}))};
  }
  status(c){return {captureId:c.captureId,state:c.stoppedAt!==null?'sealed':'armed',startedAt:c.startedAt,stoppedAt:c.stoppedAt,
    reason:c.reason,events:c.events.size,pending:c.inFlight.size,...(c.unfinished?{unfinished:c.unfinished}:{}),dropped:c.dropped,listenerErrors:c.listenerErrors,
    ...(c.bodies?{pendingBodies:c.streams.size}:{}),...(c.payloads?{payloadPolicy:'bounded-opt-in'}:{}),
    instrumentation,coverage:{scope:c.pageId?'selected-page':'context-pages-and-frame-requests',complete:false,
      reasons:['no-pre-start-history','workers-and-sse-payloads-not-attached',...(c.unfinished?['unfinished-requests']:[]),...(c.dropped?['quota-loss']:[]),...(c.listenerErrors?['listener-error']:[])],
      enumeratedEventsComplete:!c.unfinished&&c.dropped===0&&c.listenerErrors===0},bodyPolicy:c.bodies?'bounded-stream-opt-in':'off',perturbation:c.bodies?'response-interception-can-abort-on-budget':'listeners-only',bytes:c.bytes};}
  call(context,args) {
    const fields={start:['pageId','channels','durationMs','maxEvents','maxBytes','bodies','payloads','maxBodyBytes','headers'],stop:['captureId'],status:['captureId'],summary:['captureId'],list:['captureId','cursor','limit','kind','operationId','compact','errorsOnly'],detail:['captureId','eventId']};
    if(Object.keys(args).some(key=>!['action','project_path',...fields[args.action]].includes(key)))throw domainError('PolicyDenied','Campi non ammessi per questa azione capture.');
    if(args.action==='start')return this.start(context,args);
    const c=this.get(args.captureId);
    if(args.action==='stop'){if(this.active!==c)throw domainError('PolicyDenied','Capture già chiusa.');return this.stop();}
    if(args.action==='detail'){const event=c.events.get(args.eventId);if(!event)throw domainError('BodyUnavailable','Evento non acquisito o non disponibile.');return structuredClone(event);}
    if(args.action==='list'){
      if(c.stoppedAt===null)throw domainError('PolicyDenied','Chiudere la capture prima della paginazione stabile.');
      const offset=args.cursor?Number(args.cursor.split(':')[1]):0;
      if(args.cursor&&(!args.cursor.startsWith(c.captureId+':')||!Number.isSafeInteger(offset)||offset<0))throw domainError('CaptureExpired','Cursore non valido per questa capture.');
      const filter=(args.kind??'all')+(args.errorsOnly?'-errors':'')+(args.operationId?'-'+createHash('sha256').update(args.operationId).digest('hex').slice(0,24):'');
      if(args.cursor&&args.cursor!==`${c.captureId}:${offset}:${filter}`)throw domainError('CaptureExpired','Filtro diverso da quello del cursore.');
      const compact=args.compact??c.automatic,events=[];let skipped=0,bytes=0,nextCursor=null;
      for(const event of c.events.values()){
        if(args.kind&&event.kind!==args.kind||args.operationId&&event.operationId!==args.operationId||args.errorsOnly&&!isIssue(event))continue;
        if(skipped++<offset)continue;
        if(events.length>=(args.limit??20)){nextCursor=`${c.captureId}:${offset+events.length}:${filter}`;break;}
        const item=compact?compactEvent(event):event;
        bytes+=Buffer.byteLength(JSON.stringify(item))+1;
        if(bytes>60000){
          if(!events.length)throw domainError('BudgetExceeded','Evento troppo grande. Usare compact:true.');
          nextCursor=`${c.captureId}:${offset+events.length}:${filter}`;break;
        }
        events.push(item);
      }
      const meta=compact?{dropped:c.dropped,listenerErrors:c.listenerErrors,pending:c.inFlight.size,...(c.unfinished?{unfinished:c.unfinished}:{})}:this.status(c);
      return {...meta,events:structuredClone(events),nextCursor};
    }
    if(args.action==='status')return this.status(c);
    const counts={};for(const e of c.events.values())counts[e.kind]=(counts[e.kind]??0)+1;
    return {...this.status(c),counts};
  }
  close(){this.auto=null;this.stop('session-close');clearInterval(this.sweepTimer);for(const id of this.captures.keys())this.remove(id);this.closed=true;}
}
