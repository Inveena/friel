'use strict';
const {chromium}=require('playwright-core');
const assert=require('node:assert/strict');
const fs=require('node:fs'),crypto=require('node:crypto');
const launch=fs.readFileSync(0,'utf8').trim(),base=new URL(launch).origin;
const win=process.platform==='win32';
async function main(){
 const browser=await chromium.launch({channel:win?'msedge':'chrome',chromiumSandbox:true,
    args:['--disable-background-networking','--no-first-run','--disable-sync']});
 const ctx=await browser.newContext({viewport:{width:1440,height:860},acceptDownloads:true});
 const p=await ctx.newPage(),errors=[];
 const q=s=>p.locator(s),by=t=>p.getByText(t,{exact:true}).filter({visible:true}).first(),click=t=>by(t).click();
 const tap=s=>q(s).first().click(),act=k=>tap('[data-act="'+k+'"]'),pick=k=>tap('[data-pick="'+k+'"]');
 const save=()=>tap('#pop [type=submit]'),settle=()=>p.waitForLoadState('networkidle');
 const mark=t=>console.log('UI',t);
 p.setDefaultTimeout(25000);
 await ctx.route('**/*',route=>{
   const url=new URL(route.request().url());
   if(url.origin!==base){errors.push('nonlocal request');return route.abort()}
   return route.continue()
 });
 p.on('pageerror',e=>errors.push(e.name));
 p.on('response',r=>{if(r.status()>=500)errors.push('server '+r.status())});
 try{
  await p.goto(launch);await p.waitForURL(base+'/');await by('Create contract').waitFor();
  if(win){
   assert.equal((await ctx.cookies()).length,0);
   const fresh=await ctx.newPage();
   await fresh.goto(launch);
   await fresh.getByText('Open Friel Community from the desktop',{exact:false}).waitFor();
   await fresh.close();mark('Launch ticket replay refused');
  }
  await q('#functions-tab').click();await by('No functions yet').waitFor();
  await require('./standalone.cjs')({p,mark,q,tap,act,by,save,settle,base,assert});
  await q('#contracts-tab').click();await click('Create contract');
  await q('#create-name').fill('Fictional margin notice');await click('Open Design Studio');
  await by('+ Add step').waitFor();await settle();mark('Created contract');
  async function add(type){
   await click('+ Add step');await q('dialog.visual-picker[open]').waitFor();await click(type)
  }
  for(const [name,type,origin] of [['Exposure','USD','External source'],['Posted','USD','External source'],['Disputed','boolean','Authorised decision']]){
   await add('Observe');const dialog=q('dialog.visual-picker[open]');
   await dialog.locator('[name=fact]').fill(name);
   await dialog.locator('[name=type]').selectOption(type);
   await dialog.locator('[name=origin]').selectOption({label:origin});
   await dialog.locator('[name=detail]').fill('Fictional schedule A');
   await click('Add observation');await by(name).waitFor();await settle();mark('Recorded '+name)
  }
  async function begin(...ids){
   await add('Determine');await q('#inputs').waitFor();
   for(const i of ids){
    await tap('.add');await act('previous');await tap('[data-act=connect][data-i="'+i+'"]')
   }
  }
  async function apply(name,out,final=false){
   await act('out');await q('#pop [name=name]').fill(out);await save();
   await act('review');await q('#pop [name=name]').fill(name);
   if(final)await q('#pop [name=final]').check();
   await save();await p.waitForURL('**/?composition=*',{timeout:90000});
   await by(out).waitFor();await settle();mark('Applied '+out)
  }
  async function fixed(v){
   await pick('fixed');await q('#pop select[name=t]').selectOption('USD');
   await q('#pop [name=v]').fill(v);await save()
  }
  async function sel(path,k){
   await tap('[data-drop="'+path+'"]');await tap('dialog [data-k="'+k+'"]')
  }
  const fact=i=>q('.piece.fact').nth(i).click();
  const input=async(path,i)=>sel(path,'ref:'+await q('.ins [data-id]').nth(i).getAttribute('data-id'));
  await begin(0,1);await tap('#more summary');await pick('max');await sel('0','subtract');
  await fact(0);await fact(1);await fixed('0');
  await act('test');await q('[data-value]').nth(0).fill('50');await q('[data-value]').nth(1).fill('150');
  if(!await q('#want').isVisible())await tap('.prediction summary');
  await q('#want').fill('0');await tap('#testForm [type=submit]');
  await p.waitForFunction(()=>document.querySelector('#testForm')?.innerText.includes('Matches expected result'),null,{timeout:180000});
  mark('Step test matched');await act('build');await apply('Calculate shortfall','Shortfall');
  await begin(2,3);await pick('if');await input('0',0);await fixed('0');
  await sel('2','if');await fact(1);await tap('dialog [data-k="ge"]');await fixed('100');await input('21',1);await fixed('0');
  await act('read');assert.match(await q('.rule').innerText(),/100/);await act('build');
  await apply('Check threshold','Call',true);
  const url=p.url(),id=new URL(url).searchParams.get('composition');assert(id);
  const status=()=>p.evaluate(async id=>(await fetch('/api/workbench/logic-review/'+id+'/readiness')).json(),id);
  const locked=async()=>assert.equal(await p.evaluate(async id=>(await fetch('/api/workbench/logic-review/'+id+'/rune-export')).status,id),409);
  await p.reload();await by('Call').waitFor();await settle();await locked();
  await q('#view-home').click();await by('Fictional margin notice').click();await by('Call').waitFor();await settle();
  assert.equal(new URL(p.url()).searchParams.get('composition'),id);
  await p.setViewportSize({width:1024,height:768});await by('+ Add step').waitFor();
  await p.setViewportSize({width:1440,height:860});mark('Reopened draft, unverified export blocked');
  const cases=[[250,false,100,'Boundary'],[249.99,false,0,'Below'],[300,true,0,'Dispute'],[300,false,150,'Above'],[50,false,0,'Floor'],[150,false,0,'Equal posted']];
  for(const [amount,dispute,want,name] of cases){
   await p.goto(url);await by('Call').waitFor();await settle();await q('#workflow-test').click();await click('New test');
   const fields=q('.ct-draft input:visible:not([type=checkbox],[type=radio])');
   await fields.first().fill(name);await fields.nth(1).fill(String(amount));await fields.nth(2).fill('150');
   await q('.ct-draft select:visible').last().selectOption(String(dispute));await settle();
   await click('Enter expected result');
   await q('.ct-expected input:visible:not([type=checkbox],[type=radio])').first().fill(String(want));
   await p.getByLabel('Checked by').fill('Synthetic UI test');
   await q('.ct-expected textarea').fill('Undisputed shortfalls of at least USD 100 are payable.');
   await settle();await q('[data-run-test]').click();
   await by('Matched').waitFor({timeout:210000});await click('Explain');await q('.oe-working').waitFor();
   assert.doesNotMatch(await q('.oe-working').innerText(),/unavailable|could not be verified|unsupported/i);
   const until=Date.now()+240000;let row;
   do{
    row=(await status()).cases?.find(c=>c.name===name);
    if(row?.rune==='TESTED'||row?.rune==='FAILED')break;
    await p.waitForTimeout(2000)
   }while(Date.now()<until);
   assert.equal(row?.rune,'TESTED');assert.equal(row.comparison,'MATCHES');assert(row.businessVerified);
   assert.equal(Number(row.wholeOutput.actual),want);mark(name+' independently verified '+want)
  }
  const ready=await status();assert.equal(ready.status,'READY');assert.equal(ready.cases.length,6);
  await p.goto(url);await by('+ Add step').waitFor();await settle();await q('#workflow-rune').click();
  // viewCode first paints the review controls, then replaces them with the async preview.
  // Wait for that preview before navigating back to the stable review.
  const review=q('#export-host .f-code').getByRole('button',{name:'Review for export',exact:true});
  await review.waitFor({timeout:90000});
  assert((await q('#export-host .f-program').textContent()).trim());
  await locked();mark('Verified preview available, approved download blocked');
  await review.click();
  const approve=q('#export-host .fr-release').getByRole('button',{name:'Approve for export',exact:true});
  await approve.waitFor({timeout:90000});
  const current=await status();
  assert.equal(current.status,'READY');
  assert.match(ready.definitionHash,/^[a-f0-9]{64}$/);
  assert.equal(current.definitionHash,ready.definitionHash);
  assert.equal(current.evidenceHash,ready.evidenceHash);
  await approve.click();await by('Export code').waitFor({timeout:90000});
  const approved=await status();assert.equal(approved.status,'APPROVED');
  assert.equal(approved.definitionHash,ready.definitionHash);
  assert.equal(approved.approval.definitionHash,ready.definitionHash);
  assert.match(approved.approval.sourceHash,/^[a-f0-9]{64}$/);
  for(let i=0;i<2;i++){
   if(i){await p.reload();await by('Export code').waitFor({timeout:90000})}
   const [d]=await Promise.all([p.waitForEvent('download',{timeout:60000}),click('Export code')]);
   const bytes=fs.readFileSync(await d.path());assert(bytes.length>0);
   assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),approved.approval.sourceHash);
   await d.delete();mark('Verified download '+(i+1)+' matched approved bytes')
  }
  await p.goto(base+'/');await by('Create contract').waitFor();
  const menu=async(name,op)=>{
   await p.getByRole('button',{name:'Actions for '+name,exact:true}).click();
   await q('.library-menu:popover-open').getByText(op,{exact:true}).click();
  };
  const submit=async()=>{await q('.library-action [type=submit]').click();await q('.library-action').waitFor({state:'detached'})};
  for(const [tab,title] of [['Contracts','Fictional margin notice'],['Functions','Calculate shortfall'],['Functions','Bonus draft']]){
   await click(tab);await menu(title,'Duplicate');await submit();
   const copy='Backup '+title;
   await menu('Copy of '+title,'Rename');await q('.library-action input').fill(copy);await submit();
   await menu(copy,'Move to Trash');await click('Cancel');
   await menu(copy,'Move to Trash');await submit();await click('Trash');await p.reload();
   await by(copy).waitFor();await click('Restore');await click(tab);
   await menu(copy,'Move to Trash');await submit();await click('Trash');
   await menu(copy,'Delete permanently');await click('Cancel');
   await menu(copy,'Delete permanently');await submit();await click(tab);await by(title).waitFor();
   mark('Library actions passed for '+title);
  }
  assert.deepEqual(errors,[]);mark('Browser acceptance passed')
 }catch(e){
  console.error('Step detail',(await q('#source pre').first().textContent({timeout:1000}).catch(()=>'' )).slice(-410));
  console.error('UI state', (await q('body').innerText().catch(()=>'')).slice(-780).replace(/[a-f0-9]{32,}/gi,'[id]'));
  throw e
 }finally{await browser.close()}
}
main().catch(e=>{console.error(String(e.stack).replace(/[a-f0-9]{32,}/gi,'[id]').slice(0,780));process.exitCode=1})
