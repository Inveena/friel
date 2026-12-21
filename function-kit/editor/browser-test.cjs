// Optional development check. Use a clean profile and throwaway synthetic files.
const assert=require('node:assert/strict');
const { chromium }=require('playwright');
const { spawn }=require('node:child_process');
const fs=require('node:fs/promises');
const os=require('node:os');
const {once}=require('node:events');
const path=require('node:path');

let browser, app, page, folder;
const errors=[], blocked=[];
const byId=id=>page.locator('#'+id);
const named=name=>page.getByLabel(name,{exact:true});
const press=name=>page.getByRole('button',{name,exact:true}).click();
const outcome=async value=>{
  await press('Run function');
  await waitForEngine();
  const text=await byId('result').innerText();
  assert.ok(text,await byId('notice').innerText());
  if (typeof value==='number') assert.equal(Number(await byId('result').locator('strong').innerText()),value);
  else assert.match(text,value);
  console.log(text.replaceAll('\n',' · '));
};
async function screenshot(name) {
  if (process.env.KIT_SHOTS) await page.screenshot({path:path.join(process.env.KIT_SHOTS,name+'.png'),fullPage:true});
}
async function start(){
  app=spawn('python3',['-B','launch.py','--no-browser'],{cwd:__dirname,stdio:['ignore','pipe','inherit']});
  const line=await Promise.race([
    once(app.stdout,'data').then(([data])=>String(data).trim()),
    once(app,'exit').then(()=>{throw Error('Launcher stopped');})
  ]);
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_BIN,
    args:['--disable-background-networking','--disable-component-update']});
  const context=await browser.newContext({viewport:{width:1370,height:890},acceptDownloads:true,serviceWorkers:'block'});
  await context.route('**/*',route=>{
    if (route.request().url().startsWith(line)) return route.continue();
    blocked.push(route.request().url());return route.abort();
  });
  page=await context.newPage();
  page.setDefaultTimeout(8500);
  page.on('pageerror',e=>errors.push(e.message));
  page.on('dialog',d=>d.accept());
  await page.goto(line);
  await page.waitForFunction(()=>document.getElementById('origin').textContent.includes('Two fees'),undefined,{timeout:7000});
  assert.ok(await page.evaluate(()=>document.querySelector('.port select:last-child').clientWidth>80));
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
}
async function stop(){
  await browser?.close();
  if (app && app.exitCode===null) {
    const exit=once(app,'exit');
    app.kill(); await exit;
  }
  browser=null;app=null;
}
async function select(label,value){
  await named(label).selectOption(value);
}
async function waitForEngine(){
  await page.waitForFunction(()=>!document.getElementById('work').inert,undefined,{timeout:95000});
}
async function formula(label,write){
  await press('Edit '+label+' expression');
  await write();
  await press('Apply expression');
  await byId('edit').waitFor({state:'hidden',timeout:3500});
}
async function save(name){
  await press('Save file');
  const download=page.waitForEvent('download');
  await press('Download JSON');
  const target=path.join(folder,name);
  await (await download).saveAs(target);
  return JSON.parse(await fs.readFile(target,'utf8'));
}
async function test(){
  folder=await fs.mkdtemp(path.join(os.tmpdir(),'kit-check-'));
  await start();
  await screenshot('initial');
  await press('Edit result expression');
  await screenshot('rule');
  await page.keyboard.press('Escape');
  const original=JSON.parse(await fs.readFile(path.join(__dirname,'../examples/two-fees.json'),'utf8'));
  assert.deepEqual(await save('example.json'),original);
  await press('New');
  await named('Function name').fill('Service charge');
  await named('Purpose').fill('Return two fees for a whole quantity at a signed tariff.');
  await press('+ Input');
  await named('Input 1 name').fill('Units');
  await select('Input 1 type','int');
  await press('+ Input');
  await named('Input 2 name').fill('Tariff');
  await press('+ Condition');
  await named('Condition 1 name').fill('Units must be non-negative');
  await formula('condition 1',async()=>{
    await select('Expression','ge');
    await select('Expression / Left',{label:'Input · Units'});
    await select('Expression / Right','int');
    await named('Expression / Right value').fill('0');
  });
  await press('+ Calculation');
  await named('Calculation 1 name').fill('Fee');
  await formula('calculation 1',async()=>{
    await select('Expression','multiply');
    await select('Expression / Left',{label:'Input · Units'});
    await select('Expression / Right',{label:'Input · Tariff'});
  });
  await named('Result name').fill('Charge');
  await formula('result',async()=>{
    await select('Expression','if');
    await select('Expression / If 1','eq');
    await select('Expression / If 1 / Left',{label:'Input · Units'});
    await select('Expression / If 1 / Right','int');
    await named('Expression / If 1 / Right value').fill('0');
    await select('Expression / Then 1','number');
    await named('Expression / Then 1 value').fill('0');
    await select('Expression / Otherwise','add');
    await select('Expression / Otherwise / Left',{label:'Calculation · Fee'});
    await select('Expression / Otherwise / Right',{label:'Calculation · Fee'});
  });
  const created=await save('created.json');
  assert.equal(created.function.rune.conditions.length,1);
  assert.equal(created.function.rune.aliases.length,1);
  await stop();
  await start();
  await byId('file').setInputFiles(path.join(folder,'created.json'));
  await page.waitForFunction(()=>document.getElementById('origin').textContent==='created.json');
  await named('Function name').fill('Service charge revised');
  const renamed=await save('renamed.json');
  created.function.name='Service charge revised';
  assert.deepEqual(renamed,created);
  await named('Tariff').fill('4');
  await named('Units').fill('0');
  await outcome(0);
  await named('Units').fill('-1');
  await outcome(/Units must be non-negative/);
  await screenshot('negative');
  await named('Units').fill('3');
  await outcome(24);
  await screenshot('charge');
  await press('View Rune');
  await byId('source').waitFor({state:'visible',timeout:7000});
  const source=await byId('source').textContent();
  assert.match(source,/func /);
  await press('Verify Rune');
  await waitForEngine();
  assert.match(await byId('verification').innerText(),/Rune verified/);
  await screenshot('rune');
  const runeDownload=page.waitForEvent('download');
  await press('Download Rune');
  const runePath=await (await runeDownload).path();
  assert.equal(await fs.readFile(runePath,'utf8'),source);
  for (const mutation of [d=>{d.format='unknown/9';},d=>{d.function.hidden='MUST_REMAIN_HIDDEN';},d=>{d.function.rune.set.expression.kind='invalid';}]) {
    const bad=structuredClone(renamed);mutation(bad);
    const request=page.waitForResponse(r=>r.url().endsWith('/readFunction'));
    await byId('file').setInputFiles({name:'unsupported.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});
    assert.equal((await (await request).json()).ok,false);
    await page.waitForFunction(()=>!document.getElementById('work').inert);
    assert.equal(await named('Function name').inputValue(),'Service charge revised');
    assert.doesNotMatch(await byId('notice').textContent(),/MUST_REMAIN_HIDDEN/);
  }
  await formula('result',()=>select('Expression / Otherwise',{label:'Calculation · Fee'}));
  await outcome(12);
  await press('Undo');
  assert.deepEqual(await save('restored.json'),renamed);
  await press('New');
  await named('Function name').fill('Complement');
  await named('Purpose').fill('Return the opposite Boolean value.');
  await press('+ Input');
  await named('Input 1 name').fill('Ready');
  await select('Input 1 type','boolean');
  await named('Result name').fill('Waiting');
  await select('Result type','boolean');
  await formula('result',async()=>{
    await select('Expression','not');
    await select('Expression / Value',{label:'Input · Ready'});
  });
  await select('Ready','true');
  await outcome(/false/);
  await save('boolean.json');
  await select('Ready','');
  await outcome(/Check the inputs/);
  await select('Input 1 presence','0');
  await select('Result presence','0');
  await formula('result',()=>select('Expression',{label:'Input · Ready'}));
  await outcome(/No result/);
  await select('Ready','false');
  await outcome(/false/);
  assert.deepEqual(errors,[]);assert.deepEqual(blocked,[]);
  console.log('Passed manual creation, local restart, typed outcomes, safe import, export and verification.');
}
test().catch(async err=>{
  console.error(err);
  if (page && !page.isClosed()) {
    console.error(await byId('notice').innerText({timeout:1000}).catch(()=>null));
    await screenshot('unexpected');
  }
  process.exitCode=1;
}).finally(stop);
