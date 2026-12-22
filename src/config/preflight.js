import path from 'node:path';
import fs from 'node:fs/promises';
import { errorInfo, permitted } from '../core/cortex-utils.js';

// Never creates a browser, reads storage values, or grants a missing origin.
export async function preflight({args,resolve,features,provider,definitions}) {
  const checks=[],project=args.project_path??null;
  let config,requestedOrigin=null;
  if(args.url) {
    try {const url=new URL(args.url);if(!permitted(url.href,[url.origin]))throw Error();requestedOrigin=url.origin;}
    catch {checks.push({kind:'InvalidURL',message:'Usare un URL HTTP(S) senza credenziali.'});}
  }
  try {config=await resolve(project??undefined);}
  catch(error) {checks.push({kind:'Configuration',message:errorInfo(error).message,
    hint:requestedOrigin?`Nel .env del progetto configurare CORTEX_ALLOWED_ORIGINS=${requestedOrigin}, entro la policy host.`:'Passare project_path assoluto e configurare CORTEX_ALLOWED_ORIGINS nel suo .env.'});}
  if(config&&requestedOrigin&&!config.origins.includes(requestedOrigin))checks.push({kind:'OriginDenied',message:'Origin richiesto non autorizzato.',hint:`Autorizzare esplicitamente ${requestedOrigin} nel progetto, entro la policy host.`});
  let browser={state:'unknown',launchVerified:false};
  if(config) {
    try {
      const executable=config.launch.executablePath??await provider.executablePath?.();
      if(executable){await fs.access(executable);browser={state:'executable-present',launchVerified:false};}
    }catch {browser={state:'executable-missing',launchVerified:false};checks.push({kind:'BrowserMissing',message:'Eseguibile Chromium non disponibile.',hint:'Eseguire npm run browser:install dal package Cortex oppure configurare CORTEX_CHROME_PATH.'});}
  }
  return {ready:checks.length===0,project:{path:project,envFile:project?path.join(project,'.env'):null},
    requestedOrigin,origins:config?.origins??[],node:process.version,browser,
    tools:definitions.map(tool=>tool.name),permissions:{scripts:features.allowScripts,scriptIsolation:features.isolateScripts?'dedicated-browser':'shared-browser',requestBodies:features.allowRequestBodies,responseBodies:features.allowResponseBodies,debugger:features.allowDebugger,profiling:features.allowTrace},checks};
}
