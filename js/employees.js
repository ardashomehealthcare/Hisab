/* ================= HELPERS ================= */
function dayCount(from,to){
  if(!from&&!to)return '';
  const a=new Date(from||to),b=new Date(to||from);
  return Math.max(1,Math.round((b-a)/86400000)+1);
}
function monthOf(dateStr){return (dateStr||'').slice(0,7);}
function daysInMonth(ym){const [y,m]=ym.split('-').map(Number);return new Date(y,m,0).getDate();}
function anyFilled(vals){return vals.some(v=>String(v||'').trim()!=='');}

/* ================= EMPLOYEE ================= */
let editingEmployeeId='';
function setEmployeeFormMode(editing){
  const submit=document.getElementById('eSubmitBtn'),cancel=document.getElementById('eCancelEditBtn');
  if(submit)submit.textContent=editing?'✔ Save employee changes':'✔ Add employee';
  if(cancel)cancel.style.display=editing?'':'none';
}
function clearEmployeeForm(){
  clear('eName','ePhone','eWageType','eWage','eDuty','eTime','eJoin','eClient','eClientStart','eClientPhone','eClientDeal');
  toggleDutyField();
}
function cancelEmployeeEdit(){
  editingEmployeeId='';
  clearEmployeeForm();
  setEmployeeFormMode(false);
  flash('eMsg','Edit cancelled — the next submit will add a new employee record.',true);
}
function saveEmployee(){
  const stamp=new Date();
  const existing=editingEmployeeId?DB.employees.find(e=>String(e.id)===String(editingEmployeeId)):null;
  if(editingEmployeeId&&!existing){
    flash('eMsg','This employee record is no longer on this device. Nothing was changed.',false);return;
  }
  const rec={id:existing?existing.id:uid(),name:val('eName'),phone:val('ePhone'),wageType:val('eWageType'),
    wageAmount:val('eWage'),dutyHours:val('eWageType')==='daily'?'':val('eDuty'),
    dutyTime:(val('eWageType')!=='daily'&&val('eDuty')==='24')?val('eTime'):'',
    dutyShift:(val('eWageType')!=='daily'&&val('eDuty')==='12')?val('eShift'):'',
    joinDate:val('eJoin'),client:val('eClient'),
    /* these three are the Sheet's own client columns for this employee */
    clientDutyStartDate:val('eClientStart'),clientPhone:val('eClientPhone'),clientDeal:val('eClientDeal'),
    savedAt:existing?String(existing.savedAt||''):stamp.toLocaleString()};
  if(!existing)rec.createdAt=stamp.toISOString();
  if(!anyFilled([rec.name,rec.phone,rec.wageType,rec.wageAmount,rec.dutyHours,rec.dutyTime,rec.dutyShift,rec.joinDate,rec.client,rec.clientDutyStartDate,rec.clientPhone,rec.clientDeal])){
    flash('eMsg','Fill at least one field.',false);return;
  }
  if(existing){
    /* ✎ edits this exact row. Same-name submissions outside edit mode are always new rows. */
    Object.assign(existing,rec);
    touchRec(existing);persist();
    flash('eMsg','Updated employee record for "'+existing.name+'".');
    if(isGoogleConnected())syncAll();
    else{updateSheetStatus();toast('💾 Employee updated on this device — sign in and push to update the Google Sheet.');}
  }else{
    touchRec(rec);
    DB.employees.push(rec);persist();
    flash('eMsg','New employee record added.');
    sendRecord('Employees',rec);
  }
  editingEmployeeId='';
  setEmployeeFormMode(false);
  clearEmployeeForm();
  renderAll();
}
/* The Sheet keeps the client's phone and the agreed deal on the employee's row —
   pull them out of Money Entry the moment the client name is typed, so the
   client columns are never left blank by mistake. */
function prefillClientExtras(){
  const client=val('eClient');
  if(!client)return;
  const ph=document.getElementById('eClientPhone'),dl=document.getElementById('eClientDeal');
  if(ph&&!ph.value){const p=receiptFieldForClient(client,'clientPhone');if(p)ph.value=p;}
  if(dl&&!dl.value){const d=receiptFieldForClient(client,'dealAmount');if(d)dl.value=d;}
}
/* ✎ loads one employee row by its id; submit edits only that row, regardless of name. */
function editEmployee(id){
  const e=DB.employees.find(x=>x.id===id);if(!e)return;
  editingEmployeeId=e.id;
  const set=(el,v)=>{const n=document.getElementById(el);if(n)n.value=v||'';};
  set('eName',e.name);set('ePhone',e.phone);set('eWageType',e.wageType);set('eWage',e.wageAmount);
  set('eDuty',e.dutyHours);
  set('eTime',(e.dutyHours==='24'&&/^\d{1,2}:\d{2}$/.test(String(e.dutyTime||'')))?e.dutyTime:'');
  const sh=document.getElementById('eShift');if(sh)sh.value=(e.dutyShift==='night')?'night':'day';
  set('eJoin',e.joinDate);set('eClient',e.client);
  set('eClientStart',e.clientDutyStartDate);set('eClientPhone',e.clientPhone);set('eClientDeal',e.clientDeal);
  toggleDutyField();
  setEmployeeFormMode(true);
  showTab('emp');
  const box=document.querySelector('#tab-emp .card');
  if(box&&box.scrollIntoView)box.scrollIntoView({block:'start',behavior:'smooth'});
  flash('eMsg','✎ Editing '+e.name+' — save changes to this record, or Cancel edit to add a new one.',true);
}
function toggleDutyField(){
  const daily=val('eWageType')==='daily';
  document.getElementById('eDutyField').style.display=daily?'none':'';
  if(daily)document.getElementById('eDuty').value='';
  const show24=!daily&&val('eDuty')==='24';
  document.getElementById('eTimeField').style.display=show24?'':'none';
  if(!show24)document.getElementById('eTime').value='';
  const show12=!daily&&val('eDuty')==='12';
  document.getElementById('eShiftField').style.display=show12?'':'none';
  if(!show12)document.getElementById('eShift').value='day';
}

/* ================= DUTY / LEAVE ================= */
function saveDutyLeave(type){
  if(type==='leave')return submitLeaveForm();
  const p={emp:'dEmpSel',f:'dFrom',t:'dTo',m:'dMsg'};
  const rec={id:uid(),empName:val(p.emp),type,from:val(p.f),to:val(p.t)||val(p.f),
    fromTime:val('dFromT'),toTime:val('dToT'),client:val('dClient'),savedAt:new Date().toLocaleString()};
  rec.days=dutyDayCount(rec);
  if(!anyFilled([rec.empName,rec.from,rec.to,rec.client])){flash(p.m,'Fill at least one field.',false);return;}
  DB.dutyLeave.push(rec);persist();
  flash(p.m,'Duty entry saved.');
  sendRecord('DutyLeave',rec);
  clear(p.f,p.t);clear('dClient','dFromT','dToT');
  renderAll();
}
/* ---- Leave entry: one form — employee on leave + optional substitute below ---- */
/* A person's name can have several posting rows. Name-based screens use the newest
   active row for that person; if all are ended, use the newest historical row. */
function findEmpByName(name){
  const k=keyOf(name);if(!k)return null;
  const matches=DB.employees.filter(e=>keyOf(e.name)===k);
  const active=matches.filter(e=>!isEmployeeEnded(e));
  const candidates=active.length?active:matches;
  return candidates.reduce((best,e)=>!best||employeeCreatedAtMillis(e)>=employeeCreatedAtMillis(best)?e:best,null);
}
function onLeaveEmpChange(){
  const name=val('lEmpSel');
  const emp=findEmpByName(name);
  const is24=!!(emp&&emp.dutyHours==='24');
  document.getElementById('lTimeFields').style.display=is24?'contents':'none';
  if(!val('lFrom'))document.getElementById('lFrom').value=todayStr();
  if(is24&&emp.dutyTime&&!val('lFromT'))document.getElementById('lFromT').value=emp.dutyTime;
  document.getElementById('lvSubTimeField').style.display=is24?'':'none';
  /* employee already on leave -> show their substitutes, an add-substitute type
     bar and the Join duty button right here; the new-leave fields hide */
  const lv=ongoingLeaveOf(name);
  const joinBox=document.getElementById('lvJoinBox'),leaveArea=document.getElementById('lvLeaveArea');
  if(lv){
    joinBox.style.display='';leaveArea.style.display='none';
    const subs=DB.dutyLeave.filter(x=>x.type==='substitute'&&x.forEmp===lv.empName);
    joinBox.innerHTML=`<div class="dlgInfo">
      <b>${esc(lv.empName)}</b> is <span class="badge red">ON LEAVE</span> since <b>${esc(lv.from)}</b>${lv.fromTime?' at <b>'+esc(lv.fromTime)+'</b>':''} — <b>${liveLeaveDays(lv)}</b> day(s) so far, counted automatically.
      ${subs.length?'<br>'+subs.map(x=>`<span class="subLine" style="display:block;margin-top:4px;">🤝 <b>${esc(x.empName)}</b> since ${esc(x.from)}${x.fromTime?' '+esc(x.fromTime):''} <button class="del" onclick="delRec('dutyLeave','${x.id}')" title="Remove substitute">✕</button></span>`).join(''):''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end;margin-top:10px;">
        <div class="field" style="flex:1;min-width:200px;margin:0;"><label>Add substitute (type name)</label>
          <input id="lvAddName" placeholder="Type any name — new / temporary person OK" oninput="updCardSub('lvAdd','${lv.id}')" autocomplete="off"></div>
        <div class="field" id="lvAddWageField" style="display:none;margin:0;max-width:140px;"><label>₹ / day</label>
          <input id="lvAddWage" type="number" inputmode="numeric" placeholder="600" oninput="updCardSub('lvAdd','${lv.id}')"></div>
        <button class="btn primary" onclick="addCardSub('lvAdd','${lv.id}')">➕ Add substitute</button>
      </div>
      <div class="hint" id="lvAddPrev" style="margin:6px 0 0;"></div>
      <div class="actions" style="margin-top:12px;">
        <button class="btn green" onclick="openJoinDuty('${lv.id}')">🤝 Join duty</button>
      </div>
    </div>`;
  }else{
    joinBox.style.display='none';leaveArea.style.display='';
    updLvSub();
  }
}
/* Live hint + salary preview for the optional substitute inside the leave form */
function updLvSub(){
  const typed=val('lvSubName');
  const hint=document.getElementById('lvSubHint'),prev=document.getElementById('lvPrev');
  const btn=document.getElementById('lBtn');
  const e=typed?findEmpByName(typed):null;
  const hasWage=!!(e&&Number(e.wageAmount)>0);
  document.getElementById('lvSubGrid').style.display=(typed&&!hasWage)?'':'none';
  if(!typed){hint.innerHTML='';prev.innerHTML='';btn.textContent='✔ Employee is on leave';return;}
  btn.textContent='✔ Save leave + substitute';
  const tag=e?subOptionTag(e,''):'';
  hint.innerHTML=e
    ?`✅ <b>${esc(e.name)}</b>${e.client?' • at '+esc(e.client):''}${e.wageAmount?' • '+fmt(e.wageAmount)+(e.wageType==='monthly'?' / month':e.wageType==='daily'?' / day':''):''}${e.dutyHours?' • '+esc(e.dutyHours)+' hr duty':''}${tag?'<br><span style="color:var(--amber);font-weight:600;">Note: '+esc(tag)+'</span>':''}`
    :`ℹ <b>${esc(typed)}</b> is not in the Employees tab — enter a Wage per day so the salary is calculated automatically.`;
  /* salary preview from the form's leave start (+ time) */
  const from=val('lFrom'),ftRaw=val('lFromT');
  if(!from){prev.innerHTML='';return;}
  const empName=e?e.name:typed;
  const ft=(val('lvSubTime')||ftRaw||'');
  const end=todayStr();
  if(end<from){prev.innerHTML='';return;}
  /* a 24-hr duty with a time is estimated by its hours (8 AM → 2 PM = 0.25 day) */
  const days=ft?hoursToDays(hoursBetween(from,ft,end,ft)):dayCount(from,end);
  const c=substitutePay({empName,from,to:end,days,subWage:val('lvSubWage')});
  prev.innerHTML=c.pay!=null
    ?`Substitute salary ${esc(empName)}: <b>≈ ${fmt(c.pay)}</b> <span style="color:var(--muted);font-size:.76rem;">(${c.rule} — updated live, final total at Join duty)</span>`
    :`<span style="color:var(--amber);font-weight:600;">⚠ No wage for ${esc(empName)} yet — type a Wage per day above.</span>`;
}
/* Live hint for the inline add-substitute bar (join box + on-leave card).
   The substitute is recorded from the leave's start (and shift time). */
function updCardSub(p,leaveId){
  const lv=DB.dutyLeave.find(x=>x.id===leaveId);if(!lv)return;
  const typed=val(p+'Name'),prev=document.getElementById(p+'Prev');if(!prev)return;
  const wageField=document.getElementById(p+'WageField');
  const e=typed?findEmpByName(typed):null;
  const hasWage=!!(e&&Number(e.wageAmount)>0);
  if(wageField)wageField.style.display=(typed&&!hasWage)?'':'none';
  if(!typed){prev.innerHTML='';return;}
  if(!e){prev.innerHTML='ℹ <b>'+esc(typed)+'</b> is not in the Employees tab — enter ₹ / day so the salary is calculated automatically.';return;}
  const tag=subOptionTag(e,lv.empName);
  prev.innerHTML='✅ <b>'+esc(e.name)+'</b>'+(e.wageAmount?' • '+fmt(e.wageAmount)+(e.wageType==='monthly'?' / month':e.wageType==='daily'?' / day':''):'')
    +(tag?'<br><span style="color:var(--amber);font-weight:600;">Note: '+esc(tag)+'</span>':'');
}
/* Add the substitute typed in an inline bar (join box / on-leave card) */
function addCardSub(p,leaveId){
  const lv=DB.dutyLeave.find(x=>x.id===leaveId);if(!lv)return;
  const typed=val(p+'Name');
  if(!typed){toast('Type the substitute’s name first.');return;}
  const e=findEmpByName(typed);
  const name=e?e.name:typed;
  if(name===lv.empName){toast('Substitute and the employee on leave cannot be the same person.');return;}
  const ft=lv.fromTime||'';
  const typedWage=Number(val(p+'Wage'))>0?val(p+'Wage'):'';
  const rec={id:uid(),empName:name,type:'substitute',forEmp:lv.empName,from:lv.from,to:'',fromTime:ft,toTime:'',
    days:'',byShifts:ft?true:'',subWage:typedWage,
    /* the Sheet's own columns: the wage agreed for THIS substitute duty —
       the typed per-day rate, else the wage saved on the person's Employees row */
    wageType:typedWage?'daily':String((e&&e.wageType)||''),
    wageAmount:typedWage||String((e&&e.wageAmount)||''),
    client:lv.client||'',savedAt:new Date().toLocaleString()};
  DB.dutyLeave.push(rec);persist();sendRecord('DutyLeave',rec);
  toast('➕ '+name+' added as substitute for '+lv.empName+(rec.client?' at '+rec.client:'')+'.');
  renderAll();
}
function toggleCardSub(boxId){
  const box=document.getElementById(boxId);if(!box)return;
  box.style.display=box.style.display==='none'?'':'none';
  const inp=box.querySelector('input');if(box.style.display!=='none'&&inp)inp.focus();
}
/* ---- On-leave → join-duty → substitute flow ---- */
const isOnLeaveRec=r=>r.type==='leave'&&!r.to&&r.from;
function ongoingLeaveOf(name){return DB.dutyLeave.find(r=>isOnLeaveRec(r)&&r.empName===name);}
function nowTimeStr(){const d=new Date();return String(d.getHours()).padStart(2,'0')+':'+String(d.getMinutes()).padStart(2,'0');}
/* Days of an OPEN leave up to a date (default today) — live counter, ceil so day 1 shows as 1 */
function liveLeaveDays(r,upto){
  const end=upto||todayStr();
  if(!r||!r.from||end<r.from)return 0;
  if(r.fromTime){
    const h=hoursBetween(r.from,r.fromTime,end,r.fromTime);
    return h>0?hoursToDays(h):1;           /* 24-hr duty: part days show as fractions */
  }
  return dayCount(r.from,end);
}
/* Closed copy of an open leave, extended to `end` (range end) so salary counting works while still on leave */
function effLeaveRec(r,end){
  return {...r,to:end,ongoing:true,days:r.fromTime?hoursToDays(hoursBetween(r.from,r.fromTime,end,r.fromTime)):dayCount(r.from,end)};
}
/* Closed copy of an open substitution, extended to `end` — days counted like the
   covered duty (24-hr shifts, using the substitute's own start time when saved,
   else the employee on leave's) */
function effSubRec(r,end){
  if(r.to)return r;
  const lv=DB.dutyLeave.find(x=>x.type==='leave'&&x.empName===r.forEmp&&!x.to);
  const ft=r.fromTime||(lv&&lv.fromTime)||'';
  const days=ft?hoursToDays(hoursBetween(r.from,ft,end,ft)):dayCount(r.from,end);
  return {...r,to:end,days:r.days||days,ongoing:true,byShifts:r.byShifts||!!ft};
}
/* Expected pay for a finished substitution — a per-day wage entered when the
   substitute was added wins (rate agreed for that duty); otherwise the
   SUBSTITUTE's own saved employee wage is used.
   daily: rate × days • monthly: per-day pro-rata (wage ÷ days-in-month × days), split across months */
/* Substitute salary. The rule is read from the DutyLeave row's own columns —
   wageType + wageAmount (a row typed into the Sheet by hand works the same),
   and from from/to/days. If the row carries no rate, the person's Employees row
   is used (wageType + wageAmount); the per-day wage typed in the form is the
   app's own subWage column, kept for older Sheets. */
function substitutePay(sub){
  const emp=findEmpByName(sub.empName);
  /* a row with a time is 24-hr duty → days come from the hours actually covered
     (18 h = 0.75 day); a saved days value wins, else calendar days */
  const empTime=(emp&&emp.dutyHours==='24')?(emp.dutyTime||''):'';
  const st=sub.fromTime||empTime||'',et=sub.toTime||sub.fromTime||empTime||'';
  const hoursCovered=(sub.from&&st)?hoursBetween(sub.from,st,sub.to||sub.from,et):0;
  const days=Number(sub.days)>0
    ? round2(Number(sub.days))
    : (hoursCovered>0?hoursToDays(hoursCovered):dayCount(sub.from,sub.to||sub.from));
  const rowAmount=Number(sub.wageAmount||sub.subWage||0);
  const rowType=String(sub.wageType||'').trim();
  const empAmount=Number((emp&&emp.wageAmount)||0);
  let wage=0,wt='',source='';
  if(rowAmount>0){wage=rowAmount;wt=rowType||'daily';source=' — rate saved on this substitute row';}
  else if(empAmount>0){wage=empAmount;wt=String((emp&&emp.wageType)||'');source=' — from the Employees row';}
  if(!wage||!wt)return {emp,days,pay:null,rule:''};
  if(wt==='daily'){
    return {emp,days,pay:Math.round(wage*days),rule:'₹'+wage.toLocaleString('en-IN')+' / day × '+daysHrsTxt(days,hoursCovered)+source};
  }
  const counts=splitAcrossMonths(sub.from,sub.to||sub.from,days);
  let pay=0;const parts=[];
  Object.keys(counts).sort().forEach(ym=>{
    const p=Math.round(wage/daysInMonth(ym)*counts[ym]);
    pay+=p;
    parts.push('₹'+wage.toLocaleString('en-IN')+' ÷ '+daysInMonth(ym)+' × '+daysHrsTxt(counts[ym],counts[ym]*24));
  });
  return {emp,days,pay,rule:parts.join(' + ')+source};
}
/* Employee goes ON LEAVE — only the start date (+ time for 24-hr duty) is needed.
   The leave stays open until "Join duty" sets the end. A substitute typed in the
   form below is saved in the same Submit. */
function saveLeaveStart(){
  const name=val('lEmpSel'),from=val('lFrom'),fromTime=val('lFromT');
  if(!name||!from){flash('lMsg','Choose the employee and the leave start date.',false);return;}
  const open=ongoingLeaveOf(name);
  if(open){flash('lMsg',name+' is already on leave since '+open.from+(open.fromTime?' '+open.fromTime:'')+' — press "Join duty" for them first.',false);return;}
  const emp=findEmpByName(name);
  const rec={id:uid(),empName:name,type:'leave',from,fromTime,to:'',toTime:'',days:'',
    client:(emp&&emp.client)||'',notes:val('lNote'),
    savedAt:new Date().toLocaleString()};
  DB.dutyLeave.push(rec);persist();
  sendRecord('DutyLeave',rec);
  /* optional substitute typed in the same form — saved together with the leave */
  const typed=val('lvSubName');
  const subEmp=typed?findEmpByName(typed):null;
  const subName=subEmp?subEmp.name:typed;
  if(subName&&subName===name){
    flash('lMsg',name+' is ON LEAVE from '+from+(fromTime?' '+fromTime:'')+'. Substitute skipped — same person.');
  }else if(subName){
    const ft=fromTime?(val('lvSubTime')||fromTime):'';
    const typedWage=Number(val('lvSubWage'))>0?val('lvSubWage'):'';
    const srec={id:uid(),empName:subName,type:'substitute',forEmp:name,from,to:'',fromTime:ft,toTime:'',
      days:'',byShifts:ft?true:'',subWage:typedWage,
      wageType:typedWage?'daily':String((subEmp&&subEmp.wageType)||''),
      wageAmount:typedWage||String((subEmp&&subEmp.wageAmount)||''),
      client:rec.client||'',savedAt:new Date().toLocaleString()};
    DB.dutyLeave.push(srec);persist();sendRecord('DutyLeave',srec);
    flash('lMsg',name+' is ON LEAVE from '+from+(fromTime?' '+fromTime:'')+' — 🤝 '+subName+' saved as substitute.');
  }else{
    flash('lMsg',name+' is ON LEAVE from '+from+(fromTime?' '+fromTime:'')+'. Days will be counted when they join duty.');
  }
  clear('lvSubName','lvSubWage','lvSubTime','lNote');
  document.getElementById('lvSubHint').innerHTML='';
  document.getElementById('lvPrev').innerHTML='';
  document.getElementById('lBtn').textContent='✔ Employee is on leave';
  document.getElementById('lFrom').value=todayStr();
  if(emp&&emp.dutyTime)document.getElementById('lFromT').value=emp.dutyTime;
  renderAll();
  onLeaveEmpChange();
}
/* ---------- Join duty dialog ---------- */
let dlgCtx=null;
function openJoinDuty(id){
  const r=DB.dutyLeave.find(x=>x.id===id);if(!r||!isOnLeaveRec(r))return;
  const emp=findEmpByName(r.empName);
  const is24=!!(emp&&emp.dutyHours==='24');
  dlgCtx={kind:'join',id,is24};
  document.getElementById('dlgTitle').innerHTML='🤝 Join duty — '+esc(r.empName);
  document.getElementById('dlgHint').innerHTML='When did <b>'+esc(r.empName)+'</b> rejoin duty? Leave days are counted from the leave start to this date'+(is24?' &amp; time (24-hr shifts)':'')+'. Any substitute\u2019s duty ends automatically at this date and their salary is calculated.';
  document.getElementById('dlgBody').innerHTML=`
    <div class="dlgInfo">On leave since <b>${esc(r.from)}</b>${r.fromTime?' at <b>'+esc(r.fromTime)+'</b>':''} — <b>${liveLeaveDays(r)}</b> day(s) so far.</div>
    <div class="grid">
      <div class="field"><label>Join duty date</label><input id="jDate" type="date" value="${todayStr()}" onchange="updJoinPreview()"></div>
      ${is24?`<div class="field"><label>Join time (24-hr duty)</label><input id="jTime" type="time" value="${nowTimeStr()}" onchange="updJoinPreview()"></div>`:''}
    </div>
    <div class="hint" id="jPrev" style="margin:10px 0 0;"></div>
    <div class="actions">
      <button class="btn green" onclick="confirmJoinDuty()">✔ Join duty</button>
      <button class="btn ghost" onclick="closeDlg()">Cancel</button>
    </div>`;
  updJoinPreview();showDlg();
}
function updJoinPreview(){
  if(!dlgCtx||dlgCtx.kind!=='join')return;
  const r=DB.dutyLeave.find(x=>x.id===dlgCtx.id);if(!r)return;
  const d=val('jDate'),t=dlgCtx.is24?val('jTime'):'';
  const el=document.getElementById('jPrev');
  if(!d){el.innerHTML='<span style="color:var(--red);">Choose the join duty date.</span>';return;}
  if(d<r.from){el.innerHTML='<span style="color:var(--red);">Join date is before the leave start ('+esc(r.from)+').</span>';return;}
  const days=dutyDayCount({...r,to:d,toTime:t})||1;
  el.innerHTML='Leave will be saved as: <b>'+esc(r.from)+(r.fromTime?' '+esc(r.fromTime):'')+'</b> → <b>'+esc(d)+(t?' '+esc(t):'')+'</b> = <b>'+days+'</b> day'+(days===1?'':'s')+' of leave.';
}
function confirmJoinDuty(){
  if(!dlgCtx||dlgCtx.kind!=='join')return;
  const r=DB.dutyLeave.find(x=>x.id===dlgCtx.id);if(!r)return;
  const d=val('jDate'),t=dlgCtx.is24?val('jTime'):'';
  if(!d||d<r.from){toast('Check the join duty date.');return;}
  /* the duty time saved on the employee's row (24-hr duty) — used for both the
     employee's own leave days and the substitute covering them */
  const lvEmp=findEmpByName(r.empName);
  const et=(lvEmp&&lvEmp.dutyTime)||r.fromTime||'';
  r.to=d;r.toTime=t;
  r.days=dlgCtx.is24
    ? hoursToDays(hoursBetween(r.from,et||r.fromTime,d,t||et||r.fromTime))
    : (dutyDayCount(r)||1);
  /* end substitute duty automatically at the join date — days counted the same way
     (the substitute's own start time when saved, else the employee on leave's), so
     a part shift is paid by its hours */
  const closedSubs=[];
  DB.dutyLeave.forEach(s=>{
    if(s.type==='substitute'&&s.forEmp===r.empName&&!s.to){
      const ft=s.fromTime||r.fromTime||et||'';
      s.to=d;
      s.days=ft?hoursToDays(hoursBetween(s.from,ft,d,t||ft)):dayCount(s.from,d);
      if(ft)s.byShifts=true;
      s.toTime=ft?(t||ft):'';
      closedSubs.push(s);
    }
  });
  persist();closeDlg();
  if(isGoogleConnected()){toast('Updating Google Sheet…');syncAll();}
  renderAll();
  if(closedSubs.length)openJoinSummary(r,closedSubs);   /* substitute salary is calculated automatically */
  else toast('🤝 '+r.empName+' joined duty — '+r.days+' day(s) leave recorded.');
}
/* ---------- Join-duty summary: substitute duty ended + salary calculated automatically ---------- */
function openJoinSummary(leaveRec,subs){
  const items=subs.map(s=>({s,c:substitutePay(s)}));
  const total=items.reduce((t,x)=>t+(x.c.pay||0),0);
  dlgCtx={kind:'summary',items};
  document.getElementById('dlgTitle').innerHTML='🤝 '+esc(leaveRec.empName)+' joined duty';
  document.getElementById('dlgHint').innerHTML='Leave closed: <b>'+esc(leaveRec.from)+(leaveRec.fromTime?' '+esc(leaveRec.fromTime):'')+'</b> → <b>'+esc(leaveRec.to)+(leaveRec.toTime?' '+esc(leaveRec.toTime):'')+'</b> = <b>'+leaveRec.days+'</b> day'+(leaveRec.days===1?'':'s')+' of leave. Substitute duty ended automatically — salary calculated below:';
  document.getElementById('dlgBody').innerHTML=items.map(x=>{
    const s=x.s,c=x.c;
    return `<div class="dlgInfo">
      🤝 <b>${esc(s.empName)}</b> — substitute duty <b>${esc(s.from)}</b> → <b>${esc(s.to)}</b> = <b>${c.days}</b> day${c.days===1?'':'s'}${s.client?' at '+esc(s.client):''}<br>
      ${c.pay!=null
        ?`Substitute salary: <b style="font-size:1.08rem;">${fmt(c.pay)}</b> <span style="color:var(--muted);font-size:.76rem;">(${c.rule})</span>`
        :`<span style="color:var(--amber);font-weight:600;">⚠ Wage not saved for ${esc(s.empName)} — add them in the Employees tab, or delete and re-add the substitute with a Wage per day.</span>`}
    </div>`;
  }).join('')
  +(total?`<div class="field"><label>Payment mode</label><select id="jsMode"><option>Cash</option><option>UPI</option><option>Bank transfer</option><option>Cheque</option></select></div>`:'')
  +`<div class="actions">
    ${total?`<button class="btn green" onclick="recordSubPayments()">💸 Record payment${items.length>1?'s':''} — ${fmt(total)}</button>`:''}
    <button class="btn ghost" onclick="closeDlg()">Skip for now</button>
  </div>`;
  showDlg();
}
/* Record the calculated substitute pay as payments given — lands in All Records,
   Profit/Loss and the substitute's salary balance automatically */
function recordSubPayments(){
  if(!dlgCtx||dlgCtx.kind!=='summary')return;
  const mode=val('jsMode')||'Cash';
  let n=0,total=0;
  dlgCtx.items.forEach(x=>{
    const s=x.s,c=x.c;
    if(c.pay==null)return;
    const summary='Substitute duty for '+s.forEmp+(s.client?' at '+s.client:'')
      +'\n'+s.from+(s.fromTime?' '+s.fromTime:'')+' → '+s.to+' = '+c.days+' day'+(c.days===1?'':'s')
      +'\n'+c.rule+'\nPaid: '+fmt(c.pay)+' ('+mode+')';
    const rec={id:uid(),empName:s.empName,date:s.to||todayStr(),amount:c.pay,
      payType:'Substitute duty '+s.from+' to '+s.to+' (for '+s.forEmp+')',
      mode,periodFrom:s.from,periodTo:s.to,summary,balance:0,savedAt:new Date().toLocaleString()};
    DB.payments.push(rec);sendRecord('EmployeePayments',rec);n++;total+=c.pay;
  });
  persist();closeDlg();renderAll();
  toast(n?'💸 Substitute salary '+fmt(total)+' recorded as paid ('+mode+').':'No payment recorded.');
}
function showDlg(){document.getElementById('dlgOverlay').classList.add('show');}
function closeDlg(){document.getElementById('dlgOverlay').classList.remove('show');dlgCtx=null;}
/* 24-hr time-based day count: 18 Aug 08:00 -> 19 Aug 08:00 = 1 day */
function dutyDayCount(rec){
  if(!rec.from)return '';
  if(!rec.to)return '';   /* open leave — days are counted when the employee joins duty */
  if(rec.fromTime&&rec.to){
    const hrs=hoursBetween(rec.from,rec.fromTime,rec.to,rec.toTime||rec.fromTime);
    if(hrs>0)return hoursToDays(hrs);      /* 8 AM → 8 AM = 1 day • 8 AM → 2 PM = 0.25 */
  }
  return dayCount(rec.from,rec.to);
}
function addDaysStr(dateStr,n){
  const d=new Date(dateStr+'T12:00:00');d.setDate(d.getDate()+n);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');
}
