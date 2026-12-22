import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createCortexRuntime } from '../index.js';
// The catalogue is paid by the model in every session, while the runtime always
// validates the complete schemas and explains what is wrong. Publish structure,
// enums and numeric ranges once, without defaults and repeated descriptions.
export function compactCatalog(definitions) {
  const trim=(node,root)=>{
    if(Array.isArray(node))return node.map(item=>trim(item));
    if(!node||typeof node!=='object')return node;
    const {maxLength,minLength,pattern,format,...rest}=node;
    if(rest.default===false)delete rest.default;
    if([0,1,-100000].includes(rest.minimum))delete rest.minimum;
    if(rest.minItems===1)delete rest.minItems;
    if(rest.required?.length===0)delete rest.required;
    if(!root&&rest.additionalProperties===false)delete rest.additionalProperties;
    if(rest.maximum===100000)delete rest.maximum;
    return Object.fromEntries(Object.entries(rest).map(([key,value])=>[key,key==='properties'
      ?Object.fromEntries(Object.entries(value).map(([name,item])=>[name,trim(item)])):trim(value)]));
  };
  return definitions.map(definition=>{
    const tool={...definition,inputSchema:trim(definition.inputSchema,true)},{properties}=tool.inputSchema;
    if(definition.name!=='cortex_open')delete properties.sessionId?.description;
    // In each an omitted limit means every element, not the default of the reads.
    if(definition.name==='cortex_run') {
      delete properties.steps.items.properties.limit.default;
      properties.steps.items.properties.fields={type:'array',items:{type:'object',description:'Come fields di cortex_peek.'}};
      properties.steps.items.properties.steps.items={type:'object',description:'Come steps, senza each e navigazioni.'};
    }
    if(definition.outputSchema)tool.outputSchema={type:'object',required:definition.outputSchema.required,properties:{ok:{type:'boolean'},data:{type:'object'}}};
    return tool;
  });
}
export function createCortexMcpServer({runtime=createCortexRuntime()}={}) {
  const server=new Server({name:'cortex',version:'0.2.0-dev.1'},{
    capabilities:{tools:{}},
    instructions:'Usa cortex_open con newSession=true e conserva sessionId. Individua soltanto i selettori necessari. Quando sono verificati, raggruppa azioni, assert ed extract nello stesso cortex_run: le letture dei risultati possono stare nel batch, senza peek aggiuntivi. Usa ref correnti o CSS verificati e attendi condizioni esplicite tra navigazioni/AJAX. Se presenti nel catalogo: observe per pixel fedeli, inspect per layout, capture prima delle azioni. JavaScript/DevTools solo con capability host. Chiudi la tua sessione con cortex_debug(closeSession=true). Dopo timeout consulta operationId/stato, nessun replay automatico.'
  });
  server.setRequestHandler(ListToolsRequestSchema,async()=>{
    setImmediate(()=>runtime.warm?.());
    return {tools:compactCatalog(runtime.definitions)};
  });
  server.setRequestHandler(CallToolRequestSchema,async(request,extra)=>runtime.call(request.params.name,request.params.arguments??{},{signal:extra.signal}));
  return {server,runtime,async close(){await runtime.close();await server.close();}};
}
