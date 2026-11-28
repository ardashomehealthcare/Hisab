/* ================= SALARY CALC ================= */
let lastSalary=null;
let payInvData=null;   // current payment-receipt data (preview / reprint)
let payInvImg='';      // pending online-payment screenshot (data URL) for the receipt
let moneyImgPending=false; // the screenshot was picked in the Money-Entry form, so Generate receipt keeps it
const PAY_IMG_KEY='hisabPayImages_v1';
/* Screenshots live in their own IndexedDB records, fetched only when a
   receipt is reopened. Older browsers keep using the legacy localStorage map. */
function savePayImg(id,dataUrl){
  if(storageManager){storageManager.save(storageSnapshot(),{id:String(id),value:dataUrl});return;}
  try{const m=JSON.parse(localStorage.getItem(PAY_IMG_KEY)||'{}');m[id]=dataUrl;localStorage.setItem(PAY_IMG_KEY,JSON.stringify(m));}
  catch(e){showStorageState({state:'error',error:e});}
}
function getPayImg(id){
  if(storageManager)return storageManager.getImage(String(id));
  try{const m=JSON.parse(localStorage.getItem(PAY_IMG_KEY)||'{}');return Promise.resolve(m[id]||'');}catch(e){return Promise.reject(e);}
}
function delPayImg(id){
  if(storageManager){storageManager.save(storageSnapshot(),{id:String(id),value:null});return;}
  try{const m=JSON.parse(localStorage.getItem(PAY_IMG_KEY)||'{}');if(m[id]){delete m[id];localStorage.setItem(PAY_IMG_KEY,JSON.stringify(m));}}catch(e){showStorageState({state:'error',error:e});}
}
let payImageRequest=0,payImageStatus='ready';
function payImageReady(){
  if(payImageStatus==='ready')return true;
  toast(payImageStatus==='loading'?'⏳ Loading the saved screenshot — try again in a moment.':'⚠ Could not read the saved screenshot. Reopen this receipt and retry.');
  return false;
}
/* Does a duty/leave record overlap the chosen date range? An open leave or
   open substitution (no "to" yet) extends up to the end of the range. */
function overlaps(r,from,to){
  const rf=r.from,rt=r.to||((r.type==='leave'||r.type==='substitute')?to:r.from);
  return rf&&rt&&rf<=to&&rt>=from;
}
/* "3" / "2 days" / "3 days and 6 hours" → 3 / 2 / 3.25 (rows written by the old
   script carry day counts in these shapes — Number() alone would give NaN) */
function daysNumOf(v){
  if(typeof v==='number')return v>0?v:0;
  const nums=String(v??'').match(/\d+(\.\d+)?/g);
  if(!nums||!nums.length)return 0;
  let d=parseFloat(nums[0]);
  if(nums[1]&&/hour/i.test(String(v)))d+=parseFloat(nums[1])/24;
  return d>0?d:0;
}
/* All YYYY-MM-DD dates a record covers, clipped to [from,to].
   A saved day count wins for substitute / leave rows (it is the billed truth —
   e.g. 27→30 Aug at "3 days" counts 27, 28, 29, not 4 calendar dates). */
function recordDates(r,from,to){
  const set=new Set();
  if(!r.from)return set;
  const saved=daysNumOf(r.days);
  const n=(saved>0&&(r.type==='substitute'||r.type==='leave'||r.fromTime||r.byShifts))
    ?Math.round(saved)
    :dayCount(r.from,r.to||r.from);
  for(let i=0;i<n;i++){
    const ds=addDaysStr(r.from,i);
    if(ds<from||ds>to)continue;
    set.add(ds);
  }
  return set;
}
function groupByMonth(dateSet){
  const m={};
  dateSet.forEach(d=>{const ym=d.slice(0,7);m[ym]=(m[ym]||0)+1;});
  return m;
}
/* Split a whole number of days across the calendar months of [from,to] (proportional, last month absorbs rounding) */
function splitAcrossMonths(from,to,total){
  const out={},cal=dayCount(from,to);
  if(cal<=0||total<=0)return out;
  const counts={};
  for(let d=from;d<=to;d=addDaysStr(d,1)){const ym=d.slice(0,7);counts[ym]=(counts[ym]||0)+1;}
  const yms=Object.keys(counts).sort();let assigned=0;
  yms.forEach((ym,i)=>{
    const v=(i===yms.length-1)?total-assigned:Math.round(total*counts[ym]/cal);
    assigned+=v;out[ym]=v;
  });
  return out;
}
/* 24-hr shift count between two datetimes (8 AM → 8 AM = 1 day). Falls back to inclusive calendar days without a time. */
function shiftCount(fromStr,fromTime,toStr,toTime){
  if(fromTime){
    const start=new Date(fromStr+'T'+fromTime);
    const end=new Date(toStr+'T'+(toTime||fromTime));
    const hrs=(end-start)/3600000;
    if(hrs>0)return Math.max(1,Math.round(hrs/24));
  }
  return dayCount(fromStr,toStr);
}

/* ================= 24-HOUR DUTY — PAID ACCORDING TO HOURS =================
   A 24-hour duty is one day when it runs a full shift (8 AM → next day 8 AM).
   When it does not — the employee joins mid-shift, the duty ends at 2 PM, or a
   substitute covers only 18 hours — the day count becomes a fraction of a day
   and the money follows the hours:
        per-day  : rate ÷ 24 × hours
        monthly  : wage ÷ days-in-month ÷ 24 × hours
   Both come out of the same number: hours ÷ 24 = days (e.g. 18 h = 0.75 day). */
function hoursBetween(from,fromTime,to,toTime){
  if(!from||!to)return 0;
  const a=new Date(from+'T'+(fromTime||'00:00')),b=new Date(to+'T'+(toTime||fromTime||'00:00'));
  const h=(b-a)/36e5;
  return h>0?h:0;
}
const round2=n=>Math.round(Number(n||0)*100)/100;
/* whole hours → days, never below about one hour of duty */
const hoursToDays=h=>Math.max(0.04,Math.round((Number(h)||0)/24*100)/100);
function hrsTxt(h){const v=round2(h);return v+' hr'+(Math.abs(v-1)<0.01?'':'s');}
/* "0.75 day (18 hrs)" — a part day always shows its hours */
function daysHrsTxt(days,hours){
  const d=round2(days);
  if(Math.abs(d-Math.round(d))<0.01)return d+' day'+(Math.round(d)===1?'':'s');
  return d+' day'+(d===1?'':'s')+' ('+hrsTxt(hours||d*24)+')';
}
/* Days one duty/leave row covers inside [from,to]. Rows that carry a time (24-hr
   duty) are counted in hours, so a part-shift counts as its fraction. */
function rowDaysInRange(r,from,to,empTime){
  const rs=r.from,re=r.to||r.from;
  if(!rs||!re)return 0;
  const s=rs<from?from:rs,e=re>to?to:re;
  if(s>e)return 0;
  const st=r.fromTime||empTime||'',et=r.toTime||r.fromTime||empTime||'';
  if(st){
    const h=hoursBetween(s,st,e,et);
    if(h>0)return hoursToDays(h);
  }
  return dayCount(s,e);
}
/* Starting "From" date: last salary payment date, or joining date for a new hire (no salary paid yet),
   or the earliest duty/substitute record for manually-added substitutes with no employee record */
function salaryFromDate(name,emp){
  const pays=DB.payments.filter(p=>p.empName===name&&p.date&&/salary/i.test(p.payType||''))
    .sort((a,b)=>String(b.date).localeCompare(String(a.date)));
  if(pays.length)return pays[0].date;             // existing employee → last salary paid
  /* duty started on the earlier of the joining date and the client duty start date */
  const starts=[emp&&emp.joinDate,emp&&emp.clientDutyStartDate].filter(Boolean).sort();
  if(starts.length)return starts[0];
  const first=DB.dutyLeave.filter(r=>r.empName===name&&r.from&&r.type!=='endEmployeeDuty'&&r.type!=='endClientDuty')
    .sort((a,b)=>String(a.from).localeCompare(String(b.from)))[0];
  if(first)return first.from;                     // substitute-only person → first recorded duty
  return '';                                      // unknown → let user pick manually
}
/* Quick action from the Salary Calculator: send a manually-added substitute's name
   to the Employees form so their wage can be saved (then Calculate again) */
function addSubstituteToEmployees(name){
  showTab('emp');
  document.getElementById('eName').value=name;
  const first=DB.dutyLeave.filter(r=>r.empName===name&&r.from&&r.type==='substitute')
    .sort((a,b)=>String(a.from).localeCompare(String(b.from)))[0];
  if(first&&!document.getElementById('eJoin').value)document.getElementById('eJoin').value=first.from;
  document.getElementById('eName').focus();
  toast('Enter the wage details and submit — then come back and Calculate again.');
}
/* Toggle 24-hr time fields + auto-fill From date when employee changes in salary calc */
function onSalaryEmpChange(){
  const name=val('sEmpSel');
  const emp=findEmpByName(name);
  const is24=!!(emp&&emp.dutyHours==='24');
  document.getElementById('sTimeFields').style.display=is24?'contents':'none';
  if(!is24){clear('sFromT','sToT');}
  else{
    const t0=emp.dutyTime||'';
    if(!val('sFromT'))document.getElementById('sFromT').value=t0;
    if(!val('sToT'))document.getElementById('sToT').value=val('sFromT')||t0;
  }
  document.getElementById('sFrom').value=salaryFromDate(name,emp);
  if(!val('sTo'))document.getElementById('sTo').value=todayStr();
}
function prevMonthStr(ym){const [y,m]=ym.split('-').map(Number);const d=new Date(y,m-2,1);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');}
function monthLabel(ym){const [y,m]=ym.split('-').map(Number);return new Date(y,m-1,1).toLocaleString('en-IN',{month:'long',year:'numeric'});}
/* Build the plain-text copy message: duty & leave details (from → to), day totals, and balance to pay (no salary figure) */
function buildSalaryMessage(name,from,to,dutyRecs,leaveRecs,dutyDays,leaveDays,bal,assumed){
  const lines=[];
  lines.push('Salary details — '+name);
  lines.push('Period: '+from+' to '+to);
  lines.push('');
  lines.push('Duty:');
  if(assumed&&!dutyRecs.length){
    lines.push('- '+from+(from!==to?' to '+to:''));
  }else{
    dutyRecs.forEach(r=>{
      let l='- '+r.from;
      if(r.fromTime)l+=' '+r.fromTime;
      if(r.ongoing)l+=' to still ongoing';
      else{
        if(r.to&&r.to!==r.from)l+=' to '+r.to;
        if(r.toTime)l+=' '+r.toTime;
      }
      if(r.type==='substitute')l+=' (substitute)';
      lines.push(l);
    });
  }
  lines.push('Total duty days: '+dayWord(dutyDays));
  lines.push('');
  lines.push('Leave:');
  if(leaveRecs.length){
    leaveRecs.forEach(r=>{
      let l='- '+r.from;
      if(r.fromTime)l+=' '+r.fromTime;
      if(r.ongoing)l+=' to still on leave';
      else{
        if(r.to&&r.to!==r.from)l+=' to '+r.to;
        if(r.toTime)l+=' '+r.toTime;
      }
      lines.push(l);
    });
  }else{
    lines.push('- none');
  }
  lines.push('Total leave days: '+dayWord(leaveDays));
  lines.push('');
  lines.push(bal>=0?('Balance to pay: '+fmt(bal)):('Overpaid / advance: '+fmt(Math.abs(bal))));
  return lines.join('\n');
}
function fallbackCopy(txt){
  const ta=document.createElement('textarea');
  ta.value=txt;ta.style.position='fixed';ta.style.top='0';ta.style.left='0';ta.style.opacity='0';
  document.body.appendChild(ta);ta.focus();ta.select();
  let ok=false;
  try{ok=document.execCommand('copy');}catch(e){}
  document.body.removeChild(ta);
  toast(ok?'✅ Copied to clipboard':'❌ Copy failed — please select the text manually.');
}
function copyText(txt){
  if(navigator.clipboard&&navigator.clipboard.writeText){
    navigator.clipboard.writeText(txt).then(()=>toast('✅ Copied to clipboard'),()=>fallbackCopy(txt));
  }else fallbackCopy(txt);
}
function copySalaryMessage(){
  if(!lastSalary||!lastSalary.copyText){toast('Calculate salary first.');return;}
  copyText(lastSalary.copyText);
}
/* When must this employee's duty be counted from? The columns answer it:
   joinDate and clientDutyStartDate on the Employees row (earlier one wins), or
   the first duty/substitute row of that person. Clipped to the chosen period. */
function dutyWindowStart(name,emp,from,to){
  const list=[emp&&emp.joinDate,emp&&emp.clientDutyStartDate];
  DB.dutyLeave.forEach(r=>{
    if(r.empName===name&&r.from&&r.type!=='leave'&&r.type!=='endEmployeeDuty'&&r.type!=='endClientDuty')list.push(r.from);
  });
  const s=list.filter(Boolean).sort()[0]||'';
  return s?(s>from?s:from):'';
}
/* When did it stop? The endEmployeeDuty row of that person, or the endClientDuty
   row of the client they were posted at (the date lives in the \"to\" column). */
function dutyWindowEnd(name,emp,to){
  const person=emp||{name};
  const list=[];
  DB.dutyLeave.forEach(r=>{
    if((r.type==='endEmployeeDuty'||r.type==='endClientDuty')&&employeeEndApplies(r,person))list.push(r.to||r.from);
  });
  const e=list.filter(Boolean).sort().slice(-1)[0]||'';
  return (e&&e<to)?e:to;
}
/* The time that duty ended at (the toTime of that same end row) — so the last
   partial shift of a 24-hr duty is paid for the hours worked. */
function dutyWindowEndTime(name,emp){
  const person=emp||{name};
  let best=null;
  DB.dutyLeave.forEach(r=>{
    const d=r.to||r.from;
    if(!d||!employeeEndApplies(r,person))return;
    if(!best||d>=best.d)best={d,time:r.toTime||r.fromTime||''};
  });
  return best?best.time:'';
}
/* ---- 24-hour duty counted in hours (one place, used by the Salary Calculator
   and by the salary summaries in the payments tab) ----
   Every part counts by its real hours: hiring mid-shift, a duty that ends at
   2 PM, a substitute who covers 18 hours, a leave that starts mid-shift.
   Returns null for employees who are not on 24-hour duty. */
function duty24For(name,emp,from,to,opts){
  opts=opts||{};
  /* base time = the employee's saved duty time, or the times typed in the calculator */
  const base=(emp&&String(emp.dutyHours)==='24')?((emp.dutyTime)||opts.time||''):(opts.time||'');
  if(!base)return null;
  const dutyRecs=DB.dutyLeave.filter(r=>r.empName===name&&(r.type==='duty'||r.type==='substitute')&&overlaps(r,from,to))
    .map(r=>effSubRec(r,to));
  const leaveRecs=DB.dutyLeave.filter(r=>r.empName===name&&r.type==='leave'&&overlaps(r,from,to))
    .map(r=>r.to?r:effLeaveRec(r,to));
  const ws=(opts.force?from:dutyWindowStart(name,emp,from,to))||from,we=dutyWindowEnd(name,emp,to);
  const endTime=opts.time||dutyWindowEndTime(name,emp)||base;
  let dd=0;
  if(dutyRecs.length){
    dutyRecs.forEach(r=>{dd+=rowDaysInRange(r,from,to,base);});
  }else if(ws&&ws<=we){
    dd=rowDaysInRange({from:ws,to:we,fromTime:base,toTime:endTime},from,to,base);
  }
  let lv=0;leaveRecs.forEach(r=>{lv+=rowDaysInRange(r,from,to,base);});
  const dutyDays=Math.max(0,round2(dd-lv)),leaveDays=round2(lv);
  const sTxt=(dutyRecs.length?from:ws||from),eTxt=(dutyRecs.length?to:we||to);
  return {dutyDays,leaveDays,
    perMonth:splitAcrossMonths(from,to,dutyDays),leavePerMonth:splitAcrossMonths(from,to,leaveDays),
    assumed:!dutyRecs.length&&dutyDays>0,
    txt:'⏱ 24-hr duty counted in hours: '+sTxt+' '+base+' → '+eTxt+' '+endTime+' = '+hrsTxt(dutyDays*24)+' duty'
      +(leaveDays>0?' − '+hrsTxt(leaveDays*24)+' leave':'')
      +' = '+dayWord(dutyDays)+' — paid according to hours.'};
}
const dayWord=v=>daysHrsTxt(Number(v)||0,(Number(v)||0)*24);
function calcSalary(){
  const name=val('sEmpSel'),from=val('sFrom'),to=val('sTo');
  const fromTime=val('sFromT'),toTime=val('sToT');
  const box=document.getElementById('sResult'),saveRow=document.getElementById('sSaveRow');
  lastSalary=null;saveRow.style.display='none';
  if(!name||!from||!to){box.style.display='block';box.innerHTML='Please choose an employee, a from date and a to date.';return;}
  if(from>to){box.style.display='block';box.innerHTML='From date must be before (or same as) the To date.';return;}
  const emp=findEmpByName(name);
  const is24=!!(emp&&emp.dutyHours==='24');
  const dutyRecs=DB.dutyLeave.filter(r=>r.empName===name&&(r.type==='duty'||r.type==='substitute')&&overlaps(r,from,to))
    .map(r=>effSubRec(r,to));
  const leaveRecs=DB.dutyLeave.filter(r=>r.empName===name&&r.type==='leave'&&overlaps(r,from,to))
    .map(r=>r.to?r:effLeaveRec(r,to));
  const rawDuty=new Set();dutyRecs.forEach(r=>recordDates(r,from,to).forEach(d=>rawDuty.add(d)));
  const leaveSet=new Set();leaveRecs.forEach(r=>recordDates(r,from,to).forEach(d=>leaveSet.add(d)));
  let assumed=false,joinNote='',duty24Txt='';
  /* duty window from the columns: start = joining date / client duty start
     (whichever is earlier, or their first duty record), end = the
     endEmployeeDuty / endClientDuty date. The checkbox widens the start. */
  const force=document.getElementById('sAssumeFull').checked;
  const ws=force?from:dutyWindowStart(name,emp,from,to);
  const we=dutyWindowEnd(name,emp,to);
  if(rawDuty.size===0&&ws&&ws<=we){
    assumed=true;
    for(let d=ws;d<=we;d=addDaysStr(d,1))rawDuty.add(d);
    if(ws>from||we<to)joinNote=' (counted '+ws+' → '+we+')';
  }
  const dutySet=new Set(rawDuty);leaveSet.forEach(d=>dutySet.delete(d));
  let dutyDays,leaveDays,dutyPerMonth,leavePerMonth;
  /* ---- 24-hour duty: joining, part shifts and part leaves are counted in hours ---- */
  const h24=duty24For(name,emp,from,to,{time:is24?(fromTime||''):'',force:force});
  if(h24){
    dutyDays=h24.dutyDays;leaveDays=h24.leaveDays;
    dutyPerMonth=h24.perMonth;leavePerMonth=h24.leavePerMonth;
    duty24Txt=h24.txt;
    assumed=h24.assumed;
  }else if(is24&&!fromTime){
    /* 24-hr duty with no duty time: days are counted the old way until the time
       is known — the employees tab holds it. The day counts are still filled in,
       so the calculator always shows a salary instead of dying on this branch. */
    duty24Txt='⏱ 24-hr duty: no duty time saved for '+name+' — add “Duty time” on the Employees row (or type the From/To times above) to pay part shifts and part leaves according to hours.';
    dutyDays=dutySet.size;
    leaveDays=leaveSet.size;
    dutyPerMonth=groupByMonth(dutySet);
    leavePerMonth=groupByMonth(leaveSet);
  }else{
    dutyDays=dutySet.size;
    leaveDays=leaveSet.size;
    dutyPerMonth=groupByMonth(dutySet);
    leavePerMonth=groupByMonth(leaveSet);
  }
  if(dutyDays===0&&!assumed){
    const matches=salaryPaymentsFor(name,from,to),paidRange=matches.salaryPaid+matches.advance;
    const endedOn=dutyWindowEnd(name,emp,to);
    const endRow=endedOn&&endedOn<from?endedOn:'';
    box.style.display='block';
    box.innerHTML=`<b>${esc(name)}</b> — no duty days for this period, so salary = <b>₹0</b>.<br>`
      +(endRow
        ?`Their duty <b>ended on ${esc(endRow)}</b> (the endEmployeeDuty row in Duty &amp; Leave), before this period started.`
        :`Fill <b>joining date / client duty start date</b> in the Employees tab, or tick the checkbox above to count the whole period as duty.`)
      +(paidRange?`<br>Salary / advance assigned to this period: <b>${fmt(paidRange)}</b>`:'')
      +(matches.review.length?`<br>⚠ ${matches.review.length} payment(s) require review and were not deducted.`:'');
    return;
  }
  /* Wage: the Employees row first. A substitute (or anyone) whose Employees row
     has no wage gets the rate saved on their OWN duty rows — a row inside the
     period wins, else the newest of their rows — so the calculator computes a
     real salary for every substitute added on the app. */
  let wage=Number(emp?.wageAmount||0),wt=String(emp?.wageType||''),wageSrc='';
  if(!(wage>0&&wt)){
    const rateRow=DB.dutyLeave.filter(r=>r.empName===name&&r.type==='substitute'&&Number(r.wageAmount||r.subWage||0)>0)
      .sort((a,b)=>(overlaps(b,from,to)-overlaps(a,from,to))||String(b.from).localeCompare(String(a.from)))[0];
    if(rateRow){
      wage=Number(rateRow.wageAmount||rateRow.subWage||0);
      wt=String(rateRow.wageType||'').trim()||'daily';
      wageSrc='Rate taken from their substitute row of '+rateRow.from+': ₹'+wage.toLocaleString('en-IN')+(wt==='daily'?' / day':' / month')+'.';
    }
  }
  const salaryPerMonth={};let salary=0,ruleTxt='';
  const months=Object.keys(dutyPerMonth).sort();
  if(wt==='monthly'){
    months.forEach(ym=>{salaryPerMonth[ym]=Math.round(wage/daysInMonth(ym)*dutyPerMonth[ym]);salary+=salaryPerMonth[ym];});
    ruleTxt='Per-day pro-rata: '+months.map(ym=>`₹${wage.toLocaleString('en-IN')} ÷ ${daysInMonth(ym)} days × ${dutyPerMonth[ym]}`).join(' + ')+(wageSrc?' — '+wageSrc:'');
  }else if(wt==='daily'){
    months.forEach(ym=>{salaryPerMonth[ym]=Math.round(wage*dutyPerMonth[ym]);salary+=salaryPerMonth[ym];});
    ruleTxt=`Per day: ₹${wage.toLocaleString('en-IN')} × ${dutyDays} duty days.`+(wageSrc?' — '+wageSrc:'');
  }else{
    ruleTxt=wageSrc||'⚠ Wage type/amount not saved for this person — add a wage on their Employees row (or on the substitute row) to auto-calculate.';
  }
  if(duty24Txt)ruleTxt=(ruleTxt?ruleTxt+'<br>':'')+duty24Txt;
  const rangeLabel=from+(from!==to?' → '+to:'');
  const allocations=salaryPaymentsFor(name,from,to),periodPays=allocations.included;
  const paid=allocations.salaryPaid+allocations.advance;
  const allPays=DB.payments.filter(p=>p.empName===name);
  const paidAll=allPays.reduce((s,p)=>s+Number(p.amount||0),0);
  const bal=salary-paid;
  const copyText=buildSalaryMessage(name,from,to,dutyRecs,leaveRecs,dutyDays,leaveDays,bal,assumed)
    +'\nSalary paid: '+fmt(allocations.salaryPaid)+' • Advance: '+fmt(allocations.advance)
    +(allocations.bonus?'\nBonus earned and already paid: '+fmt(allocations.bonus):'')
    +(allocations.review.length?'\nWarning: '+allocations.review.length+' payment(s) require review and were not deducted.':'');
  const curM=to.slice(0,7),prevM=prevMonthStr(curM);
  const monthRows=Object.keys(salaryPerMonth).sort().map(ym=>{
    let tag='';
    if(ym===curM)tag=' <span class="badge blue">current</span>';
    else if(ym===prevM)tag=' <span class="badge amber">previous</span>';
    return `<tr><td>${monthLabel(ym)}${tag}</td><td class="right">${dutyPerMonth[ym]||0}</td><td class="right">${leavePerMonth[ym]||0}</td><td class="right money">${fmt(salaryPerMonth[ym]||0)}</td></tr>`;
  }).join('');
  const breakdown=`<table style="margin:6px 0;background:#fff;border-radius:8px;overflow:hidden;">
    <thead><tr><th>Month</th><th class="right">Duty days</th><th class="right">Leave</th><th class="right">Salary</th></tr></thead>
    <tbody>${monthRows}</tbody></table>`;
  const payRows=periodPays.length
    ? `<table style="margin:6px 0;background:#fff;border-radius:8px;overflow:hidden;">
        <thead><tr><th>Date</th><th>Type</th><th>Mode</th><th class="right">Amount</th></tr></thead>
        <tbody>${periodPays.map(p=>`<tr><td>${esc(p.date)||''}</td><td>${esc(p.payType)||''}</td><td>${esc(p.mode)||''}</td><td class="right money">${p.amount?fmt(p.amount):''}</td></tr>`).join('')}
        <tr><td colspan="3"><b>Salary and advance deducted</b></td><td class="right money"><b>${fmt(paid)}</b></td></tr></tbody></table>`
    : `<i>No salary, advance or bonus assigned to this exact period.</i><br>`;
  const reviewRows=allocations.review.map(({payment:p,reason})=>`<li>${esc(p.date||'No payment date')} • ${esc(p.payType||'No type')} • ${fmt(p.amount||0)} • Period: ${esc(p.periodFrom||'?')} → ${esc(p.periodTo||'?')} — ${esc(reason)}</li>`).join('');
  box.style.display='block';
  box.innerHTML=`
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-bottom:10px;">
      <button class="btn green" onclick="copySalaryMessage()">📋 Copy message</button>
      <button class="btn primary" onclick="openPayInvoice()">🧾 Payment receipt</button>
      <span style="font-size:.78rem;color:var(--muted);">Month-wise salary — ready to paste in WhatsApp / SMS. Payment receipt shows a preview first.</span>
    </div>
    <div style="border-bottom:1px dashed #b8c7e6;padding-bottom:6px;margin-bottom:6px;">
      <b style="font-size:1.05rem;">${esc(name)}</b> — ${esc(rangeLabel)}<br>
      ${emp?`${emp.phone?`📞 ${esc(emp.phone)} &nbsp;`:''}Wage: <b>${fmt(emp.wageAmount)} ${emp.wageType==='monthly'?'/ month':emp.wageType==='daily'?'/ day':''}</b>
      ${emp.dutyHours?` &nbsp;•&nbsp; Duty: <b>${esc(emp.dutyHours)} hr${emp.dutyTime?' from '+esc(emp.dutyTime):''}</b>`:''}
      ${emp.joinDate?` &nbsp;•&nbsp; Joined: <b>${esc(emp.joinDate)}</b>`:''}
      ${emp.client?` &nbsp;•&nbsp; Client: <b>${esc(emp.client)}</b>`:''}`
      :`<i>${wage>0
        ?'Not in the Employees tab — salary uses the rate on their substitute rows. 👤 Add '+esc(name)+' to Employees to keep the wage permanent.'
        :'⚠ Not in the Employees tab (substitute-only) — no wage saved on the app, so salary shows ₹0.'}</i><br>
        <button class="btn ghost" style="padding:7px 14px;font-size:.82rem;" onclick="addSubstituteToEmployees('${esc(name)}')">👤 Add ${esc(name)} to Employees (save wage) → then Calculate again</button>`}
    </div>
    <div class="chips">
      <span class="chip">🗓 ${esc(rangeLabel)}</span>
      <span class="chip">Duty ${esc(dayWord(dutyDays))}</span>
      <span class="chip">Leave ${esc(dayWord(leaveDays))}</span>
      ${is24?'<span class="chip">⏱ 24-hr duty</span>':''}
    </div>
    <div class="salTiles">
      <div class="salTile"><span class="salLbl">Total salary</span><span class="salVal">${fmt(salary)}</span></div>
      <div class="salTile"><span class="salLbl">Salary / advance deducted</span><span class="salVal">${fmt(paid)}</span></div>
      <div class="salTile ${bal>0?'due':'clear'}"><span class="salLbl">${bal>=0?'Balance to pay':'Overpaid / advance'}</span><span class="salVal">${fmt(Math.abs(bal))}</span></div>
    </div>
    ${breakdown}
    ${assumed?`<div style="color:var(--muted);font-size:.8rem;margin-bottom:6px;">Note: no duty entries — full period counted automatically${joinNote}${is24&&fromTime?' as 24-hr shifts':''}.</div>`:''}
    <div style="color:var(--muted);font-size:.8rem;line-height:1.6;">${ruleTxt}</div>
    <div style="margin-top:12px;"><b>Payment history — ${esc(rangeLabel)}:</b></div>
    ${payRows}
    <div style="font-size:.8rem;color:var(--muted);">Only payments assigned to this exact salary period are included. Bonus earned and already paid: ${fmt(allocations.bonus)} (no effect on regular salary balance).</div>
    ${reviewRows?`<div style="margin-top:10px;color:var(--amber);"><b>⚠ Payments requiring review — not deducted</b><ul>${reviewRows}</ul>Check their salary periods and types before paying. Overlapping calculations can count the same payment again; do not pay overlapping periods twice.</div>`:''}
    <span style="color:var(--muted);font-size:.8rem;">Total paid to ${esc(name)} till date (all months): ${fmt(paidAll)} in ${allPays.length} payment${allPays.length===1?'':'s'}</span>`;
  lastSalary={name,from,to,salary:bal>0?bal:salary,fullSalary:salary,bal,rangeLabel,copyText,dutyRecs,leaveRecs,dutyDays,leaveDays,assumed,paymentSnapshot:JSON.stringify(DB.payments.filter(p=>p.empName===name))};
  saveRow.style.display=bal>0?'flex':'none';
  document.querySelector('#sSaveRow .btn').textContent='💸 Record balance '+fmt(bal>0?bal:0)+' as payment given today';
}
function saveSalaryAsPayment(){
  if(!lastSalary)return;
  if(lastSalary.paymentSnapshot!==JSON.stringify(DB.payments.filter(p=>p.empName===lastSalary.name)) ||
     val('sEmpSel')!==lastSalary.name || val('sFrom')!==lastSalary.from || val('sTo')!==lastSalary.to){
    flash('sMsg','Payments or selected period changed. Calculate salary again before recording payment.',false);
    lastSalary=null;document.getElementById('sSaveRow').style.display='none';return;
  }
  const pending=salaryPaymentsFor(lastSalary.name,lastSalary.from,lastSalary.to).review.length;
  if(pending&&!confirm(pending+' payment(s) need review and were not deducted. Record this balance anyway?'))return;
  /* reuse the previewed number only when the open preview IS this salary calculation —
     a Money-Entry preview (or an old re-printed receipt) must never lend its number */
  let no=(payInvSource==='salary'&&payInvData&&payInvData.no)||nextPayInvoiceNo();
  if(payInvNoOverrideMoney&&String(no)===String(payInvNoOverrideMoney))no=nextPayNoAfter(no);
  const rec={id:uid(),empName:lastSalary.name,date:todayStr(),amount:lastSalary.salary,payType:'Salary - '+lastSalary.rangeLabel,mode:val('piMode'),periodFrom:lastSalary.from,periodTo:lastSalary.to,invoiceNo:no,summary:lastSalary.copyText,balance:lastSalary.bal,savedAt:new Date().toLocaleString()};
  DB.payments.push(rec);persist();
  lastSalary=null;document.getElementById('sSaveRow').style.display='none';
  if(payInvImg)savePayImg(rec.id,payInvImg);
  flash('sMsg','Recorded as payment given today — receipt '+rec.invoiceNo+'.');
  sendRecord('EmployeePayments',rec);renderAll();
}

/* ================= EMPLOYEE PAYMENT RECEIPT ================= */
/* Next payment receipt number: highest saved number + 1 (PAY-0001, PAY-0002, …) */
function nextPayInvoiceNo(){
  let max=0;
  DB.payments.forEach(r=>{const m=String(r.invoiceNo||'').match(/(\d+)\s*$/);if(m)max=Math.max(max,parseInt(m[1],10));});
  return 'PAY-'+String(max+1).padStart(4,'0');
}
/* PAY-0007 → PAY-0008 (keeps the zero-padding) */
function nextPayNoAfter(no){
  const m=String(no||'').match(/^(.*?)(\d+)\s*$/);
  if(!m)return nextPayInvoiceNo();
  return m[1]+String(parseInt(m[2],10)+1).padStart(m[2].length,'0');
}
let payInvSource=null;        // which form the open preview came from: 'money' | 'salary' | 'record'
let payInvRecordId='';        // the saved payment a re-printed receipt belongs to (source 'record')
let payInvNoOverrideMoney=''; // Money-Entry preview holds its number until Submit (like the client invoice)
const PAY_INV_HINT_SALARY='Receipt number, date, duty & leave details (same as the copy message), salary, amount paid & balance are filled automatically from the calculation. Attach a <b>payment screenshot</b> if you have one (UPI / bank proof, or a photo of a cash payment) — it appears on the receipt and is saved with the payment. First preview, then print.';
const PAY_INV_HINT_MONEY='Receipt number, date, payment type, salary period and the <b>amount paid</b> are filled from the employee payment form above — this receipt carries no salary calculation and no balance, only the amount paid (plus the <b>leave period</b> if the employee had leave in that period). Edit the form and this preview updates. Attach a <b>payment screenshot</b> here or on the receipt preview (UPI / bank proof, or a photo of a cash payment) — it appears on the receipt and is saved with the payment. First preview, then print (or press Submit to save).';
const PAY_INV_HINT_MONEY_RECORD='This payment was recorded from Money Entry, so its receipt shows <b>only the amount paid</b> (plus the <b>leave period</b>, if any) — no salary calculation and no balance. Attach a <b>payment screenshot</b> if you have one — it appears on the receipt and stays saved with the payment. First preview, then print.';
/* The single receipt preview card moves between the Salary tab and the Money tab,
   so the preview always appears right under the form it was generated from. */
function placePayInvCard(where){
  const card=document.getElementById('payInvCard');if(!card)return;
  if(where==='money'){
    const money=document.getElementById('tab-money');
    if(money&&card.parentElement!==money)money.insertBefore(card,document.getElementById('expenseCard')||null);
  }else{
    const sal=document.getElementById('tab-salary');
    if(sal&&card.parentElement!==sal)sal.insertBefore(card,document.getElementById('clientBillCard')||null);
  }
}
function setPayInvHint(where){
  const h=document.getElementById('payInvHint');if(!h)return;
  h.innerHTML=(where==='money')?PAY_INV_HINT_MONEY:(where==='moneyRecord'?PAY_INV_HINT_MONEY_RECORD:PAY_INV_HINT_SALARY);
}
/* "Amount paid" — or "Advance paid" / "Bonus paid" for a non-salary payment type */
function payInvPaidLabel(){
  const t=payInvData&&payInvData.payType;
  return (t&&!/salary/i.test(String(t)))?(t+' paid'):'Amount paid';
}
/* Duty/leave detail lines for the receipt — same content as the copy message */
function buildPayDetailsHtml(dutyRecs,leaveRecs,dutyDays,leaveDays,assumed,from,to){
  const L=[];
  L.push('<b>Duty:</b>');
  if(assumed&&!dutyRecs.length){
    L.push('&nbsp;&nbsp;• '+esc(from)+(from!==to?' → '+esc(to):''));
  }else if(!dutyRecs.length){
    L.push('&nbsp;&nbsp;• none');
  }else{
    dutyRecs.forEach(r=>{
      let l='&nbsp;&nbsp;• '+esc(r.from);
      if(r.fromTime)l+=' '+esc(r.fromTime);
      if(r.ongoing)l+=' → still ongoing';
      else{
        if(r.to&&r.to!==r.from)l+=' → '+esc(r.to);
        if(r.toTime)l+=' '+esc(r.toTime);
      }
      if(r.type==='substitute')l+=' <i>(substitute)</i>';
      L.push(l);
    });
  }
  L.push('Total duty days: <b>'+dayWord(dutyDays)+'</b><br>');
  L.push('<b>Leave:</b>');
  if(leaveRecs.length){
    leaveRecs.forEach(r=>{
      let l='&nbsp;&nbsp;• '+esc(r.from);
      if(r.fromTime)l+=' '+esc(r.fromTime);
      if(r.ongoing)l+=' → still on leave';
      else{
        if(r.to&&r.to!==r.from)l+=' → '+esc(r.to);
        if(r.toTime)l+=' '+esc(r.toTime);
      }
      L.push(l);
    });
  }else{
    L.push('&nbsp;&nbsp;• none');
  }
  L.push('Total leave days: <b>'+dayWord(leaveDays)+'</b>');
  return L.join('<br>');
}
/* Recompute salary pieces for a saved payment (used when re-printing old receipts) */
function salaryDetailsFor(name,from,to){
  const emp=findEmpByName(name);
  const dutyRecs=DB.dutyLeave.filter(r=>r.empName===name&&(r.type==='duty'||r.type==='substitute')&&overlaps(r,from,to))
    .map(r=>effSubRec(r,to));
  const leaveRecs=DB.dutyLeave.filter(r=>r.empName===name&&r.type==='leave'&&overlaps(r,from,to))
    .map(r=>r.to?r:effLeaveRec(r,to));
  const rawDuty=new Set();dutyRecs.forEach(r=>recordDates(r,from,to).forEach(d=>rawDuty.add(d)));
  const leaveSet=new Set();leaveRecs.forEach(r=>recordDates(r,from,to).forEach(d=>leaveSet.add(d)));
  let assumed=false;
  if(rawDuty.size===0&&from&&to){
    assumed=true;
    let start=from;const jd=(emp&&emp.joinDate)||'';
    if(jd&&jd>from&&jd<=to)start=jd;
    for(let d=start;d<=to;d=addDaysStr(d,1))rawDuty.add(d);
  }
  /* 24-hour duty → same hours-based count as the calculator, so an old receipt
     re-printed today shows the same numbers it showed then */
  const h24=duty24For(name,emp,from,to,{});
  let dutyDays,leaveDays,perMonth;
  if(h24){
    dutyDays=h24.dutyDays;leaveDays=h24.leaveDays;perMonth=h24.perMonth;assumed=h24.assumed;
  }else{
    const dutySet=new Set(rawDuty);leaveSet.forEach(d=>dutySet.delete(d));
    dutyDays=dutySet.size;leaveDays=leaveSet.size;perMonth=groupByMonth(dutySet);
  }
  let salary=0;
  const wage=Number((emp&&emp.wageAmount)||0),wt=(emp&&emp.wageType)||'';
  if(wt==='monthly'){Object.keys(perMonth).forEach(ym=>{salary+=Math.round(wage/daysInMonth(ym)*perMonth[ym]);});}
  else if(wt==='daily'){salary=Math.round(wage*dutyDays);}
  return {dutyRecs,leaveRecs,dutyDays,leaveDays,salary,assumed};
}
/* Show the payment receipt preview from the current salary calculation */
function openPayInvoice(){
  if(!lastSalary){toast('Calculate salary first.');return;}
  const paid=lastSalary.bal>0?lastSalary.bal:0;
  let no=nextPayInvoiceNo();
  /* a Money-Entry preview may already hold this number (not saved yet) — skip past it */
  if(payInvNoOverrideMoney&&String(no)===String(payInvNoOverrideMoney))no=nextPayNoAfter(no);
  payInvData={
    no,
    date:todayStr(),
    name:lastSalary.name,
    payType:'Salary',
    period:lastSalary.rangeLabel,
    detailsHtml:buildPayDetailsHtml(lastSalary.dutyRecs||[],lastSalary.leaveRecs||[],lastSalary.dutyDays||0,lastSalary.leaveDays||0,lastSalary.assumed,lastSalary.from,lastSalary.to),
    salary:lastSalary.fullSalary,
    paid,
    bal:lastSalary.bal
  };
  payImageRequest++;payImageStatus='ready';payInvSource='salary';
  payInvImg='';moneyImgPending=false;
  document.getElementById('piMode').value='';
  document.getElementById('piImg').value='';
  placePayInvCard('salary');setPayInvHint('salary');
  document.getElementById('payInvCard').style.display='';
  updatePayInvoicePreview();
  document.getElementById('payInvCard').scrollIntoView({behavior:'smooth'});
}
/* Leave period(s) that fall inside a payment's salary period — the only detail a
   paid-only Money-Entry receipt still carries. The dates are listed as they were
   recorded (leave start → leave end, with the time when the row has one); there is
   no duty or salary working here. Nothing is returned when the employee had no
   leave in the period. */
function leaveDetailHtml(name,from,to){
  if(!(name&&from&&to))return '';
  const emp=findEmpByName(name);
  const recs=DB.dutyLeave.filter(r=>r.empName===name&&r.type==='leave'&&overlaps(r,from,to))
    .map(r=>r.to?r:effLeaveRec(r,to))
    .sort((a,b)=>String(a.from).localeCompare(String(b.from)));
  if(!recs.length)return '';
  const L=['<b>Leave:</b>'];
  let total=0;
  recs.forEach(r=>{
    let t=esc(r.from);
    if(r.fromTime)t+=' '+esc(r.fromTime);
    if(r.ongoing)t+=' → still on leave';
    else{
      if(r.to&&r.to!==r.from)t+=' → '+esc(r.to);
      if(r.toTime)t+=' '+esc(r.toTime);
    }
    const d=rowDaysInRange(r,from,to,(emp&&emp.dutyTime)||'');
    total+=d;
    L.push('&nbsp;&nbsp;• '+t+(d?(' ('+dayWord(d)+')'):''));
  });
  L.push('Total leave days: <b>'+dayWord(total)+'</b>');
  return L.join('<br>');
}
/* Build the receipt data straight from the Money-Entry employee payment form, so a
   salary / advance / bonus paid there gets the same printable receipt as the Salary
   Calculator. keepNo preserves the number across live refreshes. */
function buildMoneyPayInvData(keepNo){
  const name=val('pEmpSel'),from=val('pFrom'),to=val('pTo'),amt=val('pAmt'),payType=val('pType');
  if(!name||!(Number(amt)>0))return null;
  /* The Money-Entry receipt is a simple payment receipt: it shows ONLY the amount
     paid — no salary calculation, no duty math, no balance — plus the leave period
     if the employee had leave in that salary period. The salary working (duty days,
     leave, salary, balance) still goes into the saved row's summary column for the
     Sheet; it just stays off this printed receipt. */
  const parts=[];
  if(payType)parts.push('<b>Payment type:</b> '+esc(payType));
  const leaveHtml=leaveDetailHtml(name,from,to);
  const detailsHtml=parts.join('<br>');
  return {
    no:keepNo||payInvNoOverrideMoney||nextPayInvoiceNo(),
    date:todayStr(),
    name,
    payType:payType||'Salary',
    period:(from||'—')+' → '+(to||'—'),
    detailsHtml,
    leaveHtml,
    salary:null,
    paid:Number(amt||0),
    bal:null,
    simple:true            /* paid amount only — hides the salary + balance rows */
  };
}
/* 🧾 Generate receipt — the Money-Entry employee payment gets its own preview,
   right under the form (the card moves here from the Salary tab). */
function openPayInvoiceFromMoneyEntry(){
  const from=val('pFrom'),to=val('pTo');
  if(from&&to&&from>to){flash('pMsg','Salary period From date must be before the To date.',false);return;}
  const d=buildMoneyPayInvData('');
  if(!d){toast('Choose the employee and the amount first — the receipt builds from this form.');return;}
  payInvData=d;
  payInvNoOverrideMoney=d.no;   /* Submit keeps this number, like the client invoice */
  payImageRequest++;payImageStatus='ready';payInvSource='money';
  /* a screenshot attached in the payment form stays on the receipt */
  if(!moneyImgPending){payInvImg='';document.getElementById('piImg').value='';}
  document.getElementById('piMode').value=val('pMode');
  placePayInvCard('money');setPayInvHint('money');
  document.getElementById('payInvCard').style.display='';
  updatePayInvoicePreview();
  document.getElementById('payInvCard').scrollIntoView({behavior:'smooth'});
}
/* The Money-Entry form edits the open receipt live (same as the client invoice).
   Only a mode change touches the preview's mode — other edits leave a mode picked
   on the preview itself alone. */
function refreshMoneyReceiptIfOpen(field){
  if(payInvSource!=='money')return;
  if(!payInvData||document.getElementById('payInvCard').style.display==='none')return;
  const d=buildMoneyPayInvData(payInvData.no);
  if(!d){closePayInvoice();return;}
  payInvData=d;
  if(field==='mode')document.getElementById('piMode').value=val('pMode');
  updatePayInvoicePreview();
}
/* Refresh the receipt preview from payInvData + mode + screenshot */
function updatePayInvoicePreview(){
  if(!payInvData)return;
  const simple=payInvData.simple===true;
  document.getElementById('piNo').textContent=payInvData.no;
  document.getElementById('piDate').textContent=payInvData.date;
  document.getElementById('piStampDate').textContent=formatStampDate(payInvData.date);
  document.getElementById('piEmp').textContent=payInvData.name;
  document.getElementById('piPeriod').textContent=payInvData.period;
  document.getElementById('piPeriodRow').style.display=/\d/.test(String(payInvData.period||''))?'':'none';
  const det=document.getElementById('piDetails');
  det.innerHTML=payInvData.detailsHtml||'';
  det.style.display=payInvData.detailsHtml?'':'none';
  /* Money-Entry receipts carry only the amount paid — the salary line and the
     balance line are hidden (no salary calculation on that invoice). */
  document.getElementById('piSalaryRow').style.display=simple?'none':'';
  document.getElementById('piBalRow').style.display=simple?'none':'';
  if(simple){
    document.getElementById('piPaidRow').className='totalRow';
  }else{
    document.getElementById('piPaidRow').className='';
    document.getElementById('piDescSalary').textContent='Salary — '+payInvData.period;
    document.getElementById('piSalary').textContent=payInvData.salary?fmt(payInvData.salary):'—';
  }
  const desc=document.getElementById('piDescPaid');
  document.getElementById('piTableWrap').classList.toggle('paidOnly',simple);
  if(simple){
    desc.innerHTML=esc(payInvPaidLabel())+' ('+esc(payInvData.date)+')'
      +(/\d/.test(String(payInvData.period||''))?'<br><b>Salary period:</b> '+esc(payInvData.period):'')
      +(payInvData.leaveHtml?'<br>'+payInvData.leaveHtml:'');
  }else desc.textContent=payInvPaidLabel()+' ('+payInvData.date+')';
  document.getElementById('piPaid').textContent=payInvData.paid?fmt(payInvData.paid):'—';
  const balLbl=document.getElementById('piBalLbl'),balEl=document.getElementById('piBal');
  if(payInvData.bal===null||payInvData.bal===undefined){balLbl.textContent='Balance';balEl.textContent='—';}
  else if(payInvData.bal>0){balLbl.textContent='Balance to pay';balEl.textContent=fmt(payInvData.bal);}
  else{balLbl.textContent='Overpaid / advance';balEl.textContent=fmt(Math.abs(payInvData.bal));}
  document.getElementById('piWords').textContent=payInvData.paid?amountInWords(payInvData.paid):'—';
  const mode=val('piMode')||'—';
  /* a mode picked on a Money-Entry preview writes back to the payment form, so the
     saved row matches the receipt (programmatic sets fire no events — no loop) */
  if(payInvSource==='money'){const pm=document.getElementById('pMode');if(pm)pm.value=val('piMode');}
  document.getElementById('piModeTxt').textContent=mode;
  /* the screenshot option is always offered — cash payments get it too */
  document.getElementById('piUploadField').style.display='';
  document.getElementById('piImgClear').style.display=payInvImg?'':'none';
  const onMoney=payInvSource==='money';   // the form's remove button / note follow its own receipt
  document.getElementById('pImgClear').style.display=(onMoney&&payInvImg)?'':'none';
  document.getElementById('pImgHint').style.display=(onMoney&&payInvImg)?'':'none';
  const wrap=document.getElementById('piImgWrap');
  if(payInvImg){wrap.style.display='';document.getElementById('piImgView').src=payInvImg;}
  else{wrap.style.display='none';}
}
/* Read a chosen screenshot — downscaled so it stays small on the device */
function readPayImage(inp,cb){
  const f=inp.files&&inp.files[0];if(!f)return;
  if(!/^image\//.test(f.type)){toast('❌ Please choose an image file.');inp.value='';return;}
  const rd=new FileReader();
  rd.onload=()=>{
    const img=new Image();
    img.onload=()=>{
      const maxW=800;
      const sc=Math.min(1,maxW/img.width);
      const c=document.createElement('canvas');
      c.width=Math.round(img.width*sc);c.height=Math.round(img.height*sc);
      c.getContext('2d').drawImage(img,0,0,c.width,c.height);
      const url=c.toDataURL('image/jpeg',0.72);
      toast('✅ Screenshot attached to the receipt.');
      cb(url);
    };
    img.onerror=()=>{toast('❌ Could not read that image.');inp.value='';};
    img.src=rd.result;
  };
  rd.readAsDataURL(f);
}
/* Screenshot picked on the receipt preview itself */
function onPayImgUpload(inp){
  readPayImage(inp,url=>{
    payImageRequest++;payImageStatus='ready';payInvImg=url;
    if(payInvSource==='money')moneyImgPending=true;   // keep it across Generate receipt
    if(payInvSource==='record'&&payInvRecordId)savePayImg(payInvRecordId,url); // re-print of a saved payment
    updatePayInvoicePreview();
  });
}
/* Screenshot picked in the Money-Entry employee payment form — it rides on the
   receipt when one is generated, and it is saved with the payment either way. */
function onMoneyImgUpload(inp){
  readPayImage(inp,url=>{
    payInvImg=url;
    moneyImgPending=true;
    if(payInvSource==='money'&&payInvData)updatePayInvoicePreview();
    else{
      document.getElementById('pImgClear').style.display='';
      document.getElementById('pImgHint').style.display='';
    }
  });
}
/* Take the screenshot off the payment again */
function removePayImg(){
  payImageRequest++;payImageStatus='ready';
  if(payInvSource==='record'&&payInvRecordId)delPayImg(payInvRecordId);
  payInvImg='';moneyImgPending=false;
  const a=document.getElementById('piImg'),b=document.getElementById('pImg');
  if(a)a.value='';if(b)b.value='';
  document.getElementById('pImgClear').style.display='none';
  document.getElementById('pImgHint').style.display='none';
  if(payInvData&&payInvSource)updatePayInvoicePreview();
}
function printPayInvoice(){
  if(!payImageReady())return;
  const card=document.getElementById('payInvCard');
  if(card.style.display==='none'){toast('Generate the payment receipt first — from the employee payment form or the Salary Calculator.');return;}
  document.body.classList.add('printPay');
  window.print();
  setTimeout(()=>document.body.classList.remove('printPay'),300);
}
function closePayInvoice(){payImageRequest++;payImageStatus='ready';document.getElementById('payInvCard').style.display='none';payInvData=null;payInvSource=null;}
/* Salary receipt → WhatsApp image. Number: the employee's saved phone.
   A substitute not in Employees (no saved number) is asked for one on the spot —
   type it and their chat opens directly — or the share sheet / chooser picks. */
async function sharePayInvoiceWhatsApp(){
  if(!payImageReady())return;
  if(!payInvData||document.getElementById('payInvCard').style.display==='none'){toast('Generate the payment receipt first.');return;}
  const emp=findEmpByName(payInvData.name);
  const phone=(emp&&emp.phone)||'';
  const paid=document.getElementById('piPaid').textContent;
  const mode=document.getElementById('piModeTxt').textContent;
  const kind=(payInvData.payType&&!/salary/i.test(String(payInvData.payType)))?(payInvData.payType+' receipt '):'Salary receipt ';
  const text='🧾 '+kind+payInvData.no+' — Ardas Caretaker Manager\n'
    +'Employee: '+payInvData.name+'\nPeriod: '+payInvData.period+'\n'
    +payInvPaidLabel()+': '+paid+(mode&&mode!=='—'?' ('+mode+')':'')+'\n\n'
    +'Receipt image attached. Thank you! 🙏';
  await sendNodeOnWhatsApp('payInvoicePrintArea',text,phone,'Salary-receipt-'+String(payInvData.no).replace(/[^A-Za-z0-9-]/g,'')+'.png',payInvData.name);
}
/* Re-open a saved payment's receipt from All Records */
function openPayInvoiceFromRecord(id){
  const r=DB.payments.find(x=>x.id===id);if(!r)return;
  document.querySelectorAll('nav button').forEach(x=>x.classList.toggle('active',x.dataset.tab==='salary'));
  document.querySelectorAll('.tab').forEach(t=>t.classList.toggle('active',t.id==='tab-salary'));
  const from=r.periodFrom||'',to=r.periodTo||r.date||'';
  /* A payment recorded from Money Entry (pay type Salary / Advance / Bonus / Other,
     with no “ - <date range>” suffix) re-prints as the same simple receipt: amount
     paid only, no salary calculation. */
  const simple=/^(salary|advance|bonus|other)$/i.test(String(r.payType||'').trim());
  let detailsHtml,leaveHtml='',salary=null,bal=null;
  if(simple){
    /* paid-only: the period already sits in the receipt header — no salary working
       here, but the leave period is still listed when the employee had leave */
    const parts=[];
    if(r.payType)parts.push('<b>Payment type:</b> '+esc(r.payType));
    leaveHtml=leaveDetailHtml(r.empName,r.periodFrom||'',r.periodTo||'');
    detailsHtml=parts.join('<br>');
  }else{
    const d=salaryDetailsFor(r.empName,from,to);
    detailsHtml=r.summary
      ? '<div style="white-space:pre-wrap;">'+esc(r.summary)+'</div>'
      : buildPayDetailsHtml(d.dutyRecs,d.leaveRecs,d.dutyDays,d.leaveDays,d.assumed,from,to);
    salary=d.salary||null;
    bal=(r.balance!==undefined&&r.balance!==null&&String(r.balance).trim()!=='')?Number(r.balance):null;
  }
  payInvData={
    no:r.invoiceNo||nextPayInvoiceNo(),
    date:r.date||todayStr(),
    name:r.empName,
    payType:r.payType||'Salary',
    period:(r.periodFrom||'—')+' → '+(r.periodTo||'—'),
    detailsHtml,
    leaveHtml,
    salary,
    paid:Number(r.amount||0),
    bal,
    simple
  };
  payInvSource='record';
  payInvRecordId=r.id;
  payInvImg='';moneyImgPending=false;
  const imageRequest=++payImageRequest;payImageStatus='loading';
  getPayImg(r.id).then(image=>{
    if(imageRequest!==payImageRequest||payInvSource!=='record'||payInvRecordId!==r.id)return;
    payImageStatus='ready';payInvImg=image;updatePayInvoicePreview();
  }).catch(()=>{if(imageRequest===payImageRequest){payImageStatus='error';toast('⚠ Could not open this payment screenshot.');}});
  document.getElementById('piMode').value=r.mode||'';
  document.getElementById('piImg').value='';
  placePayInvCard('salary');setPayInvHint(simple?'moneyRecord':'salary');
  document.getElementById('payInvCard').style.display='';
  updatePayInvoicePreview();
  document.getElementById('payInvCard').scrollIntoView({behavior:'smooth'});
}
