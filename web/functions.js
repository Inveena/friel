// Function and step checks are isolated from contract testing and approval.
// Both use the versioned native runners. Only Test shows trial values.
window.FrielTrials=(()=>{
 'use strict';
 const make=(tag,text='',cls='')=>{const el=document.createElement(tag);el.className=cls;el.textContent=text;return el;};
 const button=(title,click,cls='')=>{const b=make('button',title,cls);b.type='button';b.onclick=click;return b;};
 const block=(cls,...items)=>{const box=make('div','','ft-'+cls);box.append(...items);return box;};
 const note=text=>make('span',text,'ft-note');
 const issue=text=>{const e=make('p',text,'ft-error');e.setAttribute('role','alert');return e;};
 const T=()=>window.FrielContractTests;
 const empty=(p,types)=>T().empty(p,types);
 const code=p=>p?.kind==='typeAlias'&&p.type==='number'&&!Object.keys(p.constraints||{}).length?p.name:'';
 const unit=(port,locals)=>code(locals.find(t=>t.id===port.type));
 const units=(port,locals)=>unit(port,locals)==='Percentage as fraction'?'%':/^Amount in [A-Z]{3}$/.test(unit(port,locals))?unit(port,locals).slice(-3):'';
 function shift(value,places){
  if(value==null||value==='')return value;
  if(!/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)||value.length>2102)throw Error('Enter a percentage such as 5 or 2.5.');
  const [left,right='']=value.replace(/^-/,'').split('.');
  const digits='00'+left+right+'00',point=2+left.length+places;
  const whole=digits.slice(0,point).replace(/^0+(?=\d)/,''),fraction=digits.slice(point).replace(/0+$/,'');
  return (value.startsWith('-')?'-':'')+whole+(fraction?'.'+fraction:'');
 }
 function format(value,port,locals=[]){
  if(value==null)return 'No result';
  if(typeof value==='boolean')return value?'Yes':'No';
  if(Array.isArray(value))return value.length?value.map(v=>format(v,port,locals)).join(', '):'Empty list';
  const {decl}=T().resolve(port,locals);
  if(value.fields)return (decl?.fields||decl?.alternatives||[]).filter(f=>Object.hasOwn(value.fields,f.id)).map(f=>f.name+' · '+format(value.fields[f.id],f,locals)).join('\n')||'No fields';
  if(value.memberId)return decl?.members?.find(m=>m.id===value.memberId)?.name||'Unknown category';
  const u=units(port,locals);
  if(u&&u!=='%'){
   // Format only the display string. Never round or change the checked value.
   const raw=String(value);
   if(!/^-?\d+(?:\.\d+)?$/.test(raw))return u+' '+raw;
   const [whole,fraction='']=raw.split('.');
   const places=new Intl.NumberFormat('en',{style:'currency',currency:u}).resolvedOptions().minimumFractionDigits;
   const digits=fraction.replace(/0+$/,'').padEnd(places,'0');
   return u+' '+whole+(digits?'.'+digits:'');
  }
  return u==='%'?shift(String(value),2)+'%':String(value);
 }
 const stamp=row=>row.savedRevision?'Version '+row.savedRevision:'Draft '+row.draftRevision;
 function assertResult(row){
  const result=row.outcome;
  if(result?.status==='FAILED'&&['conditions','postconditions'].includes(result.phase)){
   const input=result.phase==='conditions',label=result.message?.replace(/:\s*$/,'').trim();
   const error=Error((input?'Input check failed':'Result check failed')+(label?' · '+label:'')+
    (input?'. Check the values you supplied.':'. The calculated result does not meet the rule.'));
   error.checkPhase=result.phase;error.checkOwner=result.ownerId;
   throw error;
  }
  if(result?.status!=='COMPLETED'||typeof result.present!=='boolean'||result.present&&result.actual==null)
   throw Error(result?.diagnostics?.[0]?.message||result?.message||'The test did not finish. Check the values and try again.');
  return row;
 }
 async function saved(api,reference,inputs,expected){
  const {functionId,revision}=reference;
  const row=await api('/api/functions/'+functionId+'/revisions/'+revision+'/run','POST',{requestId:crypto.randomUUID(),reference,inputs,expected});
  if(row.reference?.contentHash!==reference.contentHash||row.savedRevision!==revision||row.reference.functionId!==functionId)throw Error('Reopen the selected version before testing.');
  return assertResult(row);
 }
 async function draft(api,subject,inputs,expected){
  const path='/api/functions/'+subject.id,revision=subject.editRevision,hash=subject.definitionHash;
  const row=await api(path+'/run','POST',{requestId:crypto.randomUUID(),expectedDraftRevision:revision,definitionHash:hash,inputs,expected});
  if(row.definitionHash!==hash||row.draftRevision!==revision)throw Error('Check the latest draft before testing.');
  assertResult(row);
  if(expected){
   const current=await api(path);
   if(current.comparison?.runId!==row.runId)throw Error('Another test finished. Run this test again.');
   row.comparison=current.comparison;
  }
  return row;
 }
 // Store exactly what was tested. Do not copy an old outcome into a changed draft.
 function panel(opts,session={}){
  const {ports,locals=[],output,run,api,fn,preview,rule,subtitle}=opts;
  const outer=make('section','','ft-panel');
  const form=make('form','','ft-entry'),fields=block('fields'),expectedBox=block('expected');
  const report=block('report'),head=block('heading',make('h2','Test values')),chooser=block('chooser');
  const submit=make('button','Run test','primary ft-run');submit.type='submit';submit.id='ft-run';
  const status=block('status');status.setAttribute('role','status');
  const message=block('message');
  const reset=button('Clear',()=>{epoch++;session.data={};session.last=null;session.selected=null;session.stale=false;draw();});
  const automatic=!!opts.automatic;
  const actions=block('actions');
  if(!automatic)actions.append(submit);
  if(opts.contract)actions.append(button('Test contract with these values',async()=>{
   try{const payload=values();await opts.contract(payload);}catch(e){status.replaceChildren(issue(e.message));}
  },'primary'));
  actions.append(reset);
  form.append(head,chooser,message,fields,expectedBox,actions,status);
  outer.append(form,report);
  let cases=[],busy=false,epoch=0,timer,again=false;
  // The preview is local. Only the latest complete, settled set of values reaches Rune.
  function queueCheck(){
   if(!automatic)return;
   clearTimeout(timer);
   if(session.last)return;
   const token=epoch;
   try{
    const current=values(),expected=expectation();
    const ready=(p,v)=>{
     if(v==null)return !p.min;
     const {type,decl}=T().resolve(p,p.locals||locals);
     if(Array.isArray(v))return v.length>=(p.min||0)&&v.every(item=>ready({...p,max:1,min:1},item));
     if(decl?.kind==='record')return decl.fields.every(f=>ready({...f,locals:p.locals},v.fields?.[f.id]));
     if(type==='number')return /^-?\d+(?:\.\d+)?$/.test(String(v));
     if(type==='int'||type==='integer')return /^-?\d+$/.test(String(v));
     return v!=='';
    };
    if(ports.some(p=>!ready(p,current[p.id]))||expected?.present&&!ready(output,expected.value))return;
   }catch{return;}
   timer=setTimeout(()=>{
    if(token!==epoch||!outer.isConnected||!outer.getClientRects().length)return;
    if(busy){again=true;return;}
    void check();
   },650);
  }
  function changed(){
   if(session.last||busy)session.stale=true;
   session.last=null;session.selected=null;epoch++;status.replaceChildren();message.replaceChildren();
   if(chooser.firstChild)chooser.firstChild.value='';
   refresh();queueCheck();
  }
  function typed(box,port,value,onchange,expected=false){
   const types=port.locals||locals;
   const u=units(port,types),name=expected?'Expected result':port.name;
   const numeric=u&&port.max===1;
   const show=value;
   const shape={...port,name,min:port.max===1?1:port.min};
   const wrap=block('control');
   T().typedInput(wrap,shape,types,show,(v,rebuild)=>{
    onchange(v);changed();
    if(rebuild)draw();
   },{test:{},id:expected?'expected':port.id,action:button});
   const input=wrap.querySelector('.ct-field>input,.ct-field>select'),help=wrap.querySelector('.ct-help');
   if(input&&port.max===1){
    if(!expected){input.classList.add('ws-example-field');input.dataset.trial=port.id;}
    if(input.type==='text')input.autocomplete='off';
    if(numeric)wrap.querySelector('label').append(make('span',' · '+u,'ft-unit'));
    if(help){
     help.textContent=[!port.min&&!expected?'Optional':'',u==='%'?'5 means 5%':'',port.type==='int'?'Whole number':''].filter(Boolean).join(' · ');
     if(!help.textContent)help.hidden=true;
    }
   }
   box.append(wrap);
  }
  function values(){
   const data=session.data,inputs={};
   for(const p of ports){
    const v=data.inputs[p.id],u=units(p,p.locals||locals);
    if(v===undefined||v===''){
     if(p.min)throw Error('Enter '+p.name+'.');
    }else{
     if(T().resolve(p,p.locals||locals).type==='number'&&p.max===1&&!/^-?\d+(?:\.\d+)?$/.test(v))throw Error('Enter a number for '+p.name+'.');
     if(T().resolve(p,p.locals||locals).type==='int'&&p.max===1&&!/^-?(?:0|[1-9]\d{0,8})$/.test(v))throw Error('Use a whole number for '+p.name+'.');
     inputs[p.id]=u==='%'&&p.max===1?shift(v,-2):structuredClone(v);
    }
   }
   return inputs;
  }
  function expectation(){
   const d=session.data;
   if(!d.compare)return;
   if(d.absent)return {present:false};
   if(d.wanted===undefined||d.wanted==='')throw Error('Enter an expected result or turn off the comparison.');
   return {present:true,value:output.max===1&&units(output,locals)==='%'?shift(d.wanted,-2):structuredClone(d.wanted)};
  }
  function draw(){
   const d=session.data??={};d.inputs??={};
   fields.replaceChildren();expectedBox.replaceChildren();message.replaceChildren();status.replaceChildren();
   if(!ports.length)fields.append(note('All values are fixed in the rule.'));
   for(const p of ports){
    if(p.min&&d.inputs[p.id]===undefined)d.inputs[p.id]=empty(p,p.locals||locals);
    const v=d.inputs[p.id];
    // Percentages in the edit buffer are human percentages, including unfinished keystrokes.
    typed(fields,p,v,next=>{d.inputs[p.id]=next;});
   }
   const compare=make('input');compare.type='checkbox';compare.checked=!!d.compare;compare.id='ft-compare';
   const l=make('label','','ft-check');l.append(compare,make('span','Compare with an expected result'));expectedBox.append(l);
   compare.onchange=()=>{d.compare=compare.checked;changed();draw();(expectedBox.querySelector('input:not([type=checkbox]),select')||expectedBox.querySelector('input')).focus();};
   if(d.compare){
    if(!output.min){
     const absent=make('input');absent.type='checkbox';absent.checked=!!d.absent;
     const label=make('label','','ft-check');label.append(absent,make('span','Expect no result'));expectedBox.append(label);
     absent.onchange=()=>{d.absent=absent.checked;changed();draw();expectedBox.querySelectorAll('input')[1].focus();};
    }
    if(!d.absent){
     if(d.wanted===undefined)d.wanted=empty(output,locals);
     typed(expectedBox,output,d.wanted,next=>{d.wanted=next;},true);
    }
   }
   menu();refresh();queueCheck();
  }
  const needsRetest=c=>opts.hash?c.definitionHash!==opts.hash:c.savedRevision!==opts.revision;
  function menu(){
   chooser.replaceChildren();if(!cases.length)return;
   const select=make('select');select.setAttribute('aria-label','Saved tests');
   select.append(new Option('New test',''));
   for(const c of cases)select.append(new Option(c.name+' · '+stamp(c)+(needsRetest(c)?' · Retest':''),c.runId));
   select.value=session.selected||'';chooser.append(select);
   select.onchange=()=>{
    const c=cases.find(t=>t.runId===select.value);
    const inputs={};let skipped=false;
    epoch++;session.selected=c?.runId;session.stale=!!c&&needsRetest(c);session.last=null;
    const same=(p,q)=>p&&q&&p.type===q.type&&p.max===q.max&&unit(p,locals)===unit(q,c.localTypes||[])&&
     (!locals.some(d=>d.id===p.type)||!!units(p,locals)||JSON.stringify(locals)===JSON.stringify(c.localTypes));
    if(c)for(const [id,value] of Object.entries(c.inputs)){
     const p=ports.find(x=>x.id===id),q=c.inputContract.find(x=>x.id===id);
     if(same(p,q))inputs[id]=toEditor(value,p);else skipped=true;
    }
    const e=c?.expected,keep=e&&same(output,c.outputContract)&&(e.present||!output.min);
    session.data={inputs,compare:!!keep,absent:!!keep&&!e.present,wanted:keep&&e.present?toEditor(e.value,output):undefined};
    draw();
    if(skipped||e&&!keep)message.append(note('Some types changed. Check the values and expected result.'));
   };
  }
  function toEditor(v,p){return units(p,locals)==='%'&&p.max===1?shift(String(v),2):structuredClone(v);}
  async function loadCases(){
   try{
    cases=(await api('/api/functions/'+fn+'/cases')).sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
    menu();
   }catch(e){chooser.replaceChildren(issue('Saved tests could not be loaded.'),button('Retry',loadCases));}
  }
  function saveAs(row,host){
   const name=make('input');name.placeholder='Test name';name.maxLength=100;name.setAttribute('aria-label','Test name');
   const submit=button('Save',async()=>{
    if(!name.value.trim()){name.focus();return;}
    submit.disabled=true;
    try{
     const c=await api('/api/functions/'+fn+'/cases','POST',{runId:row.runId,savedRevision:row.savedRevision,name:name.value.trim()});
     if(!host.isConnected)return;
     session.selected=c.runId;host.replaceChildren(note('Saved · '+c.name));await loadCases();
    }catch(e){submit.disabled=false;status.replaceChildren(issue(e.message));}
   },'ft-run');
   name.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();submit.click();}};
   host.replaceChildren(name,submit,button('Cancel',refresh));name.focus();
  }
  // Explain simple comparisons only, using the checked row's original
  // inputs. The total always comes from Rune. Never round via JS Number.
  function explainFilter(host,rule,inputs,result){
   const list=rule.value,filter=list?.predicate,kind=filter?.kind;
   if(!['count','sum'].includes(rule.kind)||list?.kind!=='filter'||list.source.kind!=='reference'||
      filter.left?.kind!=='item'||filter.left.itemId!==list.itemId||!['number','int'].includes(filter.right?.kind))return;
   const rows=inputs[list.source.inputId];
   if(!rows?.length){host.append(note((rows?'Empty list':'List omitted')+' · '+result));return;}
   const values=rows.map(String),threshold=String(filter.right.value);
   if(![threshold,...values].every(x=>/^-?\d+(\.\d+)?$/.test(x)&&x.length<256))return;
   const scale=Math.max(...[threshold,...values].map(x=>x.split('.')[1]?.length||0));
   const exact=x=>{const [i,d='']=x.split('.');return BigInt(i+d.padEnd(scale,'0'));};
   const y=exact(threshold),kept=[],excluded=[];
   for(const value of values){
    const x=exact(value),pass={gt:x>y,ge:x>=y,lt:x<y,le:x<=y,eq:x===y,ne:x!==y}[kind];
    if(pass===undefined)return;
    (pass?kept:excluded).push(value);
   }
   host.append(note('Kept '+(kept.join(', ')||'none')+'. Excluded '+(excluded.join(', ')||'none')+'. '+(rule.kind==='sum'?'Total ':'Count ')+result+'.'));
  }
  function refresh(){
   const row=session.last;
   const heading=make('h2',output.name),base=block('caption',note(subtitle));
   base.prepend(heading);report.replaceChildren(base);
   let info=row?.working;
   for(const el of fields.querySelectorAll('[data-trial]')){el.removeAttribute('aria-invalid');el.removeAttribute('aria-describedby');}
   fields.querySelectorAll('.ft-problem').forEach(p=>p.remove());
   try{
    const current=values();
    if(preview)info=preview(current);
   }catch(e){
    info={issue:e.message};
    for(const p of ports){
     const field=fields.querySelector('[data-trial="'+p.id+'"]');
     if(!field||!field.value||!e.message.endsWith(p.name+'.'))continue;
     const note=make('span',e.message,'ft-problem');note.id='hint-'+p.id;field.after(note);
     field.setAttribute('aria-invalid','true');field.setAttribute('aria-describedby',note.id);break;
    }
   }
   if(rule)report.append(make('div',rule,'ft-rule'));
   if(!row&&session.data.compare&&(session.data.absent||session.data.wanted!==undefined)){
    const expected=session.data.absent?'No result':units(output,locals)==='%'?String(session.data.wanted)+'%':format(session.data.wanted,output,locals);
    report.append(note('Expected · '+expected));
   }
   if(!automatic&&session.stale&&!row)report.append(note('Run again to check the changes.'));
   const waiting=label=>{const span=note(label);span.classList.add('ft-pending');report.append(span);};
   if(!row&&!info?.inputs){
    if(info?.issue)report.append(note(info.issue));else if(!row)waiting('Waiting for the checked result.');
    return;
   }
   const v=row?format(row.outcome.present?row.outcome.actual:undefined,output,locals):info.fields?
    info.fields.map((x,i)=>locals[0].fields[i].name+' · '+x).join('\n'):info.absent?'No result':info.value==null?null:format(info.value,output,locals);
   if(v==null){waiting(automatic?'Waiting for the exact result…':'Run the test for the exact result.');return;}
   const result=make('strong',v,'ft-value');result.id='ws-value';result.setAttribute('role','status');
   const trace=block(row?'answer':'preview',note(row?(opts.hypothetical?'Hypothetical · checked with Rune · no contract evidence':automatic?'Code checked':'Rune result · '+stamp(row)):'Preview'),result);
   const currency=units(output,locals);
   if(currency&&currency!=='%'){
    const places=new Intl.NumberFormat('en',{style:'currency',currency}).resolvedOptions().minimumFractionDigits;
    trace.append(note(currency+' usually shows '+places+' decimal '+(places===1?'place':'places')+'. Extra digits are shown when needed to keep the exact amount.'));
   }
   if(info?.line&&!info.fields)trace.append(make('div',info.line,'ft-working'));
   if(row&&info?.steps?.length){
    const last=info.steps.at(-1);
    if(/^The (minimum raises|maximum reduces) /.test(last)&&info.value!=null&&String(v).replace(/(\.0+)$/,'')===String(info.value).replace(/(\.0+)$/,''))trace.append(make('p',last));
   }
   if(row?.comparison?.supplied){
    const passed=row.comparison.passed;
    if(!passed)trace.classList.add('ft-mismatch');
    trace.append(make('strong',passed?'Matches expected result':'Different from expected',passed?'ft-match':'ft-difference'),
     note('Expected · '+format(row.expected?.value,output,locals)));
   }
   report.append(trace);
   if(row?.steps)for(const s of row.steps)report.append(block('step',note(s.name),make('strong',s.value)));
   const explain=make('details','','ft-explain');
   const summary=make('summary','Explain');summary.id='ws-explain';explain.append(summary);
   for(const prior of row?.steps||[]){
    if(!prior.working?.steps?.length)continue;
    explain.append(make('strong',prior.name));
    for(const line of prior.working.steps)explain.append(make('p',line));
   }
   if(row?.steps?.length&&info?.steps?.length)explain.append(make('strong',output.name));
   if(info?.line&&!info?.steps?.length)explain.append(make('p',info.line));
   for(const line of info?.steps||[])explain.append(make('p',line));

   const supplied=row?.supplied||row?.inputs||info?.inputs||{};
   if(row&&opts.listRule)explainFilter(explain,opts.listRule,supplied,v);
   if(row&&opts.sumInput){
    const id=opts.sumInput,port=ports.find(p=>p.id===id);
    if(port){
     const present=Object.hasOwn(supplied,id),items=supplied[id];
     const label=!present?'List omitted':Array.isArray(items)&&!items.length?'Empty list':Array.isArray(items)?items.length+' item'+(items.length===1?'':'s'):'';
     if(label)trace.append(note(port.name+' · '+label+'. The checked sum is '+v+'.'));
    }
   }
   for(const p of ports)explain.append(block('step',note(p.name),make('strong',Object.hasOwn(supplied,p.id)?format(supplied[p.id],p,p.locals||locals):'Missing')));
   if(opts.evidence)opts.evidence(explain);
   if(session.expanded)explain.open=true;
   explain.ontoggle=()=>{if(explain.isConnected)session.expanded=explain.open;};report.append(explain);
   if(fn&&row){
    const actions=block('actions');actions.append(button('Save test',()=>saveAs(row,actions),'ft-save'));report.append(actions);
   }
  }
  async function check(){
   if(busy||!outer.isConnected)return;
   clearTimeout(timer);again=false;
   const n=++epoch;
   const active=()=>outer.isConnected&&n===epoch&&(!automatic||outer.getClientRects().length>0);
   try{
    const inputs=values(),expected=expectation();
    busy=true;submit.disabled=true;report.setAttribute('aria-busy','true');
    if(!automatic){form.inert=true;submit.textContent='Running…';}
    status.textContent=automatic?'Checking generated code…':'Running…';
    const row=await run(inputs,expected,msg=>{if(active())status.textContent=msg;},active);
    if(!active())return;
    session.last=row;session.stale=false;status.replaceChildren();refresh();
   }catch(e){
    if(!active())return;
    if(e.completedSteps?.length)for(const s of e.completedSteps)report.append(block('step',note(s.name+' · checked before the stop'),make('strong',s.value)));
    const zero=/divisor must be nonzero|divide by zero/i.test(e.message);
    if(zero){
     const candidates=ports.filter(p=>opts.divisors?.includes(p.id)&&/^-?0+(?:\.0+)?$/.test(session.data.inputs[p.id]));
     for(const p of candidates){
      const el=fields.querySelector('[data-trial="'+p.id+'"]');if(!el)continue;
      const hint=make('span',p.name+' is 0. Enter a non-zero value or define what happens at zero in Build.','ft-problem');
      hint.id='hint-'+p.id;el.after(hint);el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby',hint.id);
      if(candidates.length===1)el.focus();
     }
     if(fields.querySelector('.ft-problem')){
      status.replaceChildren();
      for(const line of report.querySelectorAll('.ft-preview,.ft-answer,.ft-pending,.ft-unverified,.ft-explain'))line.remove();
      return;
     }
    }
    const offline=/docker|compiler unavailable|execution disabled/i.test(e.message);
    status.replaceChildren(offline?note('Code verification is unavailable. Reopen Community and try again.'):issue(e.message||'Check the values and try again.'));
    if(automatic){
     report.querySelectorAll('.ft-pending').forEach(line=>line.remove());
     const shown=report.querySelector('.ft-preview,.ft-answer');
     if(shown){
      const value=shown.querySelector('.ft-value')?.textContent;
      if(value)shown.replaceWith(make('p','Preview only · '+value,'ft-unverified'));
      else shown.remove();
     }
     if(e.checkPhase)report.prepend(issue('The rule stopped this calculation.'));
     if(e.checkPhase){
      const go=opts.checkTarget?.(e.checkPhase,e.checkOwner);
      if(go)report.append(button(e.checkPhase==='conditions'?'Review input check':'Review result check',()=>{
       document.getElementById('ws-build')?.click();go();
      }));
     }else if(/precision|round|decimal places|scale/i.test(e.message)){
      const part=opts.precisionTarget?.();
      report.append(note((part?'Check '+part.label+'. ':'Review the division or multiplication in Build. ')+'Only add rounding if the agreement states how and where to round.'));
      const jump=button('Review the calculation',()=>{
       document.getElementById('ws-build')?.click();part?.open();
      });
      if(document.getElementById('ws-build'))report.append(jump);
     }
     if(!zero&&!/separate this conditional|calculate the rounded amount once/i.test(e.message))status.append(button('Check again',()=>{refresh();check();}));
    }
   }finally{
    busy=false;form.inert=false;submit.disabled=false;submit.textContent='Run test';report.removeAttribute('aria-busy');
    if(outer.isConnected&&!automatic)submit.focus({preventScroll:true});
    if(again&&outer.isConnected)queueCheck();
   }
  }
  form.onsubmit=e=>{e.preventDefault();if(!automatic)void check();};
  draw();if(fn)loadCases();return outer;
 }
 // Walk the saved bindings, never the neighbouring cards or suggested links.
 function route(options,target,upstream){
  const {subject,reviewContext:context,sequence,trialApi:api}=options;
  const definition=context.definition;
  const ids=new Map(subject.steps.map(s=>[s.occurrenceId,s]));
  const visiting=new Set(),done=new Set(),order=[],facts=new Map();
  const bindings=subject.instruction?.bindings||[];
  const ref=(s,p)=>(sequence&&definition?.steps?.find(d=>d.occurrenceId===s.occurrenceId)?.reads?.[p.id])||bindings.find(b=>b.destination.occurrenceId===s.occurrenceId&&b.destination.inputPortId===p.id)?.source;
  const full='Use Tests to check this contract’s routing and conditions.';
  if(upstream&&!context.saved)throw Error('The latest connections could not be saved. Retry in Design Studio.');
  function visit(s){
   if(!s||visiting.has(s.occurrenceId))throw Error('Check the connections in Design Studio.');
   const id=s.occurrenceId;
   if(done.has(id))return;
   visiting.add(id);
   const def=sequence&&definition.steps.find(d=>d.occurrenceId===id);
   if(upstream&&(def?.condition||def?.collection||def?.choice||def?.branch||def?.childDefinition||def?.guard||def?.kind==='forEach'||def?.kind==='choice'))throw Error(full);
   const observation=def?.observation;
   if(observation){
    facts.set(id,{...observation.output,id,locals:observation.localTypes||[]});
   }else{
    if(!s.step?.rune||s.function?.kind!=='definition'&&!(s===target&&options.draftSubject))throw Error('Finish '+s.name+' first. '+full);
    if(upstream)for(const p of s.step.rune.inputs){
     const link=ref(s,p);
     if(link?.kind==='output'){
      const producer=ids.get(link.occurrenceId);
      visit(producer);
      if(link.outputPortId&&link.outputPortId!==producer.step?.rune?.output?.id&&
       link.outputPortId!==definition.steps?.find(d=>d.occurrenceId===producer.occurrenceId)?.observation?.output?.id)
       throw Error('Check the connection for '+p.name+'.');
     }else if(link?.kind==='input'){
      const source=sequence?definition.externalInputs?.find(f=>f.id===link.inputId):
       subject.inputContracts?.find(f=>f.instructionInputId===link.inputId);
      if(!sequence&&!source?.port)throw Error('Reconnect '+p.name+' in Design Studio.');
      const field={...(source?.port||source?.contract||p),name:source?.name||p.name,id:link.inputId,locals:source?.localTypes||s.step.rune.localTypes};
      if(facts.has(link.inputId))field.min=Math.max(facts.get(link.inputId).min,field.min);
      facts.set(link.inputId,field);
     }else if(['literal','election'].includes(link?.kind)&&Object.hasOwn(link,'value')){
      // Saved values never become editable facts.
     }else if(link?.kind!=='absent'||p.min)throw Object.assign(Error(s.name+' needs a source for '+p.name+' before this test can run.'),{missingPort:p,missingStep:s});
    }
   }
   order.push({s,observation});visiting.delete(id);done.add(id);
  }
  visit(target);
  const r=target.step.rune;
  const verify=async()=>{
   if(!upstream)return;
   const url=sequence?'/api/workbench/'+(context.contextKind==='composer-workflow'?'composer-workflows':'workflows')+'/':'/api/workbench/compositions/';
   const latest=await api(url+subject.packageId);
   if(sequence?JSON.stringify(latest.definition)!==JSON.stringify(definition):latest.packageRevision!==subject.packageRevision||latest.contentHash!==subject.contentHash)
    throw Error('This contract changed. Reopen the step and try again.');
  };
  async function run(values,expected,progress,active){
   const results=new Map(),steps=[];
   await verify();
   for(const {s,observation} of order){
    if(!active())throw Error('Test closed.');
    const id=s.occurrenceId;
    let row;
    if(observation){
     row={outcome:{present:Object.hasOwn(values,id),actual:values[id]}};
    }else{
     const inputs={};
     if(!upstream)Object.assign(inputs,values);
     else for(const p of s.step.rune.inputs){
      const link=ref(s,p);
      let value;
      if(link.kind==='input'){
       value=values[link.inputId];
       for(const key of link.fieldPath||[])value=value?.fields?.[key];
      }
      if(['literal','election'].includes(link.kind))value=structuredClone(link.value);
      if(link.kind==='output'){
       const earlier=results.get(link.occurrenceId);
       if(earlier.present)value=earlier.actual;
       for(const key of link.fieldPath||[])value=value?.fields?.[key];
      }
      if(value!==undefined)inputs[p.id]=value;
      else if(p.min)throw Error(s.name+' needs '+p.name+'. Check the earlier result.');
     }
     progress('Running '+s.name+'…');
     try{
      if(s===target&&options.draftSubject){
       if(!options.current())throw Error('Reopen the updated draft.');
       row=await draft(api,options.draftSubject,inputs,expected);
       if(!options.current())throw Error('The draft changed during this trial.');
      }else row=await saved(api,s.function,inputs,s===target?expected:undefined);
     }
     catch(e){throw Object.assign(Error(s.name+' · '+e.message),{completedSteps:[...steps]});}
     const working=window.FrielStepMath?.(s.step.rune,inputs);
     if(working?.inputs)row.working=working;
    }
    results.set(id,row.outcome);
    if(s===target){await verify();return {...row,supplied:values,steps};}
    const type=observation||s.step.rune;
    steps.push({name:s.name,working:row.working,value:format(row.outcome.present?row.outcome.actual:undefined,type.output,type.localTypes)});
   }
  }
  return {api,fn:upstream?null:target.function.functionId,revision:target.function?.revision,
   ports:upstream?[...facts.values()]:r.inputs,locals:r.localTypes,output:r.output,run,
   hypothetical:!upstream,subtitle:(upstream?order.length+' connected steps':'This step only')+' · Practice only. Use Tests for contract approval.',
   rule:window.FrielStepMath?.(r)||window.FrielFormulaReading?.text(r)||target.name};
 }
 async function studio(options,step,upstream,trigger){
  const dialog=make('dialog','','ft-dialog');
  const title=make('h2',step.name);title.id='ft-dialog-title';
  const close=button('Close',()=>dialog.close());dialog.setAttribute('aria-labelledby',title.id);
  dialog.append(block('head',title,close));
  try{
   if(upstream&&!options.reviewContext.saved&&options.reviewContext.ensureSaved){
    const context=await options.reviewContext.ensureSaved();
    if(!window.FrielWorkflowEdits.sameCalculation(options.reviewContext.definition,context.definition))
     throw Error('The contract changed. Reopen the step and try again.');
    options={...options,reviewContext:context};
   }
   dialog.append(panel(route(options,step,upstream)));
  }
  catch(e){
   dialog.append(issue(e.message));
   if(e.missingPort&&options.connectInput&&!options.readOnly){
    dialog.append(button('Choose source for '+e.missingPort.name,()=>{
     dialog.close();
     Promise.resolve(options.connectInput(e.missingStep,e.missingPort)).catch(err=>options.error(err));
    },'primary'));
   }
  }
  dialog.addEventListener('close',()=>{dialog.remove();trigger.focus();},{once:true});
  document.body.append(dialog);FrielDialogs.open(dialog);
  (dialog.querySelector('.ft-fields input,.ft-fields select')||close).focus();
 }
 return {panel,saved,draft,format,shift,studio,route};
})();

(() => {
 'use strict';
 const $=id=>document.getElementById(id),clone=v=>structuredClone(v),uuid=()=>crypto.randomUUID();
 const make=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;};
 function trashIcon(){const icon=document.createElementNS('http://www.w3.org/2000/svg','svg'),glyph=document.createElementNS('http://www.w3.org/2000/svg','path');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');icon.setAttribute('focusable','false');glyph.setAttribute('d','M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6');icon.append(glyph);return icon;}
 let contextEpoch=0,buildingContext=false;
 const button=(text,fn,cls='')=>{const b=make('button',text,cls),guarded=buildingContext&&!!state,epoch=contextEpoch,owner=guarded?state.id:null,subject=guarded?state.step:null;b.type='button';b.addEventListener('click',event=>{if(guarded&&(!b.isConnected||!$('context-editor').open||contextEpoch!==epoch||state?.id!==owner||state?.step!==subject))return;fn(event);});return b;};
 let importEpoch=0,savedChoiceEpoch=0,creatingFunction=false,inlineLabel=null;
 const params = new URLSearchParams(location.search);
 function readNavigationContext(key){
  try { return JSON.parse(sessionStorage.getItem(key)); }
  catch { return null; }
 }
 let exactRevision=params.get('revision'),exactOwner=location.hash.slice(1);
 let origin=params.get('from')==='composition'?readNavigationContext('friel.function.origin'):null;

 function updateWorkspaceReturn(){
  const navigation=window.FrielViewHistory, link=$('workspace-home');
  for(const context of [origin,readNavigationContext('friel.native.context')]){
   const workspace=navigation.clean({view:'composition',compositionId:context?.compositionId,sequence:!!context?.workflow});
   if(!workspace.compositionId)continue;
   try { workspace.sequence ||= sessionStorage.getItem('friel.workflow.active.'+workspace.compositionId)==='true'; }
   catch {}
   const target=new URL(navigation.url(workspace),location.origin);target.searchParams.set('desk','steps');
   link.href=target.href;
   link.textContent='Back to Design Studio';
   return;
  }
  link.href=navigation.url({view:'home'});
  link.textContent='Back to Library';
 }
 function placeWorkspaceReturn(inBuilder){
  const link=$('workspace-home');
  const actions=$('composition-return').parentElement;
  if(inBuilder && link.parentElement!==actions)actions.append(link);
  if(!inBuilder && link.parentElement===actions)$('save-status').before(link);
 }
 updateWorkspaceReturn();
 window.addEventListener('pageshow',event=>{if(event.persisted)updateWorkspaceReturn();});
 window.FrielLibrary=window.FrielStartContract=async()=>{
  if(state&&worksheet.stop())return;
  if(document.querySelector('dialog[open]'))return;
  try{if(state)await flush();location.assign('/?desk=library');}
  catch(error){notice(error.message);}
 };
 $('composition-return').hidden=!origin;
 function returnUrl(toRune=false){const url=new URL('/?composition='+encodeURIComponent(origin.compositionId),location.origin);if(!toRune&&origin.returnView!=='rune')url.searchParams.set('desk','steps');
  if(/^[a-f0-9-]{36}$/.test(origin.occurrenceId))url.searchParams.set(origin.workflow?'workflowStep':'step',origin.occurrenceId);if(toRune||origin.returnView==='rune'){url.searchParams.set('rune','1');if(origin.returnCodeMode==='approved')url.searchParams.set('codeMode','approved');if(origin.returnSelection&&/^[a-f0-9-]{36}$/.test(origin.returnSelection))url.searchParams.set('export',origin.returnSelection);}return url.pathname+url.search;}
 let returningToComposition=false,returnPhase='';
 async function returnToComposition(toRune=false,trialValues=null,useStepResult=false){
  if(!origin||!state||returningToComposition)return;returningToComposition=true;
  const owner=state.id,visit=navigationEpoch,control=$('composition-return');let navigating=false;
  control.disabled=true;control.textContent=returnPhase=state.readOnlyRevision&&!compositionContext.hasPending()&&!compositionContext.needsAttachment()?'Returning…':'Saving…';control.setAttribute('aria-busy','true');$('builder').setAttribute('aria-busy','true');$('builder').inert=true;
  try{await flush();if(state?.id!==owner||navigationEpoch!==visit)return;if(!(origin.reviewOnly&&state.readOnlyRevision&&!compositionContext.needsAttachment())&&(!state.readOnlyRevision||compositionContext.hasPending()||compositionContext.needsAttachment())){
    await compositionContext.apply(useStepResult);
    sessionStorage.removeItem('friel.parked.'+origin.compositionId+'.'+origin.occurrenceId);
   }if(state?.id===owner&&navigationEpoch===visit){control.textContent=returnPhase='Returning…';let destination=returnUrl(toRune);
   if(trialValues){
    const token=crypto.randomUUID();
    sessionStorage.setItem('friel.trial.'+token,JSON.stringify({...trialValues,id:origin.compositionId}));
    destination='/?composition='+encodeURIComponent(origin.compositionId)+'&desk=test&trial='+token;
   }
   navigating=true;location.assign(destination);}}
  catch(error){if(state?.id===owner&&navigationEpoch===visit){if(['WORKFLOW-CHANGED','CONFLICT-001'].includes(error.code))applicationRecovery(error);else notice(error.message);}}
  finally{if(!navigating){returningToComposition=false;returnPhase='';control.removeAttribute('aria-busy');$('builder').removeAttribute('aria-busy');$('builder').inert=false;render();}}
 }
 window.addEventListener('pageshow',event=>{if(event.persisted&&returningToComposition){returningToComposition=false;returnPhase='';$('composition-return').removeAttribute('aria-busy');$('builder').removeAttribute('aria-busy');$('builder').inert=false;render();}});
 $('composition-return').addEventListener('click',()=>locked()?returnToComposition():reviewVersion(true));
 async function backToCanvas(options={}){
  if(!origin||returningToComposition)return;
  const visit=navigationEpoch,owner=state?.id;
  const leave=async()=>{try{if(state)await flush();if(navigationEpoch!==visit||state?.id!==owner)return;worksheet.park();navigationEpoch++;location.assign(returnUrl());}catch(error){notice(error.message);}};
  if(!options.review&&state&&!(origin.reviewOnly&&state.readOnlyRevision&&!compositionContext.needsAttachment())&&(worksheet.openEntry()||compositionContext.hasPending()||compositionContext.needsAttachment())){
   try{await flush();}catch(error){notice(error.message);return;}if(navigationEpoch!==visit||state?.id!==owner)return;
   
   context('Leave this draft?',body=>{body.append(make('p','Your contract keeps its current rule. The draft is saved. Unconfirmed text stays in this tab.'));const actions=make('div','','dialog-actions');actions.append(button('Keep editing',closeContext),button('Leave as draft',()=>{closeContext();leave();},'primary'));body.append(actions);});$('context-editor').classList.add('builder-return-dialog');$('context-close').setAttribute('aria-label','Close return dialog');$('context-body').querySelector('.dialog-actions button').focus();
  }else await leave();
 }
 $('review-versions').addEventListener('click',async()=>{if(!state||worksheet.stop())return;const owner=state.id,visit=navigationEpoch;try{await flush();const rows=await api(path()+'/revisions');if(state?.id!==owner||navigationEpoch!==visit)return;context('Saved versions',body=>{if(!rows.length)body.append(make('p','No saved versions yet.'));for(const row of rows){const choose=button('Version '+row.revision+' · '+(row.approved?'Approved':'Not approved'),()=>{closeContext();reviewSaved(owner,row.revision).catch(e=>notice(e.message));},'tile');body.append(choose);}});}catch(error){if(state?.id===owner&&navigationEpoch===visit)notice(error.message);}});
 $('view-contract-code').addEventListener('click',()=>returnToComposition(true));
 const canonicalReference = value => Array.isArray(value) ? value.map(canonicalReference)
  : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonicalReference(value[key])])) : value;

 function renderVersionStatus(){
  const revision = state.readOnlyRevision, approved = !!state.approval;
  const approvalLabel = approved ? ' · Approved' : state.approvalChecked ? ' · Function approval pending' : '';
  $('function-status').textContent = revision ? 'Saved version ' + revision + approvalLabel : approved ? 'Approved' : 'Current draft';
  $('function-status').classList.toggle('approved', approved);
  const viewCode = $('view-contract-code');
  viewCode.hidden = !approved || !compositionContext.active() || origin.returnView === 'rune'
   || compositionContext.needsAttachment() || (!origin.reviewOnly && compositionContext.hasPending());
  viewCode.disabled = returningToComposition || !compositionContext.ready();
 }

 async function loadSavedApproval(subject, visit){
  try {
   const result = await api(path() + '/revisions/' + subject.readOnlyRevision + '/review');
   if (state !== subject || navigationEpoch !== visit) return;
   if (JSON.stringify(canonicalReference(result.reference)) !== JSON.stringify(canonicalReference(subject.selectedReference))) return;
   subject.approval = result.approval || null;
   subject.approvalChecked = true;
   renderVersionStatus();
  } catch {
   // The exact definition remains available even if its approval could not be verified.
  }
 }

 let state=null,history=[],generation=0,savedGeneration=0,meaningEpoch=0;
 let pendingRestorations={},navigationEpoch=0,savePromise=null,saveTimer=null,saveError=null;
 let focusBefore=null,focusBeforeSnapshot=null;
 const undoHint='Use '+(/Mac|iPhone|iPad/.test(navigator.platform)?'⌘Z':'Ctrl+Z')+' to undo.';
 const scalar=()=>['native-scalars/2','native-structures/3','native-collections/4','native-local/5','native-general/6','native-connected/7','native-connected/9'].includes(state?.featureProfile);
 const guidance=window.FrielFunctionGuidance?.create({state:()=>state,origin:()=>origin,api,make,refreshLayout:()=>requestAnimationFrame(drawConnections)});
 function readingSources(){
  const w=origin?.workflow;
  if(!w?.definitionHash||w.reference?.functionId!==state?.id)return {};
  if(state.selectedReference&&w.reference.contentHash!==state.selectedReference.contentHash)return {};
  return w.readingSources||{};
 }
 const scalarEditor=window.FrielScalarEditor?.({state:()=>state,make,button,field,context,done,mutate,replace,node,hole,closeContext,announce,locked,moveInput,removeInput,inputEditor,valueControl,operationControl,undoHint,isScalar:scalar,expressionType:id=>savedGeneration===generation?state?.expressionTypes?.[id]:null,editExpression:expression,chooseSource:source,chooseOperation:operations,removeExpression:id=>{const e=node(id);if(scalar()||e?.kind==='add')removeOperation(id);else removeValue(id);},outputEditor,render,flush,notice,openCurrentDraft,readingSources,inputSource:p=>compositionContext.sourceLabel(p),businessDescription:(role,p)=>{const c=guidance?.current();return role==='function'?c?.function:role==='output'?c?.output:c?.inputs.get(p?.id);},refreshLayout:()=>requestAnimationFrame(drawConnections)});
 const compositionContext=window.FrielFunctionCompositionContext({state:()=>state,origin:()=>origin,returnToComposer:()=>backToCanvas(),contextEpoch:()=>contextEpoch,make,button,field,context,mutate,flush,api,notice,closeContext,render});
 let assistedId="";
 const path=()=>'/api/functions/'+state.id;
 async function api(url,method='GET',data){let response;try{response=await fetch(url,{method,headers:data===undefined?{}:{'Content-Type':'application/json'},body:data===undefined?undefined:JSON.stringify(data)});}catch{throw {code:'NETWORK-001',message:'The connection failed. Your edits are still here.'};}let value;try{value=await response.json();}catch{throw {code:'NETWORK-001',message:'Friel could not load the response. Please try again.'};}if(!response.ok)throw value?.message?{...value,message:window.FrielMessage(value.message)}:value;return value;}
 function applicationRecovery(error){
  notice(error.code==='WORKFLOW-CHANGED'?error.message:'This step was updated while you were editing. Your function edits are saved. Select Review step, then reopen the function to apply them.');
  const action=button('Review step',()=>backToCanvas({review:true}),'primary');$('notice').append(action);
 }
 function notice(message='',kind='error'){const e=$('notice');e.textContent=message;e.hidden=!message;e.classList.toggle('info',kind==='info');e.setAttribute('role',kind==='info'?'status':'alert');}
 function announce(t){$('announcement').textContent=t.replace('Undo is available.',undoHint);}
 function node(id,e=state?.step.rune.set.expression){if(scalar())return scalarEditor.find(id);if(!e)return null;if(e.nodeId===id)return e;if(e.kind==='add')return node(id,e.left)||node(id,e.right);return null;}
 function visit(e,fn){fn(e);if(e.kind==='add'){visit(e.left,fn);visit(e.right,fn);}}
 function localFindings(){if(!state)return [];if(scalar())return savedGeneration===generation?(state.findings||[]):[{message:'Saving your changes…'}];const s=state.step,r=s.rune,f=[];if(!s.name.trim()||s.name==='Untitled function')f.push({ownerId:s.id,message:'Give this function a name.'});if(!s.purpose.trim())f.push({ownerId:s.id,message:'Describe what this function does.'});for(const p of [...r.inputs,r.output])if(!p.name.trim())f.push({ownerId:p.id,message:'Name this value.'});visit(r.set.expression,e=>{if(e.kind==='hole')f.push({ownerId:e.nodeId,message:'Choose a value for this unfinished expression.'});if(e.kind==='reference'&&!r.inputs.some(p=>p.id===e.inputId))f.push({ownerId:e.nodeId,message:'Choose an existing Number input.'});if(e.kind==='number'&&!validDecimal(e.value))f.push({ownerId:e.nodeId,message:'Enter a fixed Number.'});});return f;}
 function validDecimal(v){return typeof v==='string'&&v.length<=2102&&/^[-+]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(v.trim());}
 function locked(){return !!state?.approval||!!state?.readOnlyRevision;}
 function changed(){worksheet.changed();meaningEpoch++;state.approval=null;generation++;worksheet.checkpoint();saveError=null;clearTimeout(saveTimer);saveTimer=setTimeout(()=>flush().catch(()=>{}),350);render();}
 function mutate(action){history.push({kind:'definition',value:clone(state.step)});if(history.length>100)history.shift();action(state.step);compositionContext.sync();changed();}
 function replace(id,value){mutate(s=>{const target=node(id,s.rune.set.expression);for(const k of Object.keys(target))delete target[k];Object.assign(target,value,{nodeId:id});worksheet.expressionChanged();});}
 async function flush(){clearTimeout(saveTimer);if(savePromise)await savePromise;if(saveError)throw saveError;if(savedGeneration===generation)return;
  const owner=state.id;
  savePromise=(async()=>{while(savedGeneration<generation){const target=generation,step=clone(state.step),expected=state.editRevision,restoredFrom=clone(pendingRestorations);$('save-status').textContent='Saving…';
   try{const response=await api(path()+'/draft','PUT',{expectedDraftRevision:expected,step,restoredFrom});if(state?.id!==owner)return;state.editRevision=response.editRevision;state.identityOwners=response.identityOwners;for(const [id,revision] of Object.entries(restoredFrom))if(pendingRestorations[id]===revision)delete pendingRestorations[id];state.definitionHash=response.definitionHash;savedGeneration=target;if(generation===target){state.findings=response.findings;state.expressionTypes=response.expressionTypes;state.approval=response.approval||null;}saveError=null;worksheet.checkpoint();render();compositionContext.checkpoint();}
   catch(error){saveError=error;render();throw error;}
  }})();
  try{await savePromise;}finally{savePromise=null;renderSave();}
 }
 function renderSave(){if(!state){$('save-status').textContent='';return;}$('save-status').textContent=saveError?'Save failed · unsaved changes':savedGeneration<generation?'Saving…':worksheet.openEntry()?'Unfinished edit':locked()?'':'Draft saved';document.body.dataset.autosave=saveError?'failed':savedGeneration<generation?'saving':'saved';$('save-recovery').hidden=!saveError;$('reopen-saved').hidden=saveError?.code!=='CONFLICT-001';if(saveError)notice(saveError.message);}
 function captureFocus(){const e=document.activeElement;if(!e||e===document.body)return null;return {owner:state?.id,inlineLabel:e.classList.contains('inline-label-input')?{start:e.selectionStart,end:e.selectionEnd}:null,id:e.id,text:e.textContent,frame:e.matches('.calculation-card')?{left:e.scrollLeft,top:e.scrollTop}:null,node:e.closest('[data-node]')?.dataset.node,rule:e.closest('[data-rule]')?.dataset.rule,declaration:e.closest('[data-declaration]')?.dataset.declaration,input:e.closest('#input-cards [data-input]')?.dataset.input};}
 function restoreFocus(f){if(!f||f.owner!==state?.id)return;if($(f.id)?.matches('summary,select,.reading-variable')){$(f.id).focus({preventScroll:true});return;}if(f.inlineLabel){const input=$(f.id);if(input?.classList.contains('inline-label-input')){input.focus({preventScroll:true});input.setSelectionRange(f.inlineLabel.start,f.inlineLabel.end);return;}}let root=f.rule&&(f.text?.startsWith('Move rule')||f.text==='Remove rule')?document.querySelector(`[data-rule="${f.rule}"] .rule-actions`):f.node?[...document.querySelectorAll(`[data-node="${f.node}"]`)].find(e=>e.getClientRects().length):null;if(!root&&f.rule)root=document.querySelector(`[data-rule="${f.rule}"] .rule-actions`);if(!root&&f.declaration)root=document.querySelector(`[data-declaration="${f.declaration}"]`);if(!root&&f.input)root=document.querySelector(`#input-cards [data-input="${f.input}"]`);if(!root&&f.id)root=$(f.id);if(!root)return;if(f.frame){root.tabIndex=root.scrollWidth>root.clientWidth?0:-1;root.focus({preventScroll:true});root.scrollLeft=f.frame.left;root.scrollTop=f.frame.top;return;}const available=root.matches('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)')?[root]:[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled)')];(available.find(e=>e.textContent===f.text)||available.find(e=>f.text?.startsWith('Move')&&e.textContent.startsWith('Move'))||available[0])?.focus();}
 function closeContext(){if($('context-editor').open)$('context-editor').close();}
 function context(title,fill,options={}){if(inlineLabel){inlineLabel=null;renderInlineLabels();}const d=$('context-editor');d.classList.remove('builder-return-dialog');d.removeAttribute('aria-describedby');$('context-close').setAttribute('aria-label','Close editor');if(!d.open){focusBefore=document.activeElement;focusBeforeSnapshot=captureFocus();}if(d.open)d.close();contextEpoch++;$('context-title').textContent=title;$('context-body').replaceChildren();$('context-body').classList.remove('input-flow','operation-flow');delete $('context-body').dataset.overviewOwner;delete $('context-body').dataset.propositionAlias;delete $('context-body').dataset.propositionSlot;delete $('context-body').dataset.propositionOwner;delete $('context-body').dataset.structuredView;delete $('context-body').dataset.structuredOwner;delete $('context-body').dataset.sharedMode;const previous=buildingContext;buildingContext=true;try{fill($('context-body'));}finally{buildingContext=previous;}const inline=false;d.classList.toggle('port-settings-modal',options.port===true);d.classList.toggle('inline-context',inline);if(inline){d.classList.remove('fd');$('builder-editor-slot').append(d);d.show();}else{document.body.append(d);FrielDialogs.open(d);}setInlineContextBlocking(inline);requestAnimationFrame(drawConnections);const first=d.querySelector('.proposition-editor button:not(:disabled),.structured-expression-editor button:not(:disabled),.overview-live-editor button:not(:disabled)')||d.querySelector('input:not(:disabled),textarea:not(:disabled),button.tile:not(:disabled),button.primary:not(:disabled)');if(first)first.focus();}
 $('context-editor').addEventListener('close',()=>{if($('context-editor').open)return;setInlineContextBlocking(false);scalarEditor?.contextClosed?.();if(focusBeforeSnapshot?.owner!==state?.id)return;const active=document.activeElement;if(active&&active!==document.body&&!$('context-editor').contains(active))return;if(focusBefore?.isConnected)focusBefore.focus();else restoreFocus(focusBeforeSnapshot);});$('context-close').addEventListener('click',closeContext);
 function setInlineContextBlocking(active){
  for(const selector of ['.topbar','#builder > .page-heading','#worksheet','#canvas','.builder-details']){const element=document.querySelector(selector);if(element)element.inert=active;}
  $('builder').classList.toggle('inline-tool-open',active);
 }
 $('context-editor').addEventListener('keydown',event=>{if(event.key==='Escape'&&!event.defaultPrevented&&$('context-editor').open&&$('context-editor').classList.contains('inline-context')){event.preventDefault();closeContext();}});
 function inlineLabelButton(edit){if(edit.kind==='name')return $('function-name');if(edit.kind==='purpose')return $('function-purpose');if(edit.kind==='output')return $('output-name');return [...$('input-cards').querySelectorAll('[data-input]')].find(e=>e.dataset.input===edit.id)?.querySelector('.card-title');}
 function openInlineLabel(kind,id=null){if(!state)return;closeContext();const value=kind==='name'?state.step.name:kind==='purpose'?(state.step.purpose===state.step.name?'':state.step.purpose):kind==='output'?state.step.rune.output.name:state.step.rune.inputs.find(p=>p.id===id)?.name;if(value===undefined)return;inlineLabel={owner:state.id,kind,id,value};render();const input=$('inline-label-'+kind+(id?'-'+id:''));input?.focus();input?.select();}
 function finishInlineLabel(){const edit=inlineLabel;if(!edit)return;inlineLabel=null;render();inlineLabelButton(edit)?.focus();flush().catch(error=>notice(error.message));}
 function renderInlineLabels(){
  for(const form of $('builder').querySelectorAll('.inline-label-editor'))if(form!==inlineLabel?.form)form.remove();
  for(const control of $('builder').querySelectorAll('[data-inline-label-hidden]')){control.hidden=false;delete control.dataset.inlineLabelHidden;}
  const edit=inlineLabel;if(!edit||edit.owner!==state?.id){edit?.form?.remove();inlineLabel=null;return;}const control=inlineLabelButton(edit);if(!control){edit.form?.remove();inlineLabel=null;return;}if(edit.form&&edit.subject!==state.step){edit.form.remove();inlineLabel=null;return;}
  if(edit.form&&edit.subject===state.step){control.hidden=true;control.dataset.inlineLabelHidden='true';const description=control.getAttribute('aria-describedby');if(description)edit.input.setAttribute('aria-describedby',description);else edit.input.removeAttribute('aria-describedby');if(control.nextSibling!==edit.form)control.parentElement.insertBefore(edit.form,control.nextSibling);return;}const subject=state.step,form=make('form','','inline-label-editor inline-label-'+edit.kind),input=document.createElement(edit.kind==='purpose'?'textarea':'input');edit.form=form;edit.input=input;edit.subject=subject;input.className='inline-label-input';input.id='inline-label-'+edit.kind+(edit.id?'-'+edit.id:'');input.value=edit.value;input.maxLength=edit.kind==='purpose'?2000:120;input.readOnly=locked();if(edit.kind==='purpose'){input.rows=2;input.placeholder='Describe this function';}input.setAttribute('aria-label',({name:'Function name',purpose:'Function description',input:'Input name',output:'Result name'})[edit.kind]);const description=control.getAttribute('aria-describedby');if(description)input.setAttribute('aria-describedby',description);
  input.addEventListener('input',()=>{if(inlineLabel!==edit||state?.id!==edit.owner||state?.step!==subject||locked()||!input.isConnected)return;edit.value=input.value;mutate(step=>{if(edit.kind==='name'){const previous=step.name;step.name=edit.value;if(!step.purpose||step.purpose===previous||step.purpose.startsWith(previous+'\n')||step.purpose.startsWith('\n'))step.purpose=edit.value+step.purpose.slice(step.purpose.indexOf('\n')<0?step.purpose.length:step.purpose.indexOf('\n'));}else if(edit.kind==='purpose')step.purpose=edit.value;else if(edit.kind==='output')step.rune.output.name=edit.value;else{const port=step.rune.inputs.find(p=>p.id===edit.id);if(port)port.name=edit.value;}});});
  form.addEventListener('submit',event=>{event.preventDefault();if(form.isConnected&&inlineLabel===edit)finishInlineLabel();});form.addEventListener('keydown',event=>{if(event.key==='Escape'||edit.kind==='purpose'&&event.key==='Enter'&&(event.metaKey||event.ctrlKey)){event.preventDefault();event.stopPropagation();if(form.isConnected&&inlineLabel===edit)finishInlineLabel();}});
  const done=document.createElement('button');done.type='submit';done.className='quiet inline-label-done';done.textContent='Done';form.append(input,done);control.hidden=true;control.dataset.inlineLabelHidden='true';control.parentElement.insertBefore(form,control.nextSibling);
 }
 function field(parent,label,value,oninput,multi=false){const guarded=buildingContext&&!!state,epoch=contextEpoch,owner=guarded?state.id:null,subject=guarded?state.step:null,id='field-'+uuid(),l=make('label',label),e=document.createElement(multi?'textarea':'input');e.id=id;l.htmlFor=id;e.value=value;e.maxLength=multi?2000:120;e.addEventListener('input',()=>{if(guarded&&(locked()||!e.isConnected||!$('context-editor').open||contextEpoch!==epoch||state?.id!==owner||state?.step!==subject))return;oninput(e.value);});parent.append(l,e);return e;}
 function numberTile(parent){const tile=button('#   Number',()=>{},'type-tile');tile.setAttribute('aria-pressed','true');tile.setAttribute('aria-label','Number type');parent.append(tile,make('p','One required Number','muted'));}
 function done(parent,validate=()=>true){const actions=make('div','','dialog-actions');actions.append(button('Done',()=>{if(validate())closeContext();},'primary'));parent.append(actions);}
 function editName(prompt=false){
  if(prompt!=='description'&&prompt!==true){if(locked()||worksheet.stop())return;worksheet.nameEdited();return openInlineLabel('name');}
  prompt=prompt===true;context(prompt?'Name function':'About this function',body=>{const n=field(body,'Function name',state.step.name==='Untitled function'&&prompt?'':state.step.name,v=>mutate(s=>{const previous=s.name;s.name=v;if(!s.purpose||s.purpose===previous)s.purpose=v;}));n.disabled=locked();if(!prompt){const p=field(body,'Purpose',state.step.purpose,v=>mutate(s=>{s.purpose=v;}),true);p.disabled=locked();}else body.append(make('p','You can change the name and add a purpose later.','muted'));done(body,()=>{if(!state.step.name.trim()||state.step.name==='Untitled function'){n.focus();return false;}return true;});if(prompt)body.querySelector('.dialog-actions button').textContent='Continue';});}

 async function removeInput(id){if(locked())return;const p=state.step.rune.inputs.find(x=>x.id===id);if(!p)return;const roots=scalar()?scalarEditor.roots():[state.step.rune.set.expression],walk=scalar()?scalarEditor.walk:visit;let uses=0;roots.forEach(e=>walk(e,x=>{if(x.kind==='reference'&&x.inputId===id)uses++;}));
  if(uses&&!await FrielDialogs.confirm(`Remove ${p.name||'this input'}? ${uses} expression slot${uses===1?'':'s'} will need another value.`,'Remove input'))return;
  mutate(s=>{s.rune.inputs=s.rune.inputs.filter(x=>x.id!==id);roots.forEach(e=>walk(e,x=>{if(x.kind==='reference'&&x.inputId===id){delete x.inputId;x.kind='hole';}}));});closeContext();$('add-input').focus();announce('Input removed. Undo is available.');
 }
 function inputEditor(id){if(scalar())return scalarEditor.portEditor(id);const p=state.step.rune.inputs.find(v=>v.id===id);context(p.name||'Name this input',body=>{
  const n=field(body,'Input name',p.name,v=>mutate(s=>{s.rune.inputs.find(x=>x.id===id).name=v;}));n.disabled=locked();numberTile(body);body.append(button('Inspect input contract',()=>scalarEditor.inspectPort(p,()=>inputEditor(id)),'quiet'));
  const move=make('div','','dialog-actions');move.append(button('Move up',()=>moveInput(id,-1)),button('Move down',()=>moveInput(id,1)));body.append(move);
  if(!locked())body.append(button('Remove input',()=>removeInput(id),'danger'));done(body,()=>{if(!p.name.trim()){n.focus();return false;}return true;});
 });}
 function nameInput(id){const p=state.step.rune.inputs.find(p=>p.id===id);if(!p)return;if(locked())return scalarEditor.inspectPort(p);return openInlineLabel('input',id);}
 function ordinaryAddInput(){if(locked())return;if(scalarEditor?.addInput?.())return;const id=uuid();mutate(s=>{s.rune.inputs.push({id,name:'',type:'number',min:1,max:1});});inputEditor(id);}
 function addInput(){if(!locked())compositionContext.addInput(ordinaryAddInput);}
 function outputEditor(){if(scalar())return scalarEditor.portEditor(state.step.rune.output.id,true);context('Function result',body=>{const form=make('div','','result-editor');body.append(form);const n=field(form,'Result name',state.step.rune.output.name,v=>mutate(s=>{s.rune.output.name=v;}));n.disabled=locked();form.append(make('h3','Result type','result-type-heading'));numberTile(form);form.append(make('p','This function returns one required Number value.','muted'));done(form);});}
 function hole(){return {nodeId:uuid(),kind:'hole'};}
 function operations(id,wrap=false){if(scalar())return scalarEditor.operations(id,wrap);if(locked())return;context('Add operation',body=>{const tile=button('＋ Addition',()=>{const prior=clone(node(id));if(wrap&&prior.kind!=='hole'){const right=hole();const next={nodeId:uuid(),kind:'add',left:prior,right};mutate(s=>{s.rune.set.expression=next;});closeContext();announce('Addition added.');}else if(prior.kind==='add'){closeContext();}else{const left=hole(),right=hole();replace(id,{kind:'add',left,right});closeContext();announce('Addition added.');}},'tile');tile.append(make('small','Combine two Number values.'));body.append(tile);body.append(button('Choose a value',()=>source(id),'quiet'));const help=make('div','','operation-guidance');help.append(make('p','This function was created in the original addition-only builder. New functions also support subtraction, multiplication, division, comparisons and conditional rules.','muted'));help.append(button('Start a new function',async()=>{const owner=state.id,visit=navigationEpoch;try{await flush();if(state?.id!==owner||navigationEpoch!==visit)return;closeContext();$('new-function').click();}catch{if(state?.id===owner&&navigationEpoch===visit){closeContext();requestAnimationFrame(()=>{if(state?.id===owner&&navigationEpoch===visit)$('retry-saving').focus();});}}},'quiet'));body.append(help);});}
 function source(id){if(scalar())return scalarEditor.source(id);if(locked())return;context('Choose a value',body=>{
  for(const p of state.step.rune.inputs){const b=button(p.name||'Unnamed input',()=>{replace(id,{kind:'reference',inputId:p.id});closeContext();},'tile');b.dataset.sourceInput=p.id;b.append(make('small','Number · Input'));body.append(b);}
  const fixed=button('Fixed value',()=>{replace(id,{kind:'number',value:''});fixedEditor(id);},'tile');fixed.append(make('small','A constant embedded in this function.'));body.append(fixed);
  body.append(button('＋ Addition',()=>operations(id),'tile'));if(node(id)?.kind!=='hole')body.append(button('Clear this value',()=>{replace(id,{kind:'hole'});closeContext();},'quiet'));
 });}
 function fixedEditor(id){context('Fixed Number',body=>{body.append(make('p','This number is part of the function. Enter sample inputs in Tests.','muted'));const e=field(body,'Fixed value',node(id).value,v=>{const item=node(id);if(item)replace(id,{kind:'number',value:v});});e.inputMode='decimal';e.maxLength=2102;numberTile(body);done(body,()=>{if(!validDecimal(e.value)){e.setAttribute('aria-invalid','true');e.focus();return false;}return true;});});}
 function orderedInputs(){const inputs=state.step.rune.inputs,order=state.layout?.order||[];return [...order.map(id=>inputs.find(p=>p.id===id)).filter(Boolean),...inputs.filter(p=>!order.includes(p.id))];}
 async function setLayout(layout,record=true){const owner=state.id,visit=navigationEpoch;const before=clone(state.layout||{arrangement:'roomy',order:state.step.rune.inputs.map(p=>p.id)});try{const result=await api(path()+'/layout','PUT',{layout});if(state?.id!==owner||navigationEpoch!==visit)return;if(record)history.push({kind:'layout',value:before});state.layout=result.layout;render();}catch(e){if(state?.id===owner&&navigationEpoch===visit)notice(e.message);}}
 function moveInput(id,direction){const order=orderedInputs().map(p=>p.id),at=order.indexOf(id),to=at+direction;if(to<0||to>=order.length)return;[order[at],order[to]]=[order[to],order[at]];setLayout({arrangement:state.layout?.arrangement||'roomy',order});}
 function legacyParent(id){let parent=null;visit(state.step.rune.set.expression,e=>{if(e.kind==='add'&&(e.left.nodeId===id||e.right.nodeId===id))parent=e;});return parent;}
 function focusNode(id){requestAnimationFrame(()=>{const el=$('expression').querySelector(`[data-node="${id}"]`);(el?.matches('button')?el:el?.querySelector('button:not(:disabled)'))?.focus();});}
 function retainValue(id,value){const kept=clone(value);mutate(()=>{const target=node(id);for(const k of Object.keys(target))delete target[k];Object.assign(target,kept);});closeContext();focusNode(kept.nodeId);announce('Removed. The other value is retained. Undo is available.');}
 function removeValue(id){if(locked())return;if(scalar())return scalarEditor.removeValue(id);const e=node(id),parent=legacyParent(id);if(parent)retainValue(parent.nodeId,parent.left.nodeId===id?parent.right:parent.left);else{replace(id,{kind:'hole'});closeContext();focusNode(id);}}
 function removeOperation(id){if(locked())return;if(scalar())return scalarEditor.removeOperation(id,true);const e=node(id);if(e.left.kind==='hole'||e.right.kind==='hole'){retainValue(id,e.left.kind==='hole'?e.right:e.left);return;}context('Remove operation',body=>{body.append(make('p','Choose which value to keep, or clear this expression. '+undoHint,'muted'),button('Keep left value',()=>retainValue(id,e.left),'tile'),button('Keep right value',()=>retainValue(id,e.right),'tile'),button('Clear entire expression',()=>{replace(id,{kind:'hole'});closeContext();focusNode(id);},'danger'));});}
 function valueControl(control,e,label,removable){const parent=scalar()?scalarEditor.parentOf(e.nodeId):legacyParent(e.nodeId);if(removable===undefined)removable=e.kind!=='hole'||!!parent;const wrapper=make('span','','value-control');wrapper.dataset.node=e.nodeId;wrapper.append(control);if(removable){const name=control.textContent.replace(/^＋ /,'').slice(0,70),remove=button('',()=>removeValue(e.nodeId),'remove-control');remove.append(trashIcon());remove.dataset.removeValue=e.nodeId;remove.title=e.kind==='hole'?'Remove empty slot':'Remove this value from the function';remove.setAttribute('aria-label',e.kind==='hole'?'Remove empty slot':'Remove '+name+' from function');remove.disabled=locked();wrapper.append(remove);}return wrapper;}
 function operationControl(control,e,label){const wrapper=make('span','','operation-control'),remove=button('',()=>removeOperation(e.nodeId),'remove-control');remove.append(trashIcon());remove.dataset.removeOperation=e.nodeId;remove.setAttribute('aria-label','Remove '+label.replace(/^[＋−×÷]\s*/,'')+' operation');remove.title='Remove operation';remove.disabled=locked();control.disabled=locked();wrapper.append(control,remove);return wrapper;}
 function expression(e,label='result',nested=false){if(scalar())return scalarEditor.expression(e,label);
  if(e.kind==='add'){const g=make('span','','expression-group'+(nested?' nested':''));g.dataset.node=e.nodeId;const edit=button('+',()=>operations(e.nodeId),'operator');edit.setAttribute('aria-label','Edit Addition operation');g.append(expression(e.left,'left value',true),operationControl(edit,e,'Addition'),expression(e.right,'right value',true));return g;}
  let title='＋ Choose value',cls='operand hole';if(e.kind==='reference'){title=state.step.rune.inputs.find(p=>p.id===e.inputId)?.name||'Choose an input';cls='operand';}if(e.kind==='number'){title=e.value?'# '+e.value:'Enter fixed value';cls='operand';}
  const b=button(title,()=>e.kind==='number'?fixedEditor(e.nodeId):source(e.nodeId),cls);b.dataset.node=e.nodeId;if(e.kind==='reference')b.dataset.input=e.inputId;b.setAttribute('aria-label',e.kind==='hole'?'Choose '+label:'Edit '+label+': '+title);b.disabled=locked();return valueControl(b,e,label);
 }
 function drawBlockConnections(svg) {
  const block = $('function-block'), cards = [...$('input-cards').querySelectorAll(':scope > [data-input]')];
  const used = new Set(block.dataset.usedInputs?.split(' ') || []);
  const focused = document.activeElement?.closest('#input-cards > [data-input]');
  const pointer = cards.find(card => card.matches(':hover'));
  const open = cards.filter(card => card.querySelector(':scope > details[open]'));
  const recent = open.find(card => card.dataset.input === $('input-cards').dataset.lastTrace);
  const selected = (document.activeElement?.matches(':focus-visible') && focused) || pointer || focused || recent || open[0];
  const key = selected?.dataset.input;
  for (const card of cards) {
   card.classList.toggle('block-input-active', card === selected);
   card.classList.toggle('block-input-wired', used.has(card.dataset.input));
  }
  const operands = document.querySelectorAll('.fr-business :is([data-input],[data-block-inputs]), #function-block-read :is([data-input],[data-block-inputs]), #output-card [data-block-inputs]');
  for (const operand of operands) {
   const matches = operand.dataset.input === key || operand.dataset.blockInputs?.split(' ').includes(key);
   operand.classList.toggle('block-input-active', Boolean(key && matches));
  }
  if (!svg.getClientRects().length || !block.getClientRects().length) return;
  const box = $('canvas').getBoundingClientRect(), head = block.querySelector('.function-block-head').getBoundingClientRect();
  const cy = head.top + head.height / 2 - box.top, left = head.left - box.left;
  function line(d, source, active = false) {
   const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
   path.setAttribute('d', d); if (source) path.dataset.source = source;
   path.classList.toggle('block-trace', active); svg.append(path);
  }
  const pins = cards.filter(card => used.has(card.dataset.input)).map(card => {
   const r = card.querySelector(':scope > details > summary').getBoundingClientRect();
   return {key:card.dataset.input, x:r.right - box.left, y:r.top + r.height / 2 - box.top};
  });
  if (pins.length && pins[0].x < left) {
   const bus = (pins[0].x + left) / 2, heights = pins.map(p => p.y).concat(cy);
   line('M '+bus+' '+Math.min(...heights)+' V '+Math.max(...heights));
   line('M '+bus+' '+cy+' H '+left);
   for (const pin of pins) line('M '+pin.x+' '+pin.y+' H '+bus, pin.key);
   const pin = pins.find(p => p.key === key);
   if (pin) line('M '+pin.x+' '+pin.y+' H '+bus+' V '+cy+' H '+left, pin.key, true);
  }
  const output = $('output-card').querySelector(':scope > details > summary')?.getBoundingClientRect();
  if (output && output.left > head.right) {
   const x = head.right - box.left, end = output.left - box.left, y = output.top + output.height / 2 - box.top;
   line('M '+x+' '+cy+' H '+(x+end)/2+' V '+y+' H '+end, state.step.rune.output.id);
  }
 }
 function drawConnections(){
  if($('canvas').hidden)return;
  for(const region of document.querySelectorAll('.operation-content,.definition-summary')){const scrollable=region.scrollWidth>region.clientWidth+1;region.tabIndex=scrollable?0:-1;if(scrollable){region.setAttribute('role','region');region.setAttribute('aria-label','Scrollable expression');}else{region.removeAttribute('role');region.removeAttribute('aria-label');}}
  
  const svg=$('connections'),frame=$('function-card');svg.replaceChildren();frame.tabIndex=frame.scrollWidth>frame.clientWidth?0:-1;for(const card of $('calculation-cards').querySelectorAll('.calculation-card'))card.tabIndex=card.scrollWidth>card.clientWidth?0:-1;
  if(state?.step?.rune){drawBlockConnections(svg);return;}
  if(!state||innerWidth<=760){frame.style.minHeight='';return;}
  const rank=new Map(orderedInputs().map((p,i)=>[p.id,i])),visible=frame.getBoundingClientRect(),references=[];
  for(const [occurrence,target] of [...$('expression').querySelectorAll('[data-input]')].entries()){
   const card=$('input-cards').querySelector(`[data-input="${target.dataset.input}"]`);if(!card)continue;const b=target.getBoundingClientRect();if(b.left<visible.left||b.right>visible.right||b.top<visible.top||b.bottom>visible.bottom)continue;
   references.push({target,port:card.querySelector('.input-port'),rank:rank.get(target.dataset.input),occurrence});
  }
  references.sort((a,b)=>a.rank-b.rank||a.occurrence-b.occurrence);
  frame.style.minHeight=Math.max(180,40+(references.length+1)*10)+'px';
  const box=$('canvas').getBoundingClientRect(),boundary=frame.getBoundingClientRect();
  references.forEach(({target,port},index)=>{
   const a=port.getBoundingClientRect(),x=a.left+a.width/2-box.left,y=a.top+a.height/2-box.top,tx=boundary.left-box.left,ty=boundary.top-box.top+20+(index+1)*(boundary.height-40)/(references.length+1),middle=(x+tx)/2,path=document.createElementNS('http://www.w3.org/2000/svg','path');
   path.setAttribute('d',`M ${x} ${y} C ${middle} ${y}, ${middle} ${ty}, ${tx} ${ty}`);path.dataset.source=target.dataset.input;path.dataset.target=target.dataset.node;svg.append(path);
   const entry=document.createElementNS('http://www.w3.org/2000/svg','circle');entry.setAttribute('cx',tx);entry.setAttribute('cy',ty);entry.setAttribute('r','3');entry.classList.add('connection-entry');entry.dataset.target=target.dataset.node;svg.append(entry);
  });
  const from=$('function-card').getBoundingClientRect(),to=$('output-card').getBoundingClientRect(),edge=document.createElementNS('http://www.w3.org/2000/svg','path');
  if(to.left>=from.right){const x=from.right-box.left,y=from.top+from.height/2-box.top,tx=to.left-box.left,ty=to.top+to.height/2-box.top;edge.setAttribute('d',`M ${x} ${y} C ${x+16} ${y}, ${tx-16} ${ty}, ${tx} ${ty}`);}else{const x=from.left+from.width/2-box.left,y=from.bottom-box.top,tx=to.left+to.width/2-box.left,ty=to.top-box.top;edge.setAttribute('d',`M ${x} ${y} C ${x} ${y+12}, ${tx} ${ty-12}, ${tx} ${ty}`);}edge.dataset.source=state.step.rune.set.id;edge.dataset.target=state.step.rune.output.id;edge.classList.add('output-connection');svg.append(edge);}
  // Recognise only lossless projections. Other trees keep their native reader.
 const decimalText=value=>typeof value==='string'&&/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(value)&&value.length<=64;
 const numericLiteral=e=>['number','int'].includes(e?.kind)&&decimalText(e.value);
 const numericPort=p=>['number','int'].includes(p?.type)&&Number(p.max)===1;
 const signs={add:'+',subtract:'−',multiply:'×',divide:'÷'};
 const comparisons={lt:'is less than',le:'is at most',gt:'is greater than',ge:'is at least',eq:'equals'};
 function compareNumbers(a,b){
  const [i,x='']=a.split('.'),[j,y='']=b.split('.'),scale=Math.max(x.length,y.length);
  const delta=BigInt(i+x.padEnd(scale,'0'))-BigInt(j+y.padEnd(scale,'0'));
  return delta<0n?-1:delta>0n?1:0;
 }
 function boundRule(e){
  if(e?.kind!=='if'||e.rules?.length!==1)return;
  const {when,then}=e.rules[0],other=e.otherwise,same=window.FrielFormulaReading.sameExpression;
  if(!['gt','ge','lt','le'].includes(when?.kind))return;
  const high=['gt','ge'].includes(when.kind);
  for(const [bound,base,firstGreater] of [[when.left,when.right,high],[when.right,when.left,!high]]){
   if(!numericLiteral(bound)||numericLiteral(base))continue;
   const chosen=same(bound,then)&&same(base,other),fallback=same(bound,other)&&same(base,then);
   if(!chosen&&!fallback)continue;
   const minimum=chosen===firstGreater;
   return {base,minimum,label:minimum?'Minimum':'Maximum',value:bound.value,targets:[bound,chosen?then:other]};
  }
 }
 function simpleRule(rune){
  if(!rune?.set?.expression||['aliases','conditions','postconditions','additions'].some(k=>rune[k]?.length))return;
  const ports=new Map(rune.inputs.map(p=>[p.id,p])),guarded=new Set(),used=new Set();
  function required(e){
   if(e?.kind==='and')return required(e.left)&&required(e.right);
   const id=e?.value?.inputId;
   if(e?.kind!=='exists'||e.value.kind!=='reference'||!ports.has(id))return false;
   guarded.add(id);return true;
  }
  let expression=rune.set.expression;
  if(expression.kind==='if'&&expression.rules?.length===1&&expression.otherwise?.kind==='empty'){
   if(!required(expression.rules[0].when)||rune.output.min!==0)return;
   expression=expression.rules[0].then;
  }
  let bound=boundRule(expression);
  const base=bound?.base||expression,terms=[];
  function operand(e){
   if(numericLiteral(e))return {label:e.value,value:e.value};
   const p=ports.get(e?.inputId);
   if(e?.kind!=='reference'||!numericPort(p)||!p.name||p.min===0&&!guarded.has(p.id))return;
   used.add(p.id);return {label:p.name,id:p.id};
  }
  function collect(e){
   if(Object.hasOwn(signs,e?.kind)){
    if(!collect(e.left))return false;
    const next=operand(e.right);if(!next)return false;
    terms.push({...next,op:e.kind});return true;
   }
   if(!bound&&!terms.length&&e?.kind==='if'){
    const inner=boundRule(e);
    if(!inner||inner.base.kind!=='reference')return false;
    bound={...inner,first:true};e=inner.base;
   }
   const first=operand(e);if(!first)return false;
   terms.push(first);return true;
  }
  const comparison=Object.hasOwn(comparisons,base.kind)&&rune.output.type==='boolean';
  if(comparison){
   const l=operand(base.left),r=operand(base.right);
   if(!l||!r||bound)return;
   terms.push(l,{...r,op:base.kind});
  }else if(!numericPort(rune.output)||!collect(base))return;
  if([...guarded].some(id=>!used.has(id))||used.size!==ports.size||!used.size&&(!terms.length||terms.some(t=>!decimalText(t.value))||rune.output.type!=='number'||comparison||bound||rune.output.min!==1))return;
  return {terms,comparison,bound,guarded,ports};
 }
 function termReading(terms,spaceAfterOperator=' '){
  return terms.reduce((line,term,i)=>{
   if(i===0)return term.label;
   const group=i>1&&['multiply','divide'].includes(term.op)&&['add','subtract'].includes(terms[i-1].op);
   return (group?'('+line+')':line)+' '+(signs[term.op]||comparisons[term.op])+spaceAfterOperator+term.label;
  },'');
 }
 function ruleLine(model){
  const bound=model.bound;
  const text=termReading(model.terms.map((t,i)=>!i&&bound?.first?{...t,label:t.label+' ('+bound.label.toLowerCase()+' '+bound.value+')'}:t));
  return text+(bound&&!bound.first?' · '+bound.label+' '+bound.value:'')+(model.guarded.size?' · No value when a checked input is missing':'');
 }

  function impact(parent){
  parent.append(make('p','A draft is saved automatically. The current contract keeps its saved function until you use this change. Retest the changed contract and review it for approval.','fr-impact'));
 }
 function editBound(){
  if(locked())return;
  const snapshot=JSON.stringify(state.step),model=simpleRule(state.step.rune),b=model?.bound;
  if(!b)return;
  const target=b.first?model.terms[0].label:'result';
  context('Edit '+b.label.toLowerCase()+' for '+target,body=>{
   const form=make('div','','fr-form'),label=make('label',b.label+' for '+target),input=make('input');
   input.value=b.value;input.inputMode='decimal';input.id='fr-bound';label.append(input);
   const rows=make('div','','fr-preview'),error=make('p','','fr-error');
   error.setAttribute('role','alert');rows.setAttribute('aria-live','polite');
   const apply=button('Apply to draft',async()=>{
    const current=simpleRule(state.step.rune)?.bound;
    if(!current||locked()||JSON.stringify(state.step)!==snapshot){error.textContent='The draft changed. Reopen the rule to compare it.';return;}
    if(!update())return;
    const value=input.value.trim();
    closeContext();mutate(()=>{for(const target of current.targets)target.value=value;});
    try{await flush();notice('Draft saved. Review the version before using it in the contract.','info');}catch(e){notice(e.message);}
   },'primary');
   function update(){
    const next=input.value.trim(),valid=decimalText(next)&&(!b.targets.some(t=>t.kind==='int')||!next.includes('.'));
    apply.disabled=!valid||compareNumbers(b.value,next)===0;
    error.textContent=valid?'':b.targets[0].kind==='int'?'Enter a whole number.':'Enter a decimal number without a currency symbol.';
    rows.replaceChildren();if(!valid)return false;
    const result=(value,limit)=>(b.minimum?compareNumbers(value,limit)<0:compareNumbers(value,limit)>0)?limit:value;
    const row=(a,x,y,style='')=>{const line=make('div','',style);for(const text of [a,x,y])line.append(make('span',text));rows.append(line);};
    row('Before limit','Current','Proposed','fr-table-head');
    for(const value of new Set(['-3','5','96.25',b.value,next])){
     const a=result(value,b.value),z=result(value,next);
     row(value,a,z,compareNumbers(a,z)!==0?'fr-altered':'');
    }
    if(model.guarded.size&&!b.first)row('Missing input','No value','No value');
    return !apply.disabled;
   }
   input.addEventListener('input',update);
   form.append(make('p',ruleLine(model)),label,error,make('h4',b.first?'Effect on '+target+' before the remaining operations':'Illustrative results'),rows);
   form.append(make('p','Changing this limit updates both the comparison and the returned amount. These examples apply only to this rule.','muted'));
   const footer=make('div','','fr-row fr-confirm');
   footer.append(apply,button('Cancel',closeContext));impact(form);form.append(footer);body.append(form);update();input.select();
  });
 }
 function savedExamples(parent,model){
  const o=origin,ref=state.selectedReference,w=o?.workflow;
  if(!state.readOnlyRevision||!w||!w.definitionHash||ref?.contentHash!==w.reference?.contentHash||!ref?.contentHash)return;
  const box=make('details','','fr-examples'),summary=make('summary','Worked example'),dest=make('div');
  box.append(summary,dest);parent.append(box);
  const route='/api/workbench/contract-tests/composer-workflow/'+encodeURIComponent(o.compositionId);
  box.addEventListener('toggle',async()=>{
   if(!box.open||box.dataset.loaded)return;
   box.dataset.loaded='true';dest.replaceChildren(make('p','Finding saved tests…'));
   try{
    const tests=(await api(route)).filter(t=>t.definitionHash===w.definitionHash&&t.submitted&&t.runId);
    if(!tests.length){dest.replaceChildren(make('p','No saved tests for this contract version.'));return;}
    const select=make('select'),result=make('div');
    select.setAttribute('aria-label','Example from saved tests');
    tests.sort((a,b)=>a.number-b.number);
    for(const t of tests)select.append(new Option(t.name,t.testId));
    dest.replaceChildren(select,result);
    async function show(){
     const t=tests.find(x=>x.testId===select.value);
     result.textContent='Opening saved test…';
     try{
      const run=await api(route+'/'+encodeURIComponent(t.testId)+'/result');
      if(select.value!==t.testId||!box.isConnected)return;
      const row=run.components?.find(c=>c.occurrenceId===o.occurrenceId);
      if(run.runId!==t.runId||run.sourceHash!==w.definitionHash||run.workflowId!==o.compositionId||run.testId!==t.testId||
       row?.status!=='COMPLETED'||row.function?.contentHash!==ref.contentHash||row.function.functionId!==ref.functionId||
       row.function.revision!==ref.revision||row.outcome?.status!=='COMPLETED')throw Error();
      const literal=v=>v===undefined||v===null?'Missing':typeof v==='object'?JSON.stringify(v):String(v);
      const line=model?termReading(model.terms.map(term=>({...term,label:term.id?literal(row.inputs[term.id]):term.label}))):'';
      result.replaceChildren();
      if(line)result.append(make('p',line,'fr-worked'));
      result.append(make('strong','Recorded result · '+(row.outcome.present?literal(row.outcome.actual):'No value')));
     }catch{if(select.value===t.testId)result.textContent='This test has no matching completed result for this function version.';}
    }
    select.onchange=show;await show();
   }catch{dest.textContent='Saved examples are unavailable. Close and reopen to retry.';delete box.dataset.loaded;}
  });
 }
 function guideSource(port){
  const notes=(state.step.purpose||'').split('\n').slice(1);
  return ['Contract term','External data'].find(label=>notes.includes(label+' · '+port.name))||'';
 }
 function drawBusinessRule(){
  const read=$('function-block-read'),block=$('function-block'),rune=state.step.rune;
  block.querySelectorAll('.fr-business,.fr-function-actions').forEach(e=>e.remove());
  block.classList.remove('fr-summarised');
  for(const card of $('input-cards').querySelectorAll(':scope > [data-input]')){
   const port=rune.inputs.find(v=>v.id===card.dataset.input);
   const source=port&&guideSource(port);
   const summary=card.querySelector('summary');
   if(source&&summary&&!summary.querySelector('.fr-guide-source'))summary.append(make('span',source,'fr-guide-source'));
  }
  const editing=scalarEditor.canvasEditing?.();
  if(editing)return;
  const model=simpleRule(rune),area=make('div','','fr-business'),actions=make('div','','fr-function-actions');
  $('edit-calculation').textContent='Advanced editor';
  if(model){
   block.classList.add('fr-summarised');
   const rows=make('div','','fr-terms'),mixed=model.terms.some((t,i)=>i>1&&['divide','multiply'].includes(t.op));
   area.append(make('div',model.comparison?'Return Yes when':mixed?'Calculate in this order':'Calculation','fr-caption'),rows);
   if(model.comparison)rows.classList.add('fr-compare');
   model.terms.forEach((term,index)=>{
    const row=make('div','','fr-term');
    row.append(make('span',model.comparison?(index?'then compare':'Check'):index?signs[term.op]:'Start','fr-symbol'));
    const port=term.id&&model.ports.get(term.id),label=make('strong',term.label);
    if(port){
     const ref=button(port.name,()=>{
      const detail=$('input-cards').querySelector('[data-input="'+CSS.escape(port.id)+'"] > details');
      if(detail){detail.open=true;$('input-cards').dataset.lastTrace=port.id;detail.querySelector('summary')?.focus();drawConnections();}
     },'fr-operand');ref.dataset.input=term.id;row.append(ref);
    }else row.append(label);
    if(model.comparison)row.firstChild.textContent=index===1?comparisons[term.op]:'';
    rows.append(row);
   });
   if(model.bound){
    const b=model.bound,limit=make('div','','fr-limit');
    limit.append(make('strong',b.label+(b.first?' for '+model.terms[0].label:' result')),make('strong',b.value));
    if(!locked())limit.append(button('Edit '+b.label.toLowerCase(),editBound,'quiet'));
    if(b.first)rows.firstElementChild.after(limit);else area.append(limit);
   }
   if(model.guarded.size){
    const names=[...model.guarded].map(id=>model.ports.get(id).name);
    const p=make('p',(names.length===model.ports.size?'If any input is missing':'If any of these inputs is missing ('+names.join(', ')+')')+', return no value.','fr-absence');
    p.dataset.blockInputs=[...model.guarded].join(' ');area.append(p);
   }
  }
  if(!locked()){
   if(guideEligible())actions.append(button('Create with guide',()=>startGuide(),'primary'));
   else if(canGuideEdit(model))actions.append(button(model.comparison?'Edit decision':'Edit calculation',()=>startGuide(model),'quiet'));
   if(history.length)actions.append(button('Undo',undo,'quiet'));
   if(rune.set?.expression?.kind!=='hole')actions.append(button('Review version',()=>reviewVersion(false),'quiet'));
  }
  if(rune.set?.expression?.kind!=='hole')savedExamples(area,model);
  read.after(area);area.after(actions);
 }
 async function reviewVersion(use){
  const owner=state,visit=navigationEpoch;
  try{
   await flush();if(state!==owner||navigationEpoch!==visit)return;
   if(locked()){if(use)return returnToComposition();return;}
   const snapshot=JSON.stringify(state.step),rune=state.step.rune,m=simpleRule(rune);
   context(use?'Review before using this function':'Review version',body=>{
    const box=make('div','','fr-form ws-version');
    box.append(make('h3',state.step.name),make('p',m?ruleLine(m):window.FrielFormulaReading?.text(rune)||state.step.purpose||'Check the detailed logic before saving.'));
    for(const port of rune.inputs)box.append(make('div',[port.name,guideSource(port),compositionContext.sourceLabel(port)||scalarEditor.displayType(port)].filter(Boolean).join(' · '),'fr-review-row'));
    const result=make('div','','fr-review-row ws-output');
    result.append(make('strong',rune.output.name),make('span',scalarEditor.displayType(rune.output)));
    box.append(result);
    if(compositionContext.active())impact(box);
    if(state.findings?.length){
     for(const issue of state.findings.slice(0,4))box.append(make('p',issue.message||issue.description||'Review the unfinished rule.','fr-error'));
     if(!use){box.append(button('Continue editing',closeContext));body.append(box);return;}
    }
    const apply=button(use?(state.findings?.length?'Use unfinished draft':'Use function'):'Save version',async()=>{
     if(state!==owner||JSON.stringify(state.step)!==snapshot||locked()){notice('Reopen the review to check the current draft.');return;}
     if(use){closeContext();returnToComposition();return;}
     apply.disabled=true;
     try{
      const v=await api(path()+'/revisions','POST',{expectedDraftRevision:state.editRevision,definitionHash:state.definitionHash});
      if(v.kind!=='definition')throw Error('Complete the highlighted parts of the function first.');
      if(state!==owner||navigationEpoch!==visit)return;
      closeContext();await reviewSaved(owner.id,v.revision);notice('Version '+v.revision+' saved. Contract testing and approval are separate.','info');
     }catch(e){apply.disabled=false;box.append(make('p',e.message,'fr-error'));}
    },'primary');
    const actions=make('div','','ws-version-actions');
    actions.append(button('Continue editing',closeContext,'quiet'),apply);
    box.append(actions);body.append(box);
   });
  }catch(e){notice(e.message);}
 }


  // The worksheet edits only trees it can reproduce. No parsing of labels or
 // formula text, and no writes when a definition is merely opened.
 const sheetModel=(()=>{
  const types={number:'Number',int:'Whole number',boolean:'Yes or no',date:'Date',string:'Text'};
  // These are named Rune number types. The value passed to Rune is always
  // the decimal fraction for a rate and the quantity in the named currency.
  const measure=(p,r)=>r.localTypes.find(a=>a.id===p?.type&&isMeasure(a))?.name||'';
  const isMeasure=a=>a.kind==='typeAlias'&&a.type==='number'&&!Object.keys(a.constraints||{}).length&&/^(Percentage as fraction|Amount in [A-Z]{3})$/.test(a.name);
  const kind=(p,r)=>measure(p,r)?'number':p?.type;
  const format=(p,r)=>measure(p,r)==='Percentage as fraction'?'Percentage':measure(p,r)||types[p.type];
  const accepts=(p,t,r)=>kind(p,r)===t||t==='number'&&kind(p,r)==='int';
  function declare(r,format,currency){
   if(!['percent','money'].includes(format))return format;
   const name=format==='money'?'Amount in '+currency:'Percentage as fraction';
   let alias=r.localTypes.find(a=>isMeasure(a)&&a.name===name);
   if(!alias){alias={id:uuid(),kind:'typeAlias',name,type:'number',constraints:{}};r.localTypes.push(alias);}
   return alias.id;
  }
  // Only the Rune tree is persistent. Infix ranges support direct manipulation
  // without parsing display names or applying precedence to a stored formula.
  const priority={min:0,max:0,add:1,subtract:1,multiply:2,divide:2};
  const functions={min:'Minimum',max:'Maximum',abs:'Absolute value'};
  const ranges=m=>[...(m.groups||[])].sort((a,b)=>a.start-b.start||b.end-a.end);
  const rows=m=>[...(m.parts||[]),m];
  const allItems=m=>rows(m).flatMap(x=>x.items);
  function fold(m,leaf,combine){
   const stack=[],values=[],groups=ranges(m);
   function reduce(){
    const op=stack.pop(),b=values.pop(),a=values.pop();
    values.push(combine(op,a,b));
   }
   for(let i=0;i<m.items.length;i++){
    if(i){
     const op=m.ops[i-1];
     while(stack.length&&priority[stack.at(-1)]>=priority[op])reduce();
     stack.push(op);
    }
    for(const g of groups)if(g.start===i)stack.push(g);
    values.push(leaf(m.items[i],i));
    for(let j=groups.length-1;j>=0;j--){
     const g=groups[j];if(g.end!==i)continue;
     while(stack.length&&typeof stack.at(-1)==='string')reduce();
     if(stack.pop()!==g)throw Error('Choose values inside one group.');
     if(g.fn==='abs')values.push(combine('abs',values.pop()));
    }
   }
   while(stack.length)reduce();
   return values[0];
  }
  function dimensions(m,r){
   const named=new Map(),currency=u=>u.startsWith('Amount in ');
   let issue='';
   function unit(x){
    return fold(x,v=>v.kind==='alias'?named.get(v.aliasId)||'':measure(r.inputs.find(p=>p.id===v.inputId),r),
     (op,left,right)=>{
      if(op==='abs')return left;
      const a=currency(left),b=currency(right);
      if(op==='multiply'){
       if(a&&b)issue||='Multiply a monetary amount by a number or a percentage.';
       return a?left:b?right:'';
      }
      if(op==='divide'){
       if(b&&!a)issue||='Divide a monetary amount by a number or by an amount in the same currency.';
       if(a&&b&&left!==right)issue||='Use the same currency for both amounts.';
       return b?'':a?left:'';
      }
      if(left&&right&&left!==right)issue||='Choose matching units for these values.';
      return left||right;
     });
   }
   for(const a of m.parts||[])named.set(a.id,unit(a));
   return {unit:unit(m),issue};
  }
  const unitIssue=(m,r)=>['amount','decision'].includes(m.mode)?dimensions(m,r).issue:'';
  const outputUnit=(m,r)=>m.mode==='amount'?dimensions(m,r).unit:'';
  const literal=(kind,value)=>({kind,value}),ref=inputId=>({kind:'reference',inputId});
  const blank=()=>({kind:'hole'}),pair=(kind,left,right)=>({kind,left,right});
  const branch=(when,then,otherwise)=>({kind:'if',rules:[{when,then}],otherwise});
  const same=(a,b)=>window.FrielFormulaReading.sameExpression(a,b);
  const schemaPort=p=>p&&[0,1].includes(p.min)&&p.max===1&&!Object.keys(p.constraints||{}).length;
  const atomType=(item,r)=>item.kind==='reference'?kind(r.inputs.find(p=>p.id===item.inputId),r):item.kind;
  function amountTree(m){
   const zero=()=>literal('number','0');
   const limit=x=>branch(pair(m.limit.op,x,literal('number',m.limit.value)),literal('number',m.limit.value),x);
   const root=fold(m,(v,i)=>!i&&m.limit?.first?limit(v):v,(op,a,b)=>{
    if(op==='abs')return branch(pair('lt',a,zero()),pair('subtract',zero(),a),a);
    if(op==='min'||op==='max')return branch(pair(op==='min'?'lt':'gt',a,b),a,b);
    return pair(op,a,b);
   });
   return m.limit&&!m.limit.first?limit(root):root;
  }
  function loadAmount(e,m,atom,seen){
   m.groups=[];
   function visit(node,parent=0,right=false){
    const start=m.items.length;
    function wrap(fn){m.groups.push({start,end:m.items.length-1,...(fn?{fn}:{})});}
    if(Object.hasOwn(signs,node.kind)){
     const level=priority[node.kind];
     if(!visit(node.left,level))return false;
     m.ops.push(node.kind);
     if(!visit(node.right,level,true))return false;
     if(parent>level||parent===level&&right)wrap();
    }else if(node.kind==='if'&&node.rules?.length===1){
     const {when:w,then:t}=node.rules[0],b=node.otherwise;
     if(!['lt','gt'].includes(w.kind))return false;
     if(same(t,w.left)&&same(b,w.right)){
      const fn=w.kind==='lt'?'min':'max';
      if(!visit(t))return false;
      m.ops.push(fn);
      if(!visit(b))return false;
      wrap(fn);
     }else if(w.kind==='lt'&&same(w.left,b)&&same(w.right,literal('number','0'))&&
      t.kind==='subtract'&&same(t.left,w.right)&&same(t.right,b)){
      if(!visit(b))return false;
      wrap('abs');
     }else return false;
    }else if(node.kind==='alias'?seen.has(node.aliasId):atom(node,'number'))m.items.push(node);
    else return false;
    return true;
   }
   if(!visit(e))return false;
   m.groups.reverse();return true;
  }
  // Bound the expanded if/then representation before assigning occurrence IDs.
  function fits(r){
   let count=0;
   function visit(n,d=0){
    if(!n||typeof n!=='object')return true;
    count+=1+(n.rules?.length||0);
    if(d>32||count>1024)return false;
    return visit(n.left,d+1)&&visit(n.right,d+1)&&visit(n.value,d+1)&&visit(n.otherwise,d+1)&&
     (n.rules||[]).every(b=>visit(b.when,d+1)&&visit(b.then,d+1));
   }
   return r.aliases.every(a=>visit(a.expression))&&visit(r.set.expression);
  }
  // Rune evaluates named expressions before the final assignment. Give
  // each one its own presence check, including earlier optional aliases.
  function named(m,r){
   const optional=new Set();
   const definitions=(m.parts||[]).map(a=>{
    const guards=[],checked=new Set();
    for(const item of a.items){
     const id=item.inputId||item.aliasId;
     if(!id||checked.has(id))continue;
     if(optional.has(id)||r.inputs.some(p=>p.id===id&&!p.min)){
      guards.push({kind:'exists',value:item});checked.add(id);
     }
    }
    let expression=amountTree(a);
    if(guards.length){
     optional.add(a.id);
     expression=branch(guards.reduce((x,y)=>pair('and',x,y)),expression,{kind:'empty',type:'number'});
    }
    return {id:a.id,name:a.name,expression};
   });
   return {definitions,optional};
  }
  function writable(m,r){
   return fits({aliases:named(m,r).definitions,set:{expression:expression(m,r)}});
  }
  function expression(m,r){
   const items=m.items;
   let result=blank();
   if(m.mode==='amount'){
    result=amountTree(m);
   }else if(m.mode==='decision'&&m.op)result=pair(m.op,...items);
   else if(m.mode==='date'&&m.op)result=branch(pair(m.op,...items),...items);
   else if(m.mode==='select')result=branch(...items);
   else if(m.mode==='record')result={kind:'construct',typeId:r.output.type,
    fields:items.map((v,i)=>({fieldId:r.localTypes[0].fields[i].id,expression:v}))};
   const guards=r.inputs.filter(p=>p.min===0).map(p=>({kind:'exists',value:ref(p.id)}));
   if(m.parts?.length)for(const id of named(m,r).optional)guards.push({kind:'exists',value:{kind:'alias',aliasId:id}});
   if(guards.length)result=branch(guards.reduce((a,b)=>pair('and',a,b)),result,{kind:'empty',type:r.output.type});
   return result;
  }
  function write(m,r){
   // Reuse only IDs still owned by the same record. A repeated value in a
   // date selector or clamp always has independent occurrence IDs in Rune.
   function identify(tree,old){
    const e={...tree,nodeId:old?.nodeId||uuid()};
    if(tree.rules){
     const rule=tree.rules[0],saved=old?.rules?.[0];
     e.rules=[{id:saved?.id||uuid(),when:identify(rule.when,saved?.when),then:identify(rule.then,saved?.then)}];
     e.otherwise=identify(tree.otherwise,old?.otherwise);
    }
    for(const k of ['left','right','value'])if(tree[k]&&typeof tree[k]==='object')e[k]=identify(tree[k],old?.[k]);
    if(tree.fields)e.fields=tree.fields.map(f=>({fieldId:f.fieldId,expression:identify(f.expression,old?.fields?.find(o=>o.fieldId===f.fieldId)?.expression)}));
    return e;
   }
   if(m.parts)r.aliases=named(m,r).definitions.map(a=>{
    const old=r.aliases.find(x=>x.id===a.id);
    return {id:a.id,name:a.name,expression:identify(a.expression,old?.expression)};
   });
   r.output.min=r.inputs.some(p=>p.min===0)?0:1;
   r.set.expression=identify(expression(m,r),r.set.expression);
  }
  function read(r){
   if(!schemaPort(r.output)||r.set?.target!==r.output.id||!r.set.expression||
      ['conditions','postconditions','additions'].some(k=>r[k]?.length)||
      !r.inputs.every(p=>schemaPort(p)&&Object.hasOwn(types,kind(p,r)))||
      r.output.min!==(r.inputs.some(p=>!p.min)?0:1))return;
   const m={items:[],ops:[]},out=kind(r.output,r);
   let e=r.set.expression;
   if(!r.output.min){
    if(e.kind!=='if'||e.rules?.length!==1||e.otherwise?.kind!=='empty')return;
    e=e.rules[0].then;
   }
   const atom=(x,t)=>x?.kind==='hole'||(x&&(atomType(x,r)===t||t==='number'&&atomType(x,r)==='int'&&x.kind==='reference')&&
     (x.kind==='reference'||Object.hasOwn(types,x.kind)&&(x.kind!=='number'||decimalText(x.value))));
   const single=e.kind==='if'&&e.rules?.length===1&&e.rules[0];
   function unwrap(x,first){
    const rule=x.kind==='if'&&x.rules?.length===1&&x.rules[0];
    if(m.limit||!rule||!['lt','gt'].includes(rule.when?.kind)||rule.then?.kind!=='number'||
     !decimalText(rule.then.value)||!same(rule.when.right,rule.then)||!same(rule.when.left,x.otherwise))return x;
    m.limit={op:rule.when.kind,value:rule.then.value,first};return x.otherwise;
   }
   if(r.localTypes.some(a=>!isMeasure(a))){
    const t=r.localTypes[0];
    if(r.localTypes.length!==1||t.kind!=='record'||t.conditions?.length||out!==t.id||e.kind!=='construct'||
       t.fields.length!==e.fields?.length||!t.fields.every((f,i)=>schemaPort(f)&&f.min===1&&Object.hasOwn(types,f.type)&&atom(e.fields[i].expression,f.type)))return;
    m.mode='record';m.items=e.fields.map(f=>f.expression);
   }else if(single&&out==='date'&&['lt','gt'].includes(single.when.kind)&&atom(single.then,out)&&atom(e.otherwise,out)){
    m.mode='date';m.op=single.when.kind;m.items=[single.then,e.otherwise];
   }else if(single&&Object.hasOwn(types,out)&&atom(single.when,'boolean')&&atom(single.then,out)&&atom(e.otherwise,out)){
    m.mode='select';m.items=[single.when,single.then,e.otherwise];
   }else if(out==='boolean'&&Object.hasOwn(comparisons,e.kind)&&atom(e.left,'number')&&atom(e.right,'number')){
    m.mode='decision';m.op=e.kind;m.items=[e.left,e.right];
   }else if(e.kind==='hole'&&['boolean','date'].includes(out)){
    m.mode=out==='date'?'date':'decision';m.items=[blank(),blank()];
   }else if(out==='number'){
    m.mode='amount';m.parts=[];
    const seen=new Set();
    for(const a of r.aliases||[]){
     const part={id:a.id,name:a.name,mode:'amount',items:[],ops:[]};
     const body=a.expression?.kind==='if'&&a.expression.otherwise?.kind==='empty'?
      a.expression.rules?.[0]?.then:a.expression;
     if(!a.id||!a.name||!body||seen.has(a.id)||!loadAmount(body,part,atom,seen))return;
     seen.add(a.id);m.parts.push(part);
    }
    if(!same(named(m,r).definitions,r.aliases||[]))return;
    e=unwrap(e,false);
    // Older worksheets can apply a fixed floor to the first operand alone.
    if(!m.limit&&Object.hasOwn(signs,e.kind)){
     e=clone(e);
     let x=e;while(Object.hasOwn(signs,x.left.kind))x=x.left;
     if(x.left.otherwise?.kind==='reference'||x.left.otherwise?.kind==='number'||x.left.otherwise?.kind==='alias'||x.left.otherwise?.kind==='hole')x.left=unwrap(x.left,true);
    }
    if(!loadAmount(e,m,atom,seen))return;
   }else return;
   if(r.aliases?.length&&m.mode!=='amount')return;
   if(!['record','select'].includes(m.mode)&&r.inputs.some(p=>!accepts(p,m.mode==='date'?'date':'number',r)))return;
   if(!same(expression(m,r),r.set.expression))return;
   // Always clone before controls receive a model. A cancelled picker must
   // leave the persisted definition and Undo history byte-for-byte intact.
   return clone(m);
  }
  function label(v,r,values){
   if(v.kind==='hole')return '…';
   if(v.kind==='alias')return values?values[v.aliasId]??'—':r.aliases.find(a=>a.id===v.aliasId)?.name||'Calculation';
   if(v.kind==='reference')return values?values[v.inputId]??'—':r.inputs.find(p=>p.id===v.inputId)?.name;
   return v.kind==='boolean'?v.value?'Yes':'No':v.kind==='string'?'“'+v.value+'”':v.value;
  }
  function print(m,r,values){
   const a=m.items.map(v=>label(v,r,values));
   if(m.mode==='date')return (m.op==='lt'?'Earlier of ':'Later of ')+a.join(' and ');
   if(m.mode==='decision'){
    if(values){
     const test={lt:'less than',le:'at most',eq:'equal to',ge:'at least',gt:'greater than'};
     return 'Is '+a[0]+' '+test[m.op]+' '+a[1]+'?';
    }
    return a[0]+' '+(comparisons[m.op]||'…')+' '+a[1];
   }
   if(m.mode==='record')return a.map((v,i)=>r.localTypes[0].fields[i].name+' = '+v).join(' · ');
   if(m.mode==='select')return (m.items[0].kind==='boolean'?'Fixed answer · '+a[0]:a[0])+
    ' · If Yes, return '+a[1]+'. If No, return '+a[2]+'.';
   const limit=m.limit&&((m.limit.op==='lt'?'minimum ':'maximum ')+m.limit.value);
   if(m.limit?.first)a[0]='('+a[0]+', '+limit+')';
   const groups=ranges(m);
   const text=a.map((value,i)=>{
    const open=groups.filter(g=>g.start===i).map(g=>(functions[g.fn]||'')+'(').join('');
    const close=groups.filter(g=>g.end===i).map(()=>')').join('');
    const op=m.ops[i-1];
    return (i?signs[op]?' '+signs[op]+(values?' ':'\u00a0'):', ':'')+open+value+close;
   }).join('');
   return text+(limit&&!m.limit.first?' · '+limit:'');
  }
  // Exact base-ten previews. Never round with floating-point arithmetic.
  function math(a,op,b){
   const [i,x='']=a.split('.'),[j,y='']=b.split('.');
   const n=op==='multiply'?x.length+y.length:Math.max(x.length,y.length);
   const A=BigInt(i+(op==='multiply'?x:x.padEnd(n,'0'))),B=BigInt(j+(op==='multiply'?y:y.padEnd(n,'0')));
   const v=op==='multiply'?A*B:op==='add'?A+B:A-B;
   const digits=(v<0n?-v:v).toString().padStart(n+1,'0');
   return (v<0n?'-':'')+(n?digits.slice(0,-n)+'.'+digits.slice(-n):digits);
  }
  const valid=(t,v)=>t==='int'?/^-?(?:0|[1-9]\d{0,8})$/.test(v):t==='number'?decimalText(v):t==='boolean'?['true','false'].includes(v):
    t==='date'?/^\d{4}-\d{2}-\d{2}$/.test(v)&&v.slice(0,4)!=='0000'&&!isNaN(Date.parse(v))&&new Date(v).toISOString().startsWith(v):!!v;
  function preview(m,r,samples){
   const inputs={},display={},missing=[],steps=[];
   for(const p of r.inputs){
    const s=samples[p.id]??'';
    if(s===''){if(p.min)missing.push(p.name);continue;}
    if(!valid(kind(p,r),s))return {issue:'Check the value for '+p.name+'.'};
    inputs[p.id]=p.type==='boolean'?s==='true':s;
    display[p.id]=p.type==='boolean'?s==='true'?'Yes':'No':p.type==='string'?'“'+s+'”':s;
   }
   if(allItems(m).some(x=>x.kind==='hole')||m.mode==='record'&&!m.items.length)return {hint:'Complete the rule to see an example.'};
   if(missing.length)return {hint:'To preview, fill in '+missing.join(', ')+'.'};
   const info={inputs,display,steps,line:print(m,r,display)};
   const absent=r.inputs.filter(p=>!p.min&&!Object.hasOwn(inputs,p.id)).map(p=>p.name);
   if(absent.length)return {...info,absent:true,value:'No result',line:'Missing input · '+absent.join(', ')};
   const values=m.items.map(x=>x.kind==='reference'?inputs[x.inputId]:x.value);
   const format=v=>typeof v==='boolean'?v?'Yes':'No':String(v);
   const [a,b,c]=values;
   if(m.mode==='select'){
    const question=m.items[0].kind==='reference'?label(m.items[0],r):'Fixed choice';
    info.value=format(a?b:c);
    info.line=question+' = '+format(a)+' → '+label(m.items[a?1:2],r);
   }
   else if(m.mode==='date')info.value=(m.op==='lt'?a<b:a>b)?a:b;
   else if(m.mode==='decision'){
    const d=compareNumbers(a,b);
    info.value=format(({lt:d<0,gt:d>0,ge:d>=0,le:d<=0,eq:d===0})[m.op]);
   }else if(m.mode==='record')info.fields=m.items.map(x=>label(x,r,display));
   else{
    const clamp=v=>{
     if(v==null)return;
     const l=m.limit,d=compareNumbers(v,l.value);
     const result=(l.op==='lt'?d<0:d>0)?l.value:v;
     steps.push((l.first?'First value':'Final result')+' '+v+' · '+(l.op==='lt'?'minimum ':'maximum ')+l.value+' → '+result);return result;
    };
    // Only display a quotient locally if it terminates exactly and is small.
    // Leave precision-sensitive results to the pinned Rune runtime.
    function divide(a,b){
     const scale=s=>s.split('.')[1]?.length||0;
     const n=BigInt(a.replace('.',''))*10n**BigInt(scale(b));
     const d=BigInt(b.replace('.',''))*10n**BigInt(scale(a));
     const v=n*1000000000000n;
     if(v%d)return;
     const q=v/d;
     const digits=(q<0n?-q:q).toString().padStart(13,'0');
     const result=(q<0n?'-':'')+digits.slice(0,-12)+'.'+digits.slice(-12).replace(/0+$/,'');
     if(result.replace(/\D/g,'').length<=14)return result.replace(/\.$/,'');
    }
    let issue='';
    const evaluate=x=>fold(x,(item,i)=>{
     const v=item.kind==='reference'?inputs[item.inputId]:item.kind==='alias'?display[item.aliasId]:item.value;
     return !i&&x.limit?.first?clamp(v):v;
    },(op,left,right)=>{
     if(op==='divide'&&right!=null&&compareNumbers(right,'0')===0){issue='Cannot divide by zero.';return;}
     if(left==null||right==null&&op!=='abs')return;
     const line=op==='min'?left+' capped at '+right:op==='max'?left+' with a minimum of '+right:
      op==='abs'?'Absolute value of '+left:left+' '+signs[op]+' '+right;
     const value=op==='abs'?left.replace(/^-/,''):op==='min'?compareNumbers(left,right)<0?left:right:
      op==='max'?compareNumbers(left,right)>0?left:right:op==='divide'?divide(left,right):math(left,op,right);
     if(value==null||value.length>64){steps.push(line+' · calculated by Rune');return;}
     if((op==='min'||op==='max')&&value!==left&&compareNumbers(left,value)!==0){
      steps.push((op==='max'?'The minimum raises ':'The maximum reduces ')+left+' to '+value+'.');
     }else steps.push(line+' = '+value);
     return value;
    });
    for(const p of m.parts||[]){
     const value=evaluate(p);display[p.id]=value;
     steps.push(p.name+' = '+(value??print(p,r)));
    }
    const result=evaluate(m);
    if(issue)return {issue};
    if(m.ops.some(k=>k==='min'||k==='max')){
     info.line=fold(m,(item,i)=>{
      const v=label(item,r,display);
      if(!i&&m.limit?.first)return '('+v+' with '+(m.limit.op==='lt'?'a minimum':'a maximum')+' of '+m.limit.value+')';
      return v;
     },(op,left,right)=>{
      if(op==='min'||op==='max')return left+(op==='min'?' capped at ':' with a minimum of ')+right;
      if(op==='abs')return 'Absolute value of '+left;
      return '('+left+' '+signs[op]+' '+right+')';
     });
     if(m.limit&&!m.limit.first)info.line+=(m.limit.op==='lt'?' with a minimum of ':' capped at ')+m.limit.value;
    }else info.line=print(m,r,display);
    if(result==null)return {...info,line:print(m,r),native:true};
    info.value=m.limit&&!m.limit.first?clamp(result):result;
   }
   return info;
  }
  return {ranges,functions,rows,allItems,writable,fold,kind,accepts,declare,measure,isMeasure,format,unitIssue,outputUnit,read,write,types,blank,literal,ref,print,preview,valid,atomType,label};
 })();

  function guideEligible(){
  const r=state?.step.rune;
  return !locked()&&['native-connected/7','native-connected/9'].includes(state?.featureProfile)&&!r.inputs.length&&r.set.expression.kind==='hole'&&
   !r.localTypes.length&&!r.aliases.length&&!r.conditions.length&&!r.postconditions.length&&!r.additions.length;
 }
 function canGuideEdit(model){return !!model&&['native-connected/7','native-connected/9'].includes(state.featureProfile)&&!!sheetModel.read(state.step.rune);}
 function focusBusinessEditor(){
  const target=$('worksheet')?.querySelector('button,input')||$('function-block').querySelector('.fr-limit button,.fr-function-actions button')||$('edit-calculation');
  target.focus();
 }
 const sheetIntents=[
  ['amount','Calculate an amount','Add fees, apply a rate or cap a payment.','M4 7h8M8 3v8M15 7h5M5 15l5 5M5 20l5-5M15 16h5M15 19h5'],
  ['decision','Determine eligibility','Check whether an amount meets a threshold.','M4 12l5 5L20 6'],
  ['select','Choose between alternatives','Choose a result for Yes and another for No.','M5 5h4c5 0 3 14 9 14h2m-3-3 3 3-3 3M5 19h4c5 0 3-14 9-14h2m-3-3 3 3-3 3'],
  ['date','Choose a date','Take the earlier or later of two dates.','M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 10h18M8 3v4m8-4v4m-8 8h3'],
  ['record','Return several values','Give an amount and a date together.','M4 5h16v14H4zM4 10h16M4 15h16M10 10v9'],
  ['advanced','Write a custom rule','Combine conditions, lists and calculations.','M8 5 2 12l6 7m8-14 6 7-6 7M14 3l-4 18']
 ];
 function startGuide(existing=null,beforeCreate=false){
  if(!beforeCreate&&locked())return;
  if(existing){worksheet.toggle(false);return;}
  if(!beforeCreate&&!guideEligible())return;
  const owner=state;
  context(beforeCreate?'What should this function do?':'What should this step do?',body=>{
   if(beforeCreate){
    $('context-editor').addEventListener('close',()=>{
      if(!creatingFunction&&!state&&!chosenStarter)location.replace('/?desk=functions');
    },{once:true});
   }
   const choices=make('div','','fr-choices');choices.id='fr-guide';
   for(const [key,label,help,pathData] of sheetIntents){
    const b=button('',()=>{
     if(beforeCreate){
      if(creatingFunction)return;
      chosenStarter=key;closeContext();createNewFunction(false,key);return;
     }
     if(state!==owner||!guideEligible())return;
     closeContext();worksheet.start(key);
    },'fr-choice');
    const copy=make('span','','ws-choice-copy'),icon=make('span','','ws-choice-icon'),arrow=make('span','›','ws-choice-arrow');
    icon.setAttribute('aria-hidden','true');arrow.setAttribute('aria-hidden','true');
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),path=document.createElementNS(svg.namespaceURI,'path');
    svg.setAttribute('viewBox','0 0 24 24');path.setAttribute('d',pathData);svg.append(path);icon.append(svg);
    copy.append(make('strong',label),make('small',help));
    b.append(icon,copy,arrow);choices.append(b);
   }
   body.append(choices);
   if(beforeCreate)body.append(button('Cancel',()=>closeContext(),'quiet'));
  });
  $('fr-guide').firstChild.focus();
 }

 // One editor for every connected Rune function. Only the typed definition is saved.
 const worksheet=(()=>{
  const bar=$('sheet-actions'),root=$('worksheet'),tools=$('sheet-tools'),back=$('sheet-exit');
  const details=document.querySelector('#builder .builder-details');
  const S=()=>state.step,R=()=>S().rune,A=()=>scalarEditor,C=()=>A().collections();
  const connected=()=>compositionContext.active();
  const assisted=()=>!!state&&(assistedId===state.id||connected()&&origin.assisted===true&&origin.attachment?.functionId===state.id);
  const box=(cls,...parts)=>{const b=make('div','',cls);b.append(...parts);return b;};
  const row=(...parts)=>box('oe-row',...parts),small=text=>make('span',text,'oe-note');
  const link=(label,run,cls='oe-link',description='')=>{
   const b=button(label,run,cls);if(description){b.title=description;b.setAttribute('aria-label',description);}return b;
  };
  const disclosure=(label,...items)=>{const d=make('details','','oe-fold');d.append(make('summary',label),...items);return d;};
  const choice=(title,help,run)=>{const b=link(title,run,'oe-choice');if(help)b.append(small(help));return b;};
  const field=(name,placeholder='',value='')=>{
   const input=make('input');input.placeholder=placeholder;input.setAttribute('aria-label',name);
   input.value=value;input.maxLength=120;input.autocomplete='off';return input;
  };
  const select=(label,options,initial)=>{
   const control=make('select');control.setAttribute('aria-label',label);
   for(const [k,t] of Object.entries(options))control.append(new Option(t,k));
   if(initial in options)control.value=initial;return control;
  };
  const form=(host,title,label,submit)=>{
   const error=make('p','','oe-error');error.setAttribute('role','alert');
   const f=make('form','','oe-form'),actions=row(button(label,()=>f.requestSubmit(),'primary'),link('Cancel',closeContext));
   f.append(title,error,actions);host.append(f);
   f.onsubmit=e=>{
    e.preventDefault();
    if(!f.isConnected||!$('context-editor').open||locked())return;
    error.textContent='';const issue=submit();if(issue)error.textContent=issue;
   };return f;
  };
  let owner,review,testing,trial,focus,lastKey,problem,draftName,renaming,replaying=false,changing=false,recovery=null;
  let redo=[],hint='',targetId='',expanded=new Set(),currentCase=new Map(),named=false,dirtyName=false,derivedType='';
  const storage=suffix=>'friel.editor.'+state.id+'.'+suffix;
  const parked=()=>origin&&'friel.parked.'+origin.compositionId+'.'+origin.occurrenceId;
  // Retain an interrupted tab edit separately from the server draft. Never apply a
  // cached definition over a newer revision, even when the displayed name matches.
  function checkpoint(){
   if(state!==owner||locked()||!['native-connected/7','native-connected/9'].includes(state.featureProfile))return;
   try{
    const key=storage('unsaved');
    if(savedGeneration===generation){
     sessionStorage.removeItem(key);
     // Tab-local, bounded and pinned to the exact draft. Never apply on load.
     const last=redo.at(-1);
     if(last?.kind==='definition')sessionStorage.setItem(storage('redo'),JSON.stringify({revision:state.editRevision,hash:state.definitionHash,last}));
     else sessionStorage.removeItem(storage('redo'));
    }
    else sessionStorage.setItem(key,JSON.stringify({revision:state.editRevision,hash:state.definitionHash,step:S(),restoredFrom:pendingRestorations}));
   }catch{notice('This tab cannot keep a recovery copy. Wait for Draft saved before leaving.');}
  }
  function recoverPanel(){
   const saved=recovery,canRestore=state.editRevision===saved.revision&&state.definitionHash===saved.hash&&generation===savedGeneration;
   const line=box('oe-recover',make('strong',canRestore?'An interrupted edit is available':'The saved draft has changed'),
    small(canRestore?'Restoring edits only changes this draft. Review before adding it to a step.':'Your earlier work is shown below. The latest saved rule stays in place.'));
   line.append(disclosure('See the earlier edit',make('p',saved.step.rune.output.name+' = '+text(saved.step.rune.set.expression,saved.step.rune))));
   const actions=row();
   if(canRestore)actions.append(link('Restore edit',()=>{
    if(saved!==recovery||saved.hash!==state.definitionHash||saved.revision!==state.editRevision||savedGeneration!==generation)return;
    recovery=null;pendingRestorations=clone(saved.restoredFrom||{});
    named=saved.step.rune.output.name!=='Result'||!!origin?.attachment;
    renaming=!named;draftName=named?saved.step.rune.output.name:'';
    mutate(step=>Object.assign(step,clone(saved.step)));
   },'oe-soft'));
   actions.append(link('Keep saved version',()=>{recovery=null;sessionStorage.removeItem(storage('unsaved'));redraw();}));
   line.append(actions);return line;
  }
  function markDraft(){
   if(connected()&&!origin.attachment&&!locked())sessionStorage.setItem(parked(),state.id);
  }
  function reset(){
   owner=state;review=null;testing=false;trial={};focus=lastKey=problem=targetId='';nameProblem=false;redo=[];expanded.clear();currentCase.clear();
   const pending=readNavigationContext(storage('redo'));
   if(!locked()&&pending?.revision===state.editRevision&&pending.hash===state.definitionHash&&pending.last?.value?.id===S().id)redo.push(pending.last);
   hint=sessionStorage.getItem(storage('starter'))||'';
   derivedType='';
   named=!!origin?.attachment||locked()||R().output.name!=='Result'||!!sessionStorage.getItem(storage('named'));
   const unfinished=readNavigationContext(storage('label'));
   dirtyName=!locked()&&unfinished&&unfinished.id===R().output.id&&unfinished.previous===R().output.name;
   if(unfinished&&!dirtyName&&!locked())problem='The saved name has changed. Your earlier entry was “'+unfinished.value+'”.';
   renaming=!named||dirtyName;draftName=dirtyName?unfinished.value:named?R().output.name:'';
   const cached=locked()?null:readNavigationContext(storage('unsaved'));
   recovery=cached?.step?.id===S().id&&cached.step.rune?.output?.id===R().output.id&&JSON.stringify(cached.step)!==JSON.stringify(S())?cached:null;
   details.open=false;markDraft();
  }
  function start(id){
   hint=id;sessionStorage.setItem(storage('starter'),id);
   const r=R(),root=r.set.expression;
   if(root.kind!=='hole')return;
   const name=origin?.design?.output;
   mutate(step=>{
    if(name){r.output.name=name.slice(0,120);named=true;renaming=false;}
    if(id==='decision'){r.output.type='boolean';Object.assign(root,{kind:'ge',left:hole(),right:hole()});}
    if(id==='date')r.output.type='date';
    if(id==='select')Object.assign(root,decision());
    if(id==='record'){
     const type={kind:'record',id:uuid(),name:name||'Summary',fields:[],conditions:[]};
     r.localTypes.push(type);r.output.type=type.id;Object.assign(root,{kind:'construct',typeId:type.id,fields:[]});
    }
   });
  }
  const openEntry=()=>!!state&&state===owner&&!!dirtyName;
  function storeLabel(){
   if(!openEntry())sessionStorage.removeItem(storage('label'));
   else sessionStorage.setItem(storage('label'),JSON.stringify({value:draftName,id:R().output.id,previous:R().output.name}));
   renderSave();
  }
  let nameProblem=false;
  function placeProblem(note){
   const input=$('ws-result'),local=input&&problem&&nameProblem;
   if(input){
    if(local){
     if(input.nextElementSibling!==note)input.after(note);
     input.setAttribute('aria-invalid','true');
     input.setAttribute('aria-describedby',note.id);
    }else{
     input.removeAttribute('aria-invalid');
     input.removeAttribute('aria-describedby');
    }
   }
   if(!local&&note.parentElement!==root)root.prepend(note);
   note.hidden=!problem;
   if(note.textContent!==problem)note.textContent=problem;
  }
  function message(text,anchor){
   problem=text;nameProblem=!!text&&anchor==='ws-result';
   const n=$('ws-problem');if(n)placeProblem(n);
   if(anchor)$(anchor)?.focus();
   if(text&&(!anchor||nameProblem))n?.scrollIntoView({block:'nearest'});
  }
  const duplicate=(text,id)=>[...R().inputs,...R().aliases,R().output].some(p=>p.id!==id&&p.name.trim().toLowerCase()===text.toLowerCase());
  function commitName(){
   const name=draftName.trim(),out=R().output;
   if(name.length>120){message('Shorten the output name to 120 characters. Your full entry is still here.','ws-result');return false;}
   if(!name||duplicate(name,out.id)){message(!name?'Give the output a name.':'Choose a name different from your inputs and named calculations.','ws-result');return false;}
   message('');
   renaming=dirtyName=false;named=true;sessionStorage.setItem(storage('named'),'1');storeLabel();
   focus='ws-rename';lastKey='';
   if(out.name===name){renderSheet();return true;}
   mutate(s=>{
    const local=s.rune.localTypes.find(t=>t.id===out.type&&t.kind==='record'&&t.name===out.name);
    if(local&&!s.rune.inputs.some(p=>p.type===local.id))local.name=name;
    out.name=name;
    if(!connected()&&s.name==='Untitled function'){s.name=name;if(!s.purpose||s.purpose==='Untitled function')s.purpose=name;}
   });
   return true;
  }
  function cancelName(){
   renaming=dirtyName=false;draftName=named?R().output.name:'';storeLabel();message('');redraw('ws-rename');
  }
  function stop(){return openEntry()&&!commitName();}
  function redraw(id=''){lastKey='';focus=id;renderSheet();}
  function invalidate(){
   if(!trial)return;
   if(trial.last)trial.stale=true;trial.last=trial.selected=null;
   if(trial.data){
    const old=trial.signature||[];
    for(const p of R().inputs)if(!old.some(q=>q.id===p.id&&q.type===p.type&&q.max===p.max&&q.unit===sheetModel.measure(p,R())))delete trial.data.inputs[p.id];
    if(trial.output!==JSON.stringify([R().output.type,R().output.min,R().output.max,R().localTypes]))trial.data={inputs:trial.data.inputs};
   }
   testing=false;
  }
  async function travel(forward){
   if(locked()||review||testing||replaying||returningToComposition)return;
   if(openEntry()){cancelName();return;}
   const stack=forward?redo:history;
   if(!stack.length)return;
   replaying=true;const current=clone(S()),oldOwner=state;
   try{
    await flush();if(state!==oldOwner||JSON.stringify(current)!==JSON.stringify(S()))return;
    if(forward)history.push(redo.pop());
    const prior=history.at(-1);
    await undo();
    if(state===oldOwner&&prior?.kind==='definition'&&S()===prior.value){
     (forward?history:redo).push({kind:'definition',value:current});
     named=!!origin?.attachment||R().output.name!=='Result';
     sessionStorage[named?'setItem':'removeItem'](storage('named'),'1');
     renaming=!named;draftName=named?R().output.name:'';redraw();
     const applied=generation;
     await flush();
     if(state===oldOwner&&generation===applied&&savedGeneration===applied){
      announce(forward?'Change redone and saved.':'Change undone and saved.');
     }
    }
   }catch(e){message(saveError?'This change is still unsaved. Retry saving before leaving.':e.message);}finally{replaying=false;}
  }
  const arithmetic={add:'＋ Add',subtract:'− Subtract',multiply:'× Multiply',divide:'÷ Divide'};
  const comparisons={eq:'= Equals',ne:'≠ Does not equal',lt:'< Less than',le:'≤ At most',gt:'> Greater than',ge:'≥ At least'};
  const logic={and:'All conditions',or:'Any condition'};
  const symbols={add:'+',subtract:'−',multiply:'×',divide:'÷',concat:'joined with',eq:'=',ne:'≠',lt:'<',le:'≤',gt:'>',ge:'≥',and:'and',or:'or'};
  const listOps={filter:'Filter items',extract:'Calculate for each item',count:'Count items',sum:'Sum items',group:'Group by a value',onlyElement:'Require exactly one'};
  const unary={not:'Reverse yes and no',exists:'Has a value',absent:'Is missing',halfUp:'Round half up',...listOps};
  const literals={number:'Number',int:'Whole number',boolean:'Yes or no',string:'Text',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date and time with zone'};
  const many=p=>p?.max==='*'||p?.max>1;
  const point=(kind,props={})=>({kind,nodeId:uuid(),...props});
  const reference=p=>point('reference',{inputId:p.id});
  const decision=(otherwise=hole())=>({kind:'if',rules:[{id:uuid(),when:hole(),then:hole()}],otherwise});
  const pair=(kind,left=hole(),right=hole())=>point(kind,{left,right});
  const decl=(id,r=R())=>r.localTypes.find(t=>t.id===id);
  function describe(p,r=R()){
   const name=sheetModel.format(p,r)||literals[p.type]||decl(p.type,r)?.name||'Choose a type';
   const unit=connected()&&typeof origin?.outputUnit==='string'?(p.id===r.output.id?origin.outputUnit:origin.inputUnits?.[p.id]):'';
   return (many(p)?'List · ':'')+name+(typeof unit==='string'&&unit?' · '+unit:'');
  }
  const visit=(root,predicate)=>{const out=[];A().walk(root,e=>{if(predicate(e))out.push(e);});return out;};
  const matches=predicate=>A().roots().flatMap(root=>visit(root,predicate));
  const gaps=()=>matches(e=>e.kind==='hole');
  const uses=id=>matches(e=>e.inputId===id||e.aliasId===id);
  const nested=(e,child)=>visit(e,n=>n.nodeId===child.nodeId).length>0;
  const recordChecks=()=>R().localTypes.flatMap(type=>type.conditions||[]);
  const recordScope=e=>R().localTypes.find(type=>type.conditions?.some(c=>nested(c.expression,e)));
  function text(e,r=R(),depth=0){
   if(!e||e.kind==='hole')return '…';
   const sub=x=>text(x,r,depth+1),k=e.kind;
   if(e.left){
    const operand=v=>['if','switch'].includes(v?.kind)?'('+sub(v)+')':sub(v);
    return (depth?'(':'')+operand(e.left)+' '+symbols[k]+' '+operand(e.right)+(depth?')':'');
   }
   if(k==='reference')return r.inputs.find(p=>p.id===e.inputId)?.name||'Missing input';
   if(k==='alias')return r.aliases.find(p=>p.id===e.aliasId)?.name||'Missing calculation';
   if(k==='result')return r.output.name;
   if(k==='boolean')return e.value?'Yes':'No';
   if(k==='string')return '“'+e.value+'”';
   if(k in literals)return e.value;
   if(k==='item')return [...(r.aliases||[]),r.set].some(part=>visit(part.expression,v=>v.kind==='group'&&v.groupId===e.itemId).length)?'Rows in this group':'Current item';
   if(k==='self')return 'This record';
   if(k==='empty')return 'No result';
   if(k==='member')return decl(e.enumId,r)?.members.find(m=>m.id===e.memberId)?.name||'Option';
   if(k==='if'&&e.rules.length===1){
    const {when:w,then:t}=e.rules[0],other=e.otherwise,same=window.FrielFormulaReading.sameExpression;
    if(['lt','gt'].includes(w.kind)&&same(w.left,t)&&same(w.right,other))
     return (w.kind==='lt'?'Lower of ':'Higher of ')+'('+sub(w.left)+', '+sub(w.right)+')';
    if(w.kind==='lt'&&w.right.kind==='number'&&w.right.value==='0'&&t.kind==='subtract'&&same(w.right,t.left)&&same(w.left,t.right)&&same(w.left,other))
     return 'Absolute value of '+sub(w.left);
   }
   if(k==='if')return e.rules.map((c,i)=>(i?'Otherwise, if ':'If ')+sub(c.when)+', return '+sub(c.then)).join('. ')+'. Otherwise return '+sub(e.otherwise);
   if(k==='field')return sub(e.value)+' · '+r.localTypes.flatMap(t=>t.fields||[]).find(f=>f.id===e.fieldId)?.name;
   if(k==='construct')return e.fields.map(f=>(decl(e.typeId,r)?.fields||decl(e.typeId,r)?.alternatives||[]).find(d=>d.id===f.fieldId)?.name+' = '+sub(f.expression)).join(', ')||'Add fields';
   if(k==='switch')return 'Choose by '+sub(e.value)+' · '+e.cases.map(c=>{
    const alt=r.localTypes.flatMap(t=>t.alternatives||[]).find(a=>a.id===c.alternativeId);
    return (decl(alt?.type,r)?.name||'Alternative')+' → '+sub(c.expression);
   }).join(' / ')+' · otherwise '+sub(e.otherwise);
   if(k==='halfUp')return 'Round '+sub(e.value)+' to '+e.scale+' places';
   if(k==='filter')return 'Keep '+sub(e.source)+' where '+sub(e.predicate);
   if(k==='group')return 'Group '+sub(e.source)+' by '+sub(e.key)+' and return '+sub(e.expression);
   if(k==='extract')return 'For each of '+sub(e.source)+' return '+sub(e.expression);
   return (unary[k]||k)+(e.value?' ('+sub(e.value)+')':'');
  }
  // Keep the original type IDs on references and fields, including measured numbers.
  // Operations may change the result type but never convert currencies or round.
  let inference=null;
  function infer(e){
   if(!e)return {};
   const first=!inference;
   if(first)inference=new Map();
   try{
    if(inference.has(e))return inference.get(e);
    inference.set(e,{issue:'Review this circular calculation and choose an earlier value.'});
    const v=measureExpression(e);inference.set(e,v);return v;
   }finally{if(first)inference=null;}
  }
  function measureExpression(e){
   if(!e||e.kind==='hole')return {};
   const k=e.kind;
   if(k==='alias')return infer(R().aliases.find(a=>a.id===e.aliasId)?.expression);
   if(k==='if'||k==='switch'){
    const guardIssue=e.rules?.map(b=>infer(b.when)).find(g=>g.issue||g.type&&base(g)!=='boolean');
    // A successful presence check proves only the value it checks on that path.
    // Keep the input optional elsewhere, including a different branch or field.
    const whenPresent=(expression,test,kind)=>{
     const shape=infer(expression);
     if(shape.min!==0||many(shape)||test?.kind!==kind||!test.value||
        !window.FrielFormulaReading.sameExpression(test.value,expression))return shape;
     return {...shape,min:1};
    };
    const values=k==='switch'?[...e.cases.map(b=>b.expression),e.otherwise].map(infer):
     [...e.rules.map(b=>whenPresent(b.then,b.when,'exists')),
      whenPresent(e.otherwise,e.rules.find(b=>b.when.kind==='absent'&&b.when.value&&
       window.FrielFormulaReading.sameExpression(b.when.value,e.otherwise))?.when,'absent')];
    const good=values.filter(p=>p.type&&!p.absent);
    const first=good.find(p=>sheetModel.measure(p,R()))||good[0]||values[0];
    const conflict=good.find(p=>base(p)!==base(first)&&![base(p),base(first)].every(t=>['int','number'].includes(t))||many(p)!==many(first)||unitConflict(first,p));
    return {...first,type:base(first)==='int'&&good.some(p=>base(p)==='number')?'number':first.type,min:values.some(p=>p.min===0)?0:first.min,issue:guardIssue?.issue||(guardIssue?'Use a yes or no answer or a comparison as the condition.':'')||values.find(p=>p.issue)?.issue||(conflict?'Give each outcome the same type and unit.':'')};
   }
   if(k==='empty')return {type:e.type,min:0,max:1,absent:true};
   if(e.left){
    const a=infer(e.left),b=infer(e.right),x=sheetModel.measure(a,R()),y=sheetModel.measure(b,R());
    const money=t=>t.startsWith('Amount in ');
    let issue=a.issue||b.issue||'',type=k==='concat'?'string':k in arithmetic?'number':'boolean';
    if(many(a)||many(b))issue||='Choose how to use this list first. Count, filter or sum its items.';
    if(k in arithmetic){
     if([a,b].some(p=>p.type&&!['number','int'].includes(base(p))))issue||='Use numbers for this calculation.';
     if(k==='multiply'){
      if(money(x)&&money(y))issue||='Multiply an amount by a number or percentage.';
      if(money(x)||money(y))type=money(x)?a.type:b.type;
     }else if(k==='divide'){
      if(money(y)&&!money(x)&&a.type)issue||='Divide by a number or use two amounts in the same currency.';
      if(money(y)&&money(x))issue||=unitConflict(a,b);
      if(!money(y)&&money(x))type=a.type;
      if(['number','int'].includes(e.right.kind)&&/^[-+]?(?:0+(?:\.0*)?|\.0+)$/.test(e.right.value))issue||='Choose a divisor other than zero.';
     }else{issue||=unitConflict(a,b);type=x?a.type:y?b.type:'number';}
    }else if(k in comparisons){
     issue||=unitConflict(a,b);
     if(!['eq','ne'].includes(k)&&[a,b].some(v=>v.type&&!['number','int','date','zonedDateTime'].includes(base(v))))issue||='Only numbers, dates and zoned times can be ordered. Use Equals or Does not equal for this value.';
     if(a.type&&b.type&&base(a)!==base(b)&&![base(a),base(b)].every(t=>['int','number'].includes(t)))issue||='Compare two values of the same kind.';
    }else if(k in logic&&[a,b].some(p=>p.type&&base(p)!=='boolean'))issue||='Use a yes or no answer or a comparison for each condition.';
    return {type,min:1,max:1,issue};
   }
   if(k==='filter'||k==='extract'||k==='group'){
    const source=infer(e.source),result=k==='filter'?source:infer(e.expression);
    const condition=e.predicate&&infer(e.predicate);
    const group=e.key&&infer(e.key);
    const keyIssue=group?.type&&(!['string','int','date'].includes(base(group))||many(group)||group.min===0)?'Choose a required text, whole number or date to group these items.':'';
    const issue=keyIssue||source.issue||result.issue||condition?.issue||(condition?.type&&base(condition)!=='boolean'?'Use a condition to decide which items to keep.':'');
    return {type:result.type,min:0,max:source.max||'*',issue};
   }
   if(k==='halfUp'||k==='sum'){const v=infer(e.value);return {type:sheetModel.measure(v,R())?v.type:'number',min:1,max:1,issue:v.issue};}
   if(k==='construct'){
    const fields=decl(e.typeId)?.fields||[];
    for(const entry of e.fields){
     const p=fields.find(f=>f.id===entry.fieldId),v=infer(entry.expression);
     const issue=v.issue||unitConflict(p,v);
     if(issue)return {type:e.typeId,issue};
    }
    return {type:e.typeId,min:1,max:1};
   }
   return C().info(e);
  }
  const base=p=>A().local().base(p?.type)||'';
  function unitConflict(a,b){
   const l=sheetModel.measure(a,R()),r=sheetModel.measure(b,R());
   return l&&r&&l!==r?l+' and '+r+' cannot be combined here. Choose matching units or supply an explicit conversion.':'';
  }
  function derive(){
   const r=R(),p=infer(r.set.expression),out=r.output;
   if(!p.type||p.issue||p.absent||p.type==='numeric')return;
   const inferred=derivedType===out.type&&!origin?.attachment&&!!decl(out.type);
   if(!Object.keys(out.constraints||{}).length&&(!decl(out.type)||sheetModel.measure(out,r)||out.type===p.type||inferred)){
    if(p.type!==out.type)derivedType=decl(p.type)?p.type:'';
    out.type=p.type;
    if(!r.additions.length){
     if(many(p)){out.max=p.max;out.min=p.min??0;}
     else if(out.max===1||hint){out.max=1;if(p.min===0)out.min=0;else if(hint&&!origin?.attachment)out.min=1;}
    }
   }
  }
  function change(fn,next='',links=[]){
   if(locked()||review||testing||owner!==state||returningToComposition)return;
   if(links.length&&!compositionContext.ready())return message('Wait for the step connections to load.');
   closeContext();problem='';lastKey='';focus=next;targetId='';
   mutate(s=>{fn(s.rune);derive();});
   if(links.length)compositionContext.stageGuided(links);
  }
  function assign(target,value){
   const id=target.nodeId;for(const key of Object.keys(target))delete target[key];
   Object.assign(target,value,{nodeId:id});
  }
  function fit(e,value){
   if(!A().shapeFits(e.nodeId,value))return false;
   return true;
  }
  function put(e,value){
   if(!fit(e,value))return;
   const id=e.nodeId;
   const issue=testCandidate(e,clone(value));
   if(issue)return warn(issue);
   change(()=>assign(e,value),'pick-'+id);
  }
  function warn(msg){
   if(!$('context-editor').open)return message(msg);
   const b=$('context-body');let p=b.querySelector('.oe-error');
   if(!p){p=make('p','','oe-error');p.setAttribute('role','alert');b.prepend(p);}
   p.textContent=msg;p.scrollIntoView({block:'nearest'});
  }
  function expected(e){
   const p=A().parentOf(e.nodeId);
   if(!p&&R().set.expression===e)return hint==='date'?'date':'';
   if(p?.kind==='if'&&!p.rules.some(r=>r.when===e))return base(infer(p));
   if(p?.kind in comparisons)return base(infer(p.left===e?p.right:p.left));
   return A().expected(e.nodeId);
  }
  // Stage complete local types in the input form. Cancelling must not leave
  // unnamed ports, empty definitions or placeholder inputs on the contract.
  function numericLimits(type,minimum,maximum){
   const limits={};
   for(const [key,value] of [['min',minimum.trim()],['max',maximum.trim()]]){
    if(!value)continue;
    if(type==='int'?!/^-?(?:0|[1-9]\d{0,8})$/.test(value):!validDecimal(value))throw Error('Use '+(type==='int'?'whole numbers':'numbers')+' for the limits.');
    limits[key]=value;
   }
   if(limits.min&&limits.max&&compareNumbers(limits.min,limits.max)>0)throw Error('The minimum must be no greater than the maximum.');
   return limits;
  }
  function editLimits(port,type){
   const names=[...R().inputs,R().output,...R().localTypes.flatMap(t=>t.fields||[])].filter(p=>p.type===type.id).map(p=>p.name);
   context('Limits for '+type.name,body=>{
    const low=field('Minimum value','No minimum',type.constraints?.min??'');
    const high=field('Maximum value','No maximum',type.constraints?.max??'');
    low.removeAttribute('maxlength');high.removeAttribute('maxlength');
    const affected=small('Changes apply to every use of this type, including '+names.join(', ')+'. Copies keep their own limits.');
    form(body,box('oe-stack',affected,box('oe-labelled','Minimum',low),box('oe-labelled','Maximum',high)),'Save limits',()=>{
     const next={...type.constraints};
     delete next.min;delete next.max;
     try{Object.assign(next,numericLimits(type.type,low.value,high.value));}catch(e){return e.message;}
     change(()=>type.constraints=next,'use-'+port.id);
    });
   });
  }
  function inputStructure(){
   const node=box('oe-stack'),values=field('Options','Open, Closed, Disputed'),typeName=field('Type name','e.g. Grace period');
   const kind=select('Underlying value',literals,'int'),min=field('Minimum value','Minimum'),max=field('Maximum value','Maximum');
   const forms=box('oe-stack'),record=box('oe-stack'),copy=make('input'),copyLabel=make('label','','oe-check');
   copy.type='checkbox';copyLabel.append(copy,make('span','Make a separate copy with its own rules'));
   const account=small('');
   const controls=box('oe-stack',typeName,kind,row(min,max),small('Limits are inclusive. Leave them blank when no limit is agreed.'));
   const optionSet=box('oe-labelled','Options separated by commas',values);
   function addFieldTo(host){
    const title=field('Field name','Field name'),type=select('Field type',literals,'number');
    const line=row(title,type,link('Remove',()=>line.remove(),'oe-link','Remove field'));
    line.classList.add('oe-local-field');host.append(line);
   }
   function addForm(){
    const title=field('Form name','e.g. Cash payment'),entries=box('oe-stack');
    const item=box('oe-local-form',row(title,link('Remove form',()=>item.remove())),entries,link('+ Add field',()=>addFieldTo(entries)));
    forms.append(item);addFieldTo(entries);
   }
   addFieldTo(record);addForm();addForm();
   const recordSetup=box('oe-stack',small('Keep related information together. For example, an invoice can have an amount and a date.'),record,link('+ Add field',()=>addFieldTo(record)));
   const optionsSetup=box('oe-stack',small('The user supplies one form. Give each alternative a name and its own fields.'),forms,link('+ Add alternative',addForm));
   const showBounds=()=>{min.parentElement.hidden=!['int','number'].includes(kind.value);};
   kind.onchange=showBounds;
   node.append(account,optionSet,controls,recordSetup,optionsSetup,copyLabel);
   function show(t){
    const saved=decl(t),cloneable=saved?.kind==='typeAlias'&&!sheetModel.isMeasure(saved);
    optionSet.hidden=t!=='enum';controls.hidden=t!=='typeAlias';
    recordSetup.hidden=t!=='record';optionsSetup.hidden=t!=='choice';copyLabel.hidden=!cloneable;
    account.hidden=!saved;
    if(saved)account.textContent='Uses '+saved.name+' from this function. Changes to the shared definition affect every use.';
    node.hidden=!saved&&!['record','enum','typeAlias','choice'].includes(t);
   }
   function declare(r,t,name){
    const existing=decl(t,r);
    const names=new Set(r.localTypes.map(d=>d.name.toLowerCase()));
    function local(kind,label,extra){
     if(!label||names.has(label.toLowerCase()))throw Error('Choose a distinct name for each form and reusable type.');
     names.add(label.toLowerCase());
     const type={kind,name:label,id:uuid(),...extra};r.localTypes.push(type);return type.id;
    }
    function createRecord(title,host){
     const fields=[...host.children].map(el=>({name:el.querySelector('input').value.trim(),id:uuid(),type:el.querySelector('select').value,min:1,max:1}));
     if(!fields.length||fields.some(f=>!f.name)||new Set(fields.map(f=>f.name.toLowerCase())).size!==fields.length)throw Error('Give each field a distinct name. Each form needs at least one field.');
     return local('record',title,{fields,conditions:[]});
    }
    if(t==='enum'){
     const options=values.value.split(',').map(v=>v.trim());
     if(options.some(v=>!v)||new Set(options.map(v=>v.toLowerCase())).size!==options.length)throw Error('Enter distinct options separated by commas.');
     return local('enum',name,{members:options.map(name=>({id:uuid(),name}))});
    }
    if(t==='record')return createRecord(name,record);
    if(t==='choice'){
     if(forms.children.length<2)throw Error('Choose at least two alternative forms.');
     const alternatives=[...forms.children].map(form=>({id:uuid(),type:createRecord(form.querySelector('input').value.trim(),form.children[1])}));
     return local('choice',name,{alternatives});
    }
    if(t==='typeAlias'){
     const type=kind.value,constraints=['int','number'].includes(type)?numericLimits(type,min.value,max.value):{};
     return local('typeAlias',typeName.value.trim(),{type,constraints});
    }
    if(existing?.kind==='typeAlias'&&!copyLabel.hidden&&copy.checked)return local('typeAlias',name,{type:existing.type,constraints:clone(existing.constraints||{})});
    return t;
   }
   return {node,show,declare};
  }
  function newInput(e,format,after){
   context('Add an input',body=>{
    const name=field('Input name','e.g. Delivery cost'),currency=field('Currency','GBP');
    const types={number:'Number',int:'Whole number',money:'Monetary amount',percent:'Percentage',boolean:'Yes or no',string:'Text',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date and time with zone'};
    const structure=inputStructure();
    Object.assign(types,{enum:'One of several options',record:'Related fields',choice:'Alternative forms',typeAlias:'Reusable type with rules'});
    for(const local of R().localTypes)if(!sheetModel.isMeasure(local))types[local.id]='Reuse · '+local.name;
    const type=select('Input type',types,format||e&&expected(e)||'number');
    const quantity=select('Availability',{one:'One value, required',optional:'One value, optional',list:'List of values'},'one');
    const unit=box('oe-labelled','Currency',currency),help=small('');
    const update=()=>{structure.show(type.value);unit.hidden=type.value!=='money';help.textContent=type.value==='percent'?'In a test, enter 5 for 5%.':quantity.value==='list'?'You can filter, count or total these items.':quantity.value==='optional'?'Choose a fallback or return no result if the value is missing.':'';help.hidden=!help.textContent;};
    currency.maxLength=3;currency.oninput=()=>currency.value=currency.value.toUpperCase();
    type.onchange=quantity.onchange=update;update();
    const submitLabel=after?'Add field':e?'Add and use':'Add input';
    const fields=box('oe-stack',box('oe-labelled','Input name',name),box('oe-labelled','Type',type),unit,structure.node,quantity,help);
    const entry=form(body,fields,submitLabel,()=>{
     const nameText=name.value.trim(),r=R();
     if(connected()&&!compositionContext.ready())return 'Wait for the input sources to finish loading.';
     if(!nameText||duplicate(nameText))return 'Enter a distinct name for this input.';
     if(r.inputs.length>=32)return 'Use up to 32 inputs. Related values can be grouped in one record.';
     if(type.value==='money'&&(!/^[A-Z]{3}$/.test(currency.value)||Intl.supportedValuesOf&&!Intl.supportedValuesOf('currency').includes(currency.value)))return 'Enter a currency code such as GBP.';
     const p={id:uuid(),name:nameText,type:type.value,min:quantity.value==='one'?1:0,max:quantity.value==='list'?'*':1};
     const temp=clone(r);
     try{p.type=structure.declare(temp,sheetModel.declare(temp,type.value,currency.value),nameText);}
     catch(error){return error.message;}
     if(temp.localTypes.reduce((n,d)=>n+(d.fields||d.members||d.alternatives||[]).length,0)>128)return 'Use up to 128 fields and options in this step.';
     const structured=['record','choice'].includes(decl(p.type,temp)?.kind);
     if(temp.localTypes.length>32)return 'Reuse an existing type before adding another.';
     if(e&&quantity.value==='one'&&!structured){
      const issue=testCandidate(e,reference(p),p,temp.localTypes);
      if(issue)return issue;
     }
     const links=runtimeLinks([p]);
     change(r=>{
      r.localTypes=temp.localTypes;r.inputs.push(p);
      if(after)after(p);
      else if(e&&quantity.value==='one'&&!structured)assign(e,reference(p));
     },'use-'+p.id,links);
     if(e&&!after&&(quantity.value!=='one'||structured))useInput(e,p);
    });
    entry.addEventListener('keydown',event=>{
     if(event.key!=='Enter'||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||
        !(event.target instanceof HTMLInputElement)||event.target.type!=='text')return;
     event.preventDefault();
     if(!event.repeat)entry.requestSubmit();
    });
    
   });
  }
  function testCandidate(e,value,p,types){
   const local=recordScope(e);
   if(local&&visit(value,v=>['reference','alias','result'].includes(v.kind)).length)return 'Use a field from this record. To compare separate inputs, add an input check.';
   const r=R(),old={...e},locals=r.localTypes;
   if(p)r.inputs.push(p);
   if(types)r.localTypes=types;
   assign(e,value);
   try{
    const root=A().roots().find(n=>nested(n,e))||e;
    const inferred=infer(root);
    if((local||R().conditions.some(c=>c.expression===root)||R().postconditions.some(c=>c.expression===root))&&inferred.type&&base(inferred)!=='boolean')return 'A check needs a yes or no answer. Compare the value first.';
    return inferred.issue||infer(e).issue||'';
   }finally{
    assign(e,old);r.localTypes=locals;if(p)r.inputs.pop();
   }
  }
  function priorResults(e,record){
   context(record?'Choose fields from earlier steps':'Use an earlier result',body=>{
    const list=box('oe-stack',small('Checking saved connections…'));body.append(list);
    const editor=state,revision=generation;
    compositionContext.preview().then(({options})=>{
     if(!list.isConnected||editor!==state||revision!==generation)return;
     const picks=[];list.replaceChildren();
     const seen=new Set();
     for(const o of options.filter(o=>o.source?.kind==='output')){
      const p=o.proposedInput,earlier=origin.earlierSteps?.includes(o.source.occurrenceId);
      const label=o.label+' · '+(o.displayUnit||literals[p?.type]||'Result');
      const issue=!earlier?'Use a step that comes before this one.':!o.allowed||!p?o.reason||'This result needs a different type.':'';
      if(issue){list.append(small(label+' — '+issue));continue;}
      const key=JSON.stringify(o.source);if(seen.has(key))continue;seen.add(key);
      const check=make('input');check.type=record?'checkbox':'radio';check.name='prior';
      const item=make('label','','oe-check');item.append(check,make('span',label+(p.min===0?' · Optional':'')));list.append(item);picks.push([o,check]);
     }
     if(!picks.length){list.append(small('There are no compatible earlier results.'));return;}
     form(body,list,record?'Add selected fields':'Use result',()=>{
      const selected=picks.filter(([,c])=>c.checked).map(([o])=>o);
      if(!selected.length)return 'Choose a result first.';
      if(state!==editor||revision!==generation)return 'The draft changed. Reopen the available results.';
      const r=R(),draft=clone(r),links=[],ports=[];
      for(const o of selected){
       const p={...o.proposedInput,id:uuid()};
       if(o.displayUnit)p.type=sheetModel.declare(draft,o.displayUnit==='Percentage as fraction'?'percent':'money',o.displayUnit.slice(-3));
       const original=p.name;let suffix=2;
       while(duplicate(p.name)||ports.some(q=>q.name===p.name))p.name=original.slice(0,115)+' '+suffix++;
       if(e&&p.min&&!many(p)){const issue=testCandidate(e,reference(p),p,draft.localTypes);if(issue)return issue;}
       links.push([p.id,o.source]);ports.push(p);
      }
      if(r.inputs.length+ports.length>32||draft.localTypes.length>32)return 'This would exceed the input or type limit. Choose fewer results.';
      change(r=>{
       r.localTypes=draft.localTypes;r.inputs.push(...ports);
       if(record)ports.forEach(p=>addField(record,p));
       else if(ports[0].min&&!many(ports[0]))assign(e,reference(ports[0]));
      },'',links);
      if(!record&&(!ports[0].min||many(ports[0])))useInput(e,ports[0]);
     });
    }).catch(e=>{if(list.isConnected)list.replaceChildren(small(e.message));});
   });
  }
  function pickFixed(e){
   context('Fixed value',body=>{
    const t=expected(e),current=e.kind in literals?e.kind:t==='numeric'?'number':t;
    const type=select('Value type',literals,current||'number'),value=field('Fixed value','Enter a value',e.kind in literals?e.value:'');
    const yn=select('Yes or no',{'true':'Yes','false':'No'},String(e.value));
    const update=()=>{
     yn.hidden=type.value!=='boolean';value.hidden=!yn.hidden;
     value.type=({date:'date',time:'time',dateTime:'datetime-local'})[type.value]||'text';
     value.placeholder=type.value==='zonedDateTime'?'2026-06-02T10:00:00+01:00[Europe/Dublin]':'Enter a value';
    };
    value.maxLength=2102;type.onchange=update;update();
    form(body,box('oe-stack',type,value,yn),'Use value',()=>{
     const k=type.value,v=k==='string'?value.value:value.value.trim();
     if(k==='number'&&!validDecimal(v))return 'Enter a number, for example 0 or 1.25.';
     if(k==='int'&&!/^-?(?:0|[1-9]\d{0,8})$/.test(v))return 'Use a whole number between −999999999 and 999999999.';
     if(!v&&!['string','boolean'].includes(k))return 'Enter a value.';
     if(k==='zonedDateTime'&&!/T.*(?:Z|[+-]\d\d:\d\d)/.test(v))return 'Include the time zone or offset.';
     const canonical=k==='number'?v.replace(/^\+/,'').replace(/^(-?)\./,'$10.').replace(/\.$/,'').replace(/^(-?)0+(?=\d)/,'$1'):v;
     put(e,point(k,{value:k==='boolean'?yn.value==='true':canonical}));
    });
   });
  }
  function chooseValue(e){
   if(locked()||review)return;
   targetId=e.nodeId;
   context(e.kind==='hole'?'Choose a value':'Replace '+text(e).slice(0,65),body=>{
    const type=expected(e),scope=C().scopes(e.nodeId);
    const search=field('Find a value or action','Search values and actions'),list=box('oe-options');
    const add=(label,help,fn)=>list.append(choice(label,help,fn));
    if(e.kind!=='hole')add('Apply an operation','Change just this value',()=>operation(e));
    if(A().local().scopes(e.nodeId).length)A().local().scopedSources(e.nodeId,body);
    // Keep nested row choices on the same worksheet, with the innermost one first.
    for(const layer of [...scope].reverse()){
     const port=infer(layer.source),fields=decl(port.type)?.fields||[];
     const rows=()=>point('item',{itemId:layer.itemId});
     const place=layer.groupBinding?'Rows in this group':'Current item';
     const detail=text(layer.source).slice(0,105);
     if(layer.groupBinding){
      add('Count rows in this group',detail,()=>put(e,point('count',{value:rows()})));
      for(const f of fields.filter(p=>base(p)==='number'&&p.min&&!many(p))){
       add('Sum '+f.name+' in this group',detail,()=>{
        const itemId=uuid(),expression=point('field',{value:point('item',{itemId}),fieldId:f.id});
        put(e,point('sum',{value:point('extract',{source:rows(),itemId,expression})}));
       });
      }
      add(place,detail,()=>listMenu(e,rows()));
     }else{
      for(const f of fields){
       const value=()=>point('field',{value:rows(),fieldId:f.id});
       add(place+' · '+f.name,detail+' · '+describe(f),()=>many(f)?listMenu(e,value()):put(e,value()));
      }
      add(place+' · '+(decl(port.type)?.name||literals[port.type]||'List value'),detail,()=>put(e,rows()));
     }
    }
    const local=recordScope(e);
    if(local){
     body.append(small('Check each '+local.name+' separately. Use fields in this record or a fixed value.'));
     for(const f of local.fields)add(f.name,describe(f),()=>put(e,point('field',{value:point('self'),fieldId:f.id})));
    }else for(const p of R().inputs)add(p.name,describe(p)+(p.min?'':' · Optional'),()=>useInput(e,p));
    const options=decl(type)?.members;
    if(options)for(const member of options)add(member.name,'Allowed option',()=>put(e,point('member',{enumId:type,memberId:member.id})));
    if(!local)for(const a of A().availableAliases(e.nodeId))add(a.name,'Named calculation',()=>put(e,point('alias',{aliasId:a.id})));
    if(R().postconditions.some(c=>nested(c.expression,e)))add('Actual result',R().output.name,()=>put(e,point('result',{outputId:R().output.id})));
    if(!local)add('New input','Supply a value for each test.',()=>newInput(e));
    add('Fixed value','A number such as 0, text, a date or a yes or no answer.',()=>pickFixed(e));
    if(!local&&connected()&&!compositionContext.workflowMode()&&origin.earlierSteps?.length)add('Earlier result','Connect a previous step.',()=>priorResults(e));
    if(type==='boolean'||!type||e.kind==='hole')add('Compare values','Build a condition such as Orders ≥ 10.',()=>put(e,pair('ge')));
    add('Calculate a value','Add, subtract, multiply, divide, round or set a limit.',()=>operation(e));
    add('Choose by condition','If a condition holds, use one value. Otherwise use another.',()=>put(e,point('if',decision())));
    add('More values','Options, fields, alternatives, list items and local values.',()=>A().sourceValues(e.nodeId));
    if(e!==R().set.expression||!R().output.min)add('No result','Leave the outcome absent. Zero and No are separate answers.',()=>put(e,point('empty',{type:type&&type!=='numeric'?type:R().output.type})));
    if(e.kind!=='hole')add('Clear this value','Choose a replacement later.',()=>put(e,hole()));
    const note=small('');
    search.oninput=()=>{
     const q=search.value.toLowerCase().trim();let count=0;
     for(const b of list.children){b.hidden=!b.textContent.toLowerCase().includes(q);if(!b.hidden)count++;}
     note.textContent=count?'':/day|calendar|holiday|month|adjust/.test(q)?'You can choose the earlier or later date. Calendar adjustments need a separately supplied date.':'No matches. Try “fixed”, “input” or “calculate”.';
    };
    body.append(search,list,note);
   });
  }
  function useInput(e,p){
   if(!e){
    const open=gaps(),last=targetId&&A().find(targetId);
    if(last?.kind==='hole')e=last;
    else if(open.length===1)e=open[0];
    else if(!open.length)return many(p)?listMenu(R().set.expression,reference(p)):operation(R().set.expression,p);
    else return context('Where should '+p.name+' go?',body=>{for(const g of open)body.append(choice(place(g),text(A().parentOf(g.nodeId)||g),()=>useInput(g,p)));});
   }
   if(many(p))return listMenu(e,reference(p));
   const type=decl(base(p));
   if(type?.kind==='record')return context('Choose a field from '+p.name,body=>{
    for(const f of type.fields)body.append(choice(f.name,describe(f),()=>put(e,point('field',{value:reference(p),fieldId:f.id}))));
    body.append(link('Use all fields together',()=>put(e,reference(p))));
   });
   if(type?.kind==='choice')return context('Choose how to use '+p.name,body=>{
    body.append(choice('Handle each form separately','Choose a value for each alternative.',()=>put(e,point('switch',{value:reference(p),cases:type.alternatives.map(a=>({id:uuid(),itemId:uuid(),alternativeId:a.id,expression:hole()})),otherwise:hole()}))),link('Use the whole value',()=>put(e,reference(p))));
   });
   if(!p.min&&!['exists','absent'].includes(A().parentOf(e.nodeId)?.kind))return context('If '+p.name+' is missing',body=>{
    const guarded=alt=>point('if',{rules:[{id:uuid(),when:point('exists',{value:reference(p)}),then:reference(p)}],otherwise:alt});
    body.append(choice('Use a fallback','Choose a replacement value.',()=>put(e,guarded(hole()))),
     choice('Return no result','An omitted input stays distinct from zero or No.',()=>put(e,guarded(point('empty',{type:p.type})))),
     choice('Check whether supplied','Return Yes when a value is present.',()=>put(e,point('exists',{value:reference(p)}))),
     choice('Check whether missing','Return Yes if absent.',()=>put(e,point('absent',{value:reference(p)}))));
    const guardedBy=(c,kind)=>c?.kind===kind&&c.value?.kind==='reference'&&c.value.inputId===p.id;
    const parent=A().parentOf(e.nodeId);
    if(parent?.kind==='if'&&(parent.rules.some(r=>r.then===e&&guardedBy(r.when,'exists'))||
     parent.otherwise===e&&parent.rules.some(r=>guardedBy(r.when,'absent'))))
     body.append(link('Use within the existing condition',()=>put(e,reference(p))));
   });
   put(e,reference(p));
  }
  function listMenu(e,source){
   context('Work with '+text(source),body=>{
    const p=infer(source);
    body.append(small('The current item means one row of this list. A filter keeps matching rows in their original order.'));
    const help={count:'How many items there are.',sum:'Total the numeric values.',onlyElement:'Check that the list contains a single value.',filter:'Choose which rows to keep.',extract:'Return a new value for every row.',group:'Choose a required text, whole number or date as the group key.'};
    const list=box('oe-options');body.append(list);
    const parent=A().parentOf(e.nodeId);
    const listSlot=parent&&(parent.source===e||parent.value===e&&['sum','count','onlyElement'].includes(parent.kind));
    for(const [k,name] of Object.entries(listOps)){
     if(listSlot&&['sum','count','onlyElement'].includes(k)){
      if(e===source&&parent.value===e&&parent.kind!==k&&(k!=='sum'||base(p)==='number')){
       const label={sum:'Sum',count:'Count',onlyElement:'Require exactly one'};
       list.append(choice('Replace '+label[parent.kind]+' with '+label[k],help[k]+' Keep the same list and filters.',()=>put(parent,point(k,{value:e}))));
      }
      continue;
     }
     if(k==='sum'&&base(p)!=='number')continue;
     list.append(choice(name,help[k],()=>{
      const val=e.nodeId===source.nodeId?fresh(source):clone(source);
      if(['filter','extract','group'].includes(k)){
       const parts={source:val,itemId:uuid(),[k==='filter'?'predicate':'expression']:hole()};
       if(k==='group')Object.assign(parts,{groupId:uuid(),key:hole()});
       put(e,point(k,parts));
      }else put(e,point(k,{value:val}));
     }));
    }
    if(e!==source)body.append(link('Use the entire list',()=>put(e,source)));
   });
  }
  function place(e){
   const parent=A().parentOf(e.nodeId);
   if(!parent)return [...R().conditions,...R().postconditions,...R().aliases].find(c=>c.expression===e)?.name||'Result';
   if(parent.kind==='if'){
    const i=parent.rules.findIndex(c=>c.when===e||c.then===e);
    return i<0?'Otherwise':(parent.rules[i].when===e?'Condition ':'Answer ')+(i+1);
   }
   if(parent.left)return (parent.left===e?'Before ':'After ')+symbols[parent.kind];
   if(parent.kind==='construct')return decl(parent.typeId)?.fields?.find(f=>parent.fields.some(b=>b.fieldId===f.id&&b.expression===e))?.name||'Field';
   return unary[parent.kind]||'Value';
  }
  function append(e,kind,p){
   const next=target=>{
    // A nested expression has a different owner. Allocate its local branch and
    // item identities together while retaining external input and alias links.
    const value=pair(kind,fresh(target),p?reference(p):hole());
    if(p&&!p.min&&!many(p)){value.right=hole();put(target,value);if(target.right===value.right)useInput(value.right,p);}
    else put(target,value);
   };
   if(['add','subtract'].includes(e.kind)&&['multiply','divide'].includes(kind)){
    const op=symbols[kind],v=p?p.name:'…';
    context('Which amount should change?',body=>{
     body.append(choice('The whole result','('+text(e)+') '+op+' '+v,()=>next(e)),
      choice('Only '+text(e.right).slice(0,60),text(e.left)+' '+symbols[e.kind]+' ('+text(e.right)+' '+op+' '+v+')',()=>next(e.right)));
    });
   }else next(e);
  }
  // A limit or date selector is an ordinary Rune branch. Repeated operands
  // receive new expression identities, never new input or alias identities.
  function fresh(e){
   const n=clone(e),ids=new Map();
   A().walk(n,v=>{
    v.nodeId=uuid();
    for(const entry of [...v.rules||[],...v.cases||[]])entry.id=uuid();
    for(const binding of [v,...v.cases||[]])for(const k of ['itemId','groupId'])if(binding[k]&&binding.kind!=='item'){
     const id=uuid();ids.set(binding[k],id);binding[k]=id;
    }
   });
   A().walk(n,v=>{if(v.kind==='item'&&ids.has(v.itemId))v.itemId=ids.get(v.itemId);});return n;
  }
  // Stage new dates locally. Cancelling the dialog leaves no unused inputs.
  function runtimeLinks(ports){
   return connected()&&!compositionContext.workflowMode()?ports.map(p=>[p.id,{kind:'supplied',name:p.name}]):[];
  }
  function dateInputs(){
   const entries=[];
   function offer(pick,title){
    pick.append(new Option('New date input','new'));
    const input=field(title+' input name','e.g. Receipt date');
    const port={id:uuid(),type:'date',min:1,max:1};
    entries.push({pick,input,port});
    const group=box('oe-labelled','New date input name',input,small(compositionContext.workflowMode()?'Review the date source in Design Studio.':'Enter this date when testing. You can change its source in Inputs.'));
    group.hidden=true;
    pick.addEventListener('change',()=>{group.hidden=pick.value!=='new';if(!group.hidden)input.focus();});
    pick.parentElement.after(group);
    return port.id;
   }
   function apply(e,candidate,focus){
    const ports=[];
    for(const {pick,input,port} of entries)if(pick.value==='new'){
     const name=input.value.trim();
     if(!name||duplicate(name)||ports.some(p=>p.name.toLowerCase()===name.toLowerCase()))return 'Enter a distinct name for each date.';
     ports.push({...port,name});
    }
    if(ports.length&&connected()&&!compositionContext.ready())return 'Wait for the input sources to finish loading.';
    if(R().inputs.length+ports.length>32)return 'Use up to 32 inputs.';
    const inputs=R().inputs;
    let issue;
    try{inputs.push(...ports);issue=testCandidate(e,clone(candidate));}
    finally{inputs.splice(inputs.length-ports.length,ports.length);}
    if(issue)return issue;
    change(r=>{r.inputs.push(...ports);assign(e,candidate);},focus,runtimeLinks(ports));
   }
   return {offer,apply};
  }
  function limit(e,op){
   const dates=dateInputs();
   const date=op==='earlier'||op==='later',low=['min','earlier'].includes(op);
   context(date?(low?'Earlier of two dates':'Later of two dates'):low?'Cap at a maximum':'Set a minimum',body=>{
    const available=R().inputs.filter(p=>p.min&&!many(p)&&(date?base(p)==='date':['number','int'].includes(base(p))));
    function operand(title,existing){
     if(existing?.kind!=='hole'){body.append(small(title+' · '+text(existing)));return ()=>fresh(existing);}
     const pick=select(title,{fixed:date?'Fixed date':'Fixed number',...Object.fromEntries(available.map(p=>[p.id,p.name]))},'fixed');
     const entry=field(title+' value',date?'':'e.g. 100');
     if(date)entry.type='date';
     pick.onchange=()=>entry.hidden=pick.value!=='fixed';
     body.append(box('oe-labelled',title,pick,entry));
     const newId=date&&dates.offer(pick,title);
     return ()=>pick.value!=='fixed'?point('reference',{inputId:pick.value==='new'?newId:pick.value}):entry.value&&(date||validDecimal(entry.value))?point(date?'date':'number',{value:entry.value.trim()}):null;
    }
    const a=operand(date?'First date':'Amount',e),b=operand(date?'Second date':low?'Maximum':'Minimum',hole());
    form(body,small(date?'If both dates are equal the same date is returned.':'The limit applies only to the expression shown above.'),'Apply',()=>{
     const left=a(),right=b();
     if(!left||!right)return 'Choose or enter both values.';
     const candidate=point('if',{rules:[{id:uuid(),when:pair(low?'lt':'gt',left,right),then:fresh(left)}],otherwise:fresh(right)});
     if(date)return dates.apply(e,candidate,'limit-'+e.nodeId);
     const issue=unitConflict(infer(left),infer(right));if(issue)return issue;
     put(e,candidate);
    });
   });
  }
  function operation(e,p){
   const v=infer(e),bool=base(v)==='boolean',date=base(v)==='date'||!v.type&&hint==='date';
   const label=text(e).slice(0,100),blank=e.kind==='hole';
   context(blank?'Start a calculation':p?'Use '+p.name:'Build on '+label,body=>{
    const options=box('oe-options'),add=(title,help,fn)=>options.append(choice(title,help,fn));
    if(!blank)body.append(small('Choose what to do with '+label+'.'));
    const search=field('Find an operation','Search, e.g. cap, round, date or filter');body.append(search,options);
    if(many(v))add('Work with this list','Filter, transform, count, sum, group or require one.',()=>listMenu(e,e));
    if(bool||!v.type){
     for(const [k,t] of Object.entries(logic))add(t,k==='and'?'Every condition must hold.':'One match is enough.',()=>append(e,k,p));
     add('Reverse the answer','Turn Yes into No, and No into Yes.',()=>put(e,point('not',{value:fresh(e)})));
    }
    if(!bool&&!date&&!many(v)&&(!v.type||['number','int'].includes(base(v)))){
     for(const [k,title] of Object.entries(arithmetic))add(title,label+' '+symbols[k]+' '+(p?.name||'…'),()=>append(e,k,p));
     add('Cap at a maximum','Take the lower of two values.',()=>limit(e,'min'));
     add('Set a minimum','Take the higher of two values.',()=>limit(e,'max'));
     if(!blank){
      add('Absolute value','Make a negative amount positive.',()=>{
       const zero=()=>point('number',{value:'0'});
       put(e,point('if',{rules:[{id:uuid(),when:pair('lt',fresh(e),zero()),then:pair('subtract',zero(),fresh(e))}],otherwise:fresh(e)}));
      });
      if(state.featureProfile==='native-connected/9')add('Round half up','Choose a number of decimal places.',()=>round(e));
     }
    }
    if(date||blank){add('Earlier of two dates','Return the first date in time.',()=>limit(e,'earlier'));add('Later of two dates','Return the last date in time.',()=>limit(e,'later'));}
    if(!v.type||base(v)==='string')add('Join text','Place two pieces of text together.',()=>append(e,'concat',p));
    if(!many(v))add('Compare values','Equal, different, above or below.',()=>append(e,'eq',p));
    if(!blank&&!recordScope(e))add('Name this calculation','Give it a name and reuse it.',()=>namePart(e));
    add('Add exception','Check this case first. Keep the current result as the fallback.',()=>put(e,point('if',decision(fresh(e)))));
    if(!blank){
     add('Check for a value','Is this value present?',()=>put(e,point('exists',{value:fresh(e)})));
     add('Check for absence','Is this value missing?',()=>put(e,point('absent',{value:fresh(e)})));
    }
    add('More operations','Structured alternatives, lists and supported types.',()=>A().operations(e.nodeId,true));
    const help=small('');body.append(help);
    search.oninput=()=>{
     const q=search.value.trim().toLowerCase();let count=0;
     for(const b of options.children){b.hidden=!b.textContent.toLowerCase().includes(q);if(!b.hidden)count++;}
     help.textContent=count?'':/holiday|adjust|calendar|day|month/.test(q)?'Only earlier and later dates are supported here. Supply an adjusted date as an input.':'No matching operation for this type. Choose a compatible value first.';
    };
    if(!blank)body.append(link('Replace this value',()=>chooseValue(e)),link('Remove or keep part',()=>A().removeOperation(e.nodeId)));
   });
  }
  function round(e){
   context('Round half up',body=>{
    const input=field('Decimal places','0 to 18',e.scale||'');
    form(body,box('oe-stack','Decimal places',input,small('A tie rounds away from zero. Only this calculation changes.')),'Apply rounding',()=>{
     if(!/^(?:[0-9]|1[0-8])$/.test(input.value))return 'Use a whole number from 0 to 18.';
     put(e,point('halfUp',{scale:input.value,value:fresh(e.kind==='halfUp'?e.value:e)}));
    });
   });
  }
  function namePart(e,key='aliases',record=null){
   const alias=key==='aliases';
   context(record?'Check each '+record.name:alias?'Name a calculation':key==='conditions'?'Add an input check':'Add a result check',body=>{
    const title=field('Name',alias?'e.g. Delivery cost':'e.g. Days must be zero or more');
    form(body,box('oe-stack',title,small(alias?'Use the name in other parts of this rule.':'The check must pass. A failure stops the calculation.')),'Add',()=>{
     const name=title.value.trim(),r=R();
     if(!name||duplicate(name)||record?.conditions?.some(c=>c.name.toLowerCase()===name.toLowerCase()))return 'Enter a distinct name.';
     if(r.aliases.length+r.conditions.length+r.postconditions.length>=64)return 'Use up to 64 calculations and checks in total.';
     if(e&&visit(e,v=>['item','self','result'].includes(v.kind)).length)return 'Keep values that depend on the current row or result inside their rule.';
     const id=uuid(),expression=e?fresh(e):hole(),a={id,name,expression};
     const index=e?r.aliases.findIndex(a=>nested(a.expression,e)):-1;
     expanded.add(id);
     change(r=>{if(record)(record.conditions??=[]).push(a);else if(index<0)r[key].push(a);else r.aliases.splice(index,0,a);if(e)assign(e,point('alias',{aliasId:id}));},'pick-'+expression.nodeId);
    });
   });
  }
  function renameValue(p,label,siblings=[]){
   context('Rename '+label,body=>{
    const title=field('New name','',p.name);
    const n=uses(p.id).length;
    form(body,box('oe-stack',title,small(n?'All '+n+' uses will follow this name.':'The connection will stay the same.')),'Save name',()=>{
     const next=title.value.trim();
     if(!next||duplicate(next,p.id)||siblings.some(s=>s.id!==p.id&&s.name.toLowerCase()===next.toLowerCase()))return 'Use a distinct name.';
     change(()=>p.name=next,'use-'+p.id);
    });
   });
  }
  function addField(record,p){
   const fields=decl(record.typeId).fields;
   let name=p.name,i=2;while(fields.some(f=>f.name===name))name=p.name.slice(0,115)+' '+i++;
   const f={id:uuid(),name,type:p.type,min:p.min,max:p.max};fields.push(f);
   record.fields.push({fieldId:f.id,expression:reference(p)});
  }
  function selectFields(record){
   context('Choose fields to return',body=>{
    const checks=R().inputs.map(p=>{
     const c=make('input');c.type='checkbox';
     const label=make('label','','oe-check');label.append(c,make('span',p.name+' · '+describe(p)));body.append(label);return [p,c];
    });
    if(checks.length)form(body,small('The output keeps each field’s type and source.'),'Add selected fields',()=>{
     const picked=checks.filter(([,c])=>c.checked);
     if(!picked.length)return 'Select one or more values.';
     change(()=>picked.forEach(([p])=>addField(record,p)));
    });
    body.append(choice('New input and field','Create the input and use it directly.',()=>newInput(null,'number',p=>addField(record,p))));
    if(connected()&&!compositionContext.workflowMode()&&origin.earlierSteps?.length)body.append(choice('Fields from earlier steps','Select several saved values at once.',()=>priorResults(null,record)));
   });
  }
  function jump(id){
   const e=A().find(id);if(!e)return;
   for(const a of [...R().aliases,...R().conditions,...R().postconditions,...recordChecks()])if(nested(a.expression,e))expanded.add(a.id);
   for(const branch of matches(n=>n.kind==='if'&&n.rules.length>6)){
    const index=branch.rules.findIndex(c=>nested(c.when,e)||nested(c.then,e));
    if(index>=0)currentCase.set(branch.nodeId,index);
   }
   closeContext();redraw('pick-'+id);
   const node=$('pick-'+id);if(node){node.scrollIntoView({block:'center'});node.focus({preventScroll:true});}
  }
  function showUses(p){
   context(p.name,body=>{
    const list=uses(p.id);body.append(small(describe(p)+' · '+list.length+' uses'));
    for(const [i,e] of list.entries())body.append(choice('Go to use '+(i+1)+' · '+place(e),text(A().parentOf(e.nodeId)||e).slice(0,140),()=>jump(e.nodeId)));
    if(!locked())body.append(link('Rename',()=>renameValue(p,'input')),link('Type and settings',()=>inputEditor(p.id)),link('Remove input',()=>removeInput(p.id),'oe-danger'));
   });
  }
  // Only collapse a complete two-way selection with the exact same operands.
  // Every edit updates both copies in a single undo entry, retaining their IDs.
  function pairedLimit(e){
   if(e.kind!=='if'||e.rules.length!==1)return null;
   const {when,then}=e.rules[0],same=window.FrielFormulaReading.sameExpression;
   if(!['gt','lt'].includes(when.kind)||!same(when.left,then)||!same(when.right,e.otherwise))return null;
   if(!['reference','number','int','date'].includes(when.right.kind)||visit(e,v=>v.kind==='hole').length||infer(e).issue)return null;
   const date=base(infer(when.left))==='date',low=when.kind==='lt';
   if(!date&&!['number','int'].includes(base(infer(when.left))))return null;
   const title=date?low?'Earlier date':'Later date':low?'Maximum':'Minimum';
   const unit=sheetModel.measure(infer(e),R())||'';
   const suffix=unit.startsWith('Amount in ')?' '+unit.slice(-3):'';
   return {title,date,when,suffix};
  }
  function limitOrder(e){
   const bounds=[];let value=e;
   for(let info=pairedLimit(value);info&&!info.date;info=pairedLimit(value)){
    bounds.unshift({...info,depth:bounds.length});
    value=info.when.left;
   }
   return {bounds,value};
  }
  function editLimit(e,info){
   const {date,when,title,suffix}=info,dates=dateInputs();
   context(date?'Change dates':'Change '+title.toLowerCase(),body=>{
    const edits=[];
    const candidates=R().inputs.filter(p=>p.min&&!many(p)&&(date?base(p)==='date':['int','number'].includes(base(p))));
    function operand(label,from){
     if(!['number','int','reference','date'].includes(from.kind)||from.kind==='reference'&&!candidates.some(p=>p.id===from.inputId)){
      body.append(small(label+' · '+text(from)));return;
     }
     const selectValue=select(label,{fixed:date?'Fixed date':'Fixed number',...Object.fromEntries(candidates.map(p=>[p.id,p.name]))},from.inputId||'fixed');
     const val=field(label+' value','',from.value||'');if(date)val.type='date';
     selectValue.onchange=()=>val.hidden=selectValue.value!=='fixed';selectValue.onchange();
     body.append(box('oe-labelled',label+(date?'':suffix),selectValue,val));
     const newId=date&&dates.offer(selectValue,label);
     edits.push(candidate=>{
      const left=from===when.left,cmp=candidate.rules[0].when;
      const pair=left?[cmp.left,candidate.rules[0].then]:[cmp.right,candidate.otherwise];
      let value;
      if(selectValue.value!=='fixed')value=point('reference',{inputId:selectValue.value==='new'?newId:selectValue.value});
      else{
       const raw=val.value.trim();
       if(!raw||!date&&!validDecimal(raw))return date?'Choose a date.':'Enter a number.';
       if(from.kind==='int'&&!/^-?(?:0|[1-9]\d{0,8})$/.test(raw))return 'Use a whole number for this limit.';
       value=point(date?'date':from.kind==='int'?'int':'number',{value:date?raw:raw.replace(/^\+/,'').replace(/^(-?)\./,'$10.').replace(/\.$/,'').replace(/^(-?)0+(?=\d)/,'$1')});
      }
      for(const item of pair)assign(item,clone(value));
     });
    }
    operand(date?'First date':'Amount',when.left);operand(date?'Second date':title,when.right);
    form(body,small('This updates the comparison and its matching results together.'),'Apply',()=>{
     const candidate=clone(e);
     let targets=[candidate];
     for(let i=0;i<(info.depth||0);i++)targets=targets.flatMap(t=>[t.rules[0].when.left,t.rules[0].then]);
     for(const target of targets)for(const edit of edits){const issue=edit(target);if(issue)return issue;}
     if(date)return dates.apply(e,candidate,'limit-'+e.nodeId);
     const issue=testCandidate(e,clone(candidate));if(issue)return issue;
     change(()=>assign(e,candidate),'limit-'+e.nodeId);
    });
   });
  }
  function sourceDetails(host){
   const marker=origin?.workflow,info=origin?.originalWording;
   if(info?.passages?.length&&marker?.reference?.functionId===state.id&&(!state.selectedReference||state.selectedReference.contentHash===marker.reference.contentHash)){
    const title=info.mode==='agreement'?'This agreement':'Reusable contract';
    const citations=disclosure('Original wording · '+title,make('strong',info.purpose));
    citations.classList.add('oe-wording');
    citations.append(small('From version 1. Compare the current rule with these passages after any changes.'));
    for(const f of info.facts||[]){
     const type=f.role==='election'?info.mode==='agreement'?'Agreed choice':'Choice when used':f.role==='observation'?'Observed value':'Contract term';
     citations.append(make('p',[f.name,type,f.optional?'Optional':'',f.value!=null?(info.mode==='agreement'?'Original value · ':'Example · ')+String(f.value):''].filter(Boolean).join(' · ')));
    }
    for(const p of info.passages)citations.append(small([p.source,p.page&&'Page '+p.page].filter(Boolean).join(' · ')),make('blockquote',p.quote));
    host.append(citations);
   }
   const refs=readingSources(),r=R(),options=disclosure('Possible values from earlier steps');
   for(const p of r.inputs)for(const [id,values] of Object.entries(refs[p.id]?.fields||{})){
    const name=decl(p.type)?.fields?.find(f=>f.id===id)?.name;
    if(name&&Array.isArray(values))options.append(make('p',p.name+' · '+name+' · '+values.join(', ')));
   }
   if(options.children.length>1)host.append(options);
  }
  function groupedReading(e){
   // Only abbreviate fields whose row belongs to this operation. Keep the full
   // expression for calculated keys, outer references and other aggregations.
   const isRow=(v,id)=>!!id&&v?.kind==='item'&&v.itemId===id;
   function fieldName(v,id){
    if(v?.kind!=='field'||!isRow(v.value,id))return '';
    return R().localTypes.flatMap(t=>t.fields||[]).find(f=>f.id===v.fieldId)?.name||'';
   }
   const key=fieldName(e.key,e.itemId),value=e.expression;
   if(!key||!value)return '';
   let action;
   if(value.kind==='count'&&isRow(value.value,e.groupId))action='Count the rows in each group.';
   else if(value.kind==='sum'&&value.value?.kind==='extract'&&isRow(value.value.source,e.groupId)){
    const part=fieldName(value.value.expression,value.value.itemId);
    if(part)action='Add up '+part+' within each group.';
   }
   if(!action)return '';
   const filter=e.source?.kind==='filter'?e.source:null;
   const list=filter?filter.source:e.source;
   if(!['reference','alias'].includes(list?.kind))return '';
   function condition(v,parent){
    if(v?.kind==='and'||v?.kind==='or'){
     const a=condition(v.left,v.kind),b=condition(v.right,v.kind);
     if(!a||!b)return '';
     const phrase=a+' '+v.kind+' '+b;
     return parent&&parent!==v.kind?'('+phrase+')':phrase;
    }
    const field=fieldName(v?.left,filter.itemId);
    if(!field||v.kind!=='eq'||v.right?.kind!=='boolean')return '';
    return field+' is '+text(v.right);
   }
   const where=filter&&condition(filter.predicate);
   if(filter&&!where)return '';
   const intro=filter?'From '+text(list)+', keep rows where '+where+'. Group the matching rows':'Group '+text(list);
   return intro+' by '+key+'. '+action+' The result lists only the '+(value.kind==='sum'?'totals':'counts')+', in the order the groups first appear.';
  }
  function readable(e){
   if(!e)return '';
   if(e.kind==='group')return groupedReading(e)||text(e);
   if(e.kind==='multiply'&&e.left?.kind==='if'){
    const bound=pairedLimit(e.left);
    if(bound&&!bound.date){
     const rate=sheetModel.measure(infer(e.right),R())==='Percentage as fraction';
     return readable(e.left)+' Then '+(rate?'take the percentage entered for '+text(e.right)+'.':'multiply the result by '+text(e.right)+'.');
    }
   }
   if(e.kind==='if'&&e.rules.length===1){
    const c=e.rules[0],cmp=c.when,same=window.FrielFormulaReading.sameExpression;
    if(['gt','lt'].includes(cmp.kind)&&same(cmp.left,c.then)&&same(cmp.right,e.otherwise)){
     const chain=limitOrder(e);
     if(chain.bounds.length)return 'Calculate '+text(chain.value)+'. '+chain.bounds.map(b=>{
      const amount=(b.suffix&&['number','int'].includes(b.when.right.kind)?b.suffix.trim()+' ':'')+text(b.when.right);
      return (b.title==='Maximum'?'Cap the result at ':'Apply a minimum of ')+amount+'.';
     }).join(' ');
     const time=['date','zonedDateTime'].includes(base(infer(cmp.left)));
     return 'Take the '+(cmp.kind==='gt'?time?'later':'higher':time?'earlier':'lower')+' of '+text(cmp.left)+' and '+text(cmp.right)+'.';
    }
    if(cmp.kind==='exists'&&same(cmp.value,c.then))return 'Use '+text(c.then)+' if supplied. Otherwise return '+text(e.otherwise)+'.';
   }
   if(e.kind==='construct')return e.fields.map(item=>{
    const f=decl(e.typeId)?.fields?.find(d=>d.id===item.fieldId);
    const p=item.expression.kind==='reference'&&R().inputs.find(x=>x.id===item.expression.inputId);
    const from=p&&connected()?compositionContext.sourceLabel(p):'';
    const label=f?.name||'Field';
    const expression=text(item.expression);
    const detail=from?.startsWith('From ')?from.slice(5):expression;
    return label+(label!==detail?' comes from '+detail:from?' · '+from:'')+(f?' ('+describe(f)+')':'');
   }).join(' · ');
   if(e.kind in comparisons){
    const words={eq:'equals',ne:'does not equal',gt:'is greater than',lt:'is less than',ge:'is at least',le:'is at most'};
    return 'Yes if '+text(e.left)+' '+words[e.kind]+' '+text(e.right)+'. Otherwise No.';
   }
   return text(e);
  }
  function renderExpression(e,label='',depth=0){
   const k=e.kind,empty=k==='hole',v=infer(e);
   const el=box('oe-expr'),head=row();
   if(label)head.append(make('span',label,'oe-key'));
   const compound=k==='field'&&e.value?.kind==='self'?false:!!A().children(e).length||k==='construct';
   const pick=link(empty?'Choose a value':compound?k==='if'?'Decision':k==='construct'?'Fields':k==='halfUp'?'Round to '+e.scale+' places':unary[k]||symbols[k]||'Options':text(e),()=>{
    if(k==='halfUp')round(e);else if(compound)operation(e);else chooseValue(e);
   },empty?'oe-empty':compound?'oe-operation':'oe-value');
   pick.id='pick-'+e.nodeId;
   if(empty)pick.setAttribute('aria-label','Choose a value · '+(label||place(e)));
   if(k==='if'){
    const info=pairedLimit(e);
    if(info){
     const edit=link(info.date?'Change dates':'Change '+info.title.toLowerCase(),()=>editLimit(e,info),'oe-soft');
     edit.id='limit-'+e.nodeId;
     pick.textContent=info.title;
     head.append(pick,make('strong',text(info.when.right)+info.suffix),edit);
     const details=disclosure('Edit individual conditions',small('Edits below change one occurrence at a time. Use the control above to change both together.'));
     details.open=expanded.has(e.nodeId);
     details.ontoggle=()=>{if(details.isConnected){if(details.open)expanded.add(e.nodeId);else expanded.delete(e.nodeId);}};
     renderCases(details,e,depth);
     const chain=limitOrder(e);
     if(chain.bounds.length>1){
      if(label)el.append(make('span',label,'oe-key'));
      el.append(small('Apply in order to '+text(chain.value)));
      for(const bound of chain.bounds){
       if(!bound.depth)el.append(head);
       else el.append(row(make('strong',bound.title+' · '+text(bound.when.right)+bound.suffix),
        link('Change '+bound.title.toLowerCase(),()=>editLimit(e,bound),'oe-soft')));
      }
      if(label)head.firstChild.remove();
     }else el.append(head,small((info.date?'Compare with ':'Applies to ')+text(info.when.left)));
     el.append(details);
    }else{
     head.append(pick,small('First match wins. Otherwise is the fallback.'));
     el.append(head);
     renderCases(el,e,depth);
    }
   }else if(k==='construct'&&decl(e.typeId)?.kind==='record'){
    const d=decl(e.typeId),shared=R().inputs.some(p=>p.type===d.id)||matches(x=>x.typeId===d.id).length>1;
    head.append(pick,small(d.name));el.append(head);
    for(const item of e.fields){
     const f=d.fields.find(f=>f.id===item.fieldId);if(!f)continue;
     const controls=row(make('strong',f.name),small(describe(f)));
     const position=e.fields.indexOf(item);
     const move=delta=>change(()=>{
      const swap=(items,i)=>{[items[i],items[i+delta]]=[items[i+delta],items[i]];};
      swap(e.fields,position);
      const defs=new Map(d.fields.map(v=>[v.id,v]));
      d.fields=e.fields.map(binding=>defs.get(binding.fieldId)).concat(d.fields.filter(v=>!e.fields.some(binding=>binding.fieldId===v.id)));
     },'pick-'+item.expression.nodeId);
     if(!shared&&position>0)controls.append(link('Move up',()=>move(-1)));
     if(!shared&&position<e.fields.length-1)controls.append(link('Move down',()=>move(1)));
     if(!shared)controls.append(link('Rename',()=>renameValue(f,'field',d.fields)),link('Remove',()=>change(()=>{
      d.fields=d.fields.filter(o=>o!==f);e.fields=e.fields.filter(o=>o!==item);
     }),'oe-danger'));
     el.append(box('oe-field',controls,renderExpression(item.expression,'From',depth+1)));
    }
    if(!shared)el.append(link('+ Add fields',()=>selectFields(e),'oe-soft'));
    else el.append(link('Edit shared fields',()=>A().sourceValues(e.nodeId)));
   }else if(e.left){
    const choices=k in logic?logic:k in arithmetic?arithmetic:k in comparisons?comparisons:null;
    const sign=choices?select('Change operator · '+place(e),choices,k):make('span','Join text');
    if(choices)sign.onchange=()=>{
     const next=sign.value,issue=testCandidate(e,{...e,kind:next});
     if(issue){sign.value=e.kind;message(issue);}
     else change(()=>{e.kind=next;if(next!=='divide')delete e.quotient;},'op-'+e.nodeId);
    };
    sign.id='op-'+e.nodeId;
    if(k in logic)head.append(small(k==='and'?'All must be true.':'Any one can qualify.'));

    const main=box('oe-pair',renderExpression(e.left,'',depth+1),sign,renderExpression(e.right,'',depth+1));
    if(k in logic||e.left.left||e.right.left||A().children(e.left).length||A().children(e.right).length)main.classList.add('oe-vertical');
    pick.textContent='Build on this '+(k in logic||k in comparisons?'condition':'group');if(depth||!(k in arithmetic))head.append(pick);
    if((k in logic||k in comparisons)&&!(A().parentOf(e.nodeId)?.kind in logic))head.append(link('+ Add condition',()=>append(e,'and')));
    if(head.childElementCount)el.append(head);el.append(main);
   }else if(compound){
    head.append(pick);
    if(many(v))head.append(link('Use this list',()=>listMenu(e,e)));
    if(k==='switch')head.append(link('Edit alternatives',()=>A().local().editSwitch(e.nodeId)));
    el.append(head);
    if(k==='group')el.append(small('Choose one required text, whole number or date for the group key. Each different key makes one group.'));
    if(k==='count'&&e===R().set.expression){
     el.append(small('This returns a count. Give the output a name such as Number of credits. You can rename it beside Output.'));
    }
    if(k==='sum'){
     let source=e.value;
     while(source?.kind==='filter')source=source.source;
     const direct=source?.kind==='reference'&&R().inputs.find(p=>p.id===source.inputId);
     el.append(small(direct&&many(direct)&&!direct.min?
      (source!==e.value?'An omitted list, an empty list or no matching rows gives a total of zero.':'This sum returns zero for an omitted list and for an empty list. A list containing one zero has one item.'):
      'This totals the supplied items. An empty list sums to zero.'));
    }
    if(k==='onlyElement')el.append(small('One match returns that value. Zero or multiple matches give no result.'));
    for(const c of A().children(e)){
     const alt=k==='switch'&&decl(base(infer(e.value)))?.alternatives?.find(a=>e.cases.some(b=>b.alternativeId===a.id&&b.expression===c));
     const childLabel=c===e.source?'List':c===e.predicate?'Keep the current item if':c===e.key?'Group key':c===e.expression?k==='group'?'For each group':'For each item':c===e.otherwise?'Otherwise':k==='switch'&&c!==e.value?decl(alt?.type)?.name||'Alternative':'Value';
     el.append(renderExpression(c,childLabel,depth+1));
    }
   }else{
    head.append(pick);
    if(empty&&expected(e)==='boolean')head.append(link('Compare values',()=>put(e,pair('ge'))));

    el.append(head);
   }
   el.classList.toggle('oe-group',compound&&depth>0);
   return el;
  }
  function renderCases(el,e,depth){
   const rules=e.rules,compact=rules.length>6,selected=Math.min(currentCase.get(e.nodeId)||0,rules.length-1);
   const add=(i)=>{
    const c={id:uuid(),when:hole(),then:hole()};
    if(!fit(e,{...e,rules:rules.concat(c)}))return;
    currentCase.set(e.nodeId,i);change(()=>rules.splice(i,0,c),'pick-'+c.when.nodeId);
   };
   if(compact){
    const menu=select('Go to case',Object.fromEntries(rules.map((c,i)=>[i,(i+1)+' · '+text(c.when).slice(0,100)])),selected);
    menu.onchange=()=>{currentCase.set(e.nodeId,Number(menu.value));redraw('pick-'+rules[menu.value].when.nodeId);};
    el.append(row(small('Case '+(selected+1)+' of '+rules.length),menu));
   }
   for(const [i,c] of rules.entries()){
    if(compact&&selected!==i)continue;
    const header=row(make('strong',i?'Otherwise, if':'If'));
    const move=delta=>{
     currentCase.set(e.nodeId,i+delta);change(()=>{rules.splice(i,1);rules.splice(i+delta,0,c);},'pick-'+c.when.nodeId);
    };
    if(i)header.append(link('Move up',()=>move(-1)));
    if(i<rules.length-1)header.append(link('Move down',()=>move(1)));
    if(rules.length>1)header.append(link('Remove case',()=>change(()=>rules.splice(i,1)),'oe-danger'));
    const card=box('oe-case',header,renderExpression(c.when,'',depth+1));
    if(i<rules.length-1){
     const next=rules[i+1];
     if(![c,next].some(x=>visit(x.when,v=>v.kind==='hole').length||visit(x.then,v=>v.kind==='hole').length)){
      card.append(small('If both this case and the next match'+(i?' and no earlier case matches':'')+
       ', the result is '+text(c.then)+'. Swapping them gives '+text(next.then)+'.'));
     }
    }
    if(!(c.when.kind in logic)&&!(c.when.kind in comparisons)&&c.when.kind!=='hole')card.append(link('+ Add condition',()=>append(c.when,'and')));
    card.append(renderExpression(c.then,'Then',depth+1));el.append(card);
   }
   el.append(row(link('+ Add case',()=>add(rules.length)),link('+ Add exception first',()=>add(0))),renderExpression(e.otherwise,'Otherwise',depth+1));
   if(rules.length>1)el.append(small('If several cases match, the highest one decides. To add amounts together, use separate calculations.'));
  }
  function renderDeclarations(parent,key,record=null){
   const owner=record||R();
   for(const a of owner[key]||[]){
    const alias=key==='aliases',check=record?'For each '+record.name:key==='conditions'?'Input check':'Result check';
    const d=disclosure((alias?a.name:check+' · Must satisfy')+'  ·  '+text(a.expression).slice(0,92));
    if(!alias)d.append(small('Saved check name · '+a.name));
    d.open=expanded.has(a.id)||!!visit(a.expression,v=>v.kind==='hole').length;
    const actions=row();
    if(alias){
     const list=uses(a.id);
     actions.append(small(list.length+' uses'));
     if(list.length>4){
      const all=disclosure('Find a use');
      list.forEach((e,i)=>all.append(link('Go to use '+(i+1)+' · '+place(e),()=>jump(e.nodeId))));
      actions.append(all);
     }else list.forEach((e,i)=>actions.append(link('Go to use '+(i+1),()=>jump(e.nodeId))));
    }else actions.append(small('Stops execution if the answer is No.'));
    actions.append(link('Rename',()=>renameValue(a,alias?'calculation':'check',owner[key])),link('Remove',()=>{
     if(alias&&uses(a.id).length)return message('Replace the uses of '+a.name+' before removing it.');
     change(()=>owner[key]=owner[key].filter(v=>v!==a));
    },'oe-danger'));
    d.ontoggle=()=>{if(d.isConnected){if(d.open)expanded.add(a.id);else expanded.delete(a.id);}};
    d.append(actions,renderExpression(a.expression));parent.append(d);
   }
  }
  function renderInputs(frozen){
   const pane=make('section','','oe-inputs');pane.append(make('h2','Inputs'));
   if(!R().inputs.length)pane.append(small('Add values that can change, or choose a fixed value in the rule.'));
   for(const p of R().inputs){
    const item=box('oe-input',make('strong',p.name||'Name this input'),small(describe(p)+(p.min?'':' · Optional')));
    const type=decl(p.type);
    if(type?.kind==='typeAlias'&&['int','number'].includes(type.type)&&!sheetModel.isMeasure(type)){
     const {min,max}=type.constraints||{};
     if(min!=null||max!=null)item.append(small([min!=null?'Minimum '+min:'',max!=null?'Maximum '+max:''].filter(Boolean).join(' · ')));
     if(!frozen)item.append(link('Edit limits',()=>editLimits(p,type),'oe-link','Edit limits for '+p.name));
    }
    if(!frozen){
     const use=link('Use',()=>useInput(null,p),'oe-soft','Use '+p.name);use.id='use-'+p.id;
     item.append(row(use,link('Edit',()=>{
       inputEditor(p.id);
       const refs=uses(p.id);
       if(refs.length&&$('context-editor').open){
        const details=disclosure('Where this input is used',...refs.map(x=>small(place(x))));
        $('context-body').append(details);
       }
     },'oe-link','Edit '+p.name)));
     if(connected())compositionContext.annotation(item,p);
    }else if(connected())item.append(small(compositionContext.sourceLabel(p)));
    pane.append(item);
   }
   if(!frozen){
    const add=link('+ Add input',()=>newInput(null,hint==='date'?'date':''),'oe-soft');add.id='ws-add';
    pane.append(add);
    if(connected()&&origin.earlierSteps?.length&&!compositionContext.workflowMode())pane.append(link('Use an earlier result',()=>priorResults(gaps()[0]||R().set.expression)));
   }
   return pane;
  }
  function outputRow(){
   const out=R().output,line=box('oe-output',make('h3','Output'));
   if(renaming){
    const input=field('Output name','Name this output',draftName);input.id='ws-result';
    input.removeAttribute('maxlength');
    input.oninput=()=>{
     draftName=input.value;dirtyName=true;storeLabel();
     const long=draftName.trim().length>120;
     if(long)message('Use up to 120 characters for the output name. Your full entry is still here.','ws-result');
     else if(nameProblem)message('');
    };
    input.onkeydown=e=>{if(e.key==='Enter'||e.key==='Escape'){e.preventDefault();e.key==='Enter'?commitName():cancelName();}};
    line.append(input,link('Confirm name',commitName,'oe-soft'),link('Cancel',cancelName));
   }else{
    const edit=link('Edit',()=>{renaming=true;draftName=named?out.name:'';redraw('ws-result');$('ws-result')?.select();},'oe-more','Rename output');edit.id='ws-rename';
    line.append(make('strong',named?out.name:'Name this output'),edit);
   }
   if(!gaps().length)line.append(small(describe(out)+(out.min?'':' · Optional')));
   return line;
  }
  // A carried total is only proposed for an exact, continuous tier.
  // Two numerically equal rates are independent until explicitly selected.
  function tiers(r){
   const same=window.FrielFormulaReading.sameExpression;
   const integer=e=>['number','int'].includes(e?.kind)&&/^\d{1,18}$/.test(e.value);
   const found=[];
   for(const a of [...r.aliases,{name:r.output.name,expression:r.set.expression}]){
    const outer=a.expression,mid=outer.otherwise;
    if(outer.kind!=='if'||outer.rules.length!==1||mid?.kind!=='if'||mid.rules.length!==1)continue;
    const low=outer.rules[0].when,high=mid.rules[0].when,body=mid.rules[0].then,end=mid.otherwise;
    if(low.kind!=='le'||high.kind!=='le'||!integer(low.right)||!integer(high.right)||
       !same(low.left,high.left)||body.kind!=='add'||end.kind!=='add')continue;
    const band=(calc,bound)=>calc.kind==='multiply'&&calc.left.kind==='subtract'&&
     same(low.left,calc.left.left)&&same(bound,calc.left.right);
    if(!band(body.right,low.right)||!band(end.right,high.right))continue;
    const rate=body.right.right,total=end.left;
    if(![rate,total,body.left].every(n=>n.kind==='number'&&integer(n)))continue;
    const width=BigInt(high.right.value)-BigInt(low.right.value);
    if(width<=0n)continue;
    const carry=value=>String(BigInt(body.left.value)+width*BigInt(value));
    found.push({a,rate,total,carry,low:low.right.value,high:high.right.value,base:body.left.value,width});
   }
   return found;
  }
  function tierEditor(rows){
   context('Review band rates',body=>{
    const list=box('oe-stack',small('Select only the calculations covered by this amendment. The same number can mean different things.'));
    const picks=rows.map(t=>{
     const check=make('input');check.type='checkbox';
     const label=make('label','','oe-check');label.append(check,t.a.name);
     const detail=small('');
     list.append(label,small('Above '+t.low+' through '+t.high+' · rate '+t.rate.value+' · carried total '+t.total.value),detail);
     return {...t,check,detail};
    });
    const rate=field('New band rate','Whole amount'),share=make('input'),name=field('Shared rate name','e.g. Middle rate');
    share.type='checkbox';
    const shared=make('label','','oe-check');shared.append(share,'These are the same contractual rate. Use one name and calculate each carried total from it.');
    const note=small('');
    list.append(box('oe-labelled','New band rate',rate),shared,name,note);
    const preview=()=>{
     const active=picks.filter(t=>t.check.checked),v=rate.value.trim(),valid=/^(0|[1-9]\d{0,17})$/.test(v);
     shared.hidden=active.length<2;
     if(shared.hidden)share.checked=false;
     name.hidden=!share.checked;
     for(const t of picks)t.detail.textContent=!t.check.checked?'Unchanged.':!valid?'Enter a whole rate to preview.':
      'Through '+t.low+' unchanged. Rate '+t.rate.value+' → '+v+'. Above '+t.high+' the carried total changes from '+t.total.value+' to '+t.carry(v)+' ('+t.base+' + '+t.width+' × '+v+'). The upper rate stays unchanged.';
     note.textContent=active.length+' selected · '+(2*active.length)+' values to review. Check examples crossing either boundary and those entirely above it.';
    };
    for(const t of picks)t.check.onchange=preview;
    rate.oninput=share.onchange=preview;preview();
    form(body,list,'Use reviewed values',()=>{
     const active=picks.filter(t=>t.check.checked),v=rate.value.trim();
     if(!active.length||!/^(0|[1-9]\d{0,17})$/.test(v))return 'Select a band and enter a whole non-negative rate.';
     if(active.some(t=>t.carry(t.rate.value)!==t.total.value))return 'A carried total uses another rule. Review that calculation separately.';
     if(share.checked&&(!name.value.trim()||duplicate(name.value.trim())||active.length<2))return 'Choose at least two uses and give the shared rate a distinct name.';
     if(share.checked&&R().aliases.length+R().conditions.length+R().postconditions.length>=64)return 'There is no space for another named calculation.';
     const id=uuid();
     change(r=>{
      if(share.checked)r.aliases.unshift({name:name.value.trim(),id,expression:point('number',{value:v})});
      for(const t of active){
       if(share.checked){
        const ref=()=>point('alias',{aliasId:id});
        assign(t.rate,ref());
        assign(t.total,pair('add',point('number',{value:t.base}),pair('multiply',point('number',{value:String(t.width)}),ref())));
       }else{
        t.rate.value=v;
        t.total.value=t.carry(v);
       }
       expanded.add(t.a.id);
      }
     });
    });
   });
  }
  function build(){
   const r=R(),e=r.set.expression,main=box('oe-main');
   main.append(make('h2','Rule'));sourceDetails(main);
   const bands=tiers(r);
   if(bands.length)main.append(row(link('Review band rates',()=>tierEditor(bands),'oe-soft'),small('Check the rate and the total carried into the next band together.')));
   for(const type of r.localTypes)if(type.kind==='record')renderDeclarations(main,'conditions',type);
   renderDeclarations(main,'conditions');renderDeclarations(main,'aliases');
   if(e.kind==='hole'&&hint==='date')main.append(row(link('Earlier of two dates',()=>limit(e,'earlier'),'oe-soft'),link('Later of two dates',()=>limit(e,'later'),'oe-soft')));
   main.append(renderExpression(e));
   const more=row(),v=infer(e),b=base(v);
   if(!many(v)&&(!b&&!['date','select','decision','record','advanced'].includes(hint)||['number','int'].includes(b))){

    for(const [k,label] of Object.entries(arithmetic))more.append(link(label,()=>append(e,k),'oe-soft'));
    more.append(link('Cap or minimum',()=>operation(e)));
   }
   if(b==='boolean'&&!(e.kind in logic)&&!(e.kind in comparisons))more.append(link('+ Add condition',()=>append(e,'and')));
   if((e.kind!=='if'||pairedLimit(e))&&e.kind!=='hole')more.append(link('+ Add exception',()=>put(e,point('if',decision(fresh(e))))));
   more.append(link('All operations',()=>operation(e)));
   if(e.kind==='hole')main.append(more);
   else main.append(disclosure('Add operation',more));
   for(const a of r.additions)main.append(box('oe-case',renderExpression(a.expression,'Add items'),link('Remove addition',()=>change(r=>r.additions=r.additions.filter(x=>x!==a)),'oe-danger')));
   if(many(r.output))C().additionControl(main);
   renderDeclarations(main,'postconditions');
   main.append(disclosure('Calculations, checks and output settings',
    row(link('+ Named calculation',()=>namePart(null)),link('+ Input check',()=>namePart(null,'conditions')),link('+ Result check',()=>namePart(null,'postconditions')),link('Output settings',()=>{derivedType='';outputEditor();})),
    ...r.localTypes.filter(t=>t.kind==='record'&&t.fields.length).map(t=>link('+ Check each '+t.name,()=>namePart(null,'conditions',t))),
    small('Checks must pass. Use a condition in the rule for an ordinary Yes or No.')));
   const missing=gaps(),repair=roundingRepair();
   if(!missing.length&&repair){
    const line=box('oe-recover',make('strong','Calculate the rounded amount once'),
     small(roundingHelp()),
     link('Calculate once',repairRounded,'primary'));
    line.setAttribute('role','status');main.append(line);
   }
   const shortRule=e.kind in arithmetic && !A().children(e.left).length && !A().children(e.right).length;
   if(!missing.length&&shortRule){
    const pair=main.querySelector('.oe-pair');
    if(pair){pair.setAttribute('role','group');pair.setAttribute('aria-label',readable(e));}
   }else if(!missing.length){
    const reading=box('oe-reading',small('How this works'),make('p',readable(e)));
    if(e.left?.left&&e.kind in arithmetic){
     const noun={subtract:'difference',add:'sum',multiply:'product',divide:'quotient'}[e.left.kind]||'result';
     const right=text(e.right),next={divide:'Divide the '+noun+' by '+right,multiply:'Multiply the '+noun+' by '+right,add:'Add '+right+' to the '+noun,subtract:'Subtract '+right+' from the '+noun};
     reading.append(small('First calculate '+text(e.left)+'. '+next[e.kind]+'.'));
    }
    if(e.right?.left&&e.kind in arithmetic)reading.append(small('Calculate '+text(e.right)+' before combining it with '+text(e.left)+'.'));
    main.append(reading);
   }else if(missing.length>1||r.inputs.length)main.append(row(small(missing.length+' '+(missing.length===1?'value':'values')+' left to choose'),link('Go to next',()=>jump(missing[0].nodeId))));

   if(v.issue)main.append(make('p',v.issue,'oe-error'));
   if(connected()){
    const current=origin.finalLabel||'None chosen';
    if(!compositionContext.isFinal()&&current!=='None chosen')main.append(small('Current contract result · '+current));
    if(origin.consumers?.length)main.append(small('Used by '+[...new Set(origin.consumers)].join(', ')+'. Review the effect before updating.'));
   }
   if(connected()&&!compositionContext.ready())compositionContext.pending(main);
   return main;
  }
  // Only extract an operand evaluated on every branch of a recognised
  // limit. Hoisting a division from an arbitrary decision could change it.
  function roundingRepair(){
   let e=R().set.expression;
   const same=window.FrielFormulaReading.sameExpression;
   while(e?.kind==='if'&&e.rules.length===1){
    const {when:w,then:t}=e.rules[0];
    if(!['gt','lt'].includes(w.kind))return;
    const selection=same(w.left,t)&&same(w.right,e.otherwise);
    const absolute=w.kind==='lt'&&w.right.kind==='number'&&w.right.value==='0'&&
      t.kind==='subtract'&&same(w.right,t.left)&&same(w.left,t.right)&&same(w.left,e.otherwise);
    if(!selection&&!absolute)return;
    e=w.left;
   }
   if(e.kind!=='halfUp'||e===R().set.expression)return;
   const parts=visit(R().set.expression,n=>n.kind==='halfUp');
   if(!parts.every(n=>same(n,e))||visit(e,n=>['item','result','self','hole'].includes(n.kind)).length)return;
   return {e,parts};
  }
  function roundingHelp(){
   return 'The next operation reuses your rounded amount. Calculate it once and use that result wherever it is needed. This keeps the same rounding and only changes the draft.';
  }
  function repairRounded(){
   const plan=roundingRepair();
   if(!plan||locked())return;
   const {e,parts}=plan;
   if(R().aliases.length+R().conditions.length+R().postconditions.length>=64)return message('There is no space for another named calculation.');
   let name='Rounded amount',i=2;
   while(duplicate(name))name='Rounded amount '+i++;
   const id=uuid(),expression=fresh(e);
   expanded.add(id);
   change(r=>{
    r.aliases.push({id,name,expression});
    for(const part of parts)assign(part,point('alias',{aliasId:id}));
   },'pick-'+expression.nodeId);
  }
  function check(trying=false){
   if(roundingRepair())return 'Calculate the rounded amount once before applying the limit. Choose Calculate once in Build.';
   const missing=gaps();
   if(missing.length)return 'Choose a value for '+place(missing[0])+'.';
   const r=R(),issue=infer(r.set.expression).issue;
   if(issue)return issue;
   if(!trying&&!named)return 'Name the output.';
   const unused=r.inputs.find(p=>!uses(p.id).length);
   if(unused)return 'Use '+unused.name+' in the rule or remove it from Inputs.';
   if(!S().name.trim()||S().name==='Untitled function')return 'Name the function.';
   return state.findings?.[0]?.message||'';
  }
  function sources(){
   return JSON.stringify([compositionContext.isFinal(),...R().inputs.map(p=>[p.id,compositionContext.sourceLabel(p)])]);
  }
  async function inspect(){
   if(changing||stop()||returningToComposition||locked())return;
   if(inlineLabel)finishInlineLabel();
   const subject=state,gen=generation;changing=true;
   try{
    await flush();if(subject!==state||gen!==generation)return;
    const problem=check();
    if(roundingRepair()){
     root.querySelector('.oe-recover .primary')?.focus();
     return;
    }
    if(problem){
     if(!named){renaming=true;redraw('ws-result');}
     message(problem);
     const finding=state.findings?.[0];
     if(gaps().length)jump(gaps()[0].nodeId);
     else if(finding&&A().find(finding.ownerId))jump(finding.ownerId);
     return;
    }
    if(connected()&&!compositionContext.ready())return message('Check the input connections first.');
    const invalid=compositionContext.invalidSource();
    if(invalid){
     message('Choose a source for '+invalid.name+' in Inputs before applying this change.');
     $('use-'+invalid.id)?.closest('.oe-input')?.querySelector('.input-source-selector')?.focus();
     return;
    }
    let prior;
    if(origin?.attachment?.kind==='definition'){
     const ref=origin.attachment;
     prior=(await api('/api/functions/'+ref.functionId+'/revisions/'+ref.revision)).step;
    }else if(!connected()){
     const versions=await api(path()+'/revisions');
     const n=Math.max(0,...versions.filter(v=>!v.kind||v.kind==='definition').map(v=>v.revision));
     if(n)prior=(await api(path()+'/revisions/'+n)).step;
    }
    if(subject!==state||gen!==generation||openEntry())return;
    review={hash:state.definitionHash,revision:state.editRevision,sources:sources(),prior,useStepResult:false};
    message('');redraw('ws-confirm');
   }catch(e){message(e.message);}finally{changing=false;}
  }
  function summary(){
   const r=R(),pane=box('oe-main',make('h2',r.output.name),small(describe(r.output)));
   for(const t of r.localTypes)for(const c of t.conditions||[])pane.append(make('p','For each '+t.name+' · '+c.name+' · '+text(c.expression)));
   for(const a of r.conditions){
    const e=a.expression;
    const label=e.kind==='ge'&&['number','int'].includes(e.right.kind)&&e.right.value==='0'?
     text(e.left)+' must be zero or more. A negative value stops this calculation.':
     'Must be true before calculating · '+text(e);
    pane.append(box('oe-stack',make('p',label),disclosure('Saved check name',small(a.name))));
   }
   for(const a of r.aliases)pane.append(make('p','Calculation · '+a.name+' = '+text(a.expression)));
   pane.append(make('p',readable(r.set.expression),'oe-reading'));
   for(const a of r.additions)pane.append(make('p','Add items · '+text(a.expression)));
   for(const a of r.postconditions)pane.append(box('oe-stack',make('p','Must be true of the result · '+text(a.expression)),small('Check name · '+a.name)));
   if(review?.prior){
    const old=review.prior.rune;
     for(const band of tiers(old)){
      const rate=matches(v=>v.nodeId===band.rate.nodeId)[0],total=matches(v=>v.nodeId===band.total.nodeId)[0];
      if(!rate||!total)continue;
      const next=rate.kind==='alias'?r.aliases.find(a=>a.id===rate.aliasId)?.expression:rate;
      if(next?.value===band.rate.value&&total.value===band.total.value)continue;
      const line=box('oe-recover',make('strong',band.a.name),small('Rate '+band.rate.value+' → '+text(rate)+'. Carried total '+band.total.value+' → '+text(total)+'.'));
      if(total.kind==='number'&&/^\d{1,18}$/.test(next?.value)&&band.carry(next.value)!==total.value)line.append(make('p','Check the carried total before proceeding. This band reaches '+band.carry(next.value)+'.','oe-error'));
      pane.append(line);
     }
    pane.append(disclosure('Previous version',make('p',old.output.name+' = '+text(old.set.expression,old))));
    if(origin?.consumers?.length){
     const change=old.output.type!==r.output.type||old.output.min!==r.output.min||old.output.max!==r.output.max||JSON.stringify(decl(old.output.type,old))!==JSON.stringify(decl(r.output.type));
     pane.append(make('p',(change?'The output type or availability changed. Recheck connections for ':'This output is used by ')+[...new Set(origin.consumers)].join(', ')+'.','oe-caution'));
    }
   }
   if(connected()){
    const source=origin.finalSource,here=source?.occurrenceId===origin.occurrenceId&&!source.fieldPath?.length;
    pane.append(make('strong','Contract result · '+(here||compositionContext.isFinal()?r.output.name:origin.finalLabel||'See Design Studio')));
    if(review&&!here&&!compositionContext.isFinal()&&!compositionContext.workflowMode()){
     const label=make('label','','oe-check'),cb=make('input');cb.type='checkbox';cb.checked=review.useStepResult;
     cb.onchange=()=>review.useStepResult=cb.checked;
     label.append(cb,make('span','Use '+r.output.name+' as the contract result when I apply this step'));
     pane.append(box('oe-recover',label,small('Leave this unchecked to keep the current contract result.')));
    }
    if(review)pane.append(small('Applying changes this step. Run the contract tests again before approval.'));
   }
   sourceDetails(pane);
   return pane;
  }
  async function confirmReview(){
   if(changing||returningToComposition||!review||owner!==state)return;
   if(review.hash!==state.definitionHash||review.revision!==state.editRevision||review.sources!==sources()||savedGeneration!==generation||state.findings?.length||compositionContext.invalidSource()){
    review=null;redraw();message('The rule or a connection changed. Review the latest version.');return;
   }
   changing=true;const subject=state,visit=navigationEpoch;
   $('ws-confirm').disabled=true;$('builder').inert=true;
   try{
    if(connected())await returnToComposition(false,null,review.useStepResult);
    else{
     const v=await api(path()+'/revisions','POST',{expectedDraftRevision:review.revision,definitionHash:review.hash});
     if(v.kind!=='definition')throw Error('Finish this rule before saving a version.');
     if(subject===state&&visit===navigationEpoch)await reviewSaved(subject.id,v.revision);
    }
   }catch(e){message(e.message);}finally{changing=false;if(!returningToComposition){$('builder').inert=false;redraw();}}
  }
  // Only the unpublished target runs as a draft. Earlier steps retain
  // their saved version pins. No application, approval or workflow edit.
  async function tryConnectedDraft(trigger,ready){
   const gen=generation;
   try{
    await flush();
    if(!ready()||gen!==generation)return;
    if(compositionContext.invalidSource()||!compositionContext.ready())throw Error('Check the input sources in Build.');
    if(check(true))throw Error(check(true));
    const view=await api('/api/workbench/compositions/'+origin.compositionId);
    if(!ready())return;
    if(view.packageRevision!==origin.expectedRevision||view.contentHash!==origin.compositionHash)throw Error('The contract changed. Reopen this step in Design Studio.');
    const target={occurrenceId:origin.occurrenceId,name:S().name,step:clone(S())};
    const bindings=view.instruction.bindings.filter(b=>b.destination.occurrenceId!==target.occurrenceId);
    view.inputContracts=[...(view.inputContracts||[])];
    for(const p of R().inputs){
     let source=compositionContext.trialSource(p.id);
     if(source?.kind==='supplied'){
      const inputId=uuid();
      source={kind:'input',inputId};
      view.inputContracts.push({instructionInputId:inputId,name:p.name,port:p,localTypes:R().localTypes});
     }
     bindings.push({destination:{occurrenceId:target.occurrenceId,inputPortId:p.id},source});
    }
    view.instruction.bindings=bindings;
    const subject={id:state.id,editRevision:state.editRevision,definitionHash:state.definitionHash};
    await window.FrielTrials.studio({subject:view,reviewContext:{saved:true,definition:{}},trialApi:api,
      draftSubject:subject,current:()=>ready()&&generation===gen&&state.definitionHash===subject.definitionHash},target,true,trigger);
   }catch(error){if(ready())notice(error.message);}
  }
  function showTest(){
   const subject=state,gen=generation,r=R(),ref=state.selectedReference;
   const ready=()=>subject===state&&gen===generation&&testing;
   trial.signature=r.inputs.map(p=>({...p,unit:sheetModel.measure(p,r)}));
   trial.output=JSON.stringify([r.output.type,r.output.min,r.output.max,r.localTypes]);
   if(!locked()&&roundingRepair()){
    const fix=link('Calculate once',()=>{
     if(!ready()||!roundingRepair())return;
     testing=false;repairRounded();redraw('ws-test');
    },'primary');
    const line=box('oe-recover',make('strong','Before testing'),small(roundingHelp()),fix);
    line.setAttribute('role','status');root.append(line);return;
   }
   const m=sheetModel.read(r);
   const attached=connected()&&locked()&&ref&&!compositionContext.needsAttachment()&&!compositionContext.hasPending();
   const linked=attached&&(origin.workflow||origin.linked);
   const transfer=(inputs,upstream=false)=>returnToComposition(false,{inputs,upstream,ports:r.inputs,locals:r.localTypes,
    occurrenceId:origin.occurrenceId,functionId:state.id,reference:ref,
    definitionHash:origin.workflow?.definitionHash||origin.compositionHash,
    revision:origin.workflow?.revision??origin.expectedRevision});
   if(connected()&&!locked()&&!compositionContext.workflowMode()&&r.inputs.some(p=>compositionContext.trialSource(p.id)?.kind==='output')){
    const run=link('Run earlier steps',()=>tryConnectedDraft(run,ready),'primary');
    root.append(box('oe-recover',run,small('Test the saved steps with this draft, or enter examples below. This does not apply your edit.')));
   }
   if(linked){
    const intro=box('oe-recover',make('strong','Test with the saved contract'),
     small('Use the agreed terms and calculate earlier results. Only contract inputs can change. Choose Run test after checking the values.'),
     row(link('Run earlier steps',()=>{if(ready())transfer({},true);},'primary'),
     link('Try hypothetical values',()=>{trial.hypothetical=true;redraw();})));
    root.append(intro);
    if(!trial.hypothetical)return;
   }
   root.append(make('p',linked?'Hypothetical step only · You can change agreed terms here. The result is not evidence for this contract. Only unchanged inputs can carry over.':'Step test only · Try values here. Contract tests check all connected steps and count towards approval.','oe-trial'));
   const panel=window.FrielTrials.panel({
    automatic:true,fn:state.id,hash:state.definitionHash,api,ports:r.inputs,output:r.output,locals:r.localTypes,
    divisors:matches(v=>v.kind==='divide'&&v.right.kind==='reference').map(v=>v.right.inputId),
    listRule:!r.additions.length?r.set.expression:null,
    sumInput:r.set.expression.kind==='sum'&&!r.additions.length?r.set.expression.value?.inputId:null,
    checkTarget:(phase,id)=>{
     if(locked()||!['conditions','postconditions'].includes(phase))return;
     const item=r[phase]?.find(c=>c.id===id);
     if(item)return ()=>jump(item.expression.nodeId);
    },
    hypothetical:!!linked,
    contract:attached?async inputs=>{if(ready())await transfer(inputs);}:null,
    rule:[...r.aliases.map(a=>a.name+' = '+text(a.expression)),readable(r.set.expression)].join(' · '),subtitle:ref?'Saved step · version '+ref.revision:'Draft step',
    preview:m?inputs=>{
     if(sheetModel.unitIssue(m,r))return {issue:sheetModel.unitIssue(m,r)};
     const info=sheetModel.preview(m,r,Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,String(v)])));
     const e=r.set.expression;
     if(info.line&&e.kind==='multiply'&&e.right.kind==='reference'&&e.left.kind==='if'){
      const rate=r.inputs.find(p=>p.id===e.right.inputId),limit=pairedLimit(e.left);
      if(limit&&!limit.date&&rate&&sheetModel.measure(rate,r)==='Percentage as fraction'&&inputs[rate.id]!=null){
       const percent=window.FrielTrials.format(inputs[rate.id],rate,r.localTypes);
       info.line='Use '+percent+' of the amount after applying the '+limit.title.toLowerCase()+'.';
      }
     }
     return info;
    }:null,
    precisionTarget:()=>{
     if(roundingRepair())return {label:'the repeated rounding',open:()=>root.querySelector('.oe-recover .primary')?.focus()};
     const parts=matches(v=>v.kind==='divide'||v.kind==='halfUp');
     if(!parts.length||!parts.every(x=>window.FrielFormulaReading.sameExpression(x,parts[0])))return null;
     return {label:text(parts[0]),open:()=>{if(!locked())jump(parts[0].nodeId);}};
    },
    evidence:host=>{
     for(const p of r.inputs)if(connected())host.append(small(p.name+' · '+compositionContext.sourceLabel(p)));
     sourceDetails(host);
    },
    run:async(inputs,expected,progress,current)=>{
     await flush();
     if(!ready()||!current())throw Error('The draft changed. Run the test again.');
     const issue=check(true);if(issue)throw Error(issue);
     const desktop=await api('/api/desktop').catch(()=>null);
     if(!desktop?.compiler)throw Error('Rune compiler unavailable.');
     if(!ready()||!current())throw Error('The draft changed. Run the test again.');
     return ref?window.FrielTrials.saved(api,ref,inputs,expected):window.FrielTrials.draft(api,state,inputs,expected);
    }
   },trial);
   root.append(panel);
   if(locked())savedExamples(root,simpleRule(r));
  }
  function renderSheet(){
   if(!state)return;
   if(owner!==state)reset();
   const builder=$('builder'),ai=assisted(),frozen=locked();
   const visible=['native-connected/7','native-connected/9'].includes(state.featureProfile);
   builder.classList.add('has-studio');builder.classList.toggle('is-worksheet',visible);builder.classList.toggle('is-review',!!review);
   $('function-status').hidden=!frozen;
   $('function-name').disabled=frozen||!!review||testing;
   $('edit-function').hidden=testing||!frozen;
   $('workspace-home').hidden=true;if($('fr-back-step'))$('fr-back-step').hidden=true;
   back.hidden=false;back.textContent='‹  Back to '+(connected()?origin.returnView==='rune'?'code':'Design Studio':'saved functions');
   $('functions-link').hidden=true;
   $('composition-return').hidden=visible||!connected()||frozen&&!compositionContext.needsAttachment()&&!compositionContext.hasPending();
   $('canvas').hidden=visible;root.hidden=bar.hidden=!visible;
   details.hidden=!!review||testing;details.querySelector('summary').textContent='More';
   tools.replaceChildren();
   if(!visible){root.replaceChildren();bar.replaceChildren();return;}
   if(!frozen)tools.append(link('Description',()=>{if(!stop())editName('description');},'ws-link'));
   if(frozen&&state.readOnlyRevision>1)tools.append(link('Review versions',()=>$('review-versions').click(),'ws-link'));
   $('edit-function').textContent='Edit draft';
   const key=JSON.stringify([S(),frozen,!!review,testing,compositionContext.ready(),sources(),history.length,redo.length,!!saveError,returningToComposition,renaming,named,hint]);
   if(lastKey===key||testing&&root.querySelector('.ft-panel'))return;
   const old=document.activeElement,stable=root.contains(old)||bar.contains(old)?old.id:'',start=old?.selectionStart,end=old?.selectionEnd;
   lastKey=key;bar.replaceChildren();root.replaceChildren();
   if(!review){
    const tabs=box('ws-modes');tabs.setAttribute('role','group');tabs.setAttribute('aria-label','Advanced editor');
    for(const [label,test] of [['Build',false],['Test',true]]){
     const b=link(label,()=>{
      if(test===testing||returningToComposition||stop())return;
      if(inlineLabel)finishInlineLabel();
      if(test&&gaps().length){message('Choose the remaining values before testing.');jump(gaps()[0].nodeId);return;}
      testing=test;details.open=false;problem='';redraw('ws-'+label.toLowerCase());
     },'ws-mode');b.id='ws-'+label.toLowerCase();b.setAttribute('aria-pressed',String(test===testing));tabs.append(b);
    }
    bar.append(tabs);
   }
   if(testing){showTest();$('ws-test').focus();return;}
   if(review){
    const apply=link(returningToComposition?returnPhase:connected()?origin.attachment?'Update step':'Add to step':'Save version',confirmReview,'primary');
    apply.id='ws-confirm';apply.disabled=!!state.findings?.length||!!roundingRepair()||returningToComposition||connected()&&!compositionContext.ready();
    bar.append(link('Edit',()=>{review=null;redraw('ws-review');},'ws-link'),apply);
   }else if(!frozen){
    const u=link('Undo',()=>travel(false),'ws-link'),y=link('Redo',()=>travel(true),'ws-link'),b=link('Review',inspect,'primary');
    u.disabled=!history.length;y.disabled=!redo.length;b.id='ws-review';b.disabled=!!saveError;
    bar.append(u);if(redo.length)bar.append(y);bar.append(b);
   }else if(connected()&&(compositionContext.needsAttachment()||compositionContext.hasPending())){
    const add=link('Review',()=>{review={hash:state.definitionHash,revision:state.editRevision,sources:sources()};redraw('ws-confirm');},'primary');
    add.disabled=!compositionContext.ready()||returningToComposition;bar.append(add);
   }
   const status=make('p',problem,'oe-error');status.id='ws-problem';status.setAttribute('role','alert');status.hidden=!problem;
   const grid=box('oe-sheet',renderInputs(frozen||review),review||frozen?summary():build());
   if(!review&&!frozen){
    const output=outputRow();
    grid.classList.add('oe-flow');
    const expression=R().set.expression;
    if(R().inputs.length>4||matches(()=>true).length>5||R().localTypes.some(t=>t.kind==='record')||expression.kind==='if')grid.classList.add('oe-expanded');
    grid.append(output);
   }
   root.append(status);
   if(recovery&&!review&&!frozen)root.append(recoverPanel());
   root.append(grid);placeProblem(status);
   const target=$(focus||stable);
   if(target&&(root.contains(target)||bar.contains(target))){
    for(let d=target.parentElement;d&&d!==root;d=d.parentElement)if(d.tagName==='DETAILS')d.open=true;
    target.focus({preventScroll:!focus});
    if(!focus&&start!=null&&target.type==='text')target.setSelectionRange(start,end);
   }
   focus='';
  }
  back.onclick=()=>{if(connected())backToCanvas();else{if(!stop())$('functions-link').click();}};
  function leave(){
   back.hidden=true;owner=null;testing=false;trial={};assistedId='';root.replaceChildren();bar.replaceChildren();tools.replaceChildren();
   $('builder').classList.remove('is-worksheet','is-review','has-studio');
  }
  return {render:renderSheet,start,leave,checkpoint,expressionChanged:()=>{if(owner===state&&['native-connected/7','native-connected/9'].includes(state.featureProfile))derive();},park:()=>{if(openEntry()){storeLabel();dirtyName=false;}},toggle:()=>redraw(),invalidate,openEntry,stop,assisted,
   nameEdited:()=>{},changed:()=>{invalidate();recovery=null;if(!replaying)redo=[];review=null;problem='';},
   undo:forward=>travel(!!forward)};
 })();
 function render(){if(!state)return;const focused=document.activeElement,focusSnapshot=captureFocus();$('builder').hidden=false;$('function-list').hidden=true;placeWorkspaceReturn(true);document.body.dataset.functionReady='ready';
  $('function-name').textContent=state.step.name||'Untitled function';const purpose=state.step.purpose===state.step.name||state.step.purpose==='Disposable Export DSL Code verification example; not approval of an owner contract.'?'':state.step.purpose;$('function-purpose').textContent='Edit description';$('function-purpose').hidden=locked();$('builder').classList.toggle('definition-locked',locked());$('edit-function').textContent=state.readOnlyRevision?'Edit current draft':'Edit function';
  $('edit-function').hidden=!locked();
  let comparison=$('compare-saved-rules');
  if(state.readOnlyRevision>1&&!comparison){
   comparison=button('Review saved versions',()=>$('review-versions').click(),'quiet');
   comparison.id='compare-saved-rules';$('function-logic-toggle').after(comparison);
  }
  if(comparison)comparison.hidden=!(state.readOnlyRevision>1);
  let stepReturn=$('fr-back-step');
  if(origin&&!stepReturn){
   stepReturn=button('Back to step',()=>backToCanvas(),'quiet');stepReturn.id='fr-back-step';$('workspace-home').before(stepReturn);
  }
  if(stepReturn)stepReturn.hidden=!compositionContext.active();
  const atSavedAttachment = state.readOnlyRevision && !compositionContext.hasPending() && !compositionContext.needsAttachment();
  const returnToRune = atSavedAttachment && origin?.returnView==='rune';
  const returnLabel = returnToRune ? 'Back to View code' : 'Use function';
  const applyControl=$('composition-return');
  applyControl.hidden=!compositionContext.active()||!!(atSavedAttachment&&!returnToRune);
  applyControl.disabled=returningToComposition||compositionContext.active()&&!compositionContext.ready();
  applyControl.textContent=returningToComposition?returnPhase:returnLabel;
  applyControl.title=returnToRune?'Return to View code':'Save this function, apply its input sources and return to the step';
  applyControl.setAttribute('aria-label',returningToComposition?returnPhase:returnToRune?returnLabel:'Use function and return to the step');
  renderVersionStatus();
  // Do not build a second, hidden editor for the same tree. Legacy profiles
  // retain their own controls and original declaration rules.
  if(['native-connected/7','native-connected/9'].includes(state.featureProfile)){
   renderInlineLabels();
   const before=buildingContext;buildingContext=$('context-editor').open;
   try{scalarEditor.refreshContext();}finally{buildingContext=before;}
   renderSave();worksheet.render();
   if(focused&&!focused.isConnected&&!$('context-editor').open&&!$('worksheet').contains(document.activeElement))restoreFocus(focusSnapshot);
   return;
  }
  const findings=localFindings();
  $('canvas-help').textContent='';$('canvas-guidance').hidden=true;
  $('edit-calculation').hidden=locked();$('edit-calculation').textContent=scalarEditor.canvasEditing?.()?'Done':'Edit';$('edit-output').hidden=locked();$('output-name').hidden=locked();$('output-name-static').hidden=!locked();$('output-name-static').textContent=state.step.rune.output.name||'Output';$('output-type-static').hidden=!locked();$('output-type-static').textContent=scalarEditor.displayType(state.step.rune.output)+(state.step.rune.output.min===0?' · Optional':'');$('add-input').hidden=locked();$('add-input').disabled=locked();$('add-input').className='add-button';$('add-operation').hidden=locked();$('add-operation').disabled=locked();const retainInputs=inlineLabel?.kind==='input'&&inlineLabel.owner===state.id&&state.step.rune.inputs.some(p=>p.id===inlineLabel.id)&&!!inlineLabel.form?.isConnected;if(!retainInputs){$('input-cards').replaceChildren();
  for(const p of orderedInputs()){const card=make('article','','input-card');card.dataset.input=p.id;const head=make('div','','card-head'),name=locked()?make('span',p.name||'Name this input','card-title'):button(p.name||'Name this input',()=>inputEditor(p.id),'card-title'),edit=button('•••',()=>inputEditor(p.id),'quiet');edit.setAttribute('aria-label','Edit '+(p.name||'unnamed input'));edit.textContent='Edit';const actions=make('div','','input-actions'),remove=button('',()=>removeInput(p.id),'input-delete remove-input');remove.setAttribute('aria-label','Remove input '+(p.name||'unnamed input'));remove.title='Remove input';remove.disabled=locked();remove.append(trashIcon());actions.append(edit,remove);head.append(name,actions);card.append(head);const type=locked()?make('span',scalarEditor.displayType(p),'input-type-control'):button(scalarEditor.displayType(p),()=>inputEditor(p.id),'input-type-control quiet');if(!locked())type.setAttribute('aria-label','Type and settings for '+(p.name||'unnamed input'));card.append(type);if(!p.name.trim())card.append(make('p','Name this input.','local-error'));if(scalar())scalarEditor.inputDetails(card,p);if(p.min===0||Object.keys(p.constraints||{}).length)card.append(make('small',[(p.min===0?'Optional':''),(Object.keys(p.constraints||{}).length?'Value rules applied':'')].filter(Boolean).join(' · '),'input-contract-note'));compositionContext.annotation(card,p);$('input-cards').append(card);}}else{for(const port of orderedInputs()){const card=[...$('input-cards').querySelectorAll('[data-input]')].find(e=>e.dataset.input===port.id);const name=card?.querySelector('.card-title');if(name)name.textContent=port.name||'Name this input';card?.querySelector('.input-delete')?.setAttribute('aria-label','Remove input '+(port.name||'unnamed input'));card?.querySelector('.input-type-control')?.setAttribute('aria-label','Type and settings for '+(port.name||'unnamed input'));}}
  $('calculation-cards').replaceChildren();$('output-type').textContent=scalar()?scalarEditor.labels[state.step.rune.output.type]:'Number';$('output-name').textContent=state.step.rune.output.name||'Name this output';$('output-cardinality').textContent=state.step.rune.output.min===0?'Optional value (0..1)':'Exactly one value (1..1)';$('empty-function-help').hidden=state.step.rune.set.expression.kind!=='hole';$('expression').replaceChildren();$('canvas').classList.toggle('compact',state.layout?.arrangement==='compact');scalarEditor?.renderOverview?.();const rune=state.step.rune;$('canvas').classList.toggle('single-calculation',!['aliases','conditions','postconditions','additions'].some(key=>(rune[key]||[]).length)&&['hole','reference','number','int','string','boolean','date','time','dateTime','add','subtract','multiply','divide','concat'].includes(rune.set.expression.kind));$('output-card').classList.toggle('simple-output',!rune.localTypes?.some(t=>t.id===rune.output.type)&&rune.output.max===1);$('edit-output').textContent=(scalarEditor.displayType?.(rune.output)||'Number')+(rune.output.min===0?' · Optional':'');renderSetupGuidance(findings);renderInlineLabels();
  $('output-column').querySelectorAll(':scope > .composition-pending').forEach(e=>e.remove());compositionContext.pending($('output-column'));guidance?.render();{const previous=buildingContext;buildingContext=$('context-editor').open;try{scalarEditor.refreshContext();}finally{buildingContext=previous;}}renderSave();drawBusinessRule();worksheet.render();if(focused&&!focused.isConnected&&!$('context-editor').open)restoreFocus(focusSnapshot);requestAnimationFrame(drawConnections);
 }
 function renderSetupGuidance(findings){
  const builder=$('builder');for(const message of builder.querySelectorAll('.builder-field-guidance'))message.remove();
  for(const control of builder.querySelectorAll('[data-setup-described]')){const own=new Set(control.dataset.setupDescribed.split(' ')),remaining=(control.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&!own.has(id));if(remaining.length)control.setAttribute('aria-describedby',remaining.join(' '));else control.removeAttribute('aria-describedby');delete control.dataset.setupDescribed;}
  const anchors=[...builder.querySelectorAll('[data-node],[data-rule],[data-declaration],[data-definition],[data-field],[data-input-owner],#input-cards > [data-input]')],r=state.step.rune,seen=new Set();
  const owns=(value,id)=>!!value&&typeof value==='object'&&(value.id===id||value.nodeId===id||Object.values(value).some(child=>typeof child==='object'&&owns(child,id)));
  const uses=(type,id,visited=new Set())=>{if(visited.has(type))return false;visited.add(type);const declaration=(r.localTypes||[]).find(d=>d.id===type);return !!declaration&&(owns(declaration,id)||[declaration.type,...(declaration.fields||[]).map(f=>f.type),...(declaration.alternatives||[]).map(a=>a.type)].filter(Boolean).some(next=>uses(next,id,visited)));};
  for(const finding of findings){if(!finding.message||finding.message==='Saving your changes…')continue;const owner=finding.ownerId;
   let target=owner===state.step.id?builder.querySelector('.title-group'):owner===r.output.id?$('output-card'):anchors.find(e=>Object.values(e.dataset).includes(owner));
   if(!target&&owner){const input=(r.inputs||[]).find(p=>uses(p.type,owner));if(input)target=anchors.find(e=>e.dataset.input===input.id);else if(uses(r.output.type,owner))target=$('output-card');}
   target=target||$('function-block-read');
   if(!target.getClientRects().length)target=target.closest('#input-cards>article,#output-card')||$('function-block-read');
   const duplicate=(owner||target.id||'calculation')+'\n'+finding.message;if(seen.has(duplicate))continue;seen.add(duplicate);
   if([...target.querySelectorAll('.local-error,.field-error')].some(e=>e.getClientRects().length&&e.textContent===finding.message))continue;
   const input=(r.inputs||[]).find(p=>p.id===owner);if(input&&!input.name.trim()&&target.querySelector('.local-error')?.getClientRects().length)continue;
   const message=make('p',finding.message,'builder-field-guidance');message.id='setup-guidance-'+uuid();
   const control=target.matches('button,input,textarea,select')?target:target.querySelector('button,input,textarea,select');if(target.matches('button,input,textarea,select'))target.parentElement.insertBefore(message,target.nextSibling);else target.append(message);
   if(control){const prior=(control.getAttribute('aria-describedby')||'').split(' ').filter(Boolean);control.setAttribute('aria-describedby',[...prior,message.id].join(' '));control.dataset.setupDescribed=[control.dataset.setupDescribed,message.id].filter(Boolean).join(' ');}
  }
 }
 function resetEditing(){
  inlineLabel=null;generation=0;savedGeneration=0;history=[];pendingRestorations={};
  saveError=null;savePromise=null;meaningEpoch++;
 }

 async function open(id,discard=false){
  const visit=++navigationEpoch;
  try {
   if(state&&!discard)await flush();
   if(navigationEpoch!==visit)return;
   let response=await api('/api/functions/'+id);
   if(exactRevision&&id===exactOwner){
    const exact=await api('/api/functions/'+id+'/revisions/'+encodeURIComponent(exactRevision));
    response={...response,draftDefinitionHash:response.definitionHash,step:exact.step,definitionHash:exact.definitionHash,findings:exact.findings,
     expressionTypes:exact.expressionTypes,approval:null,readOnlyRevision:exact.revision,selectedReference:exact.reference};
   }
   if(navigationEpoch!==visit)return;
   closeContext();
   resetEditing();
   state=response;
   compositionContext.loaded();
   if(!location.hash)window.history.replaceState(null,'',location.pathname+location.search+'#'+id);else location.hash=id;
   notice();
   render();
   if(state.readOnlyRevision)loadSavedApproval(response,visit);
   if(origin?.newFunctionId===id&&!sessionStorage.getItem('friel.function.named-prompt.'+id)){
    sessionStorage.setItem('friel.function.named-prompt.'+id,'shown');
    if(guideEligible())startGuide();else editName(true);
   }
  } catch(error){if(navigationEpoch===visit)throw error;}
 }
 function candidate(id,revision=null){if(origin){origin={...origin,candidateFunctionId:id};sessionStorage.setItem('friel.function.origin',JSON.stringify(origin));}exactRevision=revision;exactOwner=id;const url=new URL(location.href);if(revision)url.searchParams.set('revision',revision);else url.searchParams.delete('revision');window.history.replaceState(null,'',url.pathname+url.search+(id?'#'+id:''));}
 async function reviewSaved(id,revision=null){candidate(id,revision);await open(id);}
 async function savedVersions(row,visit){const choiceVisit=++savedChoiceEpoch;const target=$('function-items');try{const [head,versions]=await Promise.all([api('/api/functions/'+row.id),api('/api/functions/'+row.id+'/revisions')]);if(choiceVisit!==savedChoiceEpoch||visit!==navigationEpoch||state||!origin)return;target.replaceChildren();const back=button('All saved functions',()=>showList().catch(e=>notice(e.message)),'quiet');target.append(back,make('h3',head.step.name||'Untitled function'),make('p','Choose a draft or saved version. Review and apply your choice to '+(origin.componentName||'this step')+'.','muted'));const choice=(text,revision)=>{const b=button(text,()=>{if(!b.isConnected||choiceVisit!==savedChoiceEpoch||visit!==navigationEpoch||state)return;reviewSaved(row.id,revision).catch(e=>{if(visit+1===navigationEpoch)notice(e.message);});},'function-row');return b;};target.append(choice('Review current draft · '+(head.findings.length?'Incomplete':'Complete'),null));for(const revision of versions)target.append(choice('Review revision '+revision.revision+' · '+(revision.approved?'Approved':'Unapproved'),revision.revision));back.focus();}catch(error){if(choiceVisit===savedChoiceEpoch&&visit===navigationEpoch&&!state)throw error;}}
 // The composition entry makes one small choice before loading the saved library.
 async function chooseFunctionEntry(error=''){
  if(!origin)return showList();
  const visit=++navigationEpoch,entryOrigin=origin;savedChoiceEpoch++;
  if(state)await flush();if(navigationEpoch!==visit)return;
  closeContext();worksheet.leave();state=null;if(!origin){location.replace('/?desk=functions');return;}compositionContext.loaded();
  const url=new URL(location.href);url.searchParams.delete('revision');window.history.replaceState(null,'',url.pathname+url.search);exactRevision=null;exactOwner='';
  placeWorkspaceReturn(false);$('workspace-home').hidden=false;$('builder').hidden=true;$('function-list').hidden=true;$('composition-return').hidden=true;$('save-status').textContent='';notice();
  let chosen=false,epoch;const dialog=$('context-editor');
  const live=control=>!chosen&&!state&&origin===entryOrigin&&navigationEpoch===visit&&contextEpoch===epoch&&dialog.open&&control.isConnected;
  context('Add a function',body=>{
   body.append(make('p','For '+(origin.componentName||'this step'),'muted'));
   if(error){const message=make('p',error,'entry-error');message.setAttribute('role','alert');body.append(message);}
   const choices=make('div','','function-entry-choices');
   const fresh=button('New function',()=>{if(!live(fresh)||creatingFunction)return;chosen=true;closeContext();createNewFunction();},'tile');fresh.append(make('small','Start with a blank function.'));
   const existing=button('Existing function',()=>{if(!live(existing))return;chosen=true;closeContext();showList().catch(e=>notice(e.message));},'tile');existing.append(make('small','Choose a function from the Library.'));
   choices.append(fresh,existing);const actions=make('div','','dialog-actions');const cancel=button('Cancel',()=>{if(live(cancel))closeContext();},'quiet');actions.append(cancel);body.append(choices,actions);
  });
  epoch=contextEpoch;
  const closed=()=>{if(chosen||contextEpoch!==epoch||navigationEpoch!==visit||origin!==entryOrigin){dialog.removeEventListener('close',closed);return;}if(dialog.open)return;dialog.removeEventListener('close',closed);if(!state)location.assign(returnUrl());};
  dialog.addEventListener('close',closed);document.body.dataset.functionReady='ready';
 }
 async function showList(){const visit=++navigationEpoch;savedChoiceEpoch++;try{if(state)await flush();if(navigationEpoch!==visit)return;closeContext();worksheet.leave();state=null;if(!origin){location.replace('/?desk=functions');return;}compositionContext.loaded();const url=new URL(location.href);url.searchParams.delete('revision');window.history.replaceState(null,'',url.pathname+url.search);exactRevision=null;exactOwner='';placeWorkspaceReturn(false);$('workspace-home').hidden=false;$('builder').hidden=true;$('function-list').hidden=false;$('save-status').textContent='';$('function-list-heading').textContent=origin?'Choose an existing function':'Functions';$('function-list-copy').textContent=origin?'Choose a function for '+(origin.componentName||'this step')+'.':'Create a function or open one from the Library.';$('new-function').textContent=origin?'Create new function':'New function';$('function-list-return').hidden=!origin;$('composition-return').hidden=true;const rows=await api('/api/functions');if(navigationEpoch!==visit)return;$('function-items').replaceChildren();if(!rows.length)$('function-items').append(make('p','No saved functions yet. Create a new function to get started.','muted'));for(const row of rows){let b;b=button('',()=>{if(!b.isConnected||visit!==navigationEpoch||state)return;(origin?savedVersions(row,visit):open(row.id)).catch(e=>{if(navigationEpoch===visit||navigationEpoch===visit+1)notice(e.message);});},'function-row');b.append(make('strong',row.name),make('span',row.approved?'Approved':'Draft','badge'));$('function-items').append(b);}document.body.dataset.functionReady='ready';}catch(error){if(navigationEpoch===visit)throw error;}}

 async function undo(){const prior=history.pop();if(!prior)return;if(prior.kind==='layout'){await setLayout(prior.value,false);return;}if(locked()){history.push(prior);return;}const epoch=meaningEpoch,owner=state.id;try{await flush();}catch{history.push(prior);return;}if(state?.id!==owner)return;if(meaningEpoch!==epoch){history.push(prior);notice('Newer edits are retained. '+undoHint);return;}const ids=value=>{const found=new Set();const walk=n=>{if(!n||typeof n!=='object')return;if(n.id)found.add(n.id);if(n.nodeId)found.add(n.nodeId);
    // Restore binding owners too. An item reference itself owns no binding.
    if(n.kind!=='item'&&n.itemId)found.add(n.itemId);
    if(n.groupId)found.add(n.groupId);for(const v of Object.values(n))walk(v);};walk(value);return found;};const active=ids(state.step);for(const id of ids(prior.value))if(!active.has(id)&&state.identityOwners?.[id])pendingRestorations[id]=state.identityOwners[id].lastSeenRevision;closeContext();state.step=prior.value;compositionContext.sync();changed();}
 function download(value,name,spacing=2){const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,spacing)],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 $('function-options').addEventListener('click',()=>context('Function options',body=>{const owner=state.id,visit=navigationEpoch,epoch=contextEpoch;
 const current=()=>state?.id===owner&&navigationEpoch===visit&&contextEpoch===epoch&&$('context-editor').open;
 if(['native-connected/7','native-connected/9'].includes(state.featureProfile)&&!state.readOnlyRevision){
  body.append(button('Export definition (.function.json)',async()=>{
   try{
    await flush();
    if(!current())return;
    const revision=state.editRevision,snapshot=generation;
    const file=await api(path()+'/export','POST',{format:state.featureProfile==='native-connected/9'?'friel.function/3':'friel.function/1',expectedDraftRevision:revision,definitionHash:state.definitionHash});
    if(!current())return;
    if(revision!==state.editRevision||generation!==snapshot)throw Error('The draft changed. Export the saved definition again.');
    download(file,(state.step.name||'function')+'.function.json',0);
    announce('Function definition exported.');
   }catch(e){
    if(!current())return;
    body.querySelector('.function-action-error')?.remove();
    const error=make('p',e.message,'field-error function-action-error');
    error.setAttribute('role','alert');body.append(error);
   }
  },'tile'),make('p','Includes the rule without history or approvals. Check names, descriptions and formulas for confidential information before sharing.','muted'));
 }
 body.append(button('Export backup (.friel.json)',async()=>{try{await flush();if(state?.id!==owner||navigationEpoch!==visit||contextEpoch!==epoch||!$('context-editor').open)return;const bundle=await api(path()+'/export','POST',{});if(state?.id!==owner||navigationEpoch!==visit||contextEpoch!==epoch||!$('context-editor').open)return;download(bundle,(state.step.name||'function')+'.friel.json');announce('Function exported with its complete saved history.');}catch(e){if(state?.id===owner&&navigationEpoch===visit&&contextEpoch===epoch&&$('context-editor').open){body.querySelector('.function-action-error')?.remove();const error=make('p',e.message,'field-error function-action-error');error.setAttribute('role','alert');body.append(error);}}},'tile'),make('p','Full backup with saved definitions, history and evidence. Imported evidence is kept for reference. Files are limited to 2 MiB.','muted'));
 if(state.importProvenance)body.append(make('p',['friel.function/1','friel.function/3'].includes(state.importProvenance.format)?'Imported definition. This draft needs its own tests and approval.':'Imported function. Earlier execution and approval records are retained as untrusted provenance.','muted'));
 done(body);
 }));
 $('import-function').addEventListener('click',()=>$('import-file').click());
 $('import-file').addEventListener('change',async()=>{const file=$('import-file').files[0],visit=navigationEpoch,importOwner=++importEpoch;$('import-file').value='';if(!file)return;let opening=false;if(file.size>2097152){notice('Choose a function file of at most 2 MiB.');return;}try{const result=await api('/api/functions/import','POST',{bundle:await file.text()});if(navigationEpoch!==visit||importEpoch!==importOwner)return;opening=true;if(origin)candidate(result.id);await open(result.id);if(importEpoch!==importOwner||navigationEpoch!==visit+1||state?.id!==result.id)return;notice(result.idempotent?'This exact function is already saved.':'Function imported.','info');}catch(e){if(importEpoch===importOwner&&(navigationEpoch===visit||opening&&navigationEpoch===visit+1))notice(e.message);}});
 let chosenStarter=null;
 async function createNewFunction(direct=false,starter=null){
  direct=direct===true;
  if(creatingFunction)return;creatingFunction=true;
  const visit=++navigationEpoch;let createdId=null;const control=$('new-function');control.disabled=true;
  try{if(state)await flush();if(navigationEpoch!==visit)return;const d=await api('/api/functions','POST',{featureProfile:'native-connected/9',...(direct&&origin?.componentName?.trim()?{name:origin.componentName.trim().slice(0,120)}:{})});createdId=d.id;if(navigationEpoch!==visit)return;if(origin){origin={...origin,newFunctionId:d.id};candidate(d.id);}else candidate(d.id);sessionStorage.setItem('friel.function.named-prompt.'+d.id,'shown');await open(d.id);if(state?.id===d.id&&navigationEpoch===visit+1){if(starter)worksheet.start(starter);else if(direct&&origin?.startIntent)worksheet.start(origin.startIntent);else startGuide();}}
  catch(error){if(navigationEpoch!==visit&&!(createdId&&navigationEpoch===visit+1))return;if(!createdId&&origin&&!state){await chooseFunctionEntry(error.message);}else{notice(error.message);if(createdId&&!state)context('Function saved',body=>{const epoch=contextEpoch,nav=navigationEpoch;body.append(make('p','Your new function is saved. Try opening it again.','muted'));const retry=button('Open function',()=>{if(!retry.isConnected||!$('context-editor').open||contextEpoch!==epoch||navigationEpoch!==nav||state)return;open(createdId).catch(e=>notice(e.message));},'primary');body.append(retry);});}}
  finally{creatingFunction=false;control.disabled=false;
   if(starter&&!state&&!$('context-editor').open){chosenStarter=null;$('workspace-home').hidden=false;}
  }
 }
 $('new-function').addEventListener('click',createNewFunction);
 $('function-list-return').addEventListener('click',()=>{if(origin)location.assign(returnUrl());});

 $('functions-link').addEventListener('click',()=>showList().then(()=>{if(!state&&!$('function-list').hidden&&!$('context-editor').open)$('function-list-heading').focus({preventScroll:true});}).catch(e=>notice(e.message)));
 async function leaveFunction(event){
  if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  event.preventDefault();
  if(returningToComposition)return;
  const destination=event.currentTarget.href, visit=navigationEpoch, owner=state;
  try {
   if(owner&&worksheet.stop())return;
   if(owner&&compositionContext.active()){await backToCanvas();return;}
   if(owner)await flush();
   if(state===owner&&navigationEpoch===visit&&!returningToComposition)location.assign(destination);
  } catch {
   if(state===owner&&navigationEpoch===visit)notice('Retry saving before leaving this function.');
  }
 }
 for(const id of ['workspace-link','workspace-home'])$(id).addEventListener('click',leaveFunction);
 $('function-name').addEventListener('click',editName);$('add-input').addEventListener('click',addInput);$('output-name').addEventListener('click',()=>{if(!locked())outputEditor();});$('function-purpose').addEventListener('click',()=>openInlineLabel('purpose'));$('edit-calculation').addEventListener('click',()=>scalarEditor.editCanvas?.());$('edit-output').addEventListener('click',outputEditor);$('add-operation').addEventListener('click',()=>operations(state.step.rune.set.expression.nodeId,true));
 async function openCurrentDraft() {
  if (!state?.readOnlyRevision) return !!state;
  const owner=state.id, revision=exactRevision, visit=navigationEpoch+1;
  const url=new URL(location.href);exactRevision=null;
  try {
   await open(owner);
   if(state?.id!==owner || navigationEpoch!==visit || state.readOnlyRevision) return false;
   url.searchParams.delete('revision');
   window.history.replaceState(null,'',url.pathname+url.search+url.hash);return true;
  } catch(error) {if(navigationEpoch===visit) exactRevision=revision;throw error;}
 }
 $('edit-function').addEventListener('click',()=>{
  if(state.readOnlyRevision){openCurrentDraft().then(opened=>{
   if(opened&&!locked())focusBusinessEditor();
  }).catch(e=>notice(e.message));return;}
  mutate(()=>{});focusBusinessEditor();
 });
 $('retry-saving').addEventListener('click',()=>{saveError=null;notice();flush().catch(()=>{});});$('reopen-saved').addEventListener('click',async()=>{if(!await FrielDialogs.confirm('Reopen the saved version? Your unsaved local edits will be replaced only if you continue.','Reopen saved version'))return;const id=state.id;try{await open(id,true);}catch(e){notice(e.message);}});
 $('function-inputs-toggle').addEventListener('click',()=>{
  const open=$('input-column').classList.toggle('inputs-expanded');$('function-inputs-toggle').setAttribute('aria-expanded',String(open));requestAnimationFrame(drawConnections);
 });
 let pendingLayout=0;
 function scheduleConnections(){if(!pendingLayout)pendingLayout=requestAnimationFrame(()=>{pendingLayout=0;drawConnections();});}
 for(const event of ['pointerover','pointerout','focusin','focusout','toggle'])$('input-cards').addEventListener(event,scheduleConnections,true);
 $('input-cards').addEventListener('toggle',event=>{
  if(event.target.matches('details.function-port-details[open]'))$('input-cards').dataset.lastTrace=event.target.parentElement.dataset.input;
  if(event.target.matches('details.function-port-details')&&state)drawConnections();
 },true);
 new ResizeObserver(scheduleConnections).observe($('canvas'));
 $('function-card').addEventListener('scroll',drawConnections);$('calculation-cards').addEventListener('scroll',drawConnections,true);
 window.addEventListener('beforeunload',event=>{if(state&&(worksheet.openEntry()||savedGeneration<generation||savePromise||saveError)){event.preventDefault();event.returnValue='';}});window.addEventListener('resize',drawConnections);
 window.addEventListener('keydown',event=>{if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'&&!/INPUT|TEXTAREA/.test(document.activeElement.tagName)&&state&&!($('context-editor').open&&$('context-editor').classList.contains('builder-return-dialog'))){event.preventDefault();worksheet.undo(event.shiftKey);}});
 window.addEventListener('hashchange',()=>{const target=location.hash.slice(1);if(target===(state?.id||''))return;(target?open(target):origin?chooseFunctionEntry():showList()).catch(e=>{notice(e.message);window.history.replaceState(null,'',location.pathname+(state?'#'+state.id:''));});});
 const initial=location.hash.slice(1),directEntry=!!origin&&!initial&&new URLSearchParams(location.search).get('create')==='new';if(directEntry){const url=new URL(location.href);url.searchParams.delete('create');window.history.replaceState(null,'',url.pathname+url.search);}
 if(!initial&&!origin&&params.get('new')==='1'){
   window.history.replaceState(null,'','/functions');startGuide(null,true);
 }else if(!initial&&!origin){location.replace('/?desk=functions');}
 else (initial?open(initial):directEntry?createNewFunction(true):origin?.startIntent==='reuse'?showList():chooseFunctionEntry()).catch(e=>{notice(e.message);$('function-items').textContent=e.message;});
})();
