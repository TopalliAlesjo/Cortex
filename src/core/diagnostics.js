/* global performance, document, navigator, innerWidth, innerHeight, NodeFilter, getComputedStyle */
// Only fixed categories and numeric metadata cross the event boundary.
export function pageHistory() {
  const recent=[],counts={},failed=[],checking=new Set();
  let sequence=0,failures=0,resources=0;
  return {
    get sequence(){return sequence;},
    recentIssue(since) {
      const current=recent.filter(event=>event.seq>since);
      const issue=current.findLast(event=>['http','network','pageerror','crash'].includes(event.kind))
        ??current.findLast(event=>event.kind==='console');
      return issue?.status??issue?.kind;
    },
    // Cumulative, so that eviction of recent events cannot hide an error.
    issues(since) {
      return Object.entries(counts).map(([kind,total])=>[kind,total-(since?.counts[kind]??0)]).filter(([,total])=>total>0);
    },
    // A point in time for issues and requests; without it, the whole page life.
    mark:()=>({counts:{...counts},sequence,failures,resources}),
    checked:()=>Promise.all([...checking]),
    requests(since) {
      const lines=failed.filter(entry=>entry.seq>(since?.sequence??0)).map(entry=>entry.line);
      return {lines,omitted:failures-(since?.failures??0)-lines.length};
    },
    // Console lines written by the browser for a failed request, not by the page.
    resourceLine(){resources++;},
    resourceLines:since=>resources-(since?.resources??0),
    add(kind,status,counted=true,request) {
      if(counted&&request){const head=status??'failed',entry={seq:sequence+1,line:`${head} ${request.short}`};
        failed.push(entry);failures++;if(failed.length>200)failed.shift();
        // The whole address only once it has been checked against its own page.
        if(checking.size<50){const task=request.checked().then(safe=>{if(safe)entry.line=`${head} ${safe}`;}).catch(()=>{}).finally(()=>checking.delete(task));checking.add(task);}
      }
      if(counted&&!['navigation','warning'].includes(kind)){const key=status?`${kind} ${status}`:kind;counts[key]=(counts[key]??0)+1;}
      recent.push({seq:++sequence,at:performance.now(),kind,...(status?{status}:{})});
      if(recent.length>20)recent.shift();
    },
    snapshot() {
      const now=performance.now();
      return {dropped:sequence-recent.length,recent:recent.map(({at,...event})=>({...event,ageMs:Math.round(now-at)}))};
    }
  };
}

// Keep at most one direct finding plus one contemporaneous signal. No page text.
export function compactDiagnosis(error,step,report,pending,issue) {
  const diagnosis={};
  if(Number.isInteger(error.lastStatus))return {responseStatus:error.lastStatus};
  const waiting=['scope','jquery','aria-busy','overlay','quiet','network','response'].includes(error.waiting);
  if(waiting)diagnosis.waiting=error.waiting;
  else if(report){
    if(report.state==='stale')diagnosis.target='stale';
    else if(report.matches!==1||step.op==='expect_count')diagnosis.matches=report.matches;
    else if(step.op==='expect_hidden')diagnosis.target=report.blockers?.includes('hidden')?'hidden':'visible';
    else if(['fill','type'].includes(step.op)&&report.readOnly)diagnosis.target='readOnly';
    else if(['fill','type'].includes(step.op)&&report.editable===false)diagnosis.target='notEditable';
    else if(step.op==='select'&&report.select===false)diagnosis.target='notSelect';
    else if(['expect_text','expect_value','expect_attribute','expect_checked'].includes(step.op))diagnosis.target='found';
    else {
      const pointer=['click','dblclick','rightclick','drag','expand','check','uncheck','hover'].includes(step.op);
      const blocker=report.blockers?.find(value=>['hidden','disabled','inert'].includes(value)||
        pointer&&['outsideViewport','pointerEventsNone','centerCovered'].includes(value));
      if(blocker)diagnosis.target=blocker;
    }
  }
  if(pending&&(!diagnosis.target||waiting)){
    if(diagnosis.waiting==='network')delete diagnosis.waiting;
    diagnosis.pendingFetchXHR=pending;
  }else if(issue&&!diagnosis.target)diagnosis.concurrent=issue;
  return Object.keys(diagnosis).length?diagnosis:undefined;
}

// Serialized by Playwright. No markup, field values, URLs or console messages.
export function documentReport(mode) {
  const report={};
  if(mode==='all'||mode==='performance'){
    const nav=performance.getEntriesByType('navigation')[0];
    const entries=performance.getEntriesByType('resource');
    const timing={ready:document.readyState,online:navigator.onLine,fonts:document.fonts.status,
      resources:entries.length,slowResources:0,maxResourceMs:0,transferBytes:0};
    for(const entry of entries){
      timing.transferBytes+=entry.transferSize;
      if(entry.duration>=1000)timing.slowResources++;
      timing.maxResourceMs=Math.max(timing.maxResourceMs,Math.round(entry.duration));
    }
    if(nav)for(const [key,value] of Object.entries({ttfbMs:nav.responseStart,domMs:nav.domContentLoadedEventEnd,loadMs:nav.loadEventEnd})){
      timing[key]=value>0?Math.round(value):null;
    }
    const paint=performance.getEntriesByName('first-contentful-paint','paint')[0];
    timing.fcpMs=paint?Math.round(paint.startTime):null;
    report.performance=timing;
  }
  if(mode==='all'||mode==='audit'){
    const root=document.documentElement;
    const layout={width:innerWidth,height:innerHeight,horizontalOverflowPx:Math.max(0,root.scrollWidth-root.clientWidth),
      brokenImages:0,busy:0,duplicateIds:0};
    const accessibility={missingLanguage:!root.lang,missingTitle:!document.title.trim(),
      imagesWithoutAlt:0,fieldsWithoutLabel:0,buttonsWithoutName:0,positiveTabIndex:0};
    const forms={invalid:0,required:0,disabled:0,ariaInvalid:0};
    const ids=new Set(),walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT);
    let node=root,scanned=0;
    while(node&&scanned<5000){
      scanned++;
      if(node.id){if(ids.has(node.id))layout.duplicateIds++;ids.add(node.id);}
      if(node.matches('[aria-busy="true"]'))layout.busy++;
      if(node.matches('img')){
        if(!node.hasAttribute('alt'))accessibility.imagesWithoutAlt++;
        if(node.currentSrc&&node.complete&&!node.naturalWidth)layout.brokenImages++;
      }
      if(node.tabIndex>0)accessibility.positiveTabIndex++;
      if(node.matches('[aria-invalid="true"]'))forms.ariaInvalid++;
      const field=node.matches('textarea,select,input:not([type=hidden]):not([type=submit]):not([type=reset]):not([type=button]):not([type=image])');
      const button=node.matches('button,[role=button]');
      if(field||button){
        const named=node.getAttribute('aria-label')?.trim()||node.getAttribute('aria-labelledby')?.trim()||node.getAttribute('title')?.trim();
        if(field){
          if(!named&&!node.labels?.length)accessibility.fieldsWithoutLabel++;
          if(node.matches(':invalid'))forms.invalid++;
          if(node.matches(':required'))forms.required++;
          if(node.matches(':disabled'))forms.disabled++;
        }
        if(button&&!named&&!node.textContent.trim()&&!node.querySelector('img[alt]:not([alt=""])'))accessibility.buttonsWithoutName++;
      }
      node=walker.nextNode();
    }
    report.audit={scanned,truncated:Boolean(node),layout,accessibility,forms};
  }
  return report;
}

// Serialized by Playwright. The same reading decides whether expand must click
// and whether it succeeded. panel: open, closed, empty (nothing to judge) or null.
export function expansionState(e) {
  const expanded=e.getAttribute('aria-expanded'),selected=e.getAttribute('aria-selected');
  const details=e.matches('summary')?e.parentElement?.open===true:null;
  const panels=(e.getAttribute('aria-controls')||'').split(/\s+/).filter(Boolean).map(id=>{
    const panel=document.getElementById(id);
    if(!panel?.checkVisibility({opacityProperty:true,visibilityProperty:true}))return 'closed';
    const {width,height}=panel.getBoundingClientRect();
    if(!width||!height) {
      // Collapsed content is clipped; overflowing content is still displayed.
      const overflows=panel.scrollHeight>panel.clientHeight||panel.scrollWidth>panel.clientWidth;
      if(!overflows&&!panel.textContent.trim())return 'empty';
      if(!overflows||getComputedStyle(panel).overflow!=='visible')return 'closed';
    }
    // A zero-size clipping ancestor hides it, unless positioning escapes the clip.
    let {position}=getComputedStyle(panel);
    for(let parent=panel.parentElement;parent&&parent!==document.body&&position!=='fixed';parent=parent.parentElement) {
      const style=getComputedStyle(parent);
      if(position==='absolute'&&style.position==='static')continue;
      const box=parent.getBoundingClientRect();
      if((!box.width||!box.height)&&style.display!=='contents'&&style.overflow!=='visible')return 'closed';
      position=style.position;
    }
    return 'open';
  });
  return {open:expanded==='true'||selected==='true'||details===true,
    explicit:expanded!==null||selected!==null||details!==null,
    panel:['open','empty','closed'].find(state=>panels.includes(state))??null};
}

// Serialized by Playwright. Only states in which every action must wait: false
// lets Playwright decide, for example on detached or off-screen elements.
export function obstructed(e,editing) {
  if(!e.isConnected)return false;
  if(e.matches(':disabled')||e.closest('[aria-disabled="true"],[inert]')||!e.getClientRects().length||getComputedStyle(e).visibility!=='visible')return true;
  if(editing)return e.readOnly===true;
  e.scrollIntoViewIfNeeded?.();
  // A link on two lines has the centre of its bounding box outside the text.
  const box=[...e.getClientRects()].find(rect=>rect.width*rect.height>1);
  if(!box)return true;
  const hit=e.getRootNode().elementFromPoint(box.x+box.width/2,box.y+box.height/2);
  if(!hit||hit.shadowRoot)return false;
  return ![e,e.closest('button,a,label,summary'),...(e.labels??[])].some(owner=>owner?.contains(hit));
}

export function targetReport(nodes,ref) {
  const matches=nodes.length;
  if(matches!==1)return {matches,state:matches?'ambiguous':ref?'stale':'missing'};
  const node=nodes[0];
  if(ref&&document[Symbol.for('cortex.refs')]?.refs.get(ref)?.deref()!==node)return {matches,state:'stale'};
  const rect=node.getBoundingClientRect(),style=getComputedStyle(node);
  const area=[...node.getClientRects()].find(part=>part.width*part.height>1)??rect;
  const left=Math.max(0,area.left),top=Math.max(0,area.top);
  const right=Math.min(innerWidth,area.right),bottom=Math.min(innerHeight,area.bottom);
  const inViewport=right>left&&bottom>top;
  const hit=inViewport?document.elementFromPoint((left+right)/2,(top+bottom)/2):null;
  const blockers=[];
  if(!rect.width||!rect.height||style.visibility!=='visible')blockers.push('hidden');
  else if(!inViewport)blockers.push('outsideViewport');
  if(node.matches(':disabled')||node.closest('[aria-disabled="true"]'))blockers.push('disabled');
  if(node.closest('[inert]'))blockers.push('inert');
  if(style.pointerEvents==='none')blockers.push('pointerEventsNone');
  if(hit&&!node.contains(hit)&&!hit.shadowRoot?.contains(node))blockers.push('centerCovered');
  return {matches,state:'found',blockers,focused:document.activeElement===node,
    readOnly:node.readOnly===true,editable:node.matches('input,textarea')||node.isContentEditable,
    select:node.matches('select'),transparent:style.opacity==='0',inViewport,
    box:[rect.x,rect.y,rect.width,rect.height].map(Math.round)};
}
