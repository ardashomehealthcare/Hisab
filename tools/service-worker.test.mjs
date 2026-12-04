import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const scope='https://example.test/Hisab/';
/* Read the released versions from the files themselves: a hard-coded string here
   would keep passing while a release forgot to bump the shell (the bug that left
   PR #51 invisible on every phone that had the old offline shell cached). */
const shellVersion=/CACHE_NAME='([^']+)'/.exec(code)[1];
const assetVersion=/js\/core\.js\?v=([^'"]+)/.exec(code)[1];
function harness({installFails=false}={}){
  const handlers={},stores=new Map(),calls=[];
  let offline=false,claimed=0,skipped=0;
  class Cache{
    constructor(){this.items=new Map();}
    async addAll(requests){
      for(const request of requests){
        this.items.set(request.url,new Response('cached:'+request.url));
        if(installFails)throw new Error('network failed');
      }
    }
    async match(request,opts={}){
      const url=typeof request==='string'?request:request.url;
      let entry=this.items.get(url);
      if(!entry&&opts.ignoreSearch){
        const target=new URL(url);target.search='';
        for(const [key,value] of this.items){const u=new URL(key);u.search='';if(u.href===target.href){entry=value;break;}}
      }
      return entry&&entry.clone();
    }
    async put(request,response){this.items.set(typeof request==='string'?request:request.url,response.clone());}
  }
  const caches={
    async open(name){if(!stores.has(name))stores.set(name,new Cache());return stores.get(name);},
    async keys(){return [...stores.keys()];},
    async delete(name){return stores.delete(name);}
  };
  const self={registration:{scope},clients:{async claim(){claimed++;}},skipWaiting(){skipped++;},addEventListener:(type,fn)=>{handlers[type]=fn;}};
  const fetch=async request=>{
    calls.push(request);
    if(offline)throw new TypeError('offline');
    return new Response('fresh:'+request.url,{status:200});
  };
  const ctx=vm.createContext({self,caches,fetch,URL,Request,Response,Set,Promise,Error,console});
  vm.runInContext(code,ctx,{filename:'sw.js'});
  async function event(type,data={}){
    let promise;
    handlers[type]({...data,waitUntil:p=>{promise=p;},respondWith:p=>{promise=p;}});
    return promise?await promise:undefined;
  }
  return {event,caches,stores,calls,setOffline:v=>{offline=v;},get claimed(){return claimed;},get skipped(){return skipped;}};
}

test('offline shell contains every split script, style and icon, but no user data',async()=>{
  const t=harness();await t.event('install');
  const cache=await t.caches.open(shellVersion);
  const required=[...html.matchAll(/(?:src|href)="((?:js\/[^" ]+|css\/[^" ]+|config\.js\?[^" ]+|icons\/[^" ]+|logo\.png|manifest\.webmanifest))"/g)].map(m=>m[1]);
  assert.ok(required.length>=15);
  for(const path of required)assert.ok(await cache.match(new URL(path,scope).href),`missing ${path}`);
  assert.ok(await cache.match(new URL('index.html',scope).href));
  assert.equal(await cache.match(new URL('data/hisab-data.json',scope).href),undefined);
  assert.equal(t.skipped,0,'a new version waits rather than replacing the running app');
});

test('a phone holding the previous release shell picks up the new page and scripts',async()=>{
  /* Simulate what a phone has on it before this release: the old shell name, the old
     index.html and the old scripts, all cached under the old ?v= tag. */
  const t=harness();
  const oldName='hisab-shell-20261128-4';
  const old=await t.caches.open(oldName);
  await old.put(new URL('index.html',scope).href,new Response('OLD-INDEX'));
  await old.put(new URL('js/records.js?v=20261128-4',scope).href,new Response('OLD-RECORDS'));
  await t.event('install');await t.event('activate');
  assert.equal(t.stores.has(oldName),false,'the previous shell is dropped, not left to answer requests');
  const cache=await t.caches.open(shellVersion);
  const page=await t.event('fetch',{request:{method:'GET',url:scope,mode:'navigate',cache:'default'}});
  const text=await page.text();
  assert.equal(text,'cached:'+new URL('index.html',scope).href,'the new page is served, not the old cached copy');
  /* A page that is still asking for the old tag still gets the new file by path. */
  const stale=await t.event('fetch',{request:new Request(scope+'js/records.js?v=20261128-4')});
  assert.equal(await stale.text(),'cached:'+new URL('js/records.js?v=20261204-1',scope).href,
    'a page still asking for the old tag is answered from the new shell, never from network-only');
});

test('the release tag in sw.js moves with index.html, so a shipped change is not stuck behind the old shell',async()=>{
  const t=harness();await t.event('install');
  const cache=await t.caches.open(shellVersion);
  /* Every versioned js/css URL the page loads must be cached under that exact URL. */
  const versioned=[...html.matchAll(/(?:src|href)="((?:js\/|css\/)[^"]*\?[^"]*)"/g)].map(m=>m[1]);
  assert.ok(versioned.length>=10);
  for(const path of versioned)assert.ok(await cache.match(new URL(path,scope).href),
    `sw.js does not cache exactly ${path} (a browser would then keep an older file)`);
  /* One tag for the whole release: the shell cache name and the asset ?v= must match,
     otherwise the new worker installs under a name an old shell already owns and the
     cache-first fetch keeps serving the previous index.html / scripts to the user. */
  const tags=new Set(versioned.map(path=>/[?&]v=([^&"]+)/.exec(path)[1]));
  assert.equal(tags.size,1,`index.html mixes release tags: ${[...tags].join(', ')}`);
  const tag=[...tags][0];
  assert.equal(assetVersion,tag,'sw.js caches a different ?v= for js/core.js than index.html loads');
  assert.equal(shellVersion,'hisab-shell-'+tag,
    'CACHE_NAME must be hisab-shell-<the same tag index.html loads> — bump them together on every release');
});

test('an incomplete shell is discarded instead of being activated',async()=>{
  const t=harness({installFails:true});
  await assert.rejects(t.event('install'),/network failed/);
  assert.equal(t.stores.has(shellVersion),false);
});

test('offline navigation and local scripts come from one cached shell under a project subpath',async()=>{
  const t=harness();await t.event('install');t.setOffline(true);
  const navigation={method:'GET',url:scope+'?from=home',mode:'navigate',cache:'default'};
  const page=await t.event('fetch',{request:navigation});
  assert.match(await page.text(),/cached:.*\/Hisab\/index\.html/);
  const script=await t.event('fetch',{request:new Request(scope+'js/core.js?v='+assetVersion)});
  assert.match(await script.text(),/cached:.*\/js\/core\.js/);
  assert.equal(await t.event('fetch',{request:{method:'GET',url:scope+'demo-receipt.html',mode:'navigate'}}),undefined);
  assert.equal(await t.event('fetch',{request:{method:'GET',url:'https://example.test/other/',mode:'navigate'}}),undefined);
});

test('config is fresh online, falls back offline, and explicit no-store reads bypass the worker',async()=>{
  const t=harness();await t.event('install');
  const config=new Request(scope+'config.js?v=6');
  const online=await t.event('fetch',{request:config});
  assert.match(await online.text(),/^fresh:/);
  assert.equal(t.calls.at(-1).cache,'no-store');
  t.setOffline(true);
  const offline=await t.event('fetch',{request:config});
  assert.match(await offline.text(),/^fresh:/,'the last successful config is kept for offline startup');
  const noStore=new Request(scope+'config.js?_='+(Date.now()),{cache:'no-store'});
  assert.equal(await t.event('fetch',{request:noStore}),undefined);
});

test('Google, OAuth, other-origin and data-file requests are never intercepted',async()=>{
  const t=harness();await t.event('install');
  for(const url of ['https://sheets.googleapis.com/v4/spreadsheets/test','https://accounts.google.com/gsi/client',scope+'data/hisab-data.json?_=1']){
    assert.equal(await t.event('fetch',{request:new Request(url)}),undefined,url);
  }
  assert.equal(await t.event('fetch',{request:new Request(scope+'config.js',{method:'POST'})}),undefined);
});

test('activation cleans only older Hisab shells; explicit message applies an update',async()=>{
  const t=harness();await t.event('install');
  await t.caches.open('hisab-shell-old');await t.caches.open('another-app-cache');
  await t.event('activate');
  assert.equal(t.stores.has('hisab-shell-old'),false);
  assert.equal(t.stores.has('another-app-cache'),true);
  assert.equal(t.claimed,1);
  await t.event('message',{data:{type:'unknown'}});assert.equal(t.skipped,0);
  await t.event('message',{data:{type:'SKIP_WAITING'}});assert.equal(t.skipped,1);
});
