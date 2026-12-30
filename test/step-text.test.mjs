import test from 'node:test';
import assert from 'node:assert/strict';
import { parseStep, parseSteps } from '../src/core/step-text.js';
import { renderText } from '../src/mcp/text.js';

test('text steps equal their object form',()=>{
  for(const [text,step] of [
    ['fill label:Nome := Anna := Bruno',{op:'fill',target:'label:Nome',value:'Anna := Bruno'}],
    ['fill #a :=',{op:'fill',target:'#a',value:''}],
    ['fill [name=a] :=  due spazi ',{op:'fill',target:'[name=a]',value:' due spazi '}],['press #a :=  ',{op:'press',target:'#a',value:' '}],['reload ',{op:'reload'}],['fill #a := riga\n',{op:'fill',target:'#a',value:'riga\n'}],
    ['click a @row Mario Rossi',{op:'click',target:'a',withinRow:'Mario Rossi'}],
    ['fill #a := x @row y',{op:'fill',target:'#a',value:'x @row y'}],
    ['expect #o := Fatto',{op:'expect_text',target:'#o',value:'Fatto'}],
    ['expect_count tr := 3',{op:'expect_count',target:'tr',count:3}],
    ['expect_attribute #a := data-x=a=b',{op:'expect_attribute',target:'#a',name:'data-x',value:'a=b'}],
    ['wait #a := hidden',{op:'wait',target:'#a',state:'hidden'}],['drag #a := #b',{op:'drag',target:'#a',to:'#b'}],
    ['expect_url /x := y',{op:'expect_url',value:'/x := y'}],['reload',{op:'reload'}],['errors',{op:'errors'}],['expect_url := /ok',{op:'expect_url',value:'/ok'}],['errors := all',{op:'errors',value:'all'}],['dialog := accept',{op:'dialog',value:'accept'}],['read tbody tr',{op:'read',target:'tbody tr'}]
  ])assert.deepEqual(parseStep(text),step,text);
});
test('malformed text steps are refused with their position',()=>{
  for(const text of ['','boh #a','fill #a','click','reload ora','expect_count tr := x','expect_attribute #a := x','each tr','check #c := false','read #a := x','press #a := ','expect #a := '])assert.throws(()=>parseStep(text),/Step testuale/,text);
  assert.throws(()=>parseSteps([{op:'reload'},'boh']),error=>error.cortexFailedAt===2);
});
test('compact text only where requested, failures stay complete',()=>{
  const answer=(body,isError)=>({content:[{type:'text',text:JSON.stringify(body)}],structuredContent:body,...(isError?{isError}:{})});
  const run=answer({ok:true,completed:2,ms:5,data:[{step:1,text:['a\tb'],total:3,nextOffset:1,incomplete:true},{step:2,errors:[]}],incomplete:true,url:'http://x/y'});
  assert.deepEqual(renderText('cortex_run',{steps:['read tr','errors']},run),{content:[{type:'text',text:'ok\n1: a\tb\n(1 of 3, nextOffset 1)\n2: no errors\nurl: http://x/y'}]});
  assert.equal(renderText('cortex_run',{steps:[{op:'reload'}]},run),run);
  // A batch cut short is never a plain ok, and results keep their step.
  const cut=answer({ok:true,completed:2,data:[{step:1,text:[],total:0},{step:2,text:['x',''],total:9,nextOffset:2,truncated:true,pending:1,incomplete:true}],incomplete:true});
  assert.equal(renderText('cortex_run',{steps:['read #a','read #b','click #c']},cut).content[0].text,'stopped: completed 2 of 3 steps, continue with the others\n1: (0 of 0)\n2: 2 lines\nx\n(empty)\n(2 of 9, nextOffset 2)\n(truncated)\npending: 1');
  const failed=answer({ok:false},true);assert.equal(renderText('cortex_run',{steps:['reload']},failed),failed);
  const list=answer({ok:true,url:'http://x/',heading:'T',controls:[{ref:'s1-e1',role:'checkbox',name:'Sì',checked:true,row:'Riga 1'}],tables:[{columns:['A','B'],domRows:2,matched:[]}]});
  assert.equal(renderText('cortex_peek',{mode:'list'},list).content[0].text,'http://x/\n# T\ns1-e1 checkbox Sì [checked] | Riga 1\ntable, 2 rows: A | B');
  assert.equal(renderText('cortex_peek',{mode:'actions'},list),list);
  // Searched rows without controls stay visible; a redirect is reported.
  const open=answer({ok:true,url:'http://x/login',state:{url:'http://x/login',controls:[{ref:'s1-e1',role:'link',name:'Apri',row:'Mario 1 Apri'},{ref:'s1-e2',role:'link',name:'Mario'}],tables:[{columns:['A'],domRows:9,matched:['Mario 1 Apri','Mario 2'],nextOffset:2}]}});
  assert.equal(renderText('cortex_open',{url:'http://x/orders',query:'Mario'},open).content[0].text,'http://x/login\ns1-e1 link Apri | Mario 1 Apri\ns1-e2 link Mario\ntable, 9 rows: A\n- Mario 2\nnextOffset: 2');
  assert.equal(renderText('cortex_open',{url:'http://x/a',query:'z'},answer({ok:true,url:'http://x/a',state:{url:'http://x/a',controls:[],tables:[]}})).content[0].text,'(no matches)');
  assert.doesNotMatch(renderText('cortex_open',{url:'http://x/login?a=1',list:true},open).content[0].text,/http/);
});
