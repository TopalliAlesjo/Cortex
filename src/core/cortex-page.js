// Runs in the selected browser document. No caller-supplied JavaScript is executed.
// Locator/handle evaluation passes its nodes first and the options second.
export function readCortexPage(options,nodeOptions) {
  if(nodeOptions)options={...nodeOptions,nodes:[].concat(options)};
  const {mode='controls',query='',limit=20,offset=0,tableOffset=0,scope,items,fields=[],prefix,maxChars=8000,nodes=[],action,hint='',rowHint='',withinRow,expectedScopeRef,expectTotal,near,readyCheck=false}=options;
  const key=Symbol.for('cortex.refs');
  if(!document[key]) Object.defineProperty(document,key,{value:{prefix,next:0,nodes:new WeakMap(),refs:new Map()}});
  const registry=document[key];
  const visibility=new WeakMap(),texts=new WeakMap();
  const visible=e=>{
    if(!e)return false;
    if(!visibility.has(e)) {
      let value=false;
      if(e.getClientRects().length){const style=getComputedStyle(e);value=style.visibility!=='hidden'&&style.display!=='none';}
      // The options of a closed list have no box of their own.
      if(e.matches('option'))value=!e.hidden&&visible(e.closest('select'));
      visibility.set(e,value);
    }
    return visibility.get(e);
  };
  const secrets=[...document.querySelectorAll('input,textarea')].filter(e=>e.type==='password'||/password|token|secret|cookie|session|api.?key/i.test(`${e.name} ${e.id}`)).map(e=>e.value).filter(Boolean);
  const normalized=v=>String(v??'').replace(/\s+/g,' ').trim();
  const cleaned=v=>{let text=normalized(v);for(const secret of secrets)text=text.split(secret).join('[redacted]');return text;};
  const clip=(v,max=105)=>cleaned(v).slice(0,max);
  const text=e=>{
    if(!e||!visible(e)||e.matches('input,textarea,select,script,style'))return '';
    if(texts.has(e))return texts.get(e);
    const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
    const parts=[];let node;
    while((node=walker.nextNode()))if(!node.parentElement.closest('input,textarea,select,script,style')&&visible(node.parentElement))parts.push(node.textContent);
    const value=cleaned(parts.join(' '));texts.set(e,value);return value;
  };
  // One visible-text criterion for row search, recovery and actions. The usual
  // reading separates text nodes; the second rejoins words split by inline tags.
  const rowIncludes=(row,needle)=>{
    if(!row)return false;
    if(text(row).toLowerCase().includes(needle))return true;
    if(!normalized(row.textContent).toLowerCase().includes(needle))return false;
    const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
    let joined='',previous,node;
    while((node=walker.nextNode())){
      const parent=node.parentElement;
      if(parent.closest('input,textarea,select,script,style')||!visible(parent))continue;
      let block=parent;while(block!==row&&getComputedStyle(block).display==='inline')block=block.parentElement;
      joined+=(previous&&previous!==block?' ':'')+node.textContent;previous=block;
    }
    return cleaned(joined).toLowerCase().includes(needle);
  };
  const labelText=label=>{
    if(!label?.querySelector('select,textarea'))return label?.textContent;
    const walker=document.createTreeWalker(label,NodeFilter.SHOW_TEXT),parts=[];
    while(walker.nextNode())if(!walker.currentNode.parentElement.closest('select,textarea'))parts.push(walker.currentNode.data);
    return parts.join('').trim();
  };
  const name=e=>e.getAttribute('aria-label')||e.getAttribute('aria-labelledby')?.split(/\s+/).map(id=>document.getElementById(id)?.textContent||'').join(' ')||labelText(e.labels?.[0])||e.getAttribute('placeholder')||e.getAttribute('title')||e.getAttribute('data-original-title')||e.getAttribute('data-bs-original-title')||(e.matches('input[type="submit"],input[type="reset"],input[type="button"]')?e.getAttribute('value'):null)||(e.matches('input,textarea')?e.name||e.id:text(e)||e.querySelector('img[alt],img[title]')?.getAttribute('alt')||e.querySelector('img[title]')?.title);
  const ref=e=>{
    let id=registry.nodes.get(e);
    if(!id||registry.refs.get(id)?.deref()!==e){id=`${registry.prefix}-e${++registry.next}`;registry.nodes.set(e,id);registry.refs.set(id,new WeakRef(e));}
    if(e.getAttribute('data-cortex-ref')!==id)e.setAttribute('data-cortex-ref',id);
    // Bound the session's ephemeral registry, never retain old DOM nodes strongly.
    while(registry.refs.size>5000)registry.refs.delete(registry.refs.keys().next().value);
    return id;
  };
  const describe=(e,context=false,label=clip(name(e),85))=>{
    const role=e.getAttribute('role')||(e.tagName==='INPUT'?e.type||'input':e.tagName.toLowerCase());
    const implicit=e.matches('a[href]')?'link':e.matches('textarea,input[type="text"],input:not([type]),input[type="email"],input[type="url"],input[type="tel"]')?'textbox':e.matches('input[type="search"]')?'searchbox':e.matches('select')?(e.multiple||e.size>1?'listbox':'combobox'):e.matches('button,input[type="submit"],input[type="button"],input[type="reset"]')?'button':null;
    const ariaRole=e.getAttribute('role')||implicit;
    const states={};
    for(const state of ['expanded','selected','checked','required']){
      const value=e.getAttribute(`aria-${state}`);
      if(value!==null)states[state]=value==='true'?true:value==='false'?false:clip(value,12);
    }
    if(e.matches('input[type=checkbox],input[type=radio]'))states.checked=e.checked;
    if(e.matches('summary'))states.expanded=e.parentElement?.open===true;
    let href;
    if(context&&e.matches('a[href]')){
      try{const url=new URL(e.getAttribute('href'),document.baseURI);if(['http:','https:'].includes(url.protocol))href=clip(`${url.origin}${url.pathname}`,180);}catch{/* no raw URL */}
    }
    const row=context?clip(text(e.closest('tr,[role="row"]')),120):'';
    return {ref:ref(e),role,...(ariaRole&&ariaRole!==role?{ariaRole}:{}),name:label,...states,...(href?{href}:{}),...(row?{row}:{}),...(e.disabled?{disabled:true}:{})};
  };
  // Internal projection: only exact matched nodes supplied by the server, max 5.
  if(mode==='candidates')return {candidates:nodes.slice(0,5).filter(visible).map(e=>describe(e,true))};
  if(mode==='rows'||mode==='inRow'){
    const needle=cleaned(withinRow).toLowerCase();
    // In nested tables the innermost matching row identifies the record. An
    // outer layout row also contains the text and actions of its siblings.
    const matches=row=>rowIncludes(row,needle)&&![...row.querySelectorAll('tr,[role="row"]')].some(inner=>rowIncludes(inner,needle));
    if(mode==='rows')return nodes.filter(row=>{
      if(matches(row))return true;
      // A cloned row can carry the marker of another record: never select it.
      const id=row.getAttribute('data-cortex-ref');
      if(id&&registry.nodes.get(row)!==id)row.removeAttribute('data-cortex-ref');
      return false;
    }).map(ref);
    // Playwright rows also contain controls rendered in open shadow roots.
    const up=e=>e.parentElement??e.getRootNode().host;
    for(let e=up(nodes[0]);e;e=up(e))if(e.matches('tr,[role="row"]')&&matches(e))return true;
    return false;
  }
  let root;
  if(scope){const matches=document.querySelectorAll(scope);if(!matches.length)throw new Error('CortexScopeMissing');if(matches.length!==1)throw new Error(`CortexScopeAmbiguous:${matches.length}`);root=matches[0];}
  else {
    // With stacked dialogs only the one on top can be used. A chat or a cookie
    // notice beside a modal window does not take its place.
    const dialogs=[...document.querySelectorAll('[role="dialog"],dialog[open],.modal.show,.modal.in')].filter(visible);
    const modal=dialog=>dialog.matches('.modal,[aria-modal="true"],:modal');
    const reached=dialogs.filter(dialog=>{const box=dialog.getBoundingClientRect();return dialog.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2));});
    root=reached.findLast(modal)||reached.at(-1)||dialogs.at(-1)||document.querySelector('main')||document.body;
  }
  if(expectedScopeRef&&(!root?.isConnected||registry.refs.get(expectedScopeRef)?.deref()!==root))throw new Error('CortexScopeStale');
  if(!root)return {controls:[],...(mode==='actions'?{}:{tables:[]}),alerts:[],moreControls:false};
  if(readyCheck&&globalThis.jQuery?.active>0)return {cortexWaiting:true,waiting:'jquery'};
  if(readyCheck&&[root,...root.querySelectorAll('[aria-busy="true"]')].some(e=>e.matches('[aria-busy="true"]')&&visible(e)))return {cortexWaiting:true,waiting:'aria-busy'};
  const includingRoot=selector=>[...(root.matches(selector)?[root]:[]),...root.querySelectorAll(selector)];
  // Widgets of custom menus and lists. An item that only wraps a link or a
  // button is already represented by it.
  const widgets='[role="link"],[role="menuitem"],[role="menuitemcheckbox"],[role="menuitemradio"],[role="option"],[role="switch"],[role="radio"],[role="treeitem"],[contenteditable="true"]';
  const native='button,input:not([type="hidden"]),textarea,select,a[href],summary,[role="button"]';
  const wrapper=e=>!e.matches(native)&&e.matches(widgets)&&e.querySelector(native)!==null;
  if(mode==='recovery') {
    const selector=action==='upload'?'input[type="file"]':['fill','type'].includes(action)?'input:not([type="hidden"]):not([type="checkbox"]):not([type="radio"]):not([type="submit"]):not([type="button"]),textarea,[contenteditable="true"]':action==='select'?'select':['check','uncheck'].includes(action)?'input[type="checkbox"],input[type="radio"],[role="checkbox"],[role="switch"],[role="radio"]':'button,input[type="submit"],a[href],summary,[role="button"],[role="tab"],'+widgets;
    const all=includingRoot(selector).filter(e=>(visible(e)||action==='upload')&&!e.disabled&&!e.readOnly&&!wrapper(e));
    if(near!==undefined){
      // A wrong selector usually shares a word with the real control. Without
      // any shared word return nothing rather than unrelated controls.
      const words=[...new Set(near.replace(/^\w+:/,'').replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().split(/[^\p{L}\p{N}]+/u))]
        .filter(word=>word.length>2&&!['button','input','link','type','submit','text','div','span','nth','child','textbox'].includes(word));
      // Another record must never be offered in place of the requested row.
      const rowText=withinRow===undefined?null:cleaned(withinRow).toLowerCase();
      const scored=all.filter(e=>rowText===null||rowIncludes(e.closest('tr,[role="row"]'),rowText)).map(e=>{
        const hay=[cleaned(name(e)),e.id,e.name,e.className,e.getAttribute('data-testid')].join(' ').toLowerCase();
        return {e,score:words.filter(word=>hay.includes(word)).length};
      }).filter(item=>item.score).sort((a,b)=>b.score-a.score);
      return {controls:scored.slice(0,limit).map(({e})=>{const {href,...control}=describe(e,true);return control;})};
    }
    const rowNeedle=cleaned(withinRow??rowHint).toLowerCase();
    const matchesRow=e=>rowIncludes(e.closest('tr,[role="row"]'),rowNeedle);
    // The explicit row outranks a remembered label: another record retaining
    // that old label must not suppress renamed controls in the requested row.
    const eligible=withinRow!==undefined?all.filter(matchesRow):all;
    const exact=hint?eligible.filter(e=>cleaned(name(e))===hint):[];
    const pool=exact.length?exact:eligible;
    const rowMatches=withinRow===undefined&&rowHint?pool.filter(matchesRow):[];
    // Explicit row constraints never widen to other records. A remembered row
    // is only a ranking hint: changing text must not hide all alternatives.
    const candidates=rowMatches.length?rowMatches:pool;
    return {controls:candidates.slice(0,5).map(e=>describe(e,true))};
  }
  const match=v=>!query||cleaned(v).toLowerCase().includes(query.toLowerCase());
  const matchRow=row=>rowIncludes(row,query.toLowerCase());
  const fieldValues=e=>{
    const row=Object.create(null),truncated=[];
    for(const field of fields){
      const nodes=field.selector&&field.selector!==':scope'?[...e.querySelectorAll(field.selector)].filter(visible):[e];
      if(nodes.length>1)throw new Error('CortexFieldAmbiguous');
      const node=nodes[0];let value=null;
      if(node&&!node.matches('input,textarea,select')){
        if(!field.attribute||field.attribute==='text')value=node.matches('option')?cleaned(node.label):text(node);
        else if(field.attribute==='name')value=cleaned(name(node));
        else if(field.attribute==='href'){
          const raw=node.getAttribute('href');
          if(raw){try{const url=new URL(raw,document.baseURI);if(['https:','http:'].includes(url.protocol))value=`${url.origin}${url.pathname}`;}catch{/* no raw URLs */}}
        }else value=cleaned(node.getAttribute(field.attribute));
      }else if(node&&field.attribute==='checked'&&['checkbox','radio'].includes(node.type))value=node.checked;
      if(typeof value==='string'&&value.length>(field.maxLength||300)){value=value.slice(0,field.maxLength||300);truncated.push(field.name);}
      row[field.name]=value;
    }
    if(truncated.length)row.truncatedFields=truncated;
    return row;
  };
  if(mode==='extract'||mode==='refs'){
    const all=(items===':scope'?[root]:[...root.querySelectorAll(items||'tbody tr')]).filter(visible);
    // The count guard and field projection share this synchronous DOM read.
    if(mode==='extract'&&expectTotal!==undefined&&all.length!==expectTotal)return {cortexWaiting:true,total:all.length};
    const records=[];let used=0;
    for(const node of all.slice(offset,offset+limit)){
      const row={...(mode==='refs'?{ref:ref(node)}:{}),...fieldValues(node)};
      const size=JSON.stringify(row).length;
      if(used+size>maxChars){
        if(!records.length)throw new Error('CortexRecordTooLarge');
        // refs selects records to act on: a silently shorter group would let
        // later steps confirm an incomplete operation.
        if(mode==='refs')throw new Error(`CortexGroupTooLarge:${records.length}`);
        break;
      }
      records.push(row);used+=size;
    }
    const nextOffset=offset+records.length;
    return {records,total:all.length,offset,...(nextOffset<all.length?{nextOffset}:{}),incomplete:nextOffset<all.length||records.some(r=>r.truncatedFields)};
  }
  const controls=[];let moreControls=false;
  if(mode==='controls'||mode==='actions'){
    let skipped=0;
    const selector=`${native},[role="combobox"],[role="tab"],[role="checkbox"],${widgets}`;
    // Actions already reach open shadow roots: list their controls as well.
    const found=includingRoot(selector),hosts=[root];
    for(let host;(host=hosts.pop());)for(const e of [host,...host.querySelectorAll('*')])if(e.shadowRoot){found.push(...e.shadowRoot.querySelectorAll(selector));hosts.push(...e.shadowRoot.children);}
    for(const e of found){
      if(!visible(e)||wrapper(e))continue;
      let label;
      if(query){
        const fullName=cleaned(name(e));
        if(!match(fullName)&&!matchRow(e.closest('tr,[role="row"]')))continue;
        label=fullName.slice(0,85);
      }
      if(skipped++<offset)continue;
      if(controls.length===limit){moreControls=true;break;}
      controls.push(describe(e,Boolean(query),label));
    }
  }
  const tables=[];let moreTables=false,skipped=0;
  for(const table of mode==='actions'?[]:includingRoot('table,[role="grid"],[role="table"]')){
    if(!visible(table))continue;
    // Without a filter, only the tables on this page need row counts or titles.
    if(!query){
      if(skipped++<tableOffset)continue;
      if(tables.length===3){moreTables=true;break;}
    }
    const section=table.closest('[role="tabpanel"],section,article,details');
    const title=table.getAttribute('aria-label')||table.querySelector('caption')?.textContent||document.getElementById(section?.getAttribute('aria-labelledby'))?.textContent||section?.querySelector('h1,h2,h3,h4,summary')?.textContent;
    const rows=Array.from(table.querySelectorAll('tbody tr,[role="row"]')).filter(visible);
    const sectionMatch=Boolean(query&&title&&match(title));
    const matched=!query||sectionMatch?rows:rows.filter(matchRow);
    if(query){
      if(!sectionMatch&&!matched.length&&!match(text(table)))continue;
      if(skipped++<tableOffset)continue;
      if(tables.length===3){moreTables=true;break;}
    }
    const count=mode==='grid'?limit:3,selected=matched.slice(offset,offset+count);
    tables.push({columns:[...table.querySelectorAll('th,[role="columnheader"]')].slice(0,12).map(h=>clip(text(h),40)),domRows:rows.length,...(title?{title:clip(title)}:{}),matched:selected.map(r=>clip(text(r),150)),...(offset+selected.length<matched.length?{nextOffset:offset+selected.length}:{}),...(selected.some(r=>text(r).length>150)?{truncated:true}:{})});
  }
  // Menus usually live outside main: a search without results widens to the page.
  if(query&&!scope&&!controls.length&&!tables.length&&!offset&&!tableOffset&&root.matches('main'))return readCortexPage({...options,scope:'body'});
  const alerts=includingRoot('[role="alert"],.alert-danger,.alert-success,.toast,.errorSummary,.validation-summary-errors').filter(visible).slice(0,4).map(e=>clip(text(e),150));
  const heading=clip(text(root.querySelector('h1,h2')));
  return {...(heading?{heading}:{}),controls,...(mode==='actions'?{}:{tables}),...(alerts.length?{alerts}:{}),...(moreControls?{moreControls,nextOffset:offset+controls.length}:{}),...(moreTables?{moreTables:true,nextTableOffset:tableOffset+tables.length}:{})};
}
