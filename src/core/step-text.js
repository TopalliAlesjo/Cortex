import { fail } from './cortex-utils.js';

const aliases={expect:'expect_text'};
const bare=new Set(['back','forward','reload','close','wait_ready']);
const valued=new Set(['expect_url','dialog','offline','errors','expect_no_errors']);
const plain=new Set(['click','dblclick','rightclick','check','uncheck','hover','focus','expand','read','expect_visible','expect_hidden']);
const optional=new Set(['expect_checked','press','wait']);
const required=new Set(['fill','type','select','upload','drag','expect_text','expect_value','expect_count','expect_attribute']);

// "op target := value @row text": the same steps as the objects, in fewer tokens.
// The first := separates the value, so a value can contain any later text.
export function parseStep(source) {
  const [,name,tail='']=source.trimStart().match(/^(\S+)(?:\s+([\s\S]*))?$/)??[];
  const op=aliases[name]??name;
  if(bare.has(op)){if(tail.trim())throw fail(`Step testuale ${op}: nessun argomento ammesso.`);return {op};}
  if(valued.has(op)){const text=tail.replace(/^:=\s*/,''),value=text.startsWith('accept:')?text:text.trim();return {op,...(value?{value}:{})};}
  if(!plain.has(op)&&!optional.has(op)&&!required.has(op))throw fail('Step testuale non riconosciuto: usare "op target := valore" oppure lo step come oggetto.');
  const split=tail.search(/\s:=(\s|$)/);
  let target=(split<0?tail:tail.slice(0,split)).trim(),value=split<0?undefined:tail.slice(split+3).replace(/^\s/,'');
  if(!target)throw fail(`Step testuale ${op}: target mancante.`);
  if(value===undefined&&required.has(op))throw fail(`Step testuale ${op}: indicare il valore dopo " := ".`);
  if(value!==undefined&&plain.has(op))throw fail(`Step testuale ${op}: nessun valore ammesso dopo " := ".`);
  // An empty text is contained in any other: the check would always pass.
  if(value?.trim()===''&&op==='expect_text'||value===''&&op==='press')throw fail(`Step testuale ${name}: valore vuoto dopo " := ".`);
  const step={op};
  // Only the target can carry a row: a value is always literal.
  const row=target.match(/^([\s\S]*?)\s+@row\s+([\s\S]+)$/);
  if(row){target=row[1];step.withinRow=row[2];}
  step.target=target;
  if(value===undefined)return step;
  if(op==='wait')step.state=value;
  else if(op==='drag')step.to=value;
  else if(op==='expect_count'){if(!/^\d+$/.test(value))throw fail('Step testuale expect_count: atteso un numero intero.');step.count=Number(value);}
  else if(op==='expect_attribute'){
    const at=value.indexOf('=');if(at<1)throw fail('Step testuale expect_attribute: usare nome=valore.');
    step.name=value.slice(0,at);step.value=value.slice(at+1);
  }else step.value=value;
  return step;
}
export function parseSteps(steps) {
  return steps.map((step,index)=>{
    if(typeof step!=='string')return step;
    try {return parseStep(step);}catch(error){error.cortexFailedAt=index+1;throw error;}
  });
}
