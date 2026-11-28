import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source=fs.readFileSync(new URL('../js/sheets.js',import.meta.url),'utf8');
const tabs=source.match(/const TABS=(\[[^;]+\]);/);
const cols=source.match(/const SHEET_COLS=({[\s\S]*?\n});/);
if(!tabs||!cols)throw new Error('Could not find the Google Sheet layout in sheets.js');
const value=expression=>JSON.parse(JSON.stringify(vm.runInNewContext('('+expression+')')));

test('the five Google Sheet tabs and all column names/order remain unchanged',()=>{
  assert.deepEqual(value(tabs[1]),['Employees','DutyLeave','EmployeePayments','ClientReceipts','Expenses']);
  assert.deepEqual(value(cols[1]),{
    Employees:['id','name','phone','wageType','wageAmount','dutyHours','dutyTime','joinDate','clientDutyStartDate','client','clientPhone','clientDeal','savedAt','createdAt','updatedAt'],
    DutyLeave:['id','empName','type','from','fromTime','to','toTime','days','client','savedAt','forEmp','wageType','wageAmount','reason','notes','employeeIds','createdAt','updatedAt'],
    EmployeePayments:['id','empName','date','amount','payType','mode','savedAt','periodFrom','periodTo','invoiceNo','summary','balance','updatedAt'],
    ClientReceipts:['id','client','clientPhone','date','amount','empName','mode','savedAt','clientAddress','invoiceNo','dealAmount','updatedAt','periodFrom','periodTo','serviceDays','serviceHours','billAmount','balance','summary'],
    Expenses:['id','item','date','amount','savedAt','updatedAt']
  });
});
