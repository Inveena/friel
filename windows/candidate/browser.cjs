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
  await q('#create-own').click();await q('#create-name').fill('Threshold');
  await q('#create button[type=submit]').click();
  await tap('button.canvas-add-component:visible');
  await q('dialog.visual-picker[open] button.vp-card').filter({hasText:'Perform a function'}).click();
  await q('#functionName').fill('Check amount');await q('#outputName').fill('Payment');
  await tap('#inputs button.add');await act('newInput');
  await q('#pop input[name=name]').fill('Amount');await save();await settle();
  if(await q('.canvas [data-act=slot][data-drop="00"]').isVisible())
    await tap('#inputs [data-pick^="ref:"]');
  for(const [path,n] of [['01','10'],['1','10'],['2','0']]){
    await tap('.canvas [data-act=slot][data-drop="'+path+'"]');
    const direct=q('#pop summary').filter({hasText:'Enter a fixed value'});
    if(await direct.count()){
      await direct.click();await q('#quickValue').fill(n);await tap('#pop [data-act=quickUse]');
    }else{
      await tap('#pop [data-act=choose][data-k=fixed]');await q('#pop #fixed [name=v]').fill(n);await save()
    }
  }
  await q('#publish').click();await q('#pop .apply-preview').waitFor();await save();
  await q('#workflow-rune:visible').waitFor();mark('Applied threshold');
  const url=p.url(),id=new URL(url).searchParams.get('composition');assert(id);
  const status=()=>p.evaluate(async id=>(await fetch('/api/workbench/logic-review/'+id+'/readiness')).json(),id);
  const locked=async()=>assert.equal(await p.evaluate(async id=>(await fetch('/api/workbench/logic-review/'+id+'/rune-export')).status,id),409);
  const reopen=async()=>{
    await p.goto(url);await q('#workflow-rune:visible').click();
    await p.waitForURL(u=>u.pathname==='/rune-workspace');
    await q('.release-panel:visible').waitFor({timeout:90000});await settle()
  };
  await reopen();
  async function completeSixCases(){
    let completed=0;
    for(const [n,want] of [[10,10],[9.99,0],[10.01,0],[0,0],[20,0],[100,0]]){
      await p.goto(url);await q('#workflow-test:visible').click();
      const value=q('.ct-inputs input[data-value-key]:visible');
      const add=p.getByRole('button',{name:'New test',exact:true});
      // The first visit creates a draft after loading. The disabled header button is transient.
      if(completed>0)await add.click();
      await value.waitFor();assert.equal(await value.count(),1);
      const name='Input '+n;await q('.ct-draft input[placeholder="Name this test"]').fill(name);
      await value.fill(String(n));await q('input[name=ct-outcome][value=manual]').check();
      await q('.ct-expected input[data-value-key]:visible').fill(String(want));
      await p.getByLabel('Checked by',{exact:true}).fill('Windows fixture');
      await q('.ct-expected textarea').fill('Pay ten for exactly ten units and zero otherwise.');
      await settle();
      const [run]=await Promise.all([p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/submit'),{timeout:90000}),q('[data-run-test=true]').click()]);
      assert(run.ok());let row;const deadline=Date.now()+210000;
      do{
        row=(await status()).cases.find(c=>c.name===name);
        if(row?.rune==='TESTED'||row?.rune==='FAILED')break;
        await p.waitForTimeout(2000)
      }while(Date.now()<deadline);
      assert.equal(row?.rune,'TESTED');assert.equal(row.status,'TESTED');
      assert.equal(row.wholeOutput.present,true);assert.equal(Number(row.wholeOutput.actual),want);
      completed++;
      mark(name+' independently verified '+want)
    }
    assert.equal(completed,6);await reopen()
  }
  await require('./release-test.cjs')(p,{status,locked,completeSixCases,reopen});
  mark('Draft, six checks, explicit approval and two approved hashes passed');
  assert.deepEqual(errors,[]);mark('Browser acceptance passed')
 }catch(e){
  console.error('UI status',new URL(p.url()).pathname,errors);
  throw e
 }finally{await browser.close()}
}
main().catch(e=>{console.error(String(e.stack).replace(/[a-f0-9]{32,}/gi,'[id]').slice(0,780));process.exitCode=1})

