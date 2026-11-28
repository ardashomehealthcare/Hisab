/* Start only after the on-device books have been opened or safely migrated. */
function finishAppStartup(){
  loadAuth();
  /* Device overrides still win over config.js, as before. */
  (function(){const st=readStoredConfig();if(st)applySettings(st.cid,st.sid,st.bid);
    const ov=regSheetId(storeItem(SID_KEY));if(ov)setSheetId(ov);
  })();
  document.getElementById('sTo').value=todayStr();
  document.getElementById('lFrom').value=todayStr();
  document.getElementById('plMonth').value=todayStr().slice(0,7);
  document.getElementById('cbFrom').value=todayStr().slice(0,8)+'01';
  document.getElementById('cbTo').value=todayStr();
  /* Existing column-layout repair remains exactly the same. */
  (function(){
    const r=repairShiftedRecords();
    if(!r.total)return;
    const list=Object.keys(r.per).map(s=>s+' '+r.per[s]).join(', ');
    flash('shMsg','🛠 Corrected '+r.total+' record'+(r.total===1?'':'s')+' that were saved one column out ('+list+'). Press 🔄 Push app data to Sheet to write the corrected rows.');
    setTimeout(()=>toast('🛠 '+r.total+' row'+(r.total===1?'':'s')+' were one column out — corrected. See the Google Sheet tab'),1000);
  })();
  updateSheetStatus();renderAll();setupUI();
  const shell=document.getElementById('appShell');if(shell)shell.inert=false;
  const install=document.getElementById('installApp');if(install&&window._hisabInstallPrompt)install.hidden=false;
  const overlay=document.getElementById('storageStartup');if(overlay)overlay.hidden=true;
  maybeAutoOpenReminder();
  autoLoadIncludedDataOnce();
  checkShippedData();
  autoLoadFromSheet();
  if(configLooksOff())setTimeout(()=>{recheckConfigFile().then(ch=>{if(ch&&ch.length)autoLoadFromSheet();});},1200);
  registerAppWorker();
}
function storageStartupError(error){
  const message=document.getElementById('storageStartupMessage'),retry=document.getElementById('storageStartupRetry');
  if(message)message.textContent='Could not open your device records. '+((error&&error.message)||'Close other Hisab tabs and retry.')+' Do not clear browser data.';
  if(retry)retry.hidden=false;
  try{const backup=document.getElementById('storageLegacyExport');if(backup)backup.hidden=localStorage.getItem(KEY)===null;}catch(e){}
}
function exportLegacyRecords(){
  try{
    const raw=localStorage.getItem(KEY);if(raw===null)return;
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob([raw],{type:'application/json'}));
    link.href=url;link.download='hisab-previous-records.json';link.click();
    setTimeout(()=>URL.revokeObjectURL(url),5000);
  }catch(e){storageStartupError(new Error('Could not download the previous records.'));}
}
function useStorage(manager){
  storageManager=manager;
  if(window.addEventListener)window.addEventListener('storage',e=>{
    if(manager.backend==='indexeddb'&&e.newValue!==null&&
      [KEY,PAY_IMG_KEY,PENDING_DEL_KEY].includes(e.key))manager.externalConflict();
  });
  DB=manager.books;
  PENDING_DELETE_STATE=manager.deletions||{};
  showStorageState({state:'saved'});
  finishAppStartup();
}
function startDeviceStorage(){
  if(window._hisabScriptFailed)return;
  try{
    if(!window.HisabStorage)throw new Error('An app file could not be loaded. Connect to the internet and reload.');
    const idb=window.indexedDB;
    if(!idb){useStorage(window.HisabStorage.legacy(localStorage,showStorageState));return;}
    window.HisabStorage.open(idb,localStorage,showStorageState).then(useStorage).catch(storageStartupError);
  }catch(e){storageStartupError(e);}
}

/* An installed worker keeps one coherent version of the app shell. New
   versions wait until the user explicitly updates, never mid-entry. */
let appWorkerRegistration=null,appUpdateApplying=false,hadAppController=false;
function showAppUpdate(){const el=document.getElementById('appUpdate');if(el)el.hidden=false;}
function showOfflineReady(ok){
  const el=document.getElementById('offlineReady');if(!el)return;
  el.hidden=false;el.textContent=ok?'📴 Offline app ready':'⚠ Offline app not installed';
  el.title=ok?'The app shell is saved; Google sync still needs internet.':'Connect to the internet and reopen Hisab to install the offline app.';
}
async function installHisab(){
  const prompt=window._hisabInstallPrompt;if(!prompt)return;
  window._hisabInstallPrompt=null;
  const button=document.getElementById('installApp');if(button)button.hidden=true;
  try{await prompt.prompt();}catch(e){toast('Could not open the install prompt. Use your browser menu to install Hisab.');}
}
function registerAppWorker(){
  if(!navigator.serviceWorker||!(location.protocol==='https:'||location.hostname==='localhost'||location.hostname==='127.0.0.1'))return;
  hadAppController=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(appUpdateApplying){location.reload();return;}
    if(hadAppController){appVersionStale=true;showAppUpdate();}
    hadAppController=true;
  });
  navigator.serviceWorker.register('sw.js',{scope:'./',updateViaCache:'none'}).then(reg=>{
    appWorkerRegistration=reg;
    if(reg.waiting&&navigator.serviceWorker.controller)showAppUpdate();
    function watchWorker(worker){
      if(!worker)return;
      worker.addEventListener('statechange',()=>{
        if(worker.state==='installed'&&navigator.serviceWorker.controller)showAppUpdate();
        if(worker.state==='redundant'&&!navigator.serviceWorker.controller)showOfflineReady(false);
      });
    }
    watchWorker(reg.installing);
    reg.addEventListener('updatefound',()=>watchWorker(reg.installing));
    navigator.serviceWorker.ready.then(()=>showOfflineReady(true)).catch(()=>showOfflineReady(false));
    /* A check on every app open avoids leaving a cache-first shell stale. */
    if(reg.update)reg.update().catch(()=>{});
  }).catch(()=>showOfflineReady(false));
}
async function applyAppUpdate(){
  if(pushPromise||backupPromise||['employees','dutyLeave','payments','receipts','expenses'].some(k=>DB[k].some(r=>r&&r._sending))){
    toast('Wait for the Google Sheet sync to finish before updating.');return;
  }
  if(!confirm('Update Hisab now? Save or finish any open forms first; the app will reload.'))return;
  try{await waitForStorage();}catch(e){toast('⚠ Save on this device first; see the storage warning.');return;}
  const waiting=appWorkerRegistration&&appWorkerRegistration.waiting;
  if(waiting){appUpdateApplying=true;waiting.postMessage({type:'SKIP_WAITING'});}
  else location.reload();
}
startDeviceStorage();
