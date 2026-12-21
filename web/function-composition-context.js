/* Occurrence-scoped authoring. Never writes composition references into a function. */
window.FrielFunctionCompositionContext=H=>{
 'use strict';
 const copy=v=>structuredClone(v),S=H.state;
 let workflowContext=null,plan=null,owner=null,epoch=0,bindings=[],publicInputs=[],labels=new Map(),contextState='loading',contextError='',firstOccurrenceId=null,loadRequest=0;
 const active=()=>!!S()&&!!H.origin()&&(H.origin().candidateFunctionId||H.origin().attachment?.functionId)===S().id;
 const workflowMode=()=>!!(H.origin()?.workflow||workflowContext);
 const key=()=> 'friel.function.sources.'+H.origin().compositionId+'.'+H.origin().occurrenceId+'.'+S().id;
 const ref=()=>S().readOnlyRevision?copy(S().selectedReference||H.origin().attachment):{kind:'draft',functionId:S().id,featureProfile:S().featureProfile,editRevision:S().editRevision,definitionHash:S().definitionHash};
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const needsAttachment=()=>active()&&JSON.stringify(canonical(ref()))!==JSON.stringify(canonical(H.origin().attachment));
 const originIdentity=o=>JSON.stringify(canonical({compositionId:o.compositionId,occurrenceId:o.occurrenceId,expectedRevision:o.expectedRevision,attachment:o.attachment}));
 function sameOrigin(encoded){try{return originIdentity(JSON.parse(encoded))===originIdentity(H.origin());}catch{return false;}}
 function payload(){const o=H.origin();return {expectedRevision:o.expectedRevision,occurrenceId:o.occurrenceId,attachment:o.attachment,reference:ref()};}
 function persist(){if(!workflowMode()&&active()&&plan)sessionStorage.setItem(key(),JSON.stringify(plan));}
 function loaded(){epoch++;loadRequest++;owner=S();plan=null;bindings=[];publicInputs=[];labels=new Map();contextState='loading';contextError='';firstOccurrenceId=null;workflowContext=null;if(!active())return;
  if(!H.origin().workflow)try{const origin=H.origin();if(origin.attachment&&sessionStorage.getItem('friel.workflow.active.'+origin.compositionId)==='true'){workflowContext={workflowId:origin.compositionId,definitionHash:'',reference:copy(origin.attachment)};const saved=JSON.parse(sessionStorage.getItem('friel.workflow.draft.'+origin.compositionId)||'null'),definition=saved?.definition,step=definition?.steps?.find(item=>item.occurrenceId===origin.occurrenceId);if(definition?.workflowId===origin.compositionId&&definition.contentHash&&origin.attachment&&step?.function&&JSON.stringify(canonical(step.function))===JSON.stringify(canonical(origin.attachment)))workflowContext={workflowId:origin.compositionId,definitionHash:definition.contentHash,reference:copy(origin.attachment)};}}catch{}
  if(workflowMode()){plan={workflow:true,known:S().step.rune.inputs.map(port=>port.id),sources:{},contracts:{},validation:{},defaults:{},candidate:ref()};loadContext();return;}try{const saved=JSON.parse(sessionStorage.getItem(key())||'null');if(saved?.origin&&sameOrigin(saved.origin))plan=saved;}catch{}if(!plan)plan={origin:originIdentity(H.origin()),known:S().step.rune.inputs.map(p=>p.id),sources:{},contracts:{},validation:{},candidate:ref()};plan.contracts||={};plan.validation||={};plan.defaults||={};sync();persist();loadContext();}
 function ready(){return active()&&contextState==='ready';}
 function stageDefaults(){
  if(workflowMode()||!ready()||!plan||owner!==S())return;
  for(const p of S().step.rune.inputs){if(Object.hasOwn(plan.sources,p.id)||bindings.some(b=>b.destination.occurrenceId===H.origin().occurrenceId&&b.destination.inputPortId===p.id))continue;plan.defaults[p.id]=true;plan.sources[p.id]={kind:'supplied',name:p.name};plan.contracts[p.id]=signature(p);plan.validation[p.id]='';}persist();
 }
 function loadContext(){
  if(!active())return Promise.resolve();const subject=S(),visit=epoch,request=++loadRequest;contextState='loading';contextError='';
  return preview(undefined,false).then(()=>{if(subject===S()&&visit===epoch&&request===loadRequest){H.render();checkpoint();}}).catch(error=>{if(subject!==S()||visit!==epoch||request!==loadRequest)return;if(error.cancelled)return loadContext();contextState='failed';contextError=error.message||'Input sources could not be loaded.';H.render();H.notice(contextError);});
 }
 function signature(p){
  const locals=S().step.rune.localTypes||[],reachable=new Set();
  function visit(id){const d=locals.find(d=>d.id===id);if(!d||reachable.has(id))return;reachable.add(id);
   visit(d.type);for(const f of [...(d.fields||[]),...(d.alternatives||[])])visit(f.type);
  }
  visit(p.type);
  return JSON.stringify({type:p.type,min:p.min,max:p.max,constraints:p.constraints||{},localTypes:locals.filter(t=>reachable.has(t.id))});
 }
 function sync(){if(!active()||!plan||owner!==S())return;if(workflowMode()){try{workflowPreview();}catch(error){contextState='failed';contextError=error.message;}return;}for(const p of S().step.rune.inputs){if(!plan.known.includes(p.id)){plan.known.push(p.id);plan.defaults[p.id]=true;plan.sources[p.id]={kind:'supplied',name:p.name};}if(plan.sources[p.id]&&plan.contracts[p.id]!==signature(p)){plan.contracts[p.id]=signature(p);plan.validation[p.id]=plan.sources[p.id].kind==='supplied'?'':'Check this source after the input changes.';}}stageDefaults();persist();}
 function checkpoint(){if(!active()||!plan||owner!==S())return;if(workflowMode()){try{workflowPreview();}catch(error){contextState='failed';contextError=error.message;}H.render();return;}const subject=S(),currentPlan=plan,visit=epoch,reference=JSON.stringify(ref());plan.candidate=ref();persist();for(const [id,source] of Object.entries(plan.sources)){const p=S().step.rune.inputs.find(p=>p.id===id);if(!p)continue;if(source.kind==='supplied'){plan.validation[id]='';continue;}if(source.kind==='absent'){plan.validation[id]=p.min===0?'':'This input is required; choose a source.';continue;}const chosen=JSON.stringify(source);H.api('/api/workbench/compositions/'+H.origin().compositionId+'/function-context','POST',{...payload(),inputPortId:id}).then(result=>{if(subject!==S()||visit!==epoch||currentPlan!==plan||reference!==JSON.stringify(ref())||chosen!==JSON.stringify(plan.sources[id]))return;const option=result.options.find(o=>JSON.stringify(o.source)===chosen);plan.validation[id]=option?.allowed?'':option?.reason||'The selected source is unavailable. Choose a source explicitly.';persist();H.render();}).catch(error=>{if(subject===S()&&visit===epoch&&currentPlan===plan&&reference===JSON.stringify(ref())&&chosen===JSON.stringify(plan.sources[id])){plan.validation[id]=error.message;persist();H.render();}});}persist();}

 function label(source,port){if(workflowMode()&&plan?.candidateChanged)return 'Source to review';if(workflowMode()&&!ready())return 'Review the input source';if(!source||plan?.defaults?.[port.id])return ready()?'Choose input source':'Checking source…';if(source.kind==='supplied')return 'Ask me when testing';if(source.kind==='absent')return 'Optional input left absent';if(source.kind==='input')return 'Contract input · '+(publicInputs.find(i=>(i.instructionInputId||i.id)===source.inputId)?.name||port.name);if(source.kind==='literal')return 'Fixed value · '+source.value;return labels.get(JSON.stringify(source))||'From another step';}
 function selected(id){return plan?.sources[id]||bindings.find(b=>b.destination.occurrenceId===H.origin().occurrenceId&&b.destination.inputPortId===id)?.source;}
 function workflowPreview(){
  const origin=H.origin(),marker=origin.workflow||workflowContext;let saved;try{saved=JSON.parse(sessionStorage.getItem('friel.workflow.draft.'+origin.compositionId)||'null');}catch{}
  const definition=saved?.definition,step=definition?.steps?.find(item=>item.occurrenceId===origin.occurrenceId),same=(a,b)=>!!a&&!!b&&JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
  if(!definition||definition.workflowId!==origin.compositionId||marker.workflowId!==origin.compositionId||definition.contentHash!==marker.definitionHash||!same(step?.function,marker.reference)||!same(origin.attachment,marker.reference))throw Error('These inputs belong to a different function or contract version. Review their sources in Design Studio.');
  plan.candidateChanged=!same(ref(),marker.reference);if(plan.candidateChanged){bindings=[];publicInputs=[];labels=new Map();contextState='ready';contextError='';plan.defaultFinalOutput=false;return {bindings,compositionInputs:[],options:[]};}
  bindings=Object.entries(step.reads||{}).map(([inputPortId,source])=>({destination:{occurrenceId:origin.occurrenceId,inputPortId},source:copy(source)}));publicInputs=copy(definition.externalInputs||[]);labels=new Map();
  for(const binding of bindings){const source=binding.source;let text;if(source.kind==='input'){const input=publicInputs.find(item=>item.id===source.inputId);text='You supply this value · '+(input?.name||'Input to review');}else if(source.kind==='absent')text='Optional input left absent';else if(source.kind==='output'){const producer=definition.steps.find(item=>item.occurrenceId===source.occurrenceId),index=definition.sequence.indexOf(source.occurrenceId);text=(producer?.kind==='placeholder'?'Simulated output from step ':'Calculated by step ')+String(index+1).padStart(2,'0')+' · '+(producer?.name||'Earlier step');if(source.fieldPath?.length)text=marker.readLabels?.[binding.destination.inputPortId]||text+' · selected field';}else if(source.kind==='election')text='Agreement election · '+source.value;else if(source.kind==='literal')text='Fixed amount · '+source.value;else text='Where this value comes from needs review in Design Studio';labels.set(JSON.stringify(source),text);}
  contextState='ready';contextError='';plan.defaultFinalOutput=false;return {bindings,compositionInputs:publicInputs,options:[]};
 }
 function changeInComposer(){if(H.returnToComposer)return H.returnToComposer();H.notice('Change input sources in Design Studio.');}
 async function preview(input,interactive=true){if(workflowMode())return workflowPreview();const current=S(),visit=epoch,dialogEpoch=H.contextEpoch();let exact;const obsolete=()=>current!==S()||visit!==epoch||exact&&exact!==JSON.stringify(ref())||interactive&&dialogEpoch!==H.contextEpoch();try{await H.flush();if(obsolete())throw Error('The function context changed.');exact=JSON.stringify(ref());const result=await H.api('/api/workbench/compositions/'+H.origin().compositionId+'/function-context','POST',{...payload(),...(input?{inputPortId:input.id}:{})});if(obsolete())throw Error('The function changed while sources were loading.');if(!Array.isArray(result.bindings)||!Array.isArray(result.compositionInputs)||!Array.isArray(result.options))throw Error('Input source context is unavailable. Retry loading sources.');bindings=result.bindings;publicInputs=result.compositionInputs;firstOccurrenceId=result.firstOccurrenceId||H.origin().firstOccurrenceId;contextState='ready';contextError='';plan.defaultFinalOutput=!!result.defaultFinalOutputSource&&needsAttachment();stageDefaults();for(const option of result.options)labels.set(JSON.stringify(option.source),option.label);persist();return result;}catch(error){if(obsolete())throw {cancelled:true,message:'Source preview superseded.'};throw error;}}

 function set(id,source){if(workflowMode())return changeInComposer();if(!active()||owner!==S())return;delete plan.defaults[id];plan.sources[id]=copy(source);plan.contracts[id]=signature(S().step.rune.inputs.find(p=>p.id===id));plan.validation[id]='';persist();H.closeContext();H.render();}
 function annotation(card,p){if(!active()||!plan)return;
  const incoming=selected(p.id);
  if(!workflowMode()&&ready()&&p.min===1&&incoming?.kind==='supplied'&&!plan.defaults[p.id]&&!plan.validation[p.id]
     &&!H.origin().earlierSteps?.length&&!publicInputs.length)return;
  if(workflowMode()){const block=H.make('div','','composition-input-source workflow-input-context');block.append(H.make('span',sourceLabel(p),'source-label'));if(!ready()&&contextError)block.append(H.make('small',contextError,'source-review-note'));card.append(block);return;}const block=H.make('div','','composition-input-source'),selector=H.button('',()=>sources(p).catch(e=>{if(!e.cancelled)H.notice(e.message);}),'input-source-selector');selector.disabled=!ready()||!!(H.origin()?.reviewOnly&&S()?.readOnlyRevision&&!needsAttachment());selector.setAttribute('aria-label','Input source for '+(p.name||'unnamed input')+': '+label(selected(p.id),p));selector.setAttribute('aria-haspopup','dialog');const arrow=H.make('span','⌄','source-selector-arrow');arrow.setAttribute('aria-hidden','true');selector.append(H.make('span',label(selected(p.id),p),'source-label'),arrow);block.append(H.make('small','Input source','source-caption'),selector);if(plan.validation[p.id])block.append(H.make('small',plan.validation[p.id],'source-review-note'));card.append(block);}
 // Retain removed inputs' staged choices for Undo, while only live inputs participate in Use.
 const liveSources=()=>Object.entries(plan?.sources||{}).filter(([id])=>S()?.step.rune.inputs.some(p=>p.id===id));
 function pending(box){if(workflowMode()&&active()&&plan)return;if(!active()||!plan||H.origin()?.reviewOnly&&S()?.readOnlyRevision&&!needsAttachment())return;const line=H.make('div','','composition-pending');if(!ready()){line.append(H.make('span',contextState==='failed'?contextError:'Loading input sources…'));if(contextState==='failed'){const subject=S(),visit=epoch;line.append(H.button('Retry loading sources',()=>{if(subject!==S()||visit!==epoch)return;const job=loadContext();H.render();return job;},'quiet'));}}else{if(!plan.defaultFinalOutput)return;line.append(H.make('span','Final result: '+(S().step.rune.output?.name||'function output')));}box.append(line);}

 function describe(port){const labels={number:'Number',int:'Whole number',string:'Text',boolean:'Boolean',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date and time with zone'};return (labels[port.type]||'Local type')+' · '+port.min+'..'+port.max+(Object.keys(port.constraints||{}).length?' · Value rules preserved':'');}
 async function sources(p){if(workflowMode())return changeInComposer();const current=S(),options=await preview(p);if(current!==S())return;H.context('Choose input source · '+p.name,body=>{body.append(H.make('p','Choose where '+p.name+' gets its value in this contract.','muted'));const supplied=H.make('section','','context-source-group'),shared=H.make('section','','context-source-group'),upstream=H.make('section','','context-source-group');supplied.append(H.make('h3','Value supplied at test time'));const separate=H.button('Ask me when testing',()=>set(p.id,{kind:'supplied',name:p.name}),'tile');separate.append(H.make('small','Enter '+p.name+' when testing.'));supplied.append(separate);shared.append(H.make('h4','Reuse a contract input'),H.make('p','Uses the same value wherever this input is connected.','muted'));upstream.append(H.make('h3','Use another step’s result'));const hidden=H.make('details'),why=H.make('summary','Unavailable sources');hidden.append(why);for(const option of options.options){const name=option.source.kind==='input'?(publicInputs.find(i=>i.instructionInputId===option.source.inputId)?.name||option.label):option.label;const b=H.button(name,()=>set(p.id,option.source),'tile');if(!option.allowed){hidden.append(H.make('p',name+' · '+(/cycle/i.test(option.reason)?'This would make a step depend on itself.':'This source cannot supply the required type of value.')));continue;}if(option.reason)b.append(H.make('small',option.reason));(option.source.kind==='input'?shared:upstream).append(b);}if(shared.childElementCount>2)supplied.append(shared);body.append(supplied);if(upstream.childElementCount>1)body.append(upstream);if(hidden.childElementCount>1)body.append(hidden);if(p.min===0)body.append(H.button('Leave optional input absent',()=>set(p.id,{kind:'absent'}),'quiet'));});}


 function upstream(){if(workflowMode())return changeInComposer();preview().then(result=>H.context('From another step',body=>{body.append(H.make('p','Choose an earlier result to use as the input.','muted'));for(const option of result.options){const b=H.button(option.label,()=>confirmInput(option),'tile');b.disabled=!option.allowed;b.append(H.make('small',option.proposedInput?describe(option.proposedInput):option.reason||'Unavailable'));if(option.proposedInput&&option.reason)b.append(H.make('small',option.reason));body.append(b);}if(!result.options.length)body.append(H.make('p','Add another step and create its function first.','muted'));})).catch(e=>{if(!e.cancelled)H.notice(e.message);});}
 function confirmInput(option){const subject=S();H.context('Name input',body=>{const p=option.proposedInput;let name=p.name||'';H.field(body,'Name in this function',name,v=>name=v);body.append(H.make('p',describe(p),'type-chip'),H.make('p','Connected output: '+option.label,'muted'));if(Object.keys(p.constraints||{}).length)body.append(H.make('p',Object.entries(p.constraints).map(([k,v])=>k+': '+v).join(', '),'muted'));body.append(H.button('Add input',()=>{if(S()!==subject||!name.trim())return;if(S().step.rune.inputs.length>=32){H.notice('Use at most 32 function inputs.');return;}const input={...copy(p),id:crypto.randomUUID(),name:name.trim()};H.mutate(s=>s.rune.inputs.push(input));set(input.id,option.source);},'primary'));});}
 function addInput(ordinary){return ordinary();}
 async function applyWorkflow(){
  const subject=S(),visit=epoch;await H.flush();if(subject!==S()||visit!==epoch)throw Error('The function changed. Select Use function again.');workflowPreview();
  const o=H.origin(),storageKey='friel.workflow.draft.'+o.compositionId,before=sessionStorage.getItem(storageKey),saved=JSON.parse(before||'null');
  if(!saved?.definition)throw {code:'WORKFLOW-CHANGED',message:'Your contract draft is unavailable. Your function edits are saved. Reopen this step in Design Studio.'};
  const data={definition:copy(saved.definition),expectedSavedRevision:saved.definition.revision,occurrenceId:o.occurrenceId,attachment:copy(o.attachment),reference:ref()};
  const recoveryKey='friel.function.workflow-apply.'+o.compositionId+'.'+o.occurrenceId+'.'+S().id;let pending;try{pending=JSON.parse(sessionStorage.getItem(recoveryKey)||'null');}catch{}
  if(!pending||JSON.stringify(canonical(pending.data))!==JSON.stringify(canonical(data)))pending={data,requestId:crypto.randomUUID()};
  sessionStorage.setItem(recoveryKey,JSON.stringify(pending));
  const result=await H.api('/api/workbench/workflow-function-applications/'+encodeURIComponent(o.compositionId),'POST',{...data,requestId:pending.requestId});
  if(subject!==S()||visit!==epoch||sessionStorage.getItem(storageKey)!==before)throw {code:'WORKFLOW-CHANGED',message:'This contract draft changed while your function was being added. Your function edits are saved. Reopen this step in Design Studio.'};
  if(result.definition?.workflowId!==o.compositionId||!result.application)throw Error('The function could not be added. Select Use function to check the saved result.');
  saved.definition=copy(result.definition);saved.dirty=!!saved.dirty||!!result.application.changed;if(result.application.changed&&saved.expectation)saved.expectation.considered=false;
  sessionStorage.setItem(storageKey,JSON.stringify(saved));sessionStorage.setItem('friel.workflow.application.notice.'+o.compositionId,result.application.changed?'The function has been applied to the step.':'This function is already selected for the contract.');sessionStorage.removeItem(recoveryKey);return result;
 }
 async function apply(useStepResult=false){if(!active())throw Error('The originating function context is unavailable.');if(workflowMode())return applyWorkflow();const subject=S(),visit=epoch,recoveryKey=key(),submittedPlan=plan;await H.flush();if(subject!==S()||visit!==epoch||plan!==submittedPlan)throw Error('The function context changed. Your pending sources are retained.');try{await preview(undefined,false);}catch(error){if(subject===S()&&visit===epoch&&plan===submittedPlan){contextState='failed';contextError=error.message||'Input sources could not be loaded.';H.render();}throw error;}if(subject!==S()||visit!==epoch||plan!==submittedPlan)throw Error('The function context changed. Your pending sources are retained.');const missing=invalidSource();if(missing)throw Error('Choose a source for '+missing.name+' in Inputs.');const sources=liveSources().filter(([id])=>!plan.defaults[id]).map(([id,source])=>({inputPortId:id,source:source.kind==='supplied'?{...source,name:S().step.rune.inputs.find(p=>p.id===id)?.name||source.name}:source}));const result=await H.api('/api/workbench/compositions/'+H.origin().compositionId+'/apply-function','POST',{...payload(),sources,...(useStepResult===true?{useStepResult:true}:plan.defaultFinalOutput?{defaultFinalOutput:true}:{})});sessionStorage.removeItem(recoveryKey);if(subject===S()&&visit===epoch&&plan===submittedPlan){plan=null;epoch++;}return result;}

 function sourceLabel(port) {
  if(!active() || !plan) return '';
  if(workflowMode()&&plan.candidateChanged&&ready()){
   const original=H.origin().originalInputs?.find(p=>p.id===port.id);
   const saved=H.origin()?.workflow?.readLabels?.[port.id];
   if(saved&&original&&original.type===port.type&&original.min===port.min&&original.max===port.max)return 'Previously · '+saved;
  }
  if(contextState==='failed') return 'Input source needs review';
  const source=selected(port.id);
  if(ready() && !plan.candidateChanged && source?.kind==='input') {
   const upstream=publicInputs.find(item=>(item.instructionInputId||item.id)===source.inputId);
   if(upstream?.name) return 'Contract input · '+upstream.name;
  }
  if(source?.kind==='output'&&H.origin()?.producerNames?.[source.occurrenceId]){
   return 'From '+H.origin().producerNames[source.occurrenceId];
  }
  return label(source,port);
 }
 // A guided input uses the same source preview and staging as the native picker.
 function stageGuided(entries){
  if(!entries.length)return;
  if(!active()||!plan||workflowMode()||owner!==S())throw Error('Reopen the step before connecting inputs.');
  for(const [id,source] of entries){
   const port=S().step.rune.inputs.find(p=>p.id===id);
   if(!port)throw Error('Reopen the input before connecting its source.');
   delete plan.defaults[id];plan.sources[id]=copy(source);plan.contracts[id]=signature(port);plan.validation[id]='';
  }
  persist();H.render();
 }
 function invalidSource(){return active()&&!workflowMode()&&plan&&S().step.rune.inputs.find(p=>plan.validation[p.id]||plan.defaults[p.id]||!selected(p.id));}
 return {active,ready,workflowMode,trialSource:id=>copy(selected(id)||null),isFinal:()=>active()&&!!plan?.defaultFinalOutput,invalidSource,stageGuided,preview,needsAttachment,loaded,sync,checkpoint,sourceLabel,annotation,pending,addInput,apply,hasPending:()=>!workflowMode()&&!!plan&&(liveSources().some(([id])=>!plan.defaults[id])||!!plan.defaultFinalOutput)};
};

/* Read-only business explanations. Never adds metadata to a function or its ports. */
window.FrielFunctionGuidance=(()=>{
 'use strict';
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const same=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
 const clean=v=>typeof v==='string'?v.trim():'';
 const quote=v=>'“'+v+'”';
 const typeName=p=>({date:'date',boolean:'yes/no value',number:'number',int:'whole number',string:'text value',time:'time',dateTime:'date and time',zonedDateTime:'date and time'}[p?.type]||'value');
 function uses(e,id,depth=0){if(!e||typeof e!=='object'||depth>40)return false;if(e.kind==='reference'&&e.inputId===id)return true;return Object.values(e).some(v=>Array.isArray(v)?v.some(x=>uses(x,id,depth+1)):v&&typeof v==='object'&&uses(v,id,depth+1));}
 function describe(step,note,reads={}){
  const r=step.rune||{},e=r.set?.expression||{},output=r.output||{},inputs=r.inputs||[];
  const one=e.kind==='if'&&e.rules?.length===1?e.rules[0]:null;
  const isPair=one&&['or','and'].includes(one.when?.kind)&&one.when.left?.kind==='reference'&&one.when.right?.kind==='reference';
  const inputDescriptions=new Map(inputs.map(p=>{
   const matches=(note?.inputContracts||[]).filter(c=>(c.name===p.name||c.logicalId&&reads[p.id]?.kind==='input'&&reads[p.id].inputId===c.logicalId)&&(!['number','int','boolean','string','date','time','dateTime','zonedDateTime'].includes(c.type)||c.type===p.type)&&Number(c.min)===Number(p.min)&&String(c.max)===String(p.max));
   let text=matches.length===1?clean(matches[0].description):clean(p.description);
   if(!text){if(p.type==='boolean'&&e.kind==='if'&&e.rules.some(rule=>uses(rule.when,p.id)))text='A yes/no fact used to decide which result this rule returns.';
    else if(one?.then?.kind==='reference'&&one.then.inputId===p.id)text='The '+typeName(p)+' selected when the rule’s condition is met.';
   }
   return [p.id,text];
  }));
  let explanation=clean(note?.description)||clean(step.purpose);
  if(!explanation||explanation===step.name){
   if(one){const selected=one.then?.kind==='reference'?inputs.find(p=>p.id===one.then.inputId)?.name:null;
    explanation=selected?'Returns '+quote(selected)+' when the condition shown below is met.':'Checks the condition and selects the corresponding result.';
   }else explanation='Applies the rule shown below to these inputs and returns the declared output.';
  }
  let result=clean(note?.outputContract?.description),scope=clean(note?.outputContract?.businessScope);
  const selected=one?.then?.kind==='reference'?inputs.find(p=>p.id===one.then.inputId)?.name:null;
  if(!result&&selected&&e.otherwise?.kind==='empty')result='Returns '+quote(selected)+' when the rule applies. '+(isPair&&one.when.kind==='or'?'If neither condition is met, no '+typeName(output)+' is returned.':'When the condition is not met, no '+typeName(output)+' is returned.');
  if(!result)result=scope?'Represents '+scope+'.':'The '+typeName(output)+' produced by this function.';
  if(output.min===0&&!/no .+ is returned/.test(result))result+=' The rule may return no '+typeName(output)+' when it does not apply.';
  return {inputs:inputDescriptions,function:explanation,output:result};
 }
 function create(H){
  let requestKey='',metadata=null,serial=0;
  function selected(){
   const origin=H.origin(),s=H.state();if(!origin||!s||!(origin.candidateFunctionId||origin.attachment?.functionId)||s.id!==(origin.candidateFunctionId||origin.attachment?.functionId))return null;
   let saved;try{saved=JSON.parse(sessionStorage.getItem('friel.workflow.draft.'+origin.compositionId)||'null');}catch{return null;}
   const d=saved?.definition,marker=origin.workflow,step=d?.steps?.find(x=>x.occurrenceId===origin.occurrenceId);
   if(!d||d.workflowId!==origin.compositionId||!step?.function||!same(step.function,origin.attachment)||step.function.functionId!==s.id||!/^[a-f0-9]{64}$/.test(d.contentHash||''))return null;
   if(marker&&(marker.workflowId!==d.workflowId||marker.definitionHash!==d.contentHash||!same(marker.reference,step.function)))return null;
   return {definition:d,occurrenceId:step.occurrenceId,key:d.workflowId+'/'+d.contentHash+'/'+step.occurrenceId+'/'+s.id};
  }
  function ensure(){
   const context=selected();if(!context){if(requestKey){requestKey='';metadata=null;serial++;}return;}
   if(requestKey===context.key)return;requestKey=context.key;metadata=null;const visit=++serial,subject=H.state();
   H.api('/api/workbench/composer-workflows/'+encodeURIComponent(context.definition.workflowId)+'/validate','POST',{definition:context.definition}).then(response=>{
    if(serial!==visit||H.state()!==subject||selected()?.key!==context.key||!same(response.definition,context.definition))return;
    const source=response.steps?.find(x=>x.occurrenceId===context.occurrenceId)?.step,note=response.stepDefinitions?.components?.[context.occurrenceId];
    if(source&&note)metadata={source,note,reads:response.definition.steps.find(x=>x.occurrenceId===context.occurrenceId)?.reads||{}};render();
   }).catch(()=>{}); // Explanatory metadata is optional; source/attachment guards remain authoritative.
  }
  function current(){const step=H.state()?.step;if(!step)return null;const note=metadata&&same(metadata.source,step)?metadata.note:null;return describe(step,note,note?metadata.reads:{});}
  function paragraph(id,parent,text,before){
   let p=document.getElementById(id);if(!p){p=H.make('p','','function-explanation');p.id=id;}p.textContent=text;
   if(before)parent.insertBefore(p,before);else parent.append(p);return p;
  }
  function describeControl(control,id){if(control)control.setAttribute('aria-describedby',[...new Set([...(control.getAttribute('aria-describedby')||'').split(' ').filter(Boolean),id])].join(' '));}
  function render(){
   ensure();const copy=current();if(!copy)return;
   const cards=document.getElementById('input-cards');for(const card of cards?.querySelectorAll(':scope > [data-input]')||[]){
    const text=copy.inputs.get(card.dataset.input);if(!text)continue;
    const after=card.querySelector('.input-type-control'),p=paragraph('function-input-explanation-'+card.dataset.input,after?.parentElement||card,text,after?.nextSibling);
    describeControl(card.querySelector('.card-title'),p.id);
   }
   const column=document.getElementById('function-column'),heading=column?.querySelector('.builder-column-heading');
   if(column&&heading){
    const before=document.getElementById('calculation-cards');
    const p=paragraph('function-rule-explanation',before?.parentElement||column,copy.function,before);
    describeControl(document.getElementById('function-card'),p.id);
   }
   const output=document.getElementById('output-card');if(output){const p=paragraph('function-output-explanation',output.querySelector('.function-port-body')||output,copy.output);describeControl(document.getElementById('output-name'),p.id);}
   H.refreshLayout?.();
  }
  return {render,current};
 }
 return {describe,create};
})();
