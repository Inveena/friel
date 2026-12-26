'use strict';
window.FrielValidation = {
  failure(record){
    const rows=record?.components||record?.steps||[];
    const row=rows.find(r=>['FAILED','REJECTED'].includes(r.status))||
      (record?.status==='FAILED'&&rows.find(r=>!r.status&&r.outcome?.code==='NATIVE-VALIDATION-001'))||
      (['FAILED','REJECTED'].includes(record?.status)?record:null);
    if(!row)return null;
    const out=row.outcome||row;
    const native=out.code==='NATIVE-VALIDATION-001';
    const label=native?({input:'Invalid input',conditions:'Rule rejected the inputs',postconditions:'Invalid result',output:'Invalid result'})[out.phase]:
      row.status==='REJECTED'?'Input or rule rejected':'';
    if(!label)return null;
    const name=row.name||record.definition?.steps?.find(s=>s.occurrenceId===row.occurrenceId)?.name;
    const reason=out.message||row.message||record.message;
    const blocked=rows.filter(s=>s.status==='BLOCKED').map(s=>s.name).filter(Boolean);
    const impact=blocked.length?'Blocked steps include '+blocked.slice(0,3).join(', ')+'.':
      !record.finalOutput&&!record.wholeOutput?'No final result was produced.':'';
    const message=[label+(name?' in “'+name+'”':'')+'.',reason,impact].filter(Boolean).join(' ');
    return {label,message,occurrenceId:row.occurrenceId,ruleRejection:native&&out.phase==='conditions'};
  }
};

window.FrielRelease=(()=>{
 const path=id=>'/api/workbench/logic-review/'+encodeURIComponent(id);
 const link=(id,params={})=>'/?'+new URLSearchParams({composition:id,desk:'test',...params});
 const review=(id,hash,batch)=>'/rune-workspace?'+new URLSearchParams({composition:id,definitionHash:hash,...(batch?{batch}:{})});
 const waiting=s=>['QUEUED','CHECKING','RUNNING'].includes(s);
 const get=async(id,action='readiness',body)=>{
  const r=await fetch(path(id)+'/'+action,{cache:'no-store',...(body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})});
  const data=await r.json();
  if(!r.ok)throw Error(data.message||data.error?.message||'Reopen this version to check its status.');
  return data;
 };
 const retry=(id,state,row)=>get(id,'verify-rune',{definitionHash:state.definitionHash,testId:row.testId,reportHash:row.reportHash});
 function summary(s){
  const row=s.cases.find(c=>c.testId===s.testId),name=row?.name||'This test';
  const statuses={
   NEW:s.previous?'The contract has changed. Test this version.':'Run a test to start approval',
   READY:'Ready for review',APPROVED:'Approved for export'+(s.coverageAdvisory?'':' · Earlier approval policy'),
   UNCHECKED:'Rune has yet to reproduce a successful whole-contract result for this version',UNVERIFIED:'Review '+name+' and run it again',
   QUEUED:'Compiling and testing the code…',CHECKING:'Compiling and testing the code…',RUNNING:'Running the test…',
   FAILED_RUN:row?.busyBeforeDispatch?'Other tests are running. Your inputs are saved.':name+' did not finish',DIFFERENT:name+' differs from the expected result',
   UNTESTED:name+' is saved. Code has yet to be checked.',FAILED:'Rune could not verify '+name,
   INCONSISTENT:'The tested sources differ. Review '+name+'.',UNAVAILABLE:'The record for '+name+' is unavailable.',
   MISSING:'Run a whole-contract test',INCOMPLETE:'Finish the contract',FLAGGED:'Review the flagged step'};
  return statuses[s.status]||'Check the current contract';
 }
 // Share in-flight reads across repeated paints of the same view. A decision always forces a fresh read.
 const reading=new Map();
 function watch(id,active,update,fail){
  let serial=0;
  async function read(){
   const turn=++serial;
   try{
    let call=turn===1&&reading.get(id);
    if(!call){
     call=get(id).finally(()=>{if(reading.get(id)===call)reading.delete(id);});
     reading.set(id,call);
    }
    const status=await call;
    if(turn!==serial||!active())return;
    update(status);
    if(status.cases.some(c=>waiting(c.status)||waiting(c.rune))||waiting(status.status))
     setTimeout(()=>{if(turn===serial&&active())void read();},1300);
   }catch(e){if(turn===serial&&active())fail(e);}
  }
  void read();
  return read;
 }
 // The service records the applicable set for this exact saved definition.
 // Older diagnostic-only records have no exclusions.
 function coverage(s){
  const checks=Object.entries(s.obligations||{}),seen=k=>!!s.witnesses?.[k]?.length;
  const excluded=k=>!seen(k)&&!!s.impossible?.[k]&&!!s.reachable&&!Object.hasOwn(s.reachable,k);
  const proved=checks.filter(([k])=>excluded(k)),applicable=checks.filter(([k])=>!excluded(k));
  const unseen=applicable.filter(([k])=>!seen(k));
  const covered=applicable.length-unseen.length;
  const title=covered+' of '+applicable.length+(proved.length?' applicable':'')+' checks covered by tests';
  return {checks,proved,applicable,unseen,title};
 }
 function unreachable(s,k){
  return Object.values(s.testGuidance||{}).some(line=>line.unreachable?.some(path=>k===path||k.startsWith(path+'/')));
 }
 function canTest(s){
  return coverage(s).unseen.some(([k])=>!s.fixedChecks?.[k]&&!unreachable(s,k));
 }
 function termValue(term){
  const v=term.value;
  if(v==null)return 'No value supplied';
  if(typeof v==='boolean')return v?'Yes':'No';
  if(typeof v==='object'){
   if(Array.isArray(v))return v.length?v.map(value=>termValue({...term,value})).join(', '):'Empty list';
   if(typeof v.name==='string')return v.name;
   if(typeof v.label==='string')return v.label;
   return 'See the saved rule';
  }
  const u=term.unit;
  const main=typeof u==='string'?u:(u?.in||'');
  const per=u?.per&&!main.includes(' per ')?' per '+u.per:'';
  const unit=['share','day','unit'].includes(main)&&!per&&!/^1(?:\.0+)?$/.test(String(v))?main+'s':main+per;
  if(/^([A-Z]{3})( per .+)?$/.test(unit)){
   return unit.slice(0,3)+' '+v+unit.slice(3);
  }
  if(unit==='%')return v+'%';
  return String(v)+(unit?' '+unit:'');
 }
 function terms(host,rows,element,editing=false){
  if(!Array.isArray(rows)||!rows.length)return;
  const fixed=rows.filter(t=>t.kind==='fixed'),derived=rows.filter(t=>t.kind==='derived');
  const agreed=fixed.filter(t=>!t.embedded),embedded=fixed.filter(t=>t.embedded);
  if(!fixed.length&&!derived.length)return;
  const pane=element('section','','fr-test-terms');
  function list(entries,title,fold){
   if(!entries.length)return;
   const block=element(fold?'details':'section');
   block.append(element(fold?'summary':'h3',title+' ('+entries.length+')'));
   const values=element('dl');
   for(const t of entries){
    const row=element('div');
    const literal=t.embedded&&/^Constant \d+$/.test(t.name);
    const label=element('dt',literal?(t.step||'Rule')+' · value '+t.name.split(' ')[1]:t.name||'Saved value');
    const value=element('dd',t.kind==='fixed'?(t.displayValue??termValue(t)):'Calculated by Friel');
    const origin=[...new Set([t.origin?.includes(t.step)?'':t.step,t.origin].filter(v=>typeof v==='string'&&v.trim()))];
    if(origin.length&&!literal)value.append(element('small',origin.join(' · ')));
    row.append(label,value);values.append(row);
   }
   block.append(values);pane.append(block);
  }
  list(agreed.length?agreed:fixed,'Fixed by the contract',(agreed.length||fixed.length)>5);
  if(agreed.length)list(embedded,'Fixed values in the rules',true);
  list(derived,'Calculated by earlier steps',true);
  if(editing&&fixed.length)pane.append(element('p','To change a fixed term, amend the step in Design Studio. The new version needs fresh tests and approval.'));
  host.append(pane);
 }
 // Display the same authenticated check IDs and reasons in Tests and View code.
 // This presentation has no bearing on the service's approval decision.
 function outstanding(s,element,add,open){
  const {unseen,proved,title}=coverage(s),fixed=s.fixedChecks||{};
  const section=element('section','','fr-outstanding');
  section.append(element('strong',title));
  const listed=new Set();
  if(proved.length){
   const facts=new Set(proved.map(([key])=>s.impossible[key]).filter(c=>c.name).map(c=>c.name+' = '+termValue(c)));
   if(facts.size)section.append(element('p','Fixed in this contract · '+[...facts].join(' · ')));
   section.append(element('p',proved.length+(proved.length===1?' check cannot':' checks cannot')+' arise under these fixed terms. Friel verified each reason separately and excluded these checks from the total.'));
   const detail=element('details');detail.append(element('summary','Why these checks cannot occur'));
   for(const [key,label] of proved){
    const proof=s.impossible[key];
    detail.append(element('strong',label),element('p',proof.reason));
    if(proof.source)detail.append(element('small','Source · '+proof.source));
   }
   section.append(detail);
  }
  const reasons=unseen.filter(([key])=>fixed[key]?.reason);
  if(reasons.length){
   const list=element('details');list.append(element('summary','Why these checks remain open'));
   const sources=new Set(reasons.map(([key])=>fixed[key].source).filter(value=>typeof value==='string'&&value.trim()));
   for(const location of sources)list.append(element('p','Source · '+location));
   for(const [key,name] of reasons){
    listed.add(key);
    list.append(element('strong',fixed[key].rule||name),element('p',fixed[key].reason));
   }
   section.append(list);
  }
  for(const [group,line] of Object.entries(s.testGuidance||{})){
   const related=unseen.filter(([key])=>key.startsWith(group+'/')&&!listed.has(key));
   if(!related.length)continue;
   for(const [key] of related)listed.add(key);
   const part=element('section');
   part.append(element('h4',line.step),element('p','Rule under test · '+line.rule));
   if(line.unreachable){
    for(const [key] of unseen)if(line.unreachable.some(path=>key===path||key.startsWith(path+'/')))listed.add(key);
    part.append(element('p',line.note));
    if(open)part.append(open(line.occurrenceId));
    section.append(part);continue;
   }
   if(related.some(([key])=>key===group+'/boundary'))
    part.append(element('p','For the boundary test, make both sides equal.'));
   if(line.note)part.append(element('p',line.note.startsWith('No single input change')?'Choose the test inputs yourself.':line.note));
   if(line.examples?.length&&add){
    for(const example of line.examples)if(!fixed[example.id]&&related.some(([k])=>k===example.id)){
     const p=element('p',example.label+' ');
     p.append(add('Add test · '+example.value,example));part.append(p);
    }
   }else for(const [,name] of related)part.append(element('p',name));
   const step=s.reviewedSteps?.find(item=>(item.id||item.occurrenceId)===line.occurrenceId);
   const refs=step?.references?.filter(ref=>ref.quote)||[];
   if(refs.length){
    const words=element('details');words.append(element('summary','Governing wording'));
    for(const ref of refs)words.append(element('strong',[ref.source,ref.page&&'page '+ref.page].filter(Boolean).join(' · ')),element('blockquote',ref.quote));
    part.append(words);
   }
   if(open)part.append(open(line.occurrenceId));section.append(part);
  }
  const rest=unseen.filter(([key])=>!listed.has(key));
  if(rest.length){
   const list=element('details');list.append(element('summary','Other open checks ('+rest.length+')'));
   for(const [,name] of rest)list.append(element('p',name));
   section.append(list);
  }
  return section;
 }
 return {get,link,review,waiting,retry,summary,watch,outstanding,terms,coverage,canTest,invalidate:id=>reading.delete(id)};
})();

window.FrielTrials = (() => {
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
 // Render only the catalogue's measured types. Unknown records keep their fields.
 function measuredText(v){
  if(!v?.fields||typeof BlockKit==='undefined')return '';
  const m=BlockKit.measures;
  if(v.typeId===m.money.id){
   const code=v.fields[m.money.fields[1].id]?.fields?.[m.unit.fields[0].id];
   if(BlockKit.cash(code))try{return code+' '+m.unpack(code,v)}catch{}
  }
  if(v.typeId===m.unit.id)return v.fields[m.unit.fields[0].id]||'';
  if(v.typeId===m.quote.id){
   const pair=v.fields[m.quote.fields[0].id]?.fields,rate=v.fields[m.quote.fields[1].id];
   const [from,to,basis]=m.pair.fields.map(f=>pair?.[f.id]);
   if(from&&to&&basis?.memberId===m.basis.members[1].id&&rate!=null)return rate+' '+to+' per '+from
  }
  return ''
 }
 function format(value,port,locals=[]){
  if(value==null)return 'No result';
  if(typeof value==='boolean')return value?'Yes':'No';
  if(Array.isArray(value))return value.length?value.map(v=>format(v,port,locals)).join(', '):'Empty list';
  const {decl}=T().resolve(port,locals);
  if(measuredText(value))return measuredText(value);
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

 return {format,shift,measuredText};
})();
window.FrielTestPresentation = (() => { const {measuredText}=window.FrielTrials;
  const clone = value => structuredClone(value);
  const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])])) : value;
  const fingerprint = value => JSON.stringify(canonical(value));
  const display = value => value === undefined ? 'Absent' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value);
  const plainError = error => String(error?.message || error).replace(/^[A-Z][A-Z0-9-]+:\s*/, '');
  const make = (tag, text = '', cls = '') => { const element = document.createElement(tag); element.textContent = text; element.className = cls; return element; };
  const control = (text, fn, cls = '') => { const b = make('button', text, cls); b.type = 'button'; b.addEventListener('click', () => Promise.resolve().then(fn).catch(() => {})); return b; };

  function compare(expected, actual, contract = {}, locals = []) {
    let type=contract.type||contract.typeId, declared=locals.find(item=>item.id===type),seen=new Set();
    while(declared?.kind==='typeAlias'&&!seen.has(type)){seen.add(type);type=declared.type;declared=locals.find(item=>item.id===type);}
    if (expected === actual) return true;
    if (['number','int','integer'].includes(type) && (typeof expected === 'string' || typeof expected === 'number') && (typeof actual === 'string' || typeof actual === 'number')) {
      const normalize = value => { const text = String(value); if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null; let [whole, fraction = ''] = text.split('.'); const negative = whole.startsWith('-'); whole = whole.replace(/^-/, '').replace(/^0+(?=\d)/, ''); fraction = fraction.replace(/0+$/, ''); return (negative && (whole !== '0' || fraction) ? '-' : '') + whole + (fraction ? '.' + fraction : ''); };
      const a = normalize(expected), b = normalize(actual); if (a !== null && b !== null) return a === b;
    }
    if (Array.isArray(expected) && Array.isArray(actual)) return expected.length === actual.length && expected.every((item, index) => compare(item, actual[index],{...contract,max:1},locals));
    if(['record','choice'].includes(declared?.kind)&&expected&&actual&&typeof expected==='object'&&typeof actual==='object'&&Object.hasOwn(expected,'fields')&&Object.hasOwn(actual,'fields')){
      if(expected.typeId!==type||actual.typeId!==type||!expected.fields||!actual.fields||typeof expected.fields!=='object'||typeof actual.fields!=='object'||Array.isArray(expected.fields)||Array.isArray(actual.fields))return false;
      const keys=Object.keys(expected.fields).sort(),actualKeys=Object.keys(actual.fields).sort(),ports=declared.kind==='choice'?(declared.alternatives||[]).map(option=>({...option,min:0,max:1})):declared.fields||[];
      return fingerprint(keys)===fingerprint(actualKeys)&&keys.every(key=>{const field=ports.find(field=>field.id===key);return !!field&&compare(expected.fields[key],actual.fields[key],field,locals);});
    }
    if (expected && actual && typeof expected === 'object' && typeof actual === 'object') { const keys = Object.keys(expected).sort(); return fingerprint(keys) === fingerprint(Object.keys(actual).sort()) && keys.every(key => compare(expected[key], actual[key],declared?.fields?.find(field=>field.id===key||field.name===key)||{},locals)); }
    return false;
  }
  // Read-only reconstruction. Never replaces execution, acceptance or saved evidence.
  function calculationWorking(rule,inputs,outcome){
    const reads=new Set(),rows=[],decisions=[],definitions=[],aliases=new Map((rule.aliases||[]).map(a=>[a.id,a])),values=new Map(),busy=new Set();
    const dependencies=new Map(),roots=new Set();let aliasOwner=null,captureRoots=false;
    const fields=new Map((rule.localTypes||[]).flatMap(t=>(t.fields||t.alternatives||[]).map(f=>[f.id,f]))),ports=new Map((rule.inputs||[]).map(p=>[p.id,p]));
    // A working-day table has up to 530 rows. Budget the additional row
    // evaluations explicitly, without relaxing the scalar recursion limit.
    const rowCount=(rule.inputs||[]).reduce((n,p)=>n+(Array.isArray(inputs?.[p.id])?inputs[p.id].length:0),0);
    const workLimit=12000+Math.min(1600,rowCount)*36;
    let budget=0;const check=depth=>{if(++budget>workLimit||depth>64)throw Error('This calculation exceeds the working-view limits.');};
    const decimal=(n,s)=>{while(s&&n%10n===0n){n/=10n;s--;}if(n.toString().length>1000||s>200)throw Error('The decimal precision exceeds the working-view limits.');return {decimal:true,n,s};};
    const isDecimal=v=>!!v&&v.decimal===true&&typeof v.n==='bigint';
    const number=v=>{const x=String(v);if(x.length>1000||! /^-?\d+(?:\.\d+)?$/.test(x))throw Error('An exact decimal value is unavailable.');return decimal(BigInt(x.replace('.','')),x.includes('.')?x.length-x.indexOf('.')-1:0);};
    const decimalText=v=>{const sign=v.n<0n?'-':'',digits=(v.n<0n?-v.n:v.n).toString().padStart(v.s+1,'0');return sign+(v.s?digits.slice(0,-v.s)+'.'+digits.slice(-v.s):digits);};
    const encode=v=>isDecimal(v)?decimalText(v):Array.isArray(v)?v.map(encode):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).filter(([,v])=>v!==undefined).map(([k,v])=>[k,encode(v)])):v;
    const member=v=>{
     const name=rule.localTypes.find(d=>d.id===v.enumId&&d.kind==='enum')?.members.find(m=>m.id===v.memberId)?.name;
     if(!name)throw Error('Unknown option in saved calculation.');
     return name
    };
    const text=v=>v?.enumId?member(v):v===undefined?'Absent':isDecimal(v)?decimalText(v):typeof v==='string'?JSON.stringify(v):typeof v==='object'?(measuredText(encode(v))||JSON.stringify(encode(v))):String(v);
    const decode=(v,p,depth=0)=>{check(depth);if(v===undefined)return v;if((p?.max??1)!==1){if(!Array.isArray(v))throw Error('A recorded list is unavailable.');return v.map(x=>decode(x,{...p,max:1},depth+1));}let type=p?.type,seen=new Set(),t=(rule.localTypes||[]).find(t=>t.id===type);while(t?.kind==='typeAlias'){if(seen.has(type))throw Error('A saved type alias is cyclic.');seen.add(type);type=t.type;t=(rule.localTypes||[]).find(t=>t.id===type);}if(['number','int','integer'].includes(type))return number(v);if(t?.kind==='enum'&&v?.enumId===type){member(v);return v}if(v&&typeof v==='object'){if(!t||!v.fields||v.typeId!==type)throw Error('A recorded value has an incompatible type.');return {typeId:type,fields:Object.fromEntries(Object.entries(v.fields).map(([id,x])=>[id,decode(x,fields.get(id),depth+1)]))};}return v;};
    const env=new Map();const arithmetic=(kind,a,b)=>{if(!isDecimal(a)||!isDecimal(b))throw Error('Arithmetic requires present decimal values.');const s=Math.max(a.s,b.s),x=a.n*10n**BigInt(s-a.s),y=b.n*10n**BigInt(s-b.s);if(kind==='add')return decimal(x+y,s);if(kind==='subtract')return decimal(x-y,s);if(kind==='multiply')return decimal(a.n*b.n,a.s+b.s);if(kind==='divide'){if(!b.n)throw Error('Division by zero.');let n=a.n*10n**BigInt(b.s),d=b.n*10n**BigInt(a.s),scale=0;while(n%d&&scale<200){n*=10n;scale++;}if(n%d)throw Error('This division needs execution-specific rounding; no intermediate value is inferred.');return decimal(n/d,scale);}throw Error('Unsupported arithmetic.');};
    const symbols={add:'+',subtract:'−',multiply:'×',divide:'÷',gt:'>',ge:'≥',lt:'<',le:'≤',eq:'=',ne:'≠',and:'and',or:'or'};
    // A formula describes the saved expression. It never contains the
    // value of the current row. Render it once per node for long tables.
    const formulas=new WeakMap();
    const formula=(e,depth=0)=>{
      if(!e)return 'Absent';
      if(formulas.has(e))return formulas.get(e);
      const result=describeFormula(e,depth);
      formulas.set(e,result);
      return result;
    };
    const describeFormula=(e,depth)=>{check(depth);if(!e)return 'Absent';const k=e.kind;
      if(k==='halfUp')return roundText(formula(e.value,depth+1)+(rateRef(e.value)?' as a decimal rate':''),e.scale);
      if(k==='item')return 'Row';
      if(k==='filter')return formula(e.source,depth+1)+' where '+formula(e.predicate,depth+1);
      if(k==='extract')return formula(e.expression,depth+1)+' for each row of '+formula(e.source,depth+1);
      if(k==='onlyElement')return 'Single value from '+formula(e.value,depth+1);
      if(k==='sum'||k==='count')return (k==='sum'?'Total of ':'Count of ')+formula(e.value,depth+1);
      if(k==='member')return member(e);
      if(k==='construct'&&typeof BlockKit!=='undefined'&&e.typeId===BlockKit.measures.money.id){
       const component=e.fields.find(f=>f.fieldId===BlockKit.measures.money.fields[0].id);
       const currency=e.fields.find(f=>f.fieldId===BlockKit.measures.money.fields[1].id)?.expression.fields?.[0].expression;
       if(currency?.kind==='string')return formula(component.expression,depth+1)+' in '+currency.value
      }
      if(k in symbols)return '('+formula(e.left,depth+1)+' '+symbols[k]+' '+formula(e.right,depth+1)+')';if(k==='reference')return ports.get(e.inputId)?.name||(e.inputId===rule.output?.id?rule.output.name:'Unknown saved input');if(k==='alias')return aliases.get(e.aliasId)?.name||'Unknown saved alias';if(k==='field')return formula(e.value,depth+1)+' → '+(fields.get(e.fieldId)?.name||'Unknown saved field');if(k==='if')return '('+(e.rules||[]).map(r=>'if '+formula(r.when,depth+1)+' then '+formula(r.then,depth+1)).join('; else ')+'; otherwise '+formula(e.otherwise,depth+1)+')';if(k==='construct')return '{ '+(e.fields||[]).map(f=>(fields.get(f.fieldId)?.name||'Field')+': '+formula(f.expression,depth+1)).join('; ')+' }';if(k==='exists'||k==='not')return k+'('+formula(e.value,depth+1)+')';if(k==='empty')return 'Absent';if(['number','int','integer','string','boolean','date','time','dateTime','zonedDateTime'].includes(k))return String(k==='string'?JSON.stringify(e.value):e.value);throw Error('Detailed working is not supported for the saved '+String(k)+' expression.');};
    const temporalType=type=>{const seen=new Set();while(!seen.has(type)){seen.add(type);const t=(rule.localTypes||[]).find(t=>t.id===type);if(t?.kind!=='typeAlias')break;type=t.type;}return ['date','time','dateTime','zonedDateTime'].includes(type);};
    const temporalExpression=(e,seen=new Set(),depth=0)=>{check(depth);if(!e)return false;if(['date','time','dateTime','zonedDateTime'].includes(e.kind))return true;if(e.kind==='reference')return temporalType(ports.get(e.inputId)?.type);if(e.kind==='field')return temporalType(fields.get(e.fieldId)?.type);if(e.kind==='alias'){if(seen.has(e.aliasId))return false;return temporalExpression(aliases.get(e.aliasId)?.expression,new Set([...seen,e.aliasId]),depth+1);}if(e.kind==='if')return (e.rules||[]).some(r=>temporalExpression(r.then,seen,depth+1))||temporalExpression(e.otherwise,seen,depth+1);return false;};
    const truth=v=>{if(typeof v!=='boolean')throw Error('A saved decision did not yield a boolean.');return v;};
    // Reconstruct from saved operands only. In particular, a repeating
    // quotient inside Round cannot first be converted to a finite decimal.
    const rateRef=e=>e?.kind==='reference'&&(rule.localTypes||[]).some(t=>t.id===ports.get(e.inputId)?.type&&t.kind==='typeAlias'&&t.type==='number'&&t.name==='Percentage as fraction');
    const percentText=v=>window.FrielTrials.shift(v,2)+'%';
    const roundText=(x,s)=>'Round '+x+' to '+s+(String(s)==='1'?' decimal place':' decimal places');
    function fraction(e,label,depth){
      check(depth);
      if(!['add','subtract','multiply','divide'].includes(e.kind)){
        const {v,s}=evaluate(e,label,depth+1);
        if(!isDecimal(v))throw Error('Rounding needs a recorded number.');
        return {n:v.n,d:10n**BigInt(v.s),s};
      }
      const a=fraction(e.left,label,depth+1),b=fraction(e.right,label,depth+1);
      let n,d;
      if(e.kind==='divide'){n=a.n*b.d;d=a.d*b.n;}
      else if(e.kind==='multiply'){n=a.n*b.n;d=a.d*b.d;}
      else{n=a.n*b.d+(e.kind==='add'?1n:-1n)*b.n*a.d;d=a.d*b.d;}
      if(!d)throw Error('Division by zero.');
      if(n.toString().length>4096||d.toString().length>4096)throw Error('The fraction exceeds the working-view limits.');
      return {n,d,s:'('+a.s+' '+symbols[e.kind]+' '+b.s+')'};
    }
    const items=new Map(),counts=new WeakMap();
    // An invariant count, such as the number of working days up to a
    // supplied date, is the same for each row of the outer calendar.
    function independent(x,bound,depth){
      check(depth);
      if(!x||typeof x!=='object')return true;
      if(x.kind==='item')return bound.has(x.itemId);
      if(x.kind==='filter'||x.kind==='extract')return independent(x.source,bound,depth+1)&&independent(x.predicate||x.expression,new Set([...bound,x.itemId]),depth+1);
      return Object.values(x).every(v=>independent(v,bound,depth+1));
    }
    const dateOnly=v=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
    const evaluate=(e,label,depth=0)=>{check(depth);if(!e)return {v:undefined,f:'Absent',s:'Absent'};const k=e.kind;let v,f;
      if(k==='if'){let selected=e.otherwise;for(const [i,r]of(e.rules||[]).entries()){const t=evaluate(r.when,label,depth+1),yes=truth(t.v);if(!items.size)decisions.push({owner:e.nodeId,index:i,predicate:r.when,operands:t.operands,order:t.order,selected:yes,name:label,formula:formula(r.when),values:t.s,result:yes?'True · branch '+(i+1)+' selected':'False · branch '+(i+1)+' not selected'});if(yes){selected=r.then;break;}}if(!items.size&&selected===e.otherwise)decisions.push({name:label,formula:'No earlier branch selected',values:'Otherwise',result:'Otherwise selected'});return evaluate(selected,label,depth+1);}
      if(k==='halfUp'){
        if(typeof e.scale!=='string'||!/^(?:[0-9]|1[0-8])$/.test(e.scale))throw Error('Invalid rounding precision.');
        const a=fraction(e.value,label,depth+1),d=a.d<0n?-a.d:a.d;
        const x=(a.n<0n?-a.n:a.n)*10n**BigInt(e.scale);
        const units=x/d+(2n*(x%d)>=d?1n:0n);
        const v=decimal((a.n<0n)!==(a.d<0n)?-units:units,Number(e.scale));
        const s=rateRef(e.value)?'('+percentText(a.s)+' → '+percentText(text(v))+' = '+text(v)+')':roundText(a.s,e.scale);
        return {v,f:formula(e),s,expression:e};
      }
      if(k==='item'){
        if(!items.has(e.itemId))throw Error('No recorded row is in scope.');
        v=items.get(e.itemId);f='Row';
      }
      else if(k==='extract'||k==='filter'){
        const source=evaluate(e.source,label,depth+1).v;
        if(source!==undefined&&!Array.isArray(source)||!e.itemId||items.has(e.itemId))throw Error('The recorded list cannot be resolved.');
        v=[];
        for(const row of source||[]){
          items.set(e.itemId,row);
          try{
            const r=evaluate(k==='filter'?e.predicate:e.expression,label,depth+1);
            if(k==='filter'){if(truth(r.v))v.push(row);}
            else if(r.v!==undefined)v.push(r.v);
          }finally{items.delete(e.itemId);}
        }
        return {v,f:formula(e),s:v.length+' rows',expression:e};
      }
      else if(k==='sum'||k==='count'||k==='onlyElement'){
        if(k==='count'&&counts.has(e))return counts.get(e);
        const values=evaluate(e.value,label,depth+1).v;
        if(!Array.isArray(values))throw Error('The recorded list is missing.');
        if(k==='onlyElement'){
          if(values.length>1)throw Error('More than one value matches.');
          v=values[0];
        }else if(k==='count')v=number(values.length);
        else v=values.reduce((a,b)=>arithmetic('add',a,b),number(0));
        const s=k==='sum'&&values.length&&values.length<=20?values.map(text).join(' + '):k==='sum'?'Total of '+values.length+' rows':text(v);
        const result={v,f:formula(e),s,expression:e};
        if(k==='count'&&independent(e.value,new Set(),0))counts.set(e,result);
        return result;
      }
      else if(k==='alias'){if(aliasOwner)dependencies.get(aliasOwner).add(e.aliasId);else if(captureRoots)roots.add(e.aliasId);if(!aliases.has(e.aliasId))throw Error('A saved alias is missing.');if(!values.has(e.aliasId)){if(busy.has(e.aliasId))throw Error('A saved alias is cyclic.');busy.add(e.aliasId);const previousOwner=aliasOwner;aliasOwner=e.aliasId;dependencies.set(e.aliasId,new Set());const a=aliases.get(e.aliasId),r=evaluate(a.expression,a.name,depth+1);aliasOwner=previousOwner;values.set(a.id,r.v);rows.push({aliasId:a.id,expression:r.expression,name:a.name,formula:r.f,values:r.s,result:text(r.v)});busy.delete(a.id);}v=values.get(e.aliasId);f=aliases.get(e.aliasId).name;}
      else if(k==='reference'){reads.add(e.inputId);if(!env.has(e.inputId))throw Error('The recorded input for a saved reference is unavailable.');v=env.get(e.inputId);f=formula(e);}
      else if(k==='field'){const r=evaluate(e.value,label,depth+1);if(r.v!==undefined&&(!r.v?.fields||!fields.has(e.fieldId)))throw Error('A saved field cannot be resolved.');v=r.v?.fields?.[e.fieldId];f=formula(e);}
      else if(k==='member'){v={enumId:e.enumId,memberId:e.memberId};f=member(v);}
      else if(k==='empty'){v=undefined;f='Absent';}
      else if(['number','int','integer'].includes(k)){v=number(e.value);f=String(e.value);}
      else if(['string','date','time','dateTime','zonedDateTime','boolean'].includes(k)){v=e.value;f=formula(e);}
      else if(k==='exists'||k==='not'){const r=evaluate(e.value,label,depth+1);v=k==='exists'?r.v!==undefined&&(!Array.isArray(r.v)||r.v.length>0):!truth(r.v);return {v,f:formula(e),s:k+'('+r.s+')',expression:e};}
      else if(k in symbols){let order;const a=evaluate(e.left,label,depth+1),b=evaluate(e.right,label,depth+1);if(['add','subtract','multiply','divide'].includes(k))v=arithmetic(k,a.v,b.v);else if(k==='and'||k==='or')v=k==='and'?truth(a.v)&&truth(b.v):truth(a.v)||truth(b.v);else {if((temporalExpression(e.left)||temporalExpression(e.right))&&!(dateOnly(a.v)&&dateOnly(b.v)))throw Error('Date and time comparisons require native runtime semantics; no decision is inferred.');if(a.v===undefined||b.v===undefined)throw Error('A comparison includes an absent operand; runtime semantics are required.');let c;if(isDecimal(a.v)&&isDecimal(b.v)){const s=Math.max(a.v.s,b.v.s),x=a.v.n*10n**BigInt(s-a.v.s),y=b.v.n*10n**BigInt(s-b.v.s);c=x<y?-1:x>y?1:0;}else if(a.v?.enumId&&a.v.enumId===b.v?.enumId&&['eq','ne'].includes(k))c=a.v.memberId===b.v.memberId?0:1;else if(typeof a.v===typeof b.v&&['string','boolean'].includes(typeof a.v)){c=a.v<b.v?-1:a.v>b.v?1:0;}else throw Error('This saved comparison needs runtime-specific semantics.');order=c;v={gt:c>0,ge:c>=0,lt:c<0,le:c<=0,eq:c===0,ne:c!==0}[k];}return {v,order,operands:order===undefined?null:[text(a.v),text(b.v)],f:formula(e),s:'('+a.s+' '+symbols[k]+' '+b.s+')',expression:e};}
      else if(k==='construct'){const result={typeId:e.typeId,fields:{}};for(const field of e.fields||[]){const name=fields.get(field.fieldId)?.name||'Result field',r=evaluate(field.expression,name,depth+1);if(r.v!==undefined)result.fields[field.fieldId]=r.v;rows.push({fieldId:field.fieldId,ownerAlias:aliasOwner,expression:r.expression,name,formula:r.f,values:r.s,result:text(r.v)});}return {v:result,f:formula(e),s:text(result),expression:e};}
      else throw Error('Detailed working is not supported for the saved '+String(k)+' expression.');
      return {v,f,s:text(v),expression:e};
    };
    let source='';try{
      if(JSON.stringify(rule).length>262144)throw Error('The saved calculation exceeds the working-view limits.');
      for(const a of rule.aliases||[])definitions.push(a.name+' = '+formula(a.expression));
      for(const c of rule.conditions||[])definitions.push('Condition '+c.name+': '+formula(c.expression));
      definitions.push((rule.output?.name||'Result')+' = '+formula(rule.set?.expression));source=definitions.join('\n\n');
      if((rule.additions||[]).length||(rule.postconditions||[]).length)throw Error('This calculation contains additions or postconditions that require native trace support.');
      for(const p of rule.inputs||[])env.set(p.id,decode(inputs?.[p.id],p));
      for(const a of rule.aliases||[])evaluate({kind:'alias',aliasId:a.id},a.name);
      for(const c of rule.conditions||[]){const r=evaluate(c.expression,c.name);decisions.push({name:c.name,formula:r.f,values:r.s,result:truth(r.v)?'Condition satisfied':'Condition not satisfied'});if(!r.v)throw Error('The reconstructed precondition is not satisfied.');}
      captureRoots=true;const evaluated=evaluate(rule.set?.expression,rule.output?.name||'Result');captureRoots=false;const computed=evaluated.v,actual=encode(computed);
      if(!outcome||(outcome.present===false
        ?computed!==undefined||outcome.actual!=null
        :computed===undefined||outcome.actual===undefined||!compare(actual,outcome.actual,rule.output,rule.localTypes||[])))throw Error('The reconstructed result does not match the recorded result.');
      const used=new Set(),pending=[...roots];while(pending.length){const id=pending.pop();if(used.has(id))continue;used.add(id);pending.push(...(dependencies.get(id)||[]));}
      return {verified:true,reads:[...reads],rows,decisions,source,result:actual,usedAliases:[...used],output:{name:rule.output?.name||'Result',formula:evaluated.f,values:evaluated.s,result:text(computed),expression:evaluated.expression}};
    }catch(error){return {verified:false,rows:[],decisions:[],source:source||JSON.stringify(rule,null,2).slice(0,262144),message:plainError(error)};}
  }
  // Only the outer decision that selected the result can explain this step.
  // The calculation must agree with this run, including its exact typed output.
  function recordedReason(rule,working,step){
    if(!working.verified||working.output?.result===undefined)return '';
    const root=rule.set?.expression;
    if(root?.kind!=='if')return '';
    const tested=working.decisions.filter(d=>d.owner===root.nodeId&&d.predicate);
    if(!tested.length)return '';

    const answer=working.output.result;
    const display=(v,unit)=>v==='Absent'?'no value':v==='false'?'No':v==='true'?'Yes':
      /^-?\d+(?:\.\d+)?$/.test(v)&&unit&&unit!=='%'?unit.includes(' per ')?unit.split(' per ')[0]+' '+v+' per '+unit.split(' per ').slice(1).join(' per '):unit+' '+v:v;
    const result=answer==='Absent'?'This step returned no value.':
      (rule.output.name||'The result')+' was '+display(answer,step.outputUnit)+'.';
    // Follow the branch actually selected by the checked reconstruction.
    // Never report unselected alternatives or unrelated alias decisions.
    const explanation=[];
    let cursor=root;
    const operators={gt:'>',ge:'≥',lt:'<',le:'≤',eq:'=',ne:'≠'};
    function describe(e,v,other){
      if(e.kind!=='reference')return display(v,other?.kind==='reference'?step.inputUnits?.[other.inputId]:null);
      const p=rule.inputs.find(x=>x.id===e.inputId);
      return (p?.name||'Value')+' ('+display(v,step.inputUnits?.[e.inputId])+')'
    }
    while(cursor?.kind==='if'){
      const path=working.decisions.filter(d=>d.owner===cursor.nodeId&&d.predicate);
      if(!path.length)return '';
      for(const d of path){
        const op=d.predicate;
        if(op.kind==='exists'&&op.value?.kind==='reference'){
          const port=rule.inputs.find(p=>p.id===op.value.inputId);
          const title=port?.name||'Value';
          explanation.push(port?.max==='*'?title+(d.selected?' had entries.':' had no entries.'):title+(d.selected?' was supplied.':' was absent.'));
        }else if(op.kind==='reference'){
          explanation.push(d.formula+' was '+(d.selected?'Yes':'No')+'.');
        }else if(operators[op.kind]&&d.operands){
          const [a,b]=d.operands;
          if(d.order===0&&['ge','le','eq'].includes(op.kind))
           explanation.push(describe(op.left,a,op.right)+' equalled '+describe(op.right,b,op.left)+'. Equality meets this condition.');
          else explanation.push(describe(op.left,a,op.right)+' '+operators[op.kind]+' '+describe(op.right,b,op.left)+' was '+(d.selected?'true':'false')+'.');
        }else explanation.push(d.formula+' was '+(d.selected?'true':'false')+' ('+d.values+').');
      }
      const taken=path.find(x=>x.selected);
      cursor=taken?cursor.rules[taken.index].then:cursor.otherwise;
    }
    return explanation.join(' ')+' '+result;
  }
  function compactCalculationWorking(rule,working,inputs={}){
    if(!working.verified)return {calculations:[],bounds:[]};
    const used=new Set(working.usedAliases||[]),math=e=>['add','subtract','multiply','divide','halfUp','sum','onlyElement'].includes(e?.kind);
    let calculations=working.rows.filter(r=>math(r.expression)&&(r.aliasId?used.has(r.aliasId):!r.ownerAlias||used.has(r.ownerAlias))).map(r=>({...r}));
    if(math(working.output?.expression))calculations.push({...working.output});
    if(!calculations.length&&working.output?.expression?.kind!=='construct'&&working.output?.result!=='Absent')calculations.push({...working.output,identityFallback:true});
    const same=(a,b)=>a?.kind===b?.kind&&(a?.kind==='alias'?a.aliasId===b.aliasId:a?.kind==='reference'?a.inputId===b.inputId:false);
    const decimal=x=>typeof x==='string'&&/^-?\d+(?:\.\d+)?$/.test(x);
    const fieldExpressions=rule.set?.expression?.kind==='construct'?rule.set.expression.fields||[]:[{fieldId:rule.output?.id,expression:rule.set?.expression}];
    const bounds=[];
    for(const field of fieldExpressions){
      const result=working.rows.find(r=>r.fieldId===field.fieldId&&!r.ownerAlias)||working.output;
      if(!decimal(result?.result))continue;
      let e=field.expression,gate=null;
      if(e?.kind==='if'&&e.rules?.length===1&&e.rules[0].when?.kind==='exists'&&e.otherwise?.kind==='empty'){gate=e.rules[0].when.value;e=e.rules[0].then;}
      if(e?.kind!=='if'||e.rules?.length!==1)continue;
      const branch=e.rules[0],test=branch.when,limit=test?.right;
      if(!['lt','le','gt','ge'].includes(test?.kind)||limit?.kind!=='number'||branch.then?.kind!=='number'||!compare(limit.value,branch.then.value,{type:'number'})||!same(test.left,e.otherwise)||gate&&!same(gate,test.left))continue;
      const ref=test.left,alias=working.rows.find(r=>r.aliasId===ref.aliasId),value=ref.kind==='alias'?alias?.result:inputs[ref.inputId];
      if(!decimal(String(value))||!decimal(String(limit.value)))continue;
      const fn=['lt','le'].includes(test.kind)?'max':'min',name=ref.kind==='alias'?(rule.aliases||[]).find(a=>a.id===ref.aliasId)?.name:(rule.inputs||[]).find(p=>p.id===ref.inputId)?.name;
      bounds.push({name:result.name,aliasId:ref.aliasId,formula:fn+'('+limit.value+', '+(name||'value')+')',values:fn+'('+limit.value+', '+value+')',result:result.result,fn,limit:String(limit.value)});
    }
    // A single numeric result with one exact clamp can be shown as one formula.
    const record=(rule.localTypes||[]).find(t=>t.id===rule.output?.type),numericOutputs=record?(record.fields||[]).filter(f=>['number','int','integer'].includes(f.type)).length:1;
    if(bounds.length&&calculations.every(c=>c.identityFallback))calculations=[];
    if(numericOutputs===1&&calculations.length===1&&bounds.length===1&&bounds[0].aliasId&&bounds[0].aliasId===calculations[0].aliasId){
      const c=calculations[0],b=bounds[0];calculations=[{...c,name:b.name,formula:b.fn+'('+b.limit+', '+c.formula+')',values:b.fn+'('+b.limit+', '+c.values+')',result:b.result}];bounds.length=0;
    }
    return {calculations,bounds};
  }
  function calculationWorkingView(rule,row,step,schema,extraTechnical=null){
    const box=make('section','','oe-working oe-working-compact'),technical=make('details','','oe-working-technical');technical.open=false;technical.append(make('summary','Calculation technical details'));
    if(extraTechnical)technical.append(extraTechnical);
    box.append(make('h4','Calculation working'));
    const unavailable=row?.workingUnavailable||(!schema?.function||!schema?.step?.rune?'The saved calculation definition is missing from this execution snapshot.':!rule?.set?'The saved calculation expression is missing.':fingerprint(rule)!==fingerprint(schema.step.rune)||fingerprint(schema.function)!==fingerprint(step.function)||fingerprint(row?.function)!==fingerprint(step.function)?'The saved calculation differs from the one used in this test.':row?.status!=='COMPLETED'?'This step has no completed test.':!row?.inputs||(rule.inputs||[]).some(p=>(p.min??1)>0&&!Object.hasOwn(row.inputs,p.id))?'Completed step inputs are missing from this recorded execution.':!row?.outcome||typeof row.outcome.present!=='boolean'?'The completed step output is missing from this recorded execution.':'');
    if(unavailable){box.append(make('p','Calculation working unavailable: '+unavailable,'oe-muted'),technical);return box;}
    const working=calculationWorking(rule,row.inputs,row.outcome),summary=compactCalculationWorking(rule,working,row.inputs);
    if(!working.verified)box.append(make('p','Working could not be verified: '+working.message,'oe-working-note'));
    if(working.verified){
      const reason=recordedReason(rule,working,step);
      if(reason)box.append(make('p',reason,'oe-recorded-reason'));
      const entries=[...summary.calculations,...summary.bounds].filter(entry=>!(reason&&entry.identityFallback));
      for(const entry of entries){const item=make('div','','oe-working-calculation');if(entries.length>1)item.append(make('strong',entry.name));item.append(make('h5','Formula'),make('code',entry.formula,'oe-working-formula'),make('h5','Values used'),make('code',entry.values+' → '+(entry.result==='false'?'No':entry.result==='true'?'Yes':entry.result),'oe-working-values'));box.append(item);}
      if(!entries.length&&!reason)box.append(make('p','No arithmetic working is available for this result. The recorded result is shown below.','oe-muted'));
      technical.append(make('p','Intermediate values and decisions are reconstructed, not an original runtime trace. Only the selected calculation dependencies appear above. The complete saved logic is retained below.','oe-working-note'),make('h4','Internal working'));
      const list=make('ol','','oe-working-list');for(const entry of working.rows){const li=make('li');li.append(make('strong',entry.name),make('code',entry.formula,'oe-working-formula'),make('p',entry.values+' → '+(entry.result==='false'?'No':entry.result==='true'?'Yes':entry.result),'oe-working-values'));list.append(li);}technical.append(list);
      const decisions=make('details','','oe-working-decisions');decisions.append(make('summary','Decisions and conditions · '+working.decisions.length));for(const entry of working.decisions){const item=make('div','','oe-working-decision');item.append(make('strong',entry.name),make('code',entry.formula),make('p',entry.values+' → '+entry.result));decisions.append(item);}technical.append(decisions);
    }
    const source=make('details','','oe-working-source');source.append(make('summary',working.verified?'Complete saved expressions · all branches':'Saved expressions · no inferred values'),make('pre',working.source));technical.append(source);box.append(technical);return box;
  }


  function readableValue(value,port={},locals=[],options={}) {
    const root=make('div','','oe-readable-value');let budget=2048;
    const safeName=(name,fallback)=>typeof name==='string'&&!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(name)?name:fallback;
    const date=v=>{const m=String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);return m?Number(m[3])+' '+['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][Number(m[2])-1]+' '+m[1]:String(v);};
    function render(host,v,p,depth){
      if(depth>16||--budget<0){host.append(make('span','Additional detail is available in the technical record.'));return;}
      if(v===undefined||v===null){host.append(make('span',options.absentLabel||'Not provided','oe-value-empty'));return;}
      if(Array.isArray(v)){if(!v.length){host.append(make('span','No items'));return;}const list=make('ol','','oe-value-list');for(const [i,item] of v.entries()){const row=make('li');row.append(make('span','Item '+(i+1),'oe-value-item'));render(row,item,{...p,min:1,max:1},depth+1);list.append(row);}host.append(list);return;}
      let type=p.type,decl=locals.find(d=>d.id===type),seen=new Set();while(decl?.kind==='typeAlias'&&!seen.has(decl.id)){seen.add(decl.id);type=decl.type;decl=locals.find(d=>d.id===type);}
      if(measuredText(v)){host.append(make('span',measuredText(v)));return;}
      if(typeof v==='object'&&v.enumId){const d=locals.find(d=>d.id===v.enumId);host.append(make('span',safeName(d?.members?.find(m=>m.id===v.memberId)?.name,'Option label unavailable')));return;}
      if(typeof v==='object'&&v.typeId&&v.fields){
        const actual=locals.find(d=>d.id===v.typeId);if(!actual){host.append(make('span','Field descriptions could not be loaded. Open the technical record for the saved value.','oe-value-empty'));return;}
        const fields=actual.kind==='choice'?(actual.alternatives||[]).filter(a=>Object.hasOwn(v.fields,a.id)).map(a=>({...a,name:a.name||locals.find(d=>d.id===a.type)?.name,min:1,max:1})):actual.fields||[];
        const dl=make('dl','','oe-value-fields');for(const [i,f] of fields.entries()){if(options.omitAbsent&&v.fields[f.id]===undefined)continue;const dd=make('dd');render(dd,v.fields[f.id],f,depth+1);dl.append(make('dt',safeName(f.name,'Field '+(i+1))),dd);}if(Object.keys(v.fields).some(k=>!fields.some(f=>f.id===k)))dl.append(make('dt','Additional recorded fields'),make('dd','Field descriptions unavailable'));host.append(dl);return;
      }
      if(typeof v==='object'){const dl=make('dl','','oe-value-fields');let i=0;for(const [k,child] of Object.entries(v)){if(['typeId','enumId','memberId'].includes(k))continue;const dd=make('dd');render(dd,child,{},depth+1);dl.append(make('dt',safeName(k,'Field '+(++i))),dd);}host.append(dl);return;}
      let text;if(v==='')text='Empty text';else if(typeof v==='boolean')text=v?'Yes':'No';else if(type==='date')text=date(v);else if(type==='dateTime'||type==='zonedDateTime'){const [day,...time]=String(v).split('T');text=date(day)+(time.length?' · '+time.join('T'):'');}else text=String(v);
      if(['number','int','integer'].includes(type)&&/^-?\d+(?:\.\d+)?$/.test(text)){let [whole,fraction]=text.split('.');whole=whole.replace(/\B(?=(\d{3})+(?!\d))/g,',');text=whole+(fraction===undefined?'':'.'+fraction);}
      const alias=locals.find(t=>t.id===p.type&&t.kind==='typeAlias'&&t.type==='number')?.name;
      if(window.FrielTrials&&(alias==='Percentage as fraction'||/^Amount in [A-Z]{3}$/.test(alias))){
        try{text=window.FrielTrials.format(v,p,locals);}catch{}
        host.append(make('span',text,'oe-value-scalar'));return;
      }
      host.append(make('span',text,'oe-value-scalar'));if(p.unit)host.append(make('span',p.unit,'oe-value-unit'));
    }
    render(root,value,port,0);return root;
  }

  function declaredType(port={},locals=[]) {
    let type=port.type||port.typeId,decl=locals.find(t=>t.id===type),seen=new Set();
    while(decl?.kind==='typeAlias'&&!seen.has(type)){seen.add(type);type=decl.type;decl=locals.find(t=>t.id===type);}
    return {type,decl};
  }

  function comparisonRows(expected,actual,port={},locals=[]) {
    const rows=[];function visit(a,b,p,path,depth,fieldPath){
      if(rows.length>=256||depth>16)return;
      const {decl}=declaredType(p,locals);
      if(Array.isArray(a)||Array.isArray(b)){const av=Array.isArray(a)?a:[],bv=Array.isArray(b)?b:[];if(!av.length&&!bv.length)rows.push({name:path||p.name||'Result',expected:a,actual:b,port:p,match:compare(a,b,p,locals),fieldPath});for(let i=0;i<Math.max(av.length,bv.length);i++)visit(av[i],bv[i],{...p,max:1},(path||p.name||'Result')+' · Item '+(i+1),depth+1,[...fieldPath,i]);return;}
      if(['record','choice'].includes(decl?.kind)&&(a?.fields||b?.fields)){const fields=decl.kind==='record'?decl.fields||[]:(decl.alternatives||[]).filter(f=>Object.hasOwn(a?.fields||{},f.id)||Object.hasOwn(b?.fields||{},f.id));for(const f of fields)visit(a?.fields?.[f.id],b?.fields?.[f.id],{...f,unit:f.unit||p.unit},path?path+' › '+f.name:f.name,depth+1,[...fieldPath,f.id]);return;}
      rows.push({name:path||p.name||'Result',expected:a,actual:b,port:p,match:compare(a,b,p,locals),fieldPath});
    }visit(expected,actual,port,'',0,[]);return rows;
  }

  return {compare,readableValue,comparisonRows,calculationWorkingView,calculationWorking,recordedReason};
})();
window.FrielTestResultInspector = (() => {
  const tabs = [['outcome','Outcome'],['inputs','Inputs'],['steps','Steps run'],['wording','Source wording']];
  const labels = {QUEUED:'Queued', RUNNING:'Running', MATCHES:'Match', DIFFERENT:'Different',
    CHECKING_WORDING:'Checking wording', NEEDS_REVIEW:'Needs review', ERROR:'Could not run',
    REJECTED:'Rule rejected', NOT_REQUESTED:'Earlier test', COMPLETED:'Completed'};
  const issues = new Set(['DIFFERENT','NEEDS_REVIEW','ERROR','REJECTED','INTERRUPTED','CANCELLED','FAILED','UNAVAILABLE']);
  const human = status => {
    const text = String(status || '').toLowerCase().replaceAll('_',' ');
    return text ? text[0].toUpperCase() + text.slice(1) : '';
  };
  function el(tag, text = '', className = '') {
    const element = document.createElement(tag);
    element.className = className;
    element.textContent = text;
    return element;
  }
  function button(label, action, className, id) {
    const control = el('button',label,className);
    control.type = 'button';
    if (id) control.id = id;
    control.addEventListener('click',action);
    return control;
  }
  function statusLabel(status, method) {
    return status === 'MATCHES' && method === 'WORDING' ? 'Equivalent wording' : labels[status] || human(status);
  }
  function statusMark(status, method, label) {
    const mark = el('span',label || statusLabel(status,method),'batch-state');
    mark.dataset.result = status;
    return mark;
  }
  function money(value, port, localTypes, currencies) {
    const components = localTypes.find(item => item.id === value?.typeId)?.fields || [];
    const present = components.filter(field => value.fields[field.id] !== undefined);
    const numbers = present.filter(field => ['number','int','integer'].includes(window.FrielContractTests.resolve(field,localTypes).type)
      && String(field.max ?? 1) === '1');
    if (numbers.length !== 1) return null;
    const amount = numbers[0];
    const currency = present.find(field => /\bcurrency\b/i.test(field.name) && currencies.includes(value.fields[field.id]));
    const unit = currency ? value.fields[currency.id] : amount.unit || port.unit;
    if (!currencies.includes(unit)) return null;
    return {unit, amount:value.fields[amount.id], field:amount, extra:present.length - 1 - (currency ? 1 : 0)};
  }
  function summary(outcome, output = {}, localTypes = [], currencies = [], runStatus, expected = false) {
    const values = window.FrielTestPresentation;
    if (outcome?.detailsAvailable) return 'See details';
    if (outcome?.kind === 'inputError') return outcome.description||'Input error expected';
    if (runStatus === 'INPUT_ERROR') return 'Input rejected before execution';
    if (outcome?.kind === 'rejection') return expected ? 'Rule rejection expected' : 'Rule rejected';
    if (runStatus === 'REJECTED') return 'Rule rejected';
    if (outcome?.present === false) return 'No value returned';
    if (!outcome?.present) return '—';
    const value = outcome.actual;
    if (Array.isArray(value)) return value.length + (value.length === 1 ? ' item' : ' items');
    if (value?.fields) {
      const compact = money(value,output,localTypes,currencies);
      if (compact) {
        const amount = values.readableValue(compact.amount,{...compact.field,unit:''},localTypes).textContent;
        return compact.unit + ' ' + amount + (compact.extra ? ' · +' + compact.extra + (compact.extra === 1 ? ' field' : ' fields') : '');
      }
      const count = Object.keys(value.fields).length;
      return count + (count === 1 ? ' field' : ' fields');
    }
    const text = values.readableValue(value,output,localTypes).textContent;
    return text.length > 100 ? text.slice(0,97) + '…' : text;
  }
  function issueFor(model) {
    if (model.issue?.message && issues.has(model.status)) return model.issue;
    if (model.status === 'DIFFERENT') {
      // The named result already shows both values and a correction action.
      if(model.id==='named-test-inspector')return null;
      return {message:'Review the expected and actual outcomes.'};
    }
    if (model.status === 'NEEDS_REVIEW') {
      if (model.comparison?.status === 'NOT_REQUESTED' || !model.expected && !model.expectation)
        return {message:'The test has no expected outcome to compare with the result.'};
      return {message:model.message || 'Friel needs a reviewer to check this result.'};
    }
    if (!issues.has(model.status)) return null;
    if (model.message) return {message:model.message};
    if (model.runStatus === 'REJECTED') return {message:'A rule rejected this test. Open Steps run to see where it stopped.',tab:'steps'};
    return {message:'The test ended before Friel could record a complete result.'};
  }
  function fieldElement(host, value, localTypes, path) {
    for (const key of path) {
      if (Array.isArray(value)) {
        host = host.querySelector(':scope > .oe-value-list')?.children[Number(key)];
        value = value[Number(key)];
      } else if (value?.fields) {
        const declaration = localTypes.find(item=>item.id===value.typeId);
        const fields = declaration?.kind === 'choice' ?
          (declaration.alternatives || []).filter(item=>Object.hasOwn(value.fields,item.id)) : declaration?.fields || [];
        const index = fields.findIndex(field=>field.id===key);
        host = host.querySelector(':scope > .oe-value-fields')?.children[index * 2 + 1];
        value = value.fields[key];
      } else return null;
      if (!host) return null;
    }
    return host;
  }

  function render(model) {
    const {id,name,purpose,scope,versionLabel,status,comparison,expected,actual,runStatus,reason,replay,
      output = {},localTypes = [],currencies = [],fields = [],inputs = {},steps = [],routes = [],wording = [],
      expectedLabel = 'Expected outcome',actualLabel = 'Actual outcome',onWorking,back,after} = model;
    const values = window.FrielTestPresentation;
    const section = el('section','','test-result-inspector');
    section.id = id;
    const title = el(model.casePage ? 'h1' : 'h3',name || 'Test result');
    title.id = id + '-title'; title.tabIndex = -1;
    section.setAttribute('aria-labelledby',title.id);
    const head = el('header','','test-result-heading');
    const context = el('p',[scope,versionLabel].filter(Boolean).join(' · '),'test-result-version');
    const mark = statusMark(status,comparison?.method,model.statusLabel);
    const returnButton = back && button('← Back to test results',back,'test-result-back',id + '-back');
    if (model.casePage) {
      const nav = el('div','','test-result-navigation');
      if (returnButton) nav.append(returnButton);
      if (context.textContent) nav.append(context);
      const titleRow = el('div','','test-result-title-row');
      titleRow.append(title,mark);
      head.append(nav,titleRow);
      if (purpose) head.append(el('p',purpose,'test-result-purpose'));
    } else {
      if (returnButton) section.append(returnButton);
      const introduction = el('div');
      introduction.append(title);
      if (purpose) introduction.append(el('p',purpose,'test-result-purpose'));
      if (context.textContent) introduction.append(context);
      head.append(introduction,mark);
    }
    section.append(head);
    const body = model.casePage ? el('div','','test-result-card') : section;
    if (model.casePage) section.append(body);

    const bar = el('div','','test-result-tabs');
    bar.setAttribute('role','tablist');
    bar.setAttribute('aria-label','Test result details');
    body.append(bar);
    const panels = new Map(), controls = [];
    function select(key, focus = false, notify = true) {
      const tab = controls.find(control=>control.dataset.tab===key);
      if (!tab) return;
      for (const control of controls) {
        const active = control === tab;
        control.setAttribute('aria-selected',String(active));
        control.tabIndex = active ? 0 : -1;
        panels.get(control.dataset.tab).hidden = !active;
      }
      if (notify) model.onTab?.(key);
      if (focus) tab.focus();
    }
    for (const [key,label] of tabs) {
      const tab = button(label,()=>select(key),'',id + '-tab-' + key);
      tab.dataset.tab = key; tab.setAttribute('role','tab');
      const panel = el('div','','test-result-panel');
      panel.id = id + '-' + key;
      panel.setAttribute('role','tabpanel');
      panel.setAttribute('aria-labelledby',tab.id);
      panel.tabIndex = 0;
      tab.setAttribute('aria-controls',panel.id);
      panels.set(key,panel);
      if(key==='wording'&&!wording.length)continue;
      controls.push(tab);
      bar.append(tab); body.append(panel);
    }
    bar.addEventListener('keydown',event=>{
      const index = controls.indexOf(event.target);
      if (index < 0 || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? controls.length - 1 :
        (index + controls.length + (event.key === 'ArrowLeft' ? -1 : 1)) % controls.length;
      select(controls[next].dataset.tab,true);
    });
    const issue = issueFor(model);
    const outcome = panels.get('outcome');
    const hasValues = expected?.present && actual?.present;
    const structured = hasValues && (expected.actual?.fields || actual.actual?.fields ||
      Array.isArray(expected.actual) || Array.isArray(actual.actual));
    const measures = hasValues ? [money(expected.actual,output,localTypes,currencies),money(actual.actual,output,localTypes,currencies)] : [];
    const simpleMoney = measures.length === 2 && measures.every(measure=>measure && !measure.extra);
    const outcomeId = id + '-issue-outcome';
    const recordedWording = new Map((comparison?.wording || []).map(finding=>[JSON.stringify(finding.path),finding]));

    if (model.displayRows?.length || structured && (!simpleMoney || recordedWording.size)) {
      const formatted = Boolean(model.displayRows?.length);
      const rows = formatted ? model.displayRows.map(row=>({...row,name:row.label,fieldPath:row.fieldPath || []})) :
        values.comparisonRows(expected.actual,actual.actual,output,localTypes);
      const grid = el('table','','test-result-fields'), header = grid.createTHead().insertRow(), body = grid.createTBody();
      grid.setAttribute('aria-label','Outcome comparison');
      for (const label of ['Output',expectedLabel,actualLabel]) {
        const cell = el('th',label); cell.scope = 'col'; header.append(cell);
      }
      for (const row of rows) {
        const path = JSON.stringify(row.fieldPath), finding = recordedWording.get(path);
        const field = el('tr','','test-result-field'), labelCell = el('th',row.name); labelCell.scope = 'row';
        if (issue?.fieldPath && !issue.inputId && path === JSON.stringify(issue.fieldPath)
          && !grid.querySelector('#' + CSS.escape(outcomeId))) {
          field.id = outcomeId; field.tabIndex = -1;
        }
        field.append(labelCell);
        let changed = false;
        if (finding) {
          changed = finding.verdict === 'DIFFERENT';
          const label = finding.verdict === 'EQUIVALENT' ? 'Equivalent wording' :
            changed ? 'Different meaning' : 'Wording needs review';
          labelCell.append(el('p',label,'test-result-field-state'));
        } else if (status === 'DIFFERENT' && row.match === false) {
          changed = true;
          labelCell.append(el('p','Different','test-result-field-state'));
        }
        field.classList.toggle('test-result-difference',changed);
        if (finding?.reason) labelCell.append(el('p',finding.reason,'test-result-note'));
        for (const [label,value] of [[expectedLabel,row.expected],[actualLabel,row.actual]]) {
          const column = el('td','','test-result-value');
          column.classList.toggle('test-result-absent',value == null);
          column.append(el('p',label,'test-result-value-label'),formatted ?
            el('p',value ?? 'Not provided') : values.readableValue(value,row.port,localTypes));
          field.append(column);
        }
        body.append(field);
      }
      if (rows.length) outcome.append(grid);
      if (rows.length >= 256) outcome.append(el('p','The full record contains additional result fields.','test-result-note'));
      if (!rows.length) outcome.append(values.readableValue(actual.actual,output,localTypes));
    } else {
      const pair = el('div','','test-result-pair test-result-primary');
      if (['number','int','integer'].includes(window.FrielContractTests.resolve(output,localTypes).type))
        pair.classList.add('test-result-numeric');
      pair.id = outcomeId; pair.tabIndex = -1;
      const heading = simpleMoney ? measures[0].field.name : output.name;
      if (heading) outcome.append(el('h4',heading));
      const actualOnly=!expected;
      pair.classList.toggle('is-actual-only',actualOnly);
      for (const [index,result] of [expected,actual].entries()) {
        if(actualOnly&&!index)continue;
        const column = el('div','','test-result-value'), contractReturned = index === 1;
        column.classList.toggle('test-result-primary-value',status === 'MATCHES' && contractReturned);
        column.classList.toggle('test-result-difference',status === 'DIFFERENT' && contractReturned);
        column.append(el('p',contractReturned ? actualLabel : expectedLabel,'test-result-value-label'));
        if (contractReturned && model.pendingLabel) {
          const pending=el('span',model.pendingLabel,'ct-progress');
          pending.setAttribute('role','status');
          column.append(pending);
        } else if (simpleMoney) {
          const {amount,field,unit} = measures[index], measure = el('div','','test-result-measure');
          measure.append(el('span',unit),el('strong',values.readableValue(amount,{...field,unit:''},localTypes).textContent));
          column.append(measure);
        } else if (result?.present && result.kind !== 'rejection' && !(contractReturned && runStatus === 'REJECTED')) {
          column.append(values.readableValue(result.actual,output,localTypes));
        } else {
          const label = !contractReturned && result?.kind === 'rejection' ? result.description || 'Rule rejection expected' :
            contractReturned && runStatus !== 'REJECTED' && !result?.present && ['ERROR','REJECTED','FAILED','INTERRUPTED','CANCELLED'].includes(status) ?
              'No result recorded' : summary(result,output,localTypes,currencies,contractReturned ? runStatus : '',!contractReturned);
          column.append(el('p',label,'test-result-unavailable'));
        }
        pair.append(column);
      }
      if(!model.pendingLabel&&!expected&&!actual?.present&&['RUNNING','CHECKING','QUEUED','PENDING'].includes(runStatus||status))pair.hidden=true;
      outcome.append(pair);
      for (const finding of recordedWording.values()) {
        if (finding.reason) outcome.append(el('p',finding.reason,'test-result-note'));
      }
    }
    if (issue) {
      const notice = el('div','','test-result-issue');
      notice.append(el('p',issue.message));
      const key = issue.tab || (issue.inputId ? 'inputs' : issue.occurrenceId ? 'steps' : issue.fieldPath ? 'outcome' : '');
      const targetId = key === 'inputs' ? id + '-issue-input' : key === 'steps' ? id + '-issue-step' : outcomeId;
      if (key && panels.has(key)) {
        const label = key === 'inputs' ? 'See the input' : key === 'steps' ? 'See where it stopped' : 'See the affected result';
        notice.append(button(label,()=>{
          select(key,true);
          const target = document.getElementById(targetId);
          if (target) target.focus();
        },'test-result-quiet',id + '-issue-link'));
      }
      outcome.append(notice);
    }
    if (reason) {
      const why = el('div','','test-result-reason');
      if (model.reasonHeading) {
        const heading = el('h2',model.reasonHeading);
        why.append(heading);
      }
      why.append(el('p',reason));
      if (steps.length) why.append(button('See steps →',()=>select('steps',true),'test-result-quiet',id + '-show-steps'));
      outcome.append(why);
    }
    if (replay) {
      const verified = replay.status === 'TESTED';
      const receipt = el('p',verified ? '✓ Standalone Rune matched this result.' :
        replay.message || 'Standalone Rune replay is pending.','test-result-replay');
      receipt.classList.toggle('test-result-verified',verified);
      outcome.append(receipt);
    } else if (model.replayNote) outcome.append(el('p',model.replayNote,'test-result-note'));

    const facts = el('dl','','test-result-inputs');
    for (const field of fields) {
      const group = el('div','','test-result-input');
      group.append(el('dt',field.name),el('dd'));
      const fieldTypes = field.localTypes || [], port = {...field.contract,unit:field.unit || field.contract?.unit};
      const supplied = inputs[field.id], view = values.readableValue(supplied,port,fieldTypes);
      group.lastElementChild.append(view);
      if (issue?.inputId === field.id) {
        const target = issue.fieldPath?.length && fieldElement(view,supplied,fieldTypes,issue.fieldPath) || group;
        target.id = id + '-issue-input'; target.tabIndex = -1;
        target.classList.add('test-result-target');
        if (target.tagName === 'DD' && target.previousElementSibling?.tagName === 'DT')
          target.previousElementSibling.classList.add('test-result-target');
      }
      facts.append(group);
    }
    window.FrielRelease?.terms?.(panels.get('inputs'),model.readOnlyTerms,el);
    panels.get('inputs').append(fields.length ? facts : el('p',model.inputNote || 'No external inputs were recorded.'));
    const recordedSteps = panels.get('steps');
    if (routes.length) {
      const route = el('section','','test-result-route'), list = el('ol');
      route.append(el('h4','Route taken'),list);
      for (const selection of routes) {
        const name = selection.alternativeName || selection.name || selection.message;
        if (name) list.append(el('li',name));
      }
      if (list.children.length) recordedSteps.append(route);
    }
    const list = el('ol','','test-result-steps');
    for (const step of steps) {
      const item = el('li'), heading = el('div','','test-result-step-head');
      heading.append(el('h4',step.name || 'Recorded step'),el('span',human(step.status),'test-result-step-state'));
      item.append(heading);
      if (step.message) item.append(el('p',step.message,'test-result-note'));
      if (step.outcome?.present && step.output?.type)
        item.append(values.readableValue(step.outcome.actual,step.output,step.localTypes || []));
      if (step.occurrenceId && issue?.occurrenceId === step.occurrenceId) {
        item.id = id + '-issue-step'; item.tabIndex = -1; item.classList.add('test-result-target');
      }
      if (onWorking && step.workingAvailable !== false && (model.workingAvailable?.(step) ?? true) && step.status === 'COMPLETED') {
        const detail = el('details','','test-result-working');
        detail.append(el('summary','Calculation working'));
        const host = el('div');
        detail.append(host); item.append(detail);
        let loaded = false;
        detail.addEventListener('toggle',()=>{
          if (!detail.open || loaded) return;
          loaded = true; onWorking(step,host);
        });
      }
      list.append(item);
    }
    recordedSteps.append(steps.length ? list : el('p',model.stepsNote || 'No steps were recorded for this test.'));
    const source = panels.get('wording');
    for (const reference of wording) {
      const citation = el('section','','test-result-citation');
      citation.append(el('h4',[reference.document,reference.clause].filter(Boolean).join(' · ') || 'Recorded wording'),
        el('blockquote',reference.quote));
      source.append(citation);
    }
    if (!wording.length) source.append(el('p','No clause excerpts were saved with this test. The contract may still have linked sources.'));
    if (onWorking && steps.length) {
      const explain=button('Explain',()=>{
        select('steps',true);
        const available=recordedSteps.querySelectorAll('.test-result-working');
        if(available.length)available[available.length-1].open=true;
        recordedSteps.scrollIntoView({block:'nearest'});
      },'fr-explain');
      panels.get('outcome').append(explain);
      const evidence=el('div','','fr-evidence-links');
      evidence.append(button('Inputs used',()=>select('inputs',true)));
      if(wording.length)evidence.append(button('Source wording',()=>select('wording',true)));
      recordedSteps.prepend(evidence);
    }
    if (after) {
      const footer = el('footer','','test-result-footer');
      footer.append(after); body.append(footer);
    }
    select(tabs.some(([key])=>key===model.activeTab) ? model.activeTab : 'outcome',false,false);
    return section;
  }
  return {render,summary,issueFor,issues,statusLabel,statusMark,human};
})();

