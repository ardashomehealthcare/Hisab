import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const code=fs.readFileSync(new URL('../sw.js',import.meta.url),'utf8');
const html=fs.readFileSync(new URL('../index.html',import.meta.url),'utf8');
const scope='https://example.test/Hisab/';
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
  const cache=await t.caches.open('hisab-shell-20261128-4');
  const required=[...html.matchAll(/(?:src|href)="((?:js\/[^" ]+|css\/[^" ]+|config\.js\?[^" ]+|icons\/[^" ]+|logo\.png|manifest\.webmanifest))"/g)].map(m=>m[1]);
  assert.ok(required.length>=15);
  for(const path of required)assert.ok(await cache.match(new URL(path,scope).href),`missing ${path}`);
  assert.ok(await cache.match(new URL('index.html',scope).href));
  assert.equal(await cache.match(new URL('data/hisab-data.json',scope).href),undefined);
  assert.equal(t.skipped,0,'a new version waits rather than replacing the running app');
});

test('an incomplete shell is discarded instead of being activated',async()=>{
  const t=harness({installFails:true});
  await assert.rejects(t.event('install'),/network failed/);
  assert.equal(t.stores.has('hisab-shell-20261128-4'),false);
});

test('offline navigation and local scripts come from one cached shell under a project subpath',async()=>{
  const t=harness();await t.event('install');t.setOffline(true);
  const navigation={method:'GET',url:scope+'?from=home',mode:'navigate',cache:'default'};
  const page=await t.event('fetch',{request:navigation});
  assert.match(await page.text(),/cached:.*\/Hisab\/index\.html/);
  const script=await t.event('fetch',{request:new Request(scope+'js/core.js?v=20261128-4')});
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
