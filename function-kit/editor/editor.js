'use strict';
// The editor maintains a draft. All executable semantics, diagnostics and source belong to the engine.
const $ = id => document.getElementById(id);
const uid = () => crypto.randomUUID();
const hole = () => ({kind: 'hole', nodeId: uid()});
const port = () => ({id: uid(), name: '', type: 'number', min: 1, max: 1});
const branch = () => ({id: uid(), when: hole(), then: hole()});
const valueTypes = {
  number: 'Decimal', int: 'Integer', boolean: 'Boolean', string: 'Text', date: 'Date',
  time: 'Time', dateTime: 'Date and time', zonedDateTime: 'Zoned date and time'
};
const signs = {add:'+', subtract:'−', multiply:'×', divide:'÷', concat:'&', eq:'=', ne:'≠', gt:'>', ge:'≥',
  lt:'<', le:'≤', and:'and', or:'or'};
const binary = {add:'Add', subtract:'Subtract', multiply:'Multiply', divide:'Divide', concat:'Join text',
  eq:'Equal', ne:'Not equal', gt:'Greater than', ge:'At least', lt:'Less than', le:'At most', and:'And', or:'Or'};
const unary = {not:'Not', exists:'Is present', absent:'Is absent'};
const titles = {conditions:'Condition', aliases:'Calculation', postconditions:'Postcondition'};
let capabilities, types, model, fn, rune, origin, sample, initial, revision = 0;
let historyStack = [], editing, exportFile;
const changed = () => initial !== JSON.stringify(model);
const dirty = () => model && changed();
function blank() {
  const output = port();
  return {format:capabilities.format, function:{id:uid(), name:'', purpose:'', rune:{
    inputs:[], output, conditions:[], aliases:[], postconditions:[], localTypes:[], additions:[],
    set:{id:uid(), target:output.id, expression:hole()}}}};
}
function el(tag, cls='', text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}
function row(...children) {
  const n = el('div','row');
  n.append(...children);
  return n;
}
function button(text, cls, onClick, label=text) {
  const b = el('button', cls, text);
  b.type='button';
  b.setAttribute('aria-label',label);
  b.onclick=onClick;
  return b;
}
function field(label, value, handler, cls='') {
  const f = el('input',cls);
  f.setAttribute('aria-label',label);
  f.value=value??'';
  f.oninput=()=>handler(f.value);
  return f;
}
function choose(label, values, value, handler) {
  const select=el('select');
  select.setAttribute('aria-label',label);
  for (const [v, name] of Object.entries(values)) select.add(new Option(name,v));
  select.value=value;
  select.onchange=()=>handler(select.value);
  return select;
}
function notice(text='',error=false) {
  $('notice').classList.toggle('alert',error);
  $('notice').textContent=text;
}
function refreshState() {
  $('origin').textContent=origin;
  $('state').textContent=changed()?'Unsaved changes':'';
  $('undo').disabled=!historyStack.length;
  $('example').hidden=origin==='Example · Two fees' && !changed();
}
function resetResult() {
  revision++;
  $('result').replaceChildren();
  $('result').className='';
  notice();
}
function checkpoint() {
  const last=historyStack.at(-1);
  if (!last||JSON.stringify(last.model)!==JSON.stringify(model)) {
    historyStack.push(structuredClone({model,sample}));
    if (historyStack.length>32) historyStack.shift();
  }
}
function commit(action) {
  checkpoint();
  action();
  resetResult();
  render();
}
function editText(input, target, key) {
  let started=false;
  input.value=target[key];
  input.onfocus=()=>{ started=false; };
  input.oninput=()=>{
    if (!started) { checkpoint(); started=true; }
    target[key]=input.value;
    resetResult();
    refreshState();
    for (const n of document.querySelectorAll('[data-ref]'))
      if (n.dataset.ref===target.id) n.textContent=input.value||'Unnamed';
    const omit=$('omit-'+target.id);
    if (omit) omit.setAttribute('aria-label','Omit '+(input.value||'Unnamed'));
  };
}
function controlFor(id) {
  return [...document.querySelectorAll('[data-owner]')].find(n=>n.dataset.owner===id)
    || [...document.querySelectorAll('[data-members]')].find(n=>n.dataset.members.split(' ').includes(id));
}
function jump(id) {
  controlFor(id)?.focus();
}
async function engine(op, data) {
  const response=await fetch('/api/'+op,{
    method:'POST',
    headers:{'Content-Type':'application/json','X-Editor-Session':document.querySelector('meta[name=editor-session]').content},
    body:typeof data==='string'?data:JSON.stringify(data)
  });
  if (!response.ok) throw new Error(response.status===413?'The file exceeds 2 MB.':'Reopen the local editor to reconnect.');
  const result=await response.json();
  if (!result.ok) {
    if (op==='runFunction' && ['INPUT_ERROR','EXECUTION_ERROR'].includes(result.outcome?.status)) return result;
    const findings=result.findings||[];
    const error=new Error(findings.map(f=>[f.code,f.message,f.path].filter(Boolean).join(' · ')).join(' ')||'Check the function and try again.');
    error.owner=findings[0]?.nodeId;
    throw error;
  }
  return result;
}
let pending=false;
async function task(title, action) {
  if (pending) return;
  pending=true;
  const locked=document.querySelectorAll('nav, #work, #preview .actions');
  locked.forEach(n=>n.inert=true);
  notice(title);
  const focused=document.activeElement;
  try {
    await action();
  } catch (e) {
    notice(e.message,true);
    if (e.owner && controlFor(e.owner)) $('notice').append(button('Show field','',()=>jump(e.owner)));
    $('notice').scrollIntoView({block:'nearest'});
  } finally {
    locked.forEach(n=>n.inert=false);
    if (focused?.isConnected && !$('preview').open) focused.focus({preventScroll:true});
    pending=false;
  }
}
function supported(definition) {
  if (definition?.format!==capabilities.format) throw new Error('Unsupported function format. The current draft is unchanged.');
  const r=definition.function.rune;
  const ports=[...r.inputs,r.output];
  if (r.localTypes.length || r.additions.length || ports.some(p=>!(p.type in types) || p.max!==1 ||
      ![0,1].includes(p.min) || Object.keys(p.constraints||{}).length)) {
    throw new Error('This editor supports single scalar values without local types or added constraints. The file and draft are unchanged.');
  }
  function check(expr) {
    const kind=expr.kind;
    if (Object.hasOwn(binary,kind)) { check(expr.left); check(expr.right); }
    else if (Object.hasOwn(unary,kind)) check(expr.value);
    else if (kind==='if') { for (const test of expr.rules) { check(test.when); check(test.then); } check(expr.otherwise); }
    else if (!['alias','reference','result','empty',...Object.keys(types)].includes(kind))
      throw new Error('The visual editor cannot open operation “'+kind+'”. The file and draft are unchanged.');
  }
  [...r.conditions,...r.aliases,r.set,...r.postconditions].forEach(entry=>check(entry.expression));
}
function load(definition, label, inputs={}) {
  model=definition;
  origin=label;
  sample=inputs;
  initial=JSON.stringify(model);
  historyStack=[];
  resetResult();
  $('work').hidden=false;
  render();
  $('purpose').style.height='';
  $('purpose').rows=Math.min(6,Math.max(1,Math.ceil(($('purpose').scrollHeight-8)/22)));
}
function canReplace() {
  return !dirty() || confirm('Discard unsaved changes to this function?');
}
async function openDefinition(raw, label, inputs) {
  // Keep the file bytes inside the envelope intact for the engine's duplicate-key checks.
  const checked=await engine('readFunction','{"definition":'+raw+'}');
  supported(checked.definition);
  if (canReplace()) load(checked.definition,label,inputs);
  else notice();
}
async function example() {
  const [file,values]=await Promise.all([fetch('/example.json'),fetch('/inputs.json')]);
  if (!file.ok || !values.ok) throw new Error('The example files are missing.');
  await openDefinition(await file.text(),'Example · Two fees',await values.json());
}
function labelOf(item) {
  const tag=el('span','var',item?.name||'Unnamed');
  tag.dataset.ref=item?.id||'';
  return tag;
}
function ref(id) {
  return [...rune.inputs,...rune.aliases,rune.output].find(n=>n.id===id);
}
function formula(e) {
  const tag=el('span'), k=e.kind;
  if (Object.hasOwn(binary,k)) {
    const nested=n=>{
      if (Object.hasOwn(binary,n.kind) || n.kind==='if') {
        const group=el('span'); group.append('(',formula(n),')'); return group;
      }
      return formula(n);
    };
    tag.append(nested(e.left),el('span','op',' '+signs[k]+' '),nested(e.right));
  } else if (Object.hasOwn(unary,k)) tag.append(unary[k]+'(',formula(e.value),')');
  else if (k==='if') {
    for (const r of e.rules) tag.append('if ',formula(r.when),' then ',formula(r.then),' else ');
    tag.append(formula(e.otherwise));
  } else if (k==='hole') tag.append(el('span','editText','+ Choose expression'));
  else if (['reference','alias','result'].includes(k)) tag.append(labelOf(ref(e.inputId||e.aliasId||e.outputId)));
  else tag.append(el('span','val',k==='empty'?'Absent':k==='string'?JSON.stringify(e.value):String(e.value)));
  return tag;
}
function expressionButton(item, section, index) {
  const title=section==='set'?'Result':titles[section]+' '+(index+1);
  const b=button('','formula',()=>edit(item,section,index,title),'Edit '+title.toLowerCase()+' expression');
  b.dataset.owner=item.expression.nodeId;
  const members=[item.id];
  function visit(n) {
    if(n && typeof n==='object'){
      if (n.nodeId || n.id) members.push(n.nodeId||n.id);
      for (const child of Object.values(n)) visit(child);
    }
  }
  visit(item.expression);
  b.dataset.members=members.join(' ');
  if (item.expression.kind==='if') {
    const line=(key,expr)=>{
      const n=el('span','line');
      n.append(el('b','',key),formula(expr)); b.append(n);
    };
    item.expression.rules.forEach((r,i)=>{line(i?'Else if':'If',r.when);line('Then',r.then);});
    line('Otherwise',item.expression.otherwise);
  } else b.append(formula(item.expression));
  if (item.expression.kind!=='hole') b.insertAdjacentHTML('beforeend','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 16 13-13 4 4L8 20l-5 1zM14 6l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>');
  return b;
}
function rename(label, target) {
  const n=field(label,target.name,null,'inline');
  n.maxLength=120;
  n.placeholder=label;
  n.dataset.owner=target.id;
  editText(n,target,'name');
  return n;
}
function remove(list, item, label) {
  const b=button('×','remove',()=>{
    if ((list===rune.inputs||list===rune.aliases) && JSON.stringify(rune).includes('"'+(list===rune.inputs?'inputId':'aliasId')+'":"'+item.id+'"')) {
      notice('Remove the references to “'+item.name+'” before deleting it.',true); return;
    }
    commit(()=>{list.splice(list.indexOf(item),1);delete sample[item.id];});
  },'Remove '+label);
  return b;
}
function config(p, title) {
  const controls=row(
    choose(title+' type',types,p.type,type=>commit(()=>{p.type=type;delete sample[p.id];})),
    choose(title+' presence',{1:'Required',0:'Optional'},String(p.min),value=>commit(()=>{p.min=Number(value);}))
  );
  controls.classList.add('config');
  return controls;
}
function drawInputs() {
  const inputs=$('input-list'), fields=$('values');
  inputs.replaceChildren(); fields.replaceChildren();
  if (!rune.inputs.length) inputs.append(el('p','hint','Add an input to use a value supplied at run time.'));
  rune.inputs.forEach((p,i)=>{
    const title='Input '+(i+1);
    const unit=el('div','port');
    unit.append(row(rename(title+' name',p),remove(rune.inputs,p,title.toLowerCase())),config(p,title));
    inputs.append(unit);
    const label=el('label');
    const value=sample[p.id]??'';
    const update=v=>{sample[p.id]=v;resetResult();};
    const input=p.type==='boolean'?choose('Sample '+title,{'':'Choose…',true:'True',false:'False'},String(value),update):field('Sample '+title,value,update);
    input.id='sample-'+p.id;
    input.removeAttribute('aria-label');
    const caption=labelOf(p);
    caption.id='caption-'+p.id;
    input.setAttribute('aria-labelledby',caption.id);
    input.placeholder=p.min?'Required':'Optional';
    input.autocomplete='off';
    if(p.type==='date') input.type='date';
    if(p.type==='time') {input.type='time';input.step='1';}
    label.append(caption,input);
    if(p.min===0 && p.type==='string') {
      const omit=el('input'); omit.type='checkbox';omit.checked=value===null || !Object.hasOwn(sample,p.id);
      omit.id='omit-'+p.id;
      omit.setAttribute('aria-label','Omit '+(p.name||'Unnamed'));
      input.disabled=omit.checked;
      omit.onchange=()=>{input.disabled=omit.checked; if(omit.checked)delete sample[p.id];else sample[p.id]=input.value;resetResult();};
      fields.append(label,row(omit,'Omit value'));
    } else fields.append(label);
  });
}
function drawRules() {
  $('rules').replaceChildren();
  const sections={conditions:'Conditions',aliases:'Named calculations',set:'Result',postconditions:'Postconditions'};
  for (const [key,title] of Object.entries(sections)) {
    const section=el('section','group');
    const h=el('div','head');
    h.append(el('h3','',title));
    section.append(h);
    if (key==='set') {
      const c=config(rune.output,'Result');
      c.prepend(rename('Result name',rune.output));
      section.classList.add('output');
      section.append(c,expressionButton(rune.set,key));
    } else {
      const list=rune[key];
      const add=button('+ '+titles[key],'add',()=>{
        const rule={id:uid(),name:'',expression:hole()};
        commit(()=>list.push(rule)); jump(rule.id);
      });
      h.append(add);
      list.forEach((entry,i)=>{
        const rule=el('div','rule'),label=titles[key]+' '+(i+1);
        rule.append(row(rename(label+' name',entry),remove(list,entry,label.toLowerCase())),expressionButton(entry,key,i));
        section.append(rule);
      });
    }
    $('rules').append(section);
  }
}
function render() {
  fn=model.function;
  rune=fn.rune;
  editText($('name'),fn,'name');
  editText($('purpose'),fn,'purpose');
  $('name').dataset.owner=fn.id;
  drawInputs();
  drawRules();
  refreshState();
}


// Edit an isolated subtree. The original definition is untouched until Apply.
function edit(target, section, index, title) {
  editing={target, section, index, draft:structuredClone(target.expression)};
  $('edit-title').textContent='Edit '+title.toLowerCase();
  $('edit-error').textContent='';
  drawBuilder();
  $('edit').showModal();
}
function drawBuilder() {
  const {section,index,draft}=editing;
  const options={hole:'Choose a value or operation'};
  rune.inputs.forEach(x=>{options['input:'+x.id]='Input · '+(x.name||'Unnamed');});
  rune.aliases.slice(0,section==='aliases'?index:undefined).forEach(x=>{options['alias:'+x.id]='Calculation · '+(x.name||'Unnamed');});
  if(section==='postconditions') options.result='Result · '+rune.output.name;
  Object.entries(types).forEach(([k,v])=>{options[k]=v+' value';});
  for (const [k,v] of Object.entries({...binary,...unary,if:'If / then / otherwise',empty:'Absent value'})) {
    if (capabilities.expressions.includes(k)) options[k]=signs[k]?v+'  '+signs[k]:v;
  }
  function selectKind(expr, choice) {
    const [kind,id]=choice.split(':');
    const next={kind:kind==='input'?'reference':kind,nodeId:expr.nodeId};
    if (kind==='input') next.inputId=id;
    else if (kind==='alias') next.aliasId=id;
    else if (kind==='result') next.outputId=rune.output.id;
    else if (Object.hasOwn(binary,kind)) Object.assign(next,{left:expr.left||hole(),right:expr.right||hole()});
    else if (Object.hasOwn(unary,kind)) next.value=Object.hasOwn(unary,expr.kind)?expr.value:hole();
    else if (kind==='if') Object.assign(next,{rules:[branch()],otherwise:hole()});
    else if (kind==='empty') next.type=rune.output.type;
    else if (Object.hasOwn(types,kind)) next.value=kind==='boolean'?false:'';
    Object.keys(expr).forEach(k=>delete expr[k]);
    Object.assign(expr,next);
  }
  function redraw(focus) {
    const position=$('builder').parentElement.scrollTop;
    drawBuilder();
    $('builder').parentElement.scrollTop=position;
    const parent=[...$('builder').querySelectorAll('[data-node]')].find(n=>n.dataset.node===focus);
    const control=parent?.querySelector('.literal')||parent?.querySelector('select');
    control?.focus({preventScroll:true});
  }
  function build(expr,label,path) {
    const k=expr.kind;
    const node=el('div','node');
    node.dataset.node=expr.nodeId;
    const current=k==='reference'?'input:'+expr.inputId:k==='alias'?'alias:'+expr.aliasId:k;
    const line=row(el('span','key',label),choose(path,options,current,choice=>{
      selectKind(expr,choice); redraw(expr.nodeId);
    }));
    node.append(line);
    const sub=(child,title,suffix=title)=>build(child,title,path+' / '+suffix);
    if (Object.hasOwn(binary,k)) node.append(sub(expr.left,'Left'),sub(expr.right,'Right'));
    else if (Object.hasOwn(unary,k)) node.append(sub(expr.value,'Value'));
    else if (k==='if') {
      expr.rules.forEach((rule,i)=>{
        const wrap=el('div','branch');
        if (expr.rules.length>1) {
          const head=el('div','head');
          head.append(el('span','muted','Branch '+(i+1)),button('Remove','',()=>{
            expr.rules.splice(i,1);redraw(expr.nodeId);
          }));
          wrap.append(head);
        }
        wrap.append(sub(rule.when,i?'Else if':'If','If '+(i+1)),sub(rule.then,'Then','Then '+(i+1)));
        node.append(wrap);
      });
      node.append(button('+ Else if','add',()=>{
        const extra=branch();
        expr.rules.push(extra);redraw(extra.when.nodeId);
      }),sub(expr.otherwise,'Otherwise'));
    } else if (k==='empty') line.append(choose(path+' absent type',types,expr.type,v=>{expr.type=v;}));
    else if (k==='boolean') line.append(choose(path+' value',{true:'True',false:'False'},String(expr.value),v=>{expr.value=v==='true';}));
    else if (Object.hasOwn(types,k)) {
      const literal=field(path+' value',expr.value,v=>{expr.value=v;},'literal');
      literal.placeholder=types[k]+' value';
      line.append(literal);
    }
    return node;
  }
  $('builder').replaceChildren(build(draft,'Use','Expression'));
}
$('apply').onclick=()=>{
  if (JSON.stringify(editing.draft).includes('"kind":"hole"')) {
    $('edit-error').textContent='Choose a value for each part of the expression.';
    $('builder').querySelector('select:has(option:checked[value="hole"])')?.focus();
    return;
  }
  const {draft,target}=editing;
  $('edit').close();
  if (JSON.stringify(target.expression)!==JSON.stringify(draft)) commit(()=>{target.expression=draft;});
  jump(draft.nodeId);
};
$('edit').onclose=()=>{editing=null;};
document.querySelectorAll('[data-close]').forEach(b=>{b.onclick=()=>b.closest('dialog').close();});

function testInputs() {
  const values={};
  for(const p of rune.inputs) {
    const v=sample[p.id];
    if (v==null || (v===''&&p.type!=='string')) continue;
    values[p.id]=p.type==='boolean'?String(v)==='true':v;
  }
  return values;
}
function showOutcome(outcome) {
  const region=$('result');
  region.replaceChildren();
  const {status,value,conditionId,message}=outcome;
  if(status==='RESULT') {
    region.append(el('span','',rune.output.name),el('strong','',typeof value==='string'&&value===''?'""':String(value)));
  } else if(status==='ABSENT') {
    region.append(el('b','','No result'),el('p','','The output is absent.'));
  } else {
    const labels={REJECTED:'Condition failed',INPUT_ERROR:'Check the inputs',EXECUTION_ERROR:'Execution failed'};
    const condition=[...rune.conditions,...rune.postconditions].find(c=>c.id===conditionId);
    region.classList.add('error');
    region.append(el('b','',labels[status]||'Run failed'),el('p','',condition?.name||message||'No result returned.'));
  }
  $('run').focus();
}
$('sample').onsubmit=event=>{
  event.preventDefault();
  resetResult();
  task('Running locally…',async()=>{
    const answer=await engine('runFunction',{definition:model,inputs:testInputs()});
    notice();
    showOutcome(answer.outcome);
  });
};
$('check').onclick=()=>task('Checking…',async()=>{
  await engine('validateFunction',{definition:model});
  notice('Function checked. The types and references are valid.');
});
function preview(isRune) {
  task(isRune?'Generating Rune…':'Checking your file…',async()=>{
    const answer=await engine(isRune?'generateRune':'writeFunction',{definition:model});
    const source=isRune?answer.source:JSON.stringify(answer.definition,null,2)+'\n';
    if (!source || (!isRune&&!answer.definition)) throw new Error('The engine returned no file.');
    exportFile={isRune,source,revision,name:(fn.name.replace(/[^\p{L}\p{N}_.-]+/gu,'-').slice(0,95)||'function')+(isRune?'.rosetta':'.json')};
    $('source').textContent=source;
    $('preview-title').textContent=isRune?'Rune source':'Save function';
    $('verify').hidden=!isRune;
    $('download').textContent=isRune?'Download Rune':'Download JSON';
    $('verification').textContent='';
    $('verification').className='';
    notice();
    $('preview').showModal();
  });
}
$('save').onclick=()=>preview(false);
$('rune').onclick=()=>preview(true);
$('download').onclick=()=>{
  const file=exportFile;
  if (file.revision!==revision) { $('preview').close(); notice('The function changed. Open a fresh preview.',true); return; }
  const a=el('a');
  a.href=URL.createObjectURL(new Blob([file.source],{type:file.isRune?'text/plain':'application/json'}));
  a.download=file.name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),10000);
  if (!file.isRune) { initial=JSON.stringify(model);origin=file.name;refreshState(); }
  $('preview').close();
  notice('Download requested. Check your browser’s downloads for '+file.name+'.');
};
$('verify').onclick=()=>{
  const current=exportFile;
  task('Verifying…',async()=>{
    const note=$('verification');
    note.textContent='Checking this source against the function…';
    note.className='';
    try {
      const result=await engine('verifyRune',{definition:model,inputs:testInputs(),source:current.source});
      if (current!==exportFile) return;
      note.textContent=result.verified?'Rune verified for the current sample.':'Rune could not be verified for this sample.';
      note.classList.toggle('alert',!result.verified);
    } catch(e) {
      note.classList.add('alert');
      note.textContent=e.message;
    } finally { notice(); }
  });
};
$('new').onclick=()=>{
  if(!canReplace())return;
  load(blank(),'New function');
  $('name').focus();
};
$('open').onclick=()=>$('file').click();
$('file').onchange=()=>{
  const selected=$('file').files[0];
  $('file').value='';
  if(selected) task('Checking file…',async()=>{
    if (selected.size>2*1024*1024) throw new Error('The file is larger than 2 MB.');
    let text;
    try {
      text=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer());
      JSON.parse(text);
    } catch {
      throw new Error('Choose a valid UTF-8 JSON file. The current draft is unchanged.');
    }
    await openDefinition(text,selected.name);
  });
};
$('example').onclick=()=>task('Opening example…',example);
$('add-input').onclick=()=>{
  if(rune.inputs.length>=capabilities.limits.inputs){notice('The function already uses the maximum number of inputs.',true);return;}
  const p=port();
  commit(()=>rune.inputs.push(p));jump(p.id);
};
$('undo').onclick=()=>{
  if (!historyStack.length) return;
  ({model,sample}=historyStack.pop());
  resetResult();
  render();
};
window.addEventListener('beforeunload',e=>{
  if(dirty()) {e.preventDefault();e.returnValue=true;}
});
task('Opening the local editor…',async()=>{
  capabilities=await engine('describeCapabilities',{});
  types=Object.fromEntries(Object.entries(valueTypes).filter(([key])=>capabilities.types.includes(key)));
  $('version').textContent='Engine '+capabilities.engineVersion+' · '+capabilities.format;
  load(blank(),'New function');
  await example();
});

