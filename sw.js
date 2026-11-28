/* Hisab offline shell. Bump CACHE_NAME and the asset versions on each release.
   User records and Google/API responses never enter this cache. */
const CACHE_NAME='hisab-shell-20261128-4';
const CACHE_PREFIX='hisab-shell-';
const SCOPE=new URL(self.registration.scope);
const asset=path=>new URL(path,SCOPE).href;
const INDEX=asset('index.html');
const CONFIG=asset('config.js?v=6');
const SHELL=[
  'index.html','config.js?v=6','manifest.webmanifest','logo.png',
  'icons/apple-touch-icon.png','icons/icon-192.png','icons/icon-512.png',
  'css/app.css?v=20261128-4',
  'js/storage.js?v=20261128-4','js/core.js?v=20261128-4',
  'js/sheets.js?v=20261128-4','js/employees.js?v=20261128-4',
  'js/money.js?v=20261128-4','js/salary.js?v=20261128-4',
  'js/billing.js?v=20261128-4','js/records.js?v=20261128-4',
  'js/init.js?v=20261128-4'
].map(asset);
const SHELL_PATHS=new Set(SHELL.map(u=>new URL(u).pathname));

self.addEventListener('install',event=>{
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE_NAME);
    try{
      /* All-or-nothing: never activate an incomplete HTML/JS combination. */
      await cache.addAll(SHELL.map(url=>new Request(url,{cache:'reload'})));
    }catch(e){await caches.delete(CACHE_NAME);throw e;}
    /* Do not skipWaiting: a user explicitly applies updates when ready. */
  })());
});
self.addEventListener('activate',event=>{
  event.waitUntil((async()=>{
    const names=await caches.keys();
    await Promise.all(names.filter(n=>n.startsWith(CACHE_PREFIX)&&n!==CACHE_NAME).map(n=>caches.delete(n)));
    await self.clients.claim();
  })());
});
self.addEventListener('message',event=>{
  if(event.data&&event.data.type==='SKIP_WAITING')event.waitUntil(self.skipWaiting());
});
self.addEventListener('fetch',event=>{
  const req=event.request,url=new URL(req.url);
  if(req.method!=='GET'||url.origin!==SCOPE.origin)return;
  const isAppNavigation=req.mode==='navigate'&&(url.pathname===SCOPE.pathname||url.pathname===new URL(INDEX).pathname);
  const isConfig=url.pathname===new URL(CONFIG).pathname;
  if(isConfig){
    /* Explicit no-store re-reads must really reach the server. A normal page
       load tries the latest config first and falls back to the saved copy. */
    if(req.cache==='no-store')return;
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      try{
        const response=await fetch(new Request(req,{cache:'no-store'}));
        if(response.ok){try{await cache.put(CONFIG,response.clone());}catch(e){/* online config still wins if the cache is full */}}
        return response;
      }catch(e){return (await cache.match(CONFIG))||Promise.reject(e);}
    })());
    return;
  }
  if(isAppNavigation){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      return (await cache.match(INDEX))||fetch(req);
    })());
    return;
  }
  if(SHELL_PATHS.has(url.pathname)){
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE_NAME);
      return (await cache.match(req,{ignoreSearch:true}))||fetch(req);
    })());
  }
  /* Google, OAuth, Sheets, bundled data and all other requests go to network. */
});
