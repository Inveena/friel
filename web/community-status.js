/* Shared, read-only assessment presentation and direct step review.
   Status is supplied by the server for the exact definition; this helper never infers green. */
window.FrielComposerStatusUI=(()=>{
 'use strict';
 const labels={SCENARIO_CHECKED:'Result approved in this test',CHECKED:'Function reviewed',NEEDS_ATTENTION:'Needs attention',PROBLEM:'Problem found',NOT_CHECKED:'Not yet checked'};
 const icons={SCENARIO_CHECKED:'✓',CHECKED:'✓',NEEDS_ATTENTION:'!',PROBLEM:'×',NOT_CHECKED:'○'};
 const fallback=reason=>({code:'NEEDS_ATTENTION',label:labels.NEEDS_ATTENTION,reason:reason||'Status could not be confirmed. Refresh the assessment before relying on it.'});
 function status(value){return value&&Object.hasOwn(labels,value.code)?{code:value.code,label:labels[value.code],reason:String(value.reason||'')}:fallback();}
 function accept(response,definitionHash){if(!response||!definitionHash||response.definitionHash!==definitionHash||!Array.isArray(response.steps)||!Array.isArray(response.checklist))throw Error('The assessment belongs to a different operation version.');return {...response,status:status(response.status),steps:response.steps.map(row=>({...row,status:status(row.status)}))};}
 const canvasLabels={DRAFT:'Draft',READY_TO_TEST:'Ready to test',TEST_PASSED:'Test passed',TEST_FAILED:'Test failed',NEEDS_ATTENTION:'Needs information',CONTRACT_APPROVED:'Part of approved contract'};
 const canvasIcons={DRAFT:'○',READY_TO_TEST:'○',TEST_PASSED:'✓',TEST_FAILED:'×',NEEDS_ATTENTION:'!',CONTRACT_APPROVED:'✓'};
 function canvasStatus(row){const value=row?.canvasStatus;return value&&Object.hasOwn(canvasLabels,value.code)?{code:value.code,label:canvasLabels[value.code],reason:String(value.reason||'')}:{code:'NEEDS_ATTENTION',label:'Checking status',reason:'Current test evidence is not yet available.'};}
 return {labels,icons,fallback,status,accept,canvasStatus,canvasIcons};
})();
window.FrielComposerGuide=H=>{
 'use strict';
 const U=window.FrielComposerStatusUI,$=id=>document.getElementById(id),copy=v=>structuredClone(v),uid=()=>crypto.randomUUID();
 const node=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;};
 const button=(label,fn,cls='')=>{const b=node('button',label,cls);b.type='button';b.addEventListener('click',()=>Promise.resolve(fn()).catch(e=>H.tell?.(e.message||String(e))));return b;};
 const api=(path,method='GET',body)=>H.api(path,body===undefined?undefined:H.json(method,body));
 let stamp='',context=null,result=null,pending=false,failure='',epoch=0,currentOptions=null,showSources=false,overviewSelection='';
 let exportDialog=null,exportAttempt=null,exportTimer=0;
 const contextStamp=c=>JSON.stringify([c.contextKind,c.saved,c.finalResultConfirmed,c.definition]);
 const canCheckExport=c=>c?.contextKind==='composer-workflow'&&['friel-composer-workflow/3','friel-composer-workflow/4','friel-composer-workflow/5'].includes(c.definition?.profileLock?.profile);
 function invalidate(){stamp='';result=null;failure='';epoch++;}
 function leave(){invalidate();clearTimeout(exportTimer);exportAttempt=null;context=null;currentOptions=null;overviewSelection='';document.querySelectorAll('.composer-guide-dialog').forEach(d=>d.close());}
 async function previewAssessment(payload){
   const check=()=>api('/api/workbench/composer-status/preview','POST',payload);
   try{return await check();}catch(error){
     if(!payload.includeRuneExport||error.status!==403||error.code!=='ACCESS-001'||!window.FrielContractExport?.reconnectRead)throw error;
     await window.FrielContractExport.reconnectRead();return check();
   }
 }
 function update(options){
   currentOptions=options;const next=options.reviewContext||{definition:options.subject,saved:true,contextKind:'composition'},key=contextStamp(next);
   if(key!==stamp){stamp=key;context=next;result=null;failure='';pending=true;const mine=++epoch,hash=next.definition?.contentHash;
     if(exportDialog&&exportDialog.key!==key)exportDialog.dialog.close();
     if(exportAttempt&&exportAttempt.key!==key)exportAttempt=null;
     clearTimeout(exportTimer);
     Promise.resolve(previewAssessment({definition:copy(next.definition),saved:!!next.saved,contextKind:next.contextKind,...(next.finalResultConfirmed===undefined?{}:{finalResultConfirmed:next.finalResultConfirmed})})).then(response=>{if(mine!==epoch||stamp!==key)return;result=U.accept(response,hash);}).catch(e=>{if(mine===epoch&&stamp===key)failure=e.message||'Status unavailable';}).finally(()=>{if(mine===epoch&&stamp===key){pending=false;H.render?.();}});
   }
   return {...options,assessment:assessment(),showSources,reviewContext:next};
 }
 function assessment(){return result||{definitionHash:context?.definition?.contentHash,status:U.fallback(pending?'Checking this version…':failure||'Status has not been checked.'),runnable:false,checklist:[],steps:[],unavailable:!pending,pending};}
 function row(id){return assessment().steps.find(step=>step.occurrenceId===id)||{occurrenceId:id,status:U.fallback(pending?'Checking this calculation…':failure||'No verified assessment is available for this calculation.'),runnable:false};}
 function contractIsApproved(){
   const approval=assessment().contractApproval;
   return context?.saved===true&&approval?.approved===true&&approval.definitionHash===context.definition.contentHash;
 }
 // A step can be complete in isolation but blocked by an earlier unsourced input.
 function missingSources(subject){
   const missing=new Map(),children=new Map(),destinations=new Map();
   for(const {source,destination:d} of subject.instruction?.bindings||[]){
     destinations.set(d.occurrenceId+'/'+d.inputPortId,source);
     if(source.kind==='output'){
       if(!children.has(source.occurrenceId))children.set(source.occurrenceId,[]);
       children.get(source.occurrenceId).push(d.occurrenceId);
     }
   }
   for(const step of subject.steps){
     const port=step.step?.rune?.inputs?.find(p=>!destinations.has(step.occurrenceId+'/'+p.id));
     if(port)missing.set(step.occurrenceId,step.name+' needs a source for '+port.name+'.');
   }
   for(const [id,reason] of missing)for(const child of children.get(id)||[])if(!missing.has(child))missing.set(child,reason);
   return missing;
 }
 let blockedInputs=new Map();
 function tileStatus(step){
   const status=U.canvasStatus(step);
   if(pending)return {code:'DRAFT',label:'Checking…',reason:'Checking the saved rule.'};
   if(failure||!step?.canvasStatus||status.reason?.startsWith('Current evidence is unavailable'))
     return {code:'NEEDS_ATTENTION',label:'Status unavailable',reason:'Reopen this contract to check its status.'};
   if(status.code==='READY_TO_TEST'&&window.FrielDesktop?.compiler===false)
     return {code:'NEEDS_ATTENTION',label:'Verification unavailable',reason:'Reopen Community to try again.'};
   if(status.code==='READY_TO_TEST'&&blockedInputs.has(step.occurrenceId))
    return {code:'NEEDS_ATTENTION',label:'Check input source',reason:blockedInputs.get(step.occurrenceId)};
   if(context?.contextKind!=='composer-workflow')return status;
   if(status.code==='CONTRACT_APPROVED'&&contractIsApproved())return status;
   if(['TEST_PASSED','TEST_FAILED','CONTRACT_APPROVED'].includes(status.code))
     return {code:'READY_TO_TEST',label:'Ready to test',reason:'Review this version in Tests.'};
   return status;
 }
 function decorate(options){
   currentOptions=options;const bar=$('shared-flow-review');if(!bar)return;
   const a=assessment();bar.querySelectorAll('.composer-guide-toolbar,.composer-guide-overview').forEach(e=>e.remove());
   bar.querySelectorAll('.implicit-flow-status,.composer-assessment-summary').forEach(e=>e.remove());
   blockedInputs=options.connectInput?missingSources(options.subject):new Map();
   const cards=[...document.querySelectorAll('#navigator-board .friel-definition-card')];
   for(const card of cards){
     const id=card.dataset.component,s=row(id),st=tileStatus(s);
     card.dataset.checkStatus=st.code;
     card.querySelectorAll('.composer-card-assessment,.composer-card-reason,.composer-card-next,.composer-provided-tag,.composer-tile-status,.canvas-evidence-summary').forEach(e=>e.remove());
     const header=card.querySelector('.implicit-card-heading'),icon=node('span',U.canvasIcons[st.code],'composer-tile-status');
     const label=options.subject.steps.find(step=>step.occurrenceId===id)?.kind==='observation'&&st.code==='READY_TO_TEST'?'Input defined':st.label;
     icon.setAttribute('role','img');icon.setAttribute('aria-label',label);icon.title=label;header?.append(icon);
     card.querySelector('.shared-component-title')?.setAttribute('aria-description',label);
     const facts=node('div','','canvas-evidence-summary');
     facts.append(node('span',label,'canvas-test-label'));facts.title=st.reason;
     if(context?.contextKind!=='composer-workflow'){
       const review=s.humanReview||{},tags=[];
       if(review.functionReviewed)tags.push('Function reviewed');
       if(review.testResultReviewed)tags.push('Test result reviewed');
       if(review.workflowReviewed)tags.push('Contract steps reviewed');
       if(tags.length)facts.append(node('span',tags.join(' · '),'canvas-human-review'));
     }
     card.append(facts);
   }
 }
 return {update,decorate,assessment,row,invalidate,leave};
};
