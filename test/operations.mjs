// Debug and test operations of cortex_run, fast failure and catalogue size.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createCortexRuntime } from '../src/index.js';
import { compactCatalog } from '../src/mcp/server.js';

const page=`<!doctype html><main><p id="out"></p>
  <button id="ask" onclick="out.textContent=String(confirm('Procedere?'))">Chiedi</button>
  <button id="name" onclick="out.textContent=prompt('Nome?')">Prompt</button>
  <button id="risk" onclick="out.textContent=String(confirm('Eliminare e pubblica ora?'))">Prosegui</button>
  <button id="many" onclick="for(let i=0;i<8;i++)alert('avviso '+i)">Molti</button>
  <button id="pop" onclick="setTimeout(()=>{throw new Error('boom')},0);window.open('/other')">Popup</button>
  <button id="hang" onclick="fetch('/hang').catch(()=>{})">Lento</button>
  <table><tr><td>Alfa</td><td><button>Archivia</button></td></tr><tr><td>Gamma</td><td>-</td></tr></table>
  <ul><li draggable="true">uno</li><li draggable="true">due</li></ul>
  <p id="note">Authorization: approvata da Rossi, importo 500</p><p id="leak">Authorization: Bearer abc.def Cookie: sid=segreto; tema=blu</p>
  <input id="keys" oninput="out.dataset.n=Number(out.dataset.n||0)+1"><input id="file" type="file" hidden onchange="out.textContent=this.files.length+':'+this.files[0].name">
  <a id="go" href="/slow-page">Vai</a><a id="save" href="/export" download>Esporta</a>
  <button id="twice" ondblclick="out.textContent='doppio'" oncontextmenu="out.textContent='destro';return false">Tasti</button>
  <div id="from" draggable="true" style="width:60px;height:30px" ondragstart="event.dataTransfer.setData('text','x')">Trascina</div>
  <div id="into" style="width:60px;height:30px" ondragover="event.preventDefault()" ondrop="event.preventDefault();out.textContent='rilasciato'">Qui</div>
  <button id="load" class="btn primary" aria-pressed="true" onclick="fetch('/api').then(async r=>out.textContent=r.status+(await r.text())).catch(()=>out.textContent='rete assente')">Carica</button>
  <input id="flag" type="checkbox" checked><button id="btnSalvaOrdine">Conferma ordine</button>
  <button id="late" onclick="setTimeout(()=>out.insertAdjacentHTML('afterend','<button id=slow>Lento</button>'),2600)">Tardi</button>
  <button id="stall" onclick="fetch('/hang').then(()=>out.insertAdjacentHTML('afterend','<button id=after>Dopo</button>'))">Attendi</button>
  <button id="trash" title="Elimina" onclick="out.textContent='eliminato'"><i id="icon">x</i></button><button id="tip" data-original-title="Rimuovi" onclick="out.textContent='rimosso'">x</button>
  <select id="pick" onchange="out.textContent=this.value"><option value="1">Uno</option><option value="2">Due  righe</option><option disabled>Tre</option></select>
  <button id="fillPick" onclick="setTimeout(()=>pick.add(new Option('Quattro','4')),400)">Carica opzioni</button><input id="day" type="date">
  <button id="stream" onclick="fetch('/events').then(()=>out.textContent='flusso')">Flusso</button>
  <button id="break" onclick="fetch('/broken')">Rompi</button></main>`;
const pressPage=`<!doctype html><style>@keyframes slide{from{margin-left:0}to{margin-left:300px}}#moving{animation:slide .4s linear}.cover{position:absolute;inset:0;background:#ccc}.box{position:relative;width:160px;height:40px}</style>
<main><p id="log"></p><script>window.mark=name=>log.textContent+='['+name+']';</script>
<button id="plain" onclick="mark('plain')">A</button><button id="inner" onclick="mark('inner')"><span><b>Interno</b></span></button>
<button id="moving" onclick="mark('moving')">B</button><button id="fading" onclick="mark('fading')" style="transition:transform .3s">C</button>
<div class="box"><button id="covered" onclick="mark('covered')">D</button><div class="cover" onclick="mark('cover')"></div></div>
<div class="box"><button id="dodge" onpointermove="veil.hidden=false" onclick="mark('dodge')">E</button><div id="veil" class="cover" hidden onpointerdown="mark('veil')" onclick="mark('veil')"></div></div>
<div class="box"><iframe src="/framed" style="width:160px;height:40px;border:0"></iframe><div class="cover" onpointerdown="mark('frame-cover')" onclick="mark('frame-cover')"></div></div>
<iframe id="open" src="/framed" style="width:160px;height:40px;border:0"></iframe>
<button id="off" disabled onclick="mark('off')">F</button><div style="height:2500px"></div><button id="below" onclick="mark('below')">G</button></main>`;
const modal=(id,z,label)=>`<div class="modal show" id="${id}" style="position:fixed;inset:0;z-index:${z};background:#fff"><button>${label}</button></div>`;
const layoutPage=`<!doctype html><header><a href="/other">Fatture</a></header><main><p id="log">-</p>
<table><tr id="row" onclick="log.textContent='riga'"><td>Alfa</td><td><button title="Elimina">x</button></td></tr></table>
<div id="card" style="position:relative;width:200px;height:40px" onclick="log.textContent='scheda'"><button title="Elimina" style="position:absolute;inset:5px 60px" onclick="log.textContent='eliminato'">x</button></div>
<div style="position:relative;width:200px;height:40px"><button id="under">Salva</button><div style="position:absolute;inset:0"><button style="width:100%;height:100%">Elimina</button></div></div>
<div id="wrap"></div><script>wrap.attachShadow({mode:'open'}).innerHTML='<button style="width:100%">Elimina</button>';</script><button id="joined"><i>3</i><span>Elimina</span></button><p>Password di prova: <input id="pw" type="password" value="Sintetica77"></p><p id="echo" data-api-key="chiave999">Valore: Sintetica77 fine</p>
<select id="choice"><option>Uno</option><option disabled>Tre</option></select><button id="poll" onclick="fetch('/hang').catch(()=>{})">Polling</button>
<button id="off" disabled>Spento</button><input id="ro" readonly value="1"><div style="position:relative;width:200px;height:40px"><button id="cov">Coperto</button><div style="position:absolute;inset:0;background:#ccc"></div></div>
<label><input type="checkbox" id="styled" style="opacity:0;position:absolute"><span id="face">Accetto</span></label>
<button id="stack" onclick="document.body.insertAdjacentHTML('beforeend',layers.innerHTML+chat.innerHTML)">Finestre</button><template id="chat"><div role="dialog" style="position:fixed;bottom:0;right:0;width:90px;height:60px;z-index:2000"><button>Chat</button></div></template><template id="layers">${modal('m2',1060,'Sopra')+modal('m1',1050,'Sotto')}</template>
<div id="box" style="height:60px;width:150px;overflow:auto"><div style="height:300px"></div><a id="wrapped" href="#x" onclick="log.textContent='a capo'">Collegamento lungo che continua su più righe</a></div>
<iframe id="small" src="/wrap" style="width:150px;height:60px"></iframe>
<a id="tab" href="/other" target="_blank">Scheda</a><x-card></x-card><script>customElements.define('x-card',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<div><button>Ombra</button><x-in></x-in></div>';}});customElements.define('x-in',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<button>Interna</button>';}});</script><a id="go" href="/other">Vai</a><button id="outside" onclick="window.open('http://localhost:1/x')">Esterno</button><button id="script" onclick="window.open('/other')">Script</button><a id="kept" href="/other" target="_blank" onclick="log.textContent='gestito';return false">Interno</a></main>`;
let served=0;
const fixture=http.createServer((req,res)=>{
  if(req.url==='/api'){served++;res.end('reale');return;}
  if(req.url==='/slow-page'){res.writeHead(200,{'Content-Type':'text/html'});res.write('<main>');setTimeout(()=>res.end('<button id="arrived">Arrivo</button></main>'),2400);return;}
  if(req.url==='/press'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(pressPage);return;}
  if(req.url==='/framed'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<body style="margin:0"><button id="in" style="width:150px;height:35px" onclick="parent.mark(\'framed\')">In</button>');return;}
  if(req.url==='/cut'){res.writeHead(200,{'Content-Type':'text/html','Content-Length':5000});res.write('<main>parziale');setImmediate(()=>res.socket.destroy());return;}
  if(req.url==='/events'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: 1\n\n');return;}
  if(req.url==='/outer'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<iframe id="a" src="/middle"></iframe>');return;}
  if(req.url==='/middle'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<iframe id="b" src="/other"></iframe>');return;}
  if(req.url==='/wrap'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end('<div style="height:300px"></div>Prima <a id="in" href="#x" onclick="parent.log.textContent=\'nel frame\'">un link lungo che va a capo</a>');return;}
  if(req.url==='/fault'){res.writeHead(500,{'Content-Type':'text/html'});res.end('<main><h1>Errore interno</h1></main>');return;}
  if(req.url==='/widgets'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(`<main><p id="log">-</p><ul role="menu"><li role="menuitem" onclick="log.textContent='modifica'">Modifica</li><li role="menuitem"><a href="/other">Collegato</a></li></ul>
<ul role="listbox"><li role="option">Rosso</li></ul><label>Tipo dell'atto<select><option>Vecchio</option><option>Nuovo</option></select></label><label>Stato <b>*</b><select><option>Uno</option><option>Due</option></select></label><label>Testo <textarea>iniziale</textarea></label><div role="switch" aria-checked="false" aria-label="Notifiche" onclick="this.ariaChecked='true'">.</div><div contenteditable="true" aria-label="Note">x</div></main>`);return;}
  if(req.url==='/layout'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(layoutPage);return;}
  if(req.url==='/other'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<main>Altra</main>');return;}
  if(req.url==='/broken'){res.writeHead(500);res.end();return;}
  if(req.url==='/hang'){setTimeout(()=>res.end('ok'),2800);return;}
  if(req.url==='/export'){res.writeHead(200,{'Content-Type':'text/csv','Content-Disposition':'attachment; filename="../ordini 1.csv"'});res.end('a;b');return;}
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});res.end(page);
});
await new Promise(resolve=>fixture.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${fixture.address().port}`;
const temp=await fs.mkdtemp(path.join(os.tmpdir(),'cortex-operations-'));
const project=path.join(temp,'project'),artifacts=path.join(temp,'artifacts');
await fs.mkdir(path.join(project,'caricabili'),{recursive:true});await fs.writeFile(path.join(project,'caricabili','dati.txt'),'dati');
await fs.writeFile(path.join(project,'caricabili','.segreto'),'x');await fs.writeFile(path.join(project,'appsettings.json'),'{}');await fs.writeFile(path.join(project,'.env'),'CORTEX_UPLOAD_ROOTS=caricabili\n');await fs.writeFile(path.join(temp,'fuori.txt'),'no');
const runtime=createCortexRuntime({projectPath:project,config:{origins:[origin],artifacts,toolProfile:'base'},idleTimeoutMs:0,env:{}});
const session=async()=>{
  const {sessionId}=(await runtime.call('cortex_open',{url:origin,newSession:true})).structuredContent;
  assert.equal(typeof sessionId,'string');
  const run=async(steps,ok=true,extra={})=>{
    const response=await runtime.call('cortex_run',{sessionId,steps,...extra});
    assert.equal(!response.isError,ok,JSON.stringify(response.structuredContent));return response.structuredContent;
  };
  run.close=()=>runtime.call('cortex_debug',{sessionId,closeSession:true});
  return run;
};
const click=target=>({op:'click',target}),out=value=>({op:'expect_text',target:'#out',value,timeout:2000});
try {
  {
    const run=await session();
    const asked=await run([click('#ask'),out('false'),{op:'dialog',value:'accept'},click('#ask'),out('true')]);
    assert.deepEqual(asked.dialogs,[{type:'confirm',message:'Procedere?',action:'dismissed'},{type:'confirm',message:'Procedere?',action:'accepted'}]);
    await run([{op:'dialog',value:'accept:Anna'},click('#name'),out('Anna')]);
    const risky=[{op:'dialog',value:'accept'},click('#risk')];
    assert.equal((await run([...risky,out('false')])).dialogs[0].action,'blocked-sensitive');
    await run([...risky,out('true')],true,{allowDestructive:true});
    assert.deepEqual((await run([{op:'dialog',value:'dismiss'}])).dialogs,[{action:'not-shown',count:1}]);
    const many=await run([click('#many')]);assert.equal(many.dialogs.length,6);assert.deepEqual(many.dialogs.at(-1),{action:'omitted',count:3});
    // An unused answer never leaks into the next batch.
    await run([{op:'dialog',value:'accept'}]);assert.equal((await run([click('#ask'),out('false')])).dialogs[0].action,'dismissed');
    assert.equal((await run([{op:'dialog',value:'ok'}],false)).phase,'validation');
    await run.close();
    console.log('[PASS] dialog: esito visibile, risposta per un batch, conferme sensibili bloccate');
  }
  {
    const run=await session();
    await run([{op:'type',target:'#keys',value:'abc'},{op:'expect_attribute',target:'#out',name:'data-n',value:'3'},
      {op:'expect_attribute',target:'#load',name:'class',value:'primary'},{op:'expect_attribute',target:'#load',name:'aria-pressed',value:'true'},
      {op:'expect_checked',target:'#flag'},{op:'uncheck',target:'#flag'},{op:'expect_checked',target:'#flag',value:'false'},
      {op:'dblclick',target:'#twice'},out('doppio'),{op:'rightclick',target:'#twice'},out('destro'),
      {op:'drag',target:'#from',to:'#into'},out('rilasciato'),{op:'upload',target:'#file',value:'caricabili/dati.txt'},out('1:dati.txt')]);
    for(const value of ['../fuori.txt','.env','appsettings.json','caricabili/.segreto',path.join(temp,'fuori.txt'),'assente.txt'])
      assert.match((await run([{op:'upload',target:'#file',value}],false)).error.message,/^upload:/);
    await run([{op:'expect_attribute',target:'#load',name:'class',value:'prim',timeout:200}],false);
    assert.equal((await run([{op:'expect_checked',target:'#flag',value:'False'}],false)).phase,'validation');
    // A drop zone shared by the items of each lies outside every item.
    await run([{op:'each',target:'li',steps:[{op:'drag',target:':scope',to:'#into'}]},out('rilasciato')]);
    const {download}=(await run([{op:'click',target:'#save',download:true}])).data[0];
    assert.equal(download.bytes,3);assert.equal(path.dirname(download.file),artifacts);assert.equal(await fs.readFile(download.file,'utf8'),'a;b');
    await run([click('#keys'),{op:'fill',target:'#keys',value:'x'},{op:'reload'},{op:'expect_value',target:'#keys',value:''}]);
    await run.close();
    // History, and a late element across a navigation that replaces the document.
    const walk=await session();
    await walk([{op:'click',target:'#go'},{op:'expect_url',value:'/slow-page'},click('#arrived'),{op:'back'},{op:'expect_visible',target:'#go'},{op:'forward'},{op:'expect_visible',target:'#arrived'}]);
    assert.match((await walk([{op:'forward'}],false)).error.message,/cronologia/);await walk.close();
    console.log('[PASS] type, attributi, checkbox, doppio e tasto destro, drag, upload confinato, download, reload');
  }
  {
    const run=await session();
    await run([{op:'mock',response:{url:origin+'/api',status:503},value:'{"errore":1}'},click('#load'),out('503{"errore":1}')]);
    assert.equal(served,0);
    await run([click('#load'),out('200reale')]);assert.equal(served,1);
    await run([{op:'offline',value:'on'},click('#load'),out('rete assente')]);
    await run([click('#load'),out('200reale'),{op:'expect_no_errors'}]);
    const broken=await run([{op:'click',target:'#break',response:{url:origin+'/broken'}},{op:'expect_no_errors'}],false);
    assert.equal(broken.completed,1);assert.match(broken.error.message,/http 500 ×1/);
    await run([{op:'expect_no_errors'}]);await run([{op:'expect_no_errors',value:'all'}],false);
    assert.equal((await run([{op:'mock',response:{url:'http://127.0.0.1:1/x'}}],false)).completed,0);
    // A request cancelled by the navigation is not an error of the page.
    await run([click('#hang'),{op:'reload'},{op:'expect_no_errors'}]);
    // An error of the opener counts although the popup is now selected.
    assert.match((await run([{...click('#pop'),popup:true},{op:'expect_no_errors'}],false)).error.message,/pageerror ×1/);
    await run.close();
    console.log('[PASS] mock e offline limitati al batch, expect_no_errors con conteggi');
  }
  {
    const run=await session();
    const started=performance.now(),wrong=await run([click('#salva-ordine')],false),elapsed=performance.now()-started;
    assert.ok(elapsed<4500,`errore dopo ${Math.round(elapsed)} ms`);
    assert.deepEqual(wrong.candidates.map(c=>c.name),['Conferma ordine']);assert.deepEqual(wrong.diagnosis,{matches:0});assert.equal(wrong.evidence,undefined);
    await run([click(wrong.candidates[0].ref)]);
    // Never offer the button of another record; without a row show its record.
    const archive={...click('role:button|Archivia'),timeout:300};
    assert.equal((await run([{...archive,withinRow:'Gamma'}],false)).candidates,undefined);
    assert.equal((await run([{...archive,target:'#archivia'}],false)).candidates[0].row,'Alfa Archivia');
    const notes=(await run([{op:'extract',target:'#note,#leak',fields:[{name:'v'}]}])).data[0].records.map(r=>r.v);
    assert.equal(notes[0],'Authorization: approvata da Rossi, importo 500');assert.doesNotMatch(notes[1],/abc|segreto|blu/);
    assert.equal((await run([{op:'click',target:'#zzz',timeout:150}],false)).candidates,undefined);
    // Pending traffic and an explicit timeout keep waiting beyond the fast failure.
    await run([click('#stall'),click('#after')]);
    await run([click('#late'),{op:'click',target:'#slow',timeout:6000}]);
    await run.close();
    console.log('[PASS] selettore errato: risposta rapida con candidati, attese legittime conservate');
  }
  {
    const published=compactCatalog(runtime.definitions),size=JSON.stringify(published).length;
    const visit=node=>{if(node?.type==='array')assert.ok(node.items);if(node&&typeof node==='object')Object.values(node).forEach(visit);};visit(published);
    assert.ok(size<6700,`catalogo base ${size} byte`);
    assert.ok(runtime.definitions.find(d=>d.name==='cortex_run').inputSchema.properties.steps.items.properties.steps.items.properties.op.enum);
    console.log(`[PASS] catalogo base pubblicato ${size} byte, validazione completa sul server`);
  }
  {
    // The fast press keeps the guarantees of the complete Playwright click.
    const {sessionId}=(await runtime.call('cortex_open',{url:origin+'/press',newSession:true})).structuredContent;
    const press=async(target,ok=true,extra={})=>{
      const response=await runtime.call('cortex_run',{sessionId,steps:[{...click(target),timeout:1500,...extra}]});
      assert.equal(!response.isError,ok,target+JSON.stringify(response.structuredContent));
    };
    const log=async value=>{const r=await runtime.call('cortex_run',{sessionId,steps:[{op:'expect_text',target:'#log',value,timeout:1500}]});assert.ok(!r.isError,value+JSON.stringify(r.structuredContent));};
    await press('#plain');await log('[plain]');
    await press('#below');await log('[plain][below]');
    await press('#inner');await log('[below][inner]');
    await press('#moving');await log('[inner][moving]');
    await press('#fading');await log('[moving][fading]');
    // A cover that arrives with the pointer must not receive the click.
    await press('#dodge',false);
    await press('#covered',false);await press('#off',false);
    // What covers a frame is invisible from inside it: use the complete click.
    await press('#in',false,{frame:'.box iframe'});
    const {data}=(await runtime.call('cortex_run',{sessionId,steps:[{op:'extract',target:'#log',fields:[{name:'v'}]}]})).structuredContent;
    assert.equal(data[0].records[0].v,'[plain][below][inner][moving][fading]');
    await press('#in',true,{frame:'#open'});await log('[fading][framed]');
    await runtime.call('cortex_debug',{sessionId,closeSession:true});
    console.log('[PASS] click rapido: un solo evento, elementi animati attesi, coperti e disabilitati mai premuti');
  }
  {
    const run=await session();
    for(const target of ['#trash','#icon','#tip'])assert.match((await run([click(target)],false)).error.message,/sensibile/,target);
    await run([click('#icon'),out('eliminato')],true,{allowDestructive:true});
    // A wrong option is answered with the available ones, a late one is awaited.
    const before=performance.now(),wrong=await run([{op:'select',target:'#pick',value:'Nove'}],false);
    assert.deepEqual(wrong.options,['Uno','Due righe','Tre (disabilitata)']);assert.ok(performance.now()-before<6000);
    await run([{op:'select',target:'#pick',value:'Due righe'},out('2'),click('#fillPick'),{op:'select',target:'#pick',value:'Quattro'},out('4')]);
    const list=(await run([{op:'extract',target:'#pick option',fields:[{name:'v'}]}])).data[0].records.map(record=>record.v);
    assert.deepEqual(list,['Uno','Due righe','Tre','Quattro']);
    assert.match((await run([{op:'fill',target:'#day',value:'31/12/2026'}],false)).error.message,/aaaa-mm-gg/);
    // An open event stream is not a pending request.
    await run([click('#stream'),out('flusso'),{op:'wait_ready',timeout:3000}]);
    // Only a popup can be closed; the flow continues on its opener.
    assert.match((await run([{op:'close'}],false)).error.message,/unica/);
    await run([{...click('#pop'),popup:true},{op:'expect_url',value:'/other'},{op:'close'},{op:'expect_visible',target:'#pop'}]);
    await run.close();
    const {sessionId}=(await runtime.call('cortex_open',{url:origin+'/outer',newSession:true})).structuredContent;
    const nested=await runtime.call('cortex_run',{sessionId,frame:'#a >>> #b',steps:[{op:'expect_text',target:'main',value:'Altra'}]});
    assert.ok(!nested.isError,JSON.stringify(nested.structuredContent));
    await runtime.call('cortex_debug',{sessionId,closeSession:true});
    console.log('[PASS] icone e tooltip sensibili, opzioni dei menu, date, flussi aperti, popup chiusi, iframe annidati');
  }
  {
    const {sessionId}=(await runtime.call('cortex_open',{url:origin+'/layout',newSession:true})).structuredContent;
    const run=async(steps,ok=true)=>{const response=await runtime.call('cortex_run',{sessionId,steps});assert.equal(!response.isError,ok,JSON.stringify(response.structuredContent));return response.structuredContent;};
    const text=value=>({op:'expect_text',target:'#log',value});
    // The icon of another button does not make its row sensitive.
    await run([{op:'click',target:'#row'},text('riga')]);
    // A sensitive button under the centre of its container, or next to a badge.
    for(const target of ['#card','#joined','#wrap'])assert.match((await run([{op:'click',target}],false)).error.message,/sensibile/,target);
    await run([{op:'press',target:'body',value:'Escape'},text('riga')]);
    const echo=await run([{op:'expect_text',target:'#echo',value:'altro',timeout:200}],false);assert.equal(echo.actual,'Valore: [redacted] fine');
    assert.equal((await run([{op:'expect_attribute',target:'#echo',name:'data-api-key',value:'x',timeout:200}],false)).actual,undefined);
    const disabled=await run([{op:'select',target:'#choice',value:'Tre'}],false);assert.deepEqual(disabled.options,['Uno','Tre (disabilitata)']);
    // At rest an unusable element does not consume the whole default timeout.
    for(const [step,target] of [[{op:'click',target:'#off'},'disabled'],[{op:'click',target:'#cov'},'centerCovered'],[{op:'hover',target:'#cov'},'centerCovered'],[{op:'click',target:'#under'},'centerCovered'],[{op:'fill',target:'#ro',value:'2'},'readOnly']]) {
      const started=performance.now(),failed=await run([step],false);
      assert.equal(failed.diagnosis.target,target);assert.ok(performance.now()-started<6000,target);
    }
    await run([{op:'click',target:'#wrapped'},text('a capo'),{op:'click',target:'#in',frame:'#small'},text('nel frame')]);
    await run([{op:'click',target:'#face'},{op:'expect_checked',target:'#styled'}]);
    const names=async args=>(await runtime.call('cortex_peek',{sessionId,mode:'actions',...args})).structuredContent.controls.map(control=>control.name);
    assert.deepEqual(await names({query:'Fatture'}),['Fatture']);assert.ok(!(await names({})).includes('Fatture'));
    const deep=(await runtime.call('cortex_peek',{sessionId,mode:'actions',limit:50})).structuredContent.controls.filter(control=>['Ombra','Interna'].includes(control.name));
    assert.equal(deep.length,2);await run(deep.map(control=>({op:'click',target:control.ref})));
    await run([{op:'click',target:'#kept'},text('gestito')]);
    // A failed check says what the page shows and where the flow stopped.
    assert.equal((await run([{...text('altro'),timeout:200}],false)).actual,'gestito');
    assert.equal((await run([{op:'expect_attribute',target:'#row',name:'id',value:'x',timeout:200}],false)).actual,'row');
    const moved=await run([{op:'click',target:'#go'},{op:'expect_url',value:'/tre',timeout:300}],false);assert.match(moved.url,/other$/);
    assert.equal((await runtime.call('cortex_open',{sessionId,url:origin+'/fault'})).structuredContent.status,500);
    const back=(await runtime.call('cortex_open',{sessionId,url:origin+'/layout'})).structuredContent;assert.equal(back.status,undefined);
    await run([{op:'click',target:'#kept'}]);
    // A window opened by a script without popup:true is reported.
    const opened=await run([{op:'click',target:'#script'},{op:'expect_visible',target:'text:Altra',timeout:1500}],false);
    assert.equal(opened.newPage,true);assert.match(opened.url,/other$/);await run([{op:'expect_visible',target:'text:Altra'},{op:'close'}]);
    const tab=await run([{op:'click',target:'#tab'},{op:'expect_visible',target:'text:Altra'}]);assert.match(tab.url,/other$/);
    await run([{op:'close'},text('gestito')]);
    assert.match((await run([{op:'click',target:'#outside'},{...text('mai'),timeout:1500}],false)).error.message,/origin non consentito/);
    await runtime.call('cortex_open',{sessionId,url:origin+'/layout'});await run([{op:'click',target:'#stack'}]);
    assert.deepEqual(await names({}),['Sopra']);
    await runtime.call('cortex_open',{sessionId,url:origin+'/layout'});await run([{op:'click',target:'#poll'}]);
    await runtime.call('cortex_open',{sessionId,url:origin+'/widgets'});
    assert.deepEqual(await names({}),['Modifica','Collegato','Rosso',"Tipo dell'atto",'Stato *','Testo','Notifiche','Note']);
    const near=await run([{op:'click',target:'role:menuitem|Modifica voce'}],false);assert.equal(near.candidates[0].name,'Modifica');
    await run([{op:'click',target:near.candidates[0].ref},text('modifica'),{op:'check',target:'role:switch|Notifiche'},{op:'select',target:"label:Tipo dell'atto",value:'Nuovo'},{op:'select',target:'label:Stato *',value:'Due'},{op:'fill',target:'label:Testo',value:'nuovo'},{op:'expect_value',target:'label:Testo',value:'nuovo'}]);
    await runtime.call('cortex_open',{sessionId,url:origin+'/layout'});await run([{op:'click',target:'#poll'}]);
    const waiting=(await runtime.call('cortex_peek',{sessionId,timeout:300})).structuredContent;assert.match(waiting.error.message,/waitForReady:false/);
    await runtime.call('cortex_debug',{sessionId,closeSession:true});
    console.log('[PASS] righe con icone, elementi inutilizzabili, nuove schede, finestre sovrapposte, menu fuori da main');
  }
  {
    // A document cut off by the server fails at once and the session recovers.
    const {sessionId}=(await runtime.call('cortex_open',{url:origin+'/other',newSession:true})).structuredContent;
    const started=performance.now(),cut=await runtime.call('cortex_open',{url:origin+'/cut',sessionId});
    assert.equal(cut.isError,true);assert.match(cut.structuredContent.error.message,/interrotto dal server/);
    assert.ok(performance.now()-started<12000,'well before the 25 s navigation limit');
    assert.equal((await runtime.call('cortex_open',{url:origin+'/other',sessionId})).structuredContent.ok,true);
    await runtime.call('cortex_debug',{sessionId,closeSession:true});
    console.log('[PASS] documento troncato segnalato subito, sessione riutilizzabile');
  }
  {
    // The traffic of the opener says nothing about the popup: full quiet there.
    const run=await session();
    const popup=await run([click('#load'),{...click('#pop'),popup:true},{op:'wait_ready'}]);
    assert.ok(popup.ms>=100,'quiete popup '+popup.ms);
    await run.close();
  }
  {
    // Isolated sessions do not wait for each other and never mix their state.
    const opened=await Promise.all([1,2,3].map(()=>runtime.call('cortex_open',{url:origin+'/press',newSession:true})));
    const ids=opened.map(response=>response.structuredContent.sessionId);
    let waiting=true;
    const slow=runtime.call('cortex_run',{sessionId:ids[0],steps:[{op:'wait',target:'#mai',timeout:3000}]}).finally(()=>{waiting=false;});
    await Promise.all(ids.slice(1).map(async(sessionId,index)=>{
      const steps=Array.from({length:5+index},()=>click('#plain'));
      const done=(await runtime.call('cortex_run',{sessionId,steps:[...steps,{op:'extract',target:'#log',fields:[{name:'v'}]}]})).structuredContent;
      assert.equal(done.data[0].records[0].v,'[plain]'.repeat(5+index));
    }));
    assert.equal(waiting,true,'the other sessions finished while the first was waiting');
    // Closing a session waits for its own call.
    const closing=await runtime.call('cortex_debug',{sessionId:ids[0],closeSession:true});
    assert.equal(waiting,false);assert.equal(closing.structuredContent.closed,true);assert.equal((await slow).isError,true);
    for(const sessionId of ids.slice(1))await runtime.call('cortex_debug',{sessionId,closeSession:true});
    console.log('[PASS] sessioni isolate in parallelo, ordine interno conservato, quiete del popup indipendente');
  }
} finally {
  await runtime.close();await new Promise(resolve=>fixture.close(resolve));
  await fs.rm(temp,{recursive:true,force:true});
}
