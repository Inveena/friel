/* Named function, dependency and whole-contract tests. Financial values are computed only by the pinned runner. */
window.FrielContractTests=(()=>{'use strict';
 const clone=v=>v===undefined?undefined:structuredClone(v),canon=v=>Array.isArray(v)?v.map(canon):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canon(v[k])])):v,fp=v=>JSON.stringify(canon(v));
 const node=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;},uuid=()=>crypto.randomUUID(),old=window.FrielTestPresentation;
 const resolve=(p,locals=[])=>{let type=p.type,decl=locals.find(d=>d.id===type),seen=new Set();while(decl?.kind==='typeAlias'&&!seen.has(type)){seen.add(type);type=decl.type;decl=locals.find(d=>d.id===type);}return {type,decl};};
 const empty=(p,locals=[])=>{if((p.max??1)!==1)return [];const {decl}=resolve(p,locals);return decl?.kind==='record'?{typeId:decl.id,fields:{}}:undefined;};
 const get=(v,path=[])=>path.reduce((a,k)=>a?.fields?.[k],v);
 function put(value,path,next,p,locals){if(!path.length)return next;const root=clone(value)||empty(p,locals);let v=root,port=p;for(let i=0;i<path.length;i++){const {decl}=resolve(port,locals),field=decl?.fields?.find(f=>f.id===path[i]);if(!field)return root;v.fields||={};if(i===path.length-1){if(next===undefined)delete v.fields[path[i]];else v.fields[path[i]]=clone(next);}else{v.fields[path[i]]||=empty(field,locals);v=v.fields[path[i]];port=field;}}return root;}
 function expectedFromInputs(schema,inputs,value) {
  for(const copy of schema.passthrough||[]){
   value=put(value,copy.outputPath,get(inputs[copy.inputId],copy.inputPath),schema.finalContract,schema.finalLocalTypes);
  }
  return value;
 }
 const busyStatus=s=>['QUEUED','RUNNING'].includes(s);
 const busyRefusal=r=>r?.status==='INTERRUPTED'&&(r.busyBeforeDispatch===true||
   r.message==='The bounded run queue is full.'&&!!r.requestHash&&!r.components?.length&&!r.finalOutput&&!r.wholeOutput);
 const checkingWording=r=>r?.comparison?.status==='CHECKING_WORDING';
 const resultPending=r=>busyStatus(r?.status)||checkingWording(r);
 const wordingLabel=verdict=>({EQUIVALENT:'Equivalent wording',DIFFERENT:'Different meaning',UNCERTAIN:'Needs review',UNAVAILABLE:'Needs review'}[verdict]);
 const status=r=>!r?'Not run':busyStatus(r.status)?'Running…':
   busyRefusal(r)?'Busy · Saved for retry':r.status==='INPUT_ERROR'?(r.comparison?.status==='MATCHES'?'Expected input error confirmed':'Input error'):
   r.conditionEvidence?.matched?'Rejected by the expected rule':
   r.status==='COMPLETED'&&r.comparison?.status==='NOT_REQUESTED'?'Completed':r.status!=='COMPLETED'?(r.status==='REJECTED'?'Rule or input rejected':r.status==='INTERRUPTED'?'Interrupted':r.status==='CANCELLED'?'Cancelled':r.status==='UNAVAILABLE'?'Status unavailable':'Execution failed'):r.schemaVersion==='friel-contract-test-result/1'&&!r.wholeOutput?'Result unavailable':checkingWording(r)?'Checking wording…':r.comparison?.status==='MATCHES'?(r.comparison.method==='WORDING'?'Matched · equivalent wording':'Matched'):r.comparison?.status==='NEEDS_REVIEW'?'Wording needs review':r.comparison?.status==='DIFFERENT'?'Different':'Completed';
 function comparisonView(expected,actual,port,locals,comparison){
  if(comparison?.status==='CHECKING_WORDING'){
   const progress=node('p','Checking wording…','ct-progress');
   progress.setAttribute('role','status');
   return progress;
  }
  const wrap=node('div','','oe-comparison-wrap'),table=node('table','','oe-comparison'),head=node('thead'),tr=node('tr');for(const name of ['Result','Expected','Actual','Comparison'])tr.append(node('th',name));head.append(tr);table.append(head);const body=node('tbody');
  const wording=new Map((comparison?.wording||[]).map(field=>[JSON.stringify(field.path),field]));
  for(const row of old.comparisonRows(expected,actual,port,locals)){
   const r=node('tr'),name=node('th',row.name);name.scope='row';r.append(name);
   for(const value of [row.expected,row.actual]){const cell=node('td');cell.append(old.readableValue(value,row.port,locals));r.append(cell);}
   const finding=wording.get(JSON.stringify(row.fieldPath));
   const match=finding?finding.verdict==='EQUIVALENT':row.match;
   const cell=node('td',wordingLabel(finding?.verdict)||(match?'Matches':'Does not match'),match?'oe-match-text':'oe-mismatch-text');
   if(finding)cell.append(node('p',finding.reason,'ct-help'));
   r.append(cell);body.append(r);
  }
  table.append(body);wrap.append(table);return wrap;
 }
 async function calculationEvidence(record,row){
  const fail=reason=>({reason});const snapshot=record.testSchema,definition=snapshot?.executionDefinition;
  if(!definition||!snapshot?.view?.steps)return fail('The saved calculation definition is missing from this execution snapshot.');
  if(fp(definition)!==fp(record.definition)||(record.schemaVersion==='friel-contract-test-result/1'?(snapshot.sourceHash!==record.sourceHash||snapshot.sourceDefinition?.contentHash!==record.sourceHash||definition.contentHash!==record.executionHash):fp(snapshot.sourceDefinition)!==fp(record.definition)))return fail('The captured source or execution identity differs from this recorded test.');
  const source=clone(snapshot.sourceDefinition);delete source.contentHash;const sourceBytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fp(source))),sourceHash=[...new Uint8Array(sourceBytes)].map(x=>x.toString(16).padStart(2,'0')).join('');if(sourceHash!==snapshot.sourceHash)return fail('The saved source definition differs from its captured integrity pin.');
  const id=row.occurrenceId,unique=xs=>(xs||[]).filter(x=>x.occurrenceId===id),steps=unique(definition.steps),schemas=unique(snapshot.view.steps),rows=unique(record.components);
  if(steps.length!==1||schemas.length!==1||rows.length!==1)return fail('Friel could not match the saved calculation to a single recorded step.');
  const step=steps[0],schema=schemas[0],rule=schema.step?.rune;
  if(!rule||!schema.function)return fail('The saved calculation definition is missing from this execution snapshot.');
  if(schema.step.id!==step.function?.functionId||row.runId!==record.runId||fp(row.function)!==fp(step.function)||fp(schema.function)!==fp(step.function))return fail('The saved function or step differs from the one used in this test.');
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fp(definition))),hash=[...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');
  if(row.definitionHash!==hash)return fail('The recorded step belongs to a different version of the rule.');
  if(row.inputs&&row.inputHash){const inputBytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(fp(row.inputs))),inputHash=[...new Uint8Array(inputBytes)].map(x=>x.toString(16).padStart(2,'0')).join('');if(inputHash!==row.inputHash)return fail('The recorded inputs differ from the inputs verified for this step.');}else if(row.inputs)return fail('The verification record for this step’s inputs is missing.');
  return {step,schema,rule};
 }
 function recordedChoices(schema, output){
  const choices={}, locals=schema.finalLocalTypes||[];
  function visit(port,value,path){
   if((schema.passthrough||[]).some(copy=>fp(copy.outputPath)===fp(path)))return;
   if(Number(port.min??1)===0)choices[path.join('/')]=value===undefined?'absent':'value';
   if(value===undefined)return;
   if((port.max??1)!==1){
    if(Array.isArray(value))value.forEach((item,index)=>visit({...port,min:1,max:1},item,[...path,String(index)]));
    return;
   }
   const {decl}=resolve(port,locals);
   if(decl?.kind==='record')for(const field of decl.fields||[])visit(field,value.fields?.[field.id],[...path,field.id]);
   if(decl?.kind==='choice'){
    const field=decl.alternatives?.find(item=>Object.hasOwn(value.fields||{},item.id));
    if(field)visit({...field,min:1,max:1},value.fields[field.id],[...path,field.id]);
   }
  }
  visit(schema.finalContract,output.present?output.actual:undefined,[]);
  return choices;
 }
  function typedInput(host,p,locals,value,onchange,options={},path=[],depth=0){
   if(depth>16){host.append(node('p','This value is too deeply nested to edit here.','ct-error'));return;}const {type,decl}=resolve(p,locals),pathKey=options.id+'/'+path.join('/'),wrap=node('div','','ct-field'),label=node('label',p.name||'Value'),inputId='ct-'+uuid(),err=node('small','','ct-error');err.dataset.errorKey=pathKey;err.id=inputId+'-error';wrap.append(label);host.append(wrap);
   const copied=options.expected&&(options.schema?.passthrough||[]).find(c=>fp(c.outputPath)===fp(path));if(copied){label.append(node('span','From inputs','ct-from'));wrap.append(old.readableValue(value,p,locals),err);return;}
   const optional=Number(p.min??1)===0;
   if(optional){const stateKey=path.join('/'),pick=node('select');pick.setAttribute('aria-label',(p.name||'Outcome')+' value');if(options.expected)pick.append(new Option('Choose expected outcome',''));const many=(p.max??1)!==1&&!options.expected;
    if(many)wrap.append(node('small','An empty list has no items. Leave absent when the list was not supplied. A zero is one item.','ct-help'));
    if(many)pick.append(new Option('Enter items','value'),new Option('Use an empty list','empty'));
    else pick.append(new Option('Enter a value','value'));
    pick.append(new Option(options.expected?'Expect no value':'Leave absent','absent'));const chosen=options.expected?(options.test.expectedChoices?.[stateKey]??(value!==undefined?'value':'')):(value===undefined?'absent':many&&Array.isArray(value)&&!value.length?'empty':'value');pick.value=chosen;pick.disabled=!!options.disabled;wrap.append(pick);if(options.expected){options.test.expectedChoices||={};if(!Object.hasOwn(options.test.expectedChoices,stateKey))options.test.expectedChoices[stateKey]=chosen;}
    pick.onchange=()=>{if(options.expected)options.test.expectedChoices[stateKey]=pick.value;
      if(pick.value!=='value'){
       for(const k of Object.keys(options.test.rawValues||{}))if(k===pathKey||k.startsWith(pathKey+'/')||k==='percent:'+pathKey||k.startsWith('percent:'+pathKey+'/'))delete options.test.rawValues[k];
       if(options.expected)for(const k of Object.keys(options.test.expectedChoices))if(k!==stateKey&&(!stateKey||k.startsWith(stateKey+'/')))delete options.test.expectedChoices[k];
      }onchange(pick.value==='value'?(many&&!value?.length?[empty({...p,min:1,max:1},locals)]:(value??empty({...p,min:1},locals)??'')):pick.value==='empty'?[]:undefined,true);};if(chosen!=='value'&&chosen!=='empty'){wrap.append(err);return;}}
   if((p.max??1)!==1){const list=Array.isArray(value)?value:[];list.forEach((v,i)=>{const row=node('fieldset');row.append(node('legend','Item '+(i+1)));typedInput(row,{...p,min:1,max:1,name:'Item '+(i+1)},locals,v,(next,rebuild)=>{list[i]=next;onchange(clone(list),rebuild);},options,[...path,String(i)],depth+1);row.append(options.action('Remove value',()=>onchange(list.filter((_,n)=>n!==i),true)));wrap.append(row);});if(list.length<Math.min(p.max==='*'?1024:Number(p.max)||1024,1024))wrap.append(options.action('Add value',()=>onchange([...list,empty({...p,min:1,max:1},locals)],true)));wrap.append(err);return;}
   // Unit and quote direction come from the saved contract. Only the numeric
   // component is editable. Other record types retain the full field editor.
   const m=typeof BlockKit!=='undefined'&&BlockKit.measures;
   const final=options.schema?.executionDefinition?.finalOutput;
   const resultUnit=options.expected&&!path.length&&!final?.fieldPath?.length?
    options.schema?.view?.steps?.find(x=>x.occurrenceId===final?.occurrenceId)?.outputUnit:'';
   const code=p.unit||resultUnit||'';
   const pair=/^([A-Z]{3}) per ([A-Z]{3})$/.exec(code);
   if(m&&((decl?.id===m.money.id&&BlockKit.cash(code))||
      (decl?.id===m.quote.id&&pair&&BlockKit.cash(pair[1])&&BlockKit.cash(pair[2])))){
    const money=decl.id===m.money.id,field=decl.fields[money?0:1];
    const current=value?.fields?.[field.id];
    const pack=v=>money?m.amount(code,v):m.fx(pair[2],pair[1],v);
    if(current==null||fp(pack(current))===fp(value)){
     label.append(node('span',' · '+code));
     const input=node('input');input.inputMode='decimal';input.id=inputId;label.htmlFor=inputId;
     input.value=current??'';input.disabled=!!options.disabled;input.dataset.valueKey=pathKey;
     input.setAttribute('aria-describedby',err.id);
     input.oninput=()=>onchange(input.value===''?undefined:pack(input.value),false);
     wrap.append(input,err);return
    }
   }
   if(decl?.kind==='record'){const record=value?.typeId===decl.id?value:{typeId:decl.id,fields:{}};wrap.classList.add('ct-record');const grid=node('div','','ct-fields');for(const f of decl.fields||[])typedInput(grid,{...f,unit:f.unit||p.unit},locals,record.fields[f.id],(next,rebuild)=>{const fields={...record.fields};if(next===undefined)delete fields[f.id];else fields[f.id]=next;record.fields=fields;onchange({typeId:decl.id,fields},rebuild);},options,[...path,f.id],depth+1);wrap.append(grid,err);return;}
   if(decl?.kind==='choice'){const pick=node('select');pick.append(new Option('Choose an outcome',''));for(const alt of decl.alternatives||[])pick.append(new Option(alt.name||locals.find(d=>d.id===alt.type)?.name||'Alternative',alt.id));const a=decl.alternatives?.find(a=>Object.hasOwn(value?.fields||{},a.id));pick.value=a?.id||'';pick.onchange=()=>{const alt=decl.alternatives.find(a=>a.id===pick.value);onchange(alt?{typeId:decl.id,fields:{[alt.id]:empty({...alt,min:1},locals)}}:undefined,true);};wrap.append(pick);if(a)typedInput(wrap,{...a,min:1,max:1},locals,value.fields[a.id],(next,r)=>onchange({typeId:decl.id,fields:{[a.id]:next}},r),options,[...path,a.id],depth+1);return;}
   const alias=locals.find(t=>t.id===p.type&&t.kind==='typeAlias'&&t.type==='number')?.name;
   const percent=alias==='Percentage as fraction'&&options.schema;
   const shift=(v,n)=>window.FrielTrials.shift(String(v),n);
   const permitted=options.controls?.closedValues?.[path.join('/')];
   let input;
   if(Array.isArray(permitted)&&type==='string'){
    input=node('select');input.append(new Option('Choose…',''));
    for(const label of permitted)input.append(new Option(label,label));
    if(value!==undefined&&!permitted.includes(value))input.append(new Option(String(value)+' (invalid)',value));
    input.value=value??'';
   }else if(type==='boolean'||['enum','enumeration'].includes(decl?.kind)){input=node('select');input.append(new Option('Choose…',''));if(type==='boolean'){input.append(new Option('Yes','true'),new Option('No','false'));input.value=value===undefined?'':String(value);}else{for(const m of decl.members||[])input.append(new Option(m.name,m.id));input.value=value?.memberId||'';}}
   else{input=node('input');input.type=type==='date'?'date':type==='time'?'time':type==='dateTime'?'datetime-local':'text';if(type==='date'){input.min='0001-01-01';input.max='9999-12-31';}if(['number','int','integer'].includes(type))input.inputMode=['int','integer'].includes(type)?'numeric':'decimal';input.value=value===undefined?'':String(value);const currency=options.controls?.[p.id]?.kind==='currency';if(currency){input.setAttribute('list','ct-currency-options');input.autocomplete='off';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');}if(percent){
     const shown=options.test.rawValues?.['percent:'+pathKey];
     try{input.value=shown??(value==null?'':shift(value,2));}catch{input.value=String(value);}
     label.append(node('span',' (%)'));
    }else if(options.test.rawValues?.[pathKey]!==undefined&&input.type==='text')input.value=options.test.rawValues[pathKey];}
   input.id=inputId;label.htmlFor=inputId;input.dataset.valueKey=pathKey;input.disabled=!!options.disabled;input.setAttribute('aria-describedby',err.id);input.setAttribute('aria-label',p.name||'Value');
   const update=()=>{let next=input.value;options.test.rawValues||={};if(percent){
      options.test.rawValues['percent:'+pathKey]=next;delete options.test.rawValues[pathKey];
      if(next)try{next=shift(next,-2);}catch{next='invalid percentage';}
    }else options.test.rawValues[pathKey]=next;
    if(next==='')next=undefined;else if(type==='boolean')next=next==='true';else if(['enum','enumeration'].includes(decl?.kind))next={enumId:decl.id,memberId:next};onchange(next,false);};input.addEventListener(input.tagName==='SELECT'?'change':'input',update);
   const unit=alias==='Percentage as fraction'?'5 means 5%':/^Amount in [A-Z]{3}$/.test(alias)?alias.slice(-3):p.unit;
   const help=node('small',(optional?'Optional':'Required')+(type==='date'?' · Date':unit&&['number','int','integer'].includes(type)?' · '+unit:''),'ct-help');
   help.id=inputId+'-help';input.setAttribute('aria-describedby',err.id+' '+help.id);wrap.append(input,help,err);
  }
 function create(H){
  let adapter=null,state=null,epoch=0,schema=null,schemaStamp='',loading=false,busy=false,view='list',selected='',result=null,errors=[],validated='',timer=null,notice='',failure='',rendered=null;
  const sessions=new Map(),loaded=new Set(),results=new Map();
  let initialized=Promise.resolve(),calendarPlans=new Map();
  const context=()=>adapter.context(),key=()=>adapter.key,scope=()=>context().kind+'/'+context().id,base=()=>'/api/workbench/contract-tests/'+scope(),schemaRequest=(testScope=view==='draft'?current()?.testScope:null)=>{const c=context();return {kind:c.kind,id:c.id,...(testScope?.occurrenceId?{testScope}:{}),...(c.definition?{definition:clone(c.definition)}:{expectedRevision:c.revision,contentHash:c.hash})};};
  const stamp=()=>fp(schemaRequest()),current=()=>state.tests.find(t=>t.testId===selected),membership=()=>new Map((state.membership||[]).map(r=>[r.id,r])),deleted=id=>membership().get(id)?.deleted===true;
  function remember(){if(!state||!adapter)return;try{sessionStorage.setItem('friel.contract.tests.'+key(),JSON.stringify({...state,tests:state.tests.filter(t=>!t.pristine)}));failure=failure.startsWith('This tab cannot retain')?'':failure;}catch{failure='This tab cannot retain your draft. Save it before leaving.';}}
  function restore(k){try{const t=JSON.parse(sessionStorage.getItem('friel.contract.tests.'+k)||'null');if(t?.version===1&&Array.isArray(t.tests))return t;}catch{}const tests=[];return {version:1,tests,membership:[]};}
  const button=(text,fn,cls='')=>{const b=node('button',text,cls);b.type='button';b.disabled=busy;b.onclick=async()=>{try{await fn();}catch(e){failure=String(e.message||e).replace(/^[A-Z][A-Z0-9-]+: */,'');notice='';render();}};return b;};
  const drafts=new WeakMap();
  function draftState(t){
   if(!drafts.has(t))drafts.set(t,{});
   return drafts.get(t);
  }
  function paintDraft(t){
   if(!adapter||view!=='draft'||current()!==t)return;
   const status=rendered.querySelector('.ct-draft-status'),retry=rendered.querySelector('.ct-retry');
   if(!status||!retry)return;
   const d=draftState(t);
   status.textContent=d.error||((d.flight||t.dirty)?'Saving…':t.revision?'Draft saved':'');
   retry.hidden=!d.error;
  }
  function scheduleDraft(t){
   if(!t.named||t.submitted||t.conflict||t.lookupFailure||t.submitPending||t.uncertain)return;
   const d=draftState(t),mine=epoch;
   clearTimeout(d.timer);d.error='';paintDraft(t);
   d.timer=setTimeout(()=>{
    if(mine!==epoch||!t.dirty||t.submitted||busy)return;
    save(t).catch(()=>{}); // save records the error next to Retry.
   },450);
  }
  function changed(t,{inputs=false}={}){
   if(inputs&&calendarPlans.size)VisualStudio.supplyCalendars(calendarPlans,t.inputs);
   if(t.awaitingExpectation&&(t.mode!=='manual'||t.expectation?.actual!==undefined))delete t.awaitingExpectation;
   const picker=rendered?.querySelector('select[aria-label="Test scope"]');
   if(picker&&current()===t)picker.disabled=loading||busy||!!t.replacesTest||!!t.expectation||!!t.job
     ||Object.keys(t.inputs||{}).length>0||Object.keys(t.rawValues||{}).length>0;
   delete t.pristine;t.dirty=true;delete t.saveRequest;validated='';if(t.expectation&&!t.expectation.considered||inputs){if(t.review)t.review.confirmed=false;}if(inputs&&t.expectation){t.stale=true;if(t.review)t.review.confirmed=false;t.expectation.considered=false;applyCopies(t);}remember();queueValidation();scheduleDraft(t);}
  function applyCopies(t){if(schema&&t.expectation&&!t.expectation.kind&&t.expectation.present)t.expectation.actual=expectedFromInputs(schema,t.inputs,t.expectation.actual);}
  function reconcile(t,previous,next){
   if(t.submitted||t.recordedRunId)return;const from=t.fields||previous?.fields||[];
   function adapt(value,a,b,al,bl){if(value===undefined)return undefined;const ad=resolve(a,al),bd=resolve(b,bl);if(ad.decl?.kind==='record'&&bd.decl?.kind==='record'&&value?.fields){const fields={};for(const f of bd.decl.fields||[]){const prior=ad.decl.fields?.find(x=>x.id===f.id);if(prior){const v=adapt(value.fields[f.id],prior,f,al,bl);if(v!==undefined)fields[f.id]=v;}}return {typeId:bd.decl.id,fields};}return fp({type:a.type,min:a.min,max:a.max,decl:ad.decl})===fp({type:b.type,min:b.min,max:b.max,decl:bd.decl})?clone(value):undefined;}
   const kept={};for(const field of next.fields){const prior=from.find(f=>f.id===field.id);if(!prior){if(!from.length&&Object.hasOwn(t.inputs||{},field.id))kept[field.id]=clone(t.inputs[field.id]);continue;}const v=adapt(t.inputs?.[field.id],prior.contract||prior.port||{},field.contract,prior.localTypes||[],field.localTypes||[]);if(v!==undefined)kept[field.id]=v;}
   if(fp(kept)!==fp(t.inputs))t.retainedInputs=clone(t.inputs);t.inputs=kept;t.fields=clone(next.fields);
   const oldDef=previous?.sourceDefinition;const strip=d=>{const x=clone(d);if(x)for(const k of ['name','revision','createdAt','contentHash'])delete x[k];return x;};
   if(t.expectation&&oldDef&&fp(strip(oldDef))!==fp(strip(next.sourceDefinition))){t.stale=true;t.expectation.considered=false;}
   if(t.expectation&&!t.expectedBasis){t.stale=true;t.expectation.considered=false;}t.schemaHash=next.contextHash;applyCopies(t);
  }
  async function refreshSchema(force=false,selection=view==='draft'?current()?.testScope:null){
   const request=schemaRequest(selection),version=fp(request);
   if(!force&&schema&&schemaStamp===version)return;
   const mine=epoch;
   loading=true;render();
   try{
    const next=await H.api('/api/workbench/contract-tests/schema','POST',request);
    if(mine!==epoch)return;
    const calendars=await VisualStudio.calendars(request.definition,next.fields||[]);
    if(mine!==epoch)return;
    next.readOnlyTerms=await VisualStudio.termLabels(next,next.readOnlyTerms);
    if(mine!==epoch)return;
    calendarPlans=calendars;
    const previous=schema;schema=next;schemaStamp=version;
    for(const t of state.tests)if(fp(t.testScope||{mode:'whole'})===fp(next.testScope||{mode:'whole'}))
     reconcile(t,previous,next);
    validated='';remember();queueValidation();
   }finally{if(mine===epoch){loading=false;render();}}
  }
  function fingerprint(t){return fp({schema:schema?.contextHash,scope:t?.testScope,inputs:t?.inputs,expectation:t?.expectation,review:t?.review,choices:t?.expectedChoices});}
  function pendingChoices(t){return !!t.expectation&&Object.values(t.expectedChoices||{}).some(v=>v==='');}
  async function validate(t,paint=true){if(!schema||!t||t.submitted||t.recordedRunId)return false;const before=fingerprint(t),mine=epoch;const r=await H.api('/api/workbench/contract-tests/preflight','POST',{...schemaRequest(),inputs:clone(t.inputs||{}),...(t.expectation?{expectation:clone(t.expectation)}:{})});if(mine!==epoch||current()!==t||before!==fingerprint(t))return false;errors=r.errors||[];t.currentBasis=clone(r.basis);validated=before;if(pendingChoices(t)&&!errors.some(e=>e.inputId==='expected'&&e.path===''))errors.push({inputId:'expected',path:'',message:'Choose a value or Expect no value for every outcome.'});if(paint)paintValidation();return errors.length===0;}
  function queueValidation(){clearTimeout(timer);const t=current();if(t&&!t.submitted&&!t.recordedRunId)timer=setTimeout(()=>validate(t).catch(e=>{failure=e.message;paintValidation();}),250);}
  function paintValidation(){if(!rendered)return;for(const n of rendered.querySelectorAll('[data-error-key]')){const err=!current()?.pristine&&errors.find(e=>e.inputId+'/'+e.path===n.dataset.errorKey&&!(e.inputId==='expected'&&current()?.awaitingExpectation));n.textContent=err?.message||'';const control=rendered.querySelector('[data-value-key="'+CSS.escape(n.dataset.errorKey)+'"]');if(control)control.setAttribute('aria-invalid',String(!!err));}const t=current(),run=rendered.querySelector('[data-run-test]');if(run)run.disabled=window.FrielDesktop?.compiler===false||busy||loading||!schema?.ready||!t||validated!==fingerprint(t)||!!errors.length||!!t.job||!!t.generating||['inputError','rejection'].includes(t.mode)&&!t.expectation||!!t.expectation&&(!t.review?.author?.trim()||!t.review?.rationale?.trim()||pendingChoices(t));const hint=rendered.querySelector('.ct-run-hint');if(hint)hint.textContent=window.FrielDesktop?.compiler===false?'Verification is unavailable. You can still edit this test and view saved results.':t?.awaitingExpectation&&errors.length&&errors.every(e=>e.inputId==='expected')?'Enter an independent expectation to compare.':errors.length?t?.pristine?'Complete the required values to run the test.':'Correct the highlighted values before running.':loading?'Checking the contract…':!schema?.ready?'Complete the contract items shown above before running.':t?.expectation&&(!t.review?.author?.trim()||!t.review?.rationale?.trim())?'Enter your name and how you worked out the expected result.':'';}
  async function load(){const mine=epoch;const [tests,rows]=await Promise.all([H.api(base()),H.api('/api/workbench/testing-library/'+key())]);if(mine!==epoch)return;state.membership=rows;for(const remote of tests){const local=state.tests.find(t=>t.testId===remote.testId);if(!local)state.tests.push({...remote,named:true,dirty:false});else if(!local.dirty||remote.submitted){Object.assign(local,remote,{named:true,dirty:false});}else if(local.saveRequest&&local.saveRequest===remote.requestId){local.revision=remote.revision;delete local.saveRequest;}else if(local.revision&&local.revision!==remote.revision){local.conflict=true;}}remember();render();
   for(const preview of adapter.savedExamples?.()||[]){const token=key()+'/'+preview.id;if(loaded.has(token))continue;loaded.add(token);try{await preview.open((r)=>{if(mine!==epoch)return;const id=r.scenarioId||r.id,existing=state.tests.find(t=>t.testId===id);if(existing){existing.legacyRevision||=r.revision;if(!existing.dirty)existing.inputs=clone(r.inputs);}else state.tests.push({testId:id,name:r.name,inputs:clone(r.inputs),expectation:clone(r.expectation)||null,legacy:true,legacyRevision:r.revision,fields:schema?.fields});});}catch{loaded.delete(token);}}
   for(const t of state.tests.filter(t=>t.legacy&&!t.submitted)){t.lookupFailure=true;try{if(!t.recordedRunId&&!t.legacyRevision){const byHistory=(adapter.recordedTests?.()||[]).find(r=>r.scenario?.id===t.testId);if(byHistory)t.legacyRevision=byHistory.scenario.revision;}const recorded=t.recordedRunId?{record:await adapter.loadRun(t.recordedRunId)}:t.legacyRevision&&adapter.recordedForScenario?await adapter.recordedForScenario({id:t.testId,revision:t.legacyRevision}):null;if(mine!==epoch)return;t.lookupFailure=false;if(recorded?.record){if(t.dirty&&fp(t.inputs)!==fp(recorded.record.inputs))t.retainedInputs=clone(t.inputs);t.recordedRunId=recorded.record.runId;results.set(t.testId,recorded.record);}else if(recorded?.runId){if(t.dirty&&fp(t.inputs)!==fp(recorded.inputs))t.retainedInputs=clone(t.inputs);t.recordedRunId=recorded.runId;results.set(t.testId,recorded);}else if(recorded?.unavailable)t.lookupFailure=true;}catch{t.lookupFailure=true;}}
   remember();render();for(const t of state.tests)if(t.named&&t.submitted||t.recordedRunId)loadResult(t,false).catch(()=>{});
  }
  async function createTest(inputs,prior,selection=prior?.testSchema?.testScope){await refreshSchema(false,selection||null);const values={};for(const f of schema.fields)if(Object.hasOwn(inputs||{},f.id))values[f.id]=clone(inputs[f.id]);VisualStudio.supplyCalendars(calendarPlans,values);const tid=uuid();const t={testId:tid,name:'',revision:0,inputs:values,named:true,pristine:!prior,dirty:false,...(selection?.occurrenceId?{testScope:clone(selection)}:{}),fields:clone(schema.fields),rawValues:{},expectedChoices:{}};state.tests.push(t);selected=tid;view='draft';result=null;failure='';notice='';
   if(prior?.expectation&&!prior.expectation.kind&&fp(prior.testSchema?.finalContract)===fp(schema.finalContract)&&fp(prior.testSchema?.finalLocalTypes)===fp(schema.finalLocalTypes)){
    t.mode='manual';t.expectation={origin:'user',present:prior.expectation.present,considered:false};
    if(t.expectation.present)t.expectation.actual=clone(prior.expectation.actual);
    else t.expectedChoices['']='absent';
    t.dirty=true;applyCopies(t);notice='Review the copied expectation against this version and give the test a new name.';
   }
   remember();render();queueValidation();}
  async function save(t){
   const mine=epoch,d=draftState(t);
   clearTimeout(d.timer);
   while(d.flight)await d.flight;
   if(mine!==epoch)throw Error('The contract changed. Reopen your test.');
   if(t.submitted||t.conflict)throw Error('Reopen this test before editing it.');
   if(!t.dirty&&t.revision&&t.definitionHash===schema?.sourceHash&&d.saved===fingerprint(t))return t;
   delete t.pristine;if(!t.named){t.revision=0;t.named=true;delete t.legacy;}const request={...(t.testScope?{testScope:clone(t.testScope)}:{}),manual:true,...(t.review&&t.expectation?{review:clone(t.review)}:{}),...(t.replacesTest?{replacesTest:t.replacesTest}:{}),revision:t.revision||0,name:t.name||'',inputs:clone(t.inputs||{}),expectation:clone(t.expectation)||null,expectedChoices:clone(t.expectedChoices||{}),...(t.expectedBasis?{expectedBasis:clone(t.expectedBasis)}:{}),rawValues:clone(t.rawValues||{}),definitionHash:schema?.sourceHash||'',...(t.sampleOrigin&&(t.sampleOriginHash||t.definitionHash)===schema?.sourceHash?{sampleOrigin:clone(t.sampleOrigin)}:{}),requestId:t.saveRequest||uuid()};t.saveRequest=request.requestId;remember();
   d.error='';
   d.flight=H.api(base()+'/'+t.testId,'POST',request);
   paintDraft(t);
   try{
    const saved=await d.flight;
    if(saved.testId!==t.testId||saved.revision!==request.revision+1)throw Error('Reopen the test to check its saved version.');
    // Do not replace live inputs or the objects captured by their event handlers.
    t.revision=saved.revision;t.definitionHash=request.definitionHash;
    if(t.saveRequest===request.requestId){
     t.dirty=false;if(mine===epoch)d.saved=fingerprint(t);
     if(!t.name?.trim()){
      t.name=saved.name;
      const input=rendered?.querySelector('.ct-draft > label input');
      if(mine===epoch&&input&&current()===t&&!input.value&&input!==document.activeElement)input.value=t.name;
     }
     delete t.saveRequest;
    }
    if(mine===epoch)remember();
    return saved;
   }catch(e){
    d.error=e.message||'Your test could not be saved.';
    if(e.code==='CONFLICT-001')t.conflict=true;
    throw e;
   }finally{d.flight=null;paintDraft(t);}
  }
  async function saveDraft(){const t=current();busy=true;notice='Saving draft…';render();try{await save(t);notice='Draft saved.';}finally{busy=false;render();}}
  async function run(confirmExpected){
   const t=current();if(!t||busy||view!=='draft'||!!t.expectation!==confirmExpected||validated!==fingerprint(t))return;
   const start=epoch,before=fingerprint(t),basis=fp(t.currentBasis),source=schema.sourceHash;
   clearTimeout(timer);
   busy=true;failure='';notice='Checking inputs…';render();try{
   if(!await validate(t,false)){busy=false;render();rendered.querySelector('[aria-invalid="true"]')?.focus();return;}
   if(t.mode&&['inputError','rejection'].includes(t.mode)&&!t.expectation)throw Error('Select the expected reason before running.');
   if(start!==epoch||current()!==t||view!=='draft'||fingerprint(t)!==before||fp(t.currentBasis)!==basis||source!==schema.sourceHash)
    throw Error('The contract or test changed. Review the current values.');
   if(confirmExpected&&t.expectation&&t.review?.author?.trim()&&t.review?.rationale?.trim()&&!pendingChoices(t)){
    t.review.confirmed=true;t.expectation.considered=true;t.expectedBasis=clone(t.currentBasis);
    t.stale=false;t.dirty=true;delete t.saveRequest;
   }
   if(t.expectation&&(!t.expectation.considered||!t.review?.confirmed||!t.review.author?.trim()||!t.review.rationale?.trim()))
    throw Error('Record and confirm the independent basis for this expectation.');
   const signed=fingerprint(t);
   if(adapter.saveForTest)await adapter.saveForTest();await refreshSchema(true);
   if(!await validate(t,false)||start!==epoch||current()!==t||view!=='draft'||t.stale||pendingChoices(t)||signed!==fingerprint(t)||source!==schema.sourceHash||
     (confirmExpected&&(!t.review?.confirmed||!t.expectation?.considered||basis!==fp(t.currentBasis)||basis!==fp(t.expectedBasis)))){
    if(current()===t){busy=false;failure='The test changed. Review the current inputs and expected result.';render();}return;
   }
   const flight=window.FrielDesktop?.pending(context().id,schema.sourceHash);
   if(flight){notice='Preparing this version. Your inputs are saved in this tab.';render();await flight;}
   const mine=epoch;
   await save(t);
   if(mine!==epoch||current()!==t||t.dirty)throw Error('The test changed. Review the latest values and run again.');
   t.submitPending=true;remember();notice='Starting test…';render();
   const response=await H.api(base()+'/'+t.testId+'/submit','POST',{revision:t.revision,sourceHash:schema.sourceHash});t.submitted=true;t.runId=response.runId;t.submitPending=false;t.dirty=false;notice='Running test…';remember();view='result';selected=t.testId;result={runId:t.runId,status:'QUEUED',definition:schema.executionDefinition,inputs:clone(t.inputs),testSchema:schema};results.set(t.testId,result);render();await loadResult(t,true);
  }catch(e){if(t.submitPending){notice='Check this submitted test before trying another run.';t.uncertain=true;remember();}throw e;}finally{busy=false;render();}}
  async function check(t){busy=true;try{const response=await H.api(base()+'/'+t.testId+'/submit','POST',{revision:t.revision,sourceHash:schema.sourceHash});t.submitted=true;t.runId=response.runId;t.uncertain=false;t.submitPending=false;remember();await loadResult(t,true);}finally{busy=false;render();}}
  const polling=new Map();
  async function readProgress(t,open){
   const path=base()+'/'+t.testId,brief=await H.api(path+'/progress');
   if(brief.testId!==t.testId||t.runId&&brief.runId!==t.runId)throw Error('Reopen the submitted test to check its identity.');
   window.FrielDesktop?.tracking(context().id,brief,t.name,resultPending(brief));
   if(open&&!resultPending(brief)){
    const full=await H.api(path+'/result');
    if(full.runId!==brief.runId||brief.reportHash&&full.reportHash!==brief.reportHash)throw Error('The saved result changed. Check status again.');
    if(brief.timings)Object.defineProperty(full,'desktopTiming',{value:brief.timings,enumerable:false});
    // A list read started before this run finished may still be in flight.
    if(adapter)releaseUI?.invalidate?.(context().id);
    if(full.readOnlyTerms)full.readOnlyTerms=await VisualStudio.termLabels(full.testSchema,full.readOnlyTerms);
    else if(full.testSchema?.readOnlyTerms)full.testSchema.readOnlyTerms=await VisualStudio.termLabels(full.testSchema,full.testSchema.readOnlyTerms);
    return full;
   }
   return {...brief,summary:true,testSchema:brief.sourceHash===schema?.sourceHash?schema:{}};
  }
  async function loadResult(t,open){const mine=epoch;const openedView=view;const r=t.named?await readProgress(t,open).catch(e=>{failure=e.message;return {runId:t.runId,status:'UNAVAILABLE',message:'The test status could not be verified. Check status to retry.'};}):results.get(t.testId)||await adapter.loadRun(t.recordedRunId);if(mine!==epoch)return;if(!t.named&&t.recordedRunId&&r.runId!==t.recordedRunId)throw Error('The recorded result identity differs. Reopen this test to check its exact record.');if(!t.named&&r.definition){try{r.testSchema=await H.api('/api/workbench/contract-tests/schema','POST',{kind:context().kind,id:context().id,definition:r.definition});r.wholeOutput=r.finalOutput;}catch{}}if(!open&&view==='result'&&selected===t.testId)return r;
   if(open&&(selected!==t.testId||openedView==='result'&&view!=='result'))return r;
   results.set(t.testId,r);if(selected===t.testId&&!busyStatus(r.status)&&['Starting test…','Running test…'].includes(notice))notice='';if(open){if(r.status!=='UNAVAILABLE')failure='';notice=busyStatus(r.status)?'Running test…':'';result=r;view='result';selected=t.testId;}
   if(view==='list'||open){
    const focus=rendered?.contains(document.activeElement)?document.activeElement:null;
    const candidates=focus?[...rendered.querySelectorAll('button,a,summary')]:[];
    const index=candidates.indexOf(focus);
    render();
    if(index>=0&&!focus.isConnected){
     const next=rendered.querySelectorAll('button,a,summary')[index];
     if(next?.textContent===focus.textContent)next.focus({preventScroll:true});
    }
   }
   clearTimeout(polling.get(t.testId));polling.delete(t.testId);
   if(t.named&&resultPending(r))polling.set(t.testId,setTimeout(()=>{if(mine===epoch)loadResult(t,view==='result'&&selected===t.testId).catch(e=>{failure=e.message;render();});},450));
   return r;}
  async function remove(t,restore=false){if(!restore){const d=node('dialog','','ct-dialog');d.append(node('h2','Delete draft?'),node('p','Delete “'+t.name+'” from this list? You can restore it from Deleted tests.'));const a=node('div','','ct-actions');a.append(button('Cancel',()=>d.close()),button('Delete draft',async()=>{d.close();await membershipWrite(t,false);},'ct-danger'));d.append(a);document.body.append(d);d.onclose=()=>d.remove();FrielDialogs.open(d);a.querySelector('button').focus();}else await membershipWrite(t,true);}
  async function membershipWrite(t,restore){const prior=membership().get(t.testId),row=await H.api('/api/workbench/testing-library/'+key(),'POST',{id:t.testId,revision:prior?.revision||0,deleted:!restore,example:{testId:t.testId,id:t.testId,name:t.name,inputs:clone(t.inputs||{}),named:!!t.named,recordedRunId:t.recordedRunId,runId:t.runId,submitted:!!t.submitted}});state.membership=state.membership.filter(r=>r.id!==t.testId);state.membership.push(row);if(restore&&!state.tests.some(e=>e.testId===t.testId))state.tests.push(clone(row.example));lastDeleted=restore?null:t;notice=restore?'Draft restored.':'Draft deleted.';if(!restore&&selected===t.testId){view='list';selected='';result=null;}remember();render();}
  function typed(host,p,locals,value,onchange,options,path=[],depth=0){
   return typedInput(host,p,locals,value,onchange,{...options,schema,action:button},path,depth);
  }
  function reportedTerms(record){
   const snapshot=record?.testSchema;
   if(Array.isArray(record?.readOnlyTerms))return record.readOnlyTerms;
   // Never display the latest terms on an earlier test. Only use a projection
   // computed from this exact contract revision and selected scope.
   if(snapshot?.readOnlyTerms)return snapshot.readOnlyTerms;
   if(!schema?.sourceHash||record?.sourceHash!==schema.sourceHash)return [];
   if(fp(snapshot?.testScope||{mode:'whole'})!==fp(schema.testScope||{mode:'whole'}))return [];
   return schema.readOnlyTerms||[];
  }
  function inputs(host,t,readonly=false){
   function inputLabel(field,model){
    const matches=(model?.fields||[]).filter(x=>x.name.trim().toLowerCase()===field.name.trim().toLowerCase());
    if(matches.length<2)return field.name;
    const pos=model.executionDefinition?.sequence?.indexOf(field.scope)??-1;
    return [field.name,field.businessScope,pos>=0?'Step '+(pos+1):'Input '+(matches.indexOf(field)+1)].filter(Boolean).join(' · ')
   }
   const box=node('section','','ct-inputs');
   box.append(node('h2',readonly?'Inputs used':'Test values'));
   if(readonly){
    releaseUI?.terms(box,reportedTerms(result),node);
    for(const f of (result?.testSchema?.fields||t.fields||[])){
     box.append(node('h3',inputLabel(f,result?.testSchema||t)),old.readableValue(t.inputs?.[f.id],f.contract||f.port||{},f.localTypes||[]));
    }
    host.append(box);return;
   }
   
   const editable=!!schema?.fields?.length;
   if(!editable)box.append(node('p','There are no inputs to vary. Enter your own expected result to check the saved calculation.','ct-basis-note'));

   for(const f of schema?.fields||[]){
    const calendar=calendarPlans.get(f.id);
    if(calendar){
     box.append(node('p','Working days · Monday to Friday'+(calendar.holidays.length?' excluding '+calendar.holidays.join(', '):''),'ct-basis-note'));
     continue
    }
    const meaning=schema.sourceDefinition?.steps?.find(step=>step.occurrenceId===f.scope)?.scope?.inputDescriptions?.[f.contract.id];
    if(typeof meaning==='string'&&meaning)box.append(node('p',meaning,'ct-basis-note'));
    typed(box,{...f.contract,name:inputLabel(f,schema),unit:f.unit},f.localTypes||[],t.inputs[f.id],(next,rebuild)=>{if(next===undefined)delete t.inputs[f.id];else t.inputs[f.id]=next;changed(t,{inputs:true});if(rebuild)render();},{id:f.id,test:t,controls:f.controls,disabled:busy||!!t.job||!!t.generating});
   }
   releaseUI?.terms(box,schema?.readOnlyTerms,node,true);
   const saved=context();
   if(saved.hash===schema?.sourceHash&&saved.originalWording){
    const seen=new Set();
    for(const term of schema.readOnlyTerms||[]){
     const id=term.occurrenceId,source=saved.originalWording[id];
     if(term.kind!=='fixed'||!source?.passages?.length||seen.has(id))continue;
     seen.add(id);
     const details=node('details','','fr-test-terms');
     details.append(node('summary','Source wording · '+term.step));
     if(source.changed)details.append(node('p','Original wording only. This step has since changed.'));
     for(const cite of source.passages)details.append(node('strong',[cite.source,cite.page&&'Page '+cite.page].filter(Boolean).join(' · ')),node('blockquote',cite.quote));
     box.append(details);
    }
   }
   host.append(box);
  }
  function scopeLabel(scope,source){
   if(!scope?.occurrenceId)return 'Whole contract';
   const step=source?.steps?.find(row=>row.occurrenceId===scope?.occurrenceId);
   const mode=scope.mode==='function'?'Step check':'With earlier steps';
   return step?.name?mode+' · '+step.name:mode;
  }
  function sameScope(t){
   return fp(t.testScope||{mode:'whole'})===fp(schema?.testScope||{mode:'whole'});
  }
  function scopePicker(host,t){
   if(context().kind!=='composer-workflow'||!schema?.sourceDefinition)return;
   const steps=schema.sourceDefinition.steps.filter(row=>row.function?.kind==='definition'&&!row.childDefinition);
   if(!steps.length)return;
   const label=node('label','Test scope'),select=node('select');
   select.setAttribute('aria-label','Test scope');
   select.append(new Option('Whole contract',''));
   // Both saved scope identifiers now respect the same bindings. Offer each
   // step once, keeping an existing draft's selection when it is reopened.
   const group=node('optgroup');group.label='Check a step';
   for(const step of steps){
    const linked=[...Object.values(step.reads||{}),step.condition,step.collection,step.whenFalse,
     ...(step.choice?.alternatives||[]).map(alt=>alt.result)].some(v=>v?.kind==='output');
    const mode=step.occurrenceId===t.testScope?.occurrenceId?t.testScope.mode:(linked?'dependencies':'function');
    group.append(new Option('Step '+(schema.sourceDefinition.sequence.indexOf(step.occurrenceId)+1)+' · '+step.name,mode+'/'+step.occurrenceId));
   }
   select.append(group);
   const key=t.testScope?.occurrenceId?t.testScope.mode+'/'+t.testScope.occurrenceId:'';
   select.value=key;
   select.disabled=busy||loading||!!t.replacesTest||!!t.expectation||!!t.job||!!t.generating||!!t.submitPending
    ||Object.keys(t.inputs||{}).length>0||Object.keys(t.rawValues||{}).length>0;
   select.onchange=async()=>{
    if(t.expectation||Object.keys(t.inputs||{}).length||Object.keys(t.rawValues||{}).length){
     select.value=key;notice='Start a new test to change scope and keep these values.';render();return;
    }
    const [mode,occurrenceId]=select.value.split('/'),before=t.testScope;
    t.testScope=mode?{mode,occurrenceId}:undefined;
    try{
     await refreshSchema(true);
     if(t!==current())return;
     t.fields=clone(schema.fields);errors=[];notice='';failure='';
     changed(t);render();queueValidation();
    }catch(e){t.testScope=before;failure=e.message;render();}
   };
   label.append(select);host.append(label);
   if(key&&sameScope(t))host.append(node('p','Friel checks this step using any earlier calculations it needs. This local check does not count towards contract approval.','ct-run-hint-text'));
  }
  function expectation(host,t){const box=node('section','','ct-expected');box.append(node('h2','Expected result (optional)'));const choices=node('fieldset');choices.append(node('legend','Optional comparison'));const mode=t.mode||t.expectation?.kind||(t.expectation?'manual':'none');for(const [value,text]of [['none','No comparison'],['manual','Enter expected result'],...(schema.rejectionRules?.length?[['rejection','Expect a rule to reject']]:[]),['inputError','Expect an input error']]){if(value==='none'&&t.replacesTest&&t.expectation)continue;const label=node('label','','ct-radio'),r=node('input');r.type='radio';r.name='ct-outcome';r.value=value;r.checked=mode===value;r.disabled=busy||!!t.job||!!t.generating;r.onchange=()=>{
     const raw=t.rawValues??={};
     const keys=Object.keys(raw).filter(key=>(key.startsWith('expected/')||key.startsWith('percent:expected/')));
     if(mode==='manual'&&t.expectation)t.manualDraft={
      signature:fp([schema.finalContract,schema.finalLocalTypes]),
      expectation:clone(t.expectation),choices:clone(t.expectedChoices||{}),
      raw:Object.fromEntries(keys.map(k=>[k,raw[k]]))
     };
     for(const k of keys)delete raw[k];
     t.mode=value;delete t.review;t.expectedChoices={};t.expectation=null;delete t.expectedBasis;t.stale=false;
     errors=errors.filter(e=>e.inputId!=='expected');
     if(value==='manual'){
      const draft=t.manualDraft;
      if(draft&&draft.signature===fp([schema.finalContract,schema.finalLocalTypes])){
       t.expectation=clone(draft.expectation);t.expectedChoices=clone(draft.choices);Object.assign(raw,draft.raw);
      }else t.expectation={present:true,actual:empty(schema.finalContract,schema.finalLocalTypes),origin:'user'};
      t.expectation.considered=false;applyCopies(t);
     }
     changed(t);render();
    };label.append(r,node('span',text));choices.append(label);}box.append(choices);
   
   if(mode==='rejection'){
    const label=node('label','Which rule should reject this case?'),select=node('select');
    select.append(new Option('Select a rule',''));
    for(const r of schema.rejectionRules||[]){
     const p=r.predicate,option=new Option(r.step+' · '+r.name+(p.phase==='postconditions'?' (result check)':''),JSON.stringify(p));
     option.selected=fp(p)===fp(t.expectation?.predicate);select.append(option);
    }
    select.disabled=busy;select.onchange=()=>{
     const p=select.value&&JSON.parse(select.value);
     t.expectation=p?{kind:'rejection',occurrenceId:p.occurrenceId,code:p.code,predicate:p,considered:false,description:select.selectedOptions[0].text}:null;
     delete t.review;changed(t);render();
    };label.append(select);box.append(label);
   }
   if(mode==='inputError'){
    box.append(node('p','Enter invalid inputs or leave a required value blank. Choose the exact error before recording the test.'));
    box.append(button('Check input error',async()=>{
     const before=fingerprint(t),mine=epoch;
     const pre=await H.api('/api/workbench/contract-tests/preflight','POST',{...schemaRequest(),inputs:clone(t.inputs||{})});
     if(mine!==epoch||t!==current()||before!==fingerprint(t))return;
     if(pre.errors?.length!==1||!pre.errors[0].code)throw Error('This case needs exactly one input error.');
     const {code,inputId,path,message}=pre.errors[0];
     t.expectation={kind:'inputError',code,inputId,path,description:message,considered:false};
     delete t.review;changed(t);render();
    }));
   }
   if(t.stale)box.append(node('p','Review the expected result for these inputs.','ct-error'));
   if(t.expectation){if(['inputError','rejection'].includes(t.expectation.kind))box.append(node('p',(t.expectation.description||'Rejection expected')+' · '+t.expectation.code));else typed(box,schema.finalContract,schema.finalLocalTypes,t.expectation.actual,(next,rebuild)=>{t.expectation.present=!(schema.finalContract.min===0&&next===undefined&&t.expectedChoices?.['']==='absent');if(t.expectation.present)t.expectation.actual=next;else delete t.expectation.actual;t.expectation.considered=false;changed(t);if(rebuild)render();},{id:'expected',test:t,expected:true,disabled:busy||!!t.job||!!t.generating});
    const review=t.review??={confirmed:false,author:'',rationale:''};
    for(const [key,label,max] of [['author','Checked by',120],['rationale','How did you determine the expected outcome?',2000]]){
     const field=node('label',label),input=node(key==='rationale'?'textarea':'input');
     input.value=review[key]||'';input.maxLength=max;input.disabled=busy;
     input.oninput=()=>{review[key]=input.value;review.confirmed=false;t.expectation.considered=false;changed(t);};
     field.append(input);box.append(field);
    }
    box.append(node('p','Confirm only if you checked this result independently.','ct-basis-note'));}
   const error=node('p','','ct-error');error.dataset.errorKey='expected/';if(!box.querySelector('[data-error-key="expected/"]'))box.append(error);host.append(box);
  }
  function outcomeSummary(r,compact=false){const actual=r.schemaVersion==='friel-contract-test-result/1'?r.wholeOutput:r.wholeOutput||r.finalOutput,port=r.testSchema?.finalContract||{},locals=r.testSchema?.finalLocalTypes||[];const box=node('div','','ct-outcome');if(busyStatus(r.status)){box.setAttribute('role','status');box.setAttribute('aria-live','polite');const completed=r.finished??(r.components||[]).filter(c=>c.status==='COMPLETED').length,total=r.total??(r.definition?.sequence?.length||r.components?.length);box.append(node('p',(r.stage||'Running test')+'…'+(total?' '+completed+' of '+total+' steps completed.':''),'ct-progress'));return box;}if(r.status!=='COMPLETED'){box.append(node('p',busyRefusal(r)?'Other tests were running. Your inputs are saved.':r.message||status(r)));return box;}if(actual?.present===false){box.append(node('p','No value returned'));return box;}if(actual?.actual===undefined){box.append(node('p',r.message||(r.summary?'Open for details':'Result not available')));return box;}if(!port.type){box.append(node('p','Result recorded'));return box;}const {decl}=resolve(port,locals);if(decl?.kind==='record'){const fields=decl.fields||[],currency=fields.find(f=>f.name==='Base Currency'),code=currency?actual.actual.fields?.[currency.id]:null;const numerical=fields.filter(f=>resolve(f,locals).type==='number');const shown=compact?(numerical.length?numerical:fields.slice(0,3)):fields;for(const f of shown){const v=actual.actual.fields?.[f.id];if(v===undefined)continue;const row=node('div','','ct-outcome-field');row.append(node('span',f.name));if(resolve(f,locals).type==='number')row.append(node('strong',(code?code+' ':'')+String(v),'ct-amount'));else row.append(old.readableValue(v,f,locals));box.append(row);}}else box.append(old.readableValue(actual.actual,port,locals));return box;}
  // Render only the run's recorded inputs, origin links and outputs. A later draft
  // may have changed names, paths or definitions, even for the same occurrence.
  function stepHistory(record){
   const rows=record.components||[],snapshot=record.testSchema,steps=snapshot?.view?.steps;
   if(!rows.length||!steps||!record.runId||fp(snapshot.executionDefinition)!==fp(record.definition))return null;
   const history=node('details','','ct-step-history');
   history.append(node('summary','Recorded step history'));
   const version=record.sourceRevision??snapshot.sourceRevision;
   if(version)history.append(node('p','Contract version '+version));
   const byId=new Map(steps.map(s=>[s.occurrenceId,s]));
   for(const row of rows){
    const step=byId.get(row.occurrenceId);
    if(!step)continue;
    const group=node('details'),title=step.name||row.name||'Step';
    group.append(node('summary',title+' · '+(row.status||'').toLowerCase()));
    const content=node('div');group.append(content);history.append(group);
    group.addEventListener('toggle',async()=>{
     if(!group.open||content.childElementCount)return;
     content.append(node('p','Reading recorded values…'));
     try{
      const detail=await recordedDetail(record,row);
      const rule=step.step?.rune||step.observation||{},locals=rule.localTypes||[];
      const meta=[];
      if(detail.function?.revision)meta.push('Function version '+detail.function.revision);
      if(detail.completedAt)meta.push('Recorded '+new Date(detail.completedAt).toLocaleString());
      const values=node('div');
      if(meta.length)values.append(node('p',meta.join(' · '),'ct-help'));
      for(const port of rule.inputs||[]){
       const origin=detail.inputSources?.[port.id],from=byId.get(origin?.occurrenceId);
       const supplied=snapshot.fields?.find(f=>f.inputId===origin?.inputId);
       const label=from?'from '+from.name:origin?.kind==='input'?'supplied input':origin?.kind==='history'?'earlier event':'';
       const name=port.name||supplied?.name||'Input';
       const field=node('div','','ct-history-row'),key=node('div');
       key.append(node('h4',name));if(label)key.append(node('small',label));
       field.append(key,Object.hasOwn(detail.inputs||{},port.id)?old.readableValue(detail.inputs[port.id],port,locals):node('p','No value recorded'));
       values.append(field);
      }
      const output=node('div','','ct-history-row ct-history-output');
      output.append(node('h4',rule.output?.name||'Result'));
      if(detail.outcome?.present===true&&Object.hasOwn(detail.outcome,'actual'))
       output.append(old.readableValue(detail.outcome.actual,rule.output||{},locals));
      else output.append(node('p',detail.status==='SKIPPED'?'Step skipped':detail.outcome?.message||
       (detail.status==='COMPLETED'&&detail.outcome?.present===false?'No result applies':'No result recorded')));
      values.append(output);
      content.replaceChildren(values);
     }catch(error){content.replaceChildren(node('p','The saved values could not be verified for this step.'));}
    });
   }
   return history;
  }
  async function recordedDetail(record,row){
   let detail=row;
   if(row.detailsAvailable){
    const kind=record.kind||record.testSchema?.kind;
    if(!['composition','composer-workflow','workflow'].includes(kind))throw Error('The recorded step route is unavailable.');
    const area=kind==='workflow'?'workflows':'composer-workflows';
    detail=await H.api('/api/workbench/'+area+'/'+record.definition.workflowId+'/runs/'+record.runId+'/components/'+row.occurrenceId);
   }
   if(detail.occurrenceId!==row.occurrenceId||detail.runId!==record.runId||detail.status!==row.status)
    throw Error('This step belongs to a different run.');
   return detail;
  }
  async function recordedWorking(host,record,row){
   try{
    const detail=await recordedDetail(record,row);
    const evidence=await calculationEvidence(record,detail);if(!rendered?.contains(host))return;
    host.replaceChildren(old.calculationWorkingView(evidence.rule||{},evidence.reason?{...detail,workingUnavailable:evidence.reason}:detail,evidence.step||{},evidence.schema||{}));
   }catch(e){if(rendered?.contains(host))host.replaceChildren(node('p','Calculation working unavailable: '+(e.message||'The recorded step evidence could not be read.')));}
  }
  let resultTab = 'outcome', inspectedResult = '', returnToBatch;
  function recordedInspector(t, record, goBack) {
   const inspector = window.FrielTestResultInspector;
   if (!inspector || !record.testSchema) return null;
   const snapshot = record.testSchema;
   const resultKey = t.testId + '/' + record.runId;
   if (resultKey !== inspectedResult) {
    inspectedResult = resultKey;
    resultTab = 'outcome';
   }
   const outcome = record.schemaVersion === 'friel-contract-test-result/1'
    ? record.wholeOutput : record.wholeOutput || record.finalOutput;
   const rows = record.components || record.steps || [];
   const completed = record.status === 'COMPLETED';
   const verdict = record.comparison?.status;
   const caseStatus = ['MATCHES','DIFFERENT','NEEDS_REVIEW','CHECKING_WORDING'].includes(verdict) ? verdict
    : busyStatus(record.status) ? record.status : completed ? 'NOT_REQUESTED' : 'ERROR';
   const validation=window.FrielValidation?.failure(record);
   const stopped = rows.find(step => ['FAILED','REJECTED','UNAVAILABLE'].includes(step.status))||rows.find(step=>step.status==='BLOCKED');
   let issue;
   if (caseStatus === 'ERROR' || caseStatus === 'DIFFERENT' && !completed) {
    const message = stopped?.outcome?.message || stopped?.message || record.message;
    issue = validation || {message: message || (stopped ? 'Execution stopped at ' + stopped.name + '.' : 'Friel could not complete this test.'),
     occurrenceId: stopped?.occurrenceId};
   } else if (caseStatus === 'NEEDS_REVIEW') {
    issue = {message: record.comparison?.wording?.find(field => field.verdict !== 'EQUIVALENT')?.reason
      || record.message || 'Review the expected and actual results.'};
   }
   const version = record.sourceRevision ?? record.definition?.revision ?? record.composition?.revision;
   const local=snapshot.testScope?.occurrenceId;
   const scope=local?scopeLabel(snapshot.testScope,record.sourceDefinition||snapshot.sourceDefinition)+' · Local check only':'Whole contract';
   const checked=record.evidencePlan?.confirmed&&record.comparison?.method!=='WORDING';
   if(busyRefusal(record))issue={message:'Other tests were running. Your inputs and expectation are saved. This attempt earned no coverage.'};
   const statusLabel=busyRefusal(record)?'Waiting for retry':record.status==='INTERRUPTED'?'Interrupted':caseStatus==='NOT_REQUESTED'?'Completed':
    caseStatus==='MATCHES'&&record.status==='INPUT_ERROR'?'Expected input error · No execution':
    caseStatus==='MATCHES'&&record.testSchema?.testScope&&!checked?'Independent review needed':
    caseStatus==='MATCHES'&&record.conditionEvidence?.matched?'Rejected by the expected rule':
    caseStatus==='MATCHES'&&record.testSchema?.testScope?'Matched':undefined;
   const renderedInspector=inspector.render({
    id: 'named-test-inspector', name: t.name || record.name || 'Test result',
    pendingLabel: record.status==='QUEUED'?'Test queued…':record.status==='RUNNING'?'Running test…':
      checkingWording(record)&&!outcome?.present?'Checking wording…':'',
    scope, versionLabel: version!=null&&record.sourceHash&&schema?.sourceHash&&record.sourceHash!==schema.sourceHash?'Earlier version '+version:'',
    status: caseStatus, statusLabel, comparison: record.comparison, output: snapshot.finalContract,
    localTypes: snapshot.finalLocalTypes, currencies: snapshot.currencies,
    expected: record.expectation||(busyStatus(record.status)?t.expectation:null), actual: outcome, expectedLabel: 'Expected',actualLabel:'Actual',
    inputs: record.inputs, fields: snapshot.fields?.map((f,j,all)=>all.filter(x=>x.name.trim().toLowerCase()===f.name.trim().toLowerCase()).length>1?{...f,name:[f.name,f.businessScope,'Input '+(j+1)].filter(Boolean).join(' · ')}:f), readOnlyTerms: reportedTerms(record), runStatus: record.conditionEvidence?.matched?'REJECTED':record.status, issue,
    steps: rows.map(row => {
     const source=snapshot.executionDefinition||record.definition;
     const def=source?.steps?.find(x=>x.occurrenceId===row.occurrenceId);
     const repeated=def&&rows.some(other=>other.occurrenceId!==row.occurrenceId&&other.name?.trim().toLowerCase()===row.name?.trim().toLowerCase());
     const name=repeated&&def.outputScope?row.name+' · '+def.outputScope:row.name;
     return {...row,name,message:row.outcome?.message||row.message}
    }),
    routes: record.selectedAlternatives, wording: record.wording, activeTab: resultTab,
    onTab: tab => { resultTab = tab; }, back: goBack,
    workingAvailable: row => Boolean(row.function && row.function.kind !== 'supplied-java'),
    onWorking: (row, host) => recordedWorking(host, record, row)
   });
   const outcomePanel=renderedInspector.querySelector('#named-test-inspector-outcome');
   if(outcomePanel&&completed){
    if(!record.expectation&&record.status==='COMPLETED'&&outcome?.present){
     const prompt=node('div','','fr-feedback'),key='friel.review.'+[record.sourceHash,record.testId,record.reportHash||record.runId].join('.');
     const show=answer=>{
      prompt.replaceChildren();
      for(const label of ['Yes','No']){
       const choice=button(label==='Yes'?'Mark as expected':'Flag unexpected result',()=>{
        sessionStorage.setItem(key,label);show(label);
        prompt.querySelector('[aria-pressed=true]').focus({preventScroll:true})
       });
       choice.setAttribute('aria-label',choice.textContent);choice.setAttribute('aria-pressed',String(label===answer));prompt.append(choice);
      }
      if(answer==='No')prompt.append(button('Enter an expected result',()=>copyRun(t,true)),button('Review rule',()=>location.assign('/?composition='+context().id+'&view=composition&calculationSequence=1')));
      if(answer==='Yes')prompt.append(node('small','Recorded for this session. Approval is separate.'));
     };
     show(sessionStorage.getItem(key));outcomePanel.append(prompt)
    }
    const explanation=node('section','','ct-explanation');
    explanation.hidden=true;outcomePanel.append(explanation);
    void whyResult(record,explanation).finally(()=>{explanation.hidden=!explanation.childElementCount;});
   }
   return renderedInspector;
  }
  const releaseUI=window.FrielRelease;
  // A lost response re-opens the same child test. Only an exact refusal on
  // the current version has a retry path and its comparison runs locally.
  async function retryBusy(t,record) {
   if(busy||current()!==t||view!=='result')return;
   const mine=epoch,active=()=>mine===epoch&&current()===t&&view==='result';
   busy=true;notice='Checking the original attempt…';failure='';render();
   try{
    const original=await H.api(base()+'/'+t.testId+'/result');
    if(!active())return;
    if(!busyRefusal(original)||original.runId!==record.runId||original.reportHash!==record.reportHash||original.sourceHash!==context().hash)
     throw Error('The original test or contract changed. Review its saved result first.');
    const response=await H.api(base()+'/'+t.testId+'/retry-busy','POST',{
     sourceHash:original.sourceHash,runId:original.runId,reportHash:original.reportHash
    });
    if(!active())return;
    const rows=await H.api(base()),fresh=rows.find(row=>row.testId===response.testId);
    if(!active())return;
    if(!fresh?.submitted||fresh.runId!==response.runId||fresh.replacesTest!==t.testId||fresh.definitionHash!==original.sourceHash)
     throw Error('Check the latest test list before trying again.');
    let next=state.tests.find(row=>row.testId===fresh.testId);
    if(!next)state.tests.push(next={});
    Object.assign(next,fresh,{named:true,dirty:false});
    releaseUI.invalidate(context().id);
    selected=next.testId;notice='Running test…';remember();
    await loadResult(next,true);
   }catch(e){
    if(active()){
     const completed=await H.api(base()).catch(()=>null);
     if(!active())return;
     const prior=completed?.find(row=>row.replacesTest===t.testId&&row.submitted);
     if(prior){
      let entry=state.tests.find(row=>row.testId===prior.testId);
      if(!entry)state.tests.push(entry={});
      Object.assign(entry,prior,{named:true,dirty:false});remember();
      await openCase(prior.testId);
     }else{failure=e.message||'Check the test list to see whether the request was received.';notice='';}
    }
   }finally{if(mine===epoch){busy=false;render();}}
  }
  async function suggestedTest(exampleId){
   if(busy)return;
   const mine=epoch,owner=context().id,source=context().hash;
   busy=true;
   try {
    const latest=await releaseUI.get(owner);
    if(mine!==epoch)return;
    const example=Object.values(latest.testGuidance||{}).flatMap(item=>item.examples||[]).find(entry=>entry.id===exampleId);
    if(latest.definitionHash!==source||latest.status!=='MISSING'||!example||latest.witnesses?.[exampleId]?.length||latest.fixedChecks?.[exampleId]||latest.impossible?.[exampleId])
     throw Error('The available checks changed. Reopen Tests for the latest examples.');
    const pre=await H.api('/api/workbench/contract-tests/preflight','POST',{...schemaRequest(null),inputs:example.inputs,complete:false});
    if(mine!==epoch)return;
    if(!pre.valid)throw Error('These inputs no longer fit this version. Review the rule and enter a test manually.');
    await createTest(example.inputs);
    if(mine!==epoch||schema?.sourceHash!==source)throw Error('The contract changed. Reopen Tests.');
    const test=current();
    test.mode='manual';test.awaitingExpectation=true;
    test.expectation={present:true,actual:empty(schema.finalContract,schema.finalLocalTypes),origin:'user',considered:false};
    test.name=example.label.slice(0,120);
    changed(test);
    notice='Review the suggested inputs. Enter the result you independently expect before running.';
   }finally{if(mine===epoch){busy=false;render();}}
  }
  // Read only the components identified in this execution snapshot. Limit
  // expansion to dependencies used by the decisive comparison.
  async function whyResult(record,host){
   if(record.status!=='COMPLETED'||!record.testSchema)return;
   const output=record.wholeOutput||record.finalOutput;
   if(output?.present===false)host.append(node('p','The rule returned no value. This is distinct from zero or No.'));

   const id=record.definition?.finalOutput?.occurrenceId;
   if(!id||!record.components?.length){
    if(output?.present)host.append(node('p','This record lacks the step details needed to explain the result.','ct-help'));
    return;
   }
   if(record.definition?.finalOutput?.fieldPath?.length)return;
   const linked=new Set(),queue=[id];
   let current="the result";
   try {
    while(queue.length&&linked.size<record.components.length){
     const oid=queue.shift();if(linked.has(oid))continue;linked.add(oid);
     const summary=record.components?.find(row=>row.occurrenceId===oid);
     if(summary?.status!=='COMPLETED')continue;
     current=summary.name||"this step";
     if(record.definition.steps.find(s=>s.occurrenceId===oid)?.kind==="observation")continue;
     const detail=await recordedDetail(record,summary);
     const evidence=await calculationEvidence(record,detail);
     if(!rendered?.contains(host))return;
     if(evidence.reason||!detail.inputs||!detail.inputHash||!detail.outcome)throw Error('Missing operands');
     const {rule,step}=evidence;
     if(oid===id&&(output?.present!==detail.outcome.present||fp(output?.actual)!==fp(detail.outcome.actual)))throw Error('Missing output');

     const working=old.calculationWorking(rule,detail.inputs,detail.outcome);
     if(!working.verified)throw Error('Unavailable working');
     const evaluated=working.output;
     const text=rule.set?.expression?.kind==='if'?old.recordedReason(rule,working,step):
      VisualStudio.fractionText(rule,detail.outcome.actual)||
      (typeof detail.outcome.actual==='boolean'&&/^\([^()]+ = [^()]+\)$/.test(evaluated.values)?
       'The rule checks whether '+evaluated.formula.replace(/^\(|\)$/g,'').replace(' = ',' equals ')+'. '+evaluated.values.slice(1,-1).replace(' = ',detail.outcome.actual?' equals ':' does not equal ')+'.':
       [...new Set([evaluated.formula,evaluated.values])].join(' → '));
     if(!text)throw Error('Missing decision');
     const part=node('p',text);
     if(oid===id)host.append(part);
     else{
      const more=node('details');more.open=true;
      more.append(node('summary','Earlier step · '+step.name),part);host.append(more);
     }
     for(const key of working.reads){
      const from=step.reads?.[key];
      if(from?.kind==='output'&&!from.fieldPath?.length&&(!detail.inputSources?.[key]||fp(detail.inputSources[key])===fp(from)))queue.push(from.occurrenceId);
     }
    }
   }catch{
    if(rendered?.contains(host))host.append(node('p','Friel could not confirm the working for '+current+'. Open Steps run to inspect the recorded inputs and result.','ct-help'))
   }
  }
  function readiness(host,t,r){
   if(context().kind!=='composer-workflow'||!releaseUI||!schema?.ready)return;
   const {id,hash}=context(),mine=epoch;
   const panel=node('section','','ct-release'),title=node('h3'),actions=node('div','','ct-actions');
   title.setAttribute('role','status');panel.append(title,actions);host.append(panel);
   const active=()=>epoch===mine&&rendered?.contains(panel)&&context().hash===hash;
   if(t&&r.sourceHash!==hash){
    title.textContent='Earlier version';
    actions.append(button('Retest with previous inputs',()=>copyRun(t)));
    return;
   }
   if(t&&r.status==='INTERRUPTED'){
    const next=state.tests.find(other=>other.submitted&&other.replacesTest===t.testId);
    title.textContent=next?'A later attempt is available. This interruption remains in History.':
     busyRefusal(r)?'Other tests were running. Your inputs are saved. Run again when a slot is free.':
       'The service stopped before recording a result. Check the original status before starting another test.';
    if(next)actions.append(button('View later attempt',()=>openCase(next.testId)));
    else if(busyRefusal(r)){
     panel.append(node('p','Same inputs and expectation · Local comparison only'));
     actions.append(button('Run again',()=>retryBusy(t,r),'primary'));
    }else actions.append(button('Check test status',()=>loadResult(t,true)));
    return;
   }
   // Execution and the generated code check finish separately. Keep the
   // recorded value visible and follow only the proof for this exact run.
   const outcome=t&&host.querySelector('#named-test-inspector-outcome');
   const card=outcome&&(outcome.querySelector('.test-result-pair > .test-result-value:last-child')||outcome);
   const proof=node('span');
   proof.setAttribute('role','status');
   function showProof(label,pending=false,failed=false){
    if(!card)return;
    if(!label){proof.remove();return}
    proof.className='ct-proof'+(pending?' ct-progress':failed?' ct-error':'');
    if(proof.textContent!==label)proof.textContent=label;
    if(!proof.parentNode)card.append(proof)
   }
   if(t&&r.status==='COMPLETED'&&['MATCHES','NOT_REQUESTED'].includes(r.comparison?.status))
    showProof('Checking verification status…',true);
   function reset(){panel.className='ct-release';panel.replaceChildren(title,actions);actions.replaceChildren();title.textContent=''}
   function problem(e){reset();showProof('Verification status unavailable.',false,true);title.textContent=e.message;actions.append(button('Try again',refresh));}
   const refresh=releaseUI.watch(id,active,s=>{
    if(s.definitionHash!==hash){reset();showProof('');title.textContent='The contract changed. Reopen the current version.';return;}
    if(!t){
     // The authenticated summary can arrive before individual result details on reopen.
     for(const sample of s.cases)if(sample.ran&&sample.status==='EXPLORATORY'){
      const pending=host.querySelector('[data-pending-test="'+CSS.escape(sample.testId)+'"]');
      if(pending)pending.textContent='Completed';
     }
    }
    const item=s.cases.find(c=>c.testId===t?.testId);
    if(t&&item&&item.rune&&(item.runId!==r.runId||item.reportHash!==r.reportHash)){
     reset();showProof('');
     title.textContent='This check belongs to a different result. Check the saved test again.';
     actions.append(button('Check test status',()=>loadResult(t,true)));
     return;
    }
    if(t&&!item){reset();showProof('');title.textContent='Earlier result · A newer test replaced this case.';return}
    if(releaseUI.waiting(item?.rune))showProof(item.rune==='QUEUED'?'Code check queued…':'Verifying generated code…',true);
    else showProof('');
    const ctx=context();
    if(ctx.versionConflict||ctx.saveBeforeRun){reset();title.textContent='Save or reopen the current version before export.';return}
    panel.className='ct-review-host';
    window.FrielReview.render({target:panel,id,s,active,refresh,item,
     definition:{...ctx.definition,contentHash:hash,revision:s.revision},
     tools:{list:!t,open:openCase,
      reuse:t&&r.inputs?()=>copyRun(t):null,correct:()=>copyRun(t,true)}
    });
   },problem);
  }
  async function openCase(id){
   const t=state.tests.find(x=>x.testId===id);
   if(!t)throw Error('Reopen Tests to see this result.');
   selected=id;failure='';notice='';
   if(t.submitted||t.recordedRunId)await loadResult(t,true);
   else{view='draft';result=null;await refreshSchema();render();queueValidation();}
  }
  function compatible(p,q,one=[],two=[]){
   const a=one.find(l=>l.id===p?.type),b=two.find(l=>l.id===q?.type);
   return !!p&&!!q&&p.type===q.type&&p.max===q.max&&(p.unit||'')===(q.unit||'')&&fp(a)===fp(b)
    &&(!a||a.kind==='typeAlias'||fp(one)===fp(two));
  }
  async function copyRun(t,correct=false){
   const mine=epoch;
   const r=t.recordedRunId&&!t.named?results.get(t.testId):await H.api(base()+'/'+t.testId+'/result');
   if(mine!==epoch||!r)return;
   await refreshSchema(false,r.testSchema?.testScope||null);
   const values={};
   for(const f of schema.fields){
    const prior=r.testSchema?.fields?.find(x=>x.id===f.id);
    if(prior&&prior.unit===f.unit&&compatible(prior.contract,f.contract,prior.localTypes,f.localTypes)&&Object.hasOwn(r.inputs||{},f.id))
     values[f.id]=clone(r.inputs[f.id]);
   }
   await createTest(values,correct?r:null,r.testSchema?.testScope);
   if(correct){
    const draft=current();draft.replacesTest=t.testId;draft.name=(r.name+' · Correction').slice(0,120);
    notice='This test will replace the earlier result in the review. The original stays in History.';
    changed(draft);render();
   }else if(Object.keys(values).length<Object.keys(r.inputs||{}).length){
    notice='Some inputs changed. Enter the missing values.';render();
   }
  }
  async function fromFunction(token){
   const storage='friel.trial.'+token;
   const trial=JSON.parse(sessionStorage.getItem(storage)||'null');
   if(!trial||trial.id!==context().id){backToList();return;}
   const one=(xs,match)=>{const found=xs?.filter(match);return found?.length===1?found[0]:null;};
   const step=one(schema.executionDefinition?.steps,s=>s.occurrenceId===trial.occurrenceId);
   const pinned=step?.function&&trial.definitionHash&&trial.definitionHash===schema.sourceHash&&
    trial.revision===schema.sourceRevision&&trial.functionId===step.function.functionId&&
    trial.reference?.revision===step.function.revision&&trial.reference?.contentHash===step.function.contentHash;
   const values={},ambiguous=new Set(),skipped=[];
   // Resolve only an identity projection. Never invert a formula, derive a
   // value by matching its name or treat a contract election as editable.
   function original(source,port,unit){
    if(source?.kind==='output'){
     const prev=one(schema.view?.steps,p=>p.occurrenceId===source.occurrenceId);
     const rune=prev?.step?.rune;
     if(!rune||prev.condition||prev.guard||prev.collection||prev.choice||prev.branch||prev.childDefinition||
        prev.function?.kind!=='definition'||rune.output.id!==source.outputPortId||rune.additions.length)return;
     let expression=rune.set.expression;
     for(const id of source.fieldPath||[]){
      if(expression?.kind!=='construct')return;
      expression=one(expression.fields,f=>f.fieldId===id)?.expression;
     }
     if(expression?.kind!=='reference')return;
     const input=one(rune.inputs,f=>f.id===expression.inputId);
     if(!input||!compatible(port,input,trial.locals,rune.localTypes)||(prev.inputUnits?.[input.id]||'')!==unit)return;
     source=prev.reads?.[input.id];
    }
    if(source?.kind!=='input'||source.fieldPath?.length)return;
    const field=one(schema.fields,f=>f.id===source.inputId);
    if(field&&(field.unit||'')===unit&&compatible(port,field.contract,trial.locals,field.localTypes))return field;
   }
   if(pinned&&!trial.upstream){
    for(const port of trial.ports){
     if(!Object.hasOwn(trial.inputs,port.id))continue;
     const field=original(step.reads?.[port.id],port,step.inputUnits?.[port.id]||'');
     if(!field){skipped.push(port.name);continue;}
     if(Object.hasOwn(values,field.id)&&fp(values[field.id])!==fp(trial.inputs[port.id]))ambiguous.add(field.id);
     values[field.id]=clone(trial.inputs[port.id]);
    }
   }
   for(const id of ambiguous)delete values[id];
   const selection=pinned&&trial.upstream?{mode:Object.values(step.reads||{}).some(x=>x.kind==='output')?'dependencies':'function',occurrenceId:step.occurrenceId}:null;
   await createTest(values,null,selection);
   if(Object.keys(values).length)changed(current());
   notice=!pinned?'The saved version could not be matched. No trial values were copied.':
    trial.upstream?'Saved terms apply. Earlier results are calculated when you run the test.':
    [Object.keys(values).length?'Copied unchanged inputs from the trial.':'',
     skipped.length?'Using saved terms or calculations for '+skipped.join(', ')+'.':'',
     ambiguous.size?'Conflicting values were left blank.':'',
     schema.fields.length>Object.keys(values).length?'Enter the remaining contract inputs.':''].filter(Boolean).join(' ');
   sessionStorage.removeItem(storage);render();
  }
  function renderResult(page,t,r){
   const goBack=()=>{
    const openBatch = returnToBatch;
    returnToBatch = undefined;
    view='list';result=null;inspectedResult='';
    if(openBatch) void openBatch();
    else render();
   };
   const inspector=recordedInspector(t,r,goBack);
   const box=node('section','','ct-result');
   if(inspector)box.append(inspector);
   else {
    page.append(button('Back to tests',goBack,'quiet-action'));
    box.append(node('h2',t.name||r.name||'Test result'),node('p',status(r),'ct-status'),outcomeSummary(r));
    if(r.expectation&&r.status==='COMPLETED'&&r.wholeOutput?.present)box.append(comparisonView(r.expectation.actual,r.wholeOutput.actual,r.testSchema.finalContract,r.testSchema.finalLocalTypes,r.comparison));
    const inputsDetail=node('details');inputsDetail.append(node('summary','Inputs used'));
    inputs(inputsDetail,{...t,inputs:r.inputs},true);box.append(inputsDetail);
    const steps=node('details');steps.append(node('summary','Steps and calculations'));const values=r.testSchema?.view?.steps||[];for(const row of r.components||r.steps||[]){const d=node('details'),def=values.find(s=>s.occurrenceId===row.occurrenceId),title=def?.name||row.name||'Recorded step';d.append(node('summary',title+' · '+(row.status||'')));if(row.outcome?.actual!==undefined)d.append(old.readableValue(row.outcome.actual,def?.step?.rune?.output||def?.observation?.output||{},def?.step?.rune?.localTypes||def?.observation?.localTypes||[]));const rule=def?.step?.rune;if((def?.function||row.function)&&(def?.function||row.function).kind!=='supplied-java'){const working=node('div','Checking recorded calculation evidence…');d.append(working);recordedWorking(working,r,row);}steps.append(d);}box.append(steps);
   }
   const selection=r.testSchema?.testScope;
   if(selection&&!inspector){
    const statement=node('p','','ct-status');statement.setAttribute('role','status');
    const run=r.status==='INPUT_ERROR'?'Rejected before execution':r.conditionEvidence?.matched?'Rule rejected as expected':
     r.status==='COMPLETED'?'Ran':r.status==='FAILED'?'Execution failed':status(r);
    const match=r.comparison?.status==='DIFFERENT'?'Expectation differed':r.comparison?.status==='MATCHES'&&r.evidencePlan?.confirmed&&r.comparison?.method!=='WORDING'?'Expectation matched':
     r.comparison?.status==='MATCHES'?'Review the comparison':'';
    statement.textContent=[scopeLabel(selection,r.sourceDefinition),run,match,selection.occurrenceId?'Local check only':r.status==='INPUT_ERROR'?'No Rune run':''].filter(Boolean).join(' · ');
    box.prepend(statement);
   }
   const release=!selection?.occurrenceId&&t.named&&context().kind==='composer-workflow'&&!r.batchId&&!returnToBatch&&!deleted(t.testId)&&!busyStatus(r.status)&&!checkingWording(r);
   if(release)readiness(box,t,r);
   if(['FAILED','REJECTED'].includes(r.status)&&r.runId){
     const contractId=r.definition?.workflowId||schema.executionDefinition?.workflowId;
     if(contractId){const reviews=node('section','','ct-review');box.append(reviews);
       H.api('/api/workbench/contract-review/'+contractId+'/runs/'+r.runId).then(report=>{
         if(!rendered?.contains(reviews))return;
         for(const question of report.questions||[]){
           reviews.append(node('h3','Needs review'),node('p',question.question));
           const label=node('label'),confirmed=node('input');confirmed.type='checkbox';label.append(confirmed,document.createTextNode('These sample inputs represent a valid case that the contract needs to handle.'));
           const send=button('Escalate to contract review',async()=>{await H.api('/api/workbench/contract-review/'+contractId+'/open','POST',{definitionHash:report.definitionHash,occurrenceId:question.occurrenceId,ruleIndex:question.ruleIndex,runId:r.runId,sampleCaseConfirmed:confirmed.checked});send.disabled=true;send.textContent='Added to contract review';});
           send.disabled=true;confirmed.addEventListener('change',()=>send.disabled=!confirmed.checked);reviews.append(label,send);
         }
       }).catch(()=>{});
     }
   }
   const actions=node('div','','ct-actions');if(t.named&&r.status==='UNAVAILABLE')actions.append(button('Check test status',()=>loadResult(t,true)));if(!release&&r.inputs&&!busyStatus(r.status)&&!['UNAVAILABLE','INTERRUPTED'].includes(r.status))actions.append(button('Reuse inputs',()=>copyRun(t)));
   if(actions.childElementCount)box.append(actions);
   page.append(box);
   if(context().kind!=='composer-workflow'&&t.named&&r.status==='COMPLETED'&&!checkingWording(r)){
    const target=node('div','','ct-approval');box.append(target);
    H.api(base()+'/'+t.testId+'/review').then(review=>{
     if(!rendered?.contains(target))return;
     if(review.approved)target.append(node('p','Test result approved'));
     else if(review.eligible)target.append(button('Approve test result',async()=>{
      await H.api(base()+'/'+t.testId+'/review','POST',{reportHash:r.reportHash});
      target.replaceChildren(node('p','Test result approved.'));adapter.onApproved?.();
     },'primary'));
    }).catch(()=>{});
   }
   else if(context().kind!=='composer-workflow'&&!t.named&&adapter.resultReview&&r.status==='COMPLETED'){const target=node('div');box.append(target);adapter.resultReview(r,false).then(review=>{if(!rendered?.contains(target))return;if(review.approved)target.append(node('p','Test result approved'));else if(review.eligible)target.append(button('Approve test result',async()=>{await adapter.resultReview(r,true);render();},'primary'));}).catch(()=>{});}
  }
  let lastDeleted=null;
  function row(page,t){
   const r=results.get(t.testId),recorded=t.submitted||t.recordedRunId,item=node('article','','ct-test-row');
   const label=node('div','','fr-case-name');
   label.append(node('h2',t.name||'Untitled example'));
   const revision=r?.sourceRevision??r?.testSchema?.sourceRevision??r?.revision;
   const origin='';
   const hash=r?.sourceHash||r?.testSchema?.sourceHash;
   label.append(node('small',[origin,t.testScope?.occurrenceId?scopeLabel(t.testScope,r?.sourceDefinition||schema?.sourceDefinition):'',hash&&schema?.sourceHash&&hash!==schema.sourceHash?'Earlier calculation'+(revision!=null?' · Version '+revision:''):''].filter(Boolean).join(' · ')));
   const verdict=recorded?(r?status(r):'Loading result…'):t.conflict?'Conflicting edits':t.lookupFailure?'History unavailable':'Draft';
   const resultMark=node('span',verdict,'ct-status '+(r?.comparison?.status==='MATCHES'?'ct-match':r?.comparison?.status==='DIFFERENT'?'ct-different':''));
   if(recorded&&!r)resultMark.dataset.pendingTest=t.testId;
   item.append(label,r?outcomeSummary(r,true):node('span',recorded?'':'Not run','ct-help'),resultMark);
   const a=node('div','','ct-actions');
   a.append(button(recorded?'View result':'Resume draft',()=>openCase(t.testId)));
   if(recorded&&r&&!busyStatus(r.status)&&!['UNAVAILABLE','INTERRUPTED'].includes(r.status))a.append(button('Reuse inputs',()=>copyRun(t)));
   if(!recorded){
    const trash=button('Delete',()=>remove(t),'ct-danger');trash.setAttribute('aria-label','Delete '+(t.name||'draft'));a.append(trash);
   }
   item.append(a);
   if(t.retainedInputs)item.append(button('Recover unsaved inputs in a new test',()=>createTest(t.retainedInputs)));
   for(const alternate of t.alternateDrafts||[])item.append(button('Recover retained draft inputs',()=>createTest(alternate.inputs)));
   page.append(item);
  }
  const past=t=>!!(t.submitted||t.recordedRunId)&&(
   !!(t.definitionHash||results.get(t.testId)?.sourceHash)&&
   (t.definitionHash||results.get(t.testId)?.sourceHash)!==schema?.sourceHash||
   state.tests.some(x=>x.submitted&&x.replacesTest===t.testId));
  function showList(page){
   const filtered=state.tests.filter(t=>!deleted(t.testId)&&!t.pristine&&!past(t)&&!t.batchId);
   if(schema?.ready)readiness(page);
   let count=0;
   for(const t of filtered.slice().sort((a,b)=>(b.updatedAt||'').localeCompare(a.updatedAt||''))){
    row(page,t);count++;
   }
   if(!count&&!state.tests.some(past))page.append(node('p','Run a test to check the contract, or generate draft code now.','ct-empty'));
  }
  function flushDraft(){
   const t=current();
   if(view==='draft'&&t?.dirty&&t.named&&schema&&!busy&&!t.conflict&&!t.uncertain&&!t.submitPending&&!t.lookupFailure){
    void save(t).catch(e=>{if(adapter&&state?.tests.includes(t)){failure=e.message;render();}});
   }
  }
  function backToList(){
   flushDraft();
   state.tests=state.tests.filter(t=>!t.pristine);
   selected='';view='list';result=null;notice='';failure='';remember();render();
  }
  function render(){
   if(!adapter||!state)return;
   const parent=adapter.container;parent.classList.add('contract-tests-host');
   const page=node('div','','ct-page');page.id='contract-tests-page';const changedView=view!==rendered?.dataset.mode;
   page.dataset.manual='true';page.dataset.mode=view;rendered=page;
   const header=node('header','','ct-header'),h=node('h1',({draft:'New test',result:current()?.name||result?.name||'Test result',list:'Tests',history:'Test history',deleted:'Deleted tests'})[view]||'Tests');
   h.id='contract-tests-title';header.append(h);
   if(view==='list'){
    const tools=node('div','','ct-actions');
    const start=button('New test',()=>createTest({}),'primary');
    start.disabled=busy||loading||!schema;
    tools.append(start);
    if(state.tests.some(t=>past(t)||t.submitted&&!t.batchId))tools.append(button('History',()=>{view='history';render();}));
    if(state.membership?.some(m=>m.deleted))tools.append(button('Deleted tests',()=>{view='deleted';render();}));
    header.append(tools);
   }
   page.append(header);
   const message=node('p',failure||(view==='result'&&notice==='Running test…'?'':notice)||'','ct-notice'+(failure?' ct-error':''));message.setAttribute('role',failure?'alert':'status');message.setAttribute('aria-live','polite');page.append(message);if(lastDeleted&&view==='list')message.append(button('Undo',()=>remove(lastDeleted,true)));if(loading&&!schema)page.append(node('p','Opening the latest contract…'));
   if(schema&&!schema.ready&&view==='draft'){const blocked=node('section','','ct-blockers');blocked.append(node('h2','Complete these contract items before running'));for(const b of schema.blockers)blocked.append(node('p',b.message||b.code));if(adapter.back)blocked.append(button('Open Design Studio',adapter.back));page.append(blocked);}
   const t=current();if(view==='draft'&&t){if(t.revision||t.replacesTest)h.textContent=t.replacesTest?'Review test':'Edit test';page.append(button('Back to tests',backToList,'quiet-action'));const card=node('section','','ct-draft'),label=node('label','Test name'),name=node('input');name.value=t.name||'';name.placeholder='Name this test';name.maxLength=120;name.disabled=busy||t.lookupFailure;name.oninput=()=>{t.name=name.value;changed(t);};label.append(name);card.append(label);scopePicker(card,t);if(t.conflict){card.append(node('p','Another tab has newer saved edits. Your local values are retained.','ct-error'),button('Keep my inputs in a new test',()=>createTest(t.inputs)),button('Open saved test',async()=>{const saved=await H.api(base()+'/'+t.testId);Object.assign(t,saved,{sampleOrigin:saved.sampleOrigin,sampleOriginHash:saved.definitionHash,dirty:false,conflict:false});render();}));}if(t.lookupFailure){card.append(node('p','Recorded history is unavailable. Check it before editing or running this test. Your entries are retained.','ct-error'),button('Retry recorded history',load));}else if(t.submitPending||t.uncertain){card.append(node('p','The submitted test needs a status check.'),button('Check submitted test status',()=>check(t)));}else if(schema&&!sameScope(t)){
     card.append(node('p',loading?'Loading inputs for this scope…':'The inputs for this scope are unavailable.'));
     if(!loading)card.append(button('Reload inputs',()=>refreshSchema(true)));
    }else if(schema){const columns=node('div','','ct-columns');inputs(columns,t);expectation(columns,t);card.append(columns);const a=node('div','','ct-actions');if(t.named){
     const status=node('span','','ct-draft-status'),retry=button('Retry save',()=>save(t),'ct-retry');
     status.setAttribute('role','status');retry.hidden=true;a.append(status,retry);
    }else a.append(button('Save draft',saveDraft));
    a.append(button(busy?'Checking…':t.expectation?'Confirm expected result and run test':'Run test',()=>run(!!t.expectation),'primary'));a.lastChild.dataset.runTest='true';card.append(node('p','','ct-run-hint'),a);}page.append(card);}
   else if(view==='result'&&result)renderResult(page,t||{testId:result.testId,name:result.name,inputs:result.inputs,named:false},result);
   else if(view==='deleted'){page.append(button('Back to tests',()=>{view='list';render();}),node('h2','Deleted tests'));let count=0;for(const m of state.membership)if(m.deleted){count++;const entry=state.tests.find(t=>t.testId===m.id)||{...m.example,testId:m.id};const item=node('article','','ct-test-row');item.append(node('h3',entry.name||'Deleted test'),button('Restore',()=>remove(entry,true)));page.append(item);}if(!count)page.append(node('p','No deleted tests.'));}
   else if(view==='history'){page.append(button('Back to tests',()=>{view='list';render();}));for(const test of state.tests)if(past(test))row(page,test);const history=node('section','','ct-history');
    for(const test of state.tests.filter(t=>t.submitted&&!past(t)&&!t.batchId)){
     const record=results.get(test.testId);
     if(!record)continue;
     const audit=stepHistory(record);
     if(audit){audit.querySelector('summary').textContent=test.name+' · Step record';history.append(audit);}
    }
    page.append(history);if(adapter.history)Promise.resolve(adapter.history(history,(record)=>{selected=record.scenarioId||record.id;result=record;view='result';render();},record=>{const known=state.tests.find(t=>t.runId===record.runId||t.recordedRunId===record.runId);if(known?.named){loadResult(known,true).catch(e=>{failure=e.message;render();});return;}selected=known?.testId||'';result=record;view='result';render();})).catch(e=>history.append(node('p',e.message,'ct-error')));}
   else showList(page);
   if(context().kind==='composer-workflow'&&['list','result'].includes(view)&&!page.querySelector('.ct-release,.ct-review-host'))
    header.append(button('Generate code',()=>document.getElementById('workflow-rune').click(),'primary'));
   const codes=node('datalist');codes.id='ct-currency-options';for(const code of schema?.currencies||[])codes.append(new Option(code,code));page.append(codes);parent.replaceChildren(page);paintValidation();if(t&&view==='draft')paintDraft(t);
   if(changedView){
    const target=page.querySelector('#named-test-inspector-title')||h;
    target.tabIndex=-1;target.focus({preventScroll:true});
    parent.scrollTop=0;window.scrollTo(0,0);
   }
  }
  function leave(){if(state){flushDraft();for(const t of state.tests)clearTimeout(drafts.get(t)?.timer);state.tests=state.tests.filter(t=>!t.pristine);remember();}lastDeleted=null;epoch++;clearTimeout(timer);adapter=null;state=null;schema=null;rendered=null;loading=false;busy=false;returnToBatch=undefined;}
  function mount(next){if(adapter?.key!==next.key){leave();adapter=next;state=sessions.get(next.key)||restore(next.key);sessions.set(next.key,state);view='list';selected='';result=null;notice='';failure='';schema=null;schemaStamp='';render();initialized=refreshSchema().then(load).catch(e=>{failure=e.message;loading=false;render();});}else{adapter=next;if(schemaStamp!==stamp())refreshSchema().catch(e=>{failure=e.message;render();});else render();}return true;}
  async function enterReview(intent){
   returnToBatch = intent.returnToBatch;
   if(!intent.testId&&!intent.trial&&!intent.reuse&&!intent.fresh){
    // Reset the old view now. Never undo a History or New test click made during loading.
    if(adapter&&state&&view!=='list')backToList();
    const mine=epoch;
    await initialized;
    if(mine!==epoch||!adapter||!schema||failure)return;
    if(view==='list'&&!state.tests.some(t=>!t.pristine&&!deleted(t.testId))){
     await createTest({});return;
    }
    return;
   }
   const mine=epoch;
   await initialized;
   if(mine!==epoch||!adapter||!state)return;
   try{
    if(intent.trial)await fromFunction(intent.trial);
    else if(intent.reuse)await copyRun({testId:intent.reuse});
    else if(intent.fresh&&intent.missing?.includes('/'))await suggestedTest(intent.missing);
    else if(intent.fresh){await createTest({});if(intent.missing){notice='Test this outcome · '+intent.missing;render();}}
    else if(intent.testId){
     let test=state.tests.find(item=>item.testId===intent.testId);
     if(!test){const remote=await H.api(base()+'/'+encodeURIComponent(intent.testId));test={...remote,named:true,dirty:false};state.tests.push(test);}
     selected=test.testId;
     if(intent.editDraft && !test.submitted && !test.recordedRunId){view='draft';result=null;await refreshSchema();render();queueValidation();}
     else await loadResult(test,true);
   }

    else backToList();
   }catch(error){failure=error.message;render();}
  }
  return {mount,leave,enterReview,update:()=>{if(adapter&&schemaStamp!==stamp())refreshSchema().catch(e=>{failure=e.message;render();});else render();},clearFailure:()=>{failure='';render();},loadSaved:set=>{for(const r of set.examples||[])if(!state.tests.some(t=>t.testId===r.id))state.tests.push({testId:r.id,name:r.name,inputs:clone(r.inputs),expectation:clone(r.expectation)||null,legacy:true,dirty:false});remember();render();},preparing:()=>!!current()?.job,saving:()=>busy,running:()=>!!current()?.submitted&&resultPending(results.get(selected)),contextStamp:stamp,examples:()=>clone(state?.tests||[])};
 }
 return {create,resolve,empty,status,calculationEvidence,typedInput,recordedChoices,comparisonView,expectedFromInputs};
})();

