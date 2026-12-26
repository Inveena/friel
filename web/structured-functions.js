/* Produce the same business reading for each view of a saved function. */
window.FrielFormulaReading=(()=>{
 'use strict';
 const arithmetic={add:['+',3],subtract:['−',3],multiply:['×',4],divide:['÷',4]};
 const numeric=p=>['number','int'].includes(p?.type);
 const many=p=>p?.max==='*'||Number(p?.max)>1;
 const single=p=>Number(p?.min)===1&&Number(p?.max)===1;
 const name=p=>typeof p?.name==='string'?p.name.trim():'';
 const zero=e=>numeric({type:e?.kind})&&/^[+-]?0+(?:\.0+)?$/.test(e.value);
 const exactNumber=e=>numeric({type:e?.kind})&&/^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(e.value);

 function sameExpression(a,b,resolve=expression=>expression) {
  if(a===b) return true;
  a=resolve(a); b=resolve(b);
  if(a===b) return a!==undefined;
  if(!a||!b||typeof a!=='object'||typeof b!=='object'||Array.isArray(a)!==Array.isArray(b)) return false;
  const visible=key=>key!=='nodeId'&&key!=='id';
  const keys=Object.keys(a).filter(visible);
  return keys.length===Object.keys(b).filter(visible).length&&keys.every(key=>Object.hasOwn(b,key)&&sameExpression(a[key],b[key],resolve));
 }

 // Recognise the same chosen operands on both sides of an ordered comparison.
 function extremum(e,equal=sameExpression){
  if(e?.kind!=='if'||e.rules?.length!==1)return null;
  const {when,then}=e.rules[0];
  if(!['lt','le','gt','ge'].includes(when.kind))return null;
  const left=when.left,right=when.right,other=e.otherwise;
  const takesLeft=equal(then,left)&&equal(other,right);
  const takesRight=equal(then,right)&&equal(other,left);
  if(!takesLeft&&!takesRight)return null;
  const upper=['gt','ge'].includes(when.kind)?takesLeft:takesRight;
  return {label:upper?'greater':'lesser',left,right};
 }
 // The anchored, literal-only vocabulary is proof of the last branch's key.
 // An ordinary otherwise branch remains a business decision.
 function choices(port) {
  const pattern=port.constraints?.pattern;
  const match=typeof pattern==='string' && /^\\A\(\?:([\p{L}\p{N} _|-]+)\)\\z$/u.exec(pattern);
  const values=match?match[1].split('|'):[];
  return values.length>=2&&new Set(values).size===values.length&&values.every(k=>k&&k===k.trim())?values:[];
 }

 // Read possible values from the result paths of the connected, pinned producer.
 // An unhandled expression leaves the domain open. A constructed record on one path
 // cannot establish the vocabulary of a different path that forwards an input.
 function readingSources(steps, occurrence) {
  const consumer=steps?.find(step=>step.occurrenceId===occurrence), r=consumer?.step?.rune;
  if(!r)return {};
  const result={};
  for(const input of r.inputs||[]){
   const read=consumer.reads?.[input.id];
   if(read?.kind!=='output'||read.fieldPath?.length)continue;
   const producer=steps.find(step=>step.occurrenceId===read.occurrenceId)?.step?.rune;
   const out=producer?.output;
   if(!out||read.outputPortId!==out.id||out.type!==input.type||producer.set?.target!==out.id)continue;
   const from=producer.localTypes?.find(t=>t.id===out.type&&t.kind==='record');
   const to=r.localTypes?.find(t=>t.id===input.type&&t.kind==='record');
   if(!from||!to)continue;
   const aliases=new Map((producer.aliases||[]).map(a=>[a.id,a.expression]));
   let budget=2500;
   function outcomes(e,field,depth){
    if(!e||depth>32||--budget<0)return null;
    const next=(x,f=field)=>outcomes(x,f,depth+1);
    if(e.kind==='empty')return [];
    if(e.kind==='alias')return next(aliases.get(e.aliasId));
    if(e.kind==='extract')return next(e.expression);
    if(e.kind==='filter')return next(e.source);
    if(e.kind==='if'){
     const arms=[...(e.rules||[]).map(rule=>rule.then),e.otherwise].map(x=>next(x));
     return merge(arms);
    }
    if(e.kind==='construct'&&e.typeId===out.type&&field){
     const binding=e.fields?.find(f=>f.fieldId===field);
     return next(binding?.expression,null);
    }
    return !field&&e.kind==='string'&&typeof e.value==='string'? [e.value]:null;
   }
   function merge(parts){
    if(parts.some(xs=>!xs))return null;
    const values=[...new Set(parts.flat())];
    return values.length<=16?values:null;
   }
   const expressions=[producer.set,...(producer.additions||[])];
   if(expressions.some(a=>a.target!==out.id))continue;
   for(const f of to.fields||[]){
    if(f.type!=='string'||!single(f)||!from.fields?.some(p=>p.id===f.id&&p.type===f.type&&single(p)))continue;
    const values=merge(expressions.map(a=>outcomes(a.expression,f.id,0)));
    if(values?.length>1)(result[input.id]??={type:input.type,fields:{}}).fields[f.id]=values;
   }
  }
  return result;
 }
 // Walk the saved rule by its operations. A conditional, collection and record
 // all delegate to the same reader for their children.
 function nonnegativeCheck(e){
  return e?.kind==='ge' && ['number','int'].includes(e.right?.kind) && /^0(?:[.]0+)?$/.test(String(e.right.value));
 }
 function businessReading(rune, sources={}) {
  const result=rune?.output;
  if(!rune?.set?.expression || !name(result) || !result.id || rune.set.target!==result.id) return null;
  const inputs=new Map((rune.inputs||[]).map(port=>[port.id,port]));
  const declarations=new Map((rune.localTypes||[]).map(type=>[type.id,type]));
  const aliases=new Map((rune.aliases||[]).map(alias=>[alias.id,alias]));
  const itemBindings=new Map();
  const aliasRows=[], declaredAliases=new Set(), pendingAliases=new Set();
  const facts={present:[],self:null};
  let budget=8192;
  const use=()=>--budget>=0;

  function resolve(expression) {
   for(let n=0;expression?.kind==='alias' && n<32;n++) expression=aliases.get(expression.aliasId)?.expression;
   return expression;
  }
  function typeOf(id) {
   return declarations.get(baseType(id));
  }
  function baseType(id) {
   for(let n=0;declarations.get(id)?.kind==='typeAlias' && n<16;n++) id=declarations.get(id).type;
   return id;
  }
  function portOf(expression, scope, depth=0) {
   const e=resolve(expression);
   if(!e || depth>32) return null;
   if(e.kind==='reference') return inputs.get(e.inputId);
   if(e.kind==='result') return e.outputId===result.id ? result : null;
   if(e.kind==='item') return itemBindings.get(e.itemId)?.port;
   if(e.kind==='self') return scope.self;
   if(e.kind==='field'){
    const owner=portOf(e.value,scope,depth+1);
    if(!many(owner)) return typeOf(owner?.type)?.fields?.find(field=>field.id===e.fieldId);
   }
   if(e.kind==='construct') return {type:e.typeId,min:1,max:1};
   if(e.kind==='filter') return portOf(e.source,scope,depth+1);
   return null;
  }
  function pathToInput(expression) {
   const e=resolve(expression);
   if(e?.kind==='reference') return e.inputId;
   if(e?.kind==='item') return itemBindings.get(e.itemId)?.inputId;
   if(e?.kind==='field') return pathToInput(e.value);
   return null;
  }
  function bindItem(id, source, scope, group=false) {
   const collection=portOf(source,scope);
   const title=name(typeOf(collection?.type));
   const label=group ? 'group' : title && !/^(framework record|record|group of fields)$/i.test(title)
    ? title[0].toLowerCase()+title.slice(1) : 'item';
   itemBindings.set(id,{id,label,source,inputId:pathToInput(source),
    port:collection && {...collection,min:1,max:group?'*':1},
    meaning:group?'Items with the same grouping value.':'The current member of this list.'});
   return {label,id};
  }

  const equal=(a,b)=>sameExpression(a,b,resolve);
  function onBranch(test, truth, scope) {
   const e=resolve(test);
   if(!e || !use()) return scope;
   if((e.kind==='exists' && truth) || (e.kind==='absent' && !truth))
    return {...scope,present:[...scope.present,e.value]};
   if(e.kind==='not') return onBranch(e.value,!truth,scope);
   if((e.kind==='and' && truth) || (e.kind==='or' && !truth))
    return onBranch(e.right,truth,onBranch(e.left,truth,scope));
   return scope;
  }
  function present(expression, scope, depth=0) {
   const e=resolve(expression);
   if(!e || depth>32 || !use()) return false;
   if(scope.present.some(fact=>equal(fact,e))) return true;
   if(literals.has(e.kind)) return true;
   if(e.kind==='construct' || e.kind==='self' || e.kind==='item') return true;
   if(Object.hasOwn(arithmetic,e.kind)) return present(e.left,scope,depth+1) && present(e.right,scope,depth+1);
   if(e.kind==='sum' || e.kind==='count') return true;
   if(e.kind==='field') return single(portOf(e,scope)) && present(e.value,scope,depth+1);
   if(e.kind==='reference' || e.kind==='result') return single(portOf(e,scope));
   if(e.kind==='if'){
    let remaining=scope;
    for(const rule of e.rules){
     if(!present(rule.then,onBranch(rule.when,true,remaining),depth+1)) return false;
     remaining=onBranch(rule.when,false,remaining);
    }
    return present(e.otherwise,remaining,depth+1);
   }
   return false;
  }
  function isNumber(expression,scope) {
   const e=resolve(expression);
   const port=portOf(e,scope);
   if(exactNumber(e) || ['sum','count'].includes(e?.kind)) return true;
   if(e && Object.hasOwn(arithmetic,e.kind)) return true;
   if(e?.kind==='if') return e.rules.every(rule=>isNumber(rule.then,scope)) && isNumber(e.otherwise,scope);
   return numeric({type:baseType(port?.type)});
  }
  function limitOf(e, scope) {
   const limit=extremum(e,equal);
   return limit && [limit.left,limit.right].every(value=>isNumber(value,scope)&&present(value,scope)) ? limit : null;
  }
  // The input's own domain or its exact producer can establish a lookup.
  // Otherwise the alternatives remain visible, including the default.
  function lookup(e,scope) {
   if(!e.rules?.length) return null;
   const selector=resolve(e.rules[0].when?.left);
   if(!selector || !e.rules.every(rule=>rule.when?.kind==='eq' && rule.when.right?.kind==='string' &&
      equal(rule.when.left,selector))) return null;
   const port=portOf(selector,scope);
   if(!name(port) || !present(selector,scope) || baseType(port.type)!=='string') return null;
   let allowed=choices(port);
   if(!allowed.length && selector.kind==='field'){
    const owner=resolve(selector.value);
    const inputId=['reference','item'].includes(owner?.kind)?pathToInput(owner):null;
    const proof=sources?.[inputId];
    if(proof && proof.type===inputs.get(inputId)?.type) allowed=proof.fields?.[selector.fieldId]||[];
   }
   const keys=e.rules.map(rule=>rule.when.right.value);
   const values=[...e.rules.map(rule=>resolve(rule.then)),resolve(e.otherwise)];
   if(allowed.length!==keys.length+1 || new Set(keys).size!==keys.length || !keys.every(key=>allowed.includes(key))) return null;
   const ports=values.map(value=>pathToInput(value) && present(value,scope) && portOf(value,scope));
   const fullKeys=[...keys,allowed.find(key=>!keys.includes(key))];
   if(!ports.every(port=>name(port) && single(port))) return null;
   const term=ports[0].name.slice(keys[0].length+1);
   if(!term || !ports.every((port,index)=>port.name===fullKeys[index]+' '+term)) return null;
   return {label:term.replace(/^total /i,'')+' for the '+port.name,expr:e,selection:{selector,values,ports,keys}};
  }

  const comparison={eq:'equals',ne:'does not equal',gt:'is above',ge:'is at least',lt:'is below',le:'is at most'};
  const binary={...arithmetic, ...Object.fromEntries(Object.entries(comparison).map(([kind,label])=>[kind,[label,2]])),
   concat:['joined with',3], and:['AND',1], or:['OR',0]};
  const literals=new Set(['number','int','string','date','time','dateTime','zonedDateTime','boolean','member']);
  const wrap=(parts,condition)=>condition?['(',...parts,')']:parts;
  const word=(label,expr,id,assignment)=>({label,expr,id,assignment});
  const row=(depth,lead,words=[],operation=false)=>({depth,lead,words,operation});

  function readGuard(test, scope) {
   const e=resolve(test);
   const choice=e?.kind==='exists' && resolve(e.value);
   if(choice?.kind==='if' && choice.rules.length===1 && choice.otherwise.kind==='empty'){
    const {when,then}=choice.rules[0];
    if(present(then,onBranch(when,true,scope))) return when;
   }
   return e;
  }
  function membership(e,scope) {
   const count=resolve(e.left);
   const source=count?.kind==='count' && resolve(count.value);
   if(source?.kind!=='filter' || !zero(e.right) || !['gt','ne','eq','le'].includes(e.kind)) return null;
   const collection=operand(source.source,scope);
   const any=e.kind==='gt' || e.kind==='ne';
   if(!collection) return null;
   bindItem(source.itemId,source.source,scope);
   const matches=resolve(source.predicate);
   if(matches?.kind==='eq'){
    const binding=side=>side?.kind==='item' && side.itemId===source.itemId;
    const other=binding(matches.left)?matches.right:binding(matches.right)?matches.left:null;
    function usesItem(node){return node && typeof node==='object' && (binding(node)||Object.values(node).some(usesItem));}
    if(other && !usesItem(other)){
     const value=operand(other,scope);
     if(value) return [...value,any?' is in ':' is absent from ',...collection];
    }
   }
   const predicate=operand(source.predicate,scope);
   return predicate && [any?'at least one item in ':'no item in ',...collection,' satisfies (',...predicate,')'];
  }
  function fieldWord(e, scope, port) {
   const duplicate=[...declarations.values()].some(type=>type.fields?.some(f=>f.id!==port.id && f.name===port.name));
   // The source identity disambiguates two fields used as operands. A matching
   // name on the output alone does not create an ambiguous input.
   const candidates=duplicate && [...inputs.values()].filter(input=>typeOf(input.type)?.fields?.some(f=>f.name===port.name));
   if(candidates?.length>1){
    const owner=operand(e.value,scope);
    if(owner) return [...owner,' › ',word(port.name,e)];
   }
   return [word(port.name,e)];
  }
  function operand(expression,scope,parent=-1,onRight=false,depth=0) {
   const e=resolve(expression);
   if(!e || depth>32 || !use()) return null;
   const read=(value,precedence=-1,right=false)=>operand(value,scope,precedence,right,depth+1);

   if(expression.kind==='alias' && ['extract','group','filter'].includes(e.kind)){
    const alias=aliases.get(expression.aliasId);
    if(pendingAliases.has(alias.id)) return null;
    if(!declaredAliases.has(alias.id)){
     pendingAliases.add(alias.id);
     const rows=write(e,alias,scope,0,'','define');
     pendingAliases.delete(alias.id);
     if(!rows) return null;
     aliasRows.push(...rows);
     declaredAliases.add(alias.id);
    }
    return [word(alias.name,expression)];
   }
   if(Object.hasOwn(comparison,e.kind)){
    const member=membership(e,scope);
    if(member) return wrap(member,parent>2);
   }
   if(e.kind==='halfUp'){
    const inner=operand(e.value,scope,-1,false,depth+1);
    return inner && [word('Round half up to '+e.scale+' decimal place'+(e.scale==='1'?'':'s'),e,e.nodeId),'(',...inner,')'];
   }
   if(Object.hasOwn(binary,e.kind)){
    const [symbol,level]=binary[e.kind];
    const left=read(e.left,level,Object.hasOwn(comparison,e.kind));
    const rightScope=e.kind==='and'||e.kind==='or'?onBranch(e.left,e.kind==='and',scope):scope;
    const right=operand(e.right,rightScope,level,true,depth+1);
    return left && right && wrap([...left,' '+symbol+' ',...right],level<parent || onRight&&level===parent);
   }
   const unary={sum:'sum of ',count:'number of items in ',onlyElement:'the sole item in ',not:'it is false that '};
   if(Object.hasOwn(unary,e.kind)){
    const value=read(e.value,4);
    return value && [unary[e.kind],...value];
   }
   if(e.kind==='exists' || e.kind==='absent'){
    const value=read(e.value,4);
    return value && [...value,e.kind==='exists'?' has a value':' is absent'];
   }
   if(e.kind==='filter' || e.kind==='extract'){
    const source=read(e.source);
    if(!source) return null;
    const item=bindItem(e.itemId,e.source,scope);
    if(e.kind==='filter'){
     const test=read(e.predicate);
     return test && wrap(['items in ',...source,' where ',...test],parent!==-1);
    }
    const value=read(e.expression);
    return value && wrap([...value,' for each ',item,' in ',...source],parent!==-1);
   }
   if(e.kind==='if'){
    const limit=limitOf(e,scope);
    if(limit){
     const lower=zero(resolve(limit.left)) || zero(resolve(limit.right));
     const left=lower?['zero']:read(limit.left);
     const right=read(lower && zero(resolve(limit.right))?limit.left:limit.right);
     if(left && right) return wrap([limit.label+' of ',...left,' and (',...right,')'],parent!==-1);
    }
    const selected=lookup(e,scope);
    if(selected) return [selected];
    // Preserve every alternative of a choice embedded in an operand.
    const alternatives=[];
    let remaining=scope;
    for(const rule of e.rules){
     const guard=operand(readGuard(rule.when,remaining),remaining,-1,false,depth+1);
     const value=operand(rule.then,onBranch(rule.when,true,remaining),-1,false,depth+1);
     if(!guard || !value) return null;
     alternatives.push(...(alternatives.length?[', or ']:[]),...value,' if ',...guard);
     remaining=onBranch(rule.when,false,remaining);
    }
    const otherwise=operand(e.otherwise,remaining,-1,false,depth+1);
    return otherwise && ['(',...alternatives,', otherwise ',...otherwise,')'];
   }
   if(e.kind==='item'){
    const binding=itemBindings.get(e.itemId);
    return binding?[word(binding.label,e,binding.id)]:null;
   }
   if(e.kind==='self') return ['this record'];
   const port=portOf(e,scope);
   if(name(port) && ['reference','result'].includes(e.kind)) return [word(port.name,e)];
   if(name(port) && e.kind==='field') return fieldWord(e,scope,port);
   if(e.kind==='string') return ['“'+e.value+'”'];
   if(e.kind==='member'){
    const member=typeOf(e.enumId)?.members?.find(entry=>entry.id===e.memberId);
    return member?[word(member.name,e)]:null;
   }
   if(literals.has(e.kind)) return [String(e.value)];
   if(e.kind==='empty') return ['no value'];
   return null;
  }
  function conditionRows(test,scope,depth,lead,join='',open='',close=''){
   const e=resolve(test);
   if(e?.kind==='and' || e?.kind==='or'){
    const operator=e.kind.toUpperCase(), grouped=join && e.kind!==join;
    const first=conditionRows(e.left,scope,depth,lead,e.kind,open+(grouped?'(':''),'');
    const rest=conditionRows(e.right,onBranch(e.left,e.kind==='and',scope),depth,operator,e.kind,'',(grouped?')':'')+close);
    return first && rest && [...first,...rest];
   }
   const words=operand(readGuard(e,scope),scope);
   return words && [row(depth,lead,[open,...words,close])];
  }
  function fieldsOf(e,scope) {
   const type=typeOf(e.typeId);
   if(type?.kind!=='record') return null;
   const fields=e.fields.map(binding=>{
    const port=type.fields.find(field=>field.id===binding.fieldId);
    const value=resolve(binding.expression);
    const input=portOf(value,scope);
    const forwarded=value?.kind==='reference' || value?.kind==='field' && present(value.value,scope);
    const copy=forwarded && pathToInput(value) && input && port
     && input.name===port.name && input.type===port.type && input.min===port.min && input.max===port.max;
    return {port,expr:binding.expression,value,copy};
   });
   return fields.every(field=>name(field.port) && field.expr)?fields:null;
  }
  function record(e,target,scope,depth,lead,mode,carried,level) {
   const fields=fieldsOf(e,scope);
   if(!fields) return null;
   const work=fields.filter(field=>!field.copy && !carried.has(field.port.id));
   if(!work.length){
    const verb=mode==='include'||mode==='item'?'include one result':'return '+fields.map(f=>name(f.port)).join(', ');
    return [row(depth,lead,[verb])];
   }
   const rows=[];
   const include=mode==='include'||mode==='item';
   if(include && (mode==='include' || work.length>1)) rows.push(row(depth,lead,['include one result']));
   const nested=rows.length || work.length>1 && lead;
   if(nested && !rows.length) rows.push(row(depth,lead));
   for(const field of assignments(e.typeId,work,scope)){
    const written=write(field.expr,field.port,scope,depth+(nested?1:0),nested?'':lead,'field',carried,level+1);
    if(!written) return null;
    rows.push(...written);
   }
   return rows;
  }
  // Adjacent fields with the same ordered decision share its condition in the
  // reading. The saved values, their order and their declaration IDs are kept.
  function assignments(typeId,fields,scope) {
   const grouped=[];
   const branch=field=>field.value?.kind==='if' && !limitOf(field.value,scope) && !lookup(field.value,scope);
   for(let index=0;index<fields.length;){
    const first=fields[index++];
    const sameGuards=field=>branch(field) && field.value.rules.length===first.value.rules.length &&
     field.value.rules.every((rule,i)=>equal(rule.when,first.value.rules[i].when));
    if(!branch(first) || !fields[index] || !sameGuards(fields[index])){
     grouped.push(first);
     continue;
    }
    const part=[first];
    while(fields[index] && sameGuards(fields[index])) part.push(fields[index++]);
    const construct=select=>({kind:'construct',typeId,fields:part.map(field=>({
     fieldId:field.port.id,expression:select(field.value)
    }))});
    grouped.push({port:first.port,expr:{
     kind:'if',
     rules:first.value.rules.map((rule,i)=>({when:rule.when,then:construct(choice=>choice.rules[i].then)})),
     otherwise:construct(choice=>choice.otherwise)
    }});
   }
   return grouped;
  }
  function noValue(target,depth,lead,mode) {
   if(mode==='include') return [row(depth,lead,['include no result'])];
   if(mode==='item') return [row(depth,lead,['skip this item'])];
   if(mode==='field') return [row(depth,lead,[word(target.name,null,target.id),' is absent'])];
   return [row(depth,lead?lead+' RETURN':'RETURN',[many(target)?'an empty list':'no value'])];
  }
  function decision(e,target,scope,depth,lead,mode,carried,level) {
   const rows=lead?[row(depth,lead)]:[];
   const at=depth+(lead?1:0);
   const shared=typeOf(target.type)?.kind==='record'
    ? sharedFields([e],scope).filter(field=>!carried.has(field.port.id)) : [];
   if(shared.length) carried=new Set([...carried,...shared.map(field=>field.port.id)]);
   let remaining=scope;
   for(const [i,rule] of e.rules.entries()){
    const when=conditionRows(rule.when,remaining,at,i?'ELSE IF':'IF');
    const outcome=write(rule.then,target,onBranch(rule.when,true,remaining),at+1,'THEN',mode,carried,level+1);
    if(!when || !outcome) return null;
    rows.push(...when,...outcome);
    remaining=onBranch(rule.when,false,remaining);
   }
   const context=carryRows(shared,scope,at);
   if(!context) return null;
   if(mode==='include' && resolve(e.otherwise)?.kind==='empty') return [...rows,...context];
   const otherwise=write(e.otherwise,target,remaining,at+1,'ELSE',mode,carried,level+1);
   return otherwise && [...rows,...otherwise,...context];
  }
  function chooseAlternative(e,target,scope,depth,lead,mode,carried,level) {
   const choice=typeOf(portOf(e.value,scope)?.type);
   const subject=operand(e.value,scope);
   if(choice?.kind!=='choice' || !subject) return null;
   const rows=lead?[row(depth,lead)]:[];
   const at=depth+(lead?1:0);
   const optional=!present(e.value,scope);
   if(optional) rows.push(row(at,'IF',[...subject,' is absent']),...noValue(target,at+1,'THEN',mode));
   for(const [index,option] of e.cases.entries()){
    const alternative=choice.alternatives.find(entry=>entry.id===option.alternativeId);
    if(!alternative) return null;
    const title=alternative.name||typeOf(alternative.type)?.name;
    if(!title)return null;
    itemBindings.set(option.itemId,{id:option.itemId,label:title,source:e.value,
     port:{type:alternative.type,min:1,max:1},meaning:'The value selected by this branch.'});
    const outcome=write(option.expression,target,scope,at+1,'THEN',mode,carried,level+1);
    if(!outcome) return null;
    rows.push(row(at,index||optional?'ELSE IF':'IF',[...subject,' is ',title]),...outcome);
   }
   const otherwise=write(e.otherwise,target,scope,at+1,'ELSE',mode,carried,level+1);
   return otherwise && [...rows,...otherwise];
  }
  function collection(e,target,scope,depth,lead,mode,carried,level) {
   const source=operand(e.source,scope);
   if(!source) return null;
   const item=bindItem(e.itemId,e.source,scope);
   const rows=lead?[row(depth,lead)]:[];
   const at=depth+(lead?1:0);
   if(e.kind==='filter'){
    const test=conditionRows(e.predicate,scope,at+1,'IF');
    if(!test) return null;
    return [...rows,row(at,'FOR EACH',[item,' in ',...source]),...test,
     row(at+2,'THEN',['include ',item]),row(at+2,'ELSE',['skip this item'])];
   }
   let each=[item,' in ',...source];
   if(e.kind==='group'){
    const group=bindItem(e.groupId,e.source,scope,true);
    const key=operand(e.key,scope);
    if(!key) return null;
    each=[group,' in ',...source,', grouped by ',...key,' for each ',item];
   }
   const outcome=write(e.expression,target,scope,at+1,'',mode==='define'?'field':'item',carried,level+1);
   if(!outcome) return null;
   const input=portOf(e.source,scope);
   // The side cards already identify the collection for a direct one-to-one
   // calculation. Keep iteration visible where it changes the result shape.
   if(e.kind==='extract' && mode==='return' && !lead && many(input) &&
     input.min===target.min && input.max===target.max && outcome.length===1 && outcome[0].operation &&
     present(e.expression,scope)){
    return [{...outcome[0],depth}];
   }
   return [...rows,row(at,'FOR EACH',each),...outcome];
  }
  function write(expression,target,scope,depth,lead='',mode='return',carried=new Set(),level=0) {
   const e=resolve(expression);
   if(!e || !use() || level>32) return null;
   if(e.kind==='construct') return record(e,target,scope,depth,lead,mode,carried,level);
   if(e.kind==='empty') return noValue(target,depth,lead,mode);
   if(e.kind==='switch') return chooseAlternative(e,target,scope,depth,lead,mode,carried,level);
   if(e.kind==='if' && !limitOf(e,scope) && !lookup(e,scope)) return decision(e,target,scope,depth,lead,mode,carried,level);
   if(['extract','filter','group'].includes(e.kind)) return collection(e,target,scope,depth,lead,mode,carried,level);
   const words=operand(expression,scope);
   if(!words) return null;
   const label=word(target.name,null,target.id,expression);
   if(mode==='include') return [row(depth,lead,['include ',...words])];
   if(mode==='return' && words.length===1 && words[0]?.label===target.name)
    return [row(depth,lead?lead+' RETURN':'RETURN',words)];
   if(e.kind==='and' || e.kind==='or'){
    const conditions=conditionRows(e,scope,depth+(lead?1:0),'');
    return conditions && [row(depth,lead,[label,' =']),...conditions];
   }
   return [row(depth,lead,[label,mode==='item'?' includes ':' = ',...words],true)];
  }
  function sharedFields(expressions,scope) {
   const records=[];
   function collect(expr,branch,level=0){
    const e=resolve(expr);
    if(!e || !use() || level>32) return false;
    if(e.kind==='empty') return true;
    if(e.kind==='if'){
     let remaining=branch;
     for(const rule of e.rules){
      if(!collect(rule.then,onBranch(rule.when,true,remaining),level+1))return false;
      remaining=onBranch(rule.when,false,remaining);
     }
     return collect(e.otherwise,remaining,level+1);
    }
    if(e.kind!=='construct') return false;
    const fields=fieldsOf(e,branch);
    if(!fields) return false;
    records.push(fields.filter(field=>['reference','field'].includes(field.value?.kind) && present(field.value,branch)));
    return true;
   }
   if(!expressions.every(e=>collect(e,scope)) || records.length<2) return [];
   return records[0].filter(field=>records.every(fields=>
    fields.some(other=>other.port.id===field.port.id && equal(other.value,field.value))));
  }
  function carryRows(fields,scope,depth) {
   const rows=[];
   for(const field of fields.filter(field=>!field.copy)){
    const value=operand(field.value,scope);
    if(!value) return null;
    rows.push(row(depth,'',['Each result uses ',...value,' for ',word(field.port.name,null,field.port.id,field.expr),'.']));
   }
   return rows;
  }
  function appendResults(expressions,scope) {
   const carries=sharedFields(expressions,scope);
   const carried=new Set(carries.map(field=>field.port.id));
   const values=expressions.map(resolve);
   const guarded=e=>e?.kind==='if' && e.rules.length===1 && e.otherwise.kind==='empty';
   const guard=guarded(values[0])?values[0].rules[0].when:null;
   const common=values.length>1 && guard && values.every(e=>guarded(e) && equal(guard,e.rules[0].when));
   const rows=common?conditionRows(guard,scope,0,'IF'):[];
   if(!rows) return null;
   for(const value of values){
    const written=write(common?value.rules[0].then:value,result,common?onBranch(guard,true,scope):scope,common?1:0,'','include',carried);
    if(!written) return null;
    rows.push(...written);
   }
   const context=carryRows(carries,scope,0);
   if(!context) return null;
   rows.push(...context);
   function canSkip(expr,depth=0){
    const e=resolve(expr);
    if(!e || depth>32 || !use()) return false;
    if(e.kind==='empty') return true;
    return e.kind==='if' && (e.rules.some(rule=>canSkip(rule.then,depth+1)) || canSkip(e.otherwise,depth+1));
   }
   if(values.every(value=>canSkip(value))) rows.push(row(0,'',['If none qualify, return an empty list.']));
   return rows;
  }
  function checks(rules,scope,depth) {
   const rows=[];
   for(const rule of rules||[]){
    const condition=resolve(rule.expression);
    if(nonnegativeCheck(condition)){
     const subject=operand(condition.left,scope);
     if(!subject)return null;
     rows.push(row(depth,'CHECK',[...subject,' must be zero or more.']));
     rows.push(row(depth+1,'',['A negative value stops this calculation.']));
     continue;
    }
    if(condition?.kind==='not'){
     const test=conditionRows(condition.value,scope,depth,'IF');
     if(!test) return null;
     rows.push(...test);
    }else{
     const test=operand(condition,scope);
     if(!test) return null;
     rows.push(row(depth,'IF',['(',...test,') is false']));
    }
    rows.push(row(depth+1,'THEN',['Stop the run']));
   }
   return rows;
  }
  const pre=[];
  for(const type of declarations.values()) if(type.conditions?.length){
   const rules=checks(type.conditions,{...facts,self:{type:type.id,min:1,max:1}},1);
   if(!rules) return null;
   pre.push(row(0,'FOR EACH',[type.name]),...rules);
  }
  const before=checks(rune.conditions,facts,0);
  const scope=(rune.conditions||[]).reduce((state,check)=>onBranch(check.expression,true,state),facts);
  const additions=rune.additions||[];
  if(additions.some(addition=>addition.target!==result.id)) return null;
  const root=resolve(rune.set.expression);
  const assembling=many(result) && additions.length>0 && root?.kind==='empty';
  const main=assembling?appendResults(additions.map(addition=>addition.expression),scope)
   :write(rune.set.expression,result,scope,0);
  const after=checks(rune.postconditions,scope,0);
  if(!before || !main || !after) return null;
  const appended=[];
  if(!assembling) for(const addition of additions){
   const rows=write(addition.expression,result,scope,0,'','include');
   if(!rows) return null;
   appended.push(...rows);
  }
  return {rows:[...pre,...before,...aliasRows,...main,...appended,...after],items:[...itemBindings.values()]};
 }

 function text(rune,sources) {
  const reading=businessReading(rune,sources);
  if(!reading) return fullReading(rune);
  return reading.rows.map(row=>'  '.repeat(row.depth)+
   [row.lead,row.words.map(word=>typeof word==='string'?word:word.label).join('')].filter(Boolean).join(' ')).join('\n');
 }


 function fullReading(rune) {
  if(!rune?.set?.expression)return '';
  const names=new Map(), rows=[];
  function declare(p){if(p?.id)names.set(p.id,p.name);}
  (rune.inputs||[]).forEach(declare);declare(rune.output);
  for(const t of rune.localTypes||[]){declare(t);for(const p of [...(t.fields||[]),...(t.values||[]),...(t.alternatives||[])])declare(p);}
  (rune.aliases||[]).forEach(declare);
  const ops={add:'+',subtract:'−',multiply:'×',divide:'÷',concat:'joined with',eq:'equals',ne:'does not equal',lt:'is below',le:'is at most',gt:'is above',ge:'is at least',and:'AND',or:'OR'};
  const unary={exists:'has a value',absent:'is absent',count:'number of items in',sum:'sum of',onlyElement:'the sole item in',not:'it is false that'};
  const named=id=>names.get(id)||'unnamed value';
  function term(e){
   if(!e)return 'incomplete expression';
   if(ops[e.kind])return '('+term(e.left)+' '+ops[e.kind]+' '+term(e.right)+')';
   if(e.kind==='reference'||e.kind==='alias')return named(e.inputId||e.aliasId);
   if(e.kind==='field')return term(e.value)+' › '+named(e.fieldId);
   if(e.kind==='item')return 'current item';
   if(e.kind==='empty')return 'No value';
   if(e.kind==='string')return '“'+e.value+'”';
   if(['number','int','boolean','date'].includes(e.kind))return String(e.value);
   if(e.kind==='halfUp')return 'Round half up to '+e.scale+' decimal place'+(e.scale==='1'?'':'s')+' ('+term(e.value)+')';
   if(unary[e.kind])return ['exists','absent'].includes(e.kind)?term(e.value)+' '+unary[e.kind]:unary[e.kind]+' ('+term(e.value)+')';
   if(e.kind==='if')return e.rules.map((rule,i)=>(i?'ELSE IF ':'IF ')+term(rule.when)+'\n  THEN '+term(rule.then)).concat('ELSE '+term(e.otherwise)).join('\n');
   if(e.kind==='construct')return e.fields.map(f=>named(f.fieldId)+' = '+term(f.expression)).join('\n  ');
   if(e.kind==='filter')return 'items in '+term(e.source)+' for which '+term(e.predicate);
   if(e.kind==='extract')return 'FOR EACH item in '+term(e.source)+'\n  '+term(e.expression);
   if(e.kind==='group')return 'Group '+term(e.source)+' by '+term(e.key)+'\n  FOR EACH group '+term(e.expression);
   if(e.kind==='self')return 'this record';
   if(e.kind==='member'&&names.has(e.memberId))return named(e.memberId);
   // Exact unsupported expressions are shown by the native detailed reader.
   throw new Error('Use the detailed reading');
  }
  try{
   for(const t of rune.localTypes||[])for(const c of t.conditions||[])rows.push('For '+t.name+', IF ('+term(c.expression)+') is false, stop the run');
   for(const a of rune.aliases||[])rows.push(a.name+' = '+term(a.expression));
   for(const c of rune.conditions||[])rows.push(nonnegativeCheck(c.expression)?
    term(c.expression.left)+' must be zero or more. A negative value stops this calculation.':
    'IF ('+term(c.expression)+') is false, stop the run');
   const root=rune.set.expression, target=rune.output?.name||'Result';
   if(root.kind!=='empty'||!rune.additions?.length)rows.push(target+' = '+term(root));
   for(const a of rune.additions||[])rows.push('Include in '+target+'\n  '+term(a.expression));
   for(const c of rune.postconditions||[])rows.push('IF ('+term(c.expression)+') is false, stop the run');
   return rows.join('\n');
  }catch{return '';}
 }
 return {read:businessReading,text,sameExpression,readingSources};
})();


/* Stage 3 contextual editing and typed value transport. Rune alone computes results. */
window.FrielStructuredEditor=(H,A)=>{
 'use strict';
 const {make,button,field,context,done,mutate,replace,hole,closeContext,locked}=H,S=()=>H.state(),R=()=>S().step.rune,uid=()=>crypto.randomUUID(),copy=v=>structuredClone(v);
 const transientSelfTypes=new Map();
 const enabled=()=>['native-structures/3','native-collections/4','native-local/5','native-general/6','native-connected/7','native-connected/9'].includes(S()?.featureProfile),decl=id=>(R().localTypes||[]).find(d=>d.id===id),name=t=>A.labels[t],own=(o,k)=>Object.hasOwn(o,k),node=(kind,rest={})=>({nodeId:uid(),kind,...rest});
 function scope(id){for(const d of R().localTypes)for(const c of d.conditions||[]){let found=false;A.walk(c.expression,e=>{if(e.nodeId===id)found=true;});if(found)return d;}return null;}
 function type(e,seen){if(e.kind==='member')return e.enumId;if(e.kind==='construct')return e.typeId;if(e.kind==='self')return transientSelfTypes.get(e.nodeId)||scope(e.nodeId)?.id||'';if(e.kind==='field')return decl(A.type(e.value,seen))?.fields?.find(f=>f.id===e.fieldId)?.type||'';return '';}
 function title(e){if(e.kind==='field'){const f=decl(A.type(e.value))?.fields?.find(f=>f.id===e.fieldId);return (e.value.kind==='self'?'':title(e.value)+' › ')+(f?.name||'Missing field');}if(e.kind==='member')return (decl(e.enumId)?.name||'Missing type')+' · '+(decl(e.enumId)?.members?.find(m=>m.id===e.memberId)?.name||'Missing value');if(e.kind==='self')return scope(e.nodeId)?.name||'This group';if(e.kind==='reference')return R().inputs.find(p=>p.id===e.inputId)?.name||'Missing input';if(e.kind==='alias')return (R().aliases||[]).find(a=>a.id===e.aliasId)?.name||'Missing calculation';if(e.kind==='result')return 'Actual result';return 'Selected value';}
 function uses(id){const out=[];if(A.local()?.enabled())for(const d of R().localTypes){if(d.kind==='typeAlias'&&d.type===id)out.push(d.name||'Named type');for(const a of d.alternatives||[])if(a.type===id)out.push(d.name||'Choice type');}if(R().set.target===id&&R().set.expression.kind!=='hole')out.push('Function result');for(const p of [...R().inputs,R().output,...R().localTypes.flatMap(d=>d.fields||[])])if(p.type===id)out.push(p.name||'Unnamed value');for(const root of A.roots())A.walk(root,e=>{if(e.inputId===id||e.outputId===id||e.fieldId===id||e.enumId===id||e.memberId===id||e.typeId===id||(e.kind==='empty'&&e.type===id)||(e.fields||[]).some(f=>f.fieldId===id))out.push(title(e));});return out;}
 function affected(id,action){const count=uses(id).length;return !count||FrielDialogs.confirm(action+' affects '+count+' use'+(count===1?'':'s')+'. Existing references will remain visible and may need correction.',action.startsWith('Removing')?'Remove '+action.slice(14):'Change type');}
 function confirmTypeChange(p,t){return p.type===t||affected(p.id,'Changing this type');}
 function usage(body,id,control=button){const list=uses(id);body.append(control('Used in '+list.length+' place'+(list.length===1?'':'s'),()=>context('Used here',b=>{for(const label of list)b.append(make('p',label));if(!list.length)b.append(make('p','No uses yet.','muted'));done(b);}), 'quiet'));}
 async function chooseType(p,t,back){if(locked()||!await confirmTypeChange(p,t))return;mutate(()=>{p.type=t;p.constraints={};});back();}
 function typeChoices(body,p,back,labels={}){A.local()?.typeChoices(body,p,back);if(!enabled())return;const choices=make('div','','type-choices');for(const [kind,label] of [['record',labels.record||'Group of fields'],['enum',labels.enum||'Defined values']]){const b=button(label,async ()=>{if(!await confirmTypeChange(p,'new'))return;const d={id:uid(),kind,name:p.name|| (kind==='record'?'Group':'Defined values'),...(kind==='record'?{fields:[],conditions:[]}:{members:[]})};if(R().localTypes.length>=32){H.announce('Use at most32 local types.');return;}mutate(()=>{R().localTypes.push(d);p.type=d.id;p.constraints={};});editType(d.id,back);},'type-tile');b.disabled=locked();choices.append(b);}body.append(choices);for(const d of R().localTypes){const b=button(d.name||'Unnamed type',()=>chooseType(p,d.id,back),'tile');b.append(make('small',({record:'Reuse group of fields',enum:'Reuse selection',choice:'Reuse choice of structures',typeAlias:'Reuse named type'})[d.kind]||'Reuse type'));b.disabled=locked();body.append(b);}if(decl(p.type))body.append(button('Edit '+(decl(p.type).name||'type'),()=>editType(p.type,back),'quiet'));}
 function fieldEditor(typeId,fieldId,trail=''){const d=decl(typeId),p=d?.fields?.find(f=>f.id===fieldId);if(!p)return;context((trail||d.name)+' › '+(p.name||'New field'),body=>{const input=field(body,'Field name',p.name,v=>mutate(()=>{p.name=v;}));input.disabled=locked();body.append(make('p','This field belongs directly to '+d.name+'.','muted'));A.types(body,p,(t,change=true)=>{if(change)mutate(()=>{if(p.type!==t){p.type=t;p.constraints={};}});fieldEditor(typeId,fieldId,trail);});A.rules(body,p);body.append(make('p',(A.collections()?.enabled()?A.collections().cardinality(p)+' ('+p.min+'..'+p.max+')':(p.min===0?'Optional value (0..1)':'Exactly one value (1..1)')+' · '+name(p.type)),'muted'));usage(body,p.id);if(!locked())body.append(button('Remove field',async ()=>{if(!await affected(p.id,'Removing this field'))return;mutate(()=>{d.fields=d.fields.filter(f=>f.id!==p.id);});editType(typeId);},'danger'));done(body);});}
 function memberEditor(typeId,memberId){const d=decl(typeId),m=d?.members?.find(m=>m.id===memberId);if(!m)return;context(d.name+' › '+(m.name||'New value'),body=>{for(const [label,key] of [['Value name','name'],['Description','description']]){const input=field(body,label,m[key]||'',v=>mutate(()=>{m[key]=v;}),key==='description');input.disabled=locked();}usage(body,m.id);if(!locked())body.append(button('Remove defined value',async ()=>{if(!await affected(m.id,'Removing this defined value'))return;mutate(()=>{d.members=d.members.filter(v=>v.id!==m.id);});editType(typeId);},'danger'));done(body);});}
 function ruleEditor(typeId,ruleId){const d=decl(typeId),c=d?.conditions?.find(c=>c.id===ruleId);if(!c)return;context('Group rule · '+d.name,body=>{body.dataset.structuredView=ruleId;body.dataset.structuredOwner=S().id;const input=field(body,'Rule name',c.name,v=>mutate(()=>{c.name=v;}));input.disabled=locked();body.append(make('p','This requirement applies to each supplied '+d.name+'. Failure stops the run; it does not select Otherwise.','muted'));const editor=make('div','','structured-expression-editor');editor.append(A.expression(c.expression,'condition'));body.append(editor);if(!locked())body.append(button('Remove group rule',()=>{mutate(()=>{d.conditions=d.conditions.filter(x=>x.id!==ruleId);});editType(typeId);},'danger'));done(body);});}
 function addField(d,trail){if(R().localTypes.reduce((n,d)=>n+(d.fields||d.members||d.alternatives||[]).length,0)>=128){H.announce('Use at most128 fields and defined values.');return;}const f={id:uid(),name:'',type:'number',min:1,max:1};mutate(()=>{d.fields.push(f);});fieldEditor(d.id,f.id,trail);}
 function editType(typeId,back){if(A.local()?.editType(typeId,back))return;const d=decl(typeId);if(!d)return;context((d.kind==='record'?'Group of fields':'Defined values')+' · '+(d.name||'New type'),body=>{const input=field(body,d.kind==='record'?'Group name':'Defined values name',d.name,v=>mutate(()=>{d.name=v;}));input.disabled=locked();if(d.kind==='record'){body.append(make('p','Add fields directly to '+(d.name||'this group')+'. Select a nested group to edit its own fields.','muted'));for(const f of d.fields){const b=button(f.name||'Name this field',()=>fieldEditor(d.id,f.id,d.name),'tile');b.append(make('small',name(f.type)+(f.min===0?' · Optional':' · Required')));body.append(b);}if(!locked())body.append(button('Add field to '+(d.name||'group'),()=>addField(d,d.name),'tile'));for(const c of d.conditions)body.append(button(c.name||'Name this group rule',()=>ruleEditor(d.id,c.id),'tile'));if(!locked())body.append(button('Add group rule',()=>{const c={id:uid(),name:'',expression:hole()};if(!A.shapeFits(null,c.expression))return;mutate(()=>{d.conditions.push(c);});ruleEditor(d.id,c.id);},'quiet'));}else{body.append(make('p','Define the options this type allows.','muted'));for(const m of d.members)body.append(button(m.name||'Name this value',()=>memberEditor(d.id,m.id),'tile'));if(!locked())body.append(button('Add defined value',()=>{if(R().localTypes.reduce((n,d)=>n+(d.fields||d.members||d.alternatives||[]).length,0)>=128)return;const m={id:uid(),name:'',description:''};mutate(()=>{d.members.push(m);});memberEditor(d.id,m.id);},'tile'));}usage(body,d.id);if(!locked())body.append(button('Remove type',async ()=>{if(!await affected(d.id,'Removing this type'))return;mutate(()=>{R().localTypes=R().localTypes.filter(x=>x.id!==d.id);});closeContext();},'danger'));if(back)body.append(button('Back to value',back,'quiet'));done(body);});}
 function browse(id,value,knownType){const d=decl(knownType||A.type(value));if(d?.kind!=='record')return;context('Choose a field · '+title(value),body=>{body.append(make('p','Select the exact field to use.','muted'),button('Use whole '+(d.name||'group'),()=>A.choose(id,value,body),'tile'));for(const f of d.fields){const next=node('field',{value:copy(value),fieldId:f.id}),child=decl(A.type(next)),b=button(f.name||'Unnamed field',()=>child?.kind==='record'?browse(id,next):A.choose(id,next,body),'tile');b.append(make('small',name(f.type)+(f.min===0?' · Optional':'')));body.append(b);}});}
 function sourceChoice(id,value,body){if(!A.collections()?.many(A.collections()?.info(value))&&decl(A.type(value))?.kind==='record')browse(id,value);else A.choose(id,value,body);}
 function scopedSources(id,body){const d=scope(id);if(!d)return false;transientSelfTypes.clear();for(const f of d.fields){const self=node('self');transientSelfTypes.set(self.nodeId,d.id);const value=node('field',{value:self,fieldId:f.id}),b=button(f.name||'Unnamed field',()=>sourceChoice(id,value,body),'tile');b.append(make('small',d.name+' › '+name(f.type)));body.append(b);}return true;}
 function enumChoice(id,enumId){const d=decl(enumId);if(!d||d.kind!=='enum')return false;context('Choose '+d.name,body=>{body.append(make('p','Choose the fixed option to use in the function.','muted'));for(const m of d.members)body.append(button(m.name||'Unnamed value',()=>A.choose(id,node('member',{enumId,memberId:m.id}),body),'tile'));body.append(button('Edit defined values',()=>editType(enumId),'quiet'));});return true;}
 function fixed(id,t){const selected=t||A.expected(id),d=decl(A.local()?.enabled()?A.local().base(selected):selected);if(d?.kind==='enum')return enumChoice(id,d.id);return false;}
 function valueChoices(id,body){if(!enabled())return;const wanted=A.local()?.enabled()?A.local().base(A.expected(id)):A.expected(id);for(const d of R().localTypes.filter(d=>d.kind==='enum'&&(!wanted||wanted===d.id)))body.append(button('Defined value · '+d.name,()=>enumChoice(id,d.id),'tile'));}
 function construct(id,typeId){if(A.local()?.construct(id,typeId))return;const d=decl(typeId);if(!d||d.kind!=='record')return;const next={kind:'construct',typeId,fields:d.fields.filter(f=>f.min>0).map(f=>({fieldId:f.id,expression:hole()}))};if(!A.shapeFits(id,next))return;replace(id,next);closeContext();}
 function operationRecords(id){const wanted=A.expected(id);return R().localTypes.filter(d=>(d.kind==='record'||A.local()?.enabled()&&d.kind==='choice')&&(!wanted||d.id===(A.local()?.enabled()?A.local().base(wanted):wanted)));}
 function operationChoices(id,body){if(!enabled())return;const d=decl(A.expected(id));if(d?.kind==='record')body.append(button('Build '+d.name,()=>construct(id,d.id),'tile'));else for(const d of R().localTypes.filter(d=>d.kind==='record'))body.append(button('Build '+d.name,()=>construct(id,d.id),'tile'));body.append(button('Groups and defined values',()=>context('Groups and defined values',b=>{for(const d of R().localTypes)b.append(button(d.name||'Unnamed type',()=>editType(d.id),'tile'));if(!R().localTypes.length)b.append(make('p','Create a group or defined-values type from an input or output.','muted'));done(b);}), 'quiet'));}
 function expression(e,label){if(e.kind!=='construct'){const b=button(title(e),()=>e.kind==='member'?enumChoice(e.nodeId,e.enumId):A.sourceValues(e.nodeId),'operand');b.setAttribute('aria-label','Edit '+label+': '+title(e));if(e.kind==='field'){let root=e;while(root.kind==='field')root=root.value;if(root.kind==='reference')b.dataset.input=root.inputId;}return b;}const box=make('div','','structured-result'),d=decl(e.typeId);box.append(make('strong',d?.name||'Choose result group'));for(const binding of e.fields){const f=d?.fields?.find(f=>f.id===binding.fieldId),row=make('div','','result-field');row.dataset.field=binding.fieldId;row.append(make('span',f?.name||'Missing field','rule-label'),A.expression(binding.expression,f?.name||'field'));box.append(row);}if(!locked()){for(const f of d?.fields||[])if(!e.fields.some(b=>b.fieldId===f.id))box.append(button('Set '+f.name,()=>{const next=copy(e);next.fields.push({fieldId:f.id,expression:hole()});if(!A.shapeFits(e.nodeId,next))return;mutate(()=>{e.fields.push(next.fields.at(-1));});},'quiet'));box.append(button('Edit result fields',()=>editType(e.typeId),'quiet'),button('Clear result group',async ()=>{if(!await FrielDialogs.confirm('Clear this result construction? The output will need a new value. Undo is available.','Clear result group'))return;replace(e.nodeId,{kind:'hole'});closeContext();},'danger'));}return box;}
 function inputDetails(card,p){if(enabled())return overviewInputs(card,p);const d=decl(p.type);if(!d)return;const seen=new Set(),budget={left:64};const show=(type,container,trail,depth)=>{const d=decl(type);if(d?.kind!=='record')return;if(depth>16||seen.has(type)||budget.left<=0){container.append(button('Inspect '+d.name+' fields',()=>editType(type),'quiet'));return;}seen.add(type);const list=make('div','','input-fields');for(const f of d.fields){if(--budget.left<0){list.append(button('Inspect remaining fields',()=>editType(type),'quiet'));break;}const item=make('div','','input-field'),b=button(f.name||'Unnamed field',()=>fieldEditor(d.id,f.id,trail),'quiet');b.disabled=locked();item.append(b,make('small',name(f.type)+(f.min===0?' · Optional':'')));list.append(item);if(decl(f.type)?.kind==='record')show(f.type,item,trail+' › '+f.name,depth+1);}container.append(list);};show(p.type,card,p.name,0);}
 function restoreFormFocus(parent,snapshot){if(!snapshot?.token)return;const path=snapshot.token.split(':')[0],groups=[...parent.querySelectorAll('[data-input-owner]')],group=groups.find(e=>e.id==='test-group-'+path)||groups.filter(e=>path.startsWith(e.id.slice('test-group-'.length)+'/')).sort((a,b)=>b.id.length-a.id.length)[0];const replacement=[...parent.querySelectorAll('[data-test-control]')].find(e=>e.dataset.testControl===snapshot.token)||group?.querySelector('input:not(:disabled),button:not(:disabled)')||parent.querySelector('input:not(:disabled),button:not(:disabled)');if(!replacement)return;replacement.focus({preventScroll:true});if(replacement.tagName==='INPUT'&&snapshot.start!=null)replacement.setSelectionRange(snapshot.start,snapshot.end);}
 function focusSnapshot(){const e=document.activeElement;return {token:e?.dataset.testControl,start:e?.selectionStart,end:e?.selectionEnd};}
 function editValues(p,store,key,onchange,trail,locals,pathKey,startIndex=0){context('Test values · '+trail,body=>{const content=make('div','','nested-test-values'),localChange=(rebuild,id)=>{onchange(false,id);if(rebuild){const snapshot=focusSnapshot();content.replaceChildren();valueForm(content,p,store,key,localChange,trail,locals,0,{left:96},pathKey,startIndex);restoreFormFocus(content,snapshot);}};valueForm(content,p,store,key,localChange,trail,locals,0,{left:96},pathKey,startIndex);body.append(content);done(body);});}
 function valueForm(parent,p,store,key,onchange,trail,locals=R().localTypes,depth=0,budget={left:96},pathKey=p.id,startIndex=0){if(A.local()?.valueForm(parent,p,store,key,onchange,trail,locals,depth,budget,pathKey,startIndex))return;if(A.collections()?.listForm(parent,p,store,key,onchange,trail,locals,depth,budget,pathKey,startIndex))return;
  const declaration=locals.find(d=>d.id===p.type),group=make('div','','test-field structured-test-field'),label=make('label',trail);group.dataset.inputOwner=p.id;group.dataset.valueKind=declaration?.kind||p.type;group.id='test-group-'+pathKey;group.setAttribute('role','group');const labelId='test-label-'+uid();label.id=labelId;group.setAttribute('aria-labelledby',labelId);if(enabled()&&trail.includes(' › ')){const at=trail.lastIndexOf(' › ')+3;label.replaceChildren(make('span',trail.slice(0,at),'sr-only'),document.createTextNode(trail.slice(at)));}group.append(label);const collection=['native-collections/4','native-local/5','native-general/6','native-connected/7','native-connected/9'].includes(S()?.featureProfile),owner=S()?.id,subject=S()?.step;const live=element=>!collection||element.isConnected&&S()?.id===owner&&S()?.step===subject&&(!element.closest('#context-editor')||document.getElementById('context-editor').open)&&(!element.closest('#test-tray')||!document.getElementById('test-tray').hidden)&&(!element.closest('#expected-editor')||!document.getElementById('expected-editor').hidden);const has=()=>own(store,key),control=(b,action)=>{b.dataset.testControl=pathKey+':'+action;b.addEventListener('click',event=>{if(!live(b))event.stopImmediatePropagation();},{capture:true});return b;};
  if(p.min===0){const choices=make('div','','presence-choices');for(const [present,text] of [[false,'Not supplied'],[true,'Supply value']]){const b=control(button(text,()=>{if(present&&!has())store[key]=declaration?.kind==='record'?{typeId:p.type,fields:{}}:p.type==='boolean'?null:'';else if(!present)delete store[key];onchange(true,p.id);}),text);b.setAttribute('aria-pressed',String(present===has()));choices.append(b);}group.append(choices);if(!has()){parent.append(group);return;}}
  if(declaration?.kind==='record'){
   if(depth>=2||budget.left<=0){group.append(control(button('Edit values · '+trail,()=>editValues(p,store,key,onchange,trail,locals,pathKey),'quiet'),'open'));parent.append(group);return;}
   if(has()&&(!store[key]||store[key].typeId!==p.type||!store[key].fields)){group.append(make('p','These test values use an earlier group. Choose new values for the current group.','muted'),control(button('Use new group values',()=>{store[key]={typeId:p.type,fields:{}};onchange(true,p.id);},'quiet'),'new-group'));parent.append(group);return;}if(!has())store[key]={typeId:p.type,fields:{}};const known=new Set(declaration.fields.map(f=>f.id));for(const retired of Object.keys(store[key].fields).filter(id=>!known.has(id))){const row=make('div','','retired-test-value');row.append(make('span','Earlier field value'),control(button('Remove earlier field value',()=>{delete store[key].fields[retired];onchange(true,p.id);},'quiet'),'remove-'+retired));group.append(row);}
   if(startIndex>0)group.append(control(button('Earlier fields · '+trail,()=>editValues(p,store,key,onchange,trail,locals,pathKey,0),'quiet'),'earlier'));
   const optional=make('details','','test-optionals');optional.append(make('summary','Optional fields'));remember(optional,pathKey+'/test-optional',false);let hasOptional=false;for(let i=startIndex;i<declaration.fields.length;i++){const f=declaration.fields[i];if(--budget.left<0){group.append(control(button('Edit remaining values · '+trail,()=>editValues(p,store,key,onchange,trail,locals,pathKey,i),'quiet'),'more-'+i));break;}hasOptional||=f.min===0;valueForm(f.min===0?optional:group,f,store[key].fields,f.id,onchange,trail+' › '+f.name,locals,depth+1,budget,pathKey+'/'+f.id);}if(hasOptional)group.append(optional);

  }else if(declaration?.kind==='enum'){const choices=make('div','','presence-choices');for(const m of declaration.members){const b=control(button(m.name||'Unnamed value',()=>{store[key]={enumId:p.type,memberId:m.id};onchange(true,p.id);}),m.id);b.setAttribute('aria-pressed',String(store[key]?.enumId===p.type&&store[key]?.memberId===m.id));choices.append(b);}group.append(choices);}
  else if(p.type==='boolean'){const choices=make('div','','presence-choices');for(const [v,text] of [[true,'Yes'],[false,'No']]){const b=control(button(text,()=>{store[key]=v;onchange(true,p.id);}),text);b.setAttribute('aria-pressed',String(has()&&store[key]===v));choices.append(b);}group.append(choices);}
  else{const input=document.createElement('input');input.type='text';input.value=has()&&typeof store[key]!=='object'?store[key]??'':'';input.maxLength=p.type==='string'?4096:2102;input.id='test-'+uid();label.htmlFor=input.id;input.dataset.input=p.id;input.dataset.testControl=pathKey+':value';if(p.type!=='string')input.inputMode=p.type==='int'?'numeric':'decimal';input.addEventListener('input',()=>{if(!live(input))return;store[key]=input.value;onchange(false,p.id);});group.append(input);if(p.type==='string')group.append(control(button('Use empty Text',()=>{store[key]='';onchange(true,p.id);},'quiet'),'empty'));}parent.append(group);
 }
 function testFields(parent,values,onchange){if(!enabled())return false;const budget={left:96},oneGroup=R().inputs.filter(p=>decl(p.type)?.kind==='record').length===1&&R().inputs.length>1;parent.classList.toggle('signature-with-group',oneGroup);parent.style.setProperty('--signature-rows',String(Math.max(1,R().inputs.length-1)));for(const p of R().inputs)valueForm(parent,p,values,p.id,onchange,p.name,R().localTypes,0,budget,p.id);return true;}
 function renderExpected(parent,p,exp,change,locals=[]){if(!enabled()||!A.collections()?.many(p)&&!locals.some(d=>d.id===p.type)&&!(A.local()?.enabled()&&A.local().temporalLabels[A.local().base(p.type,locals)]))return false;const store={value:copy(exp.value)};if(exp.present)valueForm(parent,{...p,min:A.collections()?.many(p)?p.min:1},store,'value',()=>change({present:true,value:copy(store.value)}),'Expected '+p.name,locals,0,{left:96},'expected/'+p.id);return true;}
 function renderValue(parent,type,value,locals){if(A.local()?.renderValue(parent,type,value,locals))return;if(A.collections()?.enabled()&&A.collections().renderValue(parent,type,value,locals))return;const d=locals.find(d=>d.id===type);if(d?.kind==='record'){const list=make('dl','','actual-fields');for(const f of d.fields){list.append(make('dt',f.name));const v=make('dd');if(own(value.fields,f.id))renderValue(v,f.type,value.fields[f.id],locals);else v.append(make('span','Not supplied','muted'));list.append(v);}parent.append(list);}else if(d?.kind==='enum')parent.append(make('span',d.members.find(m=>m.id===value.memberId)?.name||'Earlier defined value'));else parent.append(make('span',type==='boolean'?(value?'Yes':'No'):value===''?'Empty Text':String(value)));}
 function renderOutcome(parent,outcome,locals){if(!enabled()||!Array.isArray(outcome.actual)&&!locals?.some(d=>d.id===outcome.outputType)||outcome.status!=='COMPLETED'||!outcome.present)return false;parent.replaceChildren();renderValue(parent,outcome.outputType,outcome.actual,locals);parent.classList.add('structured-actual');return true;}
 function refreshContext(){refreshOverviewContext();const body=document.getElementById('context-body');if(!enabled()||!document.getElementById('context-editor')?.open||body.dataset.structuredOwner!==S().id||!body.dataset.structuredView)return;const d=R().localTypes.find(d=>(d.conditions||[]).some(c=>c.id===body.dataset.structuredView)),c=d?.conditions?.find(c=>c.id===body.dataset.structuredView),editor=body.querySelector('.structured-expression-editor');if(!c||!editor)return;const active=document.activeElement,inside=editor.contains(active),id=active.closest('[data-node]')?.dataset.node,rule=active.closest('[data-rule]')?.dataset.rule,text=active.textContent;editor.replaceChildren(A.expression(c.expression,'condition'));if(inside){const root=(rule&&[...editor.querySelectorAll('[data-rule]')].find(e=>e.dataset.rule===rule))||(id&&[...editor.querySelectorAll('[data-node]')].find(e=>e.dataset.node===id)),available=root?.matches('button:not(:disabled)')?[root]:[...(root||editor).querySelectorAll('button:not(:disabled)')];(available.find(b=>b.textContent===text)||available[0])?.focus();}}
 // Shared presentation only: canonical references and existing commands remain authoritative.
 const overviewOpen=new Map(),keyFor=id=>S().id+':'+id;
 const readableEnabled=()=>!!S()?.step?.rune;
 function remember(details,key,initial){const slot=keyFor(key);details.open=overviewOpen.get(slot)??initial;details.addEventListener('toggle',()=>{if(details.isConnected){overviewOpen.set(slot,details.open);H.refreshLayout?.();}});}
 function typeInfo(type){const d=decl(type);return d?.kind==='enum'?(d.members.map(m=>m.name||'Unnamed value').join(' / ')||'Define values'):type==='boolean'?'Boolean':name(type);}
 function scan(e,visit,depth=0,budget={left:Infinity}){if(!e||depth>32||--budget.left<0)return;visit(e);for(const c of A.children(e)||[])scan(c,visit,depth+1,budget);}
 function declarations(){return [...['aliases','conditions','postconditions'].flatMap(group=>(R()[group]||[]).map(record=>({group,record}))),{group:'set',record:R().set},...(R().additions||[]).map(record=>({group:'additions',record})),...(R().localTypes||[]).flatMap(type=>(type.conditions||[]).map(record=>({group:'localCondition',record,type})))];}
 function ownerOf(e){return declarations().find(d=>d.record.expression?.nodeId===e.nodeId)||declarations().find(d=>{let found=false;scan(d.record.expression,x=>{if(x.nodeId===e.nodeId)found=true;});return found;});}
 function itemOwner(id){for(const e of A.roots()){let found;scan(e,x=>{if(['filter','extract'].includes(x.kind)&&x.itemId===id)found=x;});if(found)return found;}return null;}
 function valueName(e,seen=new Set(),depth=0){if(A.local()?.enabled()){const label=A.local().valueName(e);if(label)return label;}if(!e)return 'Missing value';if(depth>32)return 'Unresolved value';if(e.kind==='item'){if(seen.has(e.itemId))return 'Unresolved item';seen.add(e.itemId);return 'Item from '+valueName(itemOwner(e.itemId)?.source,seen,depth+1);}if(e.kind==='field'){const f=decl(A.type(e.value))?.fields?.find(f=>f.id===e.fieldId);return valueName(e.value,seen,depth+1)+' › '+(f?.name||'Missing field');}if(e.kind==='number'||e.kind==='int')return e.value||'Enter value';if(e.kind==='string')return e.value===''?'Empty text':'“'+e.value+'”';if(e.kind==='boolean')return e.value?'True':'False';if(e.kind==='empty')return 'No value';if(e.kind==='hole')return 'Choose a value';if(e.kind==='result')return R().output.name||'Function result';if(e.kind==='alias')return (R().aliases||[]).find(a=>a.id===e.aliasId)?.name||'Missing calculation';if(e.kind==='reference')return R().inputs.find(p=>p.id===e.inputId)?.name||'Missing input';if(e.kind==='member')return decl(e.enumId)?.members?.find(m=>m.id===e.memberId)?.name||'Missing defined value';if(e.kind==='self')return scope(e.nodeId)?.name||'This group';return operationLabel(e);}
 function valueInfo(value,seen=new Set()){
  if(!value)return {type:''};if(!value.kind)return value;const admitted=H.expressionType?.(value.nodeId);if(admitted)return {...admitted,min:admitted.min??(admitted.optional?0:1),max:admitted.max===-1?'*':admitted.max??1};
  if(value.kind==='alias'){if(seen.has(value.aliasId))return {type:''};seen.add(value.aliasId);return valueInfo((R().aliases||[]).find(a=>a.id===value.aliasId)?.expression,seen);}
  if(value.kind==='reference')return R().inputs.find(p=>p.id===value.inputId)||{type:''};
  if(value.kind==='item'){const key='item:'+value.itemId;if(seen.has(key))return {type:''};seen.add(key);return {...valueInfo(itemOwner(value.itemId)?.source,seen),min:1,max:1};}
  if(value.kind==='field')return decl(A.type(value.value))?.fields?.find(f=>f.id===value.fieldId)||{type:''};
  if(A.collections()?.enabled())return A.collections().info(value,seen);
  return {type:A.type(value),min:value.kind==='empty'?0:1,max:1};
 }
 function displayType(value){const p=valueInfo(value),t=p.type;if(!t||name(t)==='Unknown type')return 'Type incomplete';const many=p.max==='*'||p.max>1;const plural={number:'numbers',int:'whole numbers',string:'text values',boolean:'Boolean values'};return many?'List of '+(plural[t]||name(t)):name(t);}
 const operationNames={add:'Add values',subtract:'Subtract values',multiply:'Multiply values',divide:'Divide values',concat:'Join text',eq:'Compare values',ne:'Compare values',lt:'Compare values',le:'Compare values',gt:'Compare values',ge:'Compare values',and:'All conditions',or:'Any condition',not:'Not',exists:'Check for a value',absent:'Check for absence',if:'Choose an outcome',construct:'Build a result',filter:'Keep matching items',extract:'Transform each item',count:'Count items',sum:'Sum',onlyElement:'Select exactly one item',hole:'Build the result'};
 function operationLabel(e){if(e?.kind==='group')return 'Group by identifier';if(e?.kind==='switch')return 'Choose by input kind';return operationNames[e?.kind]||'Use a value';}
 function declarationName(d){return d.group==='set'?R().output.name||'Function result':d.group==='additions'?'Add items to '+(R().output.name||'result'):d.group==='localCondition'?(d.type.name+' · '+(d.record.name||'Input requirement')):d.record.name||(d.group==='aliases'?'Unnamed calculation':d.group==='conditions'?'Input requirement':'Result requirement');}
 function consumers(id){return declarations().map(d=>{let references=0;scan(d.record.expression,e=>{if(e.kind==='alias'&&e.aliasId===id)references++;});return {...d,references};}).filter(d=>d.references>0);}
 function sourceValues(e){const values=[],seen=new Set();scan(e,x=>{if(!['reference','alias','self','result'].includes(x.kind))return;const key=x.kind+':'+(x.inputId||x.aliasId||x.itemId||x.outputId||x.nodeId);if(!seen.has(key)){seen.add(key);values.push(x);}});return values;}
 function navigate(id){const owner=S().id;closeContext();requestAnimationFrame(()=>{if(S()?.id!==owner)return;const target=[...document.querySelectorAll('[data-declaration],[data-definition]')].find(e=>e.dataset.declaration===id||e.dataset.definition===id);if(!target){H.announce('This source is not on the current canvas.');return;}for(let p=target;p;p=p.parentElement)if(p.tagName==='DETAILS')p.open=true;target.tabIndex=-1;target.focus({preventScroll:true});target.scrollIntoView({block:'nearest',behavior:'instant'});H.announce('Source calculation selected.');});}
 function technical(body,e,port,occurrence){const info=port||valueInfo(e),owner=e&&ownerOf(e);const details=make('details','','technical-details');details.append(make('summary','Technical details'));if(e)details.append(make('p','Expression identity · '+e.nodeId,'muted'));if(port){details.append(make('p','Declaration identity · '+port.id,'muted'),make('p','Cardinality · '+port.min+'..'+port.max,'muted'));if(port.constraints&&Object.keys(port.constraints).length)details.append(make('pre',JSON.stringify(port.constraints,null,2)));if(occurrence){details.append(make('p',(occurrence.direction==='output'?'Output':'Input')+' identity · '+occurrence.root,'muted'));if(occurrence.fieldIds.length)details.append(make('p','Field path identities · '+occurrence.fieldIds.join(' › '),'muted'));}}if(e?.kind==='alias')details.append(make('p','Calculation identity · '+e.aliasId,'muted'));if(e?.kind==='item'){const loop=itemOwner(e.itemId);details.append(make('p','Item identity · '+e.itemId+'; operation identity · '+(loop?.nodeId||'missing'),'muted'));}if(e?.kind==='member')details.append(make('p','Type identity · '+e.enumId+'; member identity · '+e.memberId,'muted'));if(e?.kind==='field')details.append(make('p','Field identity · '+e.fieldId,'muted'));if(!port&&info.min!==undefined&&info.max!==undefined)details.append(make('p','Cardinality · '+info.min+'..'+info.max,'muted'));if(owner)details.append(make('p','Owning declaration identity · '+owner.record.id,'muted'));details.append(make('p','Type · '+(info.type||'Incomplete'),'muted'),make('p','Profile · '+(S().featureProfile||'native-number-addition/1'),'muted'));body.append(details);}
 function closeInspector(body){const actions=make('div','','dialog-actions');actions.append(button('Close',closeContext,'primary'));body.append(actions);}
 function summaryRow(body,label,content){const row=make('div','','summary-row');row.append(make('span',label,'summary-label'),typeof content==='string'?make('span',content):content);body.append(row);}
 function inspectPort(p,label=p.name,edit,occurrence){
  const result=p.id===R().output.id,field=!!occurrence?.fieldIds?.length||(R().localTypes||[]).some(d=>(d.fields||[]).some(f=>f.id===p.id)),role=field?'field':result?'result':'input';
  context(result?'Function result':field?'Field details':'Input details',body=>{
   body.dataset.sharedMode='inspect';const panel=make('div','','port-inspector');body.append(panel);
   if(result)panel.append(make('p','The name and type of value this function returns.','muted'));
   summaryRow(panel,'Name',label||'Unnamed '+role);summaryRow(panel,'Type',displayType(p));const meaning=H.businessDescription?.(result?'output':'input',p);if(meaning)panel.append(make('p',meaning,'source-description'));
   const status=[p.min===0?'Optional value':'',p.max==='*'||p.max>1?'Values: '+p.min+'..'+p.max:'',Object.keys(p.constraints||{}).length?'Value rules applied':''].filter(Boolean);
   if(status.length)panel.append(make('p',status.join(' · '),'port-settings-note'));
   technical(panel,null,p,occurrence);A.local()?.typeDetails(panel,p);
   const actions=make('div','','dialog-actions port-inspector-actions');actions.append(button('Close',closeContext,edit&&!locked()?'quiet':'primary'));
   if(edit&&!locked())actions.append(button('Edit '+role,edit,'primary'));panel.append(actions);
  });
 }
 function calculationSummary(body,aliasId){
   const alias=(R().aliases||[]).find(a=>a.id===aliasId);
   if(alias){const sources=sourceValues(alias.expression);if(sources.length){const list=make('div','','source-chips');for(const source of sources)list.append(inspectionChip(source));summaryRow(body,'Uses',list);}const preview=make('div','','definition-summary');preview.append(overviewExpression(alias.expression,'definition',0,{left:128},'','summary'));summaryRow(body,'Definition',preview);const used=consumers(alias.id),list=make('div','','consumer-links');for(const d of used){const b=button(declarationName(d),()=>navigate(d.record.id),'quiet');b.dataset.consumer=d.record.id;if(d.references>1)b.append(make('small',' · '+d.references+' references','reference-count'));list.append(b);}summaryRow(body,'Used by',used.length?list:'No uses yet');body.append(button('Go to calculation',()=>navigate(alias.id),'tile'));}
   else body.append(make('p','This calculation is missing. Choose another reference explicitly.','field-error'));

 }
 function inspectCalculation(aliasId){const a=(R().aliases||[]).find(a=>a.id===aliasId);if(!a)return;context(a.name||'Unnamed calculation',body=>{body.dataset.sharedMode='inspect';body.dataset.inspectedDeclaration=aliasId;summaryRow(body,'Type',displayType(a.expression));calculationSummary(body,aliasId);technical(body,a.expression);closeInspector(body);});}
 function inspectValue(e,label){if(A.local()?.inspectValue(e,label))return;const previous=document.getElementById('context-body').dataset.sharedMode==='edit'?overviewLive:null,selected=A.find(e.nodeId)||e;context(valueName(selected),body=>{body.dataset.sharedMode='inspect';body.dataset.inspectedNode=selected.nodeId;summaryRow(body,'Type',displayType(selected));
  if(selected.kind==='alias'){calculationSummary(body,selected.aliasId);  }else if(selected.kind==='item'){const loop=itemOwner(selected.itemId);body.append(make('p',loop?'One '+({number:'number',int:'whole number',string:'text value',boolean:'Boolean value'}[valueInfo(selected).type]||name(valueInfo(selected).type))+' from '+valueName(loop.source)+'.':'The source item binding is incomplete.','source-description'));if(loop)summaryRow(body,'Source',inspectionChip(loop.source));}
  else if(selected.kind==='reference')body.append(make('p','An input supplied when this function runs.','source-description'));
  else if(selected.kind==='field'){body.append(make('p','A field from '+valueName(selected.value)+'.','source-description'));summaryRow(body,'Source',inspectionChip(selected.value));}
  else if(selected.kind==='member')body.append(make('p','A defined value from '+name(selected.enumId)+'.','source-description'));
  else if(['number','int','string','boolean','empty'].includes(selected.kind))body.append(make('p','A fixed value built into this function.','source-description'));
  else if(selected.kind==='result')body.append(make('p','The declared function result. Actual values appear after native execution.','source-description'));
  technical(body,selected,selected.kind==='reference'?R().inputs.find(p=>p.id===selected.inputId):null);
  if(!locked()&&A.find(selected.nodeId))body.append(button(selected.kind==='alias'?'Replace this reference':'Choose another value',()=>H.chooseSource(selected.nodeId),'tile'));
  if(previous&&previous.owner===S().id)body.append(button('Back to operation',()=>{const current=previous.resolve();if(current)expressionOptions(current);},'quiet'));
  closeInspector(body);
 });}
 function inspectionChip(e,label){const b=button(label||valueName(e),()=>e.kind==='hole'?A.source(e.nodeId):inspectValue(e,label),'operand overview-chip');b.dataset.node=e.nodeId;if(e.kind==='reference')b.dataset.input=e.inputId;b.setAttribute('aria-label',(e.kind==='hole'?'Choose ':'Inspect ')+(label||valueName(e)));return b;}
 function expressionSlot(e){const owner=ownerOf(e);if(owner?.record.expression.nodeId===e.nodeId){const group=owner.group,id=owner.record.id;return ()=>group==='set'?R().set.expression:group==='localCondition'?decl(owner.type.id)?.conditions.find(x=>x.id===id)?.expression:(R()[group]||[]).find(x=>x.id===id)?.expression;}return ()=>A.find(e.nodeId);}
 let overviewLive=null;
 function liveExpression(e,resolve=expressionSlot(e)){const body=document.getElementById('context-body');body.dataset.overviewOwner=S().id;overviewLive={owner:S().id,resolve};const box=make('div','','overview-live-editor');box.tabIndex=0;box.append(H.editExpression(e));return box;}
 function refreshOverviewContext(){const body=document.getElementById('context-body');if(!readableEnabled()||!document.getElementById('context-editor')?.open||body.dataset.overviewOwner!==S().id||overviewLive?.owner!==S().id)return;const box=body.querySelector('.overview-live-editor'),e=overviewLive.resolve();if(!box)return;if(locked()){if(e)expressionOptions(e);else closeContext();return;}const active=document.activeElement,inside=box.contains(active),node=active.closest('[data-node]')?.dataset.node,rule=active.closest('[data-rule]')?.dataset.rule,text=active.textContent,aria=active.getAttribute('aria-label'),left=box.scrollLeft,top=box.scrollTop;box.replaceChildren(e?H.editExpression(e):make('p','This expression has changed. Close this editor and select its current value.','muted'));box.scrollLeft=left;box.scrollTop=top;if(inside){const root=(rule&&[...box.querySelectorAll('[data-rule]')].find(x=>x.dataset.rule===rule))||(node&&[...box.querySelectorAll('[data-node]')].find(x=>x.dataset.node===node)),items=root?.matches('button:not(:disabled)')?[root]:[...(root||box).querySelectorAll('button:not(:disabled)')];(items.find(x=>aria&&x.getAttribute('aria-label')===aria)||items.find(x=>x.textContent===text)||items[0]||box).focus({preventScroll:true});}}
 function expressionOptions(e){const resolve=expressionSlot(e),d=ownerOf(e),isRoot=d?.record.expression.nodeId===e.nodeId,heading=d&&isRoot?declarationName(d):operationLabel(e);context(heading,body=>{body.dataset.sharedMode=locked()?'inspect':'edit';body.dataset.editingNode=e.nodeId;summaryRow(body,'Operation',operationLabel(e));summaryRow(body,'Produces',displayType(e));const meaning=isRoot&&d?.group==='set'?H.businessDescription?.('function'):null;if(meaning)body.append(make('p',meaning,'source-description'));if(d?.group==='aliases'){const used=consumers(d.record.id);body.append(make('p','Changes apply wherever this calculation is used.','source-description'));if(used.length)summaryRow(body,'Used by',used.map(d=>declarationName(d)+(d.references>1?' ('+d.references+' references)':'')).join(', '));}
  if(locked()){body.append(overviewExpression(e,'definition',0,{left:128},'','summary'),make('p',S().readOnlyRevision?'Viewing a saved version. Choose Edit current draft to make changes.':'Approved revision. Choose Edit function to create a new draft.','muted'));technical(body,e);closeInspector(body);return;}
  if(isRoot&&['aliases','conditions','postconditions','set'].includes(d.group)){const port=d.group==='set'?R().output:d.record;field(body,d.group==='set'||d.group==='aliases'?'Result name':'Check name',port.name||'',v=>{if(port.name!==v)mutate(()=>{port.name=v;});});}
  body.append(liveExpression(e,resolve));
  const controls=make('div','','operation-actions');controls.append(button('Change operation',()=>{if(!locked())H.chooseOperation(e.nodeId);},'quiet'));if(d?.group==='aliases'&&isRoot&&H.isScalar()){controls.append(button('More calculation options',()=>{if(!locked())A.declarationEditor('aliases',d.record.id);},'quiet'));}controls.append(button('Remove operation',()=>{if(!locked())H.removeExpression(e.nodeId);},'danger'));if(d?.group==='additions'&&isRoot)controls.append(button('Remove this addition',()=>{if(locked()||!R().additions.some(a=>a.id===d.record.id))return;mutate(()=>{R().additions=R().additions.filter(a=>a.id!==d.record.id);});closeContext();},'danger'));body.append(controls);technical(body,e);body.append(make('p','Changes save as you edit. '+H.undoHint,'editor-save-hint'));done(body);
 });}
 function overviewExpression(e,label='value',depth=0,budget={left:256},parentKind='',mode='inspect'){
  const projection = typeof mode === 'object';
  if (!e || depth > (projection ? 128 : 32) || budget.left <= 0) return make('span','See Detailed logic','muted');
  if (projection && e.kind === 'alias' && mode.inline.has(e.aliasId) && !mode.trail.has(e.aliasId)) {
   const trail = new Set(mode.trail); trail.add(e.aliasId);
   return overviewExpression(mode.aliases.get(e.aliasId).expression,label,0,budget,parentKind,{...mode,trail});
  }
  if (projection && e.kind === 'hole' && !locked()) return H.editExpression(e,label);
  if (A.local()?.enabled()) { const local = A.local().overview(e,label,depth,budget,mode); if(local)return projection && e.kind==='switch'?foldBranches(local,e.nodeId):local; }
  budget.left--;
  const part=(c,l)=>overviewExpression(c,l,depth+1,budget,e.kind,mode),plain=projection||mode==='summary';let el;
  const words={eq:'equals',ne:'does not equal',lt:'is below',le:'is at most',gt:'is above',ge:'is at least',add:'+',subtract:'−',multiply:'×',divide:'÷',concat:'join'};
  if(words[e.kind]){el=make('span','','overview-expression');el.append(part(e.left,'left value'),make('span',words[e.kind],'overview-operator'),part(e.right,'right value'));if(words[parentKind]||parentKind==='not'){el.prepend(make('span','(','expression-bracket'));el.append(make('span',')','expression-bracket'));el.classList.add('explicit-group');}}
  else if(projection && ['and','or'].includes(e.kind)) {
   el=make('span','','overview-expression');
   el.append('(',part(e.left,'condition'),make('span',e.kind==='and'?'and':'or','overview-operator'),part(e.right,'condition'),')');
  }
  else if(['and','or'].includes(e.kind)){el=make('div','','overview-group');el.setAttribute('role','group');el.setAttribute('aria-label',e.kind==='and'?'All conditions':'Any condition');el.append(make('strong',e.kind==='and'?'All conditions':'Any condition','overview-group-title'),make('span','('),part(e.left,'condition'),make('span',e.kind==='and'?'AND':'OR','overview-conjunction'),part(e.right,'condition'),make('span',')'));}
  else if(['not','exists','absent'].includes(e.kind)){el=make('span','','overview-expression');el.append(make('span',{not:'Not',exists:'Has a value',absent:'Is absent'}[e.kind],'overview-operator'),part(e.value,'value'));}
  else if(e.kind==='if'){el=make('div','','overview-decision');el.setAttribute('role','group');el.setAttribute('aria-label','Ordered decision');for(const [i,r]of e.rules.entries()){const row=make('div','','overview-rule');row.dataset.rule=r.id;const when=make('div','','overview-when'),then=make('div','','overview-then');when.append(make('strong',i?'Otherwise if':'When','branch-label'),part(r.when,'condition'));if(['reference','alias','result'].includes(r.when.kind)&&A.type(r.when)==='boolean')when.append(make('small','is true','predicate-truth'));then.append(make('strong','Then','branch-label'),part(r.then,'result'));row.append(when,then);el.append(row);}const fallback=make('div','','overview-fallback');fallback.append(make('strong','Otherwise','branch-label'),part(e.otherwise,'fallback result'));el.append(fallback);}
  else if(e.kind==='construct'){el=make('div','','overview-construction');const d=decl(A.local()?.enabled()?A.local().base(e.typeId):e.typeId);for(const binding of e.fields){const f=d?.fields?.find(f=>f.id===binding.fieldId),row=make('div','','overview-assignment');row.dataset.field=binding.fieldId;row.append(make('span',f?.name||'Missing field','overview-field-name'),make('span','=','assignment-equals'),part(binding.expression,f?.name||'field'));el.append(row);}if(!e.fields.length)el.append(make('span','Choose result fields','muted'));}
  else if(projection && e.kind==='filter'){
   el=make('div','','list-overview');
   const source=make('div','','list-source');source.append(make('span','From','summary-label'),part(e.source,'source list'));
   const guard=make('div');guard.append(smallHeading('When'),part(e.predicate,'condition'));
   el.append(source,blockRow(guard,'Keep this item','block-terminal'));
  }
  else if(e.kind==='group'){
   el=make('div','','list-overview');
   for(const [text,child] of [['Group items from',e.source],['By',e.key],['For each group',e.expression]]){
    const row=make('div','','list-source');row.append(make('span',text,'summary-label'),part(child,text));el.append(row);
   }
  }
  else if(projection && e.kind==='field'){
   const sourceType=A.type(e.value),type=decl(A.local()?.enabled()?A.local().base(sourceType):sourceType);
   const field=type?.fields?.find(f=>f.id===e.fieldId);
   el=make('span','','overview-expression');
   el.append(part(e.value,'source'),make('span','›','overview-operator'),make('span',field?.name||'Missing field','operand overview-chip'));
  }
  else if(['filter','extract','sum','count','onlyElement'].includes(e.kind)){el=make('div','','list-overview');const source=make('div','','list-source');source.append(make('span',e.kind==='sum'?'Sum of':e.kind==='count'?'Count items in':e.kind==='onlyElement'?'One item from':e.kind==='extract'?'For each item in':'From','summary-label'),part(e.source||e.value,'source list'));el.append(source);if(['filter','extract'].includes(e.kind)){const scope=make('div','','item-overview');scope.append(make('span',e.kind==='filter'?'Keep each item where':'Calculate for this item','summary-label'),part(e.predicate||e.expression,e.kind==='filter'?'condition':'item result'));el.append(scope);}}
  else if(e.kind==='hole'&&label==='condition'&&!plain)el=A.conditionTemplate(e);
  else if(!['reference','alias','result','self','item','field','member','number','int','string','boolean','date','time','dateTime','zonedDateTime','empty','hole'].includes(e.kind)){
   el=make('details');el.append(make('summary',e.kind||'Saved expression'),make('pre',JSON.stringify(e,null,2),'raw-expression'));
  }
  else{let text=valueName(e);if(e.kind==='item'){
   const binding=A.collections()?.enabled()&&A.collections().scopes(e.nodeId).find(s=>s.itemId===e.itemId);
   text=A.local()?.valueName(e)||(binding?.groupBinding?'Items in this group':'This item');
  }if(e.kind==='hole')text='＋ Choose '+(label==='condition'?'condition':'value');el=plain?make('span',text,'operand overview-chip'):inspectionChip(e,text);if(e.kind==='hole')el.classList.add('hole');}
  if(projection && e.kind==='if')foldBranches(el,e.nodeId);
  el.dataset.node=e.nodeId;if(e.kind==='reference')el.dataset.input=e.inputId;
  if(projection && e.kind==='alias')markInputs(el,mode.dependencies.get(e.aliasId)||[]);for(const f of S().findings||[])if(f.ownerId===e.nodeId){el.classList.add('invalid-expression');el.title=f.message;}return el;
 }
 let canvasEditOwner = '', editDeclaration = null;
 function canvasOwner() {
  const key = S().id + '/' + (S().readOnlyRevision || 'draft');
  if (canvasEditOwner !== key) { canvasEditOwner = key; editDeclaration = null; }
 }
 function canvasEditing() { canvasOwner(); return !locked() && editDeclaration !== null; }
 function editCanvas(id) {
  if (locked()) return;
  canvasOwner();
  const amount = zeroFloor(R().set.expression)?.value;
  const mainPart = amount?.kind === 'alias' && R().aliases?.some(a => a.id === amount.aliasId) ? amount.aliasId : R().set.id;
  editDeclaration = id || (editDeclaration === null ? mainPart : null);
  H.render();
  const focus = editDeclaration === null ? 'edit-calculation' : 'function-edit-part';
  document.getElementById(focus)?.focus();
 }
 function renderBlockEditor() {
  const panel = document.getElementById('function-block-editor'), control = document.getElementById('edit-calculation');
  const editing = canvasEditing(); panel.hidden = !editing; panel.replaceChildren();
  panel.classList.remove('single-result-editor');
  control.setAttribute('aria-expanded', String(editing)); control.textContent = editing ? 'Done' : 'Edit';
  if (!editing) return;
  const parts = declarations();
  panel.classList.toggle('single-result-editor',parts.length===1);
  const selected = parts.find(d => d.record.id === editDeclaration) || parts.find(d => d.group === 'set');
  editDeclaration = selected.record.id;
  const label = make('label', 'Edit expression', 'block-edit-label'), select = make('select');
  label.htmlFor = select.id = 'function-edit-part';
  for (const [group, name] of [['set','Result'], ['conditions','Input requirements'], ['aliases','Named calculations and input references'], ['additions','Result additions'], ['postconditions','Result requirements'], ['localCondition','Type requirements']]) {
   const options = make('optgroup'); options.label = name;
   for (const d of parts.filter(d => d.group === group)) {
    const option = make('option', declarationName(d)); option.value = d.record.id;
    option.selected = option.value === editDeclaration; options.append(option);
   }
   if (options.childElementCount) select.append(options);
  }
  select.addEventListener('change', () => editCanvas(select.value));
  const toolbar = make('div', '', 'block-edit-toolbar'), value = make('div', '', 'canvas-live-editor');
  const e = selected.record.expression; value.dataset.declaration = selected.record.id;
  toolbar.append(label, select);
  toolbar.append(button('Expression options', () => expressionOptions(e), 'quiet'));
  value.append(H.editExpression(e)); panel.append(toolbar, value);
  if (A.collections()?.enabled()) A.collections().additionControl(panel);
 }
 function operationCard(d,number,root=false){
  canvasOwner();const e=d.record.expression,label=d.group==='localCondition'?declarationName(d):d.group==='conditions'?'Check inputs':d.group==='postconditions'?'Check result':d.group==='additions'?'Add items to result':operationLabel(e),card=root?document.getElementById('function-card'):make('article','','calculation-card overview-section'),anchor=root?document.getElementById('expression'):null,help=root?document.getElementById('empty-function-help'):null;
  card.replaceChildren();card.classList.add('overview-section');card.dataset.declaration=d.record.id;card.tabIndex=-1;
  const head=make('div','','overview-heading');head.append(make('span',String(number),'section-number'),make('h3',label));if(!root&&!locked())head.append(button('Edit',()=>editCanvas(d.record.id),'operation-edit'));card.append(head);
  if(d.group==='conditions')card.append(make('p','Required for execution. Failure stops the run.','section-caption'));if(d.group==='postconditions')card.append(make('p','Required of the actual result.','section-caption'));
  const content=anchor||make('div','','operation-content');content.classList.add('operation-content');content.replaceChildren(overviewExpression(e,'value',0,{left:Infinity},'','summary'));card.append(content);if(help)card.append(help);return card;
 }

 function constructorOptions(e){expressionOptions(e);}
 function checkHelp(){context('Input requirements',body=>{body.append(make('p','These requirements must pass for execution to succeed. A failure is an error; it never selects Otherwise.','muted'));for(const c of R().conditions||[])body.append(button(c.name||'Input requirement',()=>expressionOptions(c.expression),'tile'));for(const d of R().localTypes||[])if(d.conditions?.length)body.append(button(d.name+' · '+d.conditions.length+' group requirements',()=>editType(d.id),'tile'));closeInspector(body);});}
 function amountExpression(e){
  const aliases=R().aliases||[],a=aliases.find(a=>a.id===e?.aliasId);
  return e?.kind==='alias'&&a?a.expression:e;
 }
 function zeroFloor(e){
  const single=x=>x?.kind==='if'&&x.rules.length===1?x.rules[0]:null;
  const isZero=x=>['number','int'].includes(x?.kind)&&/^[-+]?0+(?:\.0+)?$/.test(String(x.value));
  const rule=single(e);
  if(!rule)return null;
  const optional=rule.when.kind==='exists'&&e.otherwise.kind==='empty';
  const floor=optional?rule.then:e,check=single(floor);
  if(check?.when.kind!=='lt'||!isZero(check.when.right)||!isZero(check.then))return null;
  const value=check.when.left;
  const same=x=>!!x&&(value.kind==='alias'&&x.kind==='alias'&&value.aliasId===x.aliasId
   ||value.kind==='reference'&&x.kind==='reference'&&value.inputId===x.inputId);
  if(!same(floor.otherwise)||optional&&!same(rule.when.value))return null;
  return {value,optional};
 }
 function creditSupportFormula(rune){
  if(rune.output.name!=='Credit Support Amount'||rune.output.type!=='number'
   ||rune.output.min!==0||rune.output.max!==1||Object.keys(rune.output.constraints||{}).length
   ||rune.inputs.length!==8||rune.conditions?.length!==2||rune.postconditions?.length
   ||rune.additions?.length||rune.localTypes?.length)return false;
  // Verify the parties, checks and arithmetic before describing the two branches as a single formula.
  // References are resolved by identity; the wording can be reused across saved copies of this logic.
  const ports=new Map(rune.inputs.map(p=>[p.id,p.name]));
  const aliases=new Map((rune.aliases||[]).map(a=>[a.id,a.expression]));
  const ref=name=>['reference',name],number=value=>['number',value],str=value=>['string',value];
  const both=(a,b)=>['and',a,b],either=(a,b)=>['or',a,b],has=a=>['exists',a];
  const choose=(rules,otherwise)=>['if',rules,otherwise];
  function shape(e,budget={left:512}){
   if(!e||--budget.left<0)return null;
   const part=x=>shape(x,budget);
   if(e.kind==='reference')return ref(ports.get(e.inputId));
   if(e.kind==='alias')return part(aliases.get(e.aliasId));
   if(e.kind==='if')return choose(e.rules.map(r=>[part(r.when),part(r.then)]),part(e.otherwise));
   if(e.left&&e.right)return [e.kind,part(e.left),part(e.right)];
   if(['exists','absent','not'].includes(e.kind))return [e.kind,part(e.value)];
   return [e.kind,e.kind==='empty'?e.type:e.value];
  }
  const byName=new Map(rune.inputs.map(p=>[p.name,p]));
  const strings=['Transferee','Transferor'];
  const numbers=['Party A','Party B'].flatMap(p=>['Exposure','Independent Amount total','Threshold'].map(term=>p+' '+term));
  if(![...strings,...numbers].every(name=>{
   const p=byName.get(name),role=strings.includes(name);
   return p?.type===(role?'string':'number')&&p.min===(role?0:1)&&p.max===1&&!Object.keys(p.constraints||{}).length;
  }))return false;
  const transferee=ref('Transferee'),transferor=ref('Transferor');
  const absent=both(['absent',transferee],['absent',transferor]),present=both(has(transferee),has(transferor));
  const role=(receiver,payer)=>choose([[present,both(['eq',transferee,str(receiver)],['eq',transferor,str(payer)])]],['boolean',false]);
  const aRole=role('Party A','Party B'),bRole=role('Party B','Party A');
  const zero=number('0'),empty=['empty','number'];
  const positive=p=>['gt',ref(p+' Exposure'),zero];
  const aPositive=positive('Party A'),bPositive=positive('Party B');
  const matches=(roles,receiver,payer)=>both(roles,both(receiver,['not',payer]));
  const checks=[
   either(absent,either(aRole,bRole)),
   either(both(absent,['not',either(aPositive,bPositive)]),either(matches(aRole,aPositive,bPositive),matches(bRole,bPositive,aPositive)))
  ];
  const amount=(receiver,payer)=>['subtract',['subtract',['add',ref(receiver+' Exposure'),ref(payer+' Independent Amount total')],ref(receiver+' Independent Amount total')],ref(payer+' Threshold')];
  const beforeFloor=choose([[aRole,amount('Party A','Party B')],[bRole,amount('Party B','Party A')]],empty);
  const result=choose([[has(beforeFloor),choose([[['lt',beforeFloor,zero],zero]],beforeFloor)]],empty);
  const same=(e,expected)=>JSON.stringify(shape(e))===JSON.stringify(expected);
  return rune.conditions.every((c,i)=>same(c.expression,checks[i]))&&same(rune.set.expression,result);
 }
 // Build the display from reachable declarations. A shared calculation is described once.
 function blockProjection(roots, aliases) {
  const counts = new Map(), dependencies = new Map(), pending = new Set(), nested = new Set(), order = [];
  function inputsOf(expression, insideAlias = false) {
   const inputs = new Set();
   scan(expression, node => {
    if (node.kind === 'reference') inputs.add(node.inputId);
    if (node.kind !== 'alias' || !aliases.has(node.aliasId)) return;
    const id = node.aliasId;
    if (insideAlias) nested.add(id);
    counts.set(id, (counts.get(id) || 0) + 1);
    if (pending.has(id)) return;
    if (!dependencies.has(id)) {
     pending.add(id);
     dependencies.set(id, inputsOf(aliases.get(id).expression, true));
     pending.delete(id);
     order.push(id);
    }
    for (const input of dependencies.get(id)) inputs.add(input);
   });
   return inputs;
  }
  const used = new Set();
  for (const root of roots) for (const id of inputsOf(root)) used.add(id);
  // Count expanded operands bottom-up, including aliases that forward to other aliases.
  // Keeping a shared or long subexpression named avoids duplicating a whole dependency tree.
  const named = [], sizes = new Map();
  for (const id of order) {
   let size = 0;
   scan(aliases.get(id).expression, node => { size += node.kind === 'alias' ? sizes.get(node.aliasId) || 1 : 1; });
   const keepName = size > 1 && (counts.get(id) > 1 || nested.has(id) && size > 16);
   if (keepName) named.push(id);
   sizes.set(id, keepName ? 1 : size);
  }
  return {aliases, dependencies, named, inline: new Set(order.filter(id => !named.includes(id))), used, trail: new Set()};
 }
 function markInputs(element, ids) {
  element.dataset.blockInputs = [...ids].join(' ');
  return element;
 }
 function blockRow(condition, outcome, className = '') {
  const row = make('div', '', 'block-row ' + className);
  const left = make('div', '', 'block-condition'), right = make('div', '', 'block-outcome');
  left.append(condition); right.append(outcome); row.append(left, right);
  return row;
 }
 function smallHeading(text) { return make('h4', text, 'block-label'); }
 function foldBranches(view, id) {
  const rows = [...view.querySelectorAll(':scope > .overview-rule')];
  if (rows.length <= 8) return view;
  const more = make('details', '', 'block-more-branches');
  more.append(make('summary', (rows.length - 6) + ' more branches'));
  rows[6].before(more); more.append(...rows.slice(6));
  remember(more, 'branches/' + (S().readOnlyRevision || 'draft') + '/' + id, false);
  return view;
 }
 function blockFloor(optional) {
  const floor = make('div', '', 'block-floor');
  floor.append(smallHeading('Zero floor'),
   blockRow('Amount is negative', 'Return 0'),
   blockRow('Amount is zero or positive', 'Return the calculated amount'));
  if (optional) floor.append(blockRow('Amount is absent', 'Return no amount'));
  return floor;
 }
 function columnLabels() { return blockRow('When', 'Formula or outcome', 'block-column-labels'); }
 function writeCreditSupport(body, model, beforeFloor) {
  // The recogniser verifies the full guards and both arithmetic expressions before this fold.
  const ports = new Map(R().inputs.map(p => [p.name, p.id]));
  const mark = (label, names, cls = '') => markInputs(make('span', label, cls), names.map(name => ports.get(name)));
  const exposures = ['Party A Exposure', 'Party B Exposure'], roles = ['Transferee', 'Transferor'];
  const requirement = make('div');
  const assignment = make('p', '', 'block-note');
  assignment.append('That party is the ', mark('Transferee', [roles[0]]), ' and the other is the ', mark('Transferor', [roles[1]]), '.');
  requirement.append(mark('Exactly one Exposure is positive', exposures, 'block-strong'), assignment);
  const formula = make('div');
  formula.append(smallHeading('Amount before floor'));
  for (const [sign, role, field] of [['', roles[0], 'Exposure'], ['+', roles[1], 'Independent Amount total'], ['−', roles[0], 'Independent Amount total'], ['−', roles[1], 'Threshold']]) {
   const term = make('div', '', 'block-term');
   term.append(make('span', sign, 'block-sign'), mark(role + '’s ' + field, [role, 'Party A ' + field, 'Party B ' + field], 'block-operand'));
   formula.append(term);
  }
  const cases = make('details', '', 'block-party-formulas');
  const toggle = make('summary', 'Formula by party');
  toggle.id = 'function-formula-toggle'; cases.append(toggle);
  remember(cases, 'party-formulas/' + (S().readOnlyRevision || 'draft'), false);
  for (const [i, rule] of beforeFloor.rules.entries()) {
   const pair = i === 0 ? ['Party A', 'Party B'] : ['Party B', 'Party A'];
   const condition = make('div');
   condition.append(mark(pair[0] + ' is Transferee', ['Transferee'], 'block-strong'), make('p', pair[1] + ' is Transferor.', 'block-note'));
   cases.append(blockRow(condition, overviewExpression(rule.then, 'amount', 0, {left:256}, '', model), 'block-case'));
  }
  if (!locked()) {
   const part = ownerOf(beforeFloor);
   if (part) cases.append(button('Edit party formulas', () => editCanvas(part.record.id), 'quiet block-edit-formulas'));
  }
  const absent = make('span');
  absent.append(mark('Neither Exposure is positive', exposures), ' and ', mark('both roles are absent', roles));
  const invalid = make('span');
  invalid.append(mark('Both Exposures are positive', exposures), ' or ', mark('the roles are inconsistent', [...exposures, ...roles]));
  body.append(columnLabels(), blockRow(requirement, formula, 'block-main-rule'), cases, blockFloor(false),
   blockRow(absent, 'Return no amount', 'block-terminal'), blockRow(invalid, 'Stop the run', 'block-terminal block-stop'));
 }
 function inputsWithType(id) {
  function contains(type, seen = new Set()) {
   if (type === id) return true;
   const d = decl(type);
   if (!d || seen.has(type)) return false;
   seen.add(type);
   return [d.type, ...(d.fields || []).map(f => f.type), ...(d.alternatives || []).map(a => a.type)].some(t => t && contains(t, seen));
  }
  return R().inputs.filter(p => contains(p.type)).map(p => p.id);
 }
 // Only follow an alias when its declaration is available and may be expanded here.
 function resolveBlockAlias(expression, aliases, inline) {
  const seen = new Set();
  while (expression?.kind === 'alias' && !seen.has(expression.aliasId) &&
         aliases.has(expression.aliasId) && (!inline || inline.has(expression.aliasId))) {
   seen.add(expression.aliasId);
   expression = aliases.get(expression.aliasId).expression;
  }
  return expression;
 }
 function reviewRecord(rune, aliases) {
  if (S().findings?.length || rune.output.max !== 1 || rune.additions?.length) return null;
  const result = resolveBlockAlias(rune.set.expression, aliases);
  if (result?.kind !== 'construct' || !result.fields?.length) return null;
  const base = type => A.local()?.enabled() ? A.local().base(type) : type;
  const type = decl(base(rune.output.type));
  if (type?.kind !== 'record' || type.id !== base(result.typeId)) return null;
  const fields = new Map(type.fields.map(f => [f.id, f]));
  const inputs = new Map(rune.inputs.map(p => [p.id, p]));
  const sources = new Map(), calculations = [];
  for (const {fieldId, expression} of result.fields) {
   const field = fields.get(fieldId);
   if (!field || !expression) return null;
   fields.delete(fieldId);
   const value = resolveBlockAlias(expression, aliases);
   const input = value?.kind === 'reference' && inputs.get(value.inputId);
   if (input) sources.set(fieldId, input);
   else calculations.push({field, expression, floor: zeroFloor(expression)});
  }
  if (!sources.size && !calculations.some(c => c.floor)) return null;
  return {sources, calculations};
 }
 function reviewFormula(expression, model, view) {
  const root = resolveBlockAlias(expression, model.aliases, model.inline);
  if (!['add', 'subtract'].includes(root?.kind)) return view(expression, 'value');
  // Walk only the left side. A grouped right operand keeps its saved parentheses.
  const terms = [];
  let left = root;
  while (left?.kind === 'add' || left?.kind === 'subtract') {
   terms.push({sign: left.kind === 'add' ? '+' : '−', value: left.right, parent: left.kind});
   left = left.left;
  }
  terms.push({sign: '', value: left, parent: root.kind});
  const formula = make('div', '', 'block-formula');
  for (const {sign, value, parent} of terms.reverse()) {
   const term = make('div', '', 'block-term');
   term.append(make('span', sign, 'block-sign'), view(value, 'amount', parent));
   formula.append(term);
  }
  return formula;
 }
 // Read the saved expression tree in its original scopes. Names introduced for a nested
 // expression are local descriptions only and never enter the Rune definition.
 // The saved definition owns names. Expression nodes refer to these declarations by ID.
 function readingDeclarations(rune) {
  const byId = new Map();
  const add = (role, port, owner) => byId.set(port.id, {role,port,owner});
  for (const p of rune.inputs) add('Input',p);
  add('Output',rune.output);
  for (const a of rune.aliases || []) add('Named calculation',a);
  for (const type of rune.localTypes || []) {
   for (const f of type.fields || []) add('Record field',f,type);
  }
  return byId;
 }

 let readingTip=null, tipTrigger=null, tipTimer, pointerInsideTip=false;
 function hideReadingTip() {
  clearTimeout(tipTimer);
  tipTrigger?.removeAttribute('aria-describedby');
  readingTip?.remove(); readingTip=null; tipTrigger=null; pointerInsideTip=false;
 }
 function positionReadingTip() {
  if (!readingTip) return;
  if (!tipTrigger.isConnected || !tipTrigger.getClientRects().length) return hideReadingTip();
  const anchor=tipTrigger.getBoundingClientRect(), box=readingTip.getBoundingClientRect();
  const x=Math.max(8,Math.min(anchor.left,window.innerWidth-box.width-8));
  const y=anchor.bottom+box.height+10<window.innerHeight ? anchor.bottom+4 : anchor.top-box.height-4;
  readingTip.style.left=x+'px';
  readingTip.style.top=Math.max(8,Math.min(y,window.innerHeight-box.height-8))+'px';
 }
 function dismissReadingTip() {
  clearTimeout(tipTimer);
  tipTimer=setTimeout(()=>{
   if (readingTip && !pointerInsideTip && !tipTrigger.matches(':hover,:focus')) hideReadingTip();
  },120);
 }
 function showReadingTip(trigger,describe) {
  clearTimeout(tipTimer);
  if (tipTrigger===trigger || document.getElementById('context-editor').open) return;
  hideReadingTip();
  const info=describe();
  tipTrigger=trigger; readingTip=make('div','','reading-variable-tip');
  readingTip.id='reading-variable-tip'; readingTip.setAttribute('role','tooltip');
  readingTip.append(make('strong',info.name),make('span',info.meaning),make('span','From '+info.source));
  document.body.append(readingTip); trigger.setAttribute('aria-describedby',readingTip.id);
  positionReadingTip();
 }
 // The preview can stay open under the pointer while the variable beneath it still receives a click.
 document.addEventListener('pointermove',event=>{
  if(!readingTip || event.pointerType==='touch') return;
  const rect=readingTip.getBoundingClientRect(), previous=pointerInsideTip;
  pointerInsideTip=event.clientX>=rect.left && event.clientX<=rect.right &&
   event.clientY>=rect.top && event.clientY<=rect.bottom;
  if(previous && !pointerInsideTip) dismissReadingTip();
 });
 window.addEventListener('resize',positionReadingTip);
 document.addEventListener('scroll',positionReadingTip,true);
 document.addEventListener('keydown',event=>{if(event.key==='Escape' && readingTip) hideReadingTip();});
 document.addEventListener('pointerdown',event=>{
  if(readingTip && !readingTip.contains(event.target) && !tipTrigger.contains(event.target)) hideReadingTip();
 });
 function renameReadingVariable(entry) {
  const subject=S(), original=entry.port.name;
  context('Rename '+original,body=>{
   const form=make('form','','reading-rename');
   const input=field(form,'Name in this function',original,()=>{});
   input.required=true; input.maxLength=120;
   const error=make('p','','muted'); error.setAttribute('role','alert');
   const save=make('button','Save name','primary'); save.type='submit';
   form.append(make('p','This name applies to every use of this variable in the current function draft.','muted'),error,save);
   form.addEventListener('submit',event=>{
    event.preventDefault();
    if (subject!==S() || S().readOnlyRevision || !form.isConnected) return;
    const current=readingDeclarations(R()).get(entry.port.id);
    if (!current || current.port!==entry.port || current.port.name!==original) {
     error.textContent='This variable has changed. Reopen it to use its current name.';return;
    }
    const value=input.value.trim();
    if (!value) {error.textContent='Enter a name.';input.focus();return;}
    if (value!==original) {
     mutate(()=>{current.port.name=value;});
     H.announce('Renamed '+original+' to '+value+'. '+H.undoHint);
    }
    closeContext();
   });
   form.append(button('Cancel',closeContext,'quiet'));body.append(form);
  });
 }
 async function renameReadingDeclaration(id,role) {
  try {
   if(!await H.openCurrentDraft()) return;
   const entry=readingDeclarations(R()).get(id);
   if(entry&&entry.role===role) renameReadingVariable(entry);
   else H.notice('This variable is no longer in the current draft. Select a variable in the current function.');
  } catch(error){H.notice(error.message);}
 }
 function inspectReadingVariable(info) {
  hideReadingTip();
  context(info.name,body=>{
   summaryRow(body,'Meaning',info.meaning);summaryRow(body,'Source',info.source);
   if(info.formula) {
    const section=make('div','','definition-summary');
    section.append(overviewExpression(info.formula,'definition',0,{left:256},'','summary'));
    summaryRow(body,'Definition',section);
   }
   if(info.fields?.length){
    const section=make('div','','reading-source-fields');
    for(const port of info.fields){
     section.append(button(port.name,()=>inspectReadingVariable(port),'quiet'));
    }
    summaryRow(body,'Source fields',section);
   }
   if(info.id) body.append(button('Rename in current draft',()=>renameReadingDeclaration(info.id,info.role),'quiet'));
   closeInspector(body);
  });
 }
 function variableControl(text,key,describe) {
  const trigger=button(text,()=>inspectReadingVariable(describe()),'reading-value reading-variable');
  trigger.dataset.variable=key;trigger.setAttribute('aria-haspopup','dialog');
  trigger.addEventListener('pointerenter',e=>{if(e.pointerType!=='touch')showReadingTip(trigger,describe);});
  trigger.addEventListener('focus',()=>showReadingTip(trigger,describe));
  trigger.addEventListener('blur',dismissReadingTip);trigger.addEventListener('pointerleave',dismissReadingTip);
  return trigger;
 }


 function writeReading(body, rune, aliases, sources, detailed=false) {
  body.replaceChildren();
  body.dataset.presentation = 'business-logic';
  const output = rune.output.name || 'Result';
  const reading=!detailed && window.FrielFormulaReading.read(rune,H.readingSources?.());
  const itemSources=new Map((reading?.items||[]).map(item=>[item.id,item.inputId]));
  const used = new Set(), emitted = new Set(), aliasInputs = new Map();
  const names = new Set([output, ...rune.inputs.map(p => p.name), ...[...aliases.values()].map(a => a.name)]);
  const fields = new Map();
  for (const type of rune.localTypes || []) {
   for (const f of type.fields || []) fields.set(f.id, f.name || 'Unnamed field');
   for (const a of type.alternatives || []) fields.set(a.id, a.name || A.labels[a.type]);
  }
  const operators = {add:'+', subtract:'−', multiply:'×', divide:'÷', concat:'joined with',
   eq:'equals', ne:'does not equal', lt:'is below', le:'is at most', gt:'is above', ge:'is at least',
   and:'AND', or:'OR'};
  const power = {or:1, and:2, eq:3, ne:3, lt:3, le:3, gt:3, ge:3, concat:4, add:4, subtract:4, multiply:5, divide:5};
  function unique(label) {
   let name = label, index = 2;
   while (names.has(name)) name = label + ' ' + index++;
   names.add(name); return name;
  }
  function group(parent, cls = 'reading-indent') {
   const box = make('div', '', cls); parent.append(box); return box;
  }
  function line(parent, keyword, ...content) {
   const row = make('div', '', 'reading-line');
   if (keyword) row.append(make('strong', keyword, 'reading-keyword'), ' ');
   row.append(...content); parent.append(row); return row;
  }
  function fragment(...parts) {
   const f = document.createDocumentFragment(); f.append(...parts); return f;
  }
  function inputsOf(e, pending = new Set()) {
   const ids = new Set();
   scan(e, n => {
    if (n.kind === 'reference') ids.add(n.inputId);
    if (n.kind==='item' && itemSources.get(n.itemId)) ids.add(itemSources.get(n.itemId));
    if (n.kind !== 'alias' || !aliases.has(n.aliasId) || pending.has(n.aliasId)) return;
    if (!aliasInputs.has(n.aliasId)) {
     pending.add(n.aliasId);
     aliasInputs.set(n.aliasId, inputsOf(aliases.get(n.aliasId).expression, pending));
     pending.delete(n.aliasId);
    }
    for (const id of aliasInputs.get(n.aliasId)) ids.add(id);
   });
   return ids;
  }
  const declarationsById=readingDeclarations(rune), bindings=new Map();
  function sourceOf(expr) {
   if (!expr) return '';
   if (expr.kind==='item') return bindings.get(expr.itemId)?.source || valueName(expr);
   if (expr.kind==='field') return sourceOf(expr.value)+' › '+(fields.get(expr.fieldId)||'Unnamed field');
   if (expr.kind==='alias' && aliases.has(expr.aliasId) && inputPath(aliases.get(expr.aliasId).expression))
    return sourceOf(aliases.get(expr.aliasId).expression);
   if (expr.kind==='reference') {
    const p=declarationsById.get(expr.inputId)?.port;
    if (!p) return valueName(expr);
    const connected=H.inputSource(p);
    return connected ? p.name+' · '+connected : p.name;
   }
   return valueName(expr);
  }
  function expressionSource(expr) {
   if (!expr) return '';
   if (['reference','item','field','alias','result'].includes(expr.kind)) return sourceOf(expr);
   const deps=sourceValues(expr).map(value=>sourceOf(value));
   return deps.length ? [...new Set(deps)].join(', ') : valueName(expr);
  }
  function information(id, text, occurrence, assignment) {
   const entry=declarationsById.get(id);
   if(!entry) return bindings.get(id);
   const {port,role,owner}=entry, type=displayType(port.expression||port);
   const info={name:text,id,role};
   if(role==='Input') {
    info.meaning=port.description || H.businessDescription?.('input',port) || type+' supplied to this function.';
    info.source=H.inputSource(port) || 'the function input “'+port.name+'”';
   } else if(role==='Named calculation') {
    const path=inputPath(port.expression);
    info.meaning=port.description || (path ? 'The value supplied as '+path+'.' : type+' calculated in this function.');
    info.source=expressionSource(port.expression);
    info.formula=port.expression;
   } else if(role==='Record field') {
    info.meaning=port.description || type+' in the '+owner.name+' record.';
    info.source=assignment ? expressionSource(assignment) : occurrence?.value ? sourceOf(occurrence) : owner.name;
    info.formula=assignment;
   } else {
    info.meaning=H.businessDescription?.('output',port) || type+' returned by this function.';
    info.source=S().step.name;info.formula=rune.set.expression;
   }
   return info;
  }
  function scopedVariable(id,text,source,meaning,formula) {
   bindings.set(id,{name:text,meaning,source,formula});
   return id;
  }
  const occurrences=new Map();
  function named(text, e, id, assignment) {
   id ||= e && ({reference:e.inputId,alias:e.aliasId,field:e.fieldId,result:rune.output.id,item:e.itemId})[e.kind];
   const label = id && (declarationsById.has(id) || bindings.has(id)) ?
    variableControl(text,id,()=>information(id,text,e,assignment)) : make('span',text,'reading-value');
   if (label.dataset.variable) {
    const index=occurrences.get(id)||0;occurrences.set(id,index+1);
    label.id=(detailed?'detailed-var-':'reading-var-')+id+'-'+index;
   }
   if (e) {
    if (e.nodeId) label.dataset.node = e.nodeId;
    const ids = inputsOf(e);
    for (const id of ids) used.add(id);
    if (ids.size) markInputs(label, ids);
    if (e.kind === 'reference') label.dataset.input = e.inputId;
   }
   return label;
  }
  // A named input field is already a supplied value. Use its saved business name
  // at each point of use. Detailed logic retains the complete path and declaration.
  function inputPath(e) {
   const path=[];
   while (e?.kind==='field') {path.unshift(fields.get(e.fieldId));e=e.value;}
   if (e?.kind!=='reference') return '';
   return [valueName(e), ...path].join(' › ');
  }
  function itemName(source) {
   const type = decl(valueInfo(source).type);
   const label = type?.kind==='record' ? type.name?.trim() : '';
   // A generated record name gives the reader no information about its members.
   if (!label || /^(framework record|record|group of fields)$/i.test(label)) return 'item';
   return label[0].toLowerCase()+label.slice(1);
  }
  const noBindings = new Map();
  function itemScope(scope, id, label, source, meaning) {
   const next = new Map(scope);
   let name = label, n = 2;
   while ([...scope.values()].includes(name)) name = label + ' ' + n++;
   next.set(id, name); scopedVariable(id,name,sourceOf(source),meaning); return next;
  }
  // An embedded decision or iteration is defined directly under the line that uses it.
  // This keeps a later branch's operands inside that branch.
  function statement(parent, keyword, build) {
   const definitions = [];
   const content = build(definitions);
   if (!definitions.length) return line(parent,keyword,...content);
   // A guard's local operands only apply if that guard is reached. Resolve the
   // operands of a returned value inside its chosen outcome, before returning it.
   const isGuard=['IF','ELSE IF','AND','OR','FOR EACH'].includes(keyword);
   if (isGuard) line(parent,keyword,...content);
   else if (/^(THEN|ELSE)( |$)/.test(keyword)) {
    const [branch,...action]=keyword.split(' '); parent=groupAfter(parent,branch); keyword=action.join(' ');
   }
   const local=isGuard?group(parent):parent;
   for (const {e,name,scope} of definitions) emit(local,e,{kind:'set',name,id:e.nodeId},scope);
   if (!isGuard) line(parent,keyword,...content);
  }
  // In the native expression format, an exact zero floor is stored as a comparison
  // and a repeat of the same numeric operand. Leave every other decision as written.
  function floorOperand(e) {
   if (e.kind!=='if' || e.rules.length!==1) return null;
   const {when,then}=e.rules[0];
   const zero=n=>['int','number'].includes(n?.kind) && /^[+-]?0+(?:\.0+)?$/.test(n.value);
   if (when.kind!=='lt' || !zero(when.right) || !zero(then)) return null;
   const type=H.expressionType?.(when.left.nodeId);
   return type?.type==='number' && !type.optional && !type.many &&
    window.FrielFormulaReading.sameExpression(when.left,e.otherwise) ? e.otherwise : null;
  }
  function selectedName(e) {
   if (e.kind!=='if' || e.rules.length!==1) return '';
   const {when,then}=e.rules[0];
   if (when.kind!=='eq' || when.left.kind!=='field' || when.right.kind!=='string') return '';
   const first=then.kind==='field' && fields.get(then.fieldId);
   const second=e.otherwise.kind==='field' && fields.get(e.otherwise.fieldId);
   if (!first || !second || first===second || !first.startsWith(when.right.value+' ')) return '';
   const words=first.split(' '), other=second.split(' '), shared=[];
   while(words.length && other.length && words.at(-1)===other.at(-1)) {
    shared.unshift(words.pop());other.pop();
   }
   const scopeName=fields.get(when.left.fieldId);
   return shared.length && scopeName ? 'Selected '+shared.join(' ')+' for '+scopeName : '';
  }
  function phrase(e, scope, definitions, parentKind = '', right = false) {
   const k = e.kind;
   if (Object.hasOwn(operators,k)) {
    const expr = fragment(phrase(e.left,scope,definitions,k), ' ' + operators[k] + ' ', phrase(e.right,scope,definitions,k,true));
    const grouped = parentKind && !power[parentKind] || power[k] < power[parentKind] || power[k] === power[parentKind] && (right || power[k] === 3);
    return grouped ? fragment('(',expr,')') : expr;
   }
   if (k === 'field') {
    const field = fields.get(e.fieldId) || 'Unnamed field';
    const owner=phrase(e.value,scope,definitions,'field');
    if (e.value.kind==='item') return fragment(owner,'’s ',named(field,e));
    return fragment(owner, ' › ', named(field,e));
   }
   if (k === 'exists' || k === 'absent')
    return fragment(phrase(e.value,scope,definitions,'eq'), k==='exists'?' has a value':' is absent');
   if (k === 'not') return fragment('it is false that (', phrase(e.value,scope,definitions), ')');
   if (['sum','count','onlyElement'].includes(k)) {
    const word = {sum:'sum of ',count:'number of items in ',onlyElement:'the sole item in '}[k];
    return fragment(word,phrase(e.value,scope,definitions,k));
   }
   if (['if','switch','construct','filter','extract','group'].includes(k)) {
    const name = unique(selectedName(e) || {if:'Selected value',switch:'Selected value',construct:'Record',filter:'Matching items',extract:'Item results',group:'Group results'}[k]);
    scopedVariable(e.nodeId,name,expressionSource(e),'A result calculated for this expression.',e);
    definitions.push({e,name,scope}); return named(name,e,e.nodeId);
   }
   const original = k==='alias' ? aliases.get(e.aliasId)?.expression : null;
   if (original?.kind==='reference') {
    const source=named(valueName(original),original); source.title=valueName(e); return source;
   }
   const label = named(k==='item' ? scope.get(e.itemId) || valueName(e) : valueName(e), e);
   if (k==='alias') {
    const path=inputPath(aliases.get(e.aliasId)?.expression);
    if(path) label.title=path;
   }
   return label;
  }
  // An empty or nonempty filtered list has an exact existential reading. Restrict
  // this fold to count comparisons whose truth is determined by emptiness.
  function countTest(e, negate, scope, defs) {
   if (e.left?.kind !== 'count' || !['number','int'].includes(e.right?.kind) || !/^[+-]?0+(?:\.0+)?(?:[eE][+-]?\d+)?$/.test(e.right.value)) return null;
   if (!['eq','ne','gt','le'].includes(e.kind)) return null;
   const any = ['gt','ne'].includes(e.kind) !== negate, list = e.left.value;
   if (list.kind !== 'filter') return fragment(phrase(list,scope,defs), any?' contains at least one item':' contains no items');
   if (['and','or','if','switch'].includes(list.predicate.kind)) return null;
   const nested = itemScope(scope,list.itemId,itemName(list.source),list.source,'The list member being checked.');
   return fragment(any?'at least one ':'no ',named(nested.get(list.itemId),null,list.itemId),' in ',phrase(list.source,scope,defs),
    ' satisfies (',phrase(list.predicate,nested,defs),')');
  }
  function conditions(parent, keyword, e, scope, negate = false) {
   function parts(node, flip) {
    if (node.kind === 'not') return parts(node.value,!flip);
    if (node.kind === 'and' || node.kind === 'or') {
     const join = ((node.kind === 'and') !== flip) ? 'AND' : 'OR';
     return {join, children:[parts(node.left,flip),parts(node.right,flip)]};
    }
    return {node, flip};
   }
   function clauses(parent, part, lead, prefix = '', suffix = '', enclosing = '') {
    if (part.join) {
     const wrap = enclosing && part.join !== enclosing;
     const inner=wrap ? group(parent) : parent;
     clauses(inner,part.children[0],lead,prefix+(wrap?'(' : ''),'',part.join);
     clauses(inner,part.children[1],part.join,'',(wrap?')':'')+suffix,part.join);
     return;
    }
    statement(parent,lead,defs=>{
     const {node,flip} = part;
     let value = countTest(node,flip,scope,defs);
     if (!value && ['exists','absent'].includes(node.kind))
      value = fragment(phrase(node.value,scope,defs), (node.kind==='exists') !== flip ? ' has a value' : ' is absent');
     if (!value) {
      value = phrase(node,scope,defs);
      if (flip) value = fragment('(',value,') is false');
     }
     return [prefix,value,suffix];
    });
   }
   clauses(parent,parts(e,negate),keyword);
  }
  function resultLine(parent, action, scope, e, lead, record) {
   const kind=action.kind;
   if (kind === 'collect' && e.kind === 'empty') {
    line(parent,lead,'No value for this '+action.unit); return;
   }
   const verb={set:'SET',return:'RETURN',collect:'INCLUDE',add:'ADD',value:''}[kind];
   statement(parent,[lead,verb].filter(Boolean).join(' '),defs=>{
    const floor=floorOperand(e);
    const value = floor ? fragment('greater of 0 and (',phrase(floor,scope,defs),')')
     : e.kind==='empty' && kind==='set' && action.id===rune.output.id && (rune.output.max==='*'||rune.output.max>1) ? 'empty list'
     : record ? (e.fields.length ? 'a record with' : 'a record with no fields') : phrase(e,scope,defs);
    if (kind==='set') return [named(action.name,null,action.id,action.assignment), ' = ', value];
    if (kind==='add' && e.kind==='empty') return ['no items to ',named(action.name,null,action.id,action.assignment)];
    if (kind==='add' && record && e.fields.length) return ['a record to ',named(action.name,null,action.id,action.assignment),' with'];
    if (kind==='add') return [value,' to ',named(action.name,null,action.id,action.assignment)];
    if (kind==='collect' && record && e.fields.length) return ['a record in ',named(action.name,null,action.id,action.assignment),' with'];
    if (kind==='collect') return [value,' in ',named(action.name,null,action.id,action.assignment)];
    return [value];
   });
  }
  function emit(parent,e,action,scope,lead='') {
   if (e.kind==='if' && floorOperand(e)) {
    resultLine(parent,action,scope,e,lead,false);return;
   }
   if (e.kind==='if' || e.kind==='switch') {
    let block = lead ? groupAfter(parent,lead) : parent;
    if (action.kind==='set') {
     line(block,'SET',named(action.name,null,action.id,action.assignment),' as follows');
     block=group(block); action={kind:'value'};
    }
    const choice = e.kind === 'switch';
    const rules = choice ? e.cases : e.rules;
    // Rune propagates an absent choice before it considers cases or the default.
    const absentChoice = choice && (S().expressionTypes?.[e.value.nodeId]?.optional ??
     (A.collections()?.info(e.value)?.min !== 1));
    if (absentChoice) {
     statement(block,'IF',defs=>[phrase(e.value,scope,defs),' is absent']);
     resultLine(group(block),action,scope,{kind:'empty'},'THEN',false);
    }
    let more;
    for (const [i,rule] of rules.entries()) {
     if (i===6 && rules.length>8) {
      more=make('details','','block-more-branches'); more.append(make('summary',(rules.length-6)+' more branches')); block.append(more);
      remember(more,'branches/'+(S().readOnlyRevision||'draft')+'/'+e.nodeId,false);
     }
     const branch=group(more||block,'reading-branch'), keyword=i || absentChoice?'ELSE IF':'IF';
     branch.dataset.rule=rule.id;
     let nested=scope;
     if (choice) {
      const alternative=fields.get(rule.alternativeId)||'selected alternative';
      statement(branch,keyword,defs=>[phrase(e.value,scope,defs),' is ',alternative]);
      nested=itemScope(scope,rule.itemId,alternative,e.value,'The value selected by this branch.');
     } else conditions(branch,keyword,rule.when,scope);
     emit(group(branch),choice?rule.expression:rule.then,action,nested,'THEN');
    }
    emit(block,e.otherwise,action,scope,'ELSE');
    return;
   }
   if (['filter','extract','group'].includes(e.kind)) {
    const block=lead?groupAfter(parent,lead):parent;
    const direct=action.kind==='set', name=direct?action.name:action.kind==='return'?output:unique('Collected items');
    const id=direct?action.id:action.kind==='return'?rune.output.id:scopedVariable(e.nodeId,name,expressionSource(e),'Items collected by this operation.',e);
    line(block,'SET',named(name,null,id,action.assignment),' = empty list');
    const nested=itemScope(scope,e.itemId,itemName(e.source),e.source,'The current member of this list.'), item=()=>named(nested.get(e.itemId),null,e.itemId);
    const loop=e.kind==='group'?itemScope(scope,e.groupId,'group',e.source,'Items with the same grouping value.'):nested;
    statement(block,'FOR EACH',defs=>e.kind==='group'
     ? [named(loop.get(e.groupId),null,e.groupId),' in ',phrase(e.source,scope,defs),', grouped by ',phrase(e.key,nested,defs),' for each ',item()]
     : [item(),' in ',phrase(e.source,scope,defs)]);
    const inner=group(block);
    if (e.kind==='filter') {
     conditions(inner,'IF',e.predicate,nested);
     line(group(inner),'THEN','Include ',item(),' in ',named(name,null,id));
     line(inner,'ELSE','Skip this item');
    } else {
     emit(inner,e.expression,{kind:'collect',name,id,unit:e.kind==='group'?'group':'item'},loop);
    }
    if (!direct) {
     if (action.kind==='return') line(block,'RETURN',named(name,null,id));
     else if(action.kind==='value') line(block,'',named(name,null,id));
     else line(block,action.kind==='add'?'ADD':'INCLUDE',named(name,null,id),action.kind==='add'?' to ':' in ',named(action.name,null,action.id));
    }
    return;
   }
   if (['and','or'].includes(e.kind) && ['return','set','value'].includes(action.kind)) {
    if (action.kind==='set') {
     line(parent,[lead,'SET'].filter(Boolean).join(' '),named(action.name,null,action.id,action.assignment),' as follows');
     conditions(group(parent),'',e,scope);
    } else conditions(parent,[lead,action.kind==='return'?'RETURN':''].filter(Boolean).join(' '),e,scope);
    return;
   }
   const record=e.kind==='construct';
   resultLine(parent,action,scope,e,lead,record);
   if (record && e.fields.length) {
    const inner=group(parent);
    for (const f of e.fields) emit(inner,f.expression,{kind:'set',id:f.fieldId,assignment:f.expression,name:fields.get(f.fieldId)||'Unnamed field'},scope);
   }
  }
  function groupAfter(parent,keyword) { line(parent,keyword); return group(parent); }
  const floor = zeroFloor(rune.set.expression);
  const partyFormula = floor && creditSupportFormula(rune) ? amountExpression(floor.value) : null;
  function aliasesFor(e) {
   scan(e,n=>{
    if(n.kind!=='alias' || emitted.has(n.aliasId) || !aliases.has(n.aliasId)) return;
    emitted.add(n.aliasId);
    const a=aliases.get(n.aliasId);
    if (inputPath(a.expression)) return;
    aliasesFor(a.expression);
    const section=group(body,'reading-step');
    if (partyFormula && a.expression.nodeId===partyFormula.nodeId) {
     const details=make('details','','block-party-formulas');
     const toggle=make('summary','Formula by party'); toggle.id='function-formula-toggle';
     details.append(toggle); section.append(details);
     remember(details,'party-formulas/'+(S().readOnlyRevision||'draft'),false);
     emit(details,a.expression,{kind:'set',id:a.id,name:a.name||'Named calculation'},noBindings);
     if (!locked()) details.append(button('Edit party formulas',()=>editCanvas(a.id),'quiet block-edit-formulas'));
    } else emit(section,a.expression,{kind:'set',id:a.id,name:a.name||'Named calculation'},noBindings);
   });
  }
  function check(rule,type) {
   aliasesFor(rule.expression);
   const step=group(body,'reading-step');
   if (type) {
    const ids=inputsWithType(type.id);
    for (const id of ids) used.add(id);
    markInputs(line(step,'FOR EACH',type.name||'record'),ids);
   }
   const inner=type?group(step):step;
   if(rule.name) line(inner,'',make('span',rule.name,'reading-check-name'));
   conditions(inner,'IF',rule.expression,noBindings,true);
   line(group(inner),'THEN','Stop the run');
  }
  if(reading){
   const details=document.getElementById('function-logic-details');
   const assembly=make('div','','reading-assembly');
   details.querySelector('summary').after(assembly);
   writeReading(assembly,rune,aliases,sources,true);
   for(const item of reading.items){
    scopedVariable(item.id,item.label,sourceOf(item.source),item.meaning);
   }
   function operandControl(part){
    if(typeof part==='string')return part;
    const {label,expr,selection}=part;
    if(!selection)return named(label,expr,part.id,part.assignment);
    const selector=selection.selector;
    const role=fields.get(selector.fieldId)||valueName(selector);
    const paths=selection.values.map(value=>sourceOf(value));
    const mapping=selection.keys.map((key,index)=>'When '+role+' equals “'+key+'”, use '+selection.ports[index].name+'.');
    mapping.push('Otherwise use '+selection.ports.at(-1).name+'.');
    scopedVariable(expr.nodeId,label,[...new Set(paths)].join(' / '),mapping.join(' '),expr);
    const selectorId=selector.fieldId||selector.inputId||selector.aliasId;
    const fieldInfo=selection.ports.map((port,index)=>information(port.id,port.name,selection.values[index]));
    if(declarationsById.has(selectorId))fieldInfo.unshift(information(selectorId,role,selector));
    bindings.get(expr.nodeId).fields=fieldInfo;
    return named(label,expr,expr.nodeId);
   }
   if(reading.rows.length===1 && reading.rows[0].operation) body.dataset.formula='single';
   else delete body.dataset.formula;
   let levels=[];
   for(const row of reading.rows){
    if(!levels.length || row.depth===0 && row.lead!=='ELSE IF') levels=[group(body,'reading-step')];
    levels.length=Math.min(levels.length,row.depth+1);
    while(levels.length<=row.depth)levels.push(group(levels.at(-1)));
    const displayed=line(levels.at(-1),row.lead,...row.words.map(operandControl));
    if(row.operation) displayed.classList.add('reading-formula');
   }
   document.getElementById('function-block').dataset.usedInputs=[...used].join(' ');
   return sources;
  }
  delete body.dataset.formula;
  for(const type of rune.localTypes||[]) for(const rule of type.conditions||[]) check(rule,type);
  for(const rule of rune.conditions||[]) check(rule);
  const delayed = !!(rune.additions?.length || rune.postconditions?.length);
  aliasesFor(rune.set.expression);
  emit(group(body,'reading-step'),rune.set.expression,{kind:delayed?'set':'return',id:rune.output.id,name:output},noBindings);
  for(const a of rune.additions||[]) {
   aliasesFor(a.expression); emit(group(body,'reading-step'),a.expression,{kind:'add',id:rune.output.id,name:output},noBindings);
  }
  for(const rule of rune.postconditions||[]) check(rule);
  if(delayed) line(group(body,'reading-step'),'RETURN',named(output,null,rune.output.id));
  document.getElementById('function-block').dataset.usedInputs=[...used].join(' ');
  return sources;
 }
 function writeFunctionBlock(body) {
  hideReadingTip();
  document.querySelector('#function-logic-details > .reading-assembly')?.remove();
  const rune = R(), root = rune.set.expression, floor = zeroFloor(root);
  const beforeFloor = floor ? amountExpression(floor.value) : root;
  const local = (rune.localTypes || []).flatMap(type => (type.conditions || []).map(rule => ({type, rule})));
  const checks = rune.conditions || [], additions = rune.additions || [], after = rune.postconditions || [];
  const aliases = new Map((rune.aliases || []).map(a => [a.id, a]));
  const record = reviewRecord(rune, aliases);
  if (!canvasEditing() && (locked() || !(S().findings || []).length))
   return writeReading(body, rune, aliases, record?.sources || new Map());
  const results = record ? record.calculations.map(c => c.floor?.value || c.expression) : [beforeFloor];
  const model = blockProjection([...results, ...[...checks, ...additions, ...after, ...local.map(l => l.rule)].map(r => r.expression)], aliases);
  if (record) for (const input of record.sources.values()) model.used.add(input.id);
  body.replaceChildren(); delete body.dataset.presentation; delete body.dataset.formula;
  const view = (e, label, parent = '') => overviewExpression(e, label, 0, {left:Infinity}, parent, model);
  function definition(title, content) {
   const section = make('div', '', 'block-definition');
   section.append(smallHeading(title), content); body.append(section);
   return section;
  }
  function check(record, context, inputs = []) {
   const condition = make('div');
   condition.append(markInputs(smallHeading(context), inputs), view(record.expression, 'condition'));
   for (const id of inputs) model.used.add(id);
   body.append(blockRow(condition, 'Stop the run if this check fails', 'block-terminal'));
  }
  if (!(S().findings || []).length && floor && beforeFloor?.kind === 'if' && creditSupportFormula(rune)) {
   body.dataset.presentation = 'credit-support';
   writeCreditSupport(body, model, beforeFloor);
  } else {
   for (const id of model.named) {
    const alias = model.aliases.get(id);
    definition(alias.name || 'Named calculation', record ? reviewFormula(alias.expression, model, view) : view(alias.expression, 'definition'));
   }
   for (const {type, rule} of local) check(rule, 'For each ' + (type.name || 'record') + (rule.name ? ' · ' + rule.name : ''), inputsWithType(type.id));
   for (const rule of checks) check(rule, rule.name || 'Input requirement');
   if (record) {
    body.dataset.presentation = 'record';
    for (const {field, expression, floor: fieldFloor} of record.calculations) {
     const title = field.name || 'Result field';
     const section = definition(fieldFloor ? title + ' before zero floor' : title,
      reviewFormula(fieldFloor?.value || expression, model, view));
     if (fieldFloor) section.append(blockFloor(fieldFloor.optional));
    }
    if (!record.calculations.length) {
     body.append(markInputs(make('p', 'Return '+[...record.sources.values()].map(input=>input.name).join(', ')+'.', 'block-definition'),
      [...record.sources.values()].map(input => input.id)));
    }
   } else {
    definition(floor ? 'Amount before floor' : 'Result', view(beforeFloor, 'result'));
    if (floor) body.append(blockFloor(floor.optional));
   }
   for (const addition of additions) definition('Add to ' + (rune.output.name || 'the result'), view(addition.expression, 'items'));
   for (const rule of after) check(rule, rule.name ? 'Result check · ' + rule.name : 'Result check');
  }
  document.getElementById('function-block').dataset.usedInputs = [...model.used].join(' ');
  return record?.sources || new Map();
 }
 function portDisclosure(card,port,isInput,compact){
  const existing=card.querySelector(':scope > .function-port-details');
  const revision=S().readOnlyRevision||'current';
  const key=(isInput?'input/':'output/')+revision+'/'+port.id;
  const owner=keyFor(key);
  if(existing&&(!compact||existing.dataset.owner!==owner)){
   const body=existing.querySelector('.function-port-body');
   existing.replaceWith(...body.childNodes);
  }
  if(!compact)return;
  const retained=card.querySelector(':scope > .function-port-details');
  const details=retained||make('details','','function-port-details');
  const summary=retained?.firstElementChild||make('summary','','function-review-toggle');
  summary.id=isInput?'function-input-toggle-'+port.id:'function-output-toggle';
  summary.replaceChildren(make('span',port.name||(isInput?'Unnamed input':'Output'),'function-port-name'));
  summary.append(make('span',displayType(port),'function-port-type'));
  if(!retained){
   const body=make('div','','function-port-body');body.append(...card.childNodes);
   details.dataset.owner=owner;details.append(summary,body);remember(details,key,!locked()&&!port.name?.trim());card.append(details);
  }
 }
 function renderPortDisclosures(compact){
  const inputs=new Map(R().inputs.map(port=>[port.id,port]));
  for(const card of document.querySelectorAll('#input-cards > [data-input]')){
   const port=inputs.get(card.dataset.input);
   if(port)portDisclosure(card,port,true,compact);
  }
  portDisclosure(document.getElementById('output-card'),R().output,false,compact);
 }
 function overviewLayout() {
  canvasOwner(); renderPortDisclosures(true);
  const rune = R(), output = rune.output.name?.trim(), title = S().step.name?.trim();
  document.getElementById('function-block-name').textContent = title === 'Calculate ' + output ? output : title || output || 'Untitled function';
  const detail = document.getElementById('function-logic-details'), owner = keyFor('function-logic/' + (S().readOnlyRevision || 'draft'));
  if (detail.dataset.owner !== owner) { detail.dataset.owner = owner; detail.open = overviewOpen.get(owner) || false; }
  detail.hidden = false;
  detail.ontoggle = () => { overviewOpen.set(detail.dataset.owner, detail.open); H.refreshLayout?.(); };
  const input = document.getElementById('input-column'), toggle = document.getElementById('function-inputs-toggle');
  if (input.dataset.owner !== owner) {
   input.dataset.owner = owner; input.classList.remove('inputs-expanded'); toggle.setAttribute('aria-expanded', 'false');
  }
  toggle.textContent = 'Inputs (' + rune.inputs.length + ')';
  const sources = writeFunctionBlock(document.getElementById('function-block-read'));
  const outputToggle = document.getElementById('function-output-toggle');
  if (sources.size) markInputs(outputToggle, new Set([...sources.values()].map(input => input.id)));
  else {
   delete outputToggle.dataset.blockInputs;
   outputToggle.classList.remove('block-input-active');
  }
  renderBlockEditor();
  return sources;
 }
 function renderOverview(){if(!readableEnabled())return;const card=document.getElementById('function-card'),cards=document.getElementById('calculation-cards'),column=document.getElementById('function-column'),out=document.getElementById('output-structure');document.body.classList.add('readable','shared-overview');document.getElementById('output-placeholder').hidden=true;out.hidden=false;document.getElementById('edit-output').textContent='Edit';cards.replaceChildren();const sources=overviewLayout();const tail=document.getElementById('post-calculation-cards');tail.replaceChildren();let number=0;const emitted=new Set(),visiting=new Set();function refs(e){const ids=[];scan(e,x=>{if(x.kind==='alias'&&!ids.includes(x.aliasId))ids.push(x.aliasId);});return ids;}
  function alias(id,parent=cards){if(emitted.has(id)||visiting.has(id))return;const a=(R().aliases||[]).find(a=>a.id===id);if(!a)return;visiting.add(id);refs(a.expression).forEach(id=>alias(id,parent));visiting.delete(id);emitted.add(id);parent.append(operationCard({group:'aliases',record:a},++number));}
  for(const type of R().localTypes||[])for(const c of type.conditions||[])cards.append(operationCard({group:'localCondition',record:c,type},++number));
  for(const c of R().conditions||[]){refs(c.expression).forEach(id=>alias(id));cards.append(operationCard({group:'conditions',record:c},++number));}
  refs(R().set.expression).forEach(id=>alias(id));operationCard({group:'set',record:R().set},++number,true);for(const a of R().additions||[]){refs(a.expression).forEach(id=>alias(id,tail));tail.append(operationCard({group:'additions',record:a},++number));}
  if(A.collections()?.enabled()&&!canvasEditing())A.collections().additionControl(tail);
  for(const p of R().postconditions||[]){refs(p.expression).forEach(id=>alias(id,tail));tail.append(operationCard({group:'postconditions',record:p},++number));}
  const unused=(R().aliases||[]).filter(a=>!emitted.has(a.id));if(unused.length){const more=make('details','','other-calculations');more.append(make('summary','Other calculations · '+unused.length));remember(more,'other',false);for(const a of unused)alias(a.id,more);tail.append(more);}outputStructure(out,sources);
 }
 function outputStructure(out, sources) {
  out.replaceChildren();
  if (A.local()?.outputStructure(out)) return;
  const budget = {left:96}, seen = new Set();
  function show(type, box, depth, port, trail, fieldIds) {
   const d = decl(A.local()?.enabled() ? A.local().base(type) : type);
   const occurrence = {root:R().output.id, fieldIds, direction:'output'};
   if (A.collections()?.enabled() && A.collections().many(port)) {
    box.append(make('span', displayType(port), 'contract-values'));
    if (d?.kind === 'record') box.append(make('small', 'Each item contains', 'muted'));
    else if (d?.kind !== 'enum') return;
   }
   if (!d || d.kind === 'enum') { box.append(make('span', typeInfo(type), 'contract-values')); return; }
   const inspect = () => inspectPort(port, trail.join(' › '), () => editType(type), occurrence);
   if (d.kind === 'choice') {
    box.append(make('span', 'One of: ' + d.alternatives.map(a => name(a.type)).join(' / '), 'contract-values'),
     button('Inspect ' + d.name, () => inspectPort(port, trail.join(' › '), () => editType(d.id), occurrence), 'quiet'));
    return;
   }
   if (depth > 2 || budget.left <= 0 || seen.has(type)) { box.append(button('Inspect ' + d.name, inspect, 'quiet')); return; }
   seen.add(type);
   for (const f of d.fields) {
    if (--budget.left < 0 && (depth > 0 || !sources.size)) { box.append(button('Inspect remaining fields', inspect, 'quiet')); break; }
    const label = f.name || 'Unnamed field', nextTrail = [...trail, label], nextIds = [...fieldIds, f.id];
    const row = make('div', '', 'output-field'), values = make('div');
    row.append(button(label, () => inspectPort(f, nextTrail.join(' › '), () => fieldEditor(d.id, f.id, d.name),
     {root:R().output.id, fieldIds:nextIds, direction:'output'}), 'quiet'));
    show(f.type, values, depth + 1, f, nextTrail, nextIds);
    if (f.min === 0) values.append(make('small', 'Optional', 'muted'));
    const source = depth === 0 && sources.get(f.id);
    if (source) {
     values.append(make('small', 'From input · ' + (source.name || 'Unnamed input'), 'output-input-source'));
     markInputs(row, [source.id]);
    }
    row.append(values); box.append(row);
   }
   seen.delete(type);
  }
  show(R().output.type, out, 0, R().output, [R().output.name || 'Result'], []);
 }
 function overviewInputs(card,p){if(A.local()?.inputDetails(card,p))return;const d=decl(p.type);if(!d)return;const seen=new Set(),budget={left:64};function show(d,box,path,depth,trail,fieldIds,port){if(d.kind!=='record')return;const occurrence={root:p.id,fieldIds,direction:'input'};if(depth>2||seen.has(d.id)||budget.left<=0){box.append(button('Inspect '+d.name+' fields',()=>inspectPort(port,trail.join(' › '),()=>editType(d.id),occurrence),'quiet'));return;}seen.add(d.id);const content=make('div','','signature-tree');function row(f,parent){if(--budget.left<0)return;const child=decl(A.local()?.enabled()?A.local().base(f.type):f.type),nextTrail=[...trail,f.name||'Unnamed field'],nextIds=[...fieldIds,f.id],inspect=()=>inspectPort(f,nextTrail.join(' › '),()=>fieldEditor(d.id,f.id,d.name),{root:p.id,fieldIds:nextIds,direction:'input'});if(child?.kind==='record'){const group=make('details','','signature-group');group.dataset.field=f.id;group.dataset.inputOwner=f.id;const summary=make('summary',(f.name||'Unnamed field')+(A.collections()?.enabled()&&A.collections().many(f)?' · List':''));group.append(summary);remember(group,path+'/'+f.id,true);const edit=button('Inspect '+f.name,inspect,'quiet signature-inspect');group.append(edit);show(child,group,path+'/'+f.id,depth+1,nextTrail,nextIds,f);parent.append(group);}else{const r=make('div','','signature-leaf');r.dataset.field=f.id;r.dataset.inputOwner=f.id;r.append(button(f.name||'Unnamed field',inspect,'quiet'),make('span',A.collections()?.enabled()&&A.collections().many(f)?displayType(f):child?.name||name(f.type),'field-type'));parent.append(r);}}
   const required=d.fields.filter(f=>f.min>0),optional=d.fields.filter(f=>f.min===0);for(const f of required){if(budget.left<=0)break;row(f,content);}if(optional.length&&budget.left>0){const details=make('details','','optional-fields');details.append(make('summary',optional.length+' optional field'+(optional.length===1?'':'s')+': '+optional.map(f=>f.name||'Unnamed').join(', ')));remember(details,path+'/optional',false);for(const f of optional){if(budget.left<=0)break;row(f,details);}content.append(details);}if(required.length+optional.length>64||budget.left<=0)content.append(button('Inspect remaining fields',()=>inspectPort(port,trail.join(' › '),()=>editType(d.id),occurrence),'quiet'));if(d.conditions?.length)content.append(button(d.conditions.length+' group requirement'+(d.conditions.length===1?'':'s'),()=>editType(d.id),'quiet group-requirements'));box.append(content);seen.delete(d.id);}show(d,card,p.id,0,[p.name||'Unnamed input'],[],p);}
 // Staged authoring is a view over the existing ports and local declarations.
 const stagedNames=new Map();let flowEpoch=0;
 const inputKinds={simple:['One value','A price, payment date or yes or no answer.'],record:['Related fields','An invoice with a date, amount and reference.'],enum:['One of several options','A status such as Open, Closed or Disputed.'],list:['A list','Several instalments or a list of invoices.']};
 const inputKind=p=>A.collections()?.enabled()&&A.collections().many(p)?'list':decl(p?.type)?.kind||(['number','string','boolean','int','date','time','dateTime','zonedDateTime'].includes(p?.type)?'simple':'missing');
 const targetValue=t=>t?.owner===S()?.id?(t.parent?decl(t.parent)?.fields?.find(f=>f.id===t.id):R().inputs.find(p=>p.id===t.id)):null;
 const targetKey=t=>t.owner+':'+t.id;
 function flow(title,fill){flowEpoch++;context(title,body=>{body.classList.add('input-flow');fill(body);});}
 function flowButton(text,action,cls=''){const owner=S()?.id,subject=S()?.step,epoch=flowEpoch;let b;b=button(text,()=>{if(S()?.id===owner&&S()?.step===subject&&flowEpoch===epoch&&b.isConnected&&document.getElementById('context-editor').open)action();},cls);return b;}
 function flowField(body,label,value,action,multi=false){const owner=S()?.id,subject=S()?.step,epoch=flowEpoch;let input;input=field(body,label,value,v=>{if(!locked()&&S()?.id===owner&&S()?.step===subject&&flowEpoch===epoch&&input.isConnected&&document.getElementById('context-editor').open)action(v);},multi);return input;}
 function flowError(body,text){body.querySelector('.flow-error')?.remove();const error=make('p',text,'field-error flow-error');error.setAttribute('role','alert');body.prepend(error);}
 function closeInputFlow(){flowEpoch++;stagedNames.clear();}
 function focusInput(t){closeContext();requestAnimationFrame(()=>{if(S()?.id!==t.owner)return;const card=[...document.querySelectorAll('#input-cards > [data-input]')].find(c=>c.dataset.input===t.root);(document.getElementById('use-'+t.root)||card?.querySelector('.card-title'))?.focus();});}
 function finishTarget(t){stagedNames.delete(targetKey(t));if(t.back)t.back();else focusInput(t);}
 function targetLocation(t){return t.parent?(t.trail||decl(t.parent)?.name||'Complex input'):'Your function';}
 function reuseDefinition(t,kind,body,create){const owner=S().id;flow(kind==='record'?'Use an existing structure':'Use existing options',box=>{
  box.append(make('p','Select a definition already in this function. Its attributes or options remain shared.','muted'));
  const available=R().localTypes.filter(d=>d.kind===kind);if(!available.length)box.append(make('p','No existing definitions of this kind.','muted'));
  for(const d of available){const index=R().localTypes.indexOf(d)+1,row=make('div','','reuse-definition'),b=flowButton(d.name||'Unnamed definition',async ()=>{if(S()?.id!==owner)return;if(create)return create(d.id);const p=targetValue(t);if(!p)return;if(p.type!==d.id){if(locked()||!await confirmTypeChange(p,d.id))return;mutate(()=>{p.type=d.id;p.constraints={};});stagedNames.delete(targetKey(t));}inputPanel(t);},'tile');b.setAttribute('aria-label','Use '+(d.name||'unnamed definition')+' · definition '+index);b.append(make('small',(kind==='record'?d.fields.length+' attributes':d.members.length+' options')+' · definition '+index));row.append(b);const exact=make('details');exact.append(make('summary','Definition details'),make('p',d.id,'muted'));row.append(exact);box.append(row);}
  box.append(flowButton('Back',()=>create?kindChooser(t,body):inputPanel(t),'quiet'));done(box);
 });}
 function createTarget(parent,kind,body,typeId){if(locked())return;const owner=S().id;if(parent?.owner&&parent.owner!==owner)return;const fieldOwner=parent?.newField?decl(parent.newField):null;
  if(parent?.newField&&fieldOwner?.kind!=='record')return;
  if(!fieldOwner&&R().inputs.length>=32){flowError(body,'This function already has 32 inputs. Remove an unused input before adding another.');return;}
  if(fieldOwner&&R().localTypes.reduce((n,d)=>n+(d.fields||d.members||[]).length,0)>=128){flowError(body,'This function already has 128 attributes and options. Remove an unused one before adding another.');return;}
  if(!['simple','list'].includes(kind)&&!typeId&&R().localTypes.length>=32){reuseDefinition(parent,kind,body,id=>createTarget(parent,kind,document.getElementById('context-body'),id));return;}
  const p={id:uid(),name:'',type:typeId||'number',min:1,max:1},d=['simple','list'].includes(kind)||typeId?null:{id:uid(),kind,name:kind==='record'?'Complex input':'Selection input',...(kind==='record'?{fields:[],conditions:[]}:{members:[]})};if(d)p.type=d.id;if(kind==='list'){p.min=0;p.max='*';}
  mutate(()=>{if(d)R().localTypes.push(d);if(fieldOwner)fieldOwner.fields.push(p);else R().inputs.push(p);});
  const t={owner,id:p.id,root:fieldOwner?parent.root:p.id,...(fieldOwner?{parent:fieldOwner.id,trail:parent.trail,back:parent.back}:{})};
  if(d)stagedNames.set(targetKey(t),{typeId:d.id,last:d.name});inputPanel(t);H.announce((fieldOwner?'Attribute':'Input')+' added. Name it and configure its details.');
 }
 async function assignKind(t,kind,body){const p=targetValue(t);if(!p)return createTarget(t,kind,body);if(locked())return;if(inputKind(p)===kind)return inputPanel(t);if(!['simple','list'].includes(kind)&&R().localTypes.length>=32){flowError(body,'This function already has 32 definitions. Use an existing definition instead.');return;}if(!await confirmTypeChange(p,kind==='simple'?'number':'new'))return;const d=['simple','list'].includes(kind)?null:{id:uid(),kind,name:p.name||(kind==='record'?'Complex input':'Selection input'),...(kind==='record'?{fields:[],conditions:[]}:{members:[]})};mutate(()=>{if(d)R().localTypes.push(d);p.type=d?.id||'number';p.constraints={};p.min=kind==='list'?0:1;p.max=kind==='list'?'*':1;});stagedNames.delete(targetKey(t));inputPanel(t);}
 function definitionChoice(t,kind){const owner=S().id;flow(inputKinds[kind][0],body=>{
  body.append(make('p',kind==='record'?'Create a structure or use one already in this function.':'Create an option set or use one already in this function.','muted'));
  const canCreate=R().localTypes.length<32,newLabel=kind==='record'?'New structure':'New options';if(canCreate){const b=flowButton(newLabel,()=>{if(S()?.id===owner)assignKind(t,kind,body);},'tile kind-card');b.append(make('small',kind==='record'?'Define its attributes.':'Define its permitted options.'));b.disabled=locked();body.append(b);}else body.append(make('p','This function already has 32 definitions. You can use an existing definition.','muted'));
  body.append(flowButton(kind==='record'?'Use existing structure':'Use existing options',()=>reuseDefinition(t,kind,body,targetValue(t)?undefined:id=>createTarget(t,kind,document.getElementById('context-body'),id)),'tile'),flowButton('Back',()=>kindChooser(t),'quiet'));
 });}
 function kindChooser(t=null,parentBody){const owner=S().id,p=targetValue(t),current=p&&inputKind(p),adding=!p,attribute=!!(t?.parent||t?.newField);
  flow(adding?(attribute?'Choose attribute':'Choose input'):(attribute?'Change attribute kind':'Change input kind'),body=>{
   if(!adding)body.append(make('p','Existing uses are checked before a change.','muted'));
   const cards=make('div','','input-kind-cards');for(const [kind,[label,description]]of Object.entries(inputKinds)){if(kind==='list'&&!A.collections()?.enabled())continue;const b=flowButton(attribute?label.replace('input','attribute'):label,()=>{if(S()?.id!==owner||locked())return;const p=targetValue(t);if(p&&inputKind(p)===kind)return inputPanel(t);if(!['simple','list'].includes(kind)&&(R().localTypes.some(d=>d.kind===kind)||R().localTypes.length>=32))return definitionChoice(t,kind);assignKind(t,kind,body);},'tile kind-card');b.dataset.inputKind=kind;b.append(make('small',description));b.disabled=locked();if(current===kind)b.setAttribute('aria-pressed','true');cards.append(b);}A.local()?.kindChoices(cards,t,body);body.append(cards);
   if(adding&&!attribute)body.append(make('p','For a constant, choose Fixed value in the rule.','muted constant-guidance'));
   if(p)body.append(flowButton('Back to input',()=>inputPanel(t),'quiet'));else if(t?.back)body.append(flowButton('Back to '+(decl(t.newField)?.name||'attributes'),t.back,'quiet'));
  });return true;
 }
 function inputPresence(body,p,refresh){const choices=make('div','','presence-choices');choices.setAttribute('role','group');choices.setAttribute('aria-label','Input availability');for(const [min,label]of[[1,'Required'],[0,'Optional']]){const b=flowButton(label,()=>{if(locked()||p.min===min)return;mutate(()=>{p.min=min;});refresh();});b.disabled=locked();b.setAttribute('aria-pressed',String(p.min===min));choices.append(b);}body.append(choices);}
 function optionPanel(t,typeId,memberId){const d=decl(typeId),m=d?.members?.find(m=>m.id===memberId);if(!m)return;flow('Edit option',body=>{body.append(make('p','An allowed option for '+(d.name||'this selection')+'. This does not select its value for a test.','muted'));const n=flowField(body,'Option name',m.name,v=>mutate(()=>{m.name=v;}));n.disabled=locked();const extra=make('details');extra.append(make('summary','More details'));const text=flowField(extra,'Description',m.description||'',v=>mutate(()=>{m.description=v;}),true);text.disabled=locked();usage(extra,m.id,flowButton);if(!locked())extra.append(flowButton('Remove option',async ()=>{if(locked()||!await affected(m.id,'Removing this option'))return;mutate(()=>{d.members=d.members.filter(x=>x.id!==memberId);});inputPanel(t);},'danger'));body.append(extra);body.append(flowButton('Back to options',()=>inputPanel(t),'quiet'),flowButton('Done',()=>inputPanel(t),'primary'));});}
 function inputPanel(t){const p=targetValue(t);if(!p)return;if(A.local()?.portPanel(p,()=>inputPanel(t),t))return;const subject=S().step,kind=inputKind(p),d=decl(p.type),attribute=!!t.parent,refresh=()=>inputPanel(t);
  flow(kind==='missing'?'Input needs attention':attribute?inputKinds[kind][0].replace('input','attribute'):inputKinds[kind][0],body=>{
   if(attribute)body.append(make('p',targetLocation(t)+' › '+(p.name||'New attribute'),'field-parent'));
   const n=flowField(body,attribute?'Attribute name':'Input name',p.name,v=>{mutate(()=>{p.name=v;const pending=stagedNames.get(targetKey(t)),local=decl(pending?.typeId);if(pending&&local&&local.name===pending.last&&p.type===local.id&&uses(local.id).length===1){local.name=v.trim()||inputKinds[kind][0];pending.last=local.name;}else stagedNames.delete(targetKey(t));});const path=body.querySelector('.field-parent');if(path)path.textContent=targetLocation(t)+' › '+(v||'New attribute');});n.disabled=locked();n.placeholder=attribute?'Name this attribute':'Give this input a name';
   const epoch=flowEpoch,canEdit=()=>!locked()&&flowEpoch===epoch&&document.getElementById('context-editor').open&&S()?.step===subject&&targetValue(t)===p;
   if(kind==='list')A.collections().inputPanel(body,p,refresh);
   else if(kind==='simple'){A.types(body,p,(type,change=true)=>{if(change&&p.type!==type)mutate(()=>{p.type=type;p.constraints={};});refresh();},true,canEdit);A.rules(body,p,canEdit);}
   else if(d){body.append(make('h3',kind==='record'?'Attributes':'Options'));body.append(make('p',kind==='record'?'Define the information this input contains.':'Define the permitted options. A value is supplied when you test the function.','muted'));
    const items=make('div','','input-definition-items');for(const item of d.fields||d.members){const b=flowButton(item.name||(kind==='record'?'Name this attribute':'Name this option'),()=>kind==='record'?inputPanel({owner:t.owner,id:item.id,parent:d.id,root:t.root,trail:targetLocation(t)+(attribute?' › '+p.name:' › '+p.name),back:refresh}):optionPanel(t,d.id,item.id),'tile');if(kind==='record')b.append(make('small',(inputKind(item)==='simple'?name(item.type):inputKinds[inputKind(item)]?.[0]||'Type needs attention')+(item.min===0?' · Optional':'')));items.append(b);}body.append(items);
    if(!(d.fields||d.members||d.alternatives||[]).length)body.append(make('p',kind==='record'?'No attributes yet. Add the first one below.':'No options yet. Add the first one below.','muted'));
    if(!locked())body.append(flowButton(kind==='record'?'＋ Add attribute':'＋ Add option',()=>{if(locked())return;if(kind==='record')return kindChooser({owner:t.owner,newField:d.id,root:t.root,trail:targetLocation(t)+' › '+p.name,back:refresh});if(R().localTypes.reduce((n,d)=>n+(d.fields||d.members||[]).length,0)>=128){flowError(body,'Use at most 128 attributes and options.');return;}const m={id:uid(),name:'',description:''};mutate(()=>{d.members.push(m);});optionPanel(t,d.id,m.id);},'add-button'));
    inputPresence(body,p,refresh);
   }else body.append(make('p','The saved type is unavailable. Choose an input kind explicitly to correct it.','field-error'));
   const extra=make('details','','input-settings');extra.append(make('summary','Advanced input settings'));A.advancedInput(body,p,extra);
   extra.append(flowButton('Inspect input contract',()=>inspectPort(p,p.name,refresh),'quiet'));
   extra.append(make('p',(A.collections()?.enabled()?A.collections().cardinality(p)+' ('+p.min+'..'+p.max+')':(p.min===0?'Optional value (0..1)':'Exactly one value (1..1)')+' · '+name(p.type)),'muted'));
   if(d){extra.append(make('p',(kind==='record'?'Structure':'Options')+' definition · '+d.name,'muted'),make('p','Definition edits apply everywhere this structure or option set is used.','muted'));extra.append(flowButton('Inspect definition',()=>{stagedNames.delete(targetKey(t));editType(d.id,refresh);},'quiet'));if(kind==='record'&&d.conditions.length)extra.append(flowButton(d.conditions.length+' input requirement'+(d.conditions.length===1?'':'s'),()=>editType(d.id,refresh),'quiet'));}
   if(!locked()){extra.append(flowButton(attribute?'Change attribute kind':'Change input kind',()=>kindChooser(t),'quiet'));if(d)extra.append(flowButton(kind==='record'?'Use existing structure':'Use existing options',()=>reuseDefinition(t,kind,body),'quiet'));}
   if(!attribute){const move=make('div','','dialog-actions');move.append(flowButton('Move up',()=>H.moveInput(p.id,-1)),flowButton('Move down',()=>H.moveInput(p.id,1)));extra.append(move);if(!locked())extra.append(flowButton('Remove input',()=>H.removeInput(p.id),'danger'));}
   else{usage(extra,p.id,flowButton);if(!locked())extra.append(flowButton('Remove attribute',async ()=>{if(locked()||!await affected(p.id,'Removing this attribute'))return;mutate(()=>{const parent=decl(t.parent);parent.fields=parent.fields.filter(f=>f.id!==p.id);});t.back();},'danger'));}
   body.append(extra);for(const f of S().findings||[])if(f.ownerId===p.id)body.append(make('p',f.message,'field-error'));if(t.back)body.append(flowButton('Back to '+(decl(t.parent)?.name||'input'),t.back,'quiet'));body.append(flowButton('Done',()=>finishTarget(t),'primary'));
  });
 }
 function stagedInput(id){const p=R().inputs.find(p=>p.id===id);if(!p)return;inputPanel({owner:S().id,id,root:id});}

 return {canvasEditing,editCanvas,readableEnabled,displayType,inspectPort,inspectCalculation,navigate,operationCard,expressionOptions,liveExpression,editValues,inspectValue,valueForm,renderValue,overviewExpression,addInput:()=>enabled()&&kindChooser(),stagedInput,closeInputFlow,renderOverview,enabled,decl,type,title,scope,uses,confirmTypeChange,typeChoices,sourceChoice,scopedSources,fixed,valueChoices,operationChoices,operationRecords,construct,expression,inputDetails,testFields,renderExpected,renderOutcome,refreshContext,editType,restoreFormFocus};
};
