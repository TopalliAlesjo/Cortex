// Chromium never reports the end of a response whose body the page does not
// read, for example `if((await fetch(url)).ok)`. Silence cannot tell it from a
// slow one, but the page can: a body being read always reaches its end, and one
// that nobody can read any more cannot change the page.

const key='cortex.bodies';
// Runs in the page before its own code: knows which bodies are being read, and
// which answers the page still keeps. Proxies look like the originals.
export function watchBodies(key) {
  const symbol=Symbol.for(key);if(globalThis[symbol]||!globalThis.Response)return;
  const reading=new Map(),last=new Map(),kept=new Map(),streams=new WeakMap(),ended=new WeakSet(),owned=new WeakSet(),origins=new WeakMap(),bodies=new WeakMap(),twins=new WeakMap(),sent=new Set(),address=Object.getOwnPropertyDescriptor(Response.prototype,'url').get;
  // A Response built around the body of another one has no address of its own.
  const urlOf=response=>origins.get(response)??address.call(response);
  // from: a copy brings nothing more once its twin has been read, as in a cache.
  const keep=(url,object,from)=>{
    if(!url)return;
    twins.set(object,twins.get(from)??{read:false});
    const alive=(kept.get(url)??[]).filter(ref=>ref.deref());alive.push(new WeakRef(object));kept.set(url,alive);
  };
  // The page gets the promise that follows: a refusal nobody handles stays so.
  // sources: what brings nothing more once this reading is over.
  const track=(url,task,reader,...sources)=>{
    if(!url)return task;
    for(const source of sources)if(source)owned.add(source);
    const twin=[reader,...sources].map(object=>object&&twins.get(object)).find(Boolean);
    const add=by=>{const left=(reading.get(url)??0)+by;if(left)reading.set(url,left);else reading.delete(url);};
    // One block at a time: more can follow after a pause.
    const more=value=>{add(-1);if(value?.done===false)last.set(url,performance.now());else{last.delete(url);if(reader)ended.add(reader);if(value){if(twin)twin.read=true;for(const source of sources)if(source)ended.add(source);}}};
    add(1);return task.then(value=>{more(reader?value:{done:true});return value;},error=>{more();throw error;});
  };
  const proxy=(call,after)=>new Proxy(call,{apply(target,self,args){
    const result=Reflect.apply(target,self,args);
    try{return after(self,result,args)??result;}catch{return result;/* not a response of the network */}
  }});
  const wrap=(owner,name,after,kind='value')=>{
    const own=owner&&Object.getOwnPropertyDescriptor(owner,name);
    if(own?.[kind]&&own.configurable)Object.defineProperty(owner,name,{...own,[kind]:proxy(own[kind],after)});
  };
  wrap(globalThis,'fetch',(self,task)=>task.then(response=>{
    // The page can have replaced fetch with one that returns something else.
    try {
      const url=address.call(response);
      // What happened to an earlier answer of this address says nothing of it.
      sent.delete(url);for(const ref of kept.get(url)??[]){const old=ref.deref();if(old)owned.add(old);}
      keep(url,response);
    }catch{/* not a Response */}
    return response;
  }));
  for(const name of ['text','json','blob','arrayBuffer','bytes','formData'])wrap(Response.prototype,name,(response,task)=>track(urlOf(response),task,undefined,response,bodies.get(response)));
  wrap(Response.prototype,'clone',(response,copy)=>{const url=urlOf(response);if(url){origins.set(copy,url);keep(url,copy,response);}});
  wrap(Response.prototype,'body',(response,stream)=>{const url=urlOf(response);if(stream&&url&&!streams.has(stream)){streams.set(stream,url);bodies.set(response,stream);keep(url,stream,response);}},'get');
  const native=globalThis.Response;
  globalThis.Response=new Proxy(native,{construct(target,args,type){
    const response=Reflect.construct(target,args,type),url=streams.get(args[0]);
    if(url){origins.set(response,url);bodies.set(response,args[0]);owned.add(args[0]);keep(url,response,args[0]);}
    return response;
  }});
  native.prototype.constructor=globalThis.Response;
  const stream=globalThis.ReadableStream?.prototype;
  // Between two reads the body is paused for a while, then only kept: the page
  // may have stopped halfway.
  wrap(stream,'getReader',(self,reader)=>{const url=streams.get(self);if(url){streams.set(reader,url);origins.set(reader,self);owned.add(self);keep(url,reader,self);}});
  for(const name of ['ReadableStreamDefaultReader','ReadableStreamBYOBReader'])wrap(globalThis[name]?.prototype,'read',(reader,task)=>track(streams.get(reader),task,reader,origins.get(reader)));
  // What the page gives up brings nothing more either.
  for(const name of ['ReadableStreamDefaultReader','ReadableStreamBYOBReader'])wrap(globalThis[name]?.prototype,'cancel',reader=>{ended.add(reader);if(origins.has(reader))ended.add(origins.get(reader));});
  wrap(stream,'cancel',(self,task)=>{if(!self.locked)ended.add(self);});
  wrap(stream,'pipeTo',(self,task)=>track(streams.get(self),task,undefined,self));
  // What comes out is read in place of the original.
  wrap(stream,'pipeThrough',(self,next)=>{const url=streams.get(self);if(url){streams.set(next,url);keep(url,next,self);ended.add(self);owned.add(self);}});
  wrap(stream,'tee',(self,parts)=>{const url=streams.get(self);owned.add(self);if(url)for(const part of parts){streams.set(part,url);keep(url,part,self);}});
  for(const name of ['values',Symbol.asyncIterator])wrap(stream,name,(self,iterator,[options])=>{
    const url=streams.get(self);if(!url)return;
    streams.set(iterator,url);owned.add(self);keep(url,iterator,self);
    const next=iterator.next,leave=iterator.return;
    Object.defineProperty(iterator,'next',{configurable:true,writable:true,value(...args){return track(url,next.apply(iterator,args),iterator,self);}});
    Object.defineProperty(iterator,'return',{configurable:true,writable:true,value(...args){ended.add(iterator);if(!options?.preventCancel)ended.add(self);return leave.apply(iterator,args);}});
  });
  for(const name of ['compileStreaming','instantiateStreaming'])wrap(globalThis.WebAssembly,name,(self,task,[source])=>{
    task.catch(()=>{});// The page handles, or not, the promise that follows.
    return Promise.resolve(source).then(response=>{let url;try{url=urlOf(response);}catch{return task;}return track(url,task,undefined,response);},()=>task);
  });
  wrap(globalThis.Cache?.prototype,'put',(self,task,[,response])=>track(urlOf(response),task,undefined,response));
  // These never give their answers to the page.
  for(const name of ['add','addAll'])wrap(globalThis.Cache?.prototype,name,(self,task,[wanted])=>{
    const urls=[wanted].flat().map(one=>{const target=new URL(one.url??one,document.baseURI);target.hash='';return target.href;});
    return urls.reduce((next,url)=>track(url,next),task);
  });
  // Given to a worker or to another request: the page no longer sees it read.
  for(const name of ['Worker','MessagePort','ServiceWorker'])wrap(globalThis[name]?.prototype,'postMessage',(self,result,[,options])=>{
    for(const one of Array.isArray(options)?options:options?.transfer??[])if(streams.has(one))sent.add(streams.get(one));
  });
  const away=ref=>{const object=ref.deref();return Boolean(object?.locked)&&!owned.has(object);};
  // A body already read, or read through something else, brings nothing more.
  const useful=ref=>{const object=ref.deref();return Boolean(object)&&!ended.has(object)&&!twins.get(object)?.read&&!object.bodyUsed&&!object.locked;};
  Object.defineProperty(globalThis,symbol,{value:url=>reading.get(url)?'read':!kept.has(url)||sent.has(url)||kept.get(url).some(away)?'away':!(kept.get(url)??[]).some(useful)?'over':performance.now()-last.get(url)<2000?'paused':'kept'});
}
export const bodiesScript=`(${watchBodies})(${JSON.stringify(key)})`;
// Without an answer, or without the script above, a body counts as being read.
async function stateOf(frame,url) {
  let timer;
  const state=await Promise.race([frame.evaluate(([key,url])=>globalThis[Symbol.for(key)]?.(url),[key,url]).catch(()=>'over'),new Promise(resolve=>{timer=setTimeout(resolve,500);})]);
  clearTimeout(timer);return state??'read';
}

export function trackUnreadResponses(cdp,{find,settle,resume},{firstMs=5,againMs=250,keptMs=2000}={}) {
  // kept: how many answers of a place this document kept and never read. After
  // three nobody waits for the next, until one is read.
  const open=new Map(),kept=new Map();
  // One place for all the rows: /items/1, /items/2.
  const place=({url})=>url.split(/[?#]/)[0].split('/').map((part,i)=>i>2&&/\d/.test(part)?'#':part).join('/');
  const unread=entry=>{if(kept.size>200)kept.clear();kept.set(place(entry),(kept.get(place(entry))??0)+1);};
  const drop=id=>{clearTimeout(open.get(id)?.timer);open.delete(id);};
  const later=(id,entry,ms)=>{clearTimeout(entry.timer);entry.timer=setTimeout(()=>void check(id,entry),ms);entry.timer.unref?.();};
  const collect=async()=>{
    let timer;
    await Promise.race([cdp.send('HeapProfiler.collectGarbage').catch(()=>{}),new Promise(resolve=>{timer=setTimeout(resolve,500);})]);clearTimeout(timer);
  };
  const never=entry=>(kept.get(place(entry))??0)>2;
  // Whether the document that made the request is still in one of the frames.
  const present=async({loader})=>{
    const tree=await Promise.race([cdp.send('Page.getFrameTree').catch(()=>{}),new Promise(resolve=>{setTimeout(resolve,500).unref?.();})]);
    if(!tree)return true;
    for(const nodes=[tree.frameTree];nodes.length;){const {frame,childFrames=[]}=nodes.pop();if(frame.loaderId===loader)return true;nodes.push(...childFrames);}
    return false;
  };
  const look=async entry=>{
    let state=entry.empty?'over':await stateOf(entry.request.frame(),entry.url);
    // Read out of sight: only the end of the answer tells.
    if(state==='away'&&!await present(entry))return 'over';
    if(state==='away'){entry.unseen=(entry.unseen??0)+1;return entry.finished?'over':'read';}
    entry.unseen=0;
    if(state==='read'||state==='paused')kept.delete(place(entry));
    return state;
  };
  // A collection stops the page for a moment: they get rarer for the same answer.
  const due=entry=>performance.now()>=(entry.next??0);
  const collectFor=async entries=>{
    for(const entry of entries){entry.every=Math.min(1000,(entry.every??20)*2);entry.next=performance.now()+entry.every;}
    await collect();
  };
  const check=async(id,entry)=>{
    entry.request??=find(entry);
    if(entry.finished) {
      let state='over';try{state=await look(entry);}catch{/* unknown or gone */}
      entry.state=state;return;
    }
    // Playwright may not have handled the same answer yet.
    if(!entry.request){if(++entry.attempts<20)later(id,entry,againMs);return;}
    let state='over';
    try{state=await look(entry);}catch{/* its frame is gone */}
    // Another answer of the same address may be the one read a moment ago.
    if(state==='paused'&&open.get(id)===entry&&due(entry)){await collectFor([entry]);state=await stateOf(entry.request.frame(),entry.url).catch(()=>'over');}
    if(state==='paused')state='read';
    if(open.get(id)!==entry)return;
    entry.state=state;
    // It ended meanwhile: whoever relies on it looks at the state.
    if(entry.finished)return;
    if(state==='read') {
      if(entry.settled){entry.settled=false;resume(entry.request);}
      entry.at=performance.now();later(id,entry,entry.unseen?Math.min(againMs,firstMs*2**entry.unseen):againMs);
    }else if(!entry.settled){entry.settled=true;settle(entry.request);}
  };
  cdp.on('Network.requestWillBeSent',({requestId,request,type,loaderId})=>{
    drop(requestId);
    if(type==='Document')kept.clear();
    if(type==='Fetch')open.set(requestId,{url:request.url,method:request.method,loader:loaderId,attempts:0,settled:false});
  });
  cdp.on('Network.responseReceived',({requestId,response})=>{
    const entry=open.get(requestId);if(!entry)return;
    // A stream of events stays open as long as the page: nobody waits for it.
    if(/^text\/event-stream/i.test(response.mimeType??''))return drop(requestId);
    // Without a body there is nothing to read, even if the page keeps the answer.
    entry.empty=entry.method==='HEAD'||[204,205].includes(response.status)||Object.entries(response.headers??{}).some(([name,value])=>name.toLowerCase()==='content-length'&&value.trim()==='0');
    entry.timing=response.timing;entry.at=performance.now();later(requestId,entry,firstMs);
  });
  // All arrived, but the page may still have to use it. Chromium can also call
  // failed a body that a reader has followed to its end.
  for(const event of ['Network.loadingFinished','Network.loadingFailed'])cdp.on(event,({requestId})=>{
    const entry=open.get(requestId);if(!entry)return;
    if(!entry.at)return drop(requestId);
    clearTimeout(entry.timer);entry.finished=entry.settled=true;if(entry.request)settle(entry.request);
    if(open.size>200)for(const [id,{finished}] of open)if(finished){drop(id);break;}
  });
  return {
    // The page can still read an answer it keeps. Collecting its garbage tells
    // those from the forgotten ones. One kept for good is waited for only once,
    // but looked at again: reading it later puts it back among the pending.
    // quota: how long one operation waits in all for answers only kept, since a
    // page that polls has always a new one. Returns whether it had to wait: the
    // page may have just changed.
    async confirm(deadline=Infinity,quota={ms:keptMs}) {
      for(let waited=false;;waited=true) {
        const settled=[...open].filter(([,entry])=>entry.settled);
        for(const [id] of settled.splice(0,Math.max(0,settled.length-20)))drop(id);
        if(!settled.length)return waited;
        await Promise.all(settled.map(([id,entry])=>check(id,entry)));
        const doubtful=settled.map(([,entry])=>entry).filter(entry=>!entry.waited&&['kept','paused'].includes(entry.state)&&!entry.finished&&!never(entry)&&due(entry));
        if(doubtful.length) {
          await collectFor(doubtful);await Promise.all(settled.map(([id,entry])=>check(id,entry)));
        }
        let waiting=false;const idle=[];
        for(const [id,entry] of settled) {
          if(open.get(id)!==entry||!entry.settled)continue;
          if(entry.state==='over'){if(entry.kept&&!entry.waited)unread(entry);drop(id);}
          else if(['read','paused'].includes(entry.state))waiting=true;
          // All arrived and nobody is reading: as good as any other answer.
          else if(entry.waited||entry.finished)continue;
          else if(performance.now()-entry.at>=keptMs){entry.waited=true;unread(entry);}
          else{entry.kept=true;if(!never(entry))idle.push(entry);}
        }
        if(!waiting&&(!idle.length||quota.ms<=0)||performance.now()>=deadline)return waited;
        const since=performance.now();await new Promise(resolve=>setTimeout(resolve,40));
        if(!waiting)quota.ms-=performance.now()-since;
      }
    },
    stop(){for(const id of [...open.keys()])drop(id);}
  };
}
