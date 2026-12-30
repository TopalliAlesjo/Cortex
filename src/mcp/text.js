import { safeUrl } from '../core/cortex-utils.js';

// Plain text for the model where the caller opted in: lists of controls and
// batches made only of text steps. Failures keep the complete JSON body.
const extras=(body,known)=>Object.entries(body).filter(([key])=>!known.includes(key)).map(([key,value])=>`${key}: ${typeof value==='string'?value:JSON.stringify(value)}`);
function control({ref,role,name,row,href,...states}) {
  const flags=Object.entries(states).map(([key,value])=>value===true?key:`${key}=${value}`).join(' ');
  return `${ref} ${role} ${name??''}${flags?` [${flags}]`:''}${href?` ${href}`:''}${row&&row!==name?` | ${row}`:''}`;
}
function list(state,query) {
  // A searched row already shown next to its controls is not repeated.
  const shown=new Set(state.controls.map(({row})=>row));
  const found=[...state.controls.map(control),
    ...(state.tables??[]).flatMap(({columns,domRows,title,matched,...rest})=>[`table${title?` ${title}`:''}, ${domRows} rows: ${columns.join(' | ')}`,
      ...(query===undefined?[]:[...matched.filter(row=>!shown.has(row)).map(row=>`- ${row}`),...extras(rest,[])])])];
  return [...(state.heading?[`# ${state.heading}`]:[]),...(found.length?found:[query===undefined?'(no controls or tables)':'(no matches)']),
    ...extras(state,['ok','url','heading','controls','tables','sessionId','isolated'])];
}
function item({step,text,errors,total,nextOffset,incomplete,...rest}) {
  if(errors)return [...(errors.length?errors:['no errors']),...extras(rest,[])];
  if(!text)return [JSON.stringify({...rest,...(total!==undefined?{total}:{}),...(nextOffset!==undefined?{nextOffset}:{}),...(incomplete?{incomplete}:{})})];
  // The count tells the lines of the page from those of Cortex.
  return [...(text.length>1?[`${text.length} lines`]:[]),...(text.length?text.map(line=>line||'(empty)'):[`(0 of ${total})`]),
    ...(nextOffset!==undefined?[`(${text.length} of ${total}, nextOffset ${nextOffset})`]:[]),...(rest.truncated?['(truncated)']:[]),...extras(rest,['truncated'])];
}
export function renderText(name,args,response) {
  const body=response.structuredContent;
  if(response.isError||!body?.ok)return response;
  let lines;
  if(name==='cortex_peek'&&args.mode==='list')lines=[body.url,...list(body,args.query)];
  else if(name==='cortex_open'&&body.state&&(args.list||args.query!==undefined))
    lines=[...(body.url===safeUrl(args.url)?[]:[body.url]),...extras(body,['ok','url','state','isolated']),...list(body.state,args.query)];
  else if(name==='cortex_run'&&args.steps?.every(step=>typeof step==='string')) {
    const data=body.data??[],stopped=body.completed<args.steps.length;
    // Each result starts with the number of its step.
    lines=[stopped?`stopped: completed ${body.completed} of ${args.steps.length} steps, continue with the others`:'ok',
      ...data.flatMap(entry=>{const [first,...others]=item(entry);return [`${entry.step}: ${first}`,...others];}),
      ...extras(body,['ok','completed','remainingSteps','ms','data','incomplete','sessionId','isolated'])];
  }
  else return response;
  // One copy only: clients may show structuredContent instead of the text.
  const {structuredContent,...rest}=response;
  return {...rest,content:[{type:'text',text:lines.join('\n')},...response.content.filter(block=>block.type!=='text')]};
}
