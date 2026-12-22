import { redact, redactData } from '../core/cortex-utils.js';
import { URLSearchParams } from 'node:url';
import { Buffer } from 'node:buffer';
import { setTimeout, clearTimeout } from 'node:timers';

// Playwright already holds these bytes. Never issue an extra request or decode files.
export function requestPayload(request,maxBytes) {
  const headers=request.headers(),mime=headers['content-type']?.split(';')[0].trim().toLowerCase();
  const form=mime==='application/x-www-form-urlencoded';
  if(headers['content-encoding']||(!form&&!/^application\/(?:[\w.+-]+\+)?json$/.test(mime)))
    return {state:'omitted-policy',reason:'mime-or-encoding'};
  if(Number(headers['content-length'])>maxBytes)return {state:'omitted-policy',reason:'size'};
  try {
    const raw=request.postDataBuffer();
    if(!raw?.length)return {state:'unavailable'};
    if(raw.length>maxBytes)return {state:'omitted-policy',reason:'size'};
    const text=raw.toString('utf8');
    let value;
    if(form){
      value=Object.create(null);
      for(const [key,item] of new URLSearchParams(text)){
        if(!Object.hasOwn(value,key))value[key]=[];
        value[key].push(item);
      }
    }else{
      value=JSON.parse(text);
      if(!value||typeof value!=='object')return {state:'omitted-policy',reason:'scalar'};
    }
    return {state:'available-redacted',bytes:raw.length,format:form?'form':'json',
      ...boundedText(JSON.stringify(redactData(value)),maxBytes)};
  }catch{return {state:'unavailable',reason:'invalid-or-inaccessible'};}
}

export function boundedRedactedText(value,maxBytes) {
  return boundedText(redact(value),maxBytes);
}
function boundedText(text,maxBytes) {
  if(Buffer.byteLength(JSON.stringify(text))<=maxBytes)return {text,truncated:false};
  let low=0,high=text.length;
  while(low<high){const mid=Math.ceil((low+high)/2);if(Buffer.byteLength(JSON.stringify(text.slice(0,mid)))<=maxBytes)low=mid;else high=mid-1;}
  return {text:text.slice(0,low),truncated:low<text.length};
}

// Fetch is already attached by the origin/redirect guard. Never refetch or use
// response.body(): read bounded IO chunks and restore the original bytes.
export async function acquireResponse(cdp,event,{maxBytes,timeoutMs=1500}) {
  let handle,timer,finished=false,total=0;const chunks=[];
  const control=async(method,args)=>{let t;try{return await Promise.race([cdp.send(method,args).then(()=>true,()=>false),new Promise(resolve=>{t=setTimeout(()=>resolve(false),500);})]);}finally{clearTimeout(t);}};
  try {
    const transfer=(async()=>{
      handle=(await cdp.send('Fetch.takeResponseBodyAsStream',{requestId:event.requestId})).stream;
      if(finished){await control('IO.close',{handle});throw Error('expired');}
      for(let reads=0;reads<maxBytes+2;reads++) {
        const part=await cdp.send('IO.read',{handle,size:Math.min(4096,maxBytes-total+1)});
        if(finished)throw Error('expired');
        const bytes=Buffer.from(part.data,part.base64Encoded?'base64':'utf8');total+=bytes.length;
        if(total>maxBytes)throw Error('body-byte-budget');chunks.push(bytes);
        if(part.eof)return Buffer.concat(chunks,total);
      }
      throw Error('body-read-budget');
    })();
    // The same deadline covers reading AND delivery: a stalled fulfill must not
    // hold the origin guard (and the application's request) indefinitely.
    const delivery=(async()=>{
      const bytes=await transfer;if(finished)throw Error('expired');
      await cdp.send('Fetch.fulfillRequest',{requestId:event.requestId,responseCode:event.responseStatusCode,
        responseHeaders:[...(event.responseHeaders??[]).filter(h=>h.name.toLowerCase()!=='content-length'),{name:'Content-Length',value:String(bytes.length)}],body:bytes.toString('base64')});
      return bytes;
    })();
    const bytes=await Promise.race([delivery,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('body-time-budget')),timeoutMs);})]);
    return {state:'available-redacted',bytes:bytes.length,...boundedRedactedText(bytes.toString('utf8'),maxBytes)};
  }catch {
    finished=true;
    const requestAborted=await control('Fetch.failRequest',{requestId:event.requestId,errorReason:'Aborted'});
    return {state:'unavailable',reason:'stream-failed-or-budget-exceeded',abortRequested:true,requestAborted};
  }finally {
    finished=true;clearTimeout(timer);if(handle)await control('IO.close',{handle});
  }
}
