// Runs in the selected browser document. No caller-supplied JavaScript is executed.
// Locator/handle evaluation passes its nodes first and the options second.
export function readCortexPage(options,nodeOptions) {
  if(nodeOptions)options={...nodeOptions,nodes:[].concat(options)};
  const {mode='controls',query='',limit=20,offset=0,tableOffset=0,scope,items,fields=[],prefix,maxChars=8000,nodes=[],action,hint='',rowHint='',withinRow,expectedScopeRef,expectTotal,near,readyCheck=false,tellFull=false,attribute,texts:lines=[]}=options;
  const key=Symbol.for('cortex.refs');
  // A presence probe assigns no refs: it must not fix the prefix of the others.
  if(mode!=='visible'&&!document[key]) Object.defineProperty(document,key,{value:{prefix,next:0,nodes:new WeakMap(),refs:new Map()}});
  const registry=document[key];
  const visibility=new WeakMap(),texts=new WeakMap();
  // On a document, .host would be a form or an image with that name.
  const hostOf=e=>{const root=e.getRootNode();return root instanceof ShadowRoot?root.host:undefined;};
  // What the browser draws inside a node: shadow content and slotted nodes too.
  const drawn=e=>{const assigned=e.matches('slot')?e.assignedNodes():[];return assigned.length?assigned:(e.shadowRoot??e).childNodes;};
  const visible=e=>{
    if(!e)return false;
    if(!visibility.has(e)) {
      let value=false;
      if(e.getClientRects().length){const style=getComputedStyle(e);value=style.visibility!=='hidden'&&style.display!=='none';}
      // Without a box of its own, an element is as visible as its content.
      else if(getComputedStyle(e).display==='contents')value=[...drawn(e)].some(node=>{
        if(node.nodeType===1)return visible(node);
        if(node.nodeType!==3||!node.data.trim()||getComputedStyle(e).visibility==='hidden')return false;
        const range=document.createRange();range.selectNodeContents(node);return range.getClientRects().length>0;
      });
      // The options of a closed list have no box of their own.
      if(e.matches('option'))value=!e.hidden&&visible(e.closest('select'));
      visibility.set(e,value);
    }
    return visibility.get(e);
  };
  const up=e=>e.assignedSlot??e.parentElement??hostOf(e);
  // Boxes also exist inside closed panels: groups (of which only the summary is
  // shown), content the browser skips, areas collapsed to nothing. An area cuts
  // what is placed out of the flow only if it is itself placed.
  const covered=new WeakMap();
  const unfolded=(node,place='static')=>{
    const known=covered.get(node)??{};if(place in known)return known[place];
    let next=place,open=true;
    if(node.nodeType===1) {
      const {display,position,overflowX,overflowY,contentVisibility}=getComputedStyle(node),boxed=node instanceof HTMLElement&&!['inline','contents'].includes(display);
      if(boxed&&contentVisibility==='hidden')open=false;
      if(boxed&&!node.matches('html,body')&&(overflowY!=='visible'&&!node.clientHeight||overflowX!=='visible'&&!node.clientWidth)&&(place==='static'||place==='absolute'&&position!=='static')&&(node.shadowRoot||node.textContent.trim()))open=false;
      next=place==='fixed'?place:position==='fixed'||position==='absolute'?position:place==='absolute'&&position==='static'?place:'static';
    }
    const e=up(node);
    if(open&&e)open=!(e.matches('details:not([open])')&&e.querySelector(':scope > summary')!==node)&&unfolded(e,next);
    covered.set(node,{...known,[place]:open});
    return open;
  };
  const seen=e=>visible(e)&&unfolded(e);
  if(mode==='visible')return nodes.some(seen);
  // Open shadow roots too: what is typed there can also be shown elsewhere.
  const inputs=[],places=[document];
  for(let place;(place=places.pop());) {
    inputs.push(...place.querySelectorAll('input,textarea'));
    for(const e of place.querySelectorAll('*'))if(e.shadowRoot)places.push(e.shadowRoot);
  }
  const normalized=v=>String(v??'').replace(/\s+/g,' ').trim();
  const credentials=inputs.filter(e=>!['submit','button','reset','image','radio','checkbox'].includes(e.type)).filter(e=>e.type==='password'||[e.name,e.id].some(name=>/password|token|secret|api.?key/i.test(name)||/cookie|session/i.test(name)&&!/(mail|user|user.?name|login|phone)\]?$/i.test(name))).filter(e=>e.value.trim().length>(e.type==='password'||/password|token|secret|api.?key/i.test(`${e.name} ${e.id}`)?0:3))
    // Longest first: a shorter one can be the beginning of another.
    .sort((a,b)=>b.value.trim().length-a.value.trim().length);
  const weak=new Set(credentials.filter(e=>e.type!=='password'&&!/password|token|secret|api.?key/i.test(`${e.name} ${e.id}`)));
  const secrets=credentials
    // Styles can change the case and the spaces of what the page shows. A short
    // value that is not a password would then hide parts of ordinary words. A
    // very long one does not fit in an expression.
    .map(e=>{
      const {type,value}=e;
      if(value.length>10000)return normalized(value);
      const own=value.trim().replace(/[.*+?^${}()|[\]\\]/g,'\\$&').replace(/\s+/g,'\\s+');
      // What only its name makes a credential, and weakly, hides whole words.
      const word=(weak.has(e)||type!=='password'&&value.trim().length<4)&&/^(\p{L}+|\p{N}+)$/u.test(value.trim());
      return new RegExp(word?`(?<![\\p{L}\\p{N}])${own}(?![\\p{L}\\p{N}])`:own,(type==='password'||type!=='hidden'&&value.trim().length>5)&&!/^\p{L}{1,10}$/u.test(value.trim())?'giu':'gu');
    });
  const cleaned=(v,hidden=secrets)=>{let text=normalized(v);for(const secret of hidden)text=text.split(secret).join('\x01');return text.split('\x01').join('[redacted]');};
  if(mode==='redact') {
    // A very short one, like a digit of a code, is hidden only as a whole part.
    const long=secrets.filter((_,i)=>credentials[i].value.trim().length>3),brief=new Set(credentials.map(({value})=>value.trim()).filter(value=>value.length<4));
    return lines.map(line=>{
      const plain=line.split('/').map(part=>{try{return decodeURIComponent(part);}catch{return part;}}).join('/');
      const safe=cleaned(plain.split('/').map(part=>brief.has(part)?'[redacted]':part).join('/'),long);
      return safe===normalized(plain)?line:safe;
    });
  }
  // The address of a link is used as it is: ordinary words stay.
  const rare=credentials.filter(e=>e.value.trim().length>1&&!(weak.has(e)&&/^\s*\p{L}{1,10}\s*$/u.test(e.value))).map(({value})=>value.trim());
  const hidePath=path=>{
    const parts=path.split('/'),values=rare;
    // By parts, but a value can contain the separator too.
    const plain=parts.map(part=>{try{return decodeURIComponent(part);}catch{return part;}}),whole=plain.join('/'),hidden=new Set();
    for(const value of values)for(let at=whole.indexOf(value);at>=0;at=whole.indexOf(value,at+1)) {
      let start=0;for(const [i,part] of plain.entries()){if(start<at+value.length&&start+part.length>at)hidden.add(i);start+=part.length+1;}
    }
    return parts.map((part,i)=>hidden.has(i)?'[redacted]':part.replace(/;([^;=]*(?:sess|sid|token|secret|passw|auth|key)[^;=]*)=[^;]*/gi,';$1=[redacted]')).join('/');
  };
  const addressOf=url=>url.origin+hidePath(url.pathname);
  if(mode==='attribute') {
    const value=nodes[0]?.getAttribute(attribute),address=/^(href|src|srcset|action|formaction|poster|data|cite|ping|xlink:href)$/i.test(attribute);
    return {text:value==null?[]:[cleaned(address?value.replace(/[^\s,?#]+/g,hidePath):value)],labels:[]};
  }
  // The mark tells the caller that the end is missing; it never reaches the answer.
  const short=(value,max)=>value.length>max?value.slice(0,max)+'\x02':value;
  const clip=(v,max=105)=>short(cleaned(v),max);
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
      try{const url=new URL(e.getAttribute('href'),document.baseURI);if(['http:','https:'].includes(url.protocol))href=addressOf(url).slice(0,180);}catch{/* no raw URL */}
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
    const host=e=>e.parentElement??hostOf(e);
    for(let e=host(nodes[0]);e;e=host(e))if(e.matches('tr,[role="row"]')&&matches(e))return true;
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
  if(!root&&mode!=='text')return {controls:[],...(mode==='actions'?{}:{tables:[]}),alerts:[],moreControls:false};
  if(readyCheck&&globalThis.jQuery?.active>0)return {cortexWaiting:true,waiting:'jquery'};
  // Chosen elements wait for the areas around and inside them, wherever they are.
  // With none left, a reload in progress anywhere may bring them back.
  const busy=[];
  if(readyCheck&&mode==='text') {
    const roots=nodes.some(seen)?[...nodes]:[document];
    for(const node of nodes)for(let e=node;e;e=up(e))if(e.matches('[aria-busy="true"]'))busy.push(e);
    for(let from;(from=roots.pop());) {
      busy.push(...from.querySelectorAll('[aria-busy="true"]'));
      for(const e of [from,...from.querySelectorAll('*')])if(e.shadowRoot)roots.push(e.shadowRoot);
    }
  }
  const areas=mode==='text'?busy:[root,...root.querySelectorAll('[aria-busy="true"]')];
  if(readyCheck&&areas.some(e=>e.matches('[aria-busy="true"]')&&visible(e)))return {cortexWaiting:true,waiting:'aria-busy'};
  const includingRoot=selector=>[...(root?.matches(selector)?[root]:[]),...root.querySelectorAll(selector)];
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
  // The label of a cell, or of what is inside it, is in the one before.
  const labelOf=e=>{
    const cell=e.closest?.('td,th,dd,[role="cell"],[role="gridcell"]');
    if(cell?.matches('dd')) {
      let term=cell.previousElementSibling;while(term?.matches('dd'))term=term.previousElementSibling;
      const label=term?.matches('dt')?text(term):'';return /[:=]$/.test(label)?label:'';
    }
    for(let before=cell?.previousElementSibling,gap=false,sign='';before;before=before.previousElementSibling){
      const label=text(before)+sign;
      // The separator can have a cell of its own.
      if(/^[:=]$/.test(label)&&!sign){sign=label;continue;}
      // The next label is not the value of this one.
      if(label&&!gap&&/^[:=]\s*\S/.test(text(cell)))return label;
      if(label)return /[:=]$/.test(label)&&!(gap?/:$/:/^\p{L}[\p{L} ._-]*:$/u).test(text(cell))?label:'';
      gap=true;
    }
    return '';
  };
  const labels=new Map();
  const fieldValues=e=>{
    const row=Object.create(null),truncated=[],own={};labels.set(row,own);
    for(const field of fields){
      const nodes=field.selector&&field.selector!==':scope'?[...e.querySelectorAll(field.selector)].filter(visible):[e];
      if(nodes.length>1)throw new Error('CortexFieldAmbiguous');
      const node=nodes[0];let value=null;
      if(node&&!node.matches('input,textarea,select')){
        if(!field.attribute||field.attribute==='text'){value=node.matches('option')?cleaned(node.label):text(node);}
        else if(field.attribute==='name')value=cleaned(name(node));
        else if(field.attribute==='href'){
          const raw=node.getAttribute('href');
          if(raw){try{const url=new URL(raw,document.baseURI);if(['https:','http:'].includes(url.protocol))value=addressOf(url);}catch{/* no raw URLs */}}
        }else value=cleaned(node.getAttribute(field.attribute));
      }else if(node&&field.attribute==='checked'&&['checkbox','radio'].includes(node.type))value=node.checked;
      // These can repeat the text of the cell.
      if(typeof value==='string'&&[undefined,'','text','name','title','aria-label'].includes(field.attribute)){const label=labelOf(node);if(label)own[field.name]=label;}
      if(typeof value==='string'&&value.length>(field.maxLength||300)){value=value.slice(0,field.maxLength||300);truncated.push(field.name);}
      row[field.name]=value;
    }
    if(truncated.length)row.truncatedFields=truncated;
    return row;
  };
  if(mode==='text'){
    // Text as the browser shows it: shadow content and slotted nodes included,
    // words and amounts split by inline tags in one piece.
    const cased=(node,previous)=>{
      const how=getComputedStyle(node.parentElement??hostOf(node)).textTransform;
      const change=text=>how==='uppercase'?text.toUpperCase():how==='lowercase'?text.toLowerCase()
        // An inline tag can split a word: look at the character before it.
        :how==='capitalize'?(previous+text).replace(/(?<![\p{L}\p{N}'’])\p{L}/gu,(letter,at)=>at<previous.length?letter:letter.toUpperCase()).slice(previous.length):text;
      // Secrets are found as they were typed, before the change.
      return change(secrets.reduce((text,secret)=>text.split(secret).join('\x01'),node.data));
    };
    // With rows, only their place is noted: each one is a line of its own.
    const collect=(node,parts,rows)=>{
      if(node.nodeType===3) {
        if(!node.data.trim())parts.push(' ');
        else if(visible(node.parentElement??hostOf(node))&&unfolded(node)) {
          const range=document.createRange();range.selectNodeContents(node);
          const boxes=range.getClientRects(),first=boxes[0],last=parts.last;
          if(!first)return;
          // Boxes inside a line are one word only when they touch. A plain tag
          // can also end a line inside a word, a box of its own cannot.
          // Right to left, the next box is on the left.
          if(parts.loose&&last&&(first.left-last.right>1||first.top<last.bottom&&last.top<first.bottom&&last.left-first.right>1||parts.loose>1&&(first.left<last.left&&first.right>last.left+1||first.top>=last.bottom)))parts.push(' ');
          parts.push(cased(node,parts.at(-1)?.slice(-1)??''));parts.last=boxes[boxes.length-1];parts.loose=0;
        }
        return;
      }
      if(node.nodeType!==1||node.matches('script,style'))return;
      // A field is not text, but what surrounds it is not one word.
      if(node.matches('input,textarea,select')){if(visible(node))parts.push(' ');return;}
      if(rows?.has(node)){parts.push('\0');parts.met.push(node);parts.last=undefined;return;}
      const {display}=getComputedStyle(node);
      if(display==='none')return;
      const inside=display.startsWith('inline-'),apart=node.matches('br')||!inside&&!['inline','contents'].includes(display);
      if(apart)parts.push(' ');
      parts.loose=Math.max(parts.loose||0,inside?2:1);
      for(const child of drawn(node))collect(child,parts,rows);
      parts.loose=Math.max(parts.loose||0,inside?2:1);
      if(apart)parts.push(' ');
    };
    const shown=e=>{const parts=[];if(visible(e))collect(e,parts);return cleaned(parts.join(''));};
    // The nodes come from the locator: the whole document, not only main.
    const tables='table,[role="grid"],[role="treegrid"],[role="table"]';
    // The given elements of e, with the text outside them in its place.
    const around=(e,elements)=>{
      const parts=[],pieces=[],places=new Set(elements);parts.met=[];
      for(const child of drawn(e))collect(child,parts,places);
      for(const [i,part] of parts.join('').split('\0').entries()) {
        const outside=cleaned(part);if(outside)pieces.push({outside});
        if(parts.met[i])pieces.push(parts.met[i]);
      }
      return pieces;
    };
    // Columns covered by a cell that spans rows or columns stay empty.
    const gaps=new Map(),measured=new Set();
    const measure=table=>{
      measured.add(table);
      if(!table.querySelector('[rowspan],[colspan]'))return;
      for(const section of [table.tHead,...table.tBodies,table.tFoot])if(section) {
        const busyUntil=[];
        // Hidden rows take no part in the layout: a cell spans the next ones.
        for(const [index,row] of [...section.rows].filter(row=>getComputedStyle(row).display!=='none').entries()) {
          let column=0,last=-1;
          for(const cell of row.cells)if(getComputedStyle(cell).display!=='none') {
            while(busyUntil[column]>index)column++;
            gaps.set(cell,column-last-1);
            const until=cell.rowSpan?index+cell.rowSpan:Infinity;last=column;
            for(let i=0;i<cell.colSpan;i++)busyUntil[column++]=until;
          }
        }
      }
    };
    const rowText=(e,cells)=>{
      const table=e.closest('table');if(table&&!measured.has(table))measure(table);
      return around(e,cells).map(piece=>piece.outside??'\t'.repeat(gaps.get(piece)??0)+shown(piece)).join('\t');
    };
    // A row nested in another one is already part of its text. What is outside
    // the rows, such as a caption or "no results", makes lines in its place.
    const rowsOf=e=>{
      const rows=[...e.querySelectorAll('tr,[role="row"]')].filter(row=>{const outer=row.parentElement?.closest('tr,[role="row"]');return seen(row)&&!(outer&&outer!==e&&e.contains(outer));});
      return around(e,rows);
    };
    // The row of an outer table already has the text of the tables inside it.
    const outermost=e=>{const row=e.matches(tables)&&e.parentElement?.closest('tr,[role="row"]');return !row||!nodes.some(other=>other!==e&&other.matches?.(tables)&&other.contains(row)&&seen(other));};
    const all=[...new Set(nodes.filter(seen).filter(outermost).flatMap(e=>e.matches(`${tables},thead,tbody,tfoot,[role="rowgroup"]`)
      ?rowsOf(e):[e]))];
    if(all.some(e=>e.matches?.('input,textarea,select')))throw new Error('CortexReadField');
    const lines=[],before=[],cut=[];let used=0,clipped=false,full=false;
    for(const e of all.slice(offset,offset+limit)){
      const cells=e.outside===undefined&&e.matches('tr,[role="row"]')?[...e.querySelectorAll('td,th,[role="cell"],[role="gridcell"],[role="columnheader"],[role="rowheader"]')].filter(c=>c.closest('tr,[role="row"]')===e&&(c.getClientRects().length||visible(c)||getComputedStyle(c).display==='contents')):[];
      let line=e.outside!==undefined?e.outside:cells.length?rowText(e,cells):e.matches('option')?cleaned(e.label):shown(e);
      const most=lines.length?2000:Math.min(2000,maxChars);
      if(line.length>most){line=line.slice(0,most);clipped=true;full||=most<2000;}
      if(used+line.length>maxChars){full=true;break;}
      cut.push(line.length===most);lines.push(line);before.push(labelOf(e));used+=line.length;
    }
    const next=offset+lines.length;
    return {text:lines,labels:before,cut,full,total:all.length,present:nodes.some(seen),...(next<all.length?{nextOffset:next}:{}),...(clipped?{truncated:true}:{}),incomplete:clipped||next<all.length};
  }
  if(mode==='extract'||mode==='refs'){
    const all=(items===':scope'?[root]:[...root.querySelectorAll(items||'tbody tr')]).filter(visible);
    // The count guard and field projection share this synchronous DOM read.
    if(mode==='extract'&&expectTotal!==undefined&&all.length!==expectTotal)return {cortexWaiting:true,total:all.length};
    const records=[];let used=0,full=false;
    for(const node of all.slice(offset,offset+limit)){
      const values=fieldValues(node),row={...(mode==='refs'?{ref:ref(node)}:{}),...values};labels.set(row,labels.get(values));
      const size=JSON.stringify(row).length;
      if(used+size>maxChars){
        if(!records.length)throw new Error('CortexRecordTooLarge');
        // refs selects records to act on: a silently shorter group would let
        // later steps confirm an incomplete operation.
        if(mode==='refs')throw new Error(`CortexGroupTooLarge:${records.length}`);
        full=true;break;
      }
      records.push(row);used+=size;
    }
    const nextOffset=offset+records.length;
    return {records,labels:records.map(row=>labels.get(row)),...(tellFull?{full}:{}),total:all.length,offset,...(nextOffset<all.length?{nextOffset}:{}),incomplete:nextOffset<all.length||records.some(r=>r.truncatedFields)};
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
        label=short(fullName,85);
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
