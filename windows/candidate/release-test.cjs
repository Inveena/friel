'use strict';
// Separate 1.0 target. Do not select a policy by the labels visible in the browser.
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
module.exports=async function checkRelease(p,{status,locked,completeSixCases,reopen}){
 const panel=p.locator('.release-panel:visible');
 const action=name=>panel.getByRole('button',{name,exact:true});
 const first=await status();assert.equal(first.cases.length,0);assert.match(first.definitionHash,/^[a-f0-9]{64}$/);
 const download=async label=>{
  const [d]=await Promise.all([p.waitForEvent('download',{timeout:90000}),action(label).click()]);
  const bytes=fs.readFileSync(await d.path());assert(bytes.length);return bytes;
 };
 await locked();
 assert.equal(await action('Download approved package').count(),0);
 const [resp]=await Promise.all([p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/draft-zip')),download('Download draft')]);
 assert(resp.ok());assert.equal(resp.request().postDataJSON().definitionHash,first.definitionHash);
 await locked();assert.notEqual((await status()).status,'APPROVED');
 await completeSixCases();const ready=await status();assert.equal(ready.status,'READY');
 assert.equal(ready.definitionHash,first.definitionHash);assert.equal(ready.cases.length,6);
 for(const c of ready.cases){assert.equal(c.rune,'TESTED');assert.equal(c.comparison,'MATCHES');assert(c.businessVerified)}
 await locked();
 let started=0;const count=()=>{started++};p.on('download',count);
 try{
  const [r]=await Promise.all([p.waitForResponse(r=>new URL(r.url()).pathname.endsWith('/approve-flow')),action('Approve for export · Version '+ready.revision).click()]);
  assert(r.ok());const request=r.request().postDataJSON();
  assert.equal(request.definitionHash,ready.definitionHash);assert.equal(request.evidenceHash,ready.evidenceHash);
  await action('Download approved package').waitFor({timeout:90000});assert.equal(started,0);
 }finally{p.off('download',count)}
 const approved=await status();assert.equal(approved.status,'APPROVED');
 assert.equal(approved.approval.definitionHash,first.definitionHash);
 for(let i=0;i<2;i++){
  if(i)await reopen();
  const bytes=await download('Download approved package');assert.equal(hash(bytes),approved.approval.sourceHash);
 }
};
