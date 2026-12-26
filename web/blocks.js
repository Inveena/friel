'use strict';
(()=>{
const fits=()=>Placement.check(s);
const K=BlockKit,$=sel=>document.querySelector(sel),page=$('#page'),pop=$('#pop');
const e=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'","&#39;");
const icon=d=>'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+d+'"/></svg>';
const pencil=icon('M4 16 16 4a2.8 2.8 0 0 1 4 4L8 20l-5 1zM14 6l4 4'),grip='<i class="dots" aria-hidden="true"></i>';
$('#undo').innerHTML=icon('M9 5 3 11l6 6M3 11h11a6 6 0 0 1 6 6v1');
$('#redo').innerHTML=icon('M15 5l6 6-6 6m6-6H10a6 6 0 0 0-6 6v1');
let s=K.blank(),values={},expected='',undo=[],redo=[],mode='build',timer,submit,where='',more=false;
let expectation='value',examples=[],cases=[];
const V=VisualStudio,params=new URLSearchParams(location.search);
const contract=params.get('contract'),occurrence=params.get('step'),draftId=params.get('draft'),libraryId=params.get('function');
let studio=null,sessionKey='',pending=false;
// Only placed literals belong in the rule, undo history or saved draft.
const fixedValues=[];
function storedLists(){
 const all=[...(s.savedLists||[])];K.walk(s.root,n=>{if(n?.k==='total')all.push(structuredClone(n))});return all
}
function decisionRoot(){return {k:'if',a:[K.fresh('eq'),null,null]}}
function kindMenu(){
 const k=s.root?.k;
 const selected=!k?'':k==='if'?'if':[...K.cmp,...K.logic,'not'].includes(k)?'compare':'calculate';
 return '<select id="ruleType" aria-label="Rule type">'+[['','Choose rule'],['if','Decision'],['calculate','Calculation'],['compare','Comparison']].map(([v,l])=>'<option value="'+v+'" '+(v===selected?'selected':'')+(v?'':' disabled')+'>'+l+'</option>').join('')+'</select>'
}
function switchRule(k){
 const empty=!s.root||JSON.stringify(s.root)===JSON.stringify(decisionRoot())||s.root.a.length&&s.root.a.every(v=>!v);
 const next=k==='if'?decisionRoot():K.fresh('eq');
 const replace=()=>{
  if(k==='calculate'&&!s.inputs.length&&blankRule()&&s.savedLists?.length===1&&s.savedLists[0].aggregate)return combine(s.savedLists[0].id);
  if(k==='calculate')return dialog('Choose a calculation','<div class="list operations">'+[...K.math,'halfUp','fx','days','total'].map(key=>'<button data-act="calculate" data-k="'+key+'">'+K.labels[key]+'<small>'+e(FrielDialogs.hint[key]||help[key])+'</small></button>').join('')+'</div>');
  if(k==='if'&&s.root&&K.inspect(s).out==='boolean')next.a[0]=s.root;
  if(k==='compare'&&s.root?.k==='if'&&s.root.a[0])return change(()=>s.root=s.root.a[0]);
  change(()=>s.root=next)
 };
 if(empty)return replace();
 dialog('Change rule?','<p>Replace the current rule and keep the inputs. Undo restores the earlier rule.</p>'+actions('Change rule'),replace)
}
function names(){
 for(const [id,key] of [['functionName','name'],['outputName','out'],['outputDescription','outputDescription']]){
  const input=$('#'+id);
  input.oninput=()=>{
   const follow=key==='name'&&(!s.out||s.out===s.name);
   s[key]=input.value.trim();
   if(follow)$('#outputName').value=s.out=s.name;
   invalidate();save()
  }
 }
 $('#ruleType').onchange=ev=>{const k=ev.target.value;render();switchRule(k)}
}
function leave(){
 if(!dirty()&&!pending)return exitEditor();
 if(pending)return;
 dialog('Leave Function Builder?','<p>Your changes have not been applied to this contract.</p><div class="list"><button data-act="close">Keep editing</button><button data-act="saveExit">Save draft and leave</button><button data-act="review" class="primary">Apply to contract</button></div>')
}
function exitEditor(){
 try{sessionStorage.removeItem(sessionKey)}catch{}
 exiting=true;location.assign($('#exit').href)
}
let baseline='',exiting=false;
const fingerprint=()=>JSON.stringify([s,values,cases,expected,expectation]);
const dirty=()=>contract&&baseline&&baseline!==fingerprint();
$('#exit').addEventListener('click',ev=>{if(contract){ev.preventDefault();leave()}});
window.addEventListener('beforeunload',ev=>{if(!exiting&&dirty()){ev.preventDefault();ev.returnValue=''}});
window.addEventListener('pageshow',ev=>{if(ev.persisted)exiting=false});
window.addEventListener('popstate',()=>{
 if(!exiting&&contract&&(dirty()||pending)){history.pushState({editor:true},'',location.href);leave()}
 else if(contract&&!exiting)history.back()
});
function listEditor(p,old,variable=true,initialName='',initialType='number'){
 const standalone=p===undefined;
 const id=old?.id||K.id();
 const choices=standalone?Object.keys(K.types):fits().allowed(p).filter(t=>t==='number'||K.cash(t));
 let rows=structuredClone(old?.fixedRows||old?.examples||values[id]||[]);
 const fixed=!!old?.fixedRows||!variable;
 const method=[['none','Add as entered'],['deduct','Deduct each percentage'],['apply','Multiply by each percentage']];
 dialog(standalone?(old?'Edit values':'Enter values'):'Sum','<p class="listIntro">'+(standalone?'Save items for a calculation. For example, record each payment in a separate row.':'Enter the items to total, such as a series of payments.')+'</p><div class="listSetup">'+textField('Input name',old?.name||initialName)+types(old?.t||initialType,choices)+
 '<label class="field">Rows<select name="source"><option value="examples">Variable · enter when running</option><option value="fixed" '+(fixed?'selected':'')+'>Fixed · use every time</option></select></label></div>'+
 '<details class="adjustment" '+(old&&old.adjust!=='none'?'open':'')+'><summary>Adjust each item by a percentage</summary><label class="field">Calculation<select name="adjust">'+method.map(([v,l])=>'<option value="'+v+'" '+(v===old?.adjust?'selected':'')+'>'+l+'</option>').join('')+'</select></label></details><p id="rowHint"></p><div id="rows"></div><button type="button" id="addItem">＋ Add row</button>'+
 actions(standalone?'Save values':'Use values',standalone&&old?'<button type="button" data-act="removeList" data-id="'+id+'" class="quiet danger">Remove list</button>':''),fd=>{
  const name=valid(fd.get('name')),t=fd.get('t'),adjust=fd.get('adjust');
  if(usedName(name,id))throw Error('Choose a different input name.');
  if(!choices.includes(t))throw Error('Choose an item type.');
  captureRows();
  const permanent=fd.get('source')==='fixed';
  if(!rows.length&&permanent&&!standalone)throw Error('Add a row before calculating a fixed total.');
  for(const [v,r] of rows){K.wire(t,v);if(adjust!=='none')K.wire('percent',r)}
  const n={k:'total',a:[],id,name,t,adjust,...(permanent?{fixedRows:rows}:{examples:rows})};
  const option=standalone?null:fits().replace(p,n);
  if(option&&!option.ok)throw Error(option.reason);
  change(()=>{
   s.savedLists=(s.savedLists||[]).filter(x=>x.id!==id);
   if(standalone)s.savedLists.push(n);
   else s.root=option.root;
   if(!permanent&&rows.length)values[id]=structuredClone(rows);else delete values[id]
  })
 });
 const form=pop.querySelector('form'),f=form.elements;
 function captureRows(){
  rows=[...$('#rows').children].map(line=>[line.querySelector('[name=item]').value,line.querySelector('[name=rate]')?.value??rows[Number(line.querySelector('button').dataset.index)]?.[1]??''])
 }
 function paint(){
  const t=f.t.value,sum=t==='number'||K.cash(t),permanent=f.source.value==='fixed';
  if(!sum)f.adjust.value='none';
  f.adjust.closest('details').hidden=!sum||(standalone&&(!old||old.adjust==='none'));
  $('#rowHint').textContent=(permanent?'Fixed rows. ':'Optional test examples. ')+(standalone?(sum?'Choose Sum in a calculation to use this list.':'Saved with the draft. Only numbers and amounts can be totalled.'):'Each row contributes to one total. Example: 100 + 50 = 150 before adjustments.');
  $('#rows').innerHTML=rows.map(([v,r],i)=>'<div class="itemRow"><label>'+ (i+1)+' · '+e(t==='percent'?'%':K.types[t])+field(t,v,'name="item" required')+'</label>'+(f.adjust.value!=='none'?'<label>Rate %'+field('percent',r,'name="rate" required')+'</label>':'')+
   ['↑','↓','×'].map((c,j)=>'<button type="button" aria-label="'+['Move up','Move down','Remove'][j]+' row '+(i+1)+'" data-index="'+i+'" data-move="'+j+'" '+(j===0&&!i||j===1&&i===rows.length-1?'disabled':'')+'>'+c+'</button>').join('')+'</div>').join('');
  $('#addItem').disabled=rows.length>=500
 }
 $('#addItem').onclick=()=>{captureRows();rows.push(['','']);paint();$('#rows').lastChild.querySelector('[name=item]').focus()};
 $('#rows').onclick=ev=>{
  const b=ev.target.closest('[data-move]');if(!b)return;
  captureRows();const i=+b.dataset.index,j=+b.dataset.move;
  const row=rows.splice(i,1)[0];if(j!==2)rows.splice(j?i+1:i-1,0,row);paint()
 };
 let priorType=f.t.value;
 f.t.onchange=()=>{
  captureRows();
  const relabel=K.cash(priorType)&&K.cash(f.t.value);
  if(!relabel)rows=rows.map(()=>['','']);
  priorType=f.t.value;
  paint();
  if(relabel&&rows.length)$('#rowHint').textContent='Currency changed. Check the amounts. No conversion was applied.'
 };
 f.adjust.onchange=f.source.onchange=()=>{captureRows();paint()};paint()
}
function addInput(){
 const earlier=studio&&studio.index>0?'<button data-act="previous">Existing value<small>Use a value recorded or calculated in an earlier step.</small></button>':'';
 dialog('Add input','<div class="list"><button data-act="newInput">Variable value<small>Enter a value each time the '+(contract?'contract':'function')+' runs.</small></button>'+earlier+'<button data-act="fixedInput">Fixed value<small>Add a value to the sidebar for later.</small></button></div>')
}
function previousResults(){
 const entries=studio.previous.map((i,j)=>{
  const already=s.inputs.some(x=>x.source?.occurrenceId===i.source.occurrenceId);
  return '<button data-act="connect" data-i="'+j+'" '+(already?'disabled':'')+'>'+e(i.name)+' · '+e(K.types[i.t])+'<small>Step '+i.position+' · '+i.origin+' · '+e(i.stepName)+(i.scope?' · '+e(i.scope):'')+(i.optional?' · May be absent':'')+(already?' · Added':'')+'</small></button>'
 });
 dialog('Existing value',entries.length?'<div class="list">'+entries.join('')+'</div>':'<p>No earlier step produces a value this editor can use.</p>')
}
 function usedName(name,except){
  return [...s.inputs,...K.features(s).lists,...(s.savedLists||[])].some(x=>x.id!==except&&x.name.toLowerCase()===name.toLowerCase())
 }
 function localName(input,existing,path){
  const origin=input.sourceName||input.name;
  const suggested=existing?input.name:origin.slice(0,54)+' (step '+input.position+')';
  dialog(existing?'Edit linked input':'Distinguish this input',
   '<p>'+e(origin)+' · Step '+Number(input.position)+' · '+e(input.stepName)+(input.scope?' · '+e(input.scope):'')+'</p>'+
   '<p>'+(existing?'':'This function already uses that name. ')+'This label applies only to this function. The link stays the same.</p>'+
   textField('Name in this function',suggested)+descriptionField(input)+actions(existing?'Save':'Add input',existing?'<button type="button" class="quiet danger" data-act="removeInput" data-id="'+e(input.id)+'">Remove input</button>':''),
   fd=>{
    const name=valid(fd.get('name'));
    if(usedName(name,input.id))throw Error('Choose a different name for this input.');
    change(()=>{if(!existing)s.inputs.push(input);input.name=name;input.description=fd.get('description').trim();input.sourceName=origin;if(path!==undefined)K.put(s,path,{k:'ref',id:input.id,a:[]})})
   })
 }
 function connect(j){
  const source=studio.previous[j];
  if(!source||s.inputs.some(x=>x.source?.occurrenceId===source.source.occurrenceId))return;
  const input={...structuredClone(source),id:K.id()};
  if(usedName(input.name))return localName(input,false);
  change(()=>s.inputs.push(input))
 }
function review(){
 const info=K.inspect(s),why=issue(info);
 if(why){pop.close();mode='build';render();page.querySelector('.drop,#outputName')?.focus();return message(why)}
 if(!s.out)return dialog('Output name',textField('Output name','')+actions('Continue'),fd=>{const v=valid(fd.get('name'));change(()=>s.out=v);review()});
 const spec=K.features(s);
 const list=[...s.inputs.filter(i=>info.used.has(i.id)),...spec.lists].map(i=>'<li>'+e(i.name)+'<small>'+(spec.optional.has(i.id)?'Only if used · ':'')+(i.source?'Step '+Number(i.position)+' · '+e(i.stepName):i.k==='total'?'Multiple values · '+e(K.types[i.t]):'You supply this value')+'</small></li>').join('');
 const other=studio?.d.finalOutput?.occurrenceId;
 const selected=studio?.d.steps.find(x=>x.occurrenceId===other);
 const final=studio&&(!other||other===occurrence||(!studio.row&&selected?.scope?.automaticResult===true));
 const prior=studio?.row?.step?.rune;
 const upgrade=prior?.localTypes?.some(d=>d.kind==='typeAlias'&&Object.keys(K.types).some(t=>K.cash(t)&&K.measure(t).id===d.id));
 const action=studio?'Apply to contract':libraryId?'Save as new function':'Save function';
 dialog(action,textField('Function name',s.name||s.out)+
  (upgrade?'<p>This version will store amounts with their currencies. Previous versions and test results stay unchanged.</p>':'')+
  '<div class="apply-preview"><strong>'+e(s.out)+'</strong><p>'+words(s.root)+'</p>'+(list?'<ul>'+list+'</ul>':'')+'</div>'+
  actions(action),async fd=>{
   if(pending)return;
   const name=fd.get('name').trim();
   if(!name){pop.querySelector('input').focus();return}
   pending=true;pop.inert=true;
   try{
    const rule={...s,name,outputId:studio?.row?.step.rune.output.id||K.id()};
    const doc={version:4,s:rule,values:capture(),cases,expectation,expected};
    const published=await V.publish(studio,doc,name,final);
    exiting=true;try{sessionStorage.removeItem(sessionKey)}catch{}
    location.assign(contract?V.studio(contract)+'&workflowStep='+published.occurrenceId:'/?desk=functions')
   }catch(e){pop.querySelector('.error').textContent=e.message;pending=false;pop.inert=false}
  })
}
pop.addEventListener('cancel',ev=>{if(pending)ev.preventDefault()});
async function loadEditor(){
 const back=$('#exit'),dest=contract?V.studio(contract):'/?desk=functions';
 back.href=dest;back.textContent=contract?'← Design Studio':'← Functions';
 if(contract)studio=await V.context(contract,occurrence);
 if(occurrence&&!studio?.row?.function)throw Error('Open this function from Design Studio.');
 const ref=studio?.row?.function;
 let loaded;
 if(draftId){
  const row=await copyRequest(copies+'/'+V.valid(draftId));
  if(occurrence&&row.revision!==studio?.d.revision)throw Error('This draft belongs to an earlier version of the contract. Open the current step from Design Studio to avoid replacing a later change.');
  if((row.contract||null)!==contract||(row.occurrence||null)!==occurrence)throw Error('Reopen this draft from Functions.');
  loaded=JSON.parse(row.draft);
 }else if(ref||libraryId){
  const item=await V.getFunction(ref?.functionId||libraryId);
  if(!item.document||ref&&item.reference.contentHash!==ref.contentHash)throw Error('This version has changed. Reopen it in Design Studio.');
  loaded=JSON.parse(item.document);
  if(!contract)for(const i of loaded.s.inputs)if(i.source)Object.assign(i,{source:undefined,sourceName:undefined,scope:undefined,stepName:undefined,origin:undefined,position:undefined,optional:undefined});
 }
 if(loaded){
  validateDraft(loaded);
  ({s,values,expected,expectation,cases}=loaded);
  if(ref&&!draftId){
   for(const i of s.inputs){
    const saved=studio.row.reads[i.id];
    if(saved?.kind==='output'){
     const source=studio.previous.find(a=>a.source.occurrenceId===saved.occurrenceId&&a.source.outputPortId===saved.outputPortId);
     if(!source||source.t!==i.t||saved.fieldPath?.length)throw Error('Review this connection in Design Studio.');
     const local=i.sourceName?i.name:null;Object.assign(i,source);if(local){i.sourceName=source.name;i.name=local}
    }else if(saved?.kind==='input'){
     const fact=studio.d.externalInputs.find(f=>f.id===saved.inputId);
     if(fact?.scope!==occurrence)throw Error('This step now uses a shared input. Open its connection in Design Studio.');
     for(const key of ['source','scope','stepName','origin','position','optional'])delete i[key]
    }else if(saved)throw Error('This step has a fixed contract source. Review it in Design Studio.');
   }
   s.name=studio.row.name
  }
 }
 if(!loaded)s.root=decisionRoot();
 baseline=fingerprint();
 $('#publish').textContent=contract?'Apply to contract':libraryId?'Save as new function':'Save function';
 if(contract&&!history.state?.editor)history.pushState({editor:true},'',location.href);
 sessionKey='friel.visual.04.'+[contract,occurrence,draftId,libraryId,studio?.d.revision].join('.');
 let prior;try{prior=JSON.parse(sessionStorage.getItem(sessionKey)||'null')}catch{prior=null}
 if(prior?.s){
  validateDraft({...prior,version:4});
  ({s,values,undo,redo,expected,expectation,examples,cases,mode}=prior)
 }
 if(studio&&draftId&&ref&&loaded.s.outputId!==studio.row.step.rune.output.id&&loaded.s.outputId)throw Error('The saved output changed. Reopen the draft from the original step.');
 render();document.querySelector('main').inert=false;
 document.querySelector('header div:last-child').inert=false;
}
const name=id=>s.inputs.find(x=>x.id===id)?.name||'Missing input';
const dateWords={gt:'after',ge:'on or after',lt:'before',le:'on or before',eq:'on',ne:'not on'};
const dateComparison=n=>K.cmp.includes(n.k)&&n.a.some(x=>x&&K.inspect({...s,root:x}).out==='date');
const label=n=>n.k==='total'?operationName(n)+' of '+n.name+(n.fixedRows?' · '+n.fixedRows.length+' fixed rows':''):n.k==='fx'?n.from+' → '+n.to:dateComparison(n)?dateWords[n.k]:n.k==='ref'?name(n.id):n.k==='fixed'?K.display(n.t,n.v):K.labels[n.k];
const message=m=>{clearTimeout(timer);$('#notice').textContent=m;timer=setTimeout(()=>$('#notice').textContent='',3500)};
function save(){
 try{
  sessionStorage.setItem(sessionKey,JSON.stringify({s,values,undo,redo,expected,expectation,examples,cases,mode}));

 }catch{message('This tab is out of space. Changes may be lost if you reload.')}
}
function refresh(){invalidate();results.clear();mode='build';expected='';expectation='value';render();save()}
function percentRound(n){return n?.k==='halfUp'&&K.inspect({...s,root:n}).out==='percent'}
function unresolved(){
 let path;
 K.walk(s.root,(n,p)=>{if(path===undefined&&n?.basis==='ask'&&percentRound(n))path=p});
 return path
}
function roundLabel(n){
 const unit=percentRound(n)?(n.basis==='percent'?'percentage':'decimal rate'):'';
 if(unit&&n.basis==='ask')return 'Choose rounding';
 return (unit?'Round '+unit:'Round')+' to '+n.scale+(n.scale==='1'?' place':' places')
}
function change(action,{removeId,withSamples=false}={}){
 const before=withSamples?snapshot():structuredClone(s),pendingChoice=unresolved();
 const repeated=K.features(s).lists.filter(n=>n.aggregate);
 action();
 // Replacing a calculation should leave its declared inputs in the left panel.
 const remaining=new Set([...s.inputs,...(s.savedLists||[]),...K.features(s).lists].map(x=>x.id));
 for(const item of repeated)if(item.id!==removeId&&!remaining.has(item.id))(s.savedLists??=[]).push(item);
 undo.push(before);if(undo.length>100)undo.shift();redo=[];pop.close();refresh();
 const path=unresolved();
 if(path!==undefined&&pendingChoice===undefined)roundDialog(path)
}
function snapshot(){return structuredClone({s,cases,values,expected,expectation,examples})}
function historyStep(a,b){
 if(!a.length)return;
 const prior=a.pop();
 if(!prior.s){b.push(s);s=prior;refresh();return}
 b.push(snapshot());invalidate();results.clear();
 ({s,cases,values,expected,expectation,examples=[]}=prior);mode='build';render();save()
}
function showExamples(){
 dialog('Try an example','<p>Use sample inputs and an editable rule. Undo brings your current work back.</p><div class="list">'+
  [['credit','Credit Support Amount','Return the amount above the balance, or zero.'],['test','Check a value','Return Yes if a number equals 10.'],['sum','Total payments','Add three payments to get one total.']].map(([id,title,desc])=>'<button data-act="example" data-id="'+id+'">'+title+'<small>'+desc+'</small></button>').join('')+'</div>')
}
function useExample(id){
 const next=K.blank(),data={};
 const variable=(name,t,v)=>{
  const input={id:K.id(),name,t};next.inputs.push(input);data[input.id]=v;
  return {k:'ref',id:input.id,a:[]}
 };
 const fixed=(t,v)=>({k:'fixed',t,v,a:[]});
 if(id==='credit'){
  next.name=next.out='Credit Support Amount';
  const a=variable('Exposure','GBP','12500'),b=variable('Credit Support Balance','GBP','10000');
  next.root={k:'if',a:[{k:'gt',a:[a,b]},{k:'subtract',a:[{...a},{...b}]},fixed('GBP','0')]}
 }else if(id==='sum'){
  next.name=next.out='Total payments';
  const key=K.id();data[key]=[['12500',''],['7000',''],['500','']];
  next.root={k:'total',id:key,t:'GBP',adjust:'none',a:[],name:'Payments'}
 }else{
  next.name=next.out='Equals ten';
  next.root={k:'if',a:[{k:'eq',a:[variable('Value 1','number','10'),fixed('number','10')]},fixed('boolean','true'),fixed('boolean','false')]}
 }
 undo.push(snapshot());redo=[];s=next;values=data;cases=[];examples=[];pop.close();refresh()
}
const operationName=n=>({min:'Minimum',max:'Maximum',sum:'Sum'})[n.aggregate||'sum'];
function manyInput(i){
 if(!i.aggregate)return '<div class="ins"><button class="piece fact" data-act="editList" data-id="'+i.id+'">'+e(i.name)+' · '+e(K.types[i.t])+pencil+'</button></div>';
 return '<div class="ins"><button class="piece fact" data-act="useMany" data-id="'+i.id+'"><span><strong>'+e(i.name)+'</strong><small>'+e(K.types[i.t])+' · Multiple values</small></span></button><button class="icon" aria-label="Edit '+e(i.name)+'" data-act="editMany" data-id="'+i.id+'">'+pencil+'</button></div>'
}
function toolbox(){
 const used=K.inspect(s).used;
 const earlier=studio?.previous||[];
 const links=earlier.map((x,j)=>{
  const current=s.inputs.find(i=>i.source?.occurrenceId===x.source.occurrenceId);
  if(current)return '';
  return '<button type="button" class="piece fact available" data-act="insertEarlier" data-i="'+j+'"><span><strong>'+e(x.name)+'</strong><small>'+e(K.types[x.t])+' · Step '+x.position+'</small></span></button>'
 }).join('');

 return '<aside><section id="inputs"><details open><summary>Inputs</summary><div class="inputList">'+(earlier.length?'<h3>From earlier steps</h3>'+links:'')+[...s.inputs].sort((a,b)=>Number(!!b.source)-Number(!!a.source)).map((i,index,items)=>(earlier.length&&!i.source&&(!index||items[index-1].source)?'<h3>This function</h3>':'')+'<div class="ins"><button class="piece fact" data-pick="ref:'+i.id+'">'+grip+'<span><strong>'+e(i.name)+'</strong><small>'+K.types[i.t]+(i.source?' · Step '+Number(i.position)+(used.has(i.id)?' · In use':''):'')+'</small></span></button><button class="icon"  aria-label="Edit '+e(i.name)+'" data-act="input" data-id="'+i.id+'">'+pencil+'</button></div>').join('')+storedLists().filter(i=>i.aggregate||s.savedLists?.some(x=>x.id===i.id)).map(manyInput).join('')+
  fixedValues.map(({t,v},i)=>'<div class="ins"><button type="button" class="piece fact" data-pick="literal:'+i+'">'+grip+'<span><strong>'+e(K.display(t,v))+'</strong><small>Fixed · '+e(K.types[t])+'</small></span></button></div>').join('')+'</div><button class="add" data-act="input">＋ Add input</button></details></section></aside>'
}
function advice(){
 dialog('Guide',`<div class="guide">
 <p><b>Building a rule</b> Choose Decision, Comparison or Calculation. Select an empty space to fill it. More operations adds a calculation inside that space. Use an input for a value that can change, or Fixed value for one that stays the same. Drag a fixed value from the sidebar or choose it in the rule. Only values placed in the rule are saved.</p>
 <p><b>Conditions</b> Choose two values and a comparison on the If row, such as Visits equals 5. Then and Otherwise return values of the same type. For example, if A > B, return Yes, otherwise return No. You can also return a comparison or a nested decision. Equals compares values. Inputs never change. Use No result if a branch should return nothing.</p>
 <p><b>Amounts</b> Convert currency uses a positive rate quoted in the new currency per unit of the original. Choose Multiple values for an amount or number supplied more than once. Sum adds the values. Minimum and Maximum return the lowest or highest value.</p>
 <p><b>Deadlines</b> Add business days counts from the next weekday, excluding the dates you specify. For other calendars, supply an agreed date.</p>
 <p><b>Precision</b> A numeric fraction can feed a later product without rounding. A final decimal result must be exact unless your terms specify rounding. For percentages, choose whether to round the displayed percentage or the decimal rate. Halfway values round away from zero.</p>
 <p><b>Saving work</b> Use Save draft to keep a copy in Library → Functions. Reopen it and run the test again to verify the result. ${contract?'Apply to contract updates the step in Design Studio.':'Save function adds the finished rule to Functions.'}</p></div>`)
}
function caption(n){
 if(!n)return '…';
 const text=document.createElement('div');
 text.innerHTML=words(n).replaceAll('<br>',' ');
 return text.textContent.trim()
}
const brief=n=>{const x=caption(n);return x.length>68?x.slice(0,65)+'…':x};
function predicateSlot(p){
 if(!p)return false;
 const parent=K.at(s,p.slice(0,-1));
 return parent.k==='if'&&p.endsWith('0')||K.logic.includes(parent.k)||parent.k==='not'
}
function conditionChooser(p,dest){
 const check=fits(),ops=check.pick(p,'compare').choices||[];
 const signs=ops.map(k=>'<button data-act="operator" data-path="'+p+'" data-k="'+k+'" aria-label="'+e(K.labels[k])+'">'+e(K.sign[k])+'</button>').join('');
 return '<div class="predicate"><button class="drop condition" data-act="slot"'+dest+'>Choose Yes / No</button>'+(signs?'<div class="signs" role="group" aria-label="Compare values">'+signs+'</div>':'')+'</div>'
}
function booleanResults(p,check){
 if(!check.replace(p,{k:'fixed',t:'boolean',v:'true',a:[]}).ok)return '';
 const branch=p.endsWith('1')?'Then':'Otherwise';
 return '<div class="booleanResults" role="group" aria-label="'+branch+' · Yes / No (Boolean)"><span>Yes / No (Boolean)</span>'+
  ['true','false'].map(v=>'<button type="button" data-act="answer" data-path="'+p+'" data-answer="'+v+'">'+K.display('boolean',v)+'</button>').join('')+'</div>'
}
function resultChooser(p,dest){
 const check=fits();
 const answers=booleanResults(p,check);
 const absent=check.pick(p,'empty').ok?'<button class="quiet" data-act="absent" data-path="'+p+'">No result</button>':'';
 return '<div class="row outcomes"><button class="drop" data-act="slot"'+dest+'>Choose result</button>'+answers+absent+'</div>'
}
function comparisonPosition(p){
 const parent=p?K.at(s,p.slice(0,-1)):null;
 return parent&&K.cmp.includes(parent.k)?(p.endsWith('0')?'First value':'Second value')+' · '+K.labels[parent.k]:''
}
function positionHint(p){
 const position=comparisonPosition(p);
 return position?'<p class="position" id="operand-position">'+e(position)+'</p>':''
}
function draw(n,p='',hint='Choose an input or fixed value'){
 const dest=' data-drop="'+p+'"',src=' data-from="'+p+'" data-act="node"';
 if(!n&&predicateSlot(p))return conditionChooser(p,dest);
 if(!n&&hint==='Result')return resultChooser(p,dest);
 if(!n)return '<button class="drop" data-act="slot" aria-label="'+e(hint)+'"'+dest+'>'+(p?'Choose value ＋':icon('M12 4v16M4 12h16')+'Drop a block here<small>or click to choose</small>')+'</button>';
 if(n.k==='total'){
  if(n.aggregate)return '<div class="row"><button class="token" data-act="useMany" data-id="'+n.id+'">'+operationName(n)+' ▾</button><button class="piece fact"'+src+dest+'>'+e(n.name)+'</button></div>';
  const rows=n.fixedRows||values[n.id]||n.examples||[];
  const items=rows.slice(0,5).map(([v,r])=>v?e(v)+(n.adjust==='none'?'':n.adjust==='apply'?' × '+e(r)+'%':' less '+e(r)+'%'):'…').join(' + ');
  return '<div class="flowList"><button class="token"'+src+dest+'>'+e(label(n))+'</button><small>'+e(K.types[n.t])+' · '+(n.fixedRows?'Fixed':items?'Example':'Enter rows when testing')+(items?' · '+items+(rows.length>5?' …':''):'')+'</small></div>'
 }
 if(!n.a.length){
  const position=comparisonPosition(p);
  const accessible=position?' aria-label="'+e(label(n)+' · '+position)+'"':'';
  return '<button class="token '+(n.k==='fixed'?'const':'')+'"'+src+dest+accessible+'>'+e(label(n))+'</button>'
 }
 const k=n.k,decision=k==='if',bool=K.cmp.includes(k)||K.logic.includes(k)||k==='not';
 const expr='<div class="expr '+(decision?'decision':bool?'boolean':'')+'"'+dest+'>';
 let handle='<button class="handle '+(bool?'boolean':'')+'"'+src+' aria-label="Edit '+e(k==='halfUp'?roundLabel(n):label(n))+'">'+grip+(decision?'If':k==='halfUp'?e(roundLabel(n)):k==='fx'||dateComparison(n)?e(label(n)):K.sign[k]&&K.sign[k].length===1?e(K.sign[k])+' '+K.labels[k]:K.labels[k])+'</button>';
 if(K.cmp.includes(k)){
  const alternatives=K.cmp.filter(key=>key===k||fits().replace(p,{...n,k:key}).ok);
  handle='<select aria-label="Comparison" class="signPicker" data-compare="'+p+'">'+alternatives.map(key=>'<option value="'+key+'" '+(key===k?'selected':'')+'>'+K.sign[key]+' '+e(dateComparison(n)?dateWords[key]:K.labels[key])+'</option>').join('')+'</select>'
 }
 if(k==='fx'||k==='days'){
  const fx=k==='fx';
  return expr+'<div class="sides">'+handle+'<small>'+e(fx?n.to+' per '+n.from:'Weekdays only · '+n.holidays.length+' excluded dates')+'</small></div><div class="operator">'+draw(n.a[0],p+'0',fx?n.from+' amount':'Start date')+'<span>'+(fx?'×':'plus')+'</span>'+draw(n.a[1],p+'1',fx?'Exchange rate':'Business days')+'</div></div>'
 }
 if(decision){
  const remove=p?'<button class="quiet danger removeDecision" data-act="removeDecision" data-path="'+p+'">Remove decision</button>':'';
  return expr+remove+n.a.map((v,i)=>{
   const branch=p+i;
   let child=draw(v,branch,i?'Result':'Condition');
   if(!i&&v&&!K.inspect({...s,root:v}).holes.length&&['and','or'].some(k=>fits().pick(branch,k).ok))
    child='<div class="clause">'+child+'<button class="quiet join" data-act="join" data-path="'+branch+'">＋ Add condition</button></div>';
   return '<div class="arm">'+(i?'<span class="lead">'+(i===1?'Then':'Otherwise')+'</span>':handle)+child+'</div>'
  }).join('')+'</div>'
 }
 const left=draw(n.a[0],p+'0',K.cmp.includes(k)?'First value':undefined);
 if(K.logic.includes(k))return expr+'<div class="clauses">'+left+handle+draw(n.a[1],p+'1')+'</div></div>';
 return expr+'<div class="operator">'+(n.a.length===1?handle+left:left+handle+draw(n.a[1],p+'1',K.cmp.includes(k)?'Compare with':undefined)+(K.cmp.includes(k)?'<button class="quiet" aria-label="Edit comparison" data-act="node" data-from="'+p+'">•••</button>':''))+'</div></div>'
}
function words(n){
 if(!n)return '<em>…</em>';
 const [a,b,c]=n.a.map(words);
 if(n.k==='total')return operationName(n)+' of '+e(n.name)+(n.fixedRows?' ('+n.fixedRows.map(([v,r])=>e(K.display(n.t,v))+(n.adjust==='none'?'':' at '+e(r)+'%')).join(', ')+')':'')+(n.adjust==='deduct'?' after subtracting each row’s percentage':n.adjust==='apply'?' after applying each row’s percentage':'');
 if(!n.a.length)return e(label(n));
 if(n.k==='fx')return 'convert '+a+' from '+n.from+' to '+n.to+' at '+b+' '+n.to+' per '+n.from;
 if(n.k==='days'){
  const days=n.a[1]?.k==='fixed'?K.wire('number',n.a[1].v):b;
  const count=n.a[1]?.k==='ref'?'the number of weekdays specified by “'+b+'”':days+(days==='1'?' weekday':' weekdays');
  return 'Starting after '+a+', count '+count+'. '+(n.holidays.length?'Also skip '+e(n.holidays.join(', '))+'.':'Only weekends are excluded.')

 }
 if(dateComparison(n))return a+' is <b>'+label(n)+'</b> '+b;
 if(n.k==='if'){
  const outcome=(v,text)=>v?.k==='if'?text:v?.k==='empty'?'return no result':'return '+text;
  return '<section><b>If</b> '+a+'<br><b>Then</b> '+outcome(n.a[1],b)+'<br><b>Otherwise</b> '+outcome(n.a[2],c)+'</section>'
 }
 if(n.k==='halfUp'){
  const rate=percentRound(n);
  if(rate&&n.basis==='ask')return 'Choose how to round '+a;
  const basis=rate?(n.basis==='percent'?'the displayed percentage for ':'the decimal rate for '):'';
  return 'Round '+basis+a+' to '+e(n.scale)+(n.scale==='1'?' decimal place':' decimal places')+'. Halfway values round away from zero.'
 }
 if(['min','max'].includes(n.k))return 'the '+(n.k==='min'?'lower':'higher')+' of ('+a+', '+b+')';
 if(n.k==='not')return 'not ('+a+')';
 return '('+a+' <b>'+e(({eq:'equals',ne:'does not equal',gt:'is greater than',lt:'is less than',ge:'is at least',le:'is at most'})[n.k]||K.sign[n.k])+'</b> '+b+')'
}
function field(t,v='',attrs=''){
 if(t==='boolean')return '<select '+attrs+'><option value="">Choose…</option><option value="true" '+(v==='true'?'selected':'')+'>Yes</option><option value="false" '+(v==='false'?'selected':'')+'>No</option></select>';
 return '<input '+attrs+' type="'+(t==='date'?'date':'text')+'" '+(K.numeric(t)?'inputmode="decimal" ':'')+'value="'+e(v)+'" autocomplete="off">'
}
function issue(info){
 if(info.errors.length)return info.errors[0].msg;
 const precision=Placement.precision(s.root);
 if(precision)return precision;
 if(!s.root)return 'Add a block to start your rule.';
 if(info.holes.length){
  const p=info.holes[0],parent=p&&K.at(s,p.slice(0,-1));
  if(predicateSlot(p))return 'Compare two values (for example, A > B) or use a Yes / No input on its own.';
  if(K.cmp.includes(parent?.k))return p.endsWith('0')?'Choose what to compare.':'Choose the value to compare it with.';
  if(parent?.k==='if'){
   const ts=fits().allowed(p);
   const branch=p.endsWith('1')?'Then':'Otherwise';
   return ts.length===1?'Choose '+Placement.word(ts[0])+' for '+branch+'.':'Choose what '+branch+' returns. A comparison returns Yes or No.'
  }
 }
 if(info.holes.length)return 'Choose '+info.holes.length+' more value'+(info.holes.length===1?'':'s')+' to complete this rule.';
 if(unresolved()!==undefined)return 'Choose rounding to confirm how to round the percentage.';
 const problem=K.capacity(s,info);if(problem)return problem;
 if([...s.inputs,...K.features(s).lists,...(s.savedLists||[])].some(i=>i.name.toLowerCase()===(s.out||'Result').toLowerCase()))return 'Give the output a different name from your inputs.';
 return ''
}
// A run owns an immutable copy of its rule, inputs and expectation. Any
// subsequent edit retires its right to publish, even if later undone.
let active=null,outcome=null,serial=Promise.resolve(),prepTimer;
// Saved examples contain facts and predictions only. Results belong to a
// particular in-memory run, and are never restored from disk.
let batch=null,results=new Map();
function signature(rule){
 const info=K.inspect(rule),spec=K.features(rule);
 return JSON.stringify([rule.inputs.filter(x=>info.used.has(x.id)),spec.lists,info.out,spec.absent,spec.divide]);
}
function capture(rule=s){
 const used=K.inspect(rule).used;
 for(const n of K.features(rule).lists)used.add(n.id);
 return structuredClone(Object.fromEntries(Object.entries(values).filter(([k])=>used.has(k))))
}
function suite(){
 const box=$('#suite');if(!box)return;
 box.previousElementSibling.textContent='Saved test examples'+(cases.length?' ('+cases.length+')':'');
 const key=signature(s),compatible=cases.filter(x=>x.key===key);
 const disabled=active||batch?' disabled':'';
 const progress=batch?' · '+(compatible.indexOf(batch.current)+1)+' of '+compatible.length:'';
 const btn=(op,label,i='',style='quiet')=>'<button type="button" class="'+style+'" data-act="'+op+'" data-i="'+i+'"'+disabled+'>'+label+'</button>';
 box.innerHTML='<div class="sides"><h3>Test examples'+progress+'</h3><div class="row">'+btn('saveCase','＋ Add example')+
 (batch?'<button type="button" data-act="stopCases">Stop</button>':compatible.length?btn('runCases','Run all ('+compatible.length+')','',''): '')+'</div></div>'+
 (!cases.length?'<small>Save the inputs and any expected result to test several examples together.</small>':'')+
 cases.map((x,i)=>{
  const q=results.get(x),fits=x.key===key;
  const state=!fits?'Inputs or output changed':batch?.current===x?'Testing…':!q?'Not tested':q.error?'Incomplete · '+q.error:q.refusal?'Expected refusal confirmed':q.value+(q.passed===true?' · Matches':q.passed===false?' · Expected '+q.predicted:' · No expected result');
  return '<div class="example"><b>'+e(x.title)+'</b><span class="'+(q?.error||q?.passed===false?'difference':'')+'">'+e(state)+'</span><div class="row">'+(fits?btn('loadCase',q?'View':'Use inputs',i):'')+btn('removeCase','Remove',i)+'</div></div>'
 }).join('')+(cases.length>compatible.length?'<small>Only examples with matching inputs and result type can run. Restore the original rule or add new examples.</small>':'');
}
function saveCase(){
 if(active||batch||!$('#testForm').reportValidity())return;
 if(cases.length>=20)return message('Remove an example before adding another. You can keep 20 per draft.');
 dialog('Add test example',textField('Example name','')+'<p>Save the current inputs and any expected result with this draft.</p>'+actions('Add example'),fd=>{
  const title=valid(fd.get('name'));
  if(cases.some(x=>x.title.toLowerCase()===title.toLowerCase()))throw Error('Give this example a different name.');
  cases.push({title,key:signature(s),facts:capture(),want:expected,kind:expectation});
  pop.close();save();suite()
 })
}
function runCases(){
 if(batch||active)return;
 const rule=structuredClone(s),key=signature(rule),rows=cases.filter(x=>x.key===key);
 if(!rows.length)return;
 clearTimeout(prepTimer);outcome=null;results.clear();
 const group=batch={current:rows[0]};
 showTest();
 const run=async()=>{
  for(const x of rows){
   if(batch!==group)return;
   group.current=x;suite();
   const q=await evaluate({rule,facts:x.facts,want:x.want,kind:x.kind},()=>batch===group);
   if(batch!==group)return;
   results.set(x,q)
  }
  batch=null;showTest();message('Finished testing '+rows.length+' example'+(rows.length===1?'':'s')+'.')
 };
 serial=serial.then(run,run)
}
const copies='/api/playground-copies';
async function copyRequest(url,body){
 const response=await fetch(url,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 if(!response.ok)throw Error('Draft unavailable.');
 return response.json()
}
function saveCopy(leaving=false){
 const draft=JSON.stringify({version:4,s,values,expected,expectation,cases});
 dialog('Save draft',textField('Draft name',s.name||s.out)+'<p>Save a separate copy of the rule, test inputs, expected results and named examples on this computer. Reopen it from Library → Functions.</p>'+actions('Save draft'),fd=>{
  const title=valid(fd.get('name'));
  if(pending)return;
  pending=true;pop.inert=true;
  copyRequest(copies,{title,draft,contract,occurrence,revision:studio?.d.revision}).then(()=>{
   baseline=fingerprint();pop.close();message('Saved “'+title+'” on this computer.');
   if(leaving)exitEditor()
  },()=>pop.querySelector('.error').textContent='Could not save the draft. Keep editing and try again.').finally(()=>{pending=false;pop.inert=false})
 })
}
function validateDraft(d){
 const check=v=>{if(!v)throw Error('Invalid draft')},str=x=>typeof x==='string',uid=x=>str(x)&&/^[a-f0-9-]{36}$/.test(x);
 const rule=d.s,known=t=>Object.hasOwn(K.types,t);
 function checkRows(n){
  if(n.aggregate!==undefined)check(['sum','max','min'].includes(n.aggregate)&&!n.fixedRows&&n.adjust==='none'&&(K.cash(n.t)||n.t==='number')&&str(n.description)&&n.description.length<=500);
  for(const rows of [n.fixedRows,n.examples])if(rows!==undefined)
   check(Array.isArray(rows)&&rows.length<=500&&rows.every(row=>Array.isArray(row)&&row.length===2&&row.every(str)))
 }
 check(d.version===4&&str(rule.name)&&str(rule.out)&&Array.isArray(rule.inputs));
 if(rule.savedLists!==undefined){
  check(Array.isArray(rule.savedLists));
  const ids=new Set([...rule.inputs,...K.features(rule).lists].map(i=>i.id));
  for(const i of rule.savedLists){
   check(i.k==='total'&&uid(i.id)&&!ids.has(i.id)&&Array.isArray(i.a)&&!i.a.length&&str(i.name)&&known(i.t)&&['none','apply','deduct'].includes(i.adjust));
   checkRows(i);ids.add(i.id)
  }
 }
 for(const i of rule.inputs)check(uid(i.id)&&str(i.name)&&known(i.t)&&(i.description===undefined||str(i.description)&&i.description.length<=500));
 K.walk(rule.root,n=>{
  if(n===null)return;
  check(str(n.k)&&(n.k==='ref'||Object.hasOwn(K.labels,n.k))&&Array.isArray(n.a)&&n.a.length===K.arity(n.k));
  if(['ref','days','total'].includes(n.k))check(uid(n.id));
  if(['total','fixed','empty'].includes(n.k))check(known(n.t));
  if(n.k==='fixed')check(str(n.v));
  if(n.k==='halfUp')check((n.basis===undefined||['ask','percent','rate'].includes(n.basis))&&str(n.scale)&&/^(?:[0-9]|1[0-8])$/.test(n.scale));
  if(n.k==='fx')check(K.cash(n.from)&&K.cash(n.to));
  if(n.k==='days')check(Array.isArray(n.holidays)&&n.holidays.every(v=>str(v)&&/^\d{4}-\d{2}-\d{2}$/.test(v)));
  if(n.k==='total')checkRows(n);
  if(n.k==='total')check((n.t==='number'||K.cash(n.t))&&str(n.name)&&['none','apply','deduct'].includes(n.adjust))
 });
 function facts(v,w,k){
  check(str(w)&&['value','zero','absent'].includes(k)&&v&&typeof v==='object'&&!Array.isArray(v));
  for(const [id,value] of Object.entries(v))check(uid(id)&&(str(value)||Array.isArray(value)&&value.length&&value.length<=500&&value.every(row=>Array.isArray(row)&&row.length===2&&row.every(str))))
 }
 facts(d.values,d.expected,d.expectation);
 const shape=v=>{
  for(const i of rule.inputs)check(v[i.id]===undefined||str(v[i.id]));
  for(const i of K.features(rule).lists)check(v[i.id]===undefined||Array.isArray(v[i.id]))
 };
 shape(d.values);
 check(Array.isArray(d.cases)&&d.cases.length<=20);
 for(const x of d.cases){check(str(x.title)&&str(x.key));facts(x.facts,x.want,x.kind);if(x.key===signature(rule))shape(x.facts)}
 K.inspect(rule);K.features(rule);check(!Placement.precision(rule.root))
}
function invalidate(){active=null;outcome=null;if(batch){batch=null;results.clear()}}
function showTest(animate=false){
 const form=$('#testForm');
 if(!form)return;
 const run=form.querySelector('button[type=submit]');
 suite();run.disabled=!!active||!!batch;
 run.textContent=active?'Testing…':batch?'Testing examples…':'Run test';
 const result=$('#result'),code=$('#source');
 const live=$('#testStatus');
 live.textContent=batch?'Testing examples.':'';
 form.setAttribute('aria-busy',String(!!active||!!batch));
 code.replaceChildren();result.replaceChildren();result.className='';
 if(active){
  result.className='testing';
  result.textContent=active.phase||'Preparing test…'
 }else if(outcome?.error){
  result.className='failed';
  result.innerHTML='<b>Test incomplete</b><p>'+e(outcome.error)+'</p>';
  if(outcome.detail)code.innerHTML='<details><summary>Technical details</summary><pre>'+e(outcome.detail)+'</pre></details>'
 }else if(outcome?.refusal){
  result.innerHTML='<b>Expected refusal confirmed</b><p>The divisor was zero. No amount was calculated.</p>'
 }else if(outcome){
  const {value,passed,predicted,review}=outcome;
  result.className='summary'+(passed===false?' warn':'');
  const comparison=passed===false?'Expected '+e(predicted):passed===true?'✓ Matches expected result':'';
  result.innerHTML='<div><h3>'+e(s.out||'Result')+'</h3><strong>'+e(value)+'</strong></div>'+(comparison?'<span>'+comparison+'</span>':'');
  if(!predicted)code.innerHTML='<div class="row resultReview"><strong>Was this the result you expected?</strong>'+
   ['Yes','No'].map(t=>'<button type="button" data-act="reviewResult" aria-pressed="'+(review===t)+'">'+t+'</button>').join('')+'</div>'+
   (review==='No'?'<small>Enter the result you expected above and run again, or edit the rule.</small>':'')
 }
 visual(active?null:outcome,animate)
}
async function evaluate(job,current){
 const {rule,facts,want,kind}=job;
 function phase(text){
  if(!current()||active!==job)return;
  job.phase=text;
  const card=$('#result.testing');
  if(card)card.textContent=text
 }
 let tracing=false;
 try{
  const q=await K.run(rule,facts,want,()=>phase('Running test…'),false,kind);
  if(!current())return;
  let steps;
  if(!q.refusal){
   tracing=true;
   phase('Checking the calculation…');
   steps=await K.trace(rule,facts,q);
   if(!current())return;
   tracing=false
  }
  const info=K.inspect(rule);
  const predicted=kind==='absent'?'No result':kind==='zero'?'Division by zero blocked':want.trim()?K.display(info.out,want):'';
  const mapping=rule.inputs.filter(i=>info.used.has(i.id)).map(i=>'i_'+i.id.replaceAll('-','')+' = '+i.name).join('\n');
  return {...q,steps,predicted,mapping};
 }catch(err){
  if(!current())return;
  const offline=err instanceof TypeError||err instanceof SyntaxError;
  const message=tracing?'Friel could not confirm how the rule reached its result.':offline?'Friel could not finish the test. Check that Friel Community is running, then run the test again.':err.message.replace(/:\s*$/,'');
  return {error:message,detail:tracing||offline?err.message:err.detail}
 }
}
async function execute(job){
 if(active!==job)return;
 try{
  const q=await evaluate(job,()=>active===job);
  if(active!==job)return;
  outcome=q;
  if(!q.error){
   const {rule,facts,want,kind}=job;
  examples.unshift({key:JSON.stringify(rule),values:facts,expected:want,expectation:kind,value:q.value+(q.passed===false?' · Different from expected':''),time:new Date().toLocaleTimeString()});
  examples=examples.slice(0,20);save()
  }
 }finally{
  if(active===job){
   active=null;
   if($('#testForm')){
    showTest(true);
    $('#recent').innerHTML=recent();
   }
  }
 }
}

function targetText(data){return Object.values(data?.steps||{}).some(step=>step.value.startsWith('“')&&step.value.includes('·'))}
function visual(data,animate=false){
 const target=$('#flow');if(!target)return;
 const steps=data?.steps,count=steps?Object.keys(steps).length:0;
 const delay=seq=>Math.round((seq-1)*Math.min(310,4300/(count||1)));
 const tint=(seq,css='lit')=>seq?' '+css:'';
 const timing=seq=>seq?' style="--wait:'+delay(seq)+'ms"':'';
 const caption=(n,p)=>{
  if(n.k==='fixed'||n.k==='empty'||n.k==='total'||n.k==='fx'||dateComparison(n))return e(label(n));
  if(n.k==='ref')return e(name(n.id));
  if(n.k==='if')return 'If / then / otherwise';
  if(n.k==='days')return 'plus'+(n.holidays.length?' (also exclude '+e(n.holidays.join(', '))+')':' (weekends excluded)');
  if(n.k==='halfUp')return e(roundLabel(n));
  return e(K.sign[n.k]?.length===1?K.sign[n.k]:K.labels[n.k])
 };
 function block(n,p){
  const step=steps?.[p];
  const result=step&&p?'<strong class="readout'+tint(step.seq)+'"'+timing(step.seq)+'>'+e(step.value)+'</strong>':'';
  if(n.k==='total'){
   const rows=step?.rows;
   const detail=rows?'<details '+(rows.length<=4?'open':'')+'><summary>Amounts by row</summary><ol>'+rows.map(v=>'<li>'+e(v)+'</li>').join('')+'</ol></details>':'';
   return '<div class="breakdown"><div class="flowCalc'+tint(step?.seq)+'"'+timing(step?.seq)+'>'+words(n)+result+'</div>'+detail+'</div>'
  }
  if(!n.a.length)return '<span class="flowChip'+tint(step?.seq)+'"'+timing(step?.seq)+'>'+caption(n,p)+(n.k==='ref'&&(step||values[n.id])?'<b class="sampleValue">Sample · '+e(step?step.value:K.display(s.inputs.find(i=>i.id===n.id).t,values[n.id]))+'</b>':'')+'</span>';
  if(n.k==='if'){
   const selected=steps?.[p+'0'];
   return '<div class="flowIf">'+n.a.map((v,i)=>{
    const skip=i&&selected&&i!==(selected.raw?1:2);
    const cue=i?selected?.seq:0;
    return '<div class="pathRow'+(skip?' skipped':cue?tint(cue,'chosen'):'')+'"'+timing(cue)+'><b>'+['If','Then','Otherwise'][i]+'</b><div>'+(skip?'<span class="muted">Skipped · '+(v.k==='if'?'Nested decision':words(v))+'</span>':block(v,p+i))+'</div></div>'
   }).join('')+'</div>'
  }
  if(K.group(n))return '<div class="flowCalc'+tint(step?.seq)+'"'+timing(step?.seq)+'>'+words(n)+'<small>Calculated together, without rounding the fraction</small>'+result+'</div>';
  if(n.k==='halfUp')return '<div class="flowCalc'+tint(step?.seq)+'"'+timing(step?.seq)+'><span>'+caption(n,p)+' · '+words(n.a[0])+'</span>'+(step?.rounding?'<small>'+e(step.rounding)+'</small>':'')+result+'</div>';
  if(K.cmp.includes(n.k)&&n.a.every(v=>v&&['fixed','ref'].includes(v.k))){
   const sample=v=>v.k==='fixed'?caption(v):values[v.id]!==undefined&&values[v.id]!==''?e(K.display(s.inputs.find(i=>i.id===v.id).t,values[v.id])):null;
   const rendered=n.a.map(sample),separator=' '+caption(n,p)+' ';
   return '<div class="comparisonLines"><strong>'+n.a.map(v=>caption(v)).join(separator)+'</strong>'+
    (n.a.some(v=>v.k==='ref')&&!rendered.includes(null)?'<div>With your sample · '+rendered.join(separator)+'</div>':'')+result+'</div>'
  }
  const op='<span class="flowSign">'+caption(n,p)+'</span>';
  const parts=n.a.map((v,i)=>block(v,p+i));
  return '<div class="flowCalc">'+(parts.length===1?op+parts[0]:parts.join(op))+(step&&p?'<span class="equals">→</span>'+result:'')+'</div>'
 }
 const ready=!!steps;
 const decisions=[];
 if(ready)K.walk(s.root,(n,p)=>{
  if(n?.k==='if'&&steps[p+'0'])decisions.push('<li>'+words(n.a[0])+' <b>· '+(steps[p+'0'].raw?'Yes':'No')+'</b></li>')
 });
 const route=decisions.length>1?'<div class="route"><h3>Why this result?</h3><ol>'+decisions.join('')+'</ol></div>':'';

 $('#testForm').classList.toggle('confirmed',ready);
 target.className=animate?'animate':'';
 const expanded=target.querySelector('details')?.open;
 target.innerHTML=(ready?'<details'+(expanded?' open':'')+'><summary>How it worked</summary><div class="sides"><button class="quiet" type="button" data-act="again">↻ Replay</button></div>':'<h3>Rule</h3>')+
  route+'<div class="pathBody">'+block(s.root,'')+'</div>'+(ready?'<small>Green shows the values used.'+(decisions.length?' Grey marks skipped branches.':'')+(targetText(data)?' Dots mark extra spaces. A backslash marks a literal dot.':'')+'</small></details>':'')
}

function recent(){
  const rows=examples.map((q,i)=>({...q,i})).filter(q=>q.key===JSON.stringify(s));
  return rows.length?'<details><summary>Recent tests in this tab ('+rows.length+')</summary><p class="muted">These tests used this exact rule. Restore the inputs and rerun to check them again.</p>'+rows.map(q=>'<div class="sides recent"><span>'+e(q.time)+' · '+e(q.value)+'</span><button class="quiet" type="button" data-act="restore" data-i="'+q.i+'">Use inputs</button></div>').join('')+'</details>':''
 };
function render(){
 hideTip();
 clearTimeout(prepTimer);
 clearTimeout(timer);$('#notice').textContent='';
 const info=K.inspect(s),problem=issue(info);
 document.title=(s.name?s.name+' · ':'')+'Function Builder · Friel';
 $('#title').innerHTML=e(s.name||'Untitled function')+pencil;
 $('#title').setAttribute('aria-label',s.name?'Rename function '+s.name:'Name function');
 $('#undo').disabled=!undo.length;$('#redo').disabled=!redo.length;
 document.querySelectorAll('nav button').forEach(b=>b.setAttribute('aria-pressed',b.dataset.act===mode));
 const output=e(s.out||'Result');
 if(mode==='build'){
  page.innerHTML='<section class="sheet builder"><div class="nameRow"><label for="functionName">Function name</label><input maxlength="72" placeholder="e.g. Credit Support Amount" id="functionName" value="'+e(s.name)+'"></div>'+
   '<div class="area"><div class="sides"><div class="row"><h2>Rule</h2>'+kindMenu()+'</div><div class="row"><button class="quiet" data-act="examples">Try an example</button><button class="quiet" data-act="guide">Guide</button>'+(s.root?'<button class="quiet" data-act="clearRule">Clear rule</button>':'')+'</div></div>'+
   '<div class="canvas">'+(s.root?draw(s.root):'<p>Choose a rule to start.</p>')+'</div>'+
   (s.root&&!info.holes.length?'<button class="quiet" data-act="extend">＋ Apply an operation to the whole result</button>':'')+
   '<div class="feedback" role="status">'+(s.root?e(problem):'')+'</div></div>'+
   '<div class="nameRow"><label for="outputName">Output</label><input maxlength="72" placeholder="Name the result" id="outputName" value="'+e(s.out)+'"><small>'+(info.out==='boolean'?'Yes / No':e(K.types[info.out]||'Choose a result'))+'</small><label for="outputDescription">Description <small>(optional)</small></label><input id="outputDescription" maxlength="500" placeholder="What does this result mean?" value="'+e(s.outputDescription||'')+'"></div>'+toolbox()+'</section>';
  const sheet=page.querySelector('.builder');
  sheet.insertBefore(sheet.querySelector('aside'),sheet.querySelector('.area'));
  names();return
 }
 const back='<button class="quiet" data-act="build">← Edit rule</button>';
 if(mode==='read'){
  if(!problem&&!active&&!batch&&!outcome){
   const rule=structuredClone(s),current=()=>mode==='read'&&!active&&!batch&&JSON.stringify(s)===JSON.stringify(rule);
   prepTimer=setTimeout(()=>K.prepare(rule,current).catch(()=>{}),300)
  }
  page.innerHTML='<section class="sheet full"><div class="sides"><h2>'+output+'</h2>'+back+'</div><div class="rule">'+words(s.root)+'</div><p class="feedback">'+e(problem)+'</p></section>';return
 }
 const inputs=s.inputs.filter(i=>info.used.has(i.id)),spec=K.features(s);
 const list=n=>{
  const optional=spec.optional.has(n.id),entries=values[n.id]??=[['','']];
  return '<section class="portfolio" data-list="'+n.id+'"><div class="sides"><h3>'+e(n.name)+(optional?' · Only if used':'')+'</h3><small>'+(n.aggregate?operationName(n):{deduct:'Deduct each percentage',none:'Sum all values',apply:'Apply each percentage'}[n.adjust])+'</small></div>'+(n.description?'<small>'+e(n.description)+'</small>':'')+
   entries.map(([v,r],i)=>{
    const cell=(t,value,j)=>field(t,value,(optional?'':'required ')+'data-row="'+i+'" data-col="'+j+'" data-key="'+n.id+'" aria-label="Row '+(i+1)+' '+(j?'percentage':K.types[t])+'"');
    return '<div class="listRow"><span>'+(i+1)+'</span><label>'+K.types[n.t]+cell(n.t,v,0)+'</label>'+(n.adjust==='none'?'':'<label>Rate (%)'+cell('percent',r,1)+'</label>')+(entries.length===1?'':'<button type="button" class="quiet danger" data-act="deleteRow" data-id="'+n.id+'" data-i="'+i+'" aria-label="Remove row '+(i+1)+'">×</button>')+'</div>'
   }).join('')+(entries.length<500?'<button type="button" class="quiet" data-act="addRow" data-id="'+n.id+'">＋ Add value</button>':'')+'</section>'
 };
 const input=i=>{
  const conditional=spec.optional.has(i.id);
  const fx=spec.fx.find(n=>n.a[1]?.id===i.id);
  const days=spec.dates.find(n=>n.a[1]?.id===i.id);
  const unit=fx?fx.to+' per '+fx.from:days?'1 to 260 business days':i.t==='percent'?'Enter 0.25 for 0.25%':K.types[i.t];
  return '<label class="field">'+e(i.name)+(i.description?'<small>'+e(i.description)+'</small>':'')+'<small>'+e(unit)+(i.source?' · Sample for step '+Number(i.position)+' in this test only':'')+(conditional?' · Only if used':'')+'</small>'+field(i.t,values[i.id],(conditional?'':'required ')+'data-value="'+i.id+'"')+'</label>'
 };
 const expectationTypes=[['value','Compare a value'],...(spec.absent?[['absent','No result']]:[]),...(spec.divide?[['zero','Block division by zero']]:[])];
 const expect=(expectationTypes.length>1?'<label class="field">Expected outcome<select id="expect">'+expectationTypes.map(([key,title])=>'<option value="'+key+'" '+(expectation===key?'selected':'')+'>'+title+'</option>').join('')+'</select></label>':'')+
  (expectation==='value'?'<label class="field">Expected result (optional)<small>'+output+' · '+(info.out==='percent'?'Enter 0.25 for 0.25%':K.types[info.out])+'</small>'+field(info.out,expected,'id="want"')+'</label>':'');
 page.innerHTML='<section class="sheet full"><div class="sides"><h2>Test function</h2>'+back+'</div>'+(problem?'<p class="feedback">'+e(problem)+'</p>':'<form id="testForm"><div class="fields">'+inputs.map(input).join('')+'</div>'+spec.lists.map(list).join('')+'<div class="runbox"><div class="sides"><details class="prediction" '+(expected||expectation!=='value'||document.querySelector('.prediction')?.open?'open':'')+'><summary>Check an expected result</summary>'+expect+'</details><button class="primary" type="submit">Run test</button></div><div role="status" id="result"></div><div id="source"></div><div id="flow"></div></div></form><span class="sr-only" id="testStatus" role="status"></span><details class="savedExamples"><summary>Saved test examples</summary><section id="suite" aria-live="polite"></section></details><div id="recent">'+recent()+'</div>')+'</section>';
 const form=$('#testForm');if(!form)return;showTest();
 // Allow a quick look at Test without starting work on every tab change.
 // If preparation is unavailable, Run test still requires the full compiler.
 if(!active&&!batch&&!outcome)prepTimer=setTimeout(()=>{
  const current=()=>form.isConnected&&!active&&!batch&&!outcome;
  if(current())K.prepare(structuredClone(s),current).catch(()=>{})
 },180);
 form.oninput=ev=>{
  const el=ev.target,{key,row,col,value}=el.dataset;
  invalidate();
  if(el.id==='expect'){expectation=el.value;save();render();$('#expect').focus();return}
  if(el.id==='want')expected=el.value;
  else if(key)values[key][row][col]=el.value;
  else if(value)values[value]=el.value;
  save();showTest()
 };
 form.onsubmit=ev=>{
  ev.preventDefault();if(active||batch)return;
  clearTimeout(prepTimer);outcome=null;
  const job=active={rule:structuredClone(s),facts:capture(),want:expected,kind:expectation};
  showTest();
  // Only explicit Run actions enter this queue. Superseded work is discarded.
  serial=serial.then(()=>execute(job),()=>execute(job))
 }
}

function dialog(title,html,fn){
 pop.classList.remove('near-value');pop.style.removeProperty('left');pop.style.removeProperty('top');
 hideTip();
 if(!pop.open){
  const origin=document.activeElement;
  pop.onclose=()=>{if(!pop.open&&origin?.isConnected)origin.focus({preventScroll:true})}
 }
 pop.innerHTML='<div class="sides"><h2 id="dialog-title">'+e(title)+'</h2><button class="icon" aria-label="Close" data-act="close">×</button></div>'+(fn?'<form>'+html+'<p role="alert" class="error"></p></form>':html);
 const type=pop.querySelector('select[name=t]');if(type)K.typePicker(type);
 if(pop.querySelector('#operand-position'))pop.setAttribute('aria-describedby','operand-position');
 else pop.removeAttribute('aria-describedby');
 submit=fn;FrielDialogs.open(pop);
 pop.querySelectorAll('.sources details').forEach(d=>d.ontoggle=()=>{if(d.open&&d.querySelector('input'))d.querySelector('input').focus()});pop.scrollTop=0;

}
pop.onsubmit=event=>{event.preventDefault();try{submit(new FormData(event.target))}catch(err){pop.querySelector('.error').textContent=err.message}};
const actions=(title,extra='',danger=false)=>'<div class="formActions">'+extra+'<button type="button" class="quiet" data-act="close">Cancel</button><button class="primary'+(danger?' fd-remove':'')+'" type="submit">'+title+'</button></div>';
const textField=(l,v)=>'<label class="field">'+l+'<input name="name" required maxlength="72" value="'+e(v)+'" autocomplete="off"></label>';
const types=(t,choices=Object.keys(K.types))=>'<label class="field">Type<select name="t">'+Object.entries(K.types).filter(([key])=>choices.includes(key)).map(([a,b])=>'<option '+(a===t?'selected':'')+' value="'+a+'">'+b+'</option>').join('')+'</select></label>';
function valid(v){v=v.trim();if(!v)throw Error('Enter a name.');return v}
// A Yes/No input fills a blank predicate directly. Leave comparisons with
// a selected operator or a second operand intact.
function valuePath(path,type){
 if(type!=='boolean'||!path?.endsWith('0'))return path;
 const parent=path.slice(0,-1),node=K.at(s,parent);
 return predicateSlot(parent)&&node?.k==='eq'&&!node.a[0]&&!node.a[1]?parent:path
}
function descriptionField(i){
 return '<details class="fd-description" '+(i?.description?'open':'')+'><summary>'+(i?.description?'Description':'Add a description')+'</summary><label class="field">What does this value represent?<textarea name="description" rows="2" maxlength="500" placeholder="Describe the value in your own words">'+e(i?.description)+'</textarea></label></details>'
}
function blankRule(){return !s.root||JSON.stringify(s.root)===JSON.stringify(decisionRoot())}
function combine(id,path,replaceRule=false){
 const n=storedLists().find(x=>x.id===id);
 if(!n)return;
 if(!replaceRule)K.walk(s.root,(x,p)=>{if(x?.id===id)path=p});
 if(path===undefined&&!blankRule()&&!replaceRule)return message('Choose an empty value in the rule, then use a defined input.');
 const root=path===undefined;
 dialog('Choose a calculation','<p>'+e(n.name)+' · '+e(K.types[n.t])+'</p><div class="list">'+
  [['sum','Sum','Add all the values.'],['min','Minimum','Use the lowest value.'],['max','Maximum','Use the highest value.']].map(([key,title,help])=>
   '<button data-act="combine" data-k="'+key+'">'+title+'<small>'+help+'</small></button>').join('')+'</div><p class="error" role="alert"></p>');
 for(const b of pop.querySelectorAll('[data-act=combine]'))b.onclick=ev=>{
  ev.stopPropagation();
  const node={...n,aggregate:b.dataset.k};
  const opt=root?{ok:true,root:node}:fits().replace(path,node);
  if(!opt.ok){pop.querySelector('.error').textContent=opt.reason;return}
  change(()=>{
   s.savedLists=(s.savedLists||[]).filter(i=>i.id!==id);
   s.root=opt.root
  })
 }
}
function inputForm(id,path,multi=null){
 const i=multi||s.inputs.find(x=>x.id===id);
 const choices=multi?Object.keys(K.types).filter(t=>K.cash(t)||t==='number'):i?Object.keys(K.types).filter(t=>{
  const draft={...s,inputs:s.inputs.map(x=>x.id===id?{...x,t}:x)};
  return Placement.check(draft).possibilities(draft.root).length
 }):path!==undefined?fits().allowed(path):Object.keys(K.types);
 const quantity='<fieldset class="quantity"><legend>How many values will you supply?</legend><label><input type="radio" name="quantity" value="one" '+(multi?'':'checked')+'>One value</label><label><input type="radio" name="quantity" value="many" '+(multi?'checked':'')+'>Multiple values</label></fieldset>';
 dialog(i?'Edit input':'Variable value',textField('Input name',i?.name)+types(i?.t,choices)+quantity+descriptionField(i)+actions(i?'Save changes':'Add input',multi?'<button type="button" class="quiet danger" data-act="removeMany" data-id="'+id+'">Remove</button>':i?'<button type="button" data-id="'+id+'" class="danger quiet" data-act="removeInput">Remove</button>':''),fd=>{
  const t=fd.get('t'),n=valid(fd.get('name'));
  if(!choices.includes(t))throw Error('This type does not fit the rule.');
  if([...s.inputs,...K.features(s).lists,...(s.savedLists||[])].some(x=>x.id!==id&&x.name.toLowerCase()===n.toLowerCase()))throw Error('That name is already in use.');
  const a={id:id||K.id(),name:n,t,description:fd.get('description').trim()};
  if(multi||fd.get('quantity')==='many'){
   const multiple=fd.get('quantity')==='many';
   if(multiple&&!(K.cash(t)||t==='number'))throw Error('Choose Amount or Number for multiple values.');
   const item={...a,k:'total',a:[],adjust:'none',aggregate:multi?.aggregate||'sum'};
   const uses=[];
   K.walk(s.root,(x,p)=>{if(x?.id===a.id)uses.push(p)});
   if(uses.length>1)throw Error('This input is used in several places. Keep one use before converting it to multiple values.');
   const use=uses[0];
   const next=structuredClone(s);
   next.savedLists=(next.savedLists||[]).filter(x=>x.id!==a.id);
   next.inputs=next.inputs.filter(x=>x.id!==a.id);
   if(!multiple)next.inputs.push(a);
   if(use!==undefined){
    const option=Placement.check(next).replace(use,multiple?item:{k:'ref',id:a.id,a:[]});
    if(!option.ok)throw Error(option.reason);
    next.root=option.root
   }else if(multiple)next.savedLists.push(item);
   change(()=>{s=next;if(i&&(!multi||!multiple||multi.t!==t))delete values[a.id]},{withSamples:true});
   if(!multi&&(use!==undefined||path!==undefined||blankRule()))combine(a.id,use??path);
   return
  }
  const position=valuePath(path,t);
  const trial=structuredClone(s);
  if(i)Object.assign(trial.inputs.find(x=>x.id===id),a);else trial.inputs.push(a);
  if(position!==undefined)K.put(trial,position,{k:'ref',id:a.id,a:[]});
  const problem=K.capacity(trial);
  if(problem)throw Error(problem);
  change(()=>{if(i){if(t!==i.t)delete values[id];Object.assign(i,a)}else s.inputs.push(a);
   if(position!==undefined)K.put(s,position,{k:'ref',id:a.id,a:[]})})
 })
 const quantityBox=pop.querySelector('.quantity');
 if(quantityBox){
  const field=pop.querySelector('[name=t]');
  const update=()=>{quantityBox.hidden=!(K.cash(field.value)||field.value==='number');quantityBox.disabled=quantityBox.hidden};
  field.addEventListener('change',update);update()
 }
}
function unitHelp(t){return t==='percent'?'% · Enter 0.25 for 0.25%.':K.cash(t)?'Amount in '+t:''}
function configure(p,k,editing=false){
 const old=K.at(s,p),result=fits().pick(p,k),id=editing?old.id:K.id();
 const place=n=>{
  const option=fits().replace(p,n);
  if(!option.ok)throw Error(option.reason);
  change(()=>{if(editing&&k==='total'&&(old.t!==n.t||old.adjust!==n.adjust))delete values[id];s.root=option.root})
 };
 if(k==='empty'){
  const choices=result.choices;
  const apply=t=>place({k,t,a:[]});
  if(choices.length===1)return apply(choices[0]);
  return dialog('No result','<p>Choose the type returned by the other branch. This branch will return nothing, even if zero is a valid value.</p>'+types(null,choices)+actions('Use no result'),fd=>apply(fd.get('t')))
 }
 if(k==='fx'){
  const a=editing?old.a:[old,null];
  const check=fits(),targets=check.allowed(p).filter(K.cash);
  const sources=check.possibilities(a[0]).filter(t=>K.cash(t)&&targets.some(x=>x!==t));
  const options=(codes,value)=>codes.map(c=>'<option'+(c===value?' selected':'')+'>'+c+'</option>').join('');
  dialog('Convert currency','<label class="field">From<select name="from">'+options(sources,old?.from||'GBP')+'</select></label><label class="field">To<select name="to"></select></label><p id="rateHelp"></p>'+actions('Use rate'),fd=>{
   place({k,from:fd.get('from'),to:fd.get('to'),a})
  });
  const {from,to}=pop.querySelector('form').elements;
  to.onchange=()=>$('#rateHelp').textContent='Use a positive rate in '+to.value+' per '+from.value+'.';
  from.onchange=()=>{to.innerHTML=options(targets.filter(t=>t!==from.value),to.value||old?.to||'USD');to.onchange()};
  from.onchange();return
 }
 if(k==='days'){
  return dialog('Add business days','<p>Count 1 to 260 weekdays after the start date. Saturdays and Sundays are excluded. Add any other dates the agreement excludes.</p><label class="field">Other excluded dates (optional)<textarea name="holidays" rows="3" placeholder="2027-01-01, 2027-12-27">'+e(old?.holidays?.join(', '))+'</textarea></label><small>Use YYYY-MM-DD, separated by commas. No holiday calendar is assumed.</small>'+actions('Use calendar'),fd=>{
   const holidays=[...new Set(fd.get('holidays').split(/[,\s]+/).filter(Boolean))].sort();
   for(const day of holidays)if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day)throw Error('Check the date '+day+'.');
   if(holidays.length>500)throw Error('Use up to 500 excluded dates.');
   place({k,id,holidays,a:editing?old.a:[old,null]})
  })
 }
 return listEditor(p,editing?old:null)
}
function fixedPlacement(check,p,{t,v}){
 const slot=check.pick(p,'fixed');
 if(!slot.ok)return slot;
 if(p.endsWith('1')&&K.at(s,p.slice(0,-1)).k==='days'){
  try{v=K.wholeDays(v)}catch(err){return {ok:false,reason:err.message}}
 }
 return check.replace(p,{k:'fixed',t,v,a:[]})
}
function fixedChoices(check,p){
 return fixedValues.map((item,i)=>fixedPlacement(check,p,item).ok?
  '<button type="button" data-act="useFixed" data-i="'+i+'" data-path="'+p+'">'+e(K.display(item.t,item.v))+'<small>Fixed value · '+e(K.types[item.t])+'</small></button>':'').join('')
}
function fixed(p){
 const sidebar=p===undefined,choices=sidebar?Object.keys(K.types):fits().allowed(p);
 const old=sidebar?null:K.at(s,p),n=old?.k==='fixed'?old:{t:choices[0],v:''};
 dialog('Fixed value',types(n.t,choices)+'<label class="field">Value<small id="unitHelp">'+unitHelp(n.t)+'</small><span id="fixed">'+field(n.t,n.v,'name="v" required')+'</span></label>'+actions(sidebar?'Add fixed value':'Use value'),fd=>{
  const t=fd.get('t'),v=fd.get('v');
  if(!choices.includes(t))throw Error('Choose a compatible type.');
  K.wire(t,v);
  if(sidebar){
   let i=fixedValues.findIndex(x=>x.t===t&&x.v===v);
   if(i<0)i=fixedValues.push({t,v})-1;
   pop.close();render();
   page.querySelector('[data-pick="literal:'+i+'"]').focus();
   return
  }
  const result=fixedPlacement(fits(),p,{t,v});
  if(!result.ok)throw Error(result.reason);
  change(()=>s.root=result.root)
 });
 const type=pop.querySelector('[name=t]');
 let priorType=type.value;
 type.onchange=()=>{
  const relabel=K.cash(priorType)&&K.cash(type.value);
  const value=relabel?$('#fixed [name=v]').value:'';
  $('#unitHelp').textContent=relabel&&value?'Currency changed. Check the amount. No conversion was applied.':unitHelp(type.value);
  $('#fixed').innerHTML=field(type.value,value,'name="v" required');
  priorType=type.value
 };
 $('#fixed').firstChild.focus()
}
function comparisons(p,choices){
 where=p;dialog('Compare values','<div class="list">'+choices.map(k=>'<button data-act="choose" data-k="'+k+'">'+e(K.sign[k])+' '+K.labels[k]+'</button>').join('')+'</div>')
}
function insert(p,k){
 if(k.startsWith('saved:')&&s.savedLists.find(x=>x.id===k.slice(6))?.aggregate)return combine(k.slice(6),p);
 if(k.startsWith('ref:'))p=valuePath(p,s.inputs.find(i=>i.id===k.slice(4))?.t);
 const result=fits().pick(p,k);
 if(!result.ok)return message(result.reason);
 if(['total','fx','days','empty'].includes(k))return configure(p,k);
 if(k==='fixed')return fixed(p);
 if(k==='compare')return comparisons(p,result.choices);
 if(['if','and','or','not'].includes(k)){
  const node=K.at({root:result.root},p);
  for(let i=0;i<(k==='if'?1:node.a.length);i++)if(!node.a[i])node.a[i]=K.fresh('eq');
  const checked=fits().replace(p,node);
  if(!checked.ok)return message(checked.reason)
 }
 change(()=>{s.root=result.root;if(k.startsWith('saved:')){
   const n=K.at(s,p);if(n.examples?.length&&!values[n.id])values[n.id]=structuredClone(n.examples);
   s.savedLists=s.savedLists.filter(n=>n.id!==k.slice(6))
  }});
 const el=page.querySelector('[data-drop="'+p+'"]');el?.scrollIntoView({block:'nearest'})
}
function replaceValue(p,anchor){
 where=p;
 const current=K.at(s,p),check=fits(),allowed=check.allowed(p);
 const row=(item,attributes,ok,active=false)=>'<button '+attributes+(ok?'':' disabled')+(active?' aria-current="true"':'')+'>'+e(item.name)+(active?' ✓':'')+'<small>'+e(K.types[item.t])+(item.position?' · Step '+item.position:'')+(ok?'':' · Incompatible with this value')+'</small></button>';
 const local=s.inputs.map(i=>row(i,'data-act="choose" data-k="ref:'+i.id+'"',check.pick(p,'ref:'+i.id).ok,current.id===i.id)).join('');
 const earlier=(studio?.previous||[]).map((i,j)=>s.inputs.some(x=>x.source?.occurrenceId===i.source.occurrenceId)?'':row(i,'data-act="useEarlier" data-i="'+j+'" data-path="'+p+'"',allowed.includes(i.t))).join('');
 const actions=(check.pick(p,'fixed').ok?'<button data-act="choose" data-k="fixed">Enter a fixed value</button>':'')+
 '<button data-act="moreValues" data-path="'+p+'">Create a calculation</button>'+
 (check.pick(p,'input').ok?'<button class="quiet" data-act="choose" data-k="input">Add new input</button>':'');
 const at=anchor.getBoundingClientRect();
 dialog('Replace value',positionHint(p)+'<div class="list">'+local+earlier+fixedChoices(check,p)+actions+'<button class="quiet" data-act="editValue" data-path="'+p+'">More options</button></div>');
 if(innerWidth>=900){
  pop.classList.add('near-value');
  const w=pop.offsetWidth,h=pop.offsetHeight;
  pop.style.left=Math.max(12,Math.min(innerWidth-w-12,at.right+w+24<innerWidth?at.right+10:at.left-w-10))+'px';
  pop.style.top=Math.max(12,Math.min(innerHeight-h-12,at.top-20))+'px';
 }
}
function options(p,extend=false){
 where=p;
 const list=(extend?[]:s.inputs.map(i=>['ref:'+i.id,i.name+' · '+K.types[i.t]]).concat((s.savedLists||[]).map(i=>['saved:'+i.id,i.name+' · Multiple values']),[['fixed','Fixed value'],['input','＋ Variable value']]));
 const check=fits();
 const group=(title,items)=>{
  const itemsHere=items.filter(([k])=>check.pick(p,k).ok);
  return itemsHere.length?'<div class="eyebrow">'+title+'</div><div class="take">'+itemsHere.map(([k,v])=>'<button data-act="choose" data-k="'+k+'">'+e(v)+'</button>').join('')+'</div>':''
 };
 const allowed=check.allowed(p),direct=!extend&&allowed.length===1&&K.numeric(allowed[0]);
 const defined=list.filter(([k])=>k.startsWith('ref:')&&check.pick(p,k).ok).map(([k,label])=>{
  const source=s.inputs.find(i=>i.id===k.slice(4));
  return [k,label+(source?.source?' · Step '+source.position+' · '+source.stepName:'')]
 });
 defined.push(...list.filter(([key])=>key.startsWith('saved:')&&check.pick(p,key).ok));
 const values=extend?'':'<div class="sources"><details '+(defined.length?'':'inert')+'><summary>Use a defined input</summary>'+(defined.length?group('Available inputs',defined):'<small>No compatible inputs yet</small>')+'</details>'+
  (check.pick(p,'input').ok?'<button data-act="choose" data-k="input">Create a variable value<small>Ask for a value when the function runs.</small></button>':'');
 const extras=group('Amounts and dates',['fx','days','total'].map(k=>[k,K.labels[k]]));
 const outcome=p&&K.at(s,p.slice(0,-1)).k==='if'&&!p.endsWith('0');
 const conditions=group(outcome?'Return Yes or No from a test':'Conditions',[['compare','Compare values'],['and','And'],['or','Or'],['not','Not']]);
 const math=group('Calculation',[...K.math,'halfUp'].map(k=>[k,K.labels[k]]));
 const decision=group('Decision',[['if','If / then / otherwise']]);
 const title=extend?'Add another operation':outcome?'Choose result':'Choose value';
 const position=extend?'':positionHint(p);
 const existing=!extend&&studio?studio.previous.map((x,j)=>{
  if(s.inputs.some(i=>i.source?.occurrenceId===x.source.occurrenceId)||!allowed.includes(x.t))return '';
  return '<button data-act="useEarlier" data-path="'+p+'" data-i="'+j+'">'+e(x.name)+'<small>Step '+x.position+' · '+e(K.types[x.t])+'</small></button>'
 }).join(''):'';
 const extra=math+conditions+decision+extras;
 const quick=direct?'<label class="quickLabel" for="quickValue">Fixed value · '+e(K.types[allowed[0]])+'</label><div class="quickUse">'+field(allowed[0],'','aria-label="Fixed value" id="quickValue"')+'<button data-act="quickUse" class="primary">Use</button></div><p role="alert" class="error"></p>':'';
 const fixedChoice=direct?'<details><summary>Enter a fixed value</summary>'+quick+'</details>':check.pick(p,'fixed').ok?'<button data-act="choose" data-k="fixed">Enter a fixed value<small>Use the same value every time.</small></button>':'';
 const answers=outcome&&!extend?booleanResults(p,check):'';
 dialog(title,position+(extend?extra:answers+values+fixedChoices(check,p)+fixedChoice+'</div>'+group('Other results',[['empty','No result']])+(existing?'<div class="eyebrow">From an earlier step</div><div class="list">'+existing+'</div>':'')+(extra?'<details><summary>More operations</summary>'+extra+'</details>':'')));
 if(quick)$('#quickValue').onkeydown=ev=>{if(ev.key==='Enter'){ev.preventDefault();pop.querySelector('[data-act=quickUse]').click()}}
}
function roundDialog(p){
 const n=K.at(s,p),rate=percentRound(n),displayed=n.basis==='percent'||n.basis==='ask';
 const basis=rate?'<label class="field">Round the<select name="basis"><option value="percent">Displayed percentage</option><option value="rate" '+(displayed?'':'selected')+'>Decimal rate</option></select></label>':'';
 dialog(rate?'Round a percentage':'Rounding',basis+
  '<label class="field">Decimal places<input type="number" min="0" max="18" step="1" name="places" required value="'+e(n.scale)+'"></label>'+
  (rate?'<p class="round-example" role="status"></p>':'')+
  '<p>Halfway values round away from zero.</p>'+actions('Apply'),fd=>{
   const next={...n,scale:String(Number(fd.get('places')))};
   if(rate)next.basis=fd.get('basis');
   else next.basis='ask';
   const candidate=fits().replace(p,next);
   if(!candidate.ok)throw Error(candidate.reason);
   change(()=>s.root=candidate.root)
  });
 if(!rate)return;
 const form=pop.querySelector('form'),preview=pop.querySelector('.round-example');
 function update(){
  const visible=form.elements.basis.value==='percent',digits=form.elements.places;
  digits.max=visible?'16':'18';
  if(!digits.validity.valid){preview.textContent='Choose 0 to '+digits.max+' decimal places.';return}
  const sample=K.previewRate(Number(digits.value)+(visible?2:0));
  preview.textContent=visible?'Example · 5.555% becomes '+sample.percent:'Example · 5.555% is 0.05555. Rounded to '+sample.rate+', it becomes '+sample.percent
 }
 form.addEventListener('input',update);update()
}
function removeDecision(p){
 where=p;
 const n=K.at(s,p),check=fits();
 const keep=n.a.map((v,i)=>i&&v&&check.replace(p,v).ok?
  '<button data-act="keep" data-i="'+i+'">Keep '+(i===1?'Then':'Otherwise')+'<small>'+e(caption(v))+'</small></button>':'').join('');
 dialog('Remove nested decision?', '<p>Only this If block will change. '+(keep?'Keep one result in its place or leave the space empty.':'The space will be left empty.')+'</p>'+
  '<div class="list">'+keep+'<button class="danger" data-act="clear">Remove entire block</button><button data-act="close">Cancel</button></div>')
}
function editNode(p){
 where=p;const n=K.at(s,p);
 if(n.basis==='ask'&&percentRound(n))return roundDialog(p);
 const check=fits();
 const alternatives=K.math.includes(n.k)?K.math:K.cmp.includes(n.k)?K.cmp:K.logic.includes(n.k)?K.logic:[];
 const btn=(a,l,attr='')=>'<button data-act="'+a+'" '+attr+'>'+e(l)+'</button>';
 dialog(label(n), (alternatives.length?'<div class="take">'+alternatives.filter(k=>k!==n.k&&check.replace(p,{...n,k}).ok).map(k=>btn('switch',K.labels[k],'data-k="'+k+'"')).join('')+'</div>':'')+
 '<div class="list">'+(['days','fx','total'].includes(n.k)?btn('custom',({days:'Edit calendar',fx:'Edit currencies',total:n.aggregate?'Edit input':'Edit values'})[n.k]):'')+(n.k==='fixed'?btn('fixed','Edit value'):'')+(n.k==='halfUp'?btn('scale',percentRound(n)?'Change rounding':'Change decimal places'):'')+
 (n.a.length?'':btn('replace','Choose a different value'))+(check.pick(p,'if').ok?btn('wrap','Add another operation'):'')+
 n.a.map((v,i)=>v&&check.replace(p,v).ok?btn('keep','Keep only '+(n.k==='if'?['If','Then','Otherwise'][i]+' · ':'')+brief(v),'data-i="'+i+'"'):'').join('')+
 btn('clear',n.k==='if'?'Remove this decision':n.a.length?(K.logic.includes(n.k)||K.cmp.includes(n.k)||n.k==='not'?'Remove condition':'Remove calculation'):'Remove block','class="danger"')+'</div>')
}
function comparison(p,id,k){
 return fits().replace(p,{k,a:[{k:'ref',id,a:[]},null]})
}
function compareChoices(p,id){return K.cmp.filter(k=>comparison(p,id,k).ok)}
function compareInput(p,id){
 const choices=compareChoices(p,id),date=s.inputs.find(i=>i.id===id)?.t==='date';
 if(!choices.length)return message('Choose a comparison that fits here.');
 where=p;
 dialog('Compare '+name(id),'<div class="list">'+choices.map(k=>'<button data-act="useComparison" data-id="'+id+'" data-k="'+k+'">'+e(K.sign[k])+' '+e(date?dateWords[k]:K.labels[k])+'</button>').join('')+'</div>')
}
function apply(result){
 if(!result.ok)return message(result.reason);
 change(()=>s.root=result.root)
}
function joinRule(p,k,inner){
 const check=fits(),base=check.pick(p,k);
 if(!base.ok||!inner)return base;
 return check.replace(p,{k,a:[K.at(s,p),K.fresh(inner)]})
}
function joinChoices(p){
 where=p;
 const entries=[['and','','And','Both conditions must be true.'],['or','','Or','At least one condition must be true.'],['and','or','And (A or B)','Also require either of two conditions.'],['or','and','Or (A and B)','Alternatively, require both conditions.']];
 dialog('Add condition','<p>'+e(caption(K.at(s,p)))+'</p><div class="list">'+entries.filter(([k,inner])=>joinRule(p,k,inner).ok).map(([k,inner,title,hint])=>'<button data-act="link" data-k="'+k+'" data-inner="'+inner+'">'+title+'<small>'+hint+'</small></button>').join('')+'</div>')
}
function select(k){
 if(k==='fixed')return fixed();
 if(k.startsWith('literal:'))return message('Drag this value to a space in the rule, or click a space and choose it.');
 const next=K.inspect(s).holes[0];
 if(next!==undefined&&predicateSlot(next)&&k.startsWith('ref:')&&!fits().pick(next,k).ok){
  const id=k.slice(4);
  if(compareChoices(next,id).length)return compareInput(next,id)
 }
 // Clicking a connective after a completed condition must not turn the
 // next blank result into a boolean. Direct drops and slot choices keep
 // their explicit destination, including intentional Yes / No outcomes.
 const parent=next&&K.at(s,next.slice(0,-1));
 const result=parent?.k==='if'&&!next.endsWith('0');
 if((result||next===undefined)&&[...K.logic,'not','compare'].includes(k)){
  const targets=[];
  K.walk(s.root,(v,p)=>{
   if(v?.k!=='if'||!v.a[0]||K.inspect({...s,root:v.a[0]}).holes.length)return;
   if(fits().pick(p+'0',k).ok)targets.push([p+'0','If '+brief(v.a[0])])
  });
  if(targets.length){
   if(result&&fits().pick(next,k).ok)targets.push([next,'Return Yes / No in '+(next.endsWith('1')?'Then':'Otherwise')]);
   if(next===undefined&&fits().pick('',k).ok)targets.push(['','Use the whole result']);
   if(targets.length===1&&K.logic.includes(k))return insert(targets[0][0],k);
   return dialog('Where should this go?','<div class="list">'+targets.map(([p,v])=>'<button data-act="operator" data-path="'+p+'" data-k="'+k+'">'+e(v)+'</button>').join('')+'</div>')
  }
 }
 if(next===undefined&&(k.startsWith('ref:')||k.startsWith('saved:')))return message('Choose the value you want to replace in your rule.');
 insert(next??'',k)
}
function fromChoice(openNext,back){
 const current=pop.querySelector('#dialog-title');
 openNext();
 if(pop.open&&!current?.isConnected)FrielDialogs.back(pop,back);
}
function click(b){
 const {act,id,k,from,drop,pick,i}=b.dataset;
 if(pick)return select(pick);
 if(['read','build','test'].includes(act)){
  mode=act;render();save();$('.top').scrollIntoView({block:'nearest'});
  if(act==='test')$('#testForm input, #testForm select')?.focus({preventScroll:true});
  return
 }
 switch(act){
 case 'useFixed':return apply(fixedPlacement(fits(),b.dataset.path,fixedValues[i]));
 case 'quickUse':{
  const t=fits().allowed(where)[0],v=$('#quickValue').value;
  try{
   K.wire(t,v);if(where.endsWith('1')&&K.at(s,where.slice(0,-1)).k==='days')K.wholeDays(v);
   return apply(fits().replace(where,{k:'fixed',t,v,a:[]}))
  }catch(err){pop.querySelector('.error').textContent=err.message;return}
 }
 case 'insertEarlier':{
  const slot=K.inspect(s).holes[0];
  if(slot===undefined)return message('Select a value in the rule to replace it.');
  b.dataset.path=slot;
 }
 case 'useEarlier':{
  const input={...structuredClone(studio.previous[i]),id:K.id()},p=valuePath(b.dataset.path,studio.previous[i].t);
  if(usedName(input.name))return localName(input,false,p);
  const result=Placement.check({...s,inputs:[...s.inputs,input]}).replace(p,{k:'ref',id:input.id,a:[]});
  if(!result.ok)return message(result.reason);
  return change(()=>{s.inputs.push(input);s.root=result.root})
 }
 case 'review':return review();
 case 'previous':return fromChoice(previousResults,addInput);
 case 'connect':return connect(i);
 case 'newInput':return fromChoice(()=>inputForm(),addInput);
 case 'fixedInput':return fromChoice(()=>fixed(),addInput);
 case 'saveCopy':return saveCopy();

 case 'saveCase':return saveCase();
 case 'runCases':return runCases();
 case 'stopCases':invalidate();showTest();return message('Stopped. Run all to check the examples again.');
 case 'removeCase':results.delete(cases[i]);cases.splice(Number(i),1);save();suite();return;
 case 'loadCase':{
  const x=cases[i];if(!x||x.key!==signature(s))return;
  invalidate();values=structuredClone(x.facts);expected=x.want;expectation=x.kind;outcome=results.get(x)||null;
  save();render();window.scrollTo(0,0);return
 }
 case 'useMany':return combine(id);
 case 'editMany':return inputForm(id,undefined,storedLists().find(x=>x.id===id));
 case 'removeMany':return dialog('Remove input?','<p>This also removes its calculation from the rule.</p>'+actions('Remove input','',true),()=>change(()=>{
  s.savedLists=(s.savedLists||[]).filter(i=>i.id!==id);
  K.walk(s.root,(x,p)=>{if(x?.id===id)K.put(s,p,null)});
  delete values[id]
 },{removeId:id,withSamples:true}));
 case 'editList':return listEditor(undefined,s.savedLists.find(x=>x.id===id));
 case 'removeList':return change(()=>s.savedLists=s.savedLists.filter(x=>x.id!==id));
 case 'example':return useExample(id);
 case 'examples':return showExamples();
 case 'saveExit':return saveCopy(true);
 case 'calculate':{
  if(k==='total'||k==='fx'||k==='days'){
   const original=s.root,available=storedLists();s.root=null;
   try{
    const saved=available.filter(x=>(x.t==='number'||K.cash(x.t))&&(!x.fixedRows||x.fixedRows.length));
    if(k==='total'&&saved.length)return dialog('Sum','<div class="list">'+saved.map(x=>'<button data-act="useSaved" data-id="'+x.id+'">'+e(x.name)+'<small>'+e(K.types[x.t])+'</small></button>').join('')+'<button data-act="freshList">Enter other values</button></div>');
    return configure('',k)
   }finally{s.root=original}
  }
  return change(()=>s.root=k==='halfUp'?{...K.fresh(k),basis:'ask'}:K.fresh(k))
 }
 case 'freshList':return listEditor('',null);
 case 'useSaved':{
  const input=storedLists().find(x=>x.id===id);
  if(input.aggregate)return combine(id,undefined,true);
  return listEditor('',input)
 }
 case 'absent':return insert(b.dataset.path,'empty');
 case 'guide':return advice();
 case 'restore':{
  const q=examples[Number(i)];if(!q||q.key!==JSON.stringify(s))return;
  values=structuredClone(q.values);expected=q.expected;expectation=q.expectation;invalidate();save();render();return
 }
 case 'addRow':case 'deleteRow':{
  if(act==='addRow')values[id].push(['','']);else values[id].splice(Number(i),1);
  invalidate();save();render();
  page.querySelectorAll('[data-list="'+id+'"] input')[act==='addRow'?(values[id].length-1)*(page.querySelectorAll('[data-list="'+id+'"] input').length/values[id].length):0]?.focus();
  return
 }
 case 'custom':if(K.at(s,where).aggregate)return inputForm(K.at(s,where).id,undefined,K.at(s,where));return configure(where,K.at(s,where).k,true);
 case 'clearRule':{
  undo.push(snapshot());if(undo.length>100)undo.shift();redo=[];
  s.savedLists=storedLists();
  s.root=null;refresh();message('Rule cleared. Your inputs are still here. Use Undo to restore the rule.');return
 }
 case 'new':if(!s.root&&!s.inputs.length&&!s.name&&!s.out&&!cases.length&&!examples.length&&!s.savedLists?.length)return message('This function is already blank.');
  return dialog('Start a blank function?',
   '<div class="resetSummary"><p>This clears the current function’s name, inputs, rule, output and test examples.</p>'+
   '<p><strong>Saved drafts stay in Library → Functions.</strong><br>Use Undo in this tab to restore your work.</p></div>'+
   '<div class="formActions resetActions"><button type="button" data-act="close" autofocus>Cancel</button><button type="submit">Clear function</button></div>',()=>{
   undo.push(snapshot());if(undo.length>100)undo.shift();redo=[];s=K.blank();s.root=decisionRoot();fixedValues.length=0;cases=[];values={};examples=[];more=false;pop.close();refresh()
  });
 case 'undo':return historyStep(undo,redo);
 case 'redo':return historyStep(redo,undo);
 case 'reviewResult':{
  if(!outcome)return;
  outcome.review=b.textContent;
  const open=$('#flow details')?.open;
  showTest();
  if(open&&$('#flow details'))$('#flow details').open=true;
  if(outcome.review==='No'){
   $('.prediction').open=true;
   ($('#want')||$('#expect'))?.focus()
  }else $('#source [aria-pressed=true]')?.focus();
  return
 }
 case 'again':return visual(outcome,true);
 case 'close':return pop.close();
 case 'name':case 'out':{
  const l=act==='name'?'Function name':'Output name';
  return dialog(l,textField(l,s[act])+actions('Confirm name'),fd=>{const v=valid(fd.get('name'));change(()=>s[act]=v)})
 }
 case 'input':{
  const input=s.inputs.find(i=>i.id===id);
  return !id?addInput():input?.source?localName(input,true):inputForm(id)
 }
 case 'removeInput':{
  const paths=[];K.walk(s.root,(n,p)=>{if(n?.id===id)paths.push(p)});
  const remove=()=>change(()=>{s.inputs=s.inputs.filter(x=>x.id!==id);paths.forEach(p=>K.put(s,p,null))});
  if(!paths.length)return remove();
  return dialog('Remove '+name(id)+'?','<p>This also clears its uses in the rule.</p>'+actions('Remove input','',true),remove)
 }
 case 'editValue':return editNode(b.dataset.path);
 case 'moreValues':return dialog('Create a calculation','<div class="list">'+[...K.math,'halfUp','fx','days','total'].filter(op=>fits().pick(b.dataset.path,op).ok).map(op=>'<button data-act="choose" data-k="'+op+'">'+e(K.labels[op])+'</button>').join('')+'</div>');
 case 'slot':return options(drop);
 case 'operator':return insert(b.dataset.path,k);
 case 'join':return joinChoices(b.dataset.path);
 case 'link':{
  const result=joinRule(where,k,b.dataset.inner);
  if(result.ok){const rule={root:result.root},p=where+'1';K.put(rule,p,b.dataset.inner?{k:b.dataset.inner,a:[K.fresh('eq'),K.fresh('eq')]}:K.fresh('eq'));result.root=rule.root}
  return apply(result)
 }
 case 'compareInput':return compareInput(where,id);
 case 'useComparison':return apply(comparison(where,id,k));
 case 'answer':return apply(fits().replace(b.dataset.path,{k:'fixed',t:'boolean',v:b.dataset.answer,a:[]}));
 case 'removeDecision':return removeDecision(b.dataset.path);
 case 'node':return K.at(s,from).k==='ref'?replaceValue(from,b):editNode(from);
 case 'extend':return options('',true);
 case 'wrap':return options(where,true);
 case 'replace':return options(where);
 case 'choose':{
  const path=where;
  if(k==='fixed'||k==='input')return fromChoice(()=>k==='fixed'?insert(path,k):inputForm(undefined,path),()=>options(path));
  return insert(path,k);
 }
 case 'fixed':return fixed(where);
 case 'switch':case 'keep':{
  const old=K.at(s,where),result=fits().replace(where,act==='keep'?old.a[i]:{...old,k});
  if(result.ok)return change(()=>s.root=result.root);
  pop.close();return message(result.reason)
 }
 case 'clear':return change(()=>{
  const parent=where&&K.at(s,where.slice(0,-1));
  if(parent&&K.logic.includes(parent.k))K.put(s,where.slice(0,-1),parent.a[where.endsWith('0')?1:0]);
  else K.put(s,where,predicateSlot(where)?K.fresh('eq'):null)
 });

 case 'scale':return roundDialog(where);
 }
}
let drag,ignore=false;
const help={
 if:'Choose a result for when the condition is true and another for when it is false.',
 compare:'Compare two values to get Yes or No. For example, Units ≤ 5.',
 eq:'Check whether both values are the same.',ne:'Different from the other value.',
 le:'Less than or equal to. For example, 5 qualifies for a limit of 5.',
 lt:'Less than. The limit itself is excluded.',gt:'Greater than. The limit itself is excluded.',
 ge:'Greater than or equal to. The threshold itself is included.',
 and:'Both conditions must be true.',or:'Either or both conditions can be true.',not:'Reverse Yes and No.',
 add:'Add the two values together.',subtract:'Subtract the second value from the first.',
 multiply:'Multiply the values. For example, apply a percentage to an amount.',
 divide:'Divide the first value by the second. The second value cannot be zero.',
 min:'Return the lower of two values. Use this to cap an amount.',max:'Return the higher of two values. Use this to set a minimum.',
 halfUp:'Round an amount, a number or a rate. For rates, choose the displayed percentage or the decimal rate.',
 total:'Sum, optionally applying a rate to each row.',days:'Count weekdays after the start date, skipping the dates you enter.',
 fx:'Convert an amount using the new currency per unit of the original currency.',
 empty:'Return no result. This is different from returning zero.',fixed:'Use the same value in every test.'
};
const tip=document.createElement('div');
tip.id='blockHelp';tip.setAttribute('role','tooltip');tip.hidden=true;document.body.append(tip);
let tipOwner,tipTimer;
function hideTip(){
 clearTimeout(tipTimer);tipOwner?.removeAttribute('aria-describedby');tipOwner=null;tip.hidden=true
}
function showTip(ev){
 const el=ev.target.closest('[data-pick],[data-from],.signs button,[data-act=join],[data-act=clearRule]');
 if(!el||el===tipOwner||drag||pop.open||ev.pointerType==='touch')return;
 hideTip();
 const n=el.dataset.from!==undefined?K.at(s,el.dataset.from):null;
 const k=n?.k||el.dataset.pick||el.dataset.k;
 const input=s.inputs.find(i=>k==='ref:'+i.id||i.id===n?.id);
 const explanation=input?input.name+' · '+K.types[input.t]+'. Use this value in your rule.':
  k?.startsWith('literal:')?'Drag to a space in the rule, or click a space and choose this value.':
  k?.startsWith('saved:')?help.total:el.dataset.act==='join'?'Combine this condition with another using And or Or.':
  el.dataset.act==='clearRule'?'Keep inputs, output name and examples. Undo restores the rule.':help[k];
 if(!explanation)return;
 tipOwner=el;
 tip.textContent=(n?.a.length?brief(n)+' — ':'')+explanation;
 el.setAttribute('aria-describedby',tip.id);
 tipTimer=setTimeout(()=>{
  if(!el.isConnected||drag||pop.open)return hideTip();
  const r=el.getBoundingClientRect();
  if(r.bottom<=0||r.top>=innerHeight||r.right<=0||r.left>=innerWidth)return hideTip();
  tip.hidden=false;
  const w=tip.offsetWidth,h=tip.offsetHeight;
  tip.style.left=Math.max(8,Math.min(innerWidth-w-8,r.left+(r.width-w)/2))+'px';
  tip.style.top=Math.max(8,r.bottom+h+16<innerHeight?r.bottom+7:r.top-h-7)+'px'
 },ev.type==='focusin'?150:420)
}
document.addEventListener('pointerover',showTip);document.addEventListener('focusin',showTip);
for(const event of ['pointerout','focusout'])document.addEventListener(event,ev=>{
 if(tipOwner?.contains(ev.target)&&!tipOwner.contains(ev.relatedTarget))hideTip()
});
window.addEventListener('scroll',()=>{
 // Moving keyboard focus may itself scroll the block into view.
 if(tip.hidden&&tipOwner&&tipOwner===document.activeElement)return;
 hideTip()
},true);window.addEventListener('resize',hideTip);

document.addEventListener('change',ev=>{
 const p=ev.target.dataset.compare;
 if(p!==undefined)return apply(fits().replace(p,{...K.at(s,p),k:ev.target.value}))
});
document.addEventListener('click',ev=>{
 const b=ev.target.closest('[data-act],[data-pick]');
 if(ignore&&ev.detail){ev.preventDefault();return}
 if(b){ev.preventDefault();click(b)}
});
document.addEventListener('keydown',ev=>{
 if(ev.key==='Escape')hideTip();
 if(pop.open||ev.target.matches('input,select,textarea'))return;
 if(drag){if(ev.key==='Escape')end({pointerId:drag.id,type:'pointercancel'});return}
 if((ev.metaKey||ev.ctrlKey)&&ev.key.toLowerCase()==='z'){ev.preventDefault();click(ev.shiftKey?$('#redo'):$('#undo'))}
});
document.addEventListener('pointerdown',ev=>{
 hideTip();
 clearTimeout(timer);$('#notice').textContent='';ignore=false;const b=ev.target.closest('[data-pick],[data-from]');
 if(!b||!ev.isPrimary||ev.button!==0||!page.contains(b))return;
 drag={b,x:ev.clientX,y:ev.clientY,id:ev.pointerId,from:b.dataset.from,pick:b.dataset.pick};
 b.setPointerCapture(ev.pointerId)
});
function markTargets(d){
 const check=fits();d.targets=new Map();
 page.querySelectorAll('[data-drop]').forEach(el=>{
  const p=el.dataset.drop;
  const ref=d.pick?.startsWith('ref:')?d.pick.slice(4):d.from!==undefined&&K.at(s,d.from)?.k==='ref'?K.at(s,d.from).id:null;
  if(ref&&!K.at(s,p)&&predicateSlot(p)&&s.inputs.find(i=>i.id===ref)?.t!=='boolean'&&compareChoices(p,ref).length){
   d.targets.set(el,{ok:true,compare:ref});
   el.classList.add('eligible');return
  }
  const option=d.pick?.startsWith('literal:')?fixedPlacement(check,p,fixedValues[d.pick.slice(8)]):
   d.pick?check.pick(p,d.pick):check.move(d.from,p);
  d.targets.set(el,{ok:option.ok,reason:option.reason});
  el.classList.toggle('eligible',option.ok)
 })
}
function target(x,y){
 const hit=document.elementFromPoint(x,y),d=drag;
 let t=hit?.closest('[data-drop],.canvas');
 if(t?.classList.contains('canvas'))t=t.classList.contains('empty')?t.querySelector('[data-drop]'):null;
 const inner=hit?.closest('.predicate');
 if(inner)t=inner.querySelector('[data-drop]');
 const arm=hit?.closest('.arm');
 if(t?.classList.contains('decision')&&arm?.parentElement===t&&(!hit.closest('[data-from]')||arm.querySelector(':scope > .drop,:scope > .predicate')))t=arm.querySelector('[data-drop]');
 d.over?.classList.remove('over','reject');d.over=t;
 const option=d.targets.get(t);d.ok=option?.ok;d.reason=option?.reason;
 if(d.ok)t.classList.add('over');
 else if(d.reason)t.classList.add('reject');
 d.ghost.classList.toggle('invalid',!!d.reason);$('#notice').textContent=d.reason||''
}
function scrollWhileDragging(){
 if(!drag?.ghost)return;
 const y=drag.cy,top=window.scrollY;
 if(y<55||y>innerHeight-55)window.scrollBy(0,y<55?-11:11);
 if(window.scrollY!==top)target(drag.cx,y);
 requestAnimationFrame(scrollWhileDragging)
}
document.addEventListener('pointermove',ev=>{
 const d=drag;if(!d||d.id!==ev.pointerId)return;
 d.cx=ev.clientX;d.cy=ev.clientY;
 if(!d.ghost){
  if(Math.hypot(d.cx-d.x,d.cy-d.y)<5)return;
  ignore=true;markTargets(d);d.ghost=document.createElement('div');d.ghost.id='ghost';d.ghost.textContent=d.b.innerText.split('\n')[0];
  document.body.append(d.ghost);document.body.classList.add('dragging');requestAnimationFrame(scrollWhileDragging)
 }
 d.ghost.style.left=d.cx+12+'px';d.ghost.style.top=d.cy+10+'px';target(d.cx,d.cy)
});
function end(ev){
 const d=drag;if(!d||d.id!==ev.pointerId)return;
 if(d.ghost)target(ev.clientX,ev.clientY);
 drag=null;document.body.classList.remove('dragging');d.ghost?.remove();d.over?.classList.remove('over','reject');
 d.targets?.forEach((_,t)=>t.classList.remove('eligible'));
 $('#notice').textContent='';if(ev.type!=='pointerup'||!d.ghost)return;
 if(!d.ok){if(d.reason)message(d.reason);return}
 const p=d.over.dataset.drop;
 const compare=d.targets.get(d.over)?.compare;
 if(compare){ignore=false;return compareInput(p,compare)}
 if(d.pick?.startsWith('literal:'))return apply(fixedPlacement(fits(),p,fixedValues[d.pick.slice(8)]));
 if(d.pick)return insert(p,d.pick);
 const result=fits().move(d.from,p);
 if(result.ok)change(()=>s.root=result.root)
}
document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);
loadEditor().catch(err=>{
 page.replaceChildren();const text=document.createElement('p');text.className='feedback error';text.textContent=err.message;page.append(text)
});
})();
