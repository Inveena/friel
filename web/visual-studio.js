'use strict';
const VisualStudio=(()=>{
 const K=BlockKit;
 const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(x);
 function valid(x){if(!uuid(x))throw Error('Reopen this item from your library.');return x}
 function studio(id){return '/?composition='+valid(id)+'&view=composition&calculationSequence=1'}
 function editor(contract,step){return '/blocks?contract='+valid(contract)+(step?'&step='+valid(step):'')}
 async function api(route,body){
  const r=await fetch('/api/'+route,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
  const v=await r.json();
  if(!r.ok)throw Error(window.FrielMessage(v.message)||'Could not open this item. Please reopen your contract.');
  return v
 }
 const result=(occurrenceId,outputPortId)=>({kind:'output',occurrenceId,outputPortId,fieldPath:[]});
 const unit=t=>K.cash(t)?t:t==='percent'?'fraction':'';
 const getFunction=id=>api('visual-functions/'+valid(id));
 // A quotient used by another step travels as two decimal values. The
 // expression is still compiled by the regular native and Rune compilers.
 const pairId='3dede56a-1bd8-4c2a-a719-0596b139ec67';
 const pair={id:pairId,name:'Exact fraction',kind:'record',conditions:[],
  fields:['Numerator','Denominator'].map((name,j)=>({name,type:'number',min:1,max:1,
   id:['727df9be-ce86-4d81-ab0f-d30179b4520d','93527c09-f0e0-4a30-a123-cdcae6c23eaf'][j]}))};
 function fractionType(rule,p){
  const decl=rule.localTypes.find(x=>x.id===pairId);
  return p?.type===pairId&&decl?.kind==='record'&&decl.fields.length===2&&
   decl.fields.every((x,j)=>x.id===pair.fields[j].id&&x.type==='number'&&x.min===1&&x.max===1)
 }
 const expression=(kind,data)=>({kind,nodeId:K.id(),...data});
 const binary=(kind,left,right)=>expression(kind,{left,right});
 function declarePair(r){
  if(!r.localTypes.some(x=>x.id===pairId))r.localTypes.push(structuredClone(pair))
 }
 function publishPair(r){
  const q=r.set.expression;
  if(q.kind!=='divide'||r.output.type!=='number'||r.output.min!==1)throw Error('A later step needs this fraction. Keep the division or update its connections first.');
  declarePair(r);
  r.output.type=pairId;
  r.set.expression=expression('construct',{typeId:pairId,fields:pair.fields.map((f,j)=>({fieldId:f.id,expression:j?q.right:q.left}))});
  if(q.right.kind!=='number'){
   const copy=structuredClone(q.right);
   function fresh(n){if(n&&typeof n==='object'){if(n.nodeId)n.nodeId=K.id();if(n.id&&n.when)n.id=K.id();for(const v of Object.values(n))fresh(v)}}
   fresh(copy);
   r.conditions.push({id:K.id(),name:'Denominator must not be zero',expression:binary('ne',copy,expression('number',{value:'0'}))})
  }
 }
 function consumePairs(r,ids){
  if(!ids.size)return;
  declarePair(r);
  for(const p of r.inputs)if(ids.has(p.id))p.type=pairId;
  const mul=(x,y)=>!x?y:!y?x:binary('multiply',x,y);
  function value(n){
   const [a,b]=parts(n);
   return b?binary('divide',a,b):a
  }
  function parts(n){
   if(n.kind==='reference'&&ids.has(n.inputId))
    return pair.fields.map(f=>expression('field',{value:expression('reference',{inputId:n.inputId}),fieldId:f.id}));
   if(n.kind==='multiply'||n.kind==='divide'){
    const [a,b]=parts(n.left);
    if(n.kind==='divide'){
     // An earlier published denominator is guaranteed nonzero. Do not
     // invert an arbitrary subexpression, which might hide a zero divisor.
     if(n.right.kind==='reference'&&ids.has(n.right.inputId)){
      const [c,d]=parts(n.right);
      return [mul(a,d),mul(b,c)]
     }
     return [a,mul(b,value(n.right))]
    }
    const [c,d]=parts(n.right);
    return [mul(a,c),mul(b,d)]
   }
   if((n.kind==='add'||n.kind==='subtract')&&[n.left,n.right].some(t=>t.kind==='reference'&&ids.has(t.inputId))){
    const [a,b]=parts(n.left),[c,d]=parts(n.right);
    if(!b&&!d)return [binary(n.kind,a,c)];
    // Retain an exact sum without changing the placement of explicit Round.
    const copy=x=>{
     if(!x)return x;
     const v=structuredClone(x);
     function visit(y){
      if(!y||typeof y!=='object')return;
      if(y.nodeId)y.nodeId=K.id();
      if(y.when&&y.id)y.id=K.id();
      for(const item of Object.values(y))visit(item)
     }
     visit(v);return v
    };
    return [binary(n.kind,mul(a,copy(d)),mul(c,copy(b))),mul(b,d)]
   }
   // A decision, explicit rounding or other operation remains a boundary.
   return [walk(n),null]
  }
  function walk(n){
   if(!n||typeof n!=='object')return n;
   for(const [k,v] of Object.entries(n))if(v&&typeof v==='object')n[k]=v.kind?value(v):walk(v);
   return n
  }
  for(const alias of r.aliases||[])alias.expression=value(alias.expression);
  r.set.expression=value(r.set.expression);
  for(const c of r.conditions)if(c.expression.kind!=='exists')c.expression=value(c.expression)
 }
 async function exactLinks(ctx,d,r,final,visualInputs){
  const ids=new Set();
  for(const p of r.inputs){
   const i=visualInputs.find(x=>x.id===p.id);
   if(!i?.source||i.t!=='number')continue;
   const key=i.source.occurrenceId,producer=d.steps.find(s=>s.occurrenceId===key);
   if(producer?.kind!=='function')continue;
   const rule=ctx.views.find(s=>s.occurrenceId===key)?.step?.rune;
   if(!rule)continue;
   if(fractionType(rule,rule.output)){ids.add(i.id);continue}
   if(rule.set.expression.kind!=='divide'||rule.output.min!==1||rule.output.type!=='number'||rule.additions?.length||rule.postconditions?.length)continue;
   if(d.finalOutput?.occurrenceId===key&&!final)continue;
   if(d.steps.some(s=>s.occurrenceId!==ctx.row?.occurrenceId&&Object.values(s.reads||{}).some(a=>a.occurrenceId===key)))continue;
   const saved=await getFunction(producer.function.functionId);
   if(!saved?.document)continue;
   if(saved.reference?.contentHash!==producer.function.contentHash)throw Error('Reopen the earlier calculation before using its fraction.');

   const next=structuredClone(rule);publishPair(next);
   producer.function=await api('visual-functions',{name:producer.name,document:saved.document,rune:next});
   ids.add(i.id)
  }
  consumePairs(r,ids);
  if(ctx.row&&fractionType(ctx.row.step.rune,ctx.row.step.rune.output))publishPair(r)
 }
 async function context(id,occurrence){
  const v=await api('visual-contracts/'+valid(id)),d=v.definition;
  if(d.workflowId!==id||d.profileLock.profile!=='friel-composer-workflow/4')throw Error('Open this contract in its original editor.');
  const index=occurrence?d.sequence.indexOf(valid(occurrence)):d.sequence.length;
  if(index===-1)throw Error('This step is no longer available.');
  const get=key=>v.steps.find(x=>x.occurrenceId===key);
  const previous=d.sequence.slice(0,index).map((key,j)=>{
   const row=get(key),rule=row?.step?.rune,p=rule?.output;
   if(!p||!['observation','function'].includes(row.kind)||p.max!==1)return null;
   const t=p.type===K.measures.money.id&&K.cash(row.outputUnit)?row.outputUnit:fractionType(rule,p)?"number":Object.keys(K.types).find(t=>{
    const alias=K.measure(t);
    if(alias){
     const a=rule.localTypes?.find(i=>i.id===p.type);
     return a?.id===alias.id&&a.kind===alias.kind&&a.name===alias.name&&a.type===alias.type&&!Object.keys(a.constraints||{}).length
    }
    return p.type===t
   });
   if(!t||(row.outputUnit||'')!==unit(t))return null;
   return {name:p.name,t,legacyAmount:K.cash(t)&&p.type!==K.measures.money.id,source:result(key,p.id),stepName:row.name,origin:row.kind==='observation'?'Observe':'Determine',position:j+1,scope:row.outputScope||'',optional:p.min===0}
  }).filter(Boolean);
  return {id,d,views:v.steps,previous,row:get(occurrence),index}
 }
 function fact(d,step,p,locals,u,scope,old){
  const id=old?.kind==='input'?old.inputId:K.id();
  const current=d.externalInputs.find(f=>f.id===id);
  const value={id,name:p.name,scope:step.occurrenceId,contractRef:{kind:'framework'},contract:p,localTypes:locals,businessScope:scope,unit:u};
  if(current){
   if(current.scope!==step.occurrenceId)throw Error('This input is shared. Review its connection in Design Studio.');
   Object.assign(current,value)
  }else d.externalInputs.push(value);
  return {kind:'input',inputId:id}
 }
 function observation(ctx,name,t,description){
  const d=structuredClone(ctx.d),old=ctx.row;
  const scope=old?.outputScope||"";
  const amount=K.cash(t)&&(!old||old.observation.output.type===K.measures.money.id||old.outputUnit!==t);
  const alias=amount?K.measures.money:K.measure(t),localTypes=amount?K.measures.moneyTypes():alias?[alias]:[];
  const p={id:old?.observation.inputId||K.id(),type:alias?.id||t,name,min:1,max:1};
  const output={...p,id:old?.observation.output.id||K.id()};
  const step={kind:'observation',occurrenceId:old?.occurrenceId||K.id(),name,observation:{inputs:[p],inputId:p.id,output,localTypes},
   outputUnit:unit(t),inputUnits:{[p.id]:unit(t)},outputScope:scope,inputScopes:{[p.id]:scope},reads:{}};
  step.scope={...old?.scope,inputDescriptions:{[p.id]:description}};
  step.reads[p.id]=fact(d,step,p,localTypes,unit(t),scope,old?.reads[p.id]);
  if(old){
   for(const target of d.steps)for(const [pid,source] of Object.entries(target.reads)){
    if(source.kind!=='output'||source.occurrenceId!==old.occurrenceId)continue;
    if(old.observation.output.type!==output.type||old.outputUnit!==unit(t))throw Error('This value is in use. Update the connected functions before changing its type or currency.');
    if(target.inputScopes?.[pid]===old.outputScope)target.inputScopes[pid]=scope;
   }
  }
  return save(ctx,d,step,output.id,false)
 }
 function linked(ctx,i){
  const match=ctx?.previous.find(a=>a.source.occurrenceId===i.source.occurrenceId&&a.source.outputPortId===i.source.outputPortId);
  if(!match||match.t!==i.t||match.scope!==i.scope||match.name!==(i.sourceName||i.name)||match.optional!==i.optional)
   throw Error('The source of “'+i.name+'” has changed. Choose it again from Previous results.');
  return match
 }
 async function publish(ctx,document,name,final){
  const s=document.s,info=K.inspect(s);
  if(!s.out.trim()||!name.trim())throw Error('Name the function and its output.');
  if(!info.out||info.errors.length||info.holes.length)throw Error(info.errors[0]?.msg||'Complete the rule first.');
  for(const i of s.inputs){
   delete i.legacyAmount;
   if(i.source&&linked(ctx,i).legacyAmount)i.legacyAmount=true
  }
  const rune=K.definition(s),old=ctx?.row;
  const d=ctx&&structuredClone(ctx.d);
  if(ctx)await exactLinks(ctx,d,rune,final,s.inputs);
  if(old&&d.steps.some(step=>Object.values(step.reads).some(src=>src.occurrenceId===old.occurrenceId))){
   const prior=old.step.rune.output;
   if(rune.output.id!==prior.id||rune.output.type!==prior.type||rune.output.min<prior.min||old.outputUnit!==unit(info.out))
    throw Error('A later step uses this output. Keep its original type and unit or update the connection first.');
  }
  const step={occurrenceId:old?.occurrenceId||K.id(),name,kind:'function',reads:{},inputUnits:{},inputScopes:{},outputUnit:unit(info.out),outputScope:old?.outputScope||''};
  if(ctx){
   if(old&&old.kind!=='function')throw Error('Open this step from Design Studio.');
   const latest=await context(ctx.id,old?.occurrenceId);
   if(latest.d.contentHash!==d.contentHash||latest.d.revision!==d.revision)throw Error('The contract has changed. Save a draft before reopening Design Studio.');
   for(const p of rune.inputs){
    const i=s.inputs.find(i=>i.id===p.id),scope=i?.scope||'';
    const fx=p.type===K.measures.quote.id&&K.features(s).fx.find(n=>n.a[1].id===p.id);
    const list=K.features(s).lists.find(n=>n.id===p.id);
    const u=fx?fx.to+' per '+fx.from:unit(i?.t||list?.t);
    step.inputUnits[p.id]=u;step.inputScopes[p.id]=scope;
    // Keep optional author notes under the stable step port, separate from unit and connection constraints.
    const description=(i||list)?.description?.trim();
    if(description){
     step.scope??={inputDescriptions:{}};
     step.scope.inputDescriptions[p.id]=description
    }
    const before=old?.reads?.[p.id];
    if(i?.source){
     const source=linked(ctx,i);
     if(source.optional&&p.min===1)throw Error(i.name+' can be absent. Handle that possibility before using it here.');
     step.reads[p.id]=source.source
    }else{
     if(before&&before.kind!=='input')throw Error('The source of '+p.name+' changed. Review it in Design Studio.');
     step.reads[p.id]=fact(d,step,p,rune.localTypes,u,scope,before)
    }
   }
  }
  step.scope={...step.scope,outputDescription:s.outputDescription?.trim()||''};
  const calendars=K.features(s).dates;
  if(calendars.length)step.scope.calendars=Object.fromEntries(calendars.map(n=>[n.id,{
   start:n.a[0].k==='fixed'?{date:n.a[0].v}:{port:n.a[0].id},exclusions:n.holidays||[]
  }]));
  step.function=await api('visual-functions',{name,document:JSON.stringify(document),rune});
  if(ctx)await save(ctx,d,step,rune.output.id,final);
  return {...step.function,occurrenceId:step.occurrenceId}
 }
 async function save(ctx,d,step,port,final){
  // Existing results without an automatic marker retain their saved selection.
  const selected=d.steps.find(x=>x.occurrenceId===d.finalOutput?.occurrenceId);
  const automatic=!selected||selected.scope?.automaticResult===true;
  step.scope={...step.scope,automaticResult:ctx.row?ctx.row.scope?.automaticResult===true:automatic};
  if(ctx.row){
   d.steps[d.steps.findIndex(a=>a.occurrenceId===step.occurrenceId)]=step;
   const used=new Set(d.steps.flatMap(s=>Object.values(s.reads||{})).map(src=>src.inputId));
   d.externalInputs=d.externalInputs.filter(f=>f.scope!==step.occurrenceId||used.has(f.id))
  }else{
   d.steps.push(step);d.sequence.push(step.occurrenceId)
  }
  if(!d.finalOutput?.kind||final||step.occurrenceId===d.finalOutput.occurrenceId)d.finalOutput=result(step.occurrenceId,port);
  const prefix='workbench/composer-workflows/'+ctx.id+'/';
  const checked=await api(prefix+'validate',{definition:d});
  if(!checked.validation.ready)throw Error(window.FrielMessage(checked.validation.findings[0]?.message)||'Check the step connections before continuing.');
  const saved=await api(prefix+'save',{definition:checked.definition,expectedRevision:ctx.d.revision,requestId:K.id()});
  if(!saved.saved||saved.definition.revision!==d.revision+1||saved.definition.workflowId!==ctx.id)throw Error('Reopen the contract to check the saved change.');
  sessionStorage.removeItem('friel.workflow.draft.'+ctx.id);
  sessionStorage.setItem('friel.workflow.active.'+ctx.id,'true');
  return saved
 }
 // Build reference rows only. The generated Rune selects the deadline.
 // Bind the rows to the saved port, source and pinned visual definition,
 // never to a term such as "Working days" found in the user's text.
 async function calendars(d,fields){
  const plans=new Map();
  if(!d?.steps)return plans;
  for(const fact of d.externalInputs||[]){
   if(fact.contract?.max!=='*'||!fields.some(f=>f.id===fact.id))continue;
   const step=d.steps.find(r=>r.occurrenceId===fact.scope);
   if(step?.function?.featureProfile!=='native-connected/9'||step.reads[fact.contract.id]?.inputId!==fact.id)continue;
   const saved=await getFunction(step.function.functionId);
   if(saved.reference?.contentHash!==step.function.contentHash)continue;
   const rule=JSON.parse(saved.document).s;
   const n=K.features(rule).dates.find(n=>n.id===fact.contract.id);
   if(!n)continue;
   const record=fact.localTypes.find(x=>x.id===fact.contract.type);
   if(!record||record.fields?.length!==2||record.fields[0].type!=='date'||record.fields[1].type!=='number')throw Error('Review this calendar in Design Studio.');
   function resolve(block){
    if(block.k==='fixed')return ()=>block.v;
    let src=step.reads[block.id];
    if(src?.kind==='output'){
     const source=d.steps.find(s=>s.occurrenceId===src.occurrenceId);
     if(source?.kind==='observation'&&source.observation.output.id===src.outputPortId)src=source.reads[source.observation.inputId]
    }
    return src?.kind==='input'&&fields.some(f=>f.id===src.inputId)?v=>v[src.inputId]:null
   }
   const start=resolve(n.a[0]);
   if(!start)continue;
   plans.set(fact.id,{record,start,holidays:n.holidays})
  }
  return plans
 }
 function supplyCalendars(plans,inputs){
  for(const [key,plan] of plans){
   const date=plan.start(inputs);
   if(!date){delete inputs[key];continue}
   const {record,holidays}=plan;
   try{
    const rows=K.calendar(date,holidays);
    inputs[key]=rows.map(([day,n])=>({typeId:record.id,fields:{[record.fields[0].id]:day,[record.fields[1].id]:n}}))
   }catch{delete inputs[key]}
  }
 }
 function fractionText(rule,value){
  if(!fractionType(rule,rule.output)||!value?.fields)return '';
  const values=pair.fields.map(f=>value.fields[f.id]);
  return values.every(v=>v!=null)?rule.output.name+' = '+values.join(' / '):''
 }
 // Use only the visual document pinned to this revision. Replay its translation
 // before displaying authoring units. Never guess a percentage from its size.
 async function termLabels(model,terms){
  if(!Array.isArray(terms)||!terms.length)return terms;
  const out=terms.slice();
  // Each translation allocates new alias IDs. Compare the referenced
  // declarations by position as well as their expressions and the result.
  function shape(rule){
   const aliases=rule.aliases||[];
   const position=new Map(aliases.map((a,i)=>[a.id,i]));
   return JSON.stringify([aliases,rule.set.expression],(k,v)=>
    k==='nodeId'||k==='id'?undefined:
    k==='aliasId'&&position.has(v)?position.get(v):
    v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(x=>[x,v[x]])):v);
  }
  for(const row of model?.view?.steps||[]){
   const rule=row.step?.rune,ref=row.function;
   if(!rule||!ref?.functionId||!ref.contentHash)continue;
   let fixed=out.filter(t=>t.occurrenceId===row.occurrenceId&&t.embedded&&t.origin==='Formula in '+row.name);
   if(!fixed.length)continue;
   try{
    const saved=await getFunction(ref.functionId);
    if(saved?.reference?.contentHash!==ref.contentHash)continue;
    const s=JSON.parse(saved.document).s;
    const compiled=K.definition(s);
    if(shape(compiled)!==shape(rule)||
     compiled.inputs.length!==rule.inputs.length||compiled.inputs.some((f,j)=>f.id!==rule.inputs[j].id||f.type!==rule.inputs[j].type||f.name!==rule.inputs[j].name))continue;
    // Code literals in the generated unit and quote records are not user
    // constants. Keep them visible, distinguished from independently fixed terms.
    if(rule.localTypes.some(t=>t.id===K.measures.money.id)){
     const constants=[];
     K.walk(s.root,n=>{if(n.k==='fixed')constants.push(n)});
     if(!constants.some(n=>n.t==='string'&&K.cash(n.v))){
      for(const t of out.filter(t=>t.occurrenceId===row.occurrenceId&&t.embedded&&K.cash(t.value))){
       out[out.indexOf(t)]={...t,name:'Currency',origin:row.name};
      }
      fixed=fixed.filter(t=>!K.cash(t.value))
     }
    }
    const items=[];
    function describe(n,path=[]){
     if(n.k==='ref')return rule.inputs.find(x=>x.id===n.id).name;
     if(n.k==='fixed')return K.display(n.t,n.v);
     return n.a.map(x=>describe(x)).join(' '+(K.sign[n.k]||K.labels[n.k]||n.k)+' ')
    }
    function walk(n,path=[],role=''){
     if(n.k==='fixed'){items.push({n,path,role});return}
     if(n.k==='if'){
      const predicate=describe(n.a[0]);
      walk(n.a[0],path,'Comparison');
      walk(n.a[1],[...path,'If '+predicate],'Then');
      walk(n.a[2],[...path,'Otherwise'],'Otherwise');return
     }
     const label={min:'Maximum',max:'Minimum',subtract:'Subtract',add:'Add',multiply:'Multiply by',divide:'Divide by'}[n.k];
     n.a.forEach((x,j)=>walk(x,path,j===1||['min','max','multiply'].includes(n.k)?label:'Starting value'))
    }
    walk(s.root);
    if(items.length!==fixed.length||items.some(({n},j)=>K.wire(n.t,n.v)!==fixed[j].value))continue;
    items.forEach(({n,path,role},j)=>{
     const t=fixed[j];
     const name=role||(!t.name.startsWith('Constant ')?t.name:'Fixed value');
     out[out.indexOf(t)]={...t,name,displayValue:K.display(n.t,n.v),origin:[row.name,...path].join(' · ')}
    })
   }catch{ /* Keep the frozen projection for older or unavailable documents. */ }
  }
  return out
 }
 return {termLabels,fractionText,calendars,supplyCalendars,context,observation,linked,publish,getFunction,editor,studio,valid,api,unit}
})();
