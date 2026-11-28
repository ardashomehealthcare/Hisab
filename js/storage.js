/* Local books and payment screenshots. The Google Sheet layout is not affected.
   IndexedDB is authoritative after migration; localStorage remains the fallback
   only on browsers that do not support IndexedDB and have never migrated. */
(function(global){
  'use strict';
  const BOOKS_KEY='hisabData_v1';
  const IMAGES_KEY='hisabPayImages_v1';
  const DELETES_KEY='hisabPendingDeletes_v1';
  const BACKEND_KEY='hisabStorageBackend_v1';
  const DB_NAME='hisabLocalData';
  const BOOK_STORE='state';
  const IMAGE_STORE='images';
  const STATE_KEY='books';
  const FIELDS=['employees','dutyLeave','payments','receipts','expenses'];

  function emptyBooks(){return {employees:[],dutyLeave:[],payments:[],receipts:[],expenses:[]};}
  function clone(value){return JSON.parse(JSON.stringify(value,(k,v)=>k==='_sending'?undefined:v));}
  function normalizeBooks(value){
    if(!value||typeof value!=='object'||!Array.isArray(value.employees))throw new Error('The existing records could not be read. They were not changed.');
    const books={};
    FIELDS.forEach(k=>{
      if(value[k]!==undefined&&!Array.isArray(value[k]))throw new Error('The existing '+k+' records could not be read. They were not changed.');
      books[k]=value[k]||[];
    });
    return books;
  }
  function normalizeDeletes(value){
    if(!value)return {};
    if(typeof value!=='object'||Array.isArray(value))throw new Error('The pending-deletions list could not be read. Nothing was changed.');
    return value;
  }
  function readLegacy(storage){
    const rawBooks=storage.getItem(BOOKS_KEY),rawImages=storage.getItem(IMAGES_KEY),rawDeletes=storage.getItem(DELETES_KEY);
    let books=emptyBooks(),images={},deletions={};
    try{
      if(rawBooks!==null)books=normalizeBooks(JSON.parse(rawBooks));
      if(rawImages!==null){
        images=JSON.parse(rawImages);
        if(!images||typeof images!=='object'||Array.isArray(images))throw new Error('invalid images');
      }
      if(rawDeletes!==null)deletions=normalizeDeletes(JSON.parse(rawDeletes));
    }catch(e){throw new Error('Existing browser records or screenshots could not be read. Nothing was changed; do not clear browser data.');}
    return {books,images,deletions,rawBooks,rawImages,rawDeletes};
  }
  /* Only used to detect an older app changing localStorage during migration. */
  function fingerprint(value){
    const s=value===null?'\u0000':String(value);let a=2166136261,b=5381;
    for(let i=0;i<s.length;i++){const c=s.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;}
    return s.length+':'+(a>>>0)+':'+(b>>>0);
  }
  function legacyFingerprint(legacy){
    return [fingerprint(legacy.rawBooks),fingerprint(legacy.rawImages),fingerprint(legacy.rawDeletes)].join('|');
  }
  function errorForConflict(){
    const e=new Error('Another Hisab tab changed these records. Download your current records, then close other tabs and reload.');
    e.name='StorageConflictError';return e;
  }
  function notify(callback,state,error){if(callback)callback({state,error:error||null});}

  /* Unsupported IndexedDB only: preserve the old synchronous behavior, with
     visible errors and retained in-memory changes if localStorage is full. */
  function legacyManager(storage,onState){
    if(storage.getItem(BACKEND_KEY)==='indexeddb')throw new Error('This device previously moved its data to IndexedDB, but IndexedDB is unavailable. Nothing was changed. Retry in the same browser; do not clear site data.');
    const legacy=readLegacy(storage);
    let books=clone(legacy.books),deletions=clone(legacy.deletions),images=clone(legacy.images);
    let booksDirty=false,deletesDirty=false,imagesDirty=false,lastError=null,snapshotFailed=false;
    function writeDirty(){
      try{
        if(booksDirty){storage.setItem(BOOKS_KEY,JSON.stringify(books));booksDirty=false;}
        if(deletesDirty){
          if(Object.keys(deletions).length)storage.setItem(DELETES_KEY,JSON.stringify(deletions));
          else storage.removeItem(DELETES_KEY);
          deletesDirty=false;
        }
        if(imagesDirty){
          if(Object.keys(images).length)storage.setItem(IMAGES_KEY,JSON.stringify(images));
          else storage.removeItem(IMAGES_KEY);
          imagesDirty=false;
        }
        lastError=null;notify(onState,'saved');
      }catch(e){lastError=e;notify(onState,'error',e);}
    }
    function update(snapshot,change){
      try{books=clone(snapshot.books);deletions=clone(snapshot.deletions||{});snapshotFailed=false;}
      catch(e){snapshotFailed=true;lastError=e;notify(onState,'error',e);return;}
      booksDirty=true;deletesDirty=true;
      if(change){
        if(change.clear){images={};imagesDirty=true;}
        if(change.id!==undefined){
          if(change.value===null)delete images[change.id];else images[change.id]=change.value;
          imagesDirty=true;
        }
      }
      writeDirty();
    }
    return {
      backend:'localStorage',books,deletions,
      save:update,
      getImage:id=>Promise.resolve(images[id]||''),
      flush:async()=>{if(lastError)throw lastError;},
      retry:async()=>{if(snapshotFailed)throw lastError;writeDirty();if(lastError)throw lastError;},
      dirty:()=>!!(booksDirty||deletesDirty||imagesDirty||lastError)
    };
  }

  function openDatabase(indexedDB){
    return new Promise((resolve,reject)=>{
      let done=false;
      const timer=setTimeout(()=>{if(!done){done=true;reject(new Error('Opening device storage took too long. Close other Hisab tabs and retry.'));}},10000);
      let req;
      try{req=indexedDB.open(DB_NAME,1);}catch(e){clearTimeout(timer);reject(e);return;}
      req.onupgradeneeded=()=>{
        const db=req.result;
        if(!db.objectStoreNames.contains(BOOK_STORE))db.createObjectStore(BOOK_STORE);
        if(!db.objectStoreNames.contains(IMAGE_STORE))db.createObjectStore(IMAGE_STORE);
      };
      req.onerror=()=>{if(!done){done=true;clearTimeout(timer);reject(req.error||new Error('Could not open device storage.'));}};
      req.onblocked=()=>{if(!done){done=true;clearTimeout(timer);reject(new Error('Device storage is blocked by another tab. Close other Hisab tabs and retry.'));}};
      req.onsuccess=()=>{
        if(done){req.result.close();return;}
        done=true;clearTimeout(timer);resolve(req.result);
      };
    });
  }

  /* The first write of the books, pending deletions, and every old screenshot is
     one IndexedDB transaction. Old keys are removed only AFTER it commits. */
  function readOrMigrate(db,storage){
    const marker=storage.getItem(BACKEND_KEY);
    const legacy=readLegacy(storage);
    if(marker==='indexeddb'&&(legacy.rawBooks!==null||legacy.rawImages!==null||legacy.rawDeletes!==null)){
      throw new Error('An older Hisab version saved records after this device migrated. Close other tabs and save a backup from the older version before continuing. Nothing was changed.');
    }
    return new Promise((resolve,reject)=>{
      let record,problem;
      let tx;
      try{tx=db.transaction([BOOK_STORE,IMAGE_STORE],'readwrite');}catch(e){reject(e);return;}
      const store=tx.objectStore(BOOK_STORE),req=store.get(STATE_KEY);
      req.onsuccess=()=>{
        try{
          record=req.result;
          if(record){
            record.books=normalizeBooks(record.books);
            record.deletions=normalizeDeletes(record.deletions);
            if(!Number.isSafeInteger(record.revision))throw new Error('The device storage revision could not be read.');
            if(marker!=='indexeddb'&&(legacy.rawBooks!==null||legacy.rawImages!==null||legacy.rawDeletes!==null)
              &&record.migrationSource!==legacyFingerprint(legacy)){
              throw new Error('Records changed in an older Hisab tab during migration. Close other tabs and back up the older records. Nothing was deleted.');
            }
          }else{
            if(marker==='indexeddb')throw new Error('Previously migrated records were not found in IndexedDB. Nothing was changed; do not clear browser data.');
            record={books:clone(legacy.books),deletions:clone(legacy.deletions),revision:0,migrationSource:legacyFingerprint(legacy)};
            store.put(record,STATE_KEY);
            const images=tx.objectStore(IMAGE_STORE);
            Object.keys(legacy.images).forEach(id=>images.put(legacy.images[id],id));
          }
        }catch(e){problem=e;tx.abort();}
      };
      req.onerror=()=>{problem=req.error;};
      tx.onabort=()=>reject(problem||tx.error||new Error('The device storage migration was cancelled.'));
      tx.onerror=()=>{};
      tx.oncomplete=()=>{
        try{
          if(marker!=='indexeddb'){
            const now=readLegacy(storage),currentMarker=storage.getItem(BACKEND_KEY);
            const alreadyFinalized=currentMarker==='indexeddb';
            /* Another tab can finish the same migration while our transaction
               is queued. Empty old keys are safe in that case; changed ones
               are not. */
            if(!alreadyFinalized&&legacyFingerprint(now)!==legacyFingerprint(legacy))
              throw new Error('An older Hisab tab changed records during migration. Close it and back up its data; nothing was deleted.');
            if(alreadyFinalized&&((now.rawBooks!==null&&now.rawBooks!==legacy.rawBooks)
              ||(now.rawImages!==null&&now.rawImages!==legacy.rawImages)
              ||(now.rawDeletes!==null&&now.rawDeletes!==legacy.rawDeletes)))
              throw new Error('An older Hisab tab changed records during migration. Close it and back up its data; nothing was deleted.');
            /* If this marker cannot be written, no legacy key is removed and the
               app does not begin accepting edits. A later attempt can finish. */
            if(!alreadyFinalized)storage.setItem(BACKEND_KEY,'indexeddb');
            if(legacy.rawBooks!==null&&storage.getItem(BOOKS_KEY)===legacy.rawBooks)storage.removeItem(BOOKS_KEY);
            if(legacy.rawImages!==null&&storage.getItem(IMAGES_KEY)===legacy.rawImages)storage.removeItem(IMAGES_KEY);
            if(legacy.rawDeletes!==null&&storage.getItem(DELETES_KEY)===legacy.rawDeletes)storage.removeItem(DELETES_KEY);
          }
          resolve(record);
        }catch(e){reject(e);}
      };
    });
  }

  function indexedManager(db,record,onState){
    let revision=record.revision,pending=null,running=null,scheduled=false,failure=null,snapshotFailed=false;
    function isDirty(){return !!(pending||running||failure);}
    function schedule(){
      if(scheduled||running||failure||!pending)return;
      scheduled=true;Promise.resolve().then(()=>{scheduled=false;drain();});
    }
    function save(snapshot,change){
      let clean;
      try{clean=clone(snapshot);snapshotFailed=false;}catch(e){snapshotFailed=true;failure=e;notify(onState,'error',e);return;}
      if(!pending)pending={snapshot:clean,clear:false,images:new Map()};
      else pending.snapshot=clean;
      if(change){
        if(change.clear){pending.clear=true;pending.images.clear();}
        if(change.id!==undefined)pending.images.set(String(change.id),change.value);
      }
      if(!failure){notify(onState,'saving');schedule();}
    }
    function commit(batch){
      return new Promise((resolve,reject)=>{
        let tx,problem;
        try{tx=db.transaction([BOOK_STORE,IMAGE_STORE],'readwrite');}catch(e){reject(e);return;}
        const store=tx.objectStore(BOOK_STORE),req=store.get(STATE_KEY);
        req.onsuccess=()=>{
          const current=req.result;
          if(!current||current.revision!==revision){problem=errorForConflict();tx.abort();return;}
          store.put({books:batch.snapshot.books,deletions:batch.snapshot.deletions||{},revision:revision+1,migrationSource:current.migrationSource},STATE_KEY);
          const imgs=tx.objectStore(IMAGE_STORE);
          if(batch.clear)imgs.clear();
          batch.images.forEach((value,id)=>{if(value===null)imgs.delete(id);else imgs.put(value,id);});
        };
        req.onerror=()=>{problem=req.error;};
        tx.onerror=()=>{};
        tx.onabort=()=>reject(problem||tx.error||new Error('The device could not save these changes.'));
        tx.oncomplete=()=>{revision++;resolve();};
      });
    }
    function restore(batch){
      if(!pending){pending=batch;return;}
      if(!pending.clear){
        const images=new Map(batch.images);
        pending.images.forEach((v,k)=>images.set(k,v));
        pending.images=images;pending.clear=batch.clear;
      }
    }
    function drain(){
      if(running||failure||!pending)return;
      const batch=pending;pending=null;
      running=commit(batch).then(()=>{
        if(!pending&&!failure)notify(onState,'saved');
      },e=>{
        restore(batch);failure=e;
        notify(onState,e&&e.name==='StorageConflictError'?'conflict':'error',e);
      }).then(()=>{running=null;if(pending&&!failure)schedule();});
    }
    function externalConflict(){
      if(!failure){failure=errorForConflict();notify(onState,'conflict',failure);}
    }
    function verifyRevision(){
      return new Promise((resolve,reject)=>{
        let tx;
        try{tx=db.transaction(BOOK_STORE,'readonly');}catch(e){reject(e);return;}
        const req=tx.objectStore(BOOK_STORE).get(STATE_KEY);
        req.onsuccess=()=>{
          if(!req.result||req.result.revision!==revision){externalConflict();reject(failure);}
          else resolve();
        };
        req.onerror=()=>reject(req.error||new Error('Could not check device storage.'));
      });
    }
    async function flush(){
      /* Allow a submit to queue its books and screenshot in the same turn. */
      await Promise.resolve();
      for(;;){
        while(pending||running){
          if(failure)throw failure;
          if(!running)drain();
          if(running)await running;
        }
        if(failure)throw failure;
        /* A second tab may have committed even when this one had no pending save.
           Check before a backup, sync, reload, or image read uses stale books. */
        try{await verifyRevision();}
        catch(e){
          if(!failure){failure=e;notify(onState,'error',e);}
          throw failure;
        }
        if(!pending&&!running&&!failure)return;
      }
    }
    async function getImage(id){
      await flush();
      return new Promise((resolve,reject)=>{
        let tx;
        try{tx=db.transaction(IMAGE_STORE,'readonly');}catch(e){reject(e);return;}
        const req=tx.objectStore(IMAGE_STORE).get(String(id));
        req.onsuccess=()=>resolve(req.result||'');
        req.onerror=()=>reject(req.error||new Error('Could not read the screenshot.'));
      });
    }
    db.onversionchange=()=>{
      db.close();failure=new Error('Device storage was updated in another tab. Download a backup and reload.');
      notify(onState,'error',failure);
    };
    return {
      backend:'indexeddb',books:record.books,deletions:record.deletions,
      save,getImage,flush,dirty:isDirty,externalConflict,
      retry:async()=>{if(snapshotFailed||(failure&&failure.name==='StorageConflictError'))throw failure;failure=null;schedule();await flush();},
      close:()=>db.close()
    };
  }
  async function open(indexedDB,storage,onState){
    const db=await openDatabase(indexedDB);
    try{return indexedManager(db,await readOrMigrate(db,storage),onState);}
    catch(e){db.close();throw e;}
  }
  global.HisabStorage={open,legacy:legacyManager,keys:{books:BOOKS_KEY,images:IMAGES_KEY,deletions:DELETES_KEY,backend:BACKEND_KEY},databaseName:DB_NAME};
})(window);
