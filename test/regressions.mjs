// Permanent coverage for review findings C08-C12: both the MCP answer and the
// effects left on the page are checked, on loopback fixtures only.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createCortexRuntime } from '../src/index.js';

const row=(id,cells,button='Vai')=>`<tr id="${id}">${cells}<td><button onclick="hit('${id}')">${button}</button></td></tr>`;
const pages={
  '/rows':`<main><p id="hits"></p><table><tbody>
    ${row('beta','<td>Beta<span hidden>Ghost</span></td>')}
    ${row('hidden-key','<td>Gamma<span style="visibility:hidden">Delta</span></td>')}
    ${row('visible-key','<td>Delta</td>')}
    ${row('cells','<td>Mario</td><td>Rossi</td>')}
    ${row('inline','<td>12<b>.50</b></td>')}
    ${row('blocks','<td><div>77</div><div>88</div></td>')}
    ${row('late','<td>Zeta</td>').replace('<button','<button disabled')}
    <tr id="shadow"><td>Ombra</td><td><x-action></x-action></td></tr></tbody></table>
    <div role="table"><div role="row" id="contents" style="display:contents"><span role="cell">Contents</span><button onclick="hit('contents')">Vai</button></div></div>
    <table id="layout"><tr><td>Pratica 9 <button id="outer" onclick="hit('outer')">Stampa</button><table><tr><td>Alfa</td><td><button onclick="hit('alfa')">Apri</button></td></tr><tr><td>Omega</td><td>-</td></tr></table></td></tr></table>
    <button id="reveal" onclick="setTimeout(()=>document.querySelector('#beta td').textContent='Tardiva',150)">Mostra</button>
    <button id="clone" onclick="const copy=document.querySelector('#visible-key').cloneNode(true);copy.id='copy';copy.cells[0].textContent='Copia';copy.querySelector('button').setAttribute('onclick','hit(&quot;copy&quot;)');document.querySelector('tbody').append(copy)">Clona</button>
    <button id="rerender" onclick="setTimeout(()=>{const old=document.querySelector('#late'),fresh=old.cloneNode(true);fresh.querySelector('button').disabled=false;old.replaceWith(fresh)},200)">Rigenera</button></main>
    <script>function hit(id){document.querySelector('#hits').textContent+=id+';';}
    document.querySelector('x-action').attachShadow({mode:'open'}).innerHTML='<button onclick="hit(\\'shadow\\')">Componente</button>';</script>`,
  '/check':`<main><p id="hits"></p><table><tbody></tbody></table></main><script>
    function render(keep,lose){document.querySelector('tbody').innerHTML=['keep','lose'].map(id=>'<tr><td>'+id+'</td><td><input id="'+id+'" type="checkbox" '+((id==='keep'?keep:lose)?'checked':'')+' onclick="hit(this)"></td></tr>').join('');}
    function hit(box){document.querySelector('#hits').textContent+=box.id+';';render(box.id==='keep'?box.checked:document.querySelector('#keep').checked,false);}
    render(false,false);</script>`,
  '/budget':`<main><p id="hits"></p>${[1,2,3].map(n=>`<article>${'x'.repeat(500)}<button onclick="hit('a${n}')">Segna</button></article>`).join('')}
    <button id="confirm" onclick="hit('confirm')">Conferma</button></main><script>function hit(id){document.querySelector('#hits').textContent+=id+';';}</script>`,
  '/expand':`<main><p id="hits"></p>
    <style>.fold{height:0;overflow:hidden}.fold.on{height:auto}</style>
    ${[['open','<div id="p-open">Aperto</div>'],['closed','<div id="p-closed" hidden>Chiuso</div>'],['folded','<div id="p-folded" class="fold">Ripiegato</div>'],
      ['clipped','<div class="fold"><div id="p-clipped">Ritagliato</div></div>'],['empty','<div id="p-empty"></div>'],['missing','']]
      .map(([id,panel])=>`<button id="${id}" aria-controls="p-${id}" onclick="toggle('${id}')">${id}</button><section>${panel}</section>`).join('')}
    <button id="aria" aria-expanded="false" onclick="hit('aria');this.setAttribute('aria-expanded',this.getAttribute('aria-expanded')!=='true')">aria</button>
    <details><summary id="summary" onclick="hit('summary')">Dettagli</summary>Contenuto</details></main>
    <script>function hit(id){document.querySelector('#hits').textContent+=id+';';}
    function toggle(id){hit(id);const panel=document.querySelector('#p-'+id);
      if(!panel){document.querySelector('#missing').insertAdjacentHTML('afterend','<div id="p-missing">Creato</div>');return;}
      const fold=panel.closest('.fold');if(fold)fold.classList.toggle('on');else panel.hidden=!panel.hidden;}</script>`,
  '/many':`<body><script>document.body.innerHTML='<main>'+'<div>r</div>'.repeat(10002)+'</main>';</script></body>`,
  '/many-controls':`<body><script>document.body.innerHTML='<main>'+'<button>b</button>'.repeat(10002)+'</main>';</script></body>`,
  '/many-rows':`<body><script>document.body.innerHTML='<main><table><tbody>'+'<tr><td>r</td></tr>'.repeat(10002)+'</tbody></table></main>';</script></body>`,
  '/each':`<main><p id="hits"></p><p id="confirmed"></p>${'<article><button onclick="hits.textContent+=1">S</button></article>'.repeat(60)}<button id="confirm" onclick="confirmed.textContent='si'">Conferma</button></main>`,
  '/sample':`<main>${Array.from({length:8},(_,i)=>`<button>Voce ${i+1}</button>`).join('')}<section id="part"><button>Interno</button></section>
    <a href="#" id="add" onclick="document.querySelector('main').insertAdjacentHTML('afterbegin','<button>Nuova</button>');return false">Aggiungi</a>
    <a href="#" id="drop" onclick="document.querySelector('#part').remove();return false">Rimuovi</a></main>`
};
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'cortex-regressions-'));
const fixture=http.createServer((req,res)=>{
  res.writeHead(pages[req.url]?200:404,{'Content-Type':'text/html; charset=utf-8'});res.end('<!doctype html>'+(pages[req.url]??''));
});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${fixture.address().port}`;
const runtime=createCortexRuntime({config:{origins:[origin],artifacts:temp,toolProfile:'visual'},idleTimeoutMs:0,env:{}});
let sessionId;
const call=async(name,args={},ok=true)=>{
  const response=await runtime.call(name,{...(sessionId?{sessionId}:{}),...args});
  assert.equal(!response.isError,ok,`${name}: ${JSON.stringify(response.structuredContent)}`);
  return response.structuredContent;
};
const open=async url=>{const state=await call('cortex_open',{url:origin+url,...(sessionId?{}:{newSession:true})});sessionId??=state.sessionId;};
const run=(steps,ok=true)=>call('cortex_run',{steps},ok);
const hits=async()=>(await call('cortex_peek',{mode:'extract',items:'#hits',fields:[{name:'text'}],waitForReady:false})).records[0]?.text.replaceAll(' ','')??'';
const click=(withinRow,extra={})=>({op:'click',target:'button',withinRow,timeout:400,...extra});

try {
  {
    await open('/rows');
    assert.deepEqual((await call('cortex_peek',{mode:'actions',query:'Ghost'})).controls,[]);
    const hidden=await run([click('Ghost')],false);
    assert.equal(hidden.completed,0);assert.equal(hidden.error.kind,'TimeoutError');assert.deepEqual(hidden.diagnosis,{matches:0});
    const {controls}=await call('cortex_peek',{mode:'actions',query:'Beta'});
    const byRef=await run([click('Ghost',{target:controls[0].ref})],false);
    assert.equal(byRef.error.kind,'StaleRef');assert.deepEqual(byRef.recovery.candidates,[]);
    await run([{op:'expect_count',target:'button',withinRow:'Ghost',count:0},{op:'expect_hidden',target:'button',withinRow:'Ghost'}]);
    await run([{op:'expect_visible',target:'button',withinRow:'Ghost',timeout:300}],false);
    assert.equal(await hits(),'');
    await run([click('delta')]);assert.equal(await hits(),'visible-key;');
    for(const [text,id] of [['Mario Rossi','cells'],['12.50','inline'],['Contents','contents'],['Ombra','shadow']]){
      const before=await hits();await run([click(text)]);assert.equal(await hits(),`${before}${id};`);
    }
    assert.equal((await call('cortex_peek',{mode:'actions',query:'12.50'})).controls.length,1);
    const before=await hits();
    await run([click('7788')],false);assert.equal(await hits(),before);
    console.log('[PASS] C08 testo nascosto: zero click, stessa chiave visibile e testo diviso tra celle');

    await run([{op:'click',target:'#reveal'},{op:'expect_text',target:'td:first-child',withinRow:'Tardiva',value:'Tardiva',timeout:2000}]);
    await run([{op:'click',target:'#clone'},click('Copia')]);
    assert.equal(await hits(),`${before}copy;`);
    await run([click('Delta')]);assert.equal(await hits(),`${before}copy;visible-key;`);
    // The target stays disabled until its row is replaced during the auto-wait.
    await run([{op:'click',target:'#rerender'},click('Zeta',{timeout:4000})]);
    assert.equal(await hits(),`${before}copy;visible-key;late;`);
    // The outer layout row contains Omega too, but its button belongs to Alfa.
    const nested=await hits();
    await run([click('Omega',{target:'role:button|Apri'})],false);assert.equal(await hits(),nested);
    await run([click('Alfa'),click('Pratica 9',{target:'role:button|Stampa'})]);assert.equal(await hits(),`${nested}alfa;outer;`);
    console.log('[PASS] C08 righe tardive, clonate e rigenerate: un solo click sulla riga corretta');
  }
  for(const row of [{withinRow:'keep'},{}]){
    await open('/check');
    const check=(id,op='check')=>({op,target:'#'+id,timeout:500,...(row.withinRow?{withinRow:id}:{})});
    await run([check('keep'),check('keep'),check('keep','uncheck')]);assert.equal(await hits(),'keep;keep;');
    // The page rejects the change: report it, without clicking again.
    await run([check('lose')],false);assert.equal(await hits(),'keep;keep;lose;');
  }
  console.log('[PASS] check e uncheck: un solo click anche se la riga viene rigenerata');
  {
    const fields=Array.from({length:8},(_,i)=>({name:'column'+i,maxLength:500}));
    const mark={op:'click',target:'button'},confirm={op:'click',target:'#confirm'};
    await open('/budget');
    for(const limit of [undefined,3]){
      const cut=await run([{op:'each',target:'article',fields,...(limit?{limit}:{}),steps:[mark]},confirm],false);
      assert.equal(cut.completed,0);assert.match(cut.error.message,/limit:1 /);assert.equal(await hits(),'');
    }
    const page=await run([{op:'each',target:'article',fields,limit:1,steps:[mark]},confirm]);
    assert.equal(page.completed,2);assert.equal(page.incomplete,true);assert.equal(page.data[0].nextOffset,1);
    assert.equal(await hits(),'a1;confirm;');
    await run([{op:'each',target:'article',fields:[{name:'text',maxLength:10}],steps:[mark]}]);
    assert.equal(await hits(),'a1;confirm;a1;a2;a3;');
    const read=await run([{op:'extract',target:'article',fields}]);
    assert.equal(read.data[0].records.length,1);assert.equal(read.data[0].nextOffset,1);assert.equal(read.incomplete,true);
    await open('/each');
    const all={op:'each',target:'article',steps:[mark]};
    const over=await run([all,confirm],false);
    assert.match(over.error.message,/60 elementi, massimo 50/);assert.equal(await hits(),'');
    const heavy=await run([{...all,limit:50,steps:[mark,mark,mark,mark,mark]}],false);
    assert.match(heavy.error.message,/200 azioni/);assert.equal(await hits(),'');
    const tail=await run([{...all,offset:30},confirm]);
    assert.equal(tail.incomplete,undefined);assert.deepEqual(tail.data,[{step:1,count:30,total:60}]);assert.equal(await hits(),'1'.repeat(30));
    console.log('[PASS] C09 gruppo tagliato dal budget: nessuna azione, pagina esplicita ed extract conservati');
  }
  {
    await open('/expand');
    const expand=id=>({op:'expand',target:'#'+id,timeout:1000});
    await run([expand('open'),{op:'expect_visible',target:'#p-open'}]);assert.equal(await hits(),'');
    let expected='';
    for(const id of ['closed','folded','clipped','missing','aria','summary']){
      expected+=id+';';await run([expand(id),expand(id)]);assert.equal(await hits(),expected,id);
    }
    await run([{op:'expect_visible',target:'#p-closed'},{op:'expect_visible',target:'#p-folded'}]);
    const unknown=await run([expand('empty')],false);
    assert.match(unknown.error.message,/stato verificabile/);assert.equal(await hits(),expected);
    console.log('[PASS] C10 expand: zero click se aperto, uno se chiuso, nessuno se non determinabile');
  }
  {
    const read={'/many':offset=>({mode:'extract',items:'main > div',fields:[{name:'text'}],offset}),
      '/many-controls':offset=>({mode:'actions',offset}),'/many-rows':offset=>({mode:'grid',offset})};
    for(const [url,args] of Object.entries(read)){
      await open(url);
      for(const offset of [9999,10000,10001]){
        const page=await call('cortex_peek',{...args(offset),limit:1});
        const next=url==='/many-rows'?page.tables[0].nextOffset:page.nextOffset;
        assert.equal(next,offset===10001?undefined:offset+1,`${url} ${offset}`);
      }
    }
    await call('cortex_peek',{mode:'grid',tableOffset:10001});
    await call('cortex_peek',{offset:-1},false);
    console.log('[PASS] C11 cursori oltre 10000 riutilizzabili per record, controlli e tabelle');
  }
  {
    await open('/sample');
    const observe=async args=>(await call('cortex_observe',{mode:'diff',...args})).data;
    const base=async args=>(await observe({mode:'structure',...args})).snapshotId;
    const one=await base({limit:1}),wider=(await observe({sinceSnapshotId:one,limit:8})).diff;
    assert.equal(wider.resetRequired,true);assert.equal(wider.reason,'sample-limit-or-scope-changed');assert.equal(wider.added,undefined);
    const same=await observe({sinceSnapshotId:one});
    assert.equal(same.structure.controls.length,1);assert.equal(same.diff.resetRequired,false);assert.deepEqual(same.diff.added,[]);
    const part=await base({target:'#part'}),inherited=await observe({sinceSnapshotId:part});
    assert.deepEqual(inherited.structure.controls.map(c=>c.name),['Interno']);assert.deepEqual(inherited.diff.added,[]);
    assert.equal((await observe({sinceSnapshotId:part,target:'main'})).diff.resetRequired,true);
    const complete=await base({limit:30});
    await run([{op:'click',target:'#add'}]);
    // Both samples cover every control: a different limit remains comparable.
    const added=(await observe({sinceSnapshotId:complete,limit:40})).diff;
    assert.deepEqual(added.added.map(c=>c.name),['Nuova']);assert.deepEqual(added.removed,[]);
    // "Rimuovi" is a sensitive label: no click without the explicit override.
    const drop={steps:[{op:'click',target:'#drop'}]};
    assert.match((await call('cortex_run',drop,false)).error.message,/sensibile/);
    await call('cortex_run',{...drop,allowDestructive:true});
    const lost=await observe({sinceSnapshotId:part});
    assert.equal(lost.diff.resetRequired,true);assert.ok(lost.structure.controls.length>1);
    console.log('[PASS] C12 diff strutturale: campione ereditato, ampliamento distinto da un inserimento reale');
  }
  await call('cortex_debug',{closeSession:true});
} finally {
  await runtime.close();await new Promise(resolve=>fixture.close(resolve));
  await fs.rm(temp,{recursive:true,force:true});
}
