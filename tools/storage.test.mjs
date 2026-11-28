import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';

const code=fs.readFileSync(new URL('../js/storage.js',import.meta.url),'utf8');
const plain=x=>JSON.parse(JSON.stringify(x));
const empty=()=>({employees:[],dutyLeave:[],payments:[],receipts:[],expenses:[]});
function localStore(initial={}){
  const items=new Map(Object.entries(initial));
  return {
    fail:false,
    getItem:k=>items.has(k)?items.get(k):null,
    setItem(k,v){if(this.fail)throw Object.assign(new Error('quota'),{name:'QuotaExceededError'});items.set(k,String(v));},
    removeItem:k=>items.delete(k),
    dump:()=>Object.fromEntries(items)
  };
}
function setup(initial={}){
  const storage=localStore(initial),indexedDB=new IDBFactory(),states=[];
  const window={};
  vm.runInNewContext(code,{window,console,setTimeout,clearTimeout,Promise,Map,Set,JSON,Math,Number,String,Object,Error});
  const api=window.HisabStorage;
  return {storage,indexedDB,api,states,onState:s=>states.push(s)};
}
const snapshot=(books,deletions={})=>({books,deletions});

test('migrates all five books, pending deletes and screenshots without changing Sheet records',async()=>{
  const books=empty();
  books.employees.push({id:'E1',name:'Asha',synced:false});
  books.dutyLeave.push({id:'L1',empName:'Asha',type:'leave'});
  books.payments.push({id:'P1',amount:'400'});
  books.receipts.push({id:'R1',amount:'900'});
  books.expenses.push({id:'X1',amount:'50'});
  const deletes={Employees:['OLD']},images={P1:'data:image/jpeg;base64,ABC'};
  const t=setup({hisabData_v1:JSON.stringify(books),hisabPayImages_v1:JSON.stringify(images),hisabPendingDeletes_v1:JSON.stringify(deletes)});
  const manager=await t.api.open(t.indexedDB,t.storage,t.onState);
  assert.equal(manager.backend,'indexeddb');
  assert.deepEqual(plain(manager.books),books);
  assert.deepEqual(plain(manager.deletions),deletes);
  assert.equal(await manager.getImage('P1'),images.P1);
  assert.equal(t.storage.getItem('hisabStorageBackend_v1'),'indexeddb');
  for(const key of ['hisabData_v1','hisabPayImages_v1','hisabPendingDeletes_v1'])assert.equal(t.storage.getItem(key),null);
  manager.close();
  const reopened=await t.api.open(t.indexedDB,t.storage,t.onState);
  assert.deepEqual(plain(reopened.books),books);
  assert.deepEqual(plain(reopened.deletions),deletes);
  assert.equal(await reopened.getImage('P1'),images.P1);
  reopened.close();
});

test('serializes rapid edits, stores images separately, and preserves pending deletions on reopen',async()=>{
  const t=setup(),manager=await t.api.open(t.indexedDB,t.storage,t.onState);
  const b=empty();b.payments.push({id:'p',amount:'1',_sending:true});
  manager.save(snapshot(b,{Expenses:['old']}));
  manager.save(snapshot(b,{Expenses:['old']}),{id:'p',value:'data:image/jpeg;base64,123'});
  b.payments[0].amount='2';
  manager.save(snapshot(b,{Expenses:['old']}));
  await manager.flush();
  assert.equal(manager.dirty(),false);
  assert.ok(t.states.some(s=>s.state==='saving'));
  assert.equal(t.states.at(-1).state,'saved');
  manager.close();
  const reopened=await t.api.open(t.indexedDB,t.storage,t.onState);
  assert.equal(reopened.books.payments[0].amount,'2');
  assert.equal('_sending' in reopened.books.payments[0],false);
  assert.deepEqual(plain(reopened.deletions),{Expenses:['old']});
  assert.equal(await reopened.getImage('p'),'data:image/jpeg;base64,123');
  reopened.save(snapshot(reopened.books,{}),{id:'p',value:null});
  await reopened.flush();
  assert.equal(await reopened.getImage('p'),'');
  reopened.save(snapshot(empty(),{}),{clear:true});
  await reopened.flush();reopened.close();
  const cleared=await t.api.open(t.indexedDB,t.storage,t.onState);
  assert.deepEqual(plain(cleared.books),empty());
  assert.equal(await cleared.getImage('p'),'');
  cleared.close();
});

test('a failed migration leaves the original books and screenshots untouched',async()=>{
  const books=empty();books.payments.push({id:'P1'});
  const original={hisabData_v1:JSON.stringify(books),hisabPayImages_v1:JSON.stringify({P1:'proof'})};
  const t=setup(original),put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
    if(this.name==='images'){this.transaction.abort();return undefined;}
    return put.apply(this,args);
  };
  try{await assert.rejects(t.api.open(t.indexedDB,t.storage,t.onState));}
  finally{IDBObjectStore.prototype.put=put;}
  assert.deepEqual(t.storage.dump(),original);
  const retried=await t.api.open(t.indexedDB,t.storage,t.onState);
  assert.deepEqual(plain(retried.books),books);
  assert.equal(await retried.getImage('P1'),'proof');
  retried.close();
});

test('a failed write rolls back the books and images together and can be retried',async()=>{
  const t=setup(),first=await t.api.open(t.indexedDB,t.storage,t.onState);
  const books=empty();books.payments.push({id:'P1',amount:'200'});
  const put=IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put=function(...args){
    if(this.name==='images'){this.transaction.abort();return undefined;}
    return put.apply(this,args);
  };
  try{
    first.save(snapshot(books),{id:'P1',value:'proof'});
    await assert.rejects(first.flush());
  }finally{IDBObjectStore.prototype.put=put;}
  assert.equal(first.dirty(),true);
  assert.equal(t.states.at(-1).state,'error');
  const before=await t.api.open(t.indexedDB,t.storage,()=>{});
  assert.deepEqual(plain(before.books),empty());
  assert.equal(await before.getImage('P1'),'');before.close();
  await first.retry();
  assert.equal(first.dirty(),false);first.close();
  const after=await t.api.open(t.indexedDB,t.storage,()=>{});
  assert.equal(after.books.payments[0].amount,'200');
  assert.equal(await after.getImage('P1'),'proof');after.close();
});

test('stale tabs cannot overwrite a newer device snapshot',async()=>{
  const t=setup(),a=await t.api.open(t.indexedDB,t.storage,t.onState),b=await t.api.open(t.indexedDB,t.storage,t.onState);
  const one=empty();one.employees.push({id:'A',name:'Asha'});
  const two=empty();two.employees.push({id:'B',name:'Bela'});
  a.save(snapshot(one));await a.flush();
  b.save(snapshot(two));
  await assert.rejects(b.flush(),{name:'StorageConflictError'});
  assert.equal(t.states.at(-1).state,'conflict');
  await assert.rejects(b.retry(),{name:'StorageConflictError'});
  const latest=await t.api.open(t.indexedDB,t.storage,()=>{});
  assert.deepEqual(plain(latest.books),one);
  a.close();b.close();latest.close();
});

test('two tabs can finish the same first migration without losing data',async()=>{
  const books=empty();books.employees.push({id:'A',name:'Asha'});
  const t=setup({hisabData_v1:JSON.stringify(books),hisabPayImages_v1:JSON.stringify({P1:'proof'})});
  const [a,b]=await Promise.all([t.api.open(t.indexedDB,t.storage,t.onState),t.api.open(t.indexedDB,t.storage,t.onState)]);
  assert.deepEqual(plain(a.books),books);assert.deepEqual(plain(b.books),books);
  assert.equal(await a.getImage('P1'),'proof');assert.equal(await b.getImage('P1'),'proof');
  a.close();b.close();
});

test('localStorage fallback warns on quota, retains unsaved images, and retries',async()=>{
  const t=setup(),manager=t.api.legacy(t.storage,t.onState),books=empty();
  books.payments.push({id:'P1',amount:'500'});t.storage.fail=true;
  manager.save(snapshot(books),{id:'P1',value:'proof'});
  assert.equal(manager.dirty(),true);assert.equal(t.states.at(-1).state,'error');
  await assert.rejects(manager.flush());
  t.storage.fail=false;await manager.retry();
  assert.equal(manager.dirty(),false);
  assert.equal(JSON.parse(t.storage.getItem('hisabData_v1')).payments[0].amount,'500');
  assert.equal(JSON.parse(t.storage.getItem('hisabPayImages_v1')).P1,'proof');
});

test('never silently falls back to stale data or replaces unreadable legacy data',async()=>{
  const migrated=setup({hisabStorageBackend_v1:'indexeddb'});
  assert.throws(()=>migrated.api.legacy(migrated.storage,()=>{}),/previously moved/);
  await assert.rejects(migrated.api.open(migrated.indexedDB,migrated.storage,()=>{}),/not found/);
  const corrupt=setup({hisabData_v1:'not JSON',hisabPayImages_v1:'{"P1":"proof"}'});
  const before=corrupt.storage.dump();
  await assert.rejects(corrupt.api.open(corrupt.indexedDB,corrupt.storage,()=>{}),/could not be read/);
  assert.deepEqual(corrupt.storage.dump(),before);
});

test('legacy writes after migration are detected instead of ignored',async()=>{
  const t=setup(),manager=await t.api.open(t.indexedDB,t.storage,()=>{});
  manager.close();
  const old=empty();old.employees.push({id:'OLD'});
  t.storage.setItem('hisabData_v1',JSON.stringify(old));
  await assert.rejects(t.api.open(t.indexedDB,t.storage,()=>{}),/older Hisab version/i);
  assert.equal(t.storage.getItem('hisabData_v1'),JSON.stringify(old));
});

test('a stale but idle tab is detected before a backup or sync',async()=>{
  const t=setup(),a=await t.api.open(t.indexedDB,t.storage,t.onState),b=await t.api.open(t.indexedDB,t.storage,t.onState);
  const books=empty();books.employees.push({id:'A'});
  a.save(snapshot(books));await a.flush();
  await assert.rejects(b.flush(),{name:'StorageConflictError'});
  assert.equal(t.states.at(-1).state,'conflict');
  a.close();b.close();
});

test('if the migration marker cannot be written, the legacy data remains and a retry completes migration',async()=>{
  const books=empty();books.employees.push({id:'A'});
  const original={hisabData_v1:JSON.stringify(books),hisabPayImages_v1:JSON.stringify({P1:'proof'})};
  const t=setup(original);t.storage.fail=true;
  await assert.rejects(t.api.open(t.indexedDB,t.storage,t.onState));
  assert.deepEqual(t.storage.dump(),original);
  t.storage.fail=false;
  const manager=await t.api.open(t.indexedDB,t.storage,t.onState);
  assert.deepEqual(plain(manager.books),books);
  assert.equal(await manager.getImage('P1'),'proof');manager.close();
});

test('an older app writing during a session invalidates the active IndexedDB copy',async()=>{
  const t=setup(),manager=await t.api.open(t.indexedDB,t.storage,t.onState);
  manager.externalConflict();
  await assert.rejects(manager.flush(),{name:'StorageConflictError'});
  assert.equal(manager.dirty(),true);
  assert.equal(t.states.at(-1).state,'conflict');manager.close();
});

test('a snapshot that cannot be serialized is not reported as saved on retry',async()=>{
  const t=setup(),manager=await t.api.open(t.indexedDB,t.storage,t.onState);
  const books=empty();books.expenses.push({id:'X',amount:1n});
  manager.save(snapshot(books));
  await assert.rejects(manager.flush());await assert.rejects(manager.retry());
  assert.equal(t.states.at(-1).state,'error');
  books.expenses[0].amount='1';manager.save(snapshot(books));
  await manager.retry();assert.equal(manager.dirty(),false);manager.close();
  const reopened=await t.api.open(t.indexedDB,t.storage,()=>{});
  assert.equal(reopened.books.expenses[0].amount,'1');reopened.close();
});
