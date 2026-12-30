// Compare two projections of the same live document, without external traffic.
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';
import { createCortexRuntime } from '../src/index.js';

const encode=process.env.CORTEX_BENCH_TOKENIZER
  ? createRequire(import.meta.url)(process.env.CORTEX_BENCH_TOKENIZER).encode : null;
const fixture=http.createServer((req,res)=>{
  const rows=Number(req.url.slice(1))===1000?1000:50;
  res.setHeader('Content-Type','text/html');
  res.end('<main><h1>Ordini</h1><button>Cerca</button><button>Nuovo</button><table><thead><tr><th>Numero</th><th>Cliente</th><th>Data</th><th>Stato</th><th>Totale</th></tr></thead><tbody>'+
    Array.from({length:rows},(_,i)=>`<tr><td>ORD-${1000+i}</td><td>Cliente ${i}</td><td>22/12/2026</td><td>In lavorazione</td><td>123,45 EUR</td></tr>`).join('')+
    '</tbody></table></main>');
});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const origin='http://127.0.0.1:'+fixture.address().port;
const runtime=createCortexRuntime({config:{origins:[origin]},idleTimeoutMs:0,env:{}});
const quantile=(values,p)=>values.toSorted((a,b)=>a-b)[Math.ceil(values.length*p)-1];
try {
  for(const rows of [50,1000]){
    const open=await runtime.call('cortex_open',{url:origin+'/'+rows,newSession:true});
    assert.ok(!open.isError,open.content[0].text);
    const {sessionId}=open.structuredContent;
    const times={controls:[],actions:[]},samples={};
    for(let i=0;i<45;i++){
      for(const mode of i%2?['controls','actions']:['actions','controls']){
        const start=performance.now();
        const response=await runtime.call('cortex_peek',{sessionId,mode});
        const ms=performance.now()-start;
        assert.ok(!response.isError,response.content[0].text);
        samples[mode]=response.content[0].text;
        if(i>=5)times[mode].push(ms);
      }
      const {tables,...expected}=JSON.parse(samples.controls);
      assert.equal(tables[0].domRows,rows);
      assert.equal(expected.controls.length,2);
      expected.controls=expected.controls.map(({role,ariaRole,...control})=>({...control,role:ariaRole??role}));
      assert.deepEqual(JSON.parse(samples.actions),expected);
    }
    for(const [mode,values] of Object.entries(times)){
      console.log(JSON.stringify({rows,mode,n:values.length,p50:quantile(values,.5),p95:quantile(values,.95),
        bytes:Buffer.byteLength(samples[mode]),tokens:encode?.(samples[mode]).length}));
    }
    await runtime.call('cortex_debug',{sessionId,closeSession:true});
  }
} finally {await runtime.close();await new Promise(resolve=>fixture.close(resolve));}
