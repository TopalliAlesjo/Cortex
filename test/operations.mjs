// Debug and test operations of cortex_run, fast failure and catalogue size.
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { gzipSync } from 'node:zlib';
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
<a id="tab" href="/other" target="_blank">Scheda</a><a id="slowtab" href="/other" target="_blank" onclick="const end=performance.now()+1500;while(performance.now()<end);">Lenta</a><a id="notab" href="/other" target="_blank" onclick="event.preventDefault()">Trattenuta</a><x-card></x-card><script>customElements.define('x-card',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<div><button>Ombra</button><x-in></x-in></div>';}});customElements.define('x-in',class extends HTMLElement{connectedCallback(){this.attachShadow({mode:'open'}).innerHTML='<button>Interna</button>';}});</script><a id="go" href="/other">Vai</a><button id="outside" onclick="window.open('http://localhost:1/x')">Esterno</button><button id="script" onclick="window.open('/other')">Script</button><a id="kept" href="/other" target="_blank" onclick="log.textContent='gestito';return false">Interno</a></main>`;
let served=0;
let twins=0;
let archived=false;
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
  const unread=req.url.match(/^\/unread-(length|chunked|slow)(?:\?.*)?$/)?.[1];
  if(unread){
    res.setHeader('Cache-Control','no-store');if(unread!=='chunked')res.setHeader('Content-Length',2);
    if(unread==='slow'){res.flushHeaders();setTimeout(()=>res.end('{}'),900);}else{res.write('{}');res.end();}return;
  }
  if(req.url==='/unread'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<main><p id="out">-</p>'+['length','chunked','slow'].map(k=>`<button id="${k}" onclick="fetch('/unread-${k}').then(r=>{out.textContent='${k} '+r.ok})">${k}</button>`).join('')+'</main>');return;}
  if(req.url.startsWith('/late')){setTimeout(()=>{res.writeHead(500);res.end('x');},300);return;}
  if(req.url.startsWith('/poll')){res.writeHead(404);res.end('x');return;}
  if(req.url==='/pic.svg'){res.writeHead(200,{'Content-Type':'image/svg+xml'});res.end('<svg xmlns="http://www.w3.org/2000/svg"><text y="20">Grafico</text></svg>');return;}
  if(req.url==='/huge-table'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<table><tbody>'+'<tr><td>a</td></tr>\n'.repeat(8000)+'</tbody></table>');return;}
  if(req.url==='/steady'){setTimeout(()=>res.end('x'),300);return;}
  if(req.url==='/watching'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><p id="s">fermo</p></main><script>const poll=()=>fetch('/steady').then(()=>setTimeout(poll,30));poll();setInterval(()=>{history.replaceState(0,'');fetch('/poll')},400)</script>`);return;}
  if(req.url==='/packed'){const body=gzipSync('compresso '.repeat(3));res.writeHead(200,{'Content-Encoding':'gzip','Content-Length':body.length});res.write(body.subarray(0,12));setTimeout(()=>res.end(body.subarray(12)),200);return;}
  if(req.url==='/api-early'){res.end('reale');return;}
  if(req.url==='/pic-late.svg'){res.writeHead(500,{'Content-Type':'image/svg+xml'});res.end('<svg xmlns="http://www.w3.org/2000/svg"><text y="20">x</text></svg>');return;}
  if(req.url==='/in-frame'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<main><iframe id="f" src="/in-old"></iframe></main>');return;}
  if(req.url==='/in-old'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<h1>Vecchio</h1><a id="nr" href="/in-new" onclick="setTimeout(()=>history.replaceState(1,\'\',\'?x\'),50)">r</a><a id="csv" href="/export-hop">csv</a><button id="used" onclick="fetch(\'/hang/u\').then(r=>{u1.textContent=r.ok})">u</button><p id="u1">-</p><button id="shown" onclick="fetch(\'/hang/s\').then(r=>{panel.hidden=!r.ok})">s</button><p id="panel" hidden>pannello</p><button id="clear" onclick="fetch(\'/hang/c\').then(r=>{kids.innerHTML=\'\'})">c</button><div id="kids"><i>1</i></div><div id="shade"></div><button id="dark" onclick="fetch(\'/hang/d\').then(r=>{shade.shadowRoot.querySelector(\'p\').textContent=r.ok})">d</button><script>shade.attachShadow({mode:\'open\'}).innerHTML=\'<p>-</p>\'</script><a id="inn" href="/in-beat">n</a><button id="body" onclick="fetch(\'/parts\').then(r=>r.text()).then(t=>{u2.textContent=t})">b</button><p id="u2">-</p><button id="pulse" onclick="setInterval(()=>fetch(\'/ended/\'+Date.now()),1500)">p</button><div id="three"><i>1</i><i>2</i></div><button id="stream1" onclick="u3.textContent=\'attesa\';fetch(\'/stream?1\').then(async r=>{u3.textContent=\'arriva\';await r.text();u3.textContent=\'fine\'})">x</button><button id="stream2" onclick="u3.textContent=\'attesa\';fetch(\'/stream?2\').then(async r=>{u3.textContent=\'arriva\';const d=r.body.getReader();while(!(await d.read()).done);;u3.textContent=\'fine\'})">x</button><button id="stream3" onclick="u3.textContent=\'attesa\';fetch(\'/stream?3\').then(async r=>{u3.textContent=\'arriva\';await r.clone().json().catch(()=>0);u3.textContent=\'fine\'})">x</button><button id="stream4" onclick="u3.textContent=\'attesa\';fetch(\'/stream?4\').then(async r=>{u3.textContent=\'arriva\';await new Promise(ok=>setTimeout(ok,20));await r.arrayBuffer();u3.textContent=\'fine\'})">x</button><button id="stream5" onclick="u3.textContent=\'attesa\';(async()=>{const [r]=await Promise.all([fetch(\'/stream?5\'),new Promise(ok=>setTimeout(ok,700))]);await r.text();u3.textContent=\'fine\'})()">x</button><button id="stream6" onclick="u3.textContent=\'attesa\';(async()=>{const r=await fetch(\'/stream?6\');await new Response(r.body,{headers:r.headers}).text();u3.textContent=\'fine\'})()">x</button><button id="stream7" onclick="u3.textContent=\'attesa\';(async()=>{const r=await fetch(\'/stream?7\');const t=r.body.pipeThrough(new TextDecoderStream());await new Promise(ok=>setTimeout(ok,300));const d=t.getReader();while(!(await d.read()).done);;u3.textContent=\'fine\'})()">x</button><button id="stream8" onclick="u3.textContent=\'attesa\';(async()=>{const d=(await fetch(\'/drip\')).body.getReader();while(!(await d.read()).done)await new Promise(ok=>setTimeout(ok,120));u3.textContent=\'fine\'})()">x</button><button id="stream9" onclick="u3.textContent=\'attesa\';caches.open(\'c\').then(c=>c.add(\'/stream?9\')).then(()=>{u3.textContent=\'fine\'})">x</button><button id="stream10" onclick="u3.textContent=\'attesa\';(async()=>{const w=new Worker(window.URL.createObjectURL(new Blob([\'onmessage=async e=>{await new Response(e.data).text();postMessage(1)}\'])));w.onmessage=()=>{u3.textContent=\'fine\'};const r=await fetch(\'/stream?10\');w.postMessage(r.body,[r.body])})()">x</button><button id="hop" onclick="fetch(\'/ended/hop\').then(r=>{if(r.ok)location=\'/in-new\'})">h</button><button id="hop2" onclick="fetch(\'/hang/hop\').then(r=>{setTimeout(()=>{location=\'/in-new\'},100)})">h</button><button id="badjson" onclick="fetch(\'/ended/j\').then(r=>{r.json()})">j</button><button id="param" onclick="fetch(\'/poll;jsessionid=ABC123DEF456/x\')">p</button><button id="echo" onclick="u1.textContent=\'utente: \'+k.value.toUpperCase();k.remove()">e</button><button id="keeps" onclick="fetch(\'/ended/k\').then(r=>{window.saved=r;u1.textContent=1})">k</button><button id="rekeep" onclick="u3.textContent=\'attesa\';(async()=>{const r=await fetch(\'/ended/k?2\');await new Promise(ok=>setTimeout(ok,600));await r.text();u3.textContent=\'fine\'})()">x</button><button id="loops" onclick="u3.textContent=\'attesa\';(async()=>{for await(const part of (await fetch(\'/ended/z\')).body);u3.textContent=\'letto\'})()">x</button><button id="leaves" onclick="u3.textContent=\'attesa\';(async()=>{const d=(await fetch(\'/hang/z\')).body.getReader();await d.read();u3.textContent=\'letto\'})()">x</button><button id="again" onclick="for(const p of [\'/ended/z\',\'/hang/z\'])fetch(p).then(r=>{u1.textContent=r.ok})">a</button><button id="ones" onclick="fetch(\'/poll/v1/11/1\')">1</button><p id="u3">-</p><div id="many">${'<button onclick="fetch(\'/hang/\'+Math.random().toString(36).replace(/[0-9.]/g,String()))">s</button>'.repeat(3)}</div><a id="n" href="/in-new">vai</a><a id="top" target="_top" href="/dead">su</a><label id="lp">Password <input id="k" type="password"></label><button id="c" onclick="fetch('/poll/'+k.value)">c</button>`);return;}
  if(req.url==='/export-hop'){res.writeHead(302,{Location:'/export-none'});res.end();return;}
  if(req.url==='/export-none'){setTimeout(()=>{res.writeHead(204);res.end();},100);return;}
  if(req.url.startsWith('/stream')||req.url==='/rows'){res.writeHead(200,{'Cache-Control':'no-store'});res.write('1');setTimeout(()=>res.end('2'),2500);return;}
  if(req.url==='/drip'){res.writeHead(200,{'Cache-Control':'no-store'});let n=0;const drip=setInterval(()=>{res.write('x');if(++n===20){clearInterval(drip);res.end();}},120);return;}
  if(req.url==='/cfg'){setTimeout(()=>res.end('{}'),1200);return;}
  if(req.url==='/chained'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><ul id="l"><li><b>1</b></li></ul></main><script>fetch('/cfg').then(r=>r.json()).then(()=>fetch('/rows')).then(r=>r.text()).then(()=>{l.innerHTML='<li><b>1</b></li>'.repeat(5)})</script>`);return;}
  if(req.url==='/stuck'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><p id="m">m</p><button id="go" onclick="fetch('/cfg').then(()=>location='/never')">g</button></main>`);return;}
  if(req.url==='/never')return;
  if(req.url==='/typed/none'){res.writeHead(204);res.end();return;}
  if(req.url==='/typed/zero'){res.writeHead(200,{'Content-Length':'0'});res.end();return;}
  if(req.url==='/typed/events'){res.writeHead(200,{'Content-Type':'text/event-stream'});res.write('data: 1\n\n');return;}
  if(req.url==='/typed/late'){res.writeHead(200,{'Cache-Control':'no-store'});res.write('1');setTimeout(()=>res.end('2'),5500);return;}
  if(req.url.startsWith('/typed/row')){res.writeHead(req.url.endsWith('=7')?500:200);setTimeout(()=>res.end('x'),40);return;}
  if(req.url==='/typed/slow'){setTimeout(()=>res.end('x'),400);return;}
  if(req.url==='/typed/cached'){res.writeHead(200,{'Cache-Control':'max-age=60','Content-Type':'application/json'});res.end('{"a":1}');return;}
  if(req.url.startsWith('/typed/')){res.writeHead(200,{'Cache-Control':'no-store'});res.end(req.method==='HEAD'?'':'abc');return;}
  if(req.url==='/typed-in'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<input id="pw" type="password"><button id="gone" onclick="pw.remove()">g</button>');return;}
  if(req.url==='/typed-out'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<iframe id="f" src="/typed-in"></iframe><p id="echoed">-</p><button id="copy" onclick="echoed.textContent=\'pw: \'+f.contentDocument.querySelector(\'input\').value+\' fine\'">c</button>');return;}
  if(req.url==='/typed-tab'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<p>t</p><script>setTimeout(()=>fetch("/poll/tab"),150)</script>');return;}
  if(req.url==='/typed-left'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<p id="who">partita</p>');return;}
  if(req.url==='/typed'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><input type="password" id="w"><input id="mail" name="session[email]"><meta name="csrf-token" content="Zx81kk99QpLm"><label>Parola <button type="button">mostra</button><input id="lw" type="password"></label><button id="bye" onclick="const v=lw.value||ak.value;lw.remove();ak.remove();fetch('/poll/'+v)">i</button><button id="heavy" onclick="setTimeout(()=>{const end=performance.now()+1500;while(performance.now()<end);throw new Error('x')},0)">h</button><button>Cliente Seg7</button><p id="who" data-pin="4417">Administrator anna@example.com admin</p><p id="cutted">-</p><p id="n">-</p><a href="/admin/users">utenti</a><input type="hidden" name="reset_token" value="9f8c7e6d5b4a"><a id="reset" href="/reset/9f8c7e6d5b4a/ok">azzera</a><a id="param" href="/p;id=5;jsessionid=99/x?q=1">p</a><input type="hidden" name="csrf_token_login" value="q1w2e3r4"><p id="csrf">codice q1w2e3r4</p><button id="leave" onclick="fetch('/poll/9f8c7e6d5b4a/x').then(()=>{location='/typed-left'})">x</button><input id="st" name="session_title"><input type="hidden" name="cookie_consent" value="1"><p id="sum">Totale 120 di 311</p><table id="usage"><tr><td>Token:</td><td>1200</td></tr><tr><td>Password:</td><td>Segreta</td></tr></table><button id="warns" onclick="setInterval(()=>console.warn(1),50)">w</button><button id="handled" onclick="let c=0;const seen=()=>{n.textContent=++c};WebAssembly.compileStreaming(5).catch(seen);caches.open('h').then(h=>h.addAll(['/typed/ok','http://'])).catch(seen)">h</button><button id="again" onclick="location.reload()">r</button><input id="plain" name="fullname"><p id="person">Cliente Mario Rossi</p><input type="hidden" name="act_token" value="q7Zk/9fQ+a1B2c3"><a href="/act/q7Zk/9fQ+a1B2c3/go">barra</a><table id="more"><tr><td>Token:</td><td>150000</td></tr><tr><td>Token:</td><td>1.234,50 EUR</td></tr><tr><td>Token:</td><td>USDC</td></tr><tr><td>Token:</td><td>ab12cd34ef</td></tr><tr><td>API key:</td><td>sk_live_abc123</td></tr></table><input id="sec" name="secretaryName"><p id="boss">Giovanna Bianchi</p><a id="coded" href="/reset/p%40ss%20word1">c</a><button id="delayed" onclick="setTimeout(()=>fetch('/poll/late',{method:'POST'}).then(()=>document.body.insertAdjacentHTML('beforeend','<i id=late404>x</i>')),100)">d</button><button id="tab" onclick="window.open('/typed-tab')">t</button><button id="nl" onclick="const v=w.value;w.remove();fetch('/poll/a%0A3%3A%20salvato/'+v)">n</button><button id="brief" onclick="who.textContent='codice '+ak.value+' di 14567'">b</button><button id="ends" onclick="cutted.outerHTML='<div id=cutted><p>'+'a '.repeat(1500)+'</p><p>Utente Mario</p></div>';w.remove()">e</button><button id="series" onclick="(async()=>{for(let i=0;i<8;i++){await fetch('/typed/row?i='+i,{method:'POST'}).then(r=>r.text());await new Promise(ok=>setTimeout(ok,60))}})()">s</button><button id="quick" onclick="setInterval(()=>fetch('/typed/q').then(r=>r.text()),150)">q</button><button id="long" onclick="setInterval(()=>fetch('/typed/slow').then(r=>r.text()),250)">q</button><button id="late" onclick="lateGo()">l</button><input id="ak" name="api_key"><button id="use" onclick="who.textContent=ak.value;fetch('/poll/'+ak.value);ak.remove()">u</button><input id="sid" name="session_id" value="abc123"><button id="drop" onclick="who.textContent=sid.value;sid.remove()">d</button><div id="rows">${['copy','store'].map(k=>[1,2,3,4,5,6,7,8].map(i=>`<button class="${k}" onclick="rowGo('${k}',${i})">${k}${i}</button>`).join('')).join('')}</div><button id="save" onclick="who.textContent=st.value;st.remove()">v</button><button id="polls" onclick="let i=0;setInterval(async()=>{window.latest=await fetch('/typed/poll');n.textContent=++i},300)">p</button>
<button id="say" onclick="confirm('Parola '+w.value)">s</button><button id="tail" onclick="cutted.textContent='a '.repeat(996)+w.value+' fine';w.remove()">t</button>
${['none','head','zero','released','textual','quit','events','cached','wrapped','teed','posted'].map(k=>`<button id="${k}" onclick="go('${k}')">${k}</button>`).join('')}</main><script>
window.held=[];async function lateGo(){const r=await fetch('/typed/late');await new Promise(ok=>setTimeout(ok,20));await r.text();document.querySelector('main').insertAdjacentHTML('beforeend','<button id="nuovo" onclick="who.textContent=this.id">n</button>');}async function rowGo(k,i){const r=await fetch('/typed/'+k+'/'+i);held.push(k==='copy'?r.clone():r);n.textContent=k==='copy'?await r.text():r.ok;}async function go(k){const r=await fetch('/typed/'+k,{method:k==='head'?'HEAD':'GET'});held.push(r);
if(k==='released'){const d=r.body.getReader();while(!(await d.read()).done);d.releaseLock();}
if(k==='textual'){held.push(r.body);await r.text();}
const again=()=>fetch('/typed/'+k);
if(k==='wrapped'){await new Response(r.body).text();await again();}
if(k==='teed'){const [a,b]=r.body.tee();await Promise.all([new Response(a).text(),new Response(b).text()]);await again();}
if(k==='posted'){const {port1,port2}=new MessageChannel(),done=new Promise(ok=>{port2.onmessage=async e=>{await new Response(e.data).text();ok();};});const body=r.body;port1.postMessage(body,[body]);await done;await again();}
if(k==='quit'){for await(const x of r.body)break;}
if(k==='events'){await new Promise(ok=>setTimeout(ok,200));const d=r.body.getReader();held.push(d);n.textContent='eventi';for(;;)await d.read();}
n.textContent=k;}</script>`);return;}
  if(req.url==='/places'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><p id="m">m</p><button id="own" onclick="window.fetch=async()=>({ok:true,json:async()=>'mio'});fetch('/x').then(r=>r.json()).then(t=>{m.textContent=t})">o</button><button id="boom" onclick="fetch('http://127.0.0.1:1/x')">b</button></main><script>onhashchange=()=>{const yes=confirm('ok?');fetch('/api-early').then(r=>r.text()).then(t=>m.textContent=t+' '+yes)}</script>`);return;}
  if(req.url.startsWith('/ended/')){res.writeHead(200,{'Cache-Control':'no-store'});res.write('x');res.end('y');return;}
  if(req.url.startsWith('/hang/')){res.writeHead(200,{'Cache-Control':'no-store'});res.write('x');return;}
  if(req.url==='/dead'){res.writeHead(500,{'Content-Type':'text/html'});res.end('<p>rotta</p>');return;}
  if(req.url==='/in-beat'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<h1>Battito</h1><p id="o">-</p><script>fetch("/hang/b").then(r=>{o.textContent=r.ok})</script>');return;}
  if(req.url==='/in-new'){setTimeout(()=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<h1>Nuovo</h1>');},700);return;}
  if(req.url==='/archived'){archived=true;res.end();return;}
  if(req.url==='/leaving'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><p id="old">vecchia</p></main><script>setTimeout(()=>{if(confirm('Archiviare?'))navigator.sendBeacon('/archived')},200)</script>`);return;}
  if(req.url==='/early-slow'){setTimeout(()=>{req.url='/early';fixture.emit('request',req,res);},500);return;}
  if(req.url==='/early'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><p id="p">-</p></main><script>const yes=confirm('ok?');fetch('/api-early').then(r=>r.text()).then(t=>p.textContent=t+' '+yes)</script><script src="/calm"></script>`);return;}
  if(req.url==='/lazy'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><p id="r">Loading</p></main><script>setTimeout(()=>fetch('/poll').then(()=>r.textContent='dati'),5)</script>`);return;}
  if(req.url==='/noisy'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main>rumore</main><script>setInterval(()=>fetch('/poll'),20)</script>`);return;}
  if(req.url==='/calm'){setTimeout(()=>{res.writeHead(200,{'Content-Type':'text/html'});res.end('<main>calma</main>');},300);return;}
  if(req.url==='/moved'){res.writeHead(302,{Location:'/grid'});res.end();return;}
  if(req.url==='/parts'){res.setHeader('Cache-Control','no-store');res.write('uno ');setTimeout(()=>res.end('due'),1700);return;}
  if(req.url==='/huge'){res.setHeader('Cache-Control','no-store');res.setHeader('Content-Length',3e6);res.end(Buffer.alloc(3e6,'a'));return;}
  if(req.url==='/twin'){const slow=twins++%2===0;res.setHeader('Cache-Control','no-store');res.setHeader('Content-Length',2);if(slow){res.flushHeaders();setTimeout(()=>res.end('ok'),700);}else res.end('ok');return;}
  if(req.url==='/review'){res.writeHead(200,{'Content-Type':'text/html'});res.end(`<main><h1>R</h1><p id="hid" hidden>Pronto</p><select id="s"><option>Uno</option><option>Due</option></select><input id="i" value="v"><p id="empty"></p>
    <button id="show" onclick="setTimeout(()=>hid.hidden=false,300)">Mostra</button><button id="late" onclick="fetch('/late?k=segreto')">Tardi</button>
    <button id="many" onclick="fetch('/late').then(async()=>{for(let i=0;i<25;i++)await fetch('/poll');console.error('Salvataggio fallito')})">Molti</button>
    <button id="parts" onclick="fetch('/parts').then(r=>r.text()).then(t=>out.textContent=t)">Parti</button>
    <button id="twin" onclick="fetch('/twin').then(r=>r.text()).then(t=>out.textContent='letto '+t);setTimeout(()=>fetch('/twin'),100)">Gemelle</button>
    <table id="outer"><tr><td>A</td><td><table><tr><td>dentro</td></tr></table></td></tr></table><div id="cards">${Array(5).fill('<table>'+`<tr><td>${'v'.repeat(68)}</td></tr>`.repeat(40)+'</table>').join('')}</div></main><div id="out">-</div><button id="soon" onclick="setTimeout(()=>fetch('/late'),50)">Dopo</button><button id="render" onclick="fetch('/poll').then(()=>setTimeout(()=>out.textContent='nuovo',5))">Mostra</button><button id="wake" onclick="setTimeout(()=>{busy.textContent='finito';busy.removeAttribute('aria-busy')},300)">Fine</button><button id="again" onclick="fetch('/poll').then(()=>{list.setAttribute('aria-busy','true');list.innerHTML='';setTimeout(()=>{list.innerHTML='<li>nuova</li>';list.removeAttribute('aria-busy')},200)})">Ricarica</button><ul id="list"><li>vecchia</li></ul><button id="clock" onclick="window.setTimeout=()=>0;fetch('/poll')">Orologio</button><a id="bad" href="/late" target="_blank">Scheda</a><div role="table" id="flat"><div role="row" style="display:contents"><span role="cell">p</span><span role="cell">q</span></div></div><x-card id="card">luce</x-card><script>card.attachShadow({mode:'open'}).innerHTML='<b>Totale 120</b> <slot></slot><i hidden>no</i>'</script><button id="both" onclick="console.error('x');setTimeout(()=>fetch('/late'),50)">Entrambi</button><button id="beat" onclick="for(let i=0;i<3;i++)fetch('/unread-chunked?'+i)">Battito</button><x-total id="total"></x-total><script>total.attachShadow({mode:'open'}).innerHTML='<style>:host{display:contents}</style><b>Solo ombra</b>'</script><button id="huge" onclick="fetch('/huge').then(r=>{out.textContent='grande '+r.ok})">Grande</button><span id="ghost" style="display:contents;visibility:hidden">fantasma</span><x-slot id="slot">Totale 7</x-slot><script>slot.attachShadow({mode:'open'}).innerHTML='<style>:host{display:contents}</style><slot></slot>'</script><a id="file" href="/export">Scarica</a><button id="rows" onclick="fetch('/parts').then(r=>r.text()).then(()=>grow.insertAdjacentHTML('beforeend','<li><input type=checkbox></li>'))">Righe</button><ul id="grow"><li><input type=checkbox></li></ul><p id="pw">Total<b>e</b> 12<span>,50</span></p><x-body id="wrap">Totale 7</x-body><script>wrap.attachShadow({mode:'open'}).innerHTML='<div class=inner><slot></slot></div>';</script><button id="calm" onclick="wrap.setAttribute('aria-busy','true');setTimeout(()=>{wrap.textContent='Totale 8';wrap.removeAttribute('aria-busy')},200)">Calma</button><button id="refill" onclick="fetch('/poll').then(()=>{list.innerHTML='';setTimeout(()=>{list.innerHTML='<li>piena</li>'},200)})">Riempi</button><button id="img" onclick="out.insertAdjacentHTML('afterend','<img src=/late>')">Immagine</button><button id="pair" onclick="fetch('/poll');setTimeout(()=>fetch('/late'),60)">Coppia</button><details id="det"><summary>S</summary>chiuso</details><x-hide id="hide">nascosto</x-hide><script>hide.attachShadow({mode:'open'}).innerHTML='<b>vis</b><div hidden><slot></slot></div>'</script><table><tbody id="none"></tbody></table><table id="bare"><thead><tr><th>A</th></tr></thead><tbody></tbody></table><x-acc id="acc"><span slot="t">Ordine 12</span>corpo</x-acc><script>acc.attachShadow({mode:'open'}).innerHTML='<details><summary><slot name=t></slot></summary><slot></slot></details>'</script><button id="quick" onclick="fetch('/poll').then(()=>setTimeout(()=>out.textContent='rapido '+(++n),15))">Rapido</button><script>var n=0</script><details><p id="fold">Totale 12</p></details><x-login id="login"></x-login><p id="leaked">segreta99</p><script>login.attachShadow({mode:'open'}).innerHTML='<input type=password value=segreta99><span>segreta99</span>'</script><ul id="big">${Array(12).fill('<li>'+'w'.repeat(1990)+'</li>').join('')}</ul><p id="ib">12<span style="display:inline-block">,50</span><span style="display:inline-block;padding:0 9px">EUR</span></p><button id="report" onclick="fetch('/calm').then(()=>window.open('/late'))">Rapporto</button><button id="beat2" onclick="fetch('/unread-chunked?9')">b</button><button id="other" onclick="fetch('/unread-chunked?q=righe')">c</button><p id="up" style="text-transform:uppercase">deciso</p><div id="closed" role="table"><details><div role="row">A</div></details><div role="row">C</div></div><table id="lab"><tr><td>Session:</td><td>Mattina</td><td>Aula 3</td></tr></table><p id="soonv" hidden>ok</p><button id="noisy" onclick="setInterval(()=>fetch('/poll'),20);setTimeout(()=>soonv.hidden=false,60)">n</button><input name="token" value="ab12c"><b id="short" style="text-transform:uppercase">di ab12c</b><table id="inv"><tr><td>Anna</td><td style="visibility:hidden">x</td><td>Open</td></tr></table><svg style="display:block"><svg style="display:block"><text id="nest" y="20">Nest</text></svg></svg><div id="axis" style="height:0;overflow-x:clip;overflow-y:visible">visibile</div><div style="position:relative;height:0;overflow:hidden"><div style="position:absolute"><div id="fixed" style="position:fixed;bottom:0;right:0">fisso</div></div></div><table id="login2"><tr><td>Password:</td><td><input></td></tr><tr><td>Email:</td><td>a@b.it</td></tr></table><div id="labels"><label>Nome:</label><label>Password:</label><label>Email:</label></div><input type="hidden" name="session_type" value="customer"><input type="submit" name="session_submit" value="Accedi"><p id="words">Customer per Accedi</p><table id="json"><tr><td>Punti:</td><td>[1, 2]</td></tr></table><p id="caps" style="text-transform:capitalize"><mark>an</mark>na rossi</p><button id="gzip" onclick="fetch('/packed').then(r=>r.text()).then(t=>out.textContent=t)">z</button><table id="form2"><tr><td>Password:</td><td><input></td><td>Ruolo:</td><td>Admin</td></tr></table><table><tr><td>Token:</td><td><b id="inner">zz9</b></td></tr></table><div id="tree" role="treegrid"><div role="rowgroup"><div role="row"><span role="gridcell">12</span><span role="gridcell">3</span></div><div role="row"><span role="gridcell">4</span><span role="gridcell">5</span></div></div></div><input type="checkbox" name="keep_session"><p id="conn">Connessione ON</p><table id="b64"><tr><td>Token:</td><td>QUJDRUZH=</td></tr></table><div id="log" style="overflow:auto"></div><form name="host"></form><table id="ses"><tr><td>Session:</td><td>3f9ac0de77</td></tr><tr><td>Session:</td><td>Aula 3</td></tr></table><table id="filtered"><tr><td rowspan="2">Anna</td><td>Admin</td></tr><tr style="display:none"><td>Editor</td></tr><tr><td>Bob</td><td>Guest</td></tr></table><dl id="dl"><dt>Password:</dt><dd>hunter2</dd></dl><p id="apart">Ordini 12<span style="margin-left:8px">3</span> o 4<b>5</b></p><input type="password" id="newpass"><button id="leak" onclick="fetch('/poll/'+encodeURIComponent(newpass.value)+'/x')">l</button><p id="between">Totale 5<select><option>x</option></select>3 pezzi</p><div id="blankcell" role="table"><div role="row" style="display:grid;grid-template-columns:1fr 1fr 1fr"><div role="cell" style="display:contents"><span>Anna</span></div><div role="cell" style="display:contents"></div><div role="cell" style="display:contents"><span>Open</span></div><div role="cell" style="display:none">x</div></div></div><p id="rs">largo</p><p id="net">presente</p><img src="data:," alt="" onerror="window.addEventListener('resize',()=>setTimeout(()=>{rs.textContent='stretto'},20));window.addEventListener('offline',()=>setTimeout(()=>{net.textContent='assente'},20))"><table id="heads"><tr><th>Password:</th><th>Ruolo:</th></tr><tr><th>Token:</th><th>Stato:</th><th>Note</th></tr></table><p id="rtl" dir="rtl"><b>&#1513;&#1500;&#1493;&#1501;</b><span style="margin-right:20px">&#1506;&#1493;&#1500;&#1501;</span></p><a id="code" href="/reset?code=abc123&amp;u=mario">c</a><div id="nested"><table><tr><td>A</td><td><table><tr><td>dentro</td></tr></table></td></tr></table></div><table id="signs"><tr><td>Password</td><td>:</td><td>hunter22</td></tr><tr><td>API token</td><td>=</td><td>abc-999</td></tr><tr><td>Ruolo</td><td>:</td><td>Admin</td></tr><tr><td>Password</td><td>: hunter22</td></tr><tr><td>Ruolo</td><td>: Ospite</td></tr></table><table id="stacked"><tr><td>Password:</td></tr><tr><td>hunter2</td></tr></table><p id="presses">0</p><ul id="growing">${Array.from({length:16},(_,n)=>'<li><b onclick="presses.textContent=+presses.textContent+1">+</b>'+['i','u','s','em'].map(tag=>`<${tag}>${'k'.repeat(n<9?20:1990)}</${tag}>`).join('')+'</li>').join('')}</ul><div id="zero" style="height:0;overflow:hidden"><p>chiuso</p></div><div id="found" hidden="until-found"><p>chiuso</p></div><div style="height:0;overflow:hidden"><p id="float" style="position:absolute">fuori</p></div><table id="span"><tr><th>Nome</th><th>Ruolo</th><th>Stato</th></tr><tr><td rowspan="2">Anna</td><td>Admin</td><td>Attivo</td></tr><tr><td>Editor</td><td>Sospeso</td></tr><tr><td colspan="2">Totale</td><td>2</td></tr><tr><td colspan="99">fine</td></tr></table><input type="hidden" name="session_state" value="${'q'.repeat(40000)}"><input id="session_name" value="ann"><p id="anna">Anna Andrea</p><input id="session_code" value="segreto7 b"><p id="shout" style="text-transform:uppercase">segreto7  b</p><table id="cred"><tr><td>Password:</td><td>hunter2</td></tr><tr><td>Password:</td><td></td><td>hunter2</td></tr><tr><td>SessionID:</td><td>abc123</td></tr><tr><td>Cookie:</td><td>sid=zz; a=b</td></tr><tr><td>Cookie:</td><td>al cacao</td></tr><tr><td style="display:none">17</td><td>Anna</td><td></td><td>Aperto</td></tr></table><div id="mix" role="table"><div role="row"><div>Codice <span role="cell">12</span></div><div>Nota fuori</div></div></div><input id="gap"><button id="late2" onclick="setTimeout(()=>fetch('/late'),Number(gap.value))">r</button><div id="cap" role="table"><div role="row">Nome</div><div>Nessun risultato</div></div><a id="lnk" href="/grid">Griglia</a><div id="busy" aria-busy="true">attesa</div><div id="toast">Salvato</div><div role="grid"><table role="presentation"><tr><td>x</td><td>y</td></tr></table></div><div role="table" id="plain">sciolto</div><p id="long">${'z'.repeat(3000)}</p>`);return;}
  if(req.url==='/grid'){res.writeHead(200,{'Content-Type':'text/html'});res.end('<main><button>Vai</button><table><thead><tr><th>Nome</th><th>Stato</th></tr></thead><tbody><tr><td>Anna</td><td>Aperto</td></tr><tr><td>Bruno</td><td>Chiuso</td></tr></tbody></table></main>');return;}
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
    assert.ok(runtime.definitions.find(d=>d.name==='cortex_run').inputSchema.properties.steps.items.anyOf[1].properties.steps.items.properties.op.enum);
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
    // A slow page opens its tab late; a link held back by the page costs no such wait.
    assert.match((await run([{op:'click',target:'#slowtab'},{op:'expect_visible',target:'text:Altra'}])).url,/other$/);await run([{op:'close'}]);
    const heldAt=performance.now();await run([{op:'click',target:'#notab'},text('gestito')]);assert.ok(performance.now()-heldAt<2500);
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
    // Answers whose body the page never reads do not hold later reads back.
    const {sessionId}=(await runtime.call('cortex_open',{url:origin+'/unread',newSession:true})).structuredContent;
    for(const [kind,least,most] of [['length',0,700],['chunked',0,700],['slow',850,1300]]){
      const started=performance.now(),response=await runtime.call('cortex_run',{sessionId,steps:[click('#'+kind),out(kind+' true'),{op:'extract',target:'#out',fields:[{name:'out'}]}]});
      const ms=performance.now()-started;assert.ok(!response.isError,JSON.stringify(response.structuredContent));
      assert.ok(ms>=least&&ms<most,`${kind}: ${Math.round(ms)} ms`);
    }
    await runtime.call('cortex_debug',{sessionId,closeSession:true});
    console.log('[PASS] risposte no-store non lette dalla pagina: nessuna attesa');
  }
  {
    // Opening, text steps, reads and failed requests in one call.
    // Many calls here fail on purpose without listing it: that note has its own test.
    const go=(steps,extra={})=>runtime.call('cortex_run',{steps,...extra}).then(({structuredContent:body})=>{
      for(const item of body.data??[])if(item.errors)item.errors=item.errors.filter(line=>!/^richieste fallite prima/.test(line));
      return body;
    });
    const report=await go(['mock none'],{});assert.equal(report.phase,'validation');assert.equal(report.failedAt,1);
    const first=await go([{op:'click',target:'#break',response:{url:origin+'/broken'}},'errors','read #out'],{url:origin+'/'});
    assert.equal(first.ok,true,JSON.stringify(first));assert.deepEqual(first.data.map(({step,...item})=>item),[{errors:['500 GET /broken']},{text:[first.data[1].text[0]],total:1}]);
    assert.deepEqual((await go(['errors'])).data[0].errors,[]);assert.deepEqual((await go(['errors all'])).data[0].errors,['500 GET /broken']);
    const table=await go(['read table','read tbody tr'],{url:origin+'/grid'});
    assert.deepEqual(table.data[0].text,['Nome\tStato','Anna\tAperto','Bruno\tChiuso']);assert.equal(table.data[1].total,2);
    const each=await go([{op:'each',target:'tbody tr',steps:[{op:'read',target:'td:first-child'}]}]);
    assert.deepEqual(each.data[0].groups.map(group=>group.data[0].text),[['Anna'],['Bruno']]);
    const paged=await go([{op:'read',target:'tbody tr',limit:1}]);assert.equal(paged.data[0].nextOffset,1);assert.equal(paged.incomplete,true);
    assert.match((await go(['read #assente'])).error.message,/Target assente/);
    const list=(await runtime.call('cortex_open',{url:origin+'/grid',list:true})).structuredContent.state;
    assert.deepEqual([list.controls[0].role,list.tables[0].domRows],['button',2]);
    const cut=await go(['click #go'],{url:origin+'/cut'});assert.equal(cut.phase,'open');assert.equal(cut.failedAt,undefined);
    const denied=await go(['click #go'],{url:'http://127.0.0.1:1/'});assert.match(denied.error.message,/Origin non consentito/);
    assert.equal((await go(['expect button := Vai'],{url:origin+'/grid'})).ok,true);
    const moved=await go(['read h1, button'],{url:origin+'/moved'});assert.equal(moved.url,origin+'/grid');
    const text=async(...steps)=>{const body=await go(steps);assert.equal(body.ok,true,JSON.stringify(body));return body.data.at(-1).text;};
    assert.equal((await go(['read #toast'],{url:origin+'/review'})).data[0].text[0],'Salvato');
    assert.match((await text('read main'))[0],/^R /);assert.deepEqual(await text('read p:has-text("Salvato"), div:has-text("Salvato")'),['Salvato']);
    assert.deepEqual(await text('click #show','read #hid'),['Pronto']);assert.deepEqual(await text('read #s option'),['Uno','Due']);assert.deepEqual(await text('read #empty'),['']);
    assert.equal((await text('read #outer')).length,1);assert.match((await go(['read #i'])).error.message,/expect_value/);
    assert.deepEqual((await go(['click #late','errors'])).data[0].errors,['500 GET /late']);
    assert.deepEqual((await go(['click #many','errors'])).data[0].errors,['500 GET /late','404 GET /poll ×25','console']);
    assert.deepEqual(await text('click #twin','read #out'),['letto ok']);
    const parts=await go(['click #parts','read #out']);assert.deepEqual(parts.data[0].text,['uno due'],JSON.stringify(parts));
    assert.deepEqual(await text('expect #out := uno due','read #out'),['uno due']);
    assert.deepEqual(await text('read [role=grid]'),['x\ty']);assert.deepEqual(await text('read #plain'),['sciolto']);
    const long=await go(['read #long']);assert.equal(long.data[0].truncated,true);assert.equal(long.incomplete,true);
    // Requests and rendering that follow the action, busy areas outside main.
    assert.deepEqual((await go(['click #soon','errors'])).data[0].errors,['500 GET /late']);
    // Whenever the request starts, it is awaited or not seen at all.
    for(const ms of [90,100,105,110,115])assert.doesNotMatch(JSON.stringify(await go([{op:'fill',target:'#gap',value:String(ms)},'click #late2','errors'])),/ancora in corso/);
    assert.deepEqual(await text('click #render','read #out'),['nuovo']);assert.deepEqual(await text('click #wake','read #busy'),['finito']);
    // The next actions depend on it: a slow answer is awaited to its end.
    assert.deepEqual(await text('click #render','expect #out := nuovo','click #parts','wait_ready','read #out'),['uno due']);
    assert.deepEqual(await text('click #again','read #list li'),['nuova']);
    const fresh=(await runtime.call('cortex_open',{url:origin+'/review',newSession:true})).structuredContent.sessionId;
    assert.deepEqual((await go(['click #soon','errors all'],{sessionId:fresh})).data[0].errors,['500 GET /late']);
    await runtime.call('cortex_debug',{sessionId:fresh,closeSession:true});
    assert.deepEqual(await text('read #flat'),['p\tq']);assert.deepEqual(await text('read #flat [role=row]'),['p\tq']);assert.deepEqual(await text('read #card'),['Totale 120 luce']);
    assert.deepEqual((await go(['click #both','errors'])).data[0].errors,['500 GET /late','console']);
    // Calls whose answers nobody reads do not hold the page back.
    for(const id of ['beat','beat2','other']){const start=performance.now(),done=await go(['click #'+id,{op:'wait_ready',timeout:2500}]);assert.equal(done.ok,true,JSON.stringify(done));assert.ok(performance.now()-start<1500,`${id}: ${performance.now()-start}`);}
    // A short timeout is enough for a page that is ready.
    assert.equal((await go(['click #other',{op:'read',target:'#toast',timeout:2000}])).ok,true);
    assert.deepEqual(await text('read #total'),['Solo ombra']);assert.deepEqual(await text('read #slot'),['Totale 7']);
    assert.equal((await go([{op:'read',target:'#ghost',timeout:300}],{url:origin+'/review'})).ok,false);
    assert.deepEqual(await text('read #pw'),['Totale 12,50']);assert.deepEqual(await text('click #calm','read .inner'),['Totale 8']);assert.deepEqual(await text('click #refill','read #list li'),['piena']);
    assert.deepEqual((await go(['click #img','errors'])).data[0].errors,['500 GET /late']);assert.deepEqual((await go(['click #pair','errors'])).data[0].errors,['404 GET /poll','500 GET /late']);
    const budget=await go(['read #toast',...Array(9).fill('read #long'),'read #toast']);assert.deepEqual([budget.ok,budget.completed,budget.remainingSteps],[true,9,2],JSON.stringify(budget).slice(0,300));
    assert.deepEqual(await text('read #det'),['S']);assert.deepEqual(await text('read #hide'),['vis']);
    const bare=performance.now();assert.deepEqual((await go(['read #bare'])).data[0].text,['A']);assert.equal((await go(['read #bare tbody'])).data[0].total,0);assert.ok(performance.now()-bare<1500);
    assert.deepEqual(await text('read #acc'),['Ordine 12']);
    for(let n=1;n<=5;n++)assert.deepEqual(await text('click #quick','read #out'),[`rapido ${n}`]);
    assert.equal((await go([{op:'read',target:'#fold',timeout:300}])).ok,false);assert.deepEqual(await text('read #login'),['[redacted]']);
    assert.doesNotMatch(JSON.stringify([await go([{op:'extract',scope:'body',target:'#leaked',fields:[{name:'t',selector:':scope'}],waitForReady:false}]),await go([{op:'expect_text',target:'#leaked',value:'z',timeout:100}])]),/segreta99/);
    assert.deepEqual((await go(['click #pair','expect #toast := Salvato','errors'])).data[0].errors,['404 GET /poll','500 GET /late']);
    assert.match((await text('click #quick','dialog accept','read #out'))[0],/^rapido 6$/);
    assert.deepEqual(await text('read #ib'),['12,50 EUR']);assert.deepEqual(await text('read #up','expect #up := DECISO'),["DECISO"]);
    assert.deepEqual(await text('read #cap'),['Nome','Nessun risultato']);assert.deepEqual(await text('read #shout'),['[redacted]']);
    assert.doesNotMatch(JSON.stringify(await go([{op:'expect_text',target:'#shout',value:'z',timeout:100}])),/segreto7/i);
    assert.deepEqual(await text('read #cred'),['Password:\t[redacted]','Password:\t\t[redacted]','SessionID:\t[redacted]','Cookie:\t[redacted]','Cookie:\tal cacao','Anna\t\tAperto']);assert.deepEqual(await text('read #mix'),['Codice\t12\tNota fuori']);
    assert.deepEqual(await text('read #cred tr:first-child td'),['Password:','[redacted]']);assert.deepEqual((await go(['read #inv','read #nest','read #axis'])).data.map(({text:[line]})=>line),['Anna\t\tOpen','Nest','visibile']);
    const late8=await go([...Array(8).fill('read #long'),{op:'extract',scope:'body',target:'#big',waitForReady:false,fields:[...'abcdefgh'].map(name=>({name,selector:'li:nth-child(3)',maxLength:499}))}]);
    assert.deepEqual([late8.ok,late8.completed,late8.remainingSteps],[true,8,1],JSON.stringify(late8).slice(-300));
    assert.deepEqual(await text('read #fixed'),['fisso']);assert.deepEqual(await text('read #login2'),['Password:\t','Email:\ta@b.it']);
    assert.deepEqual(await text('read #form2'),['Password:\t\tRuolo:\tAdmin']);assert.deepEqual(await text('read #inner'),['[redacted]']);
    assert.deepEqual(await text('read #ses'),['Session:\t[redacted]','Session:\tAula 3']);assert.deepEqual(await text('read #filtered'),['Anna\tAdmin','\tBob\tGuest']);
    assert.deepEqual(await text('read #between'),['Totale 5 3 pezzi']);
    assert.deepEqual(await text('read #apart'),['Ordini 12 3 o 45']);
    assert.deepEqual(await text('read #dl dd'),['[redacted]']);
    assert.deepEqual(await text('read #b64'),['Token:\t[redacted]']);assert.deepEqual(await text('read #form2 td:nth-child(3)'),['Ruolo:']);
    assert.deepEqual((await go(['read #log'])).data[0].text,['']);
    // Assertions alone need no room for texts.
    const checks=await go([...Array(8).fill('read #long'),{op:'each',scope:'#big',target:'li:not(:empty)',limit:1,steps:[{op:'hover',target:':scope'},...Array(2).fill({op:'read',target:':scope'})]},{op:'each',scope:'#labels',target:'label',steps:[{op:'expect_visible',target:':scope'}]}]);
    assert.deepEqual([checks.completed,checks.data.at(-1).count],[10,3],JSON.stringify(checks).slice(-300));
    // The page reacts a little after its size or the network has changed.
    assert.deepEqual(await text('click #render','expect #out := nuovo',{op:'resize',width:700,height:600},'read #rs'),['stretto']);assert.deepEqual(await text('offline on','read #net'),['assente']);
    assert.deepEqual(await text('read #heads'),['Password:\tRuolo:','Token:\tStato:\tNote']);assert.deepEqual(await text('read #rtl'),['שלום עולם']);
    assert.equal((await go([{op:'expect_attribute',target:'#code',name:'href',value:'/login',timeout:100}])).actual,'/reset?…');
    assert.deepEqual(await text('read #nested table'),['A\tdentro']);
    assert.deepEqual(await text('read #signs'),['Password\t:\t[redacted]','API token\t=\t[redacted]','Ruolo\t:\tAdmin','Password\t: [redacted]','Ruolo\t: Ospite']);assert.deepEqual(await text('read #signs tr:nth-child(4) td:last-child'),[': [redacted]']);
    assert.doesNotMatch(JSON.stringify(await go([{op:'expect_text',target:'#stacked',value:'z',timeout:100}])),/hunter2/);
    assert.deepEqual(await text('read #signs tr:first-child td:last-child'),['[redacted]']);
    // An element whose texts do not fit is completed all the same, or not begun.
    const grow=await go([{op:'each',scope:'#growing',target:'li',steps:[{op:'click',target:'b'},...['i','u','s','em'].map(target=>({op:'read',target})),{op:'click',target:'b'}]}]);
    assert.equal(grow.ok,true,JSON.stringify(grow).slice(-400));assert.ok(grow.partialStep.done>8,JSON.stringify(grow.partialStep));assert.deepEqual(await text('read #presses'),[String(grow.partialStep.done*2)]);
    const before=await go([{op:'each',scope:'#growing',target:'li',steps:[...['i','u','s','em'].map(target=>({op:'read',target})),{op:'click',target:'b'}]}]);
    assert.equal(before.ok,true,JSON.stringify(before).slice(-400));assert.deepEqual(await text('read #presses'),[String(grow.partialStep.done*2+before.partialStep.done)]);
    assert.deepEqual(await text('read #blankcell'),['Anna\t\tOpen']);
    assert.deepEqual(await text('read #tree'),['12\t3','4\t5']);
    assert.equal((await go([{op:'expect_text',target:'#conn',value:'z',timeout:100}])).actual,'Connessione ON');
    assert.deepEqual(await text('read #caps'),['Anna Rossi']);assert.deepEqual(await text('click #gzip','read #out'),['compresso '.repeat(3).trim()]);
    assert.deepEqual(await text('read #json'),['Punti:\t[1,2]']);
    const third=[{op:'extract',scope:'body',target:'#cred tr:first-child',fields:[{name:'v',selector:'td:nth-child(2)'},{name:'w',selector:'td:nth-child(2)',attribute:'name'}],waitForReady:false}];
    assert.equal((await go(third)).data[0].records[0].w,'[redacted]');
    assert.doesNotMatch(JSON.stringify(await go(['fill #newpass := Segre to1','click #leak','errors'])),/Segre/);
    assert.equal((await go(third)).data[0].records[0].v,'[redacted]');assert.doesNotMatch(JSON.stringify(await go([{op:'expect_text',target:'#cred tr:first-child td:nth-child(2)',value:'z',timeout:100}])),/hunter2/);
    assert.deepEqual(await text('read #labels label'),['Nome:','Password:','Email:']);assert.deepEqual(await text('read #words'),['Customer per Accedi']);
    const calmly=performance.now();for(let i=0;i<5;i++)await text('click #words','read #words');assert.ok(performance.now()-calmly<700,`${performance.now()-calmly}`);
    assert.deepEqual(await text('read #anna'),['Anna Andrea']);assert.deepEqual(await text('read #short'),['DI [redacted]']);assert.deepEqual(await text('read #float'),['fuori']);
    for(const target of ['#zero p','#found p'])assert.equal((await go([{op:'read',target,timeout:200}])).ok,false);
    assert.deepEqual(await text('read #span'),['Nome\tRuolo\tStato','Anna\tAdmin\tAttivo','\tEditor\tSospeso','Totale\t\t2','fine']);
    assert.deepEqual(await text('read #closed'),['C']);assert.deepEqual(await text('read #lab'),['Session:\tMattina\tAula 3']);
    const spin=(await go([{op:'wait_ready',timeout:700}]));assert.equal(spin.diagnosis?.waiting,'aria-busy',JSON.stringify(spin));
    // A group stops between two elements when the reads fill the budget.
    const group=await go([{op:'each',scope:'#big',target:'li:not(:empty)',steps:[{op:'hover',target:':scope'},{op:'read',target:':scope'}]},'click #render']);assert.deepEqual([group.completed,group.remainingSteps,group.partialStep],[0,1,{step:1,done:group.data[0].done}]);
    // Without room for its text the element still ends, with every action done.
    const tight=await go([...Array(8).fill('read #long'),{op:'each',scope:'#big',target:'li:not(:empty)',limit:1,steps:[{op:'hover',target:':scope'},...Array(3).fill({op:'read',target:':scope'})]}]);
    assert.equal(tight.ok,true,JSON.stringify(tight).slice(-400));assert.deepEqual(tight.data.at(-1).groups[0].data.at(-1),{text:[],incomplete:true});
    assert.equal(group.ok,true,JSON.stringify(group).slice(0,300));assert.equal(group.data[0].groups.length,group.data[0].done);assert.ok(group.data[0].done<12);assert.equal(group.data[0].nextOffset,undefined);
    const guarded=await go([...Array(8).fill('read #long'),{op:'each',scope:'#big',target:'li:not(:empty)',limit:1,steps:[...Array(3).fill({op:'read',target:':scope'}),{op:'click',target:':scope'}]}]);
    assert.deepEqual([guarded.ok,guarded.partialStep,guarded.data.at(-1).groups],[true,{step:9,done:0},[]],JSON.stringify(guarded).slice(-300));
    // An element read only in part is not acted on.
    const partly=await go([...Array(8).fill('read #long'),{op:'each',scope:'#big',target:'li:not(:empty)',steps:[{op:'read',target:':scope'},{op:'click',target:':scope'}]}]);
    assert.equal(partly.partialStep?.done<2,true,JSON.stringify(partly).slice(-600));
    const rows=await go([...Array(5).fill('read #long'),{op:'each',scope:'main',target:'#cards table',steps:[{op:'read',target:':scope'}]}]);
    assert.ok(rows.partialStep.nextOffset>0,JSON.stringify(rows).slice(-300));assert.ok(rows.data.at(-1).groups.every(({data})=>data[0].total===40&&!data[0].nextOffset));
    // The limit asked by the caller is not lack of room.
    const few=await go([...Array(6).fill('read #long'),{op:'each',scope:'main',target:'#cards table',steps:[{op:'read',target:':scope',limit:1}]},'read #toast']);
    assert.equal(few.completed,8,JSON.stringify(few).slice(-300));
    // Only readings: the element without room is the first of the next call.
    const reads={op:'each',scope:'#big',target:'li:not(:empty)',steps:[{op:'extract',target:':scope',fields:[{name:'t',maxLength:500}]},{op:'read',target:':scope'}]};
    const part=await go([...Array(8).fill('read #long'),reads]);assert.equal(part.ok,true,JSON.stringify(part).slice(-300));
    assert.equal(part.data.at(-1).groups.length,part.partialStep.nextOffset);assert.ok(part.data.at(-1).groups.every(({data})=>data[1].text[0].length>1900));
    assert.deepEqual(await text('click #wake','expect #busy := finito',{op:'click',target:'#parts'},{op:'wait_ready',timeout:6000},'read #out'),['uno due']);
    // A list still arriving is awaited: a group never acts on a part of it.
    const tick={op:'each',scope:'#grow',target:'li',steps:[{op:'check',target:'input'}]};
    const whole=await go(['click #rows','expect #toast := Salvato',tick]);assert.equal(whole.data?.[0].count,2,JSON.stringify(whole));
    assert.equal((await go(['expect_count #grow li := 2',tick])).data[0].count,2);
    // A download starts a navigation request but keeps the page and its flag.
    assert.equal((await go(['click #wake','expect #busy := finito','click #render','expect #out := nuovo','click #parts','expect #toast := Salvato','read #toast',{op:'click',target:'#file',download:true},'expect #toast := Salvato','read #toast','read #out'])).data.at(-1).text[0],'uno due');
    assert.deepEqual(await text('expect #out := uno due','read #out'),['uno due']);assert.deepEqual(await text('click #huge','read #out'),['grande true']);
    const late=await go(['click #report','errors'],{url:origin+'/review'});assert.ok(late.data[0].errors.some(line=>/^500 GET .*late$/.test(line)),JSON.stringify(late));
    assert.equal((await go(['close'])).ok,true);
    const noisy=performance.now();assert.deepEqual((await go(['click #noisy',{op:'expect_visible',target:'#soonv'},'errors'],{url:origin+'/review'})).data[0].errors[0].slice(0,13),'404 GET /poll');assert.ok(performance.now()-noisy<2500);
    assert.deepEqual((await go(['read text'],{url:origin+'/pic.svg'})).data[0].text,['Grafico']);
    const huge=performance.now();assert.equal((await go(['read tbody'],{url:origin+'/huge-table'})).data[0].total,8000);assert.ok(performance.now()-huge<4000);
    // A page that polls can still be read, and what it does while leaving is not blamed on the next one.
    const poll=await go(['read #s'],{url:origin+'/watching'});assert.deepEqual(poll.data?.[0].text,['fermo'],JSON.stringify(poll));
    assert.deepEqual((await go(['errors'],{url:origin+'/calm'})).data[0].errors,[]);
    // The page being left does not use the steps meant for the next one.
    await go(['read #old'],{url:origin+'/leaving'});
    const next=await go([{op:'mock',response:{url:origin+'/api-early'},value:'finto'},{op:'dialog',value:'accept'},'read #p'],{url:origin+'/early-slow'});
    assert.deepEqual(next.data?.[0].text,['finto true'],JSON.stringify(next));assert.equal(archived,false);
    // What the page asks while opening is already simulated.
    const early=await go([{op:'mock',response:{url:origin+'/api-early'},value:'finto'},{op:'dialog',value:'accept'},'read #p'],{url:origin+'/early'});
    assert.deepEqual(early.data?.[0].text,['finto true'],JSON.stringify(early));assert.equal(early.completed,3);
    // The first read waits for data about to load, the old page is not blamed.
    assert.deepEqual((await go(['read #r'],{url:origin+'/lazy'})).data[0].text,['dati']);
    assert.match((await runtime.call('cortex_open',{url:origin+'/noisy',list:true})).structuredContent.url,/noisy/);
    assert.deepEqual((await go(['errors','expect_no_errors'],{url:origin+'/calm'})).data[0].errors,[]);
    const missing=await go(['errors'],{url:origin+'/late'});assert.deepEqual(missing.data[0].errors,['500 GET /late']);
    const many=performance.now();await go(['click button',{op:'each',target:'tbody tr',steps:Array(10).fill({op:'extract',target:':scope',fields:[{name:'t'}]})}],{url:origin+'/grid'});assert.ok(performance.now()-many<800);
    const closed=await go([{op:'click',target:'#bad',popup:true},'close','click #soon','errors'],{url:origin+'/review'});assert.ok(closed.data[0].errors.some(line=>/^500 GET \/late/.test(line)),JSON.stringify(closed));
    const clock=performance.now();assert.deepEqual(await text('click #clock','read #toast'),['Salvato']);assert.ok(performance.now()-clock<3000);
    const tab=await go([{op:'click',target:'#bad',popup:true},'errors','close'],{url:origin+'/review'});assert.match(tab.data[0].errors[0]??'',/^500 GET .*\/late$/,JSON.stringify(tab));
    await go(['reload']);
    assert.deepEqual(await text('click #lnk','read tbody tr'),['Anna\tAperto','Bruno\tChiuso']);
    const listed=(await go(['read button'],{url:origin+'/grid'}),await runtime.call('cortex_peek',{mode:'list'})).structuredContent;assert.match(listed.controls[0].ref,/^s\d+-e\d+$/);
    const down=await go(['expect #none := x'].map(step=>({op:'expect_text',target:'#none',value:step,timeout:100})),{url:origin+'/late'});assert.equal(down.status,500);
    // A page that was opened is an effect, also when the first step never starts.
    const stale=await go(['click s999-e9'],{url:origin+'/grid',operationId:'apertura'});assert.deepEqual([stale.executionState,stale.effects],['failed','possible'],JSON.stringify(stale));
    console.log('[PASS] apertura e azioni in una chiamata, step testuali, read, errors, elenco compatto');
  }
  {
    const go=(steps,extra={})=>runtime.call('cortex_run',{steps,...extra}).then(response=>response.structuredContent);
    // The next document of an inner frame is awaited, its fields are hidden too.
    const inner=steps=>go(steps,{url:origin+'/in-frame',frame:'#f'});
    for(const wait of [[],['wait_ready']]){const moved=await inner(['click #n',...wait,'read h1']);assert.deepEqual(moved.data?.[0].text,['Nuovo'],JSON.stringify(moved));}
    const hidden=await inner(['fill #k := Segreto1','click #c','errors']);assert.equal(hidden.data?.[0].errors.length,1,JSON.stringify(hidden));assert.doesNotMatch(JSON.stringify(hidden),/Segreto1/);
    const top=await inner(['click #top','errors']);assert.deepEqual(top.data?.[0].errors,['500 GET /dead'],JSON.stringify(top));
    const digit=await inner(['fill #k := 0','click #c','errors']);assert.match(digit.data?.[0].errors[0]??'',/^\d{3} GET \/poll\//,JSON.stringify(digit));
    const renewed=await inner(['fill #k := Estate','fill #lp := Estate2026!','click #c','click #n','expect h1 := Nuovo','errors']);assert.equal(renewed.data?.[0].errors.length,1,JSON.stringify(renewed));assert.doesNotMatch(JSON.stringify(renewed),/Estate|2026/);
    for(const wait of [[],['wait_ready']]){const moved=await inner(['click #nr',...wait,'read h1']);assert.deepEqual(moved.data?.[0].text,['Nuovo'],JSON.stringify(moved));}
    // An answer that already changed the text is over, one still being read is not.
    const timed=async(steps,most,extra)=>{const start=performance.now(),answer=await inner(steps);assert.equal(answer.ok,true,JSON.stringify(answer));assert.ok(performance.now()-start<most,`${JSON.stringify(steps)}: ${performance.now()-start}`);return answer;};
    assert.deepEqual((await timed(['click #used','read #u1'],1500)).data[0].text,['true']);await timed(['click #used','wait_ready'],1500);
    for(const steps of [['click #shown','read #panel'],['click #clear','read #kids'],['click #dark','read #shade p'],['click #clear',{op:'extract',target:'#kids i',fields:[{name:'t'}]}],['click #inn','read h1']])await timed(steps,5000);
    assert.deepEqual((await inner(['click #body','read #u2'])).data[0].text,['uno due']);
    await timed(['click #used','expect #u1 := true',{op:'wait',target:'#u1'},{op:'wait_ready',timeout:9000}],1500);
    // A page that repeats calls by itself does not stop a group for ever.
    await inner(['click #pulse']);
    const beats=await go([{op:'each',target:'#three i',steps:[{op:'click',target:':scope'}]}],{frame:'#f'});assert.equal(beats.ok,true,JSON.stringify(beats));
    console.log('[PASS] iframe, risposte già usate dalla pagina');
  }
  {
    const go=(steps,extra={})=>runtime.call('cortex_run',{steps,...extra}).then(response=>response.structuredContent);
    const inner=steps=>go(steps,{url:origin+'/in-frame',frame:'#f'});
    // A body being read is awaited to its end, whatever the page shows meanwhile.
    for(const id of ['stream1','stream2','stream3','stream4','stream5','stream6','stream7','stream8','stream9','stream10'])for(const wait of [[],['wait_ready']]){const ended=await inner(['click #'+id,...wait,'read #u3']);assert.deepEqual(ended.data?.[0].text,['fine'],id+JSON.stringify(ended));}
    const chained=await go([{op:'each',target:'#l li',steps:[{op:'click',target:'b'}]}],{url:origin+'/chained'});assert.equal(chained.data?.[0].count,5,JSON.stringify(chained));
    console.log('[PASS] corpi in lettura attesi fino alla fine');
  }
  {
    const go=(steps,extra={})=>runtime.call('cortex_run',{steps,...extra}).then(response=>response.structuredContent);
    const inner=steps=>go(steps,{url:origin+'/in-frame',frame:'#f'});
    const timed2=async(steps,name,most=1500)=>{const start=performance.now(),answer=await go(steps,{frame:'#f'});assert.equal(answer.ok,true,name+JSON.stringify(answer));assert.ok(performance.now()-start<most,`${name}: ${performance.now()-start}`);};
    // A page that no longer answers does not take the whole budget.
    for(const last of ['errors','read #m']){const start=performance.now(),stuck=await go(['click #go',last],{url:origin+'/stuck'});assert.ok(performance.now()-start<12000,`${last}: ${performance.now()-start}`);if(last==='errors')assert.match(JSON.stringify(stuck.data),/ancora in corso/);else assert.equal(stuck.error?.kind,'TimeoutError',JSON.stringify(stuck));}
    // An answer kept for good is waited for once, then looked at again.
    await inner(['click #keeps','read #u1']);
    for(const [step,most] of [['read #u1',500],['click #keeps',4000]]){const start=performance.now();assert.equal((await go([step,'read #u1'],{frame:'#f'})).ok,true);assert.ok(performance.now()-start<most,`kept: ${performance.now()-start}`);}
    assert.deepEqual((await go(['click #rekeep','read #u3'],{frame:'#f'})).data[0].text,['fine']);
    // A body read to its end, or left halfway, does not mark the next answers.
    for(const id of ['loops','leaves']){await go(['click #'+id,'expect #u3 := letto'],{frame:'#f'});await timed2(['click #again','read #u1'],id,id==='leaves'?4000:1500);}
    console.log('[PASS] pagina bloccata, risposte conservate o abbandonate');
  }
  {
    const go=(steps,extra={})=>runtime.call('cortex_run',{steps,...extra}).then(response=>response.structuredContent);
    const inner=steps=>go(steps,{url:origin+'/in-frame',frame:'#f'});
    // The next document of a frame knows nothing of the answers of the last one.
    for(const id of ['hop','hop2'])for(const last of ['read h1','wait_ready']){const start=performance.now(),hop=await go(['click #'+id,'expect h1 := Nuovo',last],{url:origin+'/in-frame',frame:'#f'});assert.equal(hop.ok,true,id+JSON.stringify(hop));assert.ok(performance.now()-start<4000,`${id}: ${performance.now()-start}`);}
    // The page can have a fetch of its own, or digits of a code in its fields.
    assert.deepEqual((await go(['click #own','read #m'],{url:origin+'/places'})).data?.[0].text,['mio']);
    const digits=await inner(['fill #k := 1','click #ones','errors']);assert.deepEqual(digits.data?.[0].errors,['404 GET /poll/v1/11/[redacted]'],JSON.stringify(digits));
    // Another place of the same page already uses the simulated answers.
    await go(['read #m'],{url:origin+'/places#/home'});
    const place=await go([{op:'mock',response:{url:origin+'/api-early'},value:'finto'},{op:'dialog',value:'accept'},'expect #m := finto true'],{url:origin+'/places#/orders'});assert.equal(place.ok,true,JSON.stringify(place));
    assert.match(JSON.stringify((await inner(['click #badjson','errors'])).data),/pageerror/);
    assert.deepEqual((await inner(['click #param','errors'])).data?.[0].errors,['404 GET /poll;…/x']);
    const echo=await inner(['fill #k := Hunter22','click #echo','read #u1',{op:'expect_text',target:'#u1',value:'zzz',timeout:100}]);assert.deepEqual(echo.data?.[0].text,['utente: [redacted]'],JSON.stringify(echo));assert.doesNotMatch(JSON.stringify(echo),/hunter22/i);
    // What was typed is hidden where the page writes it, not in the rest.
    const pages=async(steps,extra={})=>go(steps,{url:origin+'/typed',...extra});
    const word=await pages(['fill #w := Admin!77','fill #mail := anna@example.com','read #who','read #cutted','click #say',{op:'dialog',value:'accept'},'click #say']);
    assert.deepEqual(word.data?.[0].text,['Administrator anna@example.com admin'],JSON.stringify(word));
    assert.doesNotMatch(JSON.stringify(word.dialogs),/admin!77/i);
    // While the field is there it is hidden everywhere, then an ordinary word is not.
    const near=await pages(['fill #w := admin','read #who']);assert.deepEqual(near.data?.[0].text,['Administrator anna@example.com [redacted]'],JSON.stringify(near));
    // While its field is there a password is hidden in links too.
    const live=(await runtime.call('cortex_peek',{mode:'list',query:'utenti'})).structuredContent;assert.match(JSON.stringify(live),/\/\[redacted\]\/users/);
    assert.deepEqual((await pages(['read #who'])).data?.[0].text,['Administrator anna@example.com admin']);const seenLinks=(await runtime.call('cortex_peek',{mode:'list',query:'utenti'})).structuredContent;assert.match(JSON.stringify(seenLinks),/\/admin\/users/);
    const long=await pages(['fill #w := Hunter22secret','click #tail','read #cutted']);assert.equal(long.ok,true,JSON.stringify(long));assert.doesNotMatch(JSON.stringify(long),/Hunt/);assert.match(long.data[0].text[0],/\[redacted\]$/);
    // Of what was typed only credentials are remembered, links keep their words.
    const title=await pages(['fill #st := Morning','click #save','read #who']);assert.deepEqual(title.data?.[0].text,['Morning'],JSON.stringify(title));
    await go(['read #who'],{url:origin+'/typed'});
    const links=(await runtime.call('cortex_peek',{mode:'list',query:'azzera'})).structuredContent;assert.match(JSON.stringify(links),/\/reset\/\[redacted\]\/ok/);
    assert.deepEqual((await go([{op:'extract',target:'css:#reset',fields:[{name:'l',attribute:'href'}]}])).data?.[0].records.map(({l})=>l.replace(origin,'')),['/reset/[redacted]/ok']);
    const param=await go([{op:'expect_attribute',target:'#param',name:'href',value:'z',timeout:100}]);assert.match(param.actual??'',/^\/p;id=5;jsessionid=\[redacted\]\/x/,JSON.stringify(param));
    const seenParam=await go([{op:'extract',target:'css:#param',fields:[{name:'l',attribute:'href'}]},'read #csrf']);assert.match(seenParam.data?.[0].records[0].l,/\/p;id=5;jsessionid=\[redacted\]\/x$/);assert.deepEqual(seenParam.data[1].text,['codice [redacted]']);
    // A code typed in an ordinary field is remembered, by what is typed in it.
    const code=await pages(['fill #ak := sk9f8c7e6d','click #use','read #who','errors']);assert.deepEqual([code.data?.[0].text,code.data?.[1].errors],[['[redacted]'],['404 GET /poll/[redacted]']],JSON.stringify(code));
    const report=await pages(['fill #sid := Report','click #drop','read #who']);assert.deepEqual(report.data?.[0].text,['Report'],JSON.stringify(report));
    // Copies kept in a cache, or one unread answer for each row, cost nothing more.
    for(const [kind,most] of [['copy',2500],['store',9500]]){const start=performance.now(),each=await pages([{op:'each',target:`#rows .${kind}`,steps:[{op:'click',target:':scope'},{op:'wait_ready'}]}]);assert.equal(each.data?.[0].count,8,JSON.stringify(each));assert.ok(performance.now()-start<most,`${kind}: ${performance.now()-start}`);}
    // One that has fully arrived is not waited for, kept or not.
    for(let i=0;i<2;i++){const start=performance.now();assert.equal((await pages(['click #cached','expect #n := cached','read #n'])).ok,true);assert.ok(performance.now()-start<1500,`cached: ${performance.now()-start}`);}
    // How an earlier answer was read says nothing of the next one.
    for(const kind of ['wrapped','teed','posted']){const start=performance.now(),next=await pages(['click #'+kind,'expect #n := '+kind,'read #n']);assert.equal(next.ok,true,kind+JSON.stringify(next));assert.ok(performance.now()-start<4000,`${kind}: ${performance.now()-start}`);}
    // Polling, fast or slow to answer, does not hold the list of the errors.
    for(const kind of ['quick','long']){await pages(['click #'+kind,{op:'expect_text',target:'#n',value:'-'}]);const start=performance.now(),polls=await go(['errors']);assert.equal(polls.ok,true,JSON.stringify(polls));assert.ok(performance.now()-start<4000,`${kind}: ${performance.now()-start}`);}
    // A series of savings that look alike is awaited to the last.
    const series=await pages(['click #series','errors']);assert.deepEqual(series.data?.[0].errors,['500 POST /typed/row'],JSON.stringify(series));
    // Another case of an ordinary word is not the password, and only a line that was cut can end with a part of it.
    assert.deepEqual((await pages(['fill #w := segreta','read #usage tr:last-child td:last-child','read #sum'])).data?.[1].text,['Totale 120 di 311']);
    assert.deepEqual((await pages(['fill #w := admini','read #who'])).data?.[0].text,['Administrator anna@example.com admin']);
    const ends=await pages(['fill #w := Mario-2024','click #ends','read #cutted p']);assert.deepEqual(ends.data?.[0].text.map(line=>line.slice(-10)),['a a a a a ','ente Mario'],JSON.stringify(ends).slice(-300));
    // The field that was filled counts, not the first one of its label, and a strong name is enough.
    for(const [field,value] of [['#lw','Xk9!vbn22'],['#ak','qwertyuiopasdfghjklz'],['#ak','correct horse battery']]){const sent=await pages([`fill ${field} := ${value}`,'click #bye','errors']);assert.deepEqual(sent.data?.[0].errors,['404 GET /poll/[redacted]'],JSON.stringify(sent));}
    // An encoded one is hidden in the address of a failed check too.
    const coded=await pages(['fill #w := p@ss word1',{op:'expect_attribute',target:'#coded',name:'href',value:'z',timeout:100}]);assert.equal(coded.actual,'/reset/[redacted]',JSON.stringify(coded));
    // A failed check never repeats an attribute that can carry a code.
    for(const [target,name] of [['css:meta[name=csrf-token]','content'],['#who','data-pin']]){const kept=await pages([{op:'expect_attribute',target,name,value:'z',timeout:100}]);assert.equal(kept.ok,false);assert.equal(kept.actual,undefined,JSON.stringify(kept));}
    // The script still running can be about to fail; a complete name keeps its end.
    const busy=await pages(['click #heavy',{op:'resize',width:900,height:700},'expect_no_errors']);assert.equal(busy.ok,false,JSON.stringify(busy));
    await pages(['fill #w := Seg7abcde']);const whole=(await runtime.call('cortex_peek',{mode:'list',query:'cliente'})).structuredContent;assert.match(JSON.stringify(whole),/"Cliente Seg7"/);
    // What the page handles is not an error of the page.
    assert.deepEqual((await pages(['click #handled','expect #n := 2','errors'])).data?.[0].errors,[]);
    // An ordinary field filled while the page reloads is not a credential.
    await pages(['click #again',{op:'fill',target:'#plain',value:'Mario Rossi'}]);assert.deepEqual((await pages(['read #person'])).data?.[0].text,['Cliente Mario Rossi']);
    // A code that contains a slash is hidden in links too.
    await pages(['read #person']);const slashed=(await runtime.call('cortex_peek',{mode:'list',query:'barra'})).structuredContent;assert.match(JSON.stringify(slashed),/\/act\/\[redacted\]\/\[redacted\]\/go/);
    // A field in a frame counts for the whole page, as long as it is there.
    await go(['read #echoed'],{url:origin+'/typed-out'});await go(['fill #pw := demo'],{frame:'#f'});
    assert.deepEqual((await go(['click #copy','read #echoed'])).data?.[0].text,['pw: [redacted] fine']);
    await go(['click #gone'],{frame:'#f'});assert.deepEqual((await go(['read #echoed'])).data?.[0].text,['pw: demo fine']);
    // What fails after the end of a call belongs to the next list, once.
    await pages(['click #delayed']);await new Promise(resolve=>setTimeout(resolve,400));
    assert.deepEqual((await go(['errors'])).data?.[0].errors,['404 POST /poll/late']);assert.deepEqual((await go(['errors'])).data?.[0].errors,[]);
    await pages(['click #tab']);await new Promise(resolve=>setTimeout(resolve,500));assert.match(JSON.stringify((await go(['errors'])).data?.[0].errors),/404 GET \/poll\/tab/);
    // What nobody listed is still counted after another action, and listed once.
    await pages(['click #delayed']);await new Promise(resolve=>setTimeout(resolve,400));
    const counted=await go(['click #brief','errors']);assert.deepEqual(counted.data?.[0].errors,['richieste fallite prima di questo batch: 1 (errors all)'],JSON.stringify(counted));
    const twice=await pages(['click #delayed',{op:'wait',target:'#late404',timeout:3000},'errors','click #brief','errors']);assert.equal(twice.ok,true,JSON.stringify(twice));assert.deepEqual(twice.data?.at(-1).errors,[],JSON.stringify(twice));
    // Typed in pieces, the whole value stays hidden.
    const pieces=await pages([...['hu','nt','er2'].map(value=>({op:'type',target:'#w',value})),'click #tail','read #cutted']);assert.doesNotMatch(JSON.stringify(pieces),/hunter2/);
    // An address cannot add lines to the answer.
    const lined=await pages(['fill #w := Segreto99x','click #nl','errors']);assert.deepEqual(lined.data?.[0].errors,['404 GET /poll/a%0A3: salvato/[redacted]'],JSON.stringify(lined));
    // A short code is hidden as a whole word.
    assert.deepEqual((await pages(['fill #ak := 456','click #brief','read #who'])).data?.[0].text,['codice [redacted] di 14567']);
    // Short values are not credentials, numbers of tokens are not either.
    assert.deepEqual((await pages(['read #sum','read #usage','read #more'])).data?.map(({text})=>text),[['Totale 120 di 311'],['Token:\t1200','Password:\t[redacted]'],['Token:\t150000','Token:\t1.234,50 EUR','Token:\tUSDC','Token:\t[redacted]','API key:\t[redacted]']]);
    await pages(['fill #sec := Giovanna Bianchi']);assert.deepEqual((await pages(['read #boss'])).data?.[0].text,['Giovanna Bianchi']);
    // Warnings that never stop do not hold the list of the errors.
    const warned=performance.now();await pages(['click #warns','errors']);assert.ok(performance.now()-warned<2500,`warnings: ${performance.now()-warned}`);
    // A body read a moment after its headers keeps the page at work.
    const later=await pages(['click #late','click #nuovo','read #who']);assert.deepEqual(later.data?.[0].text,['nuovo'],JSON.stringify(later));
    // The address of a failed request is checked before its page leaves.
    const left=await go(['click #leave','expect #who := partita','errors'],{url:origin+'/typed'});assert.match(left.data?.[0].errors.join()??'',/^404 GET \/(…|poll\/\[redacted\]\/x)$/,JSON.stringify(left));
    // A page that polls and keeps its last answer does not hold every read.
    await pages(['click #polls','expect #n := 1']);const polled=performance.now();for(let i=0;i<5;i++)assert.equal((await go(['read #n'])).ok,true);assert.ok(performance.now()-polled<6000,`polls: ${performance.now()-polled}`);
    // An answer without a body, or read to its end, is not waited for.
    for(const kind of ['none','head','zero','released','textual','quit']){const start=performance.now(),answer=await pages(['click #'+kind,'expect #n := '+kind,'read #n']);assert.equal(answer.ok,true,kind+JSON.stringify(answer));assert.ok(performance.now()-start<1500,`${kind}: ${performance.now()-start}`);}
    // Events read some time after the headers do not hold the page.
    const events=performance.now();assert.equal((await pages(['click #events','read #n','expect #n := eventi','read #n'])).ok,true);assert.ok(performance.now()-events<3000,`events: ${performance.now()-events}`);
    // A refusal that nobody handles is still an error of the page.
    assert.match(JSON.stringify((await go(['click #boom','errors'],{url:origin+'/places'})).data),/pageerror/);
    // A redirected download leaves the document of the frame as it was.
    const kept=await inner(['click #csv','read h1']);assert.deepEqual(kept.data?.[0].text,['Vecchio'],JSON.stringify(kept));
    const slow=performance.now(),saved=await inner([{op:'each',target:'#many button',steps:[{op:'click',target:':scope'},{op:'wait_ready'}]}]);
    assert.equal(saved.data?.[0].count,3,JSON.stringify(saved));assert.ok(performance.now()-slow<3000,`each: ${performance.now()-slow}`);
    const gone=await inner([{op:'type',target:'#k',value:'Segreto1'},'click #c','click #n','expect h1 := Nuovo','errors']);assert.equal(gone.data?.[0].errors.length,1,JSON.stringify(gone));assert.doesNotMatch(JSON.stringify(gone),/Segreto1/);
    assert.deepEqual((await go(['errors'],{url:origin+'/pic-late.svg'})).data?.[0].errors,['500 GET /pic-late.svg']);
    console.log('[PASS] credenziali nascoste dove la pagina le scrive, risposte senza corpo');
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
