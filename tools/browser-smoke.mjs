/* Optional real-Chromium integration test. Supply CHROME_PATH for an installed
   Chrome/Chromium: CHROME_PATH=/path/to/chrome npm run test:browser */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';

const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const baseWorker=await fs.readFile(path.join(root,'sw.js'),'utf8');
let updated=false;
const types={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.png':'image/png','.json':'application/json','.webmanifest':'application/manifest+json'};
const server=http.createServer(async(req,res)=>{
  try{
    const pathname=new URL(req.url,'http://localhost').pathname;
    if(!pathname.startsWith('/Hisab/')){res.writeHead(404);res.end();return;}
    const relative=decodeURIComponent(pathname.slice('/Hisab/'.length))||'index.html';
    const file=path.resolve(root,relative);
    if(!file.startsWith(root+path.sep)){res.writeHead(403);res.end();return;}
    const body=relative==='sw.js'&&updated
      ?baseWorker.replace('hisab-shell-20261204-1','hisab-shell-test-update')
      :await fs.readFile(file);
    res.writeHead(200,{'Content-Type':types[path.extname(file)]||'application/octet-stream','Cache-Control':'no-store'});res.end(body);
  }catch(e){res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const url=`http://127.0.0.1:${server.address().port}/Hisab/`;
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined,args:['--no-sandbox','--disable-dev-shm-usage']});
  const context=await browser.newContext({viewport:{width:1200,height:900}});
  await context.route('https://**',route=>route.abort());
  await context.addInitScript(()=>{
    if(!localStorage.getItem('hisabBrowserTestSeed')){
      localStorage.setItem('hisabData_v1',JSON.stringify({employees:[{id:'legacyE',name:'Legacy Person',wageType:'daily',wageAmount:'500'}],dutyLeave:[],payments:[{id:'legacyP',empName:'Legacy Person',amount:'100',date:'2026-11-28',payType:'Salary'}],receipts:[],expenses:[]}));
      localStorage.setItem('hisabPayImages_v1',JSON.stringify({legacyP:'data:image/png;base64,cHJvb2Y='}));
      localStorage.setItem('hisabBrowserTestSeed','done');
    }
  });
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  const ready=async p=>p.waitForFunction(()=>document.getElementById('storageStartup').hidden,{timeout:15000});
  await page.goto(url,{waitUntil:'domcontentloaded'});await ready(page);
  assert.deepEqual(await page.evaluate(async()=>({backend:storageManager.backend,name:DB.employees[0].name,image:await getPayImg('legacyP'),old:localStorage.getItem('hisabData_v1')})),
    {backend:'indexeddb',name:'Legacy Person',image:'data:image/png;base64,cHJvb2Y=',old:null});
  await page.waitForFunction(()=>!!navigator.serviceWorker.controller,{timeout:15000});
  await page.waitForFunction(()=>!document.getElementById('offlineReady').hidden&&document.getElementById('offlineReady').textContent.includes('ready'));
  await page.waitForFunction(()=>!document.getElementById('storageUsage').hidden,{timeout:10000});
  await page.evaluate(()=>{const event=new Event('beforeinstallprompt',{cancelable:true});event.prompt=async()=>{window.installPromptCalled=true;};window.dispatchEvent(event);});
  assert.equal(await page.locator('#installApp').isVisible(),true);
  await page.locator('#installApp').click();
  assert.equal(await page.evaluate(()=>window.installPromptCalled),true);
  assert.equal(await page.locator('#installApp').isHidden(),true);
  console.log('✓ Migrated legacy books and screenshots; service worker installed');

  await page.locator('nav button[data-tab="emp"]').click();
  await page.locator('#eName').fill('Test Employee');
  await page.locator('#eWageType').selectOption('daily');
  await page.locator('#eWage').fill('700');
  await page.locator('#eSubmitBtn').click();
  await page.waitForFunction(()=>!storageManager.dirty());
  await page.locator('nav button[data-tab="money"]').click();
  await page.locator('#pEmpSel').selectOption({label:'Test Employee'});
  await page.locator('#pAmt').fill('200');
  await page.locator('#pType').selectOption({label:'Advance'});
  await page.locator('#pMode').selectOption({label:'Cash'});
  const image=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a06QAAAAASUVORK5CYII=','base64');
  await page.locator('#pImg').setInputFiles({name:'proof.png',mimeType:'image/png',buffer:image});
  await page.waitForFunction(()=>!!payInvImg);
  await page.getByRole('button',{name:'✔ Submit employee payment'}).click();
  await page.waitForFunction(()=>!storageManager.dirty());
  const id=await page.evaluate(()=>DB.payments.at(-1).id);
  assert.match(await page.evaluate(id=>getPayImg(id),id),/^data:image\/jpeg;base64,/);
  console.log('✓ Saved an employee, payment and screenshot through the real UI');

  await context.setOffline(true);
  await page.reload({waitUntil:'domcontentloaded'});await ready(page);
  assert.deepEqual(await page.evaluate(async id=>({names:DB.employees.map(x=>x.name),payments:DB.payments.length,image:(await getPayImg(id)).slice(0,23)}),id),
    {names:['Legacy Person','Test Employee'],payments:2,image:'data:image/jpeg;base64,'});
  await page.evaluate(id=>openPayInvoiceFromRecord(id),id);
  await page.waitForFunction(()=>payImageStatus==='ready');
  assert.match(await page.locator('#piImgView').getAttribute('src'),/^data:image\/jpeg;base64,/);
  await page.locator('nav button[data-tab="emp"]').click();
  await page.locator('#eName').fill('Offline Employee');await page.locator('#eSubmitBtn').click();
  await page.waitForFunction(()=>!storageManager.dirty());
  await page.reload({waitUntil:'domcontentloaded'});await ready(page);
  assert.equal(await page.evaluate(()=>DB.employees.at(-1).name),'Offline Employee');
  console.log('✓ App, records and screenshots survive offline reload and offline edits');
  await context.setOffline(false);

  const other=await context.newPage();await other.goto(url,{waitUntil:'domcontentloaded'});await ready(other);
  await page.locator('nav button[data-tab="emp"]').click();
  await page.locator('#eName').fill('Newer Tab');await page.locator('#eSubmitBtn').click();
  await page.waitForFunction(()=>!storageManager.dirty());
  assert.equal(await other.evaluate(async()=>{try{await storageManager.flush();return 'unexpected success';}catch(e){return e.name;}}),'StorageConflictError');
  assert.match(await other.locator('#storageStatusText').innerText(),/Another Hisab tab/);
  await other.close();
  console.log('✓ An idle stale tab is stopped before it can overwrite newer records');

  const waitingTab=await context.newPage();await waitingTab.goto(url,{waitUntil:'domcontentloaded'});await ready(waitingTab);
  updated=true;
  await page.evaluate(async()=>{const reg=await navigator.serviceWorker.getRegistration();await reg.update();});
  await page.waitForFunction(()=>!document.getElementById('appUpdate').hidden,{timeout:15000});
  assert.equal(await page.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration()).waiting),true);
  page.once('dialog',dialog=>dialog.accept());
  const reloaded=page.waitForEvent('load',{timeout:15000});
  await page.getByRole('button',{name:'Update now'}).click();await reloaded;await ready(page);
  assert.equal(await page.evaluate(()=>DB.employees.at(-1).name),'Newer Tab');
  assert.ok((await page.evaluate(()=>caches.keys())).includes('hisab-shell-test-update'));
  await waitingTab.waitForFunction(()=>appVersionStale,{timeout:15000});
  assert.equal(await waitingTab.evaluate(()=>{try{assertCurrentApp();return 'unexpected';}catch(e){return e.name;}}),'HisabAppUpdateRequired');
  await waitingTab.close();
  console.log('✓ Worker update waits for confirmation, reloads safely and blocks stale-tab sync');
  assert.deepEqual(errors,[]);
  await context.close();

  const localContext=await browser.newContext();
  await localContext.route('https://**',route=>route.abort());
  const local=await localContext.newPage();
  await local.goto(pathToFileURL(path.join(root,'index.html')).href,{waitUntil:'domcontentloaded'});await ready(local);
  await local.locator('nav button[data-tab="emp"]').click();
  await local.locator('#eName').fill('File User');await local.locator('#eSubmitBtn').click();
  await local.waitForFunction(()=>!storageManager.dirty());
  await local.reload({waitUntil:'domcontentloaded'});await ready(local);
  assert.equal(await local.evaluate(()=>DB.employees.at(-1).name),'File User');
  console.log('✓ Split classic scripts still work from file:// in this Chromium');
  await localContext.close();
}finally{
  if(browser)await browser.close();
  await new Promise(resolve=>server.close(resolve));
}
