import { fail } from '../core/cortex-utils.js';

export function createPlaywrightProvider({loadChromium=async()=> (await import('playwright')).chromium,launchTimeoutMs=30000}={}) {
  let browser=null,context=null,page=null,loading=null,launchedConfig=null;
  const children=new Set();
  const dedicated=new Set();
  const watchedContexts=new WeakSet();
  const fingerprint=options=>JSON.stringify({headless:options.headless??true,executablePath:options.executablePath??null,profileDir:options.profileDir??null});
  function assertLaunch(options) {
    if(browser?.isConnected()&&launchedConfig!==fingerprint(options))throw fail('Configurazione browser diversa dal primo avvio; creare un nuovo runtime.');
  }
  async function getSession(options,browserOnly=false) {
    assertLaunch(options);
    if(!browser?.isConnected()) {
      browser=null;context=null;page=null;
      const chromium=await (loading??=loadChromium().catch(error=>{loading=null;throw error;}));
      const launch={headless:options.headless??true,timeout:launchTimeoutMs,proxy:options.proxy,
        ...(options.executablePath?{executablePath:options.executablePath}:{})};
      // Keep Chromium's default sandbox; do not inherit Sophia's --no-sandbox.
      launch.chromiumSandbox=true;
      if(options.profileDir) {
        context=await chromium.launchPersistentContext(options.profileDir,{...launch,serviceWorkers:'block'});
        browser=context.browser();
        if(!browser) {await context.close();context=null;throw fail('Browser persistente non disponibile.');}
      } else {
        browser=await chromium.launch(launch);
      }
      launchedConfig=fingerprint(options);
    }
    // Isolated sessions need the browser, not an unused root page/context.
    // Persistent profiles retain their existing initialization semantics.
    if(browserOnly&&!options.profileDir)return {browser,context,page,target:'root',cortexProxy:true};
    if(!context) {
      try {context=await browser.newContext({serviceWorkers:'block'});}
      catch(error){await browser.close().catch(()=>{});browser=null;throw error;}
    }
    if(!watchedContexts.has(context)) {
      watchedContexts.add(context);
      const owner=context;
      owner.on('page',newPage=>{
        children.add(newPage);newPage.once('close',()=>children.delete(newPage));
        const pages=owner.pages().filter(item=>!item.isClosed());
        // Drop the oldest popup, never the main page that opened the flow.
        if(pages.length>3)void pages[1].close().catch(()=>{});
      });
      for(const item of owner.pages()) {children.add(item);item.once('close',()=>children.delete(item));}
    }
    let freshPage=false;
    if(!page||page.isClosed()) {
      page=context.pages().find(item=>!item.isClosed());
      if(!page){page=await context.newPage();freshPage=true;}
    }
    return {browser,context,page,target:'root',cortexProxy:true,freshPage};
  }
  return {
    // Loading the library takes longer than most calls: do it before the first.
    warm(){loading??=loadChromium().catch(error=>{loading=null;throw error;});loading.catch(()=>{});},
    getBrowserSession:options=>getSession(options,true),
    async createIsolatedSession(options) {
      const chromium=await (loading??=loadChromium().catch(error=>{loading=null;throw error;}));
      const server=await chromium.launchServer({host:'127.0.0.1',port:0,headless:options.headless??true,timeout:launchTimeoutMs,chromiumSandbox:true,
        proxy:options.proxy,...(options.executablePath?{executablePath:options.executablePath}:{})});
      let browser,ended=false;
      try {
        browser=await chromium.connect(server.wsEndpoint(),{timeout:launchTimeoutMs});
        const context=await browser.newContext({serviceWorkers:'block'}),page=await context.newPage();
        const stop=async(force)=>{
          if(ended)return;
          if(force)await server.kill();
          else {let timer;try{await Promise.race([server.close(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('close-timeout')),1500);})]);}catch{await server.kill();}finally{clearTimeout(timer);}}
          ended=true;dedicated.delete(owner);
        };
        const owner={browser,context,page,freshPage:true,close:()=>stop(false),terminate:async()=>{
          await stop(true);const process=server.process();return !browser.isConnected()||process.exitCode!==null||process.signalCode!==null;
        }};
        dedicated.add(owner);server.once('close',()=>{ended=true;dedicated.delete(owner);});return owner;
      }catch(error){await server.kill().catch(()=>{});throw error;}
    },
    async executablePath(){return (await (loading??=loadChromium().catch(error=>{loading=null;throw error;}))).executablePath();},
    getSession,assertLaunch,
    selectPage(target,newPage) {if(target==='root'&&newPage.context()===context&&!newPage.isClosed())page=newPage;},
    async close() {
      const outcomes=await Promise.allSettled([...dedicated].map(owner=>owner.close()));
      const ownedBrowser=browser;
      if(ownedBrowser)await ownedBrowser.close();
      browser=null;context=null;page=null;launchedConfig=null;children.clear();
      if(outcomes.some(outcome=>outcome.status==='rejected'))throw fail('Chiusura di un browser dedicato non completata.');
    }
  };
}
