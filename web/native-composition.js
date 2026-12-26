// Arithmetic in a connected test uses the same read-only projection as the worksheet.
window.FrielStepMath=(()=>{
 const clone=structuredClone,uuid=()=>crypto.randomUUID();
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
     const line=functions[op]?functions[op]+'('+left+(op==='abs'?'':', '+right)+')':left+' '+signs[op]+' '+right;
     const value=op==='abs'?left.replace(/^-/,''):op==='min'?compareNumbers(left,right)<0?left:right:
      op==='max'?compareNumbers(left,right)>0?left:right:op==='divide'?divide(left,right):math(left,op,right);
     if(value==null||value.length>64){steps.push(line+' · calculated by Rune');return;}
     steps.push(line+' = '+value);return value;
    });
    for(const p of m.parts||[]){
     const value=evaluate(p);display[p.id]=value;
     steps.push(p.name+' = '+(value??print(p,r)));
    }
    const result=evaluate(m);
    if(issue)return {issue};
    info.line=print(m,r,display);
    if(result==null)return {...info,line:print(m,r),native:true};
    info.value=m.limit&&!m.limit.first?clamp(result):result;
   }
   return info;
  }
  return {ranges,functions,rows,allItems,writable,fold,kind,accepts,declare,measure,isMeasure,format,unitIssue,outputUnit,read,write,types,blank,literal,ref,print,preview,valid,atomType,label};
 })();

 return (r,inputs)=>{
  if(!r?.set?.expression)return;
  const m=sheetModel.read(r);
  if(m?.mode!=='amount'||sheetModel.unitIssue(m,r))return;
  const rule=[...m.parts.map(a=>a.name+' = '+sheetModel.print(a,r)),r.output.name+' = '+sheetModel.print(m,r)].join('\n');
  if(!inputs)return rule;
  return sheetModel.preview(m,r,Object.fromEntries(Object.entries(inputs).map(([k,v])=>[k,String(v)])));
 };
})();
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

/* Composer presentation. Geometry is separate from executable connections. */
/* Card status is supplied by the exact-version assessment; old tint helper remains for compatibility. */
window.FrielCanvasTints=(()=>{
 const palette=['#e8f1e6','#e6eef7','#f4ead8','#ede7f5','#f6e5e8','#e0f0eb','#f7e6d9','#e7eaf7','#f3efd9','#e7edef','#f1e5ee','#def0f1'];
 const cache=new Map(),hash=id=>{let n=2166136261;for(const c of id){n^=c.charCodeAt(0);n=Math.imul(n,16777619);}return n>>>0;};
 function assign(owner,ids){
  let saved=cache.get(owner);if(!saved){saved=new Map();try{const stored=JSON.parse(sessionStorage.getItem('friel.canvas.tints.'+owner)||'{}');for(const [id,index]of Object.entries(stored))if(Number.isInteger(index)&&index>=0&&index<palette.length)saved.set(id,index);}catch{}cache.set(owner,saved);if(cache.size>20)cache.delete(cache.keys().next().value);}
  const used=new Set(ids.filter(id=>saved.has(id)).map(id=>saved.get(id)));let changed=false;
  for(const id of [...new Set(ids)].sort()){if(saved.has(id))continue;let index=hash(id)%palette.length;if(used.size<palette.length)for(let n=0;used.has(index)&&n<palette.length;n++)index=(index+1)%palette.length;saved.set(id,index);used.add(index);changed=true;}
  if(changed)try{sessionStorage.setItem('friel.canvas.tints.'+owner,JSON.stringify(Object.fromEntries(saved)));}catch{}
  return Object.fromEntries(ids.map(id=>[id,palette[saved.get(id)]]));
 }
 return {assign,palette:[...palette],text:'#193e2f',secondary:'#405e4f',boundary:'#79501f'};
})();
/* Definition summaries are occurrence-scoped; they never inspect runtime values. */
window.FrielStepCardDefinitions=(()=>{
 const labels={number:'Number',int:'Whole number',integer:'Whole number',boolean:'Yes / No',string:'Text',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date, time and zone'};
 function declaration(port,locals){let d=locals.find(t=>t.id===port?.type);const seen=new Set();for(let n=0;n<16&&d?.kind==='typeAlias';n++){if(seen.has(d.id))return null;seen.add(d.id);d=locals.find(t=>t.id===d.type);}return d;}
 function valueShape(port,locals=[]){return window.FrielValuePresentation.describe(port||{},locals).format;}
 function output(port,locals=[]){if(!port)return {name:'Output not defined',shape:'To define',fields:[],fieldDetails:[]};return window.FrielValuePresentation.summary(window.FrielValuePresentation.describe(port||{name:'Output not defined'},locals));}
 function originals(subject,order,effective){
  const steps=subject.steps||[],byId=new Map(steps.map(s=>[s.occurrenceId,s])),ranks=new Map(order.map((id,i)=>[id,i+1])),incoming=new Map(),cache=new Map();
  for(const b of subject.instruction?.bindings||[])if(b.source?.kind==='output'&&byId.has(b.source.occurrenceId)){const id=b.destination.occurrenceId;if(!incoming.has(id))incoming.set(id,new Set());incoming.get(id).add(b.source.occurrenceId);}
  function label(source){if(!source)return 'Choose where this value comes from';if(source.kind==='absent')return 'Left unused';if(source.kind==='input'){const p=subject.composition?.inputs?.find(p=>p.instructionInputId===source.inputId);return p?'You supply this value · '+p.name:'Supplied value unavailable';}const producer=byId.get(source.occurrenceId);let port=producer?.step?.rune.output;const outputMatches=!source.outputPortId||port?.id===source.outputPortId;if(!outputMatches)port=null;const fields=[];for(const id of source.fieldPath||[]){const d=declaration(port,producer?.step?.rune.localTypes||[]);port=d?.fields?.find(f=>f.id===id);fields.push(port?.name||'Field unavailable');}return 'From '+(producer?.name||'calculation '+String(ranks.get(source.occurrenceId)||'?'))+' · '+(outputMatches?producer?.step?.rune.output?.name||'Output unavailable':'Output unavailable')+(fields.length?' › '+fields.join(' › '):'');}
  function retained(id,limit=Infinity){const found=new Set(),todo=[...(incoming.get(id)||[])];while(todo.length){const next=todo.pop();if(next===id||found.has(next))continue;found.add(next);todo.push(...(incoming.get(next)||[]));}return {count:found.size,rows:[...found].sort((a,b)=>(ranks.get(a)||0)-(ranks.get(b)||0)).slice(0,limit).map(id=>({name:byId.get(id)?.step?.rune.output?.name||'Output not defined',step:'Step '+String(ranks.get(id)||'?').padStart(2,'0')}))};}
  return step=>{if(cache.has(step.occurrenceId))return cache.get(step.occurrenceId);const rune=step.step?.rune,all=retained(step.occurrenceId,2),value={inputs:(rune?.inputs||[]).map(port=>{const e=effective.find(e=>e.step===step&&e.port===port);return {...output(port,rune?.localTypes||[]),source:(e?.proposal?'Proposed · ':'')+label(e?.source),sourceRef:e?.source,optional:port.min===0};}),output:output(rune?.output,rune?.localTypes),badge:!rune?(step.referenceError?'Calculation unavailable':'Calculation not finished'):undefined,behavior:[],expectedInputs:false,actionLabel:step.function?'Open function':'Create function',state:{adds:rune?.output?.name||'Output not defined',addsLabel:'Output',retainsLabel:'Results used',retains:all.rows,retainedCount:all.count,qualifier:'Design preview · no values calculated',note:'This preview shows results selected as information sources for this calculation. The calculation sequence view also shows information kept as the operation progresses. No values have been calculated.',allRetained:()=>retained(step.occurrenceId).rows}};cache.set(step.occurrenceId,value);return value;};
 }
 return {output,originals};
})();
window.FrielComposerFlow=()=>{
 'use strict';
 const $=id=>document.getElementById(id),node=(tag,text='',cls='')=>{const e=document.createElement(tag);e.textContent=text;e.className=cls;return e;},copy=v=>structuredClone(v);
 let cardResize=null;let current=null,owner='',inspection=null,inspectionMode='',inspectionTrigger='',positions={},routes={},edges=[],selectedEdge=null,hoverEdge=null,tileEdit=null,drag=null;
 const action=(label,fn,cls='')=>{const b=node('button',label,cls);b.type='button';b.addEventListener('click',()=>{try{Promise.resolve(fn()).catch(current?.error);}catch(error){current?.error?.(error);}});return b;};
 const key=e=>e.from+'/'+e.to+'/'+e.port;
 // Derive display positions without rewriting any stored freeform layout.
 const projection={x:1.5,y:3.0},displayPoint=p=>({x:p.x*projection.x,y:p.y*projection.y});
 function inspect(id,mode=''){inspection=id;inspectionMode=mode;inspectionTrigger=document.activeElement?.dataset.flowFocus||'';}
 function destroy(){current?.clearReview?.();cardResize?.disconnect();cardResize=null;document.getElementById('canvas-status-legend')?.remove();tileEdit=null;drag=null;$('readable-flow-hint')?.remove();document.getElementById('flow-connection-note')?.remove();selectedEdge=null;hoverEdge=null;current=null;owner='';inspection=null;inspectionMode='';positions={};routes={};for(const id of ['shared-flow-review','shared-flow-inspector'])$(id)?.remove();$('navigator-board')?.classList.remove('shared-flow-board','implicit-flow-board');delete document.body.dataset.sharedComposer;}
 // Order is a presentation of the existing component/ workflow sequence, never an inferred data binding.
 function arrange(steps,order){const rank=new Map(order.map((id,i)=>[id,i]));return Object.fromEntries([...steps].sort((a,b)=>(rank.get(a.occurrenceId)??Infinity)-(rank.get(b.occurrenceId)??Infinity)).map((step,i)=>[step.occurrenceId,{x:24+i*230,y:16}]));}
 function geometry(){const ids=new Set(current.subject.steps.map(s=>s.occurrenceId)),valid=new Set(edges.map(key));return {nodes:Object.fromEntries(Object.entries(positions).filter(([id])=>ids.has(id))),routes:Object.fromEntries(Object.entries(routes).filter(([id])=>valid.has(id)))};}
 function dimensions(){const board=$('navigator-board'),bounds=Object.entries(positions).map(([id,p])=>{const card=board.querySelector('[data-component=\"'+CSS.escape(id)+'\"]');return {point:displayPoint(p),width:card?.offsetWidth||270,height:card?.offsetHeight||148};}),bends=Object.values(routes).map(displayPoint);board.style.width=Math.max(460,...bounds.map(v=>v.point.x+v.width+48),...bends.map(p=>p.x+80))+'px';board.style.height=Math.max(280,...bounds.map(v=>v.point.y+v.height+80),...bends.map(p=>p.y+90))+'px';const measure=board.querySelector('.implicit-layout');if(measure){measure.style.width=board.style.width;measure.style.height=board.style.height;}}
 function paint(options){
    // The order, the planned dependencies and the saved connections are distinct.
  // Only an actual source reference can label a handoff as a connected value.
  function ordinal(id){return String(options.order.indexOf(id)+1).padStart(2,'0');}
  function readStep(step){
   const id=step.occurrenceId;
   if(stepModels.has(id))return stepModels.get(id);
   const def=definitions.get(id),plan=options.planFor?.(step)||{};
   const pending=!!def.expectedInputs||(!step.step?.rune&&!def.observation&&!step.function&&step.kind!=='choice');
   const text=options.descriptionText?.(step)||plan.description||options.businessRule?.(step)||step.step?.purpose||def.behavior?.[0]||'Describe what this step does.';
   const description=text.split('\n').filter((l,i)=>!i||!step.step?.rune?.inputs.some(p=>['External data · '+p.name,'Contract term · '+p.name].includes(l))).join('\n');
   const output=(pending&&plan.output)||def.output?.name||plan.output||'Choose a result';
   const origins={agreement:'Agreed contract term',external:'External data',position:'Position data',market:'Market data',lifecycle:'Lifecycle event',history:'Contract history','prior-output':'Earlier step'};
   const planned=(plan.inputContracts?.length?plan.inputContracts:(plan.inputs||[]).map(name=>({name}))).map(p=>({
    name:p.name,shape:[p.type,p.unit].filter(Boolean).join(' · '),optional:p.min===0,planned:true,
    source:p.sourceOccurrenceId&&byId.has(p.sourceOccurrenceId)?'Planned from step '+ordinal(p.sourceOccurrenceId):origins[p.origin]||'Source to confirm',
    from:p.sourceOccurrenceId,description:p.description
   }));
   const inputs=pending&&planned.length?planned:def.inputs.map(port=>{
    const ref=port.sourceRef,from=ref?.kind==='output'?ref.occurrenceId:null;
    const proposed=from&&effective.some(e=>e.step===step&&!e.saved&&e.source===ref);
    const note=(step.step?.purpose||'').split('\n').slice(1).find(line=>['External data · '+port.name,'Contract term · '+port.name].includes(line));
    const source=note&&ref?.kind==='input'&&port.source?.endsWith(' · '+port.name)?note.split(' · ')[0]:port.source;
    return {...port,source,from,proposed};
   });
   const model={id,def,plan,pending,description,output,inputs};
   stepModels.set(id,model);return model;
  }
  function outputLabel(m){
   const out=node('div','','fr-result');
   out.append(node('small',m.pending?'Planned result':'Produces'),node('strong',m.output));return out;
  }
  function handoff(edge){
   const m=readStep(byId.get(edge.to)),refs=m.inputs.filter(p=>p.from===edge.from);
   if(refs.some(p=>p.proposed))return 'Proposed';
   if(refs.some(p=>p.planned)||m.pending&&m.plan.dependencies?.includes(edge.from))return 'Planned';
   return refs.length?refs.length+(refs.length===1?' value':' values'):'Then';
  }
  function chooseStep(step){
   if(tileEdit&&tileEdit.id!==step.occurrenceId){options.error(Error('Save or cancel your step edit first.'));return;}
   if(options.select)options.select(step.occurrenceId);else inspectStep(step);
   requestAnimationFrame(()=>{$('fr-inspector')?.querySelector('.fr-close')?.focus({preventScroll:true});});
  }
  function closeReview(){
   if(tileEdit){workspace.querySelector('.canvas-tile-editor :is(input,textarea)')?.focus();return;}
   const id=inspection;inspection=null;inspectionMode='';paint(current);current.afterPaint?.();
   const trigger=workspace.dataset.frView==='list'?$('fr-steps')?.querySelector('[data-step-id="'+CSS.escape(id)+'"]'):board.querySelector('[data-component="'+CSS.escape(id)+'"] .canvas-tile-expand');
   trigger?.focus({preventScroll:true});
  }
  function inspectReview(panel,step){
   const m=readStep(step),{def,plan,inputs}=m;
   const header=node('header'),close=action('Close',closeReview,'fr-close');
   const index=steps.indexOf(step),controls=node('div','','fr-nav');
   for(const [delta,text] of [[-1,'Previous step'],[1,'Next step']]){
    const other=steps[index+delta],b=action(delta<0?'←':'→',()=>chooseStep(other));
    b.disabled=!other||!!tileEdit;b.title=text;b.setAttribute('aria-label',text);controls.append(b);
   }
   controls.append(close);header.append(node('span','Step '+ordinal(m.id)+' of '+steps.length,'fr-eyebrow'),controls);
   panel.dataset.stepOccurrence=m.id;
   const title=node('h3',step.name);title.id='fr-selected-name';panel.setAttribute('aria-labelledby',title.id);
   const defining=!step.step?.rune;
   title.textContent=defining?'Define this step':'Step details';
   panel.append(header,title);title.title=step.name;
   panel.setAttribute('aria-label',step.name);panel.removeAttribute('aria-labelledby');
   if(m.description!==step.name&&m.description!=='Describe what this step does.')panel.append(node('p',m.description));
   else if(defining)panel.append(node('p','Create a function to set the inputs and the result.'));
   if(!defining)panel.append(outputLabel(m));
   for(const issue of options.connections?.get(m.id)||[]){
    const note=node('div','','fr-attention');
    note.append(node('p',issue.message));
    const port=step.step?.rune?.inputs?.find(p=>p.id===issue.inputId);
    if(port&&options.editSource&&!options.readOnly){
     const edit=action('Change source',()=>options.editSource(step,port));
     edit.disabled=locked;note.append(edit);
    }
    const producer=byId.get(issue.producerId);
    if(producer&&producer!==step)note.append(action('Review step '+ordinal(issue.producerId),()=>chooseStep(producer)));
    panel.append(note);
   }
   if(m.pending&&step.kind==='placeholder'){
    const limitation=plan.ruleEffects?.find(e=>e.effect==='unsupported')?.message;
    panel.append(node('p',limitation||'This step needs an implementation before the whole contract can be tested.','fr-attention'));
   }
   const commands=node('div','','fr-step-actions');tileActions(commands,step,def);panel.append(commands);
   if(!options.connections?.has(m.id)&&!m.pending&&step.function?.kind==='definition'&&step.step?.rune&&options.trialApi&&!options.readOnly){
    const parents=inputs.some(p=>p.from);
    const addTest=(label,upstream)=>{
     const b=action(label,()=>window.FrielTrials.studio(options,step,upstream,b),'fr-try-step');
     b.disabled=locked||!!options.checkingSequence;commands.append(b);
    };
    const bound=parents||Object.values(def?.reads||{}).some(s=>['literal','election','output'].includes(s.kind));
    if(bound)addTest('Test up to here',true);
    addTest(bound?'Try hypothetical values':'Test this step',false);
   }
   const sourceLink=(id,label)=>action(label,()=>chooseStep(byId.get(id)),'fr-source');
   const sub=(heading)=>{const el=node('section');el.append(node('h4',heading));panel.append(el);return el;};
   const group=(heading)=>{const el=node('details');el.append(node('summary',heading));panel.append(el);return el;};
   const rune=step.step?.rune;
   const named=rune?.aliases?.length&&window.FrielStepMath?.(rune);
   const rules=named?named.split('\n'):[window.FrielFormulaReading?.text(rune,window.FrielFormulaReading.readingSources(steps,m.id))];
   const logic=[...new Set([...(def.behavior||[]),def.applicability,...rules].filter(Boolean))];
   const atomic=plan.atomicOperation;
   if(m.pending&&atomic&&!atomic.guard){
    const op={gt:'is greater than',lt:'is less than',ge:'is at least',le:'is at most',eq:'equals',add:'+',subtract:'−',multiply:'×',divide:'÷'}[atomic.operator];
    const labels=atomic.inputs?.map(key=>plan.inputContracts?.find(input=>input.key===key)?.name);
    if(op&&labels?.length===2&&labels.every(Boolean))logic.push(labels.join(' '+op+' '));
   }
   if(plan.limitation)logic.push(plan.limitation);
   if(logic.length){const section=sub(m.pending?'Planned rule':'Rule');section.classList.add('f-logic');for(const line of logic)section.append(node('p',line));panel.insertBefore(section,commands);}
   const src=sub(m.pending?'Planned inputs':def.observation?'Values you supply':'Inputs and sources');
   for(const [i,p] of inputs.entries()){
    const row=node('div','','fr-source-row');row.append(node('strong',p.name+(p.optional?' · optional':'')));
    if(options.connections?.get(m.id)?.some(issue=>issue.inputId===p.id)){
     row.append(node('span','Source unavailable'));
    }else if(p.from&&byId.has(p.from)){
     row.append(sourceLink(p.from,(p.planned?'Planned · ':p.proposed?'Proposed · ':'')+'Step '+ordinal(p.from)+' · '+byId.get(p.from).name));
     if(!p.planned&&p.source){
      const field=p.source.split('›').at(-1).trim();
      if(field&&field!==p.name&&field!==p.source)row.append(node('small',field));
     }
    }else if(!p.sourceRef&&options.connectInput&&!options.readOnly&&!m.pending&&rune?.inputs[i]){
     const port=rune.inputs[i];
     const fix=action('Choose source for '+port.name,()=>options.connectInput(step,port),'fr-source');
     fix.disabled=locked;row.append(fix);
    }else row.append(node('span',p.source||'Source to confirm'));
    src.append(row);
   }
   if(!inputs.length)src.append(node('p',m.pending?'Inputs to confirm':'No separate inputs'));
   const users=steps.map(readStep).filter(other=>other.inputs.some(port=>port.from===m.id)||other.pending&&other.plan.dependencies?.includes(m.id));
   if(users.length){
    const uses=sub('Used by');
    for(const other of users)uses.append(sourceLink(other.id,(other.pending?'Planned · ':'')+'Step '+ordinal(other.id)+' · '+byId.get(other.id).name));
   }
   const refs=plan.sourceReferences||[],source=sub('Contract wording');
   const sourcePlan=options.reviewedInputs;
   const original=options.originalWording?.[m.id];
   const alreadyShown=ref=>original?.passages?.some(p=>p.source===ref.source&&p.page===ref.page&&p.quote===ref.quote&&p.start===ref.start);
   if(original){
    source.append(node('strong','Original wording · '+(original.mode==='agreement'?'This agreement':'Reusable contract')));
    if(original.changed)source.append(node('p','This step has been edited. Compare it with the original wording before relying on it.'));
    const reported=new Set();
    for(const ref of original.passages){
     const key=JSON.stringify([ref.source,ref.page,ref.start,ref.quote]);
     if(reported.has(key))continue;reported.add(key);
     source.append(node('p',[ref.source,ref.page&&'Page '+ref.page].filter(Boolean).join(' · ')),node('blockquote',ref.quote));
    }
   }
   const elections=(sourcePlan?.inputs||[]).filter(item=>item.role!=='observation'&&inputs.some(port=>port.name===item.name));
   for(const item of elections){
    source.append(node('strong',item.name+' · '+(sourcePlan.mode==='agreement'?'This agreement':'Reusable input')));
    if(!alreadyShown(item.authority))source.append(node('p',item.authority.source+' · Page '+item.authority.page),node('blockquote',item.authority.quote));
    if(item.selection&&!alreadyShown(item.selection)&&item.supply.selectedBy!==item.supply.governing)
     source.append(node('p',item.selection.source+' · '+item.selection.quote.trim()));
    const shown=[item.authority,item.selection].filter(Boolean);
    for(const ref of sourcePlan.terms?.references?.[item.name]||[]){
     if(alreadyShown(ref)||shown.some(p=>p.source===ref.source&&p.page===ref.page&&p.start===ref.start&&p.quote===ref.quote))continue;
     source.append(node('p',ref.source+' · Page '+ref.page),node('blockquote',ref.quote));
     shown.push(ref);
    }
    const value=item.value===undefined?'No value selected':String(item.value);
    source.append(node('p',(item.correction?'Your correction · ':sourcePlan.mode==='agreement'?'Agreement selection · ':'Example only · ')+value));
   }
   const lineage=sourcePlan?.terms?.origins;
   if(lineage){
    const trail=sub('Observation sources');
    const stepName=def.output?.name;
    if(stepName&&lineage[stepName]?.kind==='derived')trail.append(node('strong','Derived observation · '+stepName));
    const shown=new Set();
    for(const port of inputs){
     const upstream=port.from&&byId.has(port.from)?readStep(byId.get(port.from)).output:null;
     const key=upstream&&lineage[upstream]?.kind==='derived'?upstream:port.name;
     const entry=lineage[key];
     if(!entry||shown.has(key))continue;
     shown.add(key);
     if(entry.kind==='derived')trail.append(node('p','From Determine · '+entry.producer));
     else if(entry.uses)trail.append(node('p',port.name+' · Supplied facts from '+entry.uses.join(', ')));
     else {
      trail.append(node('p',port.name+' · '+(entry.actor?'Decision by '+entry.actor:entry.from)));
      if(!elections.some(e=>e.name===port.name))
       for(const cite of sourcePlan.terms.references?.[port.name]||[])if(!alreadyShown(cite))source.append(node('strong',port.name+' · '+cite.source+' · Page '+cite.page),node('blockquote',cite.quote));
     }
    }
   }
   if(!refs.length&&!elections.length&&!source.querySelector('blockquote'))source.append(node('p','No linked wording on this step.'));
   for(const ref of refs){
    source.append(node('strong',[ref.label,ref.clause&&'Clause '+ref.clause].filter(Boolean).join(' · ')||'Source document'),
     node('blockquote',ref.quote||ref.reason||'Check the source document.'));
   }
   for(const q of plan.unresolvedRules||[]){const question=typeof q==='string'?q:q.question||q.description;if(question)source.append(node('p',question,'fr-attention'));}
   const state=def.state||{},prior=state.allRetained?.()||state.retains||[];
   const details=group('Earlier results and data types');if(!prior.length&&!def.history?.length&&!def.stateEffects?.length&&!step.step?.rune)details.remove();
   for(const row of prior)details.append(node('p',[row.step,row.name,row.used&&'Used here',row.qualifier].filter(Boolean).join(' · ')));
   for(const fact of [...(def.history||[]),...(def.stateEffects||[])])details.append(node('p',[fact.name||fact.description,fact.eventType?.replaceAll('_',' ')].filter(Boolean).join(' · ')));
   if(!prior.length)details.append(node('p','No earlier results recorded here.'));
   for(const p of [...inputs,def.output].filter(Boolean)){
    if(p.shape)details.append(node('p',p.name+' · '+p.shape));
    for(const field of p.fieldDetails||p.fields||[])details.append(node('small',typeof field==='string'?field:field.name+' · '+field.shape));
   }
   if(inspectionMode)panel.append(componentInformation(step,def));
   if(!options.readOnly){
    const box=group('Edit step');box.open=tileEdit?.id===m.id;
    const area=node('div','','fr-edit-actions');
    editField(area,step,'name','Rename');editField(area,step,'description','Edit description');
    box.classList.add('f-edit-menu');panel.insertBefore(box,title.nextSibling);const controls=area.querySelectorAll(':scope > button');controls.forEach(b=>b.className='fr-edit-field');
    area.append(stepControls.get(m.id));box.append(area);
   }
   panel.onkeydown=event=>{if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();closeReview();}};
  }
  function installReview(){
   const key='friel.steps.view.'+subject.packageId;
   const frame=$('visual-zoom-frame'),list=node('section','','fr-steps'),panel=node('aside','','fr-inspector');
   list.id='fr-steps';panel.id='fr-inspector';list.setAttribute('aria-label','Steps in contract order');
   const selectedStep=byId.get(inspection),same=previousReview?.owner===geometryOwner;
   const controls=node('div','','fr-switch');controls.setAttribute('role','group');controls.setAttribute('aria-label','Step view');
   const buttons=['canvas','list'].map(mode=>{
    const b=action(mode==='canvas'?'Canvas':'List',()=>{
     sessionStorage.setItem(key,mode);resize();placeCards();
     if(inspection&&mode==='canvas')options.reveal?.(inspection);
     if(mode==='list'){manualScroll=false;revealRow();}
    });controls.append(b);return b;
   });
   if(steps.length)actions.prepend(controls);
   workspace.append(list);if(selectedStep){workspace.append(panel);inspectReview(panel,selectedStep);}
   const outstanding=steps.filter(s=>s.kind==='placeholder');
   if(outstanding.length){
    const note=action(outstanding.length+(outstanding.length===1?' incomplete step':' incomplete steps'),()=>{
     const current=outstanding.indexOf(selectedStep);
     chooseStep(outstanding[(current+1)%outstanding.length]);
    },'fr-incomplete');
    note.title='Review the next step that needs an implementation before testing.';
    controls.after(note);
   }
   const rows=new Map();
   for(const step of steps){
    const m=readStep(step),row=action('',()=>chooseStep(step),'fr-step-row');
    row.dataset.stepId=m.id;row.dataset.flowFocus='list/'+m.id;row.setAttribute('aria-current',String(step===selectedStep));
    const content=node('span','','fr-step-text');
    content.append(node('strong',step.name));if(step.kind==='observation'&&step.outputScope)content.append(node('span',step.outputScope));
    else if(m.description&&m.description!==step.name&&m.description!=='Describe what this step does.'&&m.description!=='Calculate '+step.step?.rune?.output?.name)content.append(node('span',m.description));
    const status=node('span','','fr-status');
    row.onkeydown=e=>{
     if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;
     e.preventDefault();
     const i=steps.indexOf(step);
     const next=steps[e.key==='Home'?0:e.key==='End'?steps.length-1:i+(e.key==='ArrowUp'?-1:1)];
     if(next)rows.get(next.occurrenceId).row.focus();
    };
    row.append(node('span',ordinal(m.id),'fr-number'),content,outputLabel(m),status);
    rows.set(m.id,{row,status});list.append(row);
   }
   // Opening a function can restore the selection before the list has a
   // measurable height. Keep the selected row visible through the layout
   // change without pulling the user back when they scroll to a different row.
   let manualScroll=!!(same&&previousReview.selected===inspection&&previousReview.manualScroll);
   for(const event of ['wheel','pointerdown','keydown'])list.addEventListener(event,()=>{manualScroll=true;},{passive:true});
   function revealRow(){
    if(!selectedStep||manualScroll||list.hidden||!list.clientHeight)return;
    const row=rows.get(selectedStep.occurrenceId)?.row;
    if(!row)return;
    const viewport=list.getBoundingClientRect(),item=row.getBoundingClientRect();
    if(item.top<viewport.top||item.bottom>viewport.bottom){
     list.scrollTop+=item.top-viewport.top-Math.max(0,(viewport.height-item.height)/2);
    }
   }
   function resize(){
    const size=workspace.clientWidth;
    const mode=steps.length?(sessionStorage.getItem(key)||(steps.length>4||size<750?'list':'canvas')):'canvas';
    workspace.dataset.frView=mode;workspace.dataset.frPanel=selectedStep?(size<760?'full':'side'):'none';
    buttons[0].setAttribute('aria-pressed',String(mode==='canvas'));buttons[1].setAttribute('aria-pressed',String(mode==='list'));
    const full=workspace.dataset.frPanel==='full';
    frame.inert=mode==='list'||full;list.hidden=mode!=='list'||full;
    workspace.style.setProperty('--fr-top',Math.max(0,frame.getBoundingClientRect().top-workspace.getBoundingClientRect().top,(review.querySelector('.one-contract')?.getBoundingClientRect().bottom||0)+8-workspace.getBoundingClientRect().top)+'px');
    revealRow();
   }
   const ro=new ResizeObserver(resize);ro.observe(workspace);ro.observe(review);ro.observe(frame);ro.observe(list);
   options.handoff=handoff;
   options.reviewState=()=>({owner:geometryOwner,selected:panel.dataset.id,manualScroll,list:list.scrollTop,detail:panel.scrollTop,opened:[...panel.querySelectorAll('details[open] > summary')].map(el=>el.textContent),more:!!actions.querySelector('.fr-more[open]')});
   panel.dataset.id=selectedStep?.occurrenceId||'';
   options.clearReview=()=>{ro.disconnect();list.remove();panel.remove();frame.inert=false;delete workspace.dataset.frView;delete workspace.dataset.frPanel;};
   options.finishReview=()=>{
    const extra=[...actions.children].filter(b=>!b.matches('.fr-switch,.fr-incomplete,.canvas-add-component,.readable-flow-primary,.fr-more,.contract-review-button,.workflow-save,.workflow-save-state'));
    if(extra.length&&!extra.some(el=>el.matches('button,a,input,select,summary')||el.querySelector('button,a,input,select,summary'))){
     for(const hint of extra)hint.hidden=true;
    }else if(extra.length){
     const more=node('details','','fr-more'),menu=node('div');
     more.append(node('summary','More'),menu);menu.append(...extra);actions.append(more);
     more.open=!!(same&&previousReview.more);
     more.onkeydown=e=>{if(e.key==='Escape'){more.open=false;more.firstChild.focus();}};
     more.onfocusout=e=>{if(e.relatedTarget&&!more.contains(e.relatedTarget))more.open=false;};
    }
    for(const card of board.querySelectorAll('.fr-card')){
     const {status,row}=rows.get(card.dataset.component);
     status.textContent=card.querySelector('.canvas-test-label')?.textContent||definitions.get(card.dataset.component).badge||'Draft';
     if(options.connections?.has(card.dataset.component))status.textContent='Check connection';
     row.dataset.status=card.dataset.checkStatus||'';
     status.title=card.querySelector('.canvas-evidence-summary')?.title||'';
    }
    resize();placeCards();
    if(same){
     list.scrollTop=previousReview.list;
     if(selectedStep&&previousReview.selected===inspection){
      for(const detail of panel.querySelectorAll('details'))if(previousReview.opened.includes(detail.firstChild.textContent))detail.open=true;
      panel.scrollTop=previousReview.detail;
     }
    }
    revealRow();
    if(tileEdit)panel.querySelector('.canvas-tile-editor')?.scrollIntoView({block:'nearest'});
   };
   resize();
  }

  const previousReview=current?.reviewState?.();current?.clearReview?.();current=options;const {subject,model,chosen}=options,locked=options.locked||!!tileEdit?.pending,board=$('navigator-board'),workspace=document.querySelector('.visual-workspace');
  const geometryOwner=subject.packageId+(options.sequence?'/workflow':'/original');if(owner!==geometryOwner){const initial=inspection&&subject.steps.some(step=>step.occurrenceId===inspection)?inspection:null;owner=geometryOwner;tileEdit=null;drag=null;positions={};routes={};inspection=initial;inspectionMode='';}
  const stepControls=new Map(),stepModels=new Map();
  const focus=document.activeElement?.dataset.flowFocus;document.body.dataset.sharedComposer='true';board.classList.add('shared-flow-board','implicit-flow-board');board.hidden=false;board.replaceChildren();
  const steps=[...subject.steps].sort((a,b)=>options.order.indexOf(a.occurrenceId)-options.order.indexOf(b.occurrenceId)),byId=new Map(steps.map(s=>[s.occurrenceId,s])),saved=subject.instruction.bindings||[],proposals=(model?.proposals||[]).filter(p=>p.kind==='connection'),suggested=new Map();
  // A removed step can no longer own the details pane.
  if(inspection&&!byId.has(inspection)&&/^[a-f0-9-]{36}$/.test(inspection))inspect(null);
  const tints=window.FrielCanvasTints.assign(subject.packageId,steps.map(s=>s.occurrenceId));
  for(const p of proposals)if(chosen.has(p.id))for(const t of p.targets)suggested.set(t.key,p);
  const effective=[];for(const step of steps)for(const port of step.step?.rune.inputs||[]){const b=saved.find(b=>b.destination.occurrenceId===step.occurrenceId&&b.destination.inputPortId===port.id),p=suggested.get(step.occurrenceId+'/'+port.id);effective.push({step,port,source:b?.source||p?.source||null,saved:!!b,proposal:p});}
  const sequenceEdges=steps.slice(1).map((step,i)=>({from:steps[i].occurrenceId,to:step.occurrenceId,port:'sequence',name:'Next step',sequence:true,proposed:false}));
  // The sequence arrow already describes adjacent transfers. A longer
  // dependency needs its own path so an earlier fact can be followed twice.
  const dataEdges=effective.filter(e=>e.source?.kind==='output'&&byId.has(e.source.occurrenceId)&&(options.showSources||options.sequence&&options.order.indexOf(e.step.occurrenceId)>options.order.indexOf(e.source.occurrenceId)+1)).map(e=>({from:e.source.occurrenceId,to:e.step.occurrenceId,port:e.port.id,name:e.port.name,source:e.source,proposed:!e.saved}));
  edges=[...sequenceEdges,...dataEdges];
  // Stored freeform geometry remains untouched. The ordered view always derives its own positions and routes.
  positions=arrange(steps,options.order);routes={};
  $('shared-flow-review')?.remove();const review=node('section','','shared-flow-review implicit-flow-toolbar');review.id='shared-flow-review';review.setAttribute('aria-label',window.FrielLabels.compose);const heading=node('div','','shared-flow-heading'),title=node('div','','readable-flow-title');title.classList.add('f-studio-title');title.append(node('h2',window.FrielLabels?.compose||'Design Studio'));
  heading.append(title);
  const actions=node('div','','implicit-flow-actions');
  
  if(steps.length&&!options.readOnly){const add=action('+ Add step',options.add,'primary canvas-add-component');add.disabled=locked;actions.append(add);}
  const primary=action(window.FrielLabels?.testAction||'Test',options.test,'readable-flow-primary');primary.disabled=locked||!!options.layoutSaving;actions.append(primary);heading.append(actions);review.append(heading);
  if(options.pickResult&&steps.some(s=>s.step?.rune?.output)){
   const source=options.reviewContext?.definition?.finalOutput||options.subject.instruction?.exports?.[0]?.source;
   const chosen=byId.get(source?.occurrenceId),out=chosen?.step?.rune?.output;
   const line=node('div','','one-contract');
   line.append(node('span','Contract result · '+(out?(source.fieldPath?.length?options.sourceLabel(source):out.name):'None chosen')));
   if(!options.readOnly){const choose=action(out?'Change result':'Choose result',options.pickResult);choose.disabled=locked;line.append(choose);}
   review.append(line);
  }
  if(options.failure)review.append(node('p',options.failure,'shared-flow-failure'));if(options.layoutFailure){const p=node('p',options.layoutFailure,'shared-flow-failure');p.append(action('Reload layout',options.reloadLayout));review.append(p);}workspace.prepend(review);
  $('zoom-fit').textContent='Centre';$('zoom-fit').setAttribute('aria-label','Centre at readable size');document.querySelector('.canvas-pan-hint')?.remove();
  $('canvas-status-legend')?.remove();const legend=node('div','','canvas-status-legend');legend.id='canvas-status-legend';legend.setAttribute('role','note');legend.setAttribute('aria-label','Step status key');legend.append(node('strong','Step status'));
  const statuses=[['DRAFT','Draft','○'],['READY_TO_TEST','Ready to test','○'],['NEEDS_ATTENTION','Needs information','!']];
  if(options.openContractRune)statuses.push(['CONTRACT_APPROVED','Part of approved contract','✓']);
  else statuses.splice(2,0,['TEST_PASSED','Test passed','✓'],['TEST_FAILED','Test failed','×']);
  for(const [code,label,symbol]of statuses){
   const item=node('span','','canvas-status-key');item.dataset.checkStatus=code;
   const dot=node('span',symbol,'canvas-key-symbol');dot.setAttribute('aria-hidden','true');
   item.append(dot,node('span',label));legend.append(item);
  }
  if(!options.openContractRune)legend.append(node('span','Human review is shown separately','canvas-review-key'));
  workspace.append(legend);workspace.style.setProperty('--canvas-footer-height',(legend.offsetHeight+14)+'px');
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.id='step-edges';svg.classList.add('shared-flow-wires','implicit-flow-wires');svg.setAttribute('role','group');svg.setAttribute('aria-label','Step order and connections between steps');board.append(svg);const measure=node('div','','board-flow implicit-layout');measure.setAttribute('aria-hidden','true');board.append(measure);
  if(!steps.length&&!options.readOnly){
   const empty=node('div','','implicit-empty fr-empty-studio');
   const add=action('+ Add step',options.add,'native-empty primary canvas-add-component');
   add.disabled=locked;
   empty.append(FrielDesign.sketch(0,'canvas'),node('h2','Add your first step'),node('p','Start with an input, decision or calculation.'),add);
   board.append(empty);
  }
  const fallbackDefinition=window.FrielStepCardDefinitions.originals(subject,options.order,effective),definitions=new Map(steps.map(step=>[step.occurrenceId,options.cardDefinition?.(step)||fallbackDefinition(step)]));
  function inspectStep(step,mode=''){inspect(step.occurrenceId,mode);paint(options);options.afterPaint?.();}
  function componentInformation(step,definition){
   const section=node('section','','canvas-component-information'),head=node('div','','canvas-information-heading');head.append(node('h4',inspectionMode==='state'?'Expected information':inspectionMode==='definition-inputs'?'All inputs':'Output details'),action('Close',()=>{inspection=null;inspectionMode='';paint(current);current.afterPaint?.();}));section.append(head);
   if(options.inspectBody?.(section,step,inspectionMode))return section;
   if(inspectionMode==='definition-inputs'){for(const port of definition.inputs)section.append(node('strong',port.name),node('p',port.source||'To confirm'));}
   else if(inspectionMode==='definition-output'){section.append(node('p',definition.output.shape));for(const field of definition.output.fieldDetails||definition.output.fields||[])section.append(node('p',typeof field==='string'?field:field.name+' · '+field.shape));}
   else {const state=definition.state||{};section.append(node('p',state.qualifier||'Design preview'),node('p',state.note||''));for(const row of state.allRetained?.()||state.retains||[])section.append(node('p',row.step+' · '+row.name));}
   return section;
  }
  function editField(card,step,field,display){
   const editing=tileEdit?.id===step.occurrenceId&&tileEdit.field===field;
   const control=action(display||'Add description',()=>{if(tileEdit?.pending)return;if(tileEdit)throw Error('Save or cancel your changes to this step first.');tileEdit={id:step.occurrenceId,field,value:field==='name'?step.name||'':options.descriptionText?.(step)??options.businessRule?.(step)??'',pending:false,error:''};tileEdit.initial=tileEdit.value;paint(current);current.afterPaint?.();workspace.querySelector('.canvas-tile-editor input, .canvas-tile-editor textarea')?.focus();},field==='name'?'board-open shared-component-title':'canvas-tile-description');
   control.disabled=locked;control.title=field==='name'?'Click to rename':'Click to edit description';control.setAttribute('aria-label',(field==='name'?'Rename ':'Edit description for ')+(step.name||'component'));control.dataset.flowFocus=(field==='name'?'component/':'description/')+step.occurrenceId;
   if(!editing){card.append(control);return control;}
   const state=tileEdit,form=node('form','','canvas-tile-editor'),input=node(field==='name'?'input':'textarea');input.value=state.value;input.maxLength=field==='name'?120:600;if(field==='description')input.rows=3;input.setAttribute('aria-label',field==='name'?'Step name':'Step description');input.disabled=state.pending;const grow=()=>{if(field==='description'){input.style.height='auto';input.style.height=Math.max(90,input.scrollHeight||90)+'px';}};input.addEventListener('input',()=>{state.value=input.value;state.error='';grow();});requestAnimationFrame(grow);
   const restoreFocus=()=>workspace.querySelector('[data-flow-focus="'+CSS.escape(control.dataset.flowFocus)+'"]')?.focus({preventScroll:true});
   const cancel=()=>{if(state.pending)return;tileEdit=null;paint(current);current.afterPaint?.();restoreFocus();};
   const save=async()=>{if(state.pending||current.locked)return;if(field==='name'&&!state.value.trim()){state.error='Enter a step name.';paint(current);current.afterPaint?.();workspace.querySelector('.canvas-tile-editor input')?.focus();return;}
    state.pending=true;state.error='';paint(current);current.afterPaint?.();try{await (field==='name'?options.saveName(step,state.value.trim()):options.saveDescription(step,state.value,state.initial));if(tileEdit===state)tileEdit=null;}catch(error){if(tileEdit===state){state.pending=false;state.error=error.message||String(error);}}if(current&&(tileEdit?.id===state.id||!tileEdit)){paint(current);current.afterPaint?.();if(!tileEdit)restoreFocus();}};
   form.addEventListener('submit',event=>{event.preventDefault();save();});form.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}if(field==='description'&&event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();save();}});
   const actions=node('div','','canvas-tile-editor-actions'),saveButton=action(state.pending?'Saving…':'Save',save,'primary'),cancelButton=action('Cancel',cancel);saveButton.disabled=state.pending;cancelButton.disabled=state.pending;actions.append(saveButton,cancelButton);form.append(input,actions);if(state.error){const error=node('p',state.error,'field-error');error.setAttribute('role','alert');form.append(error);}card.append(form);return control;
  }
  function reorderHandle(card,step){
   const handle=action('⠿',()=>{},'canvas-tile-grip');handle.title='Drag to reorder · Alt + Left / Right to move';handle.setAttribute('aria-label','Reorder '+(step.name||'component'));handle.setAttribute('aria-keyshortcuts','Alt+ArrowLeft Alt+ArrowRight');handle.disabled=locked||!!options.readOnly||steps.length<2;handle.hidden=!!options.readOnly;handle.dataset.flowFocus='reorder/'+step.occurrenceId;
   const finish=(event,cancel=false)=>{if(!drag||event.pointerId!==drag.pointer)return;const state=drag;drag=null;handle.releasePointerCapture?.(event.pointerId);board.querySelectorAll('.is-dragging,.drop-before,.drop-after').forEach(c=>c.classList.remove('is-dragging','drop-before','drop-after'));if(!cancel&&state.moved&&state.to!==state.from&&current===options&&!options.locked)Promise.resolve(options.move(step.occurrenceId,state.to-state.from)).catch(options.error);};
   handle.addEventListener('pointerdown',event=>{if(event.button!==0||locked||tileEdit||steps.length<2)return;event.preventDefault();event.stopPropagation();drag={pointer:event.pointerId,from:steps.indexOf(step),to:steps.indexOf(step),x:event.clientX,y:event.clientY,moved:false};handle.setPointerCapture?.(event.pointerId);});
   handle.addEventListener('pointermove',event=>{if(!drag||event.pointerId!==drag.pointer)return;event.preventDefault();if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<6&&!drag.moved)return;drag.moved=true;card.classList.add('is-dragging');const others=[...board.querySelectorAll('[data-component]')].filter(c=>c!==card);let slot=0;for(const c of others){const r=c.getBoundingClientRect();if(event.clientX>r.left+r.width/2)slot++;c.classList.remove('drop-before','drop-after');}drag.to=slot;if(others.length){const target=others[Math.min(slot,others.length-1)];target.classList.add(slot===others.length?'drop-after':'drop-before');}});
   handle.addEventListener('pointerup',event=>finish(event));handle.addEventListener('pointercancel',event=>finish(event,true));handle.addEventListener('lostpointercapture',event=>finish(event,true));handle.addEventListener('keydown',event=>{if(event.key==='Escape'&&drag){event.preventDefault();finish({pointerId:drag.pointer},true);}if(event.altKey&&['ArrowLeft','ArrowRight'].includes(event.key)){event.preventDefault();if(!locked&&!tileEdit)Promise.resolve(options.move(step.occurrenceId,event.key==='ArrowLeft'?-1:1)).catch(options.error);}});return handle;
  }
  function tileActions(card,step,definition){
   const footer=node('div','','shared-component-footer'),missing=definition.expectedInputs||['Calculation not finished','Choose a calculation'].includes(definition.badge)||!step.function&&!definition.actionLabel?.includes('grouped')&&!definition.observation;
   if(step.function?.kind==='definition')footer.append(node('span','Function drafted','canvas-draft-available'));
   const title=options.checkingSequence?'Checking saved step…':options.openCardStep?definition.actionLabel||'Open function':missing?(sessionStorage.getItem('friel.parked.'+options.subject?.packageId+'.'+step.occurrenceId)?'Resume draft':'Create function'):definition.actionLabel||'Open function';
   const main=action(title,()=>{
    if(options.checkingSequence||current!==options)return;
    if(tileEdit)throw Error('Save or cancel your changes before opening the step.');
    return options.openCardStep?options.openCardStep(step):missing?options.create(step,true):options.open(step);
   },'step-definition-open primary');
   main.disabled=locked||!!options.checkingSequence;main.dataset.flowFocus='function/'+step.occurrenceId;footer.append(main);card.append(footer);

  }
  for(const step of steps){
   const definition=definitions.get(step.occurrenceId);
   const id=step.occurrenceId,card=node('article','','native-component shared-component step-flow-card implicit-function friel-definition-card compact-component-tile canvas-expandable-tile fr-card');
   card.dataset.component=id;card.dataset.canvasTint=tints[id];card.style.setProperty('--friel-node-tint',tints[id]);
   const go=()=>chooseStep(step);
   const header=node('div','','implicit-card-heading');header.append(node('span','Step '+String(options.order.indexOf(step.occurrenceId)+1),'shared-flow-kicker'));const assessment=options.assessment?.steps?.find(row=>row.occurrenceId===step.occurrenceId)?.status;if(assessment){card.dataset.checkStatus=assessment.code;const symbol=node('span',({CHECKED:'✓',NEEDS_ATTENTION:'!',PROBLEM:'×',NOT_CHECKED:'○'})[assessment.code]||'!','composer-tile-status');symbol.setAttribute('role','img');symbol.setAttribute('aria-label',assessment.code==='NOT_CHECKED'?(step.kind==='observation'?'Input defined':'Function drafted'):assessment.label||'Needs attention');symbol.title=symbol.getAttribute('aria-label');header.append(symbol);}
   const expand=action('Details',go,'canvas-tile-expand');
   expand.setAttribute('aria-label','Inspect '+step.name);expand.dataset.flowFocus='expand/'+id;
   expand.setAttribute('aria-expanded',String(inspection===id));
   if(inspection===id)expand.setAttribute('aria-controls','fr-inspector');
   const remove=action('',()=>{if(tileEdit)throw Error('Save or cancel your changes before removing a step.');return options.remove(step.occurrenceId);},'canvas-tile-delete');remove.title='Remove step';remove.setAttribute('aria-label','Delete '+(step.name||'component'));remove.disabled=locked||!!options.readOnly;remove.hidden=!!options.readOnly;
   header.prepend(reorderHandle(card,step));header.append(expand);card.append(header);
   remove.className='fr-delete';remove.textContent='Remove step';remove.title='Remove step';
   stepControls.set(id,remove);
   const open=action(step.name||'Unnamed step',go,'board-open shared-component-title');open.dataset.flowFocus='component/'+step.occurrenceId;card.append(open);open.addEventListener('focus',()=>options.reveal?.(step.occurrenceId));
   open.addEventListener('keydown',event=>{const at=steps.indexOf(step),next=event.key==='ArrowRight'?Math.min(steps.length-1,at+1):event.key==='ArrowLeft'?Math.max(0,at-1):event.key==='Home'?0:event.key==='End'?steps.length-1:null;if(next!==null){event.preventDefault();board.querySelector('[data-component="'+CSS.escape(steps[next].occurrenceId)+'"] .shared-component-title')?.focus({preventScroll:true});}});
   card.classList.toggle('fr-current',id===inspection);
   const model=readStep(step);
   const issue=options.connections?.get(id)?.[0];
   if(issue){
    card.classList.add('fr-connection-issue');
    const notice=node('p','Check connection','fr-connection-label');notice.title=issue.message;card.append(notice);
   }
   const observed=step.kind==='observation'||step.observation;
   open.prepend(FrielDesign.icon(observed?'SquarePen':step.step?.rune?'Calculator':'SquarePen',19));
   if(model.description&&model.description!==step.name&&model.description!=='Calculate '+step.step?.rune?.output?.name&&model.description!=='Describe what this step does.')card.append(node('p',model.description,'fr-description'));
   card.append(outputLabel(model));
   card.addEventListener('click',event=>{if(!event.target.closest('button,a,input,select,textarea,summary,details,form'))go();});
   card.addEventListener('keydown',event=>{if(event.key==='Escape'&&inspection===id){event.preventDefault();closeReview();}});
   tileActions(card,step,definition);
   if(card.querySelector('.shared-component-footer'))card.querySelector('.shared-component-footer').prepend(expand);
   board.append(card);
  }
  function placeCards(){const footer=$('canvas-status-legend');if(footer)workspace.style.setProperty('--canvas-footer-height',(footer.offsetHeight+14)+'px');let x=36;for(const card of board.querySelectorAll('[data-component]')){positions[card.dataset.component]={x:x/projection.x,y:16};const p=displayPoint(positions[card.dataset.component]);card.style.left=p.x+'px';card.style.top=p.y+'px';x+=card.offsetWidth+126;}dimensions();options.layout();draw();}
  placeCards();cardResize?.disconnect();if(typeof ResizeObserver!=='undefined'){cardResize=new ResizeObserver(()=>{if(current===options&&document.body.dataset.view==='composition')placeCards();});for(const card of board.querySelectorAll('[data-component]'))cardResize.observe(card);}
  function showInspector(){
   $('shared-flow-inspector')?.remove();if(!inspection||byId.has(inspection))return;const panel=node('aside','','shared-flow-inspector');panel.id='shared-flow-inspector';panel.setAttribute('aria-label','Step details');panel.dataset.component=inspection;const close=action('Close',()=>{const id=inspection,trigger=inspectionTrigger||'component/'+id;inspection=null;inspectionMode='';inspectionTrigger='';panel.remove();board.querySelector('[data-flow-focus="'+CSS.escape(trigger)+'"]')?.focus({preventScroll:true});options.layout();draw();},'shared-inspector-close'),head=node('div','','shared-inspector-heading');head.append(node('h3',inspectionMode==='state'?'Expected information · '+(byId.get(inspection)?.name||'Step'):inspectionMode==='definition-inputs'?'Inputs · '+(byId.get(inspection)?.name||'Step'):inspectionMode==='definition-output'?'Output · '+(byId.get(inspection)?.name||'Step'):inspection==='inputs'?'Contract inputs':inspection==='connections'?'Where values come from':byId.get(inspection)?.name||'Component'),close);panel.append(head);const body=node('div','','shared-inspector-body');panel.append(body);workspace.append(panel);panel.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();close.click();}});
   const selectedStep=byId.get(inspection);
   if(options.inspectBody?.(body,selectedStep,inspectionMode||inspection)){}else if(inspectionMode==='definition-inputs'||inspectionMode==='definition-output'){const definition=definitions.get(inspection),inputs=inspectionMode==='definition-inputs';body.append(node('h4',inputs?'Inputs':'Output'),node('p','Definition only · no test values','shared-inspector-note'));const rows=inputs?definition.inputs:definition.output.fieldDetails||[],list=node('div');if(!inputs)body.append(node('p',definition.output.name+' · '+definition.output.shape+(definition.output.optional?' · Optional':'')));body.append(list);let count=0;const more=action('Show more '+(inputs?'inputs':'fields'),append,'step-definition-more');function append(){more.remove();for(const row of rows.slice(count,count+20)){const section=node('section','','shared-inspector-input');section.append(node('strong',row.name),node('p',(inputs?row.source:row.shape)+(row.optional?' · Optional':'')));list.append(section);}count+=20;if(count<rows.length)list.append(more);}if(rows.length)append();else if(inputs)body.append(node('p','No declared inputs.'));}else if(inspectionMode==='state'){const definition=definitions.get(inspection),state=definition?.state;if(state){body.append(node('h4','Expected information after this step'),node('p',state.qualifier,'shared-inspector-note'),node('h4',state.addsLabel||'Adds'),node('p',state.adds));if(state.note)body.append(node('p',state.note,'shared-inspector-note'));body.append(node('h4','Results used by this calculation'));const all=state.allRetained?.()||state.retains||[];let count=0;const list=node('div');body.append(list);function append(){more?.remove();for(const row of all.slice(count,count+20))list.append(node('p',row.step+' · '+row.name));count+=20;if(count<all.length)list.append(more);}const more=action('Show more results',append,'step-definition-more');if(all.length)append();else body.append(node('p','No results from other calculations have been selected.'));}}else if(inspection==='inputs'){body.append(node('p','Inputs are provided at runtime unless a function output is connected.','shared-inspector-note'));let count=0;for(const step of steps){const items=effective.filter(e=>e.step===step&&(!e.source||e.source.kind==='input'));if(!items.length)continue;count+=items.length;const section=node('section','','shared-inspector-input');section.append(node('h4',step.name));for(const item of items){const row=node('div','','implicit-input-line');row.append(node('span',item.port.name),node('small','Provided at runtime'));section.append(row);}body.append(section);}if(!count)body.append(node('p','No runtime inputs.'));}
   else if(inspection==='connections'){body.append(node('p','Review where each value should come from before applying these proposals. Other values are supplied when you try an example.','shared-inspector-note'));for(const p of proposals){const section=node('section','','shared-inspector-input'),label=node('label','','shared-proposal-choice'),check=node('input');check.type='checkbox';check.checked=chosen.has(p.id);check.disabled=locked;check.setAttribute('aria-label','Include '+p.sourceLabel);check.addEventListener('change',()=>options.toggle(p.id,check.checked));label.append(check,node('strong',p.sourceLabel));section.append(label);for(const t of p.targets)section.append(node('p','→ '+t.componentName+' · '+t.inputName));const why=node('details');why.append(node('summary','Why this information source'),node('p',p.reason));section.append(why);body.append(section);}if(proposals.length){const apply=action(options.applying?'Saving…':'Apply proposed information sources',options.apply,'primary shared-flow-apply');apply.disabled=locked||!chosen.size;body.append(apply);}else body.append(node('p',options.loading?'Checking connections…':'No proposed information sources.'));
    const savedOutput=saved.filter(b=>b.source.kind==='output');if(savedOutput.length){const details=node('details');details.append(node('summary','Saved information sources · '+savedOutput.length));for(const b of savedOutput)details.append(node('p',options.sourceLabel(b.source)+' → '+(byId.get(b.destination.occurrenceId)?.name||'Unavailable function')));body.append(details);}const unresolved=model?.unresolved||[];if(unresolved.length){const d=node('details');d.append(node('summary','Requirements to review · '+unresolved.length));for(const r of unresolved)d.append(node('h4',r.componentName+(r.inputName?' · '+r.inputName:'')),node('p',r.reason));body.append(d);}
   }else{const step=byId.get(inspection);if(!step)return;body.append(node('h4','Needs'));for(const port of step.step?.rune.inputs||[]){const item=effective.find(e=>e.step===step&&e.port===port),row=node('section','','shared-inspector-input');row.dataset.input=port.id;row.append(node('h4',port.name),node('p',item?.source?(item.proposal?'Proposed · ':'')+(item.source.kind==='input'?'You supply this value · ':item.source.kind==='output'?'From ':'')+options.sourceLabel(item.source):'Choose where this value comes from','shared-input-source'));const change=action('Change where this value comes from',()=>options.source(step,port));change.disabled=locked;row.append(change);body.append(row);}body.append(node('h4','Produces'),node('p',definition.output.name),node('p',definition.output.shape,'shared-inspector-note'));const buttons=node('div','','shared-inspector-actions');if(step.step?.rune)buttons.append(action('Open function',()=>options.open(step),'primary'),action('Use output as final result',()=>options.output(step)));buttons.append(action(step.function?'Change function':'Create function',()=>options.create(step)),action('Rename step',()=>options.rename(step)),action('Edit description',()=>options.description(step)),action('Move earlier',()=>options.move(step.occurrenceId,-1)),action('Move later',()=>options.move(step.occurrenceId,1)),action('Remove step',()=>options.remove(step.occurrenceId)));buttons.querySelectorAll('button').forEach(b=>b.disabled=locked);body.append(buttons);options.capability?.(body,step);}
   if(locked)body.querySelectorAll('button,input,select,textarea').forEach(control=>control.disabled=true);
   requestAnimationFrame(()=>{if(panel.isConnected){options.layout();options.reveal?.(inspection);draw();}});
  }
  installReview();current.showInspector=showInspector;current.placeCards=placeCards;showInspector();if(focus)workspace.querySelector('[data-flow-focus="'+CSS.escape(focus)+'"]')?.focus({preventScroll:true});
 }
 function endpoints(edge){const a=positions[edge.from]&&displayPoint(positions[edge.from]),b=positions[edge.to]&&displayPoint(positions[edge.to]),board=$('navigator-board'),from=board.querySelector('[data-component="'+edge.from+'"]'),to=board.querySelector('[data-component="'+edge.to+'"]');if(!a||!b||!from||!to)return null;return {h:true,x1:a.x+from.offsetWidth,y1:a.y+(edge.sequence?74:from.offsetHeight-22),x2:b.x,y2:b.y+(edge.sequence?74:to.offsetHeight-22)};}
 function routing(edge){const p=endpoints(edge);if(!p)return null;if(edge.sequence)return {d:`M${p.x1} ${p.y1} H${p.x2}`,point:{x:(p.x1+p.x2)/2,y:p.y1}};const peers=[...new Set(edges.filter(e=>{const a=positions[e.from],b=positions[e.to],c=positions[edge.from],d=positions[edge.to];return a&&b&&Math.abs((p.h?a.x:a.y)-(p.h?c.x:c.y))<32&&Math.abs((p.h?b.x:b.y)-(p.h?d.x:d.y))<32;}).map(e=>e.from))].sort(),gap=p.h?p.x2-p.x1:p.y2-p.y1,offset=(peers.indexOf(edge.from)-(peers.length-1)/2)*Math.min(12,Math.max(2,(Math.abs(gap)-40)/Math.max(1,peers.length-1))),middle=(p.h?(p.x1+p.x2):(p.y1+p.y2))/2+offset,segments=p.h?[[p.x1,p.y1,middle,p.y1],[middle,p.y1,middle,p.y2],[middle,p.y2,p.x2,p.y2]]:[[p.x1,p.y1,p.x1,middle],[p.x1,middle,p.x2,middle],[p.x2,middle,p.x2,p.y2]];let blocked=gap<40;
  for(const [id,point]of Object.entries(positions)){if(id===edge.from||id===edge.to)continue;const card=$('navigator-board').querySelector('[data-component="'+id+'"]');if(!card)continue;const shown=displayPoint(point),l=shown.x-12,r=shown.x+card.offsetWidth+12,t=shown.y-12,b=shown.y+card.offsetHeight+12;for(const [x,y,u,v]of segments)if(x===u?x>l&&x<r&&Math.max(y,v)>t&&Math.min(y,v)<b:y>t&&y<b&&Math.max(x,u)>l&&Math.min(x,u)<r)blocked=true;}
  if(!blocked)return {d:p.h?`M${p.x1} ${p.y1} H${middle} V${p.y2} H${p.x2}`:`M${p.x1} ${p.y1} V${middle} H${p.x2} V${p.y2}`,point:p.h?{x:middle,y:(p.y1+p.y2)/2}:{x:(p.x1+p.x2)/2,y:middle}};
  const bounds=Object.entries(positions).map(([id,v])=>{const card=$('navigator-board').querySelector('[data-component=\"'+CSS.escape(id)+'\"]'),point=displayPoint(v);return {x:point.x+(card?.offsetWidth||420),y:point.y+(card?.offsetHeight||500)};}),lane=p.h?Math.max(...bounds.map(v=>v.y))+32+(edges.indexOf(edge)%4)*12:Math.max(...bounds.map(v=>v.x))+32+(edges.indexOf(edge)%4)*12;
  return {d:p.h?`M${p.x1} ${p.y1} H${p.x1+22} V${lane} H${p.x2-22} V${p.y2} H${p.x2}`:`M${p.x1} ${p.y1} V${p.y1+22} H${lane} V${p.y2-22} H${p.x2} V${p.y2}`,point:p.h?{x:(p.x1+p.x2)/2,y:lane}:{x:lane,y:(p.y1+p.y2)/2}};
 }
 function edgeNote(edge,point){if(document.body.dataset.view!=='composition')edge=null;let note=$('flow-connection-note');if(!edge||!point){note?.remove();return;}if(!note){note=node('div','','readable-connection-note');note.id='flow-connection-note';note.setAttribute('role','tooltip');document.body.append(note);}const from=current.subject.steps.find(s=>s.occurrenceId===edge.from),to=current.subject.steps.find(s=>s.occurrenceId===edge.to);note.replaceChildren(node('strong',edge.sequence?'Next step':from?.step?.rune.output?.name||current.sourceLabel(edge.source)),node('span',edge.sequence?(current.sequence?'Step '+String(current.order.indexOf(edge.to)+1).padStart(2,'0')+' can use earlier results':'Step order · Review input sources separately'):'Supplies '+(to?.name||'function')+' · '+edge.name));const board=$('navigator-board'),r=board.getBoundingClientRect(),scale=r.width/board.offsetWidth;note.style.left=Math.max(12,Math.min(innerWidth-300,r.left+point.x*scale-140))+'px';note.style.top=Math.max(72,Math.min(innerHeight-100,r.top+point.y*scale-100))+'px';}
 let viewportFramePending=false;window.addEventListener?.('resize',()=>{if(!current||document.body.dataset.view!=='composition'||viewportFramePending)return;viewportFramePending=true;requestAnimationFrame(()=>{viewportFramePending=false;if(current&&document.body.dataset.view==='composition'){current.placeCards?.();current.frame?.();}});});
 const viewObserver=new MutationObserver(()=>{if(document.body.dataset.view!=='composition')edgeNote(null);});viewObserver.observe(document.body,{attributes:true,attributeFilter:['data-view']});
 document.addEventListener('keydown',event=>{if(event.key==='Escape'){selectedEdge=null;hoverEdge=null;edgeNote(null);}});
 function dataPathLabel(edge){
  if(!edge.source||edge.proposed||edges.length>6)return '';
  const name=current.subject.steps.find(i=>i.occurrenceId===edge.from)?.step?.rune.output?.name;
  return name&&name.length<35?name:'Earlier result'
 }
 function draw(){const board=$('navigator-board'),svg=$('step-edges');if(!current||!svg||!board.classList.contains('implicit-flow-board'))return;svg.replaceChildren();svg.setAttribute('viewBox','0 0 '+board.offsetWidth+' '+board.offsetHeight);svg.setAttribute('width',board.offsetWidth);svg.setAttribute('height',board.offsetHeight);const ns=svg.namespaceURI,defs=document.createElementNS(ns,'defs'),marker=document.createElementNS(ns,'marker');marker.id='implicit-arrow';for(const [k,v]of Object.entries({viewBox:'0 0 10 10',refX:'9',refY:'5',markerWidth:'5',markerHeight:'5',orient:'auto-start-reverse'}))marker.setAttribute(k,v);const arrow=document.createElementNS(ns,'path');arrow.setAttribute('d','M0 0 L10 5 L0 10z');arrow.setAttribute('fill','#438371');marker.append(arrow);defs.append(marker);svg.append(defs);
  for(const edge of edges){const p=endpoints(edge);if(!p)continue;const id=key(edge),r=routes[id]&&displayPoint(routes[id]),automatic=routing(edge),d=r?(p.h?`M${p.x1} ${p.y1} H${r.x} V${r.y} H${p.x2-22} V${p.y2} H${p.x2}`:`M${p.x1} ${p.y1} V${p.y1+22} H${r.x} V${r.y} H${p.x2} V${p.y2}`):automatic.d;const path=document.createElementNS(ns,'path');path.setAttribute('d',d);path.setAttribute('class','shared-flow-wire '+(edge.sequence?'is-sequence':'output')+(edge.proposed?' is-proposed':''));path.setAttribute('marker-end','url(#implicit-arrow)');path.dataset.sourceKind=edge.sequence?'sequence':'output';path.dataset.proposed=String(edge.proposed);path.dataset.connection=id;path.setAttribute('role','button');path.setAttribute('tabindex','0');path.setAttribute('aria-label',edge.sequence?'Next step · '+current.subject.steps.find(s=>s.occurrenceId===edge.to)?.name:(edge.proposed?'Proposed':'Saved')+' connection to '+current.subject.steps.find(s=>s.occurrenceId===edge.to)?.name+' · '+edge.name);const note=()=>edgeNote(edge,r||automatic.point);const show=()=>{selectedEdge=id;note();};path.setAttribute('aria-describedby','flow-connection-note');path.addEventListener('pointerenter',()=>{hoverEdge=id;note();});path.addEventListener('pointerleave',()=>{hoverEdge=null;if(!selectedEdge)edgeNote(null);});path.addEventListener('focus',()=>{hoverEdge=id;note();});path.addEventListener('blur',()=>{hoverEdge=null;if(!selectedEdge)edgeNote(null);});path.addEventListener('click',show);path.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();show();}});svg.append(path);
   if(edge.sequence||dataPathLabel(edge)){const label=document.createElementNS(ns,'text');label.setAttribute('x',automatic.point.x);label.setAttribute('y',automatic.point.y-12);label.setAttribute('text-anchor','middle');label.setAttribute('class','flow-sequence-label');label.setAttribute('aria-hidden','true');label.textContent=edge.sequence?(current.handoff?.(edge)||'Then'):dataPathLabel(edge);svg.append(label);}
  }const noted=edges.find(e=>key(e)===(hoverEdge||selectedEdge));edgeNote(noted,noted&&(routes[key(noted)]?displayPoint(routes[key(noted)]):routing(noted).point));
 }
 return{paint,draw,inspect,destroy,finishReview:()=>current?.finishReview?.(),refresh:()=>current?.placeCards?.(),snapshot:()=>current?copy(geometry()):null,openConnections:()=>{inspect('connections');current?.showInspector();}};
};

/* Native dataflow adapter for Friel's existing Workspace, canvas and Run page. */
window.FrielNativeComposition=H=>{
 'use strict';
 const $=id=>document.getElementById(id),clone=v=>structuredClone(v),uid=()=>crypto.randomUUID();
 const el=(tag,content='',cls='')=>{const e=document.createElement(tag);e.textContent=content;e.className=cls;return e;};
 let planOwner='',planning=null,planningLoading=false;
 let draftOwner='',draftState=null,draftLoading=false,draftTimer=null,draftStarting=false,draftSerial=0;const narrativeOpen=new Set();
  let connectStart=null,suppressConnectionClick=false,runSubjectChanged=false,canvasKey='',fitRequest=0,pendingCanvasFit=null,fitQueued=false;
 let runtimePreview=null,runtimePending=null;
 let runView=null,submittedInputs=null,runJob=null,submitting=false,progressNotice='',failureRunId=null,loadingHistory=false;const detailCache=new Map();
 let view=null,selected='',order=[],epoch=0,flight=Promise.resolve(),busy=0,run=null,runEpoch=0,sampleValues={},sampleGeneration=0,renderedGeneration=0,pendingOutput=null,saveFailure=null,lastEdit=null;
 const runePage=window.FrielManualCode({api:H.api,json:H.json,subject:()=>view,workflow:()=>workflowPage?.current(),settle:async()=>{await flight;await workflowPage?.settle?.();},showView:H.showView,back:id=>{if(id&&view?.steps.some(s=>s.occurrenceId===id)){selected=id;sharedFlow.inspect(id);}render();},review:(step,selection,mode)=>reviewFunction(step,selection,mode),cleanup:()=>cleanupDialog(),cleanupInfo:()=>cleanupInfo()});
 const sharedFlow=window.FrielComposerFlow();
 const guide=window.FrielComposerGuide?.({api:H.api,json:H.json,tell:H.tell,render:()=>document.body.dataset.workflowTest==='true'?workflowPage?.refreshPresentation?.():paintSharedFlow(),inspect:(id,mode='')=>{selected=id;sharedFlow.inspect(id,mode);paintSharedFlow();revealCanvasStep(id);},reveal:revealCanvasStep});
 const assisted=()=>!!(view&&draftOwner===view.packageId&&draftState?.available);
 const workflowPage=window.FrielWorkflowUI?.({assisted,api:H.api,json:H.json,settle:()=>flight,render:paintSharedFlow,showView:H.showView,back:render,openLogicReview:H.openLogicReview,legacyTest:()=>openRun({legacy:true}),revealStep:()=>{if(!pendingWorkflowInspection||pendingWorkflowInspection.compositionId!==view?.packageId||document.body.dataset.view!=='composition')return;const id=pendingWorkflowInspection.occurrenceId;pendingWorkflowInspection=null;if(!view.steps.some(step=>step.occurrenceId===id))return;selected=id;sharedFlow.inspect(id);paintSharedFlow();revealCanvasStep(id);},geometry:()=>sharedFlow.snapshot(),tell:H.tell,guide,inspectStep:id=>{if(!view?.steps.some(step=>step.occurrenceId===id))return;selected=id;sharedFlow.inspect(id);render();revealCanvasStep(id);}});
 let restoredViewport=null,allowInitialFit=true,pendingWorkflowInspection=null;
 let canvasLayout=null,canvasSaving=false,canvasFailure='',canvasSave=Promise.resolve();let sharedState={stamp:'',model:null,chosen:new Set(),loading:false,failure:''},sharedSerial=0,sharedApplying=false;
 const route=()=>'/api/workbench/compositions/'+view.packageId;
 const call=(path,method='GET',body)=>H.api(path,body===undefined?undefined:H.json(method,body));
 const exampleJourney=window.FrielContractTests.create({api:call,tell:H.tell});
 const exampleSaveRequests=new Map(),savedExampleCounts=new Map();
 function exampleContext(){
  const subject=runView||view,source=wholeResultSource(subject)||subject?.instruction?.exports?.[0]?.source,step=subject?.steps?.find(s=>s.occurrenceId===source?.occurrenceId);
  const locals=step?.step?.rune?.localTypes||[];let port=step?.step?.rune?.output;
  for(const field of source?.fieldPath||[]){let type=locals.find(t=>t.id===port?.type);for(let n=0;n<16&&type?.kind==='typeAlias';n++)type=locals.find(t=>t.id===type.type);port=type?.fields?.find(p=>p.id===field);}
  return {manualOnly:!assisted(),savedCount:savedExampleCounts.get(view?.packageId)||0,kind:'composition',id:view?.packageId,revision:view?.packageRevision,hash:view?.contentHash,name:view?.composition?.name||'Operation',subject:clone(subject),valueSteps:clone(subject.steps),ready:!!subject&&(subject.validation.ready||!!wholeResultSource(subject))&&!runSubjectChanged&&!testRefreshError&&!setupPending,setup:(subject?.validation?.findings||[]).filter(f=>!(wholeResultSource(subject)&&f.code==='INCOMPLETE-001'&&f.message==="Choose the composition's final output.")).map(f=>findingMessage(f)),finalLabel:port?.name||'Overall result needs choosing',finalContract:port,finalLocalTypes:locals,fields:(subject?.inputContracts||[]).filter(input=>inputConsumers(subject,input).length).map(input=>({id:input.id,name:input.name,contract:input.port,localTypes:input.localTypes||[]}))};
 }
 function editExampleInputs(parent,example,onChange,options={}){
  const inputs=clone(example.inputs||{}),subject=runView||view;
  for(const input of subject.inputContracts.filter(input=>inputConsumers(subject,input).length)){
   const field=el('section','','example-input'),p={...input.port,id:input.id,name:input.name},state={id:input.id,featureProfile:'native-local/5',step:{rune:{inputs:[p],localTypes:input.localTypes||[],output:p,aliases:[],conditions:[],postconditions:[],additions:[],set:{expression:{kind:'hole'}}}}};
   const editor=scalarHelpers(state);editor.testFields(field,inputs,rebuild=>{const errors={};for(const fact of subject.inputContracts.filter(f=>inputConsumers(subject,f).length)){const value=inputs[fact.id];let type=fact.port?.type;for(let n=0;n<16;n++){const alias=fact.localTypes?.find(t=>t.id===type&&t.kind==='typeAlias');if(!alias)break;type=alias.type;}if(value!==undefined&&typeof value!=='object'&&['number','int'].includes(type)&&!new RegExp(type==='int'?'^-?(?:0|[1-9][0-9]{0,8})$':'^-?[0-9]+(?:\\.[0-9]+)?$').test(String(value)))errors[fact.id]='Enter a valid '+(type==='int'?'whole number':'decimal value')+' for '+fact.name+'.';if(value===null&&type==='boolean')errors[fact.id]='Choose Yes or No for '+fact.name+'.';}onChange(clone(inputs),{rebuild,errors});});if(options.disabled)field.querySelectorAll('button,input,textarea,select').forEach(control=>control.disabled=true);parent.append(field);
  }
 }
 function mountExampleJourney(){
  if(!exampleJourney||!runView||document.body.dataset.view!=='run'||document.body.dataset.workflowTest==='true')return;
  exampleJourney.mount({container:$('composer-run-dialog'),key:'composition/'+view.packageId,context:exampleContext,values:()=>clone(sampleValues),setValues:inputs=>{sampleValues=clone(inputs);sampleGeneration++;inputForms();},renderEdit:editExampleInputs,
   runOne:async (example,onProgress)=>{
    if(runJob||submitting||refreshingSetup||loadingHistory||runSubjectChanged||testRefreshError)throw Error('Check the current test status or refresh this operation before starting another example.');
    const before=exampleContext(),previousRunId=run?.runId,semantic=clone({context:resultSelectionContext(runView),steps:runView.steps,inputContracts:runView.inputContracts});
    sampleValues=clone(example.inputs||{});sampleGeneration++;inputForms();await execute(onProgress);
    if(runJob||submitting||!run||activeStatus(run.status)||run.runId===previousRunId||!sameRunSubject(run,runView)||!sameTestResult(run,runView)||!sameReference(run.inputs||{},testInputValues(runView,example.inputs||{})))throw Error(progressNotice||'The test status could not be confirmed. Check the recorded request before starting another example.');
    const after=exampleContext(),unchanged=sameReference(semantic,{context:resultSelectionContext(runView),steps:runView.steps,inputContracts:runView.inputContracts});
    if((before.hash!==after.hash||before.revision!==after.revision)&&!unchanged)throw Error('The operation changed. Review the current version before continuing these examples.');
    return {record:clone(run),...(before.hash!==after.hash||before.revision!==after.revision?{contextAdvance:{from:{revision:before.revision,hash:before.hash},to:{revision:after.revision,hash:after.hash},verified:true}}:{})};
   },back:()=>render(),refresh:()=>openRun({fresh:true}),recover:parent=>{
    if(!runJob&&!testRefreshError&&!runSubjectChanged)return;
    parent.append(el('p',progressNotice||testRefreshError||'Check the current saved setup before another test.'));
    if(runJob){const job=runJob;parent.append(button('Check submitted test status',async()=>{if(currentRunJob(job))await pollRun(job);exampleJourney?.update();}));}
    else parent.append(button('Refresh setup',()=>openRun({fresh:true})));
   },history:async parent=>{
    const records=[...testHistory];if(run&&!records.some(record=>record.runId===run.runId))records.push(run);
    if(!records.length)parent.append(el('p','No recorded tests for this operation.'));
    for(const record of records.reverse()){const d=el('details','','recorded-test');d.append(el('summary','Version '+(record.composition?.revision||'')+' · '+testStatus(record.status)),el('p',record.createdAt||record.runId));if(record.finalOutput)d.append(el('pre',testValue(record.finalOutput.present,record.finalOutput.actual)));const evidence=el('details');evidence.append(el('summary','Recorded evidence'),el('pre',JSON.stringify(record,null,2)));d.append(evidence);parent.append(d);}
   }});
 }
 function showError(error){const message=error.message||String(error);H.tell(message);const dialog=document.querySelector('.native-context[open]');if(dialog){dialog.querySelector('.native-action-error')?.remove();const text=el('p',message,'field-error native-action-error');text.setAttribute('role','alert');dialog.append(text);}if(document.body.dataset.view==='run')$('composer-run-status').textContent='Could not run: '+message;}
 const button=(label,action,cls='')=>{const b=el('button',label,cls);b.type='button';b.addEventListener('click',()=>Promise.resolve(action()).catch(showError));return b;};
 const testCopy=new Map();let testFlags=null,testOpenRequest=0;
 function testText(target,value){let node=typeof target==='string'?$(target):target;if(node?.id==='workflow-test')node=node.querySelector('.workflow-test-label')||node;if(!node)return;if(!testCopy.has(node))testCopy.set(node,node.textContent);node.textContent=node.closest?.('#workflow-test')?'Tests':value;}
 function restoreTestPage(){exampleJourney?.leave();refreshingSetup=false;testRefreshError='';testHistory=[];$('native-previous-tests')?.remove();testOpenRequest++;clearRunSession();loadingHistory=false;runView=null;submittedInputs=null;detailCache.clear();if(testFlags?.inputNodes)$('composer-run-inputs').replaceChildren(...testFlags.inputNodes);if(testFlags?.stepNodes)$('composer-run-steps').replaceChildren(...testFlags.stepNodes);if(testFlags?.technicalInputNodes)$('composer-run-technical-inputs').replaceChildren(...testFlags.technicalInputNodes);if(testFlags?.executeHome){const home=testFlags.executeHome;home.parent.insertBefore($('composer-run-execute'),home.next?.isConnected?home.next:null);}if(testFlags?.backHome){const home=testFlags.backHome;home.parent.insertBefore($('composer-run-close'),home.next?.isConnected?home.next:null);}$('native-run-heading-actions')?.remove();if(testFlags?.statusHome){const note=$('composer-run-status').closest('.run-test-note'),home=testFlags.statusHome;home.parent.insertBefore(note,home.next?.isConnected?home.next:null);}if(testFlags&&'flowHidden'in testFlags)document.querySelector('.premium-run-flow').hidden=testFlags.flowHidden;$('native-run-progress')?.remove();for(const [node,value]of testCopy)node.textContent=value;testCopy.clear();if(testFlags){$('composer-run-input-mode').closest('details').hidden=testFlags.inputModeHidden;for(const [id,name,key]of [['run-execution-summary','data-readiness','readiness'],['composer-run-steps','data-stale','stale']]){if(testFlags[key]===null)$(id).removeAttribute(name);else $(id).setAttribute(name,testFlags[key]);}testFlags=null;}$('native-test-fields')?.remove();$('native-test-readiness')?.remove();$('native-test-version')?.remove();document.querySelectorAll('#composer-run-steps>.native-final-output,#composer-run-steps>.native-step-results').forEach(node=>node.remove());}
 function readiness(){if(view&&!busy&&!setupPending&&document.body.dataset.view==='composition')queueMicrotask(requestSharedFlow);document.body.dataset.workbenchReady=busy?'busy':'ready';document.body.dataset.autosave=busy?'saving':saveFailure?'failed':'saved';if(view){$('composer-run').disabled=!!busy||!!saveFailure||!!cleanupPending||!!setupPending;$('workflow-test').disabled=!!busy||!!saveFailure||!!cleanupPending||!!setupPending;if(runePage)$('workflow-rune').disabled=!!busy||!!saveFailure||!!cleanupPending||!!setupPending;$('add-step').disabled=!!cleanupPending||!!setupPending;const recovery=$('native-save-recovery');if(recovery)recovery.hidden=!saveFailure;}}
 function context(title,fill,closeLabel='Close'){const d=document.createElement('dialog');d.className='editor-dialog native-context';const h=el('h2',title),body=el('div');h.id='native-dialog-'+uid();d.setAttribute('aria-labelledby',h.id);d.append(h,body,button(closeLabel,()=>d.close(),'native-dialog-close'));const before=document.activeElement,runOccurrence=before?.closest('[data-run-occurrence]')?.dataset.runOccurrence,runFocusKind=before?.classList.contains('native-run-detail')?'details':'inspect',component=before?.closest('[data-component]')?.dataset.component,input=before?.closest('[data-input]')?.dataset.input;d.addEventListener('close',()=>{d.remove();if(before?.isConnected)before.focus();else if(runOccurrence){document.querySelector(`#native-run-graph [data-run-occurrence="${CSS.escape(runOccurrence)}"] ${runFocusKind==='details'?'.native-run-detail':'.native-run-inspect:not(.native-run-detail)'}`)?.focus({preventScroll:true});}else if(component){const card=document.querySelector(`[data-component="${component}"]`);const target=input?(document.querySelector(`#shared-flow-inspector [data-input="${input}"] button`)||card?.querySelector(`[data-input="${input}"]`)||card?.querySelector('.board-open')):card?.querySelector('.board-open');(target?.matches('button')?target:target?.querySelector('.board-accept,button'))?.focus();}else document.querySelector('#add-step')?.focus();});document.body.append(d);fill(body,d);FrielDialogs.open(d);return d;}
 function savePresentation(){const context=JSON.stringify({compositionId:view.packageId,selected,order,canvas:'friel-inline-disclosure/1',viewport:H.viewport(),pan:[$('visual-zoom-frame').scrollLeft,$('visual-zoom-frame').scrollTop]});sessionStorage.setItem('friel.native.context',context);sessionStorage.setItem('friel.native.context.'+view.packageId,context);const currentUrl=new URL(location.href),parts=new URLSearchParams({composition:view.packageId});if(document.body.dataset.view==='composition')parts.set('view','composition');if((!!sessionStorage.getItem('friel.preparation.'+view.packageId)||currentUrl.searchParams.has('preparation')))parts.set('preparation','review');if(workflowPage?.active()||currentUrl.searchParams.get('composition')===view.packageId&&currentUrl.searchParams.get('calculationSequence')==='1')parts.set('calculationSequence','1');else if(sessionStorage.getItem('friel.workflow.original.'+view.packageId)==='true')parts.set('originalSetup','1');history.replaceState(history.state,'','/?'+parts.toString());}
 function edit(action,data={}){if(setupPending)return Promise.reject(Error('Check the saved setup result before making another change.'));if(cleanupPending)return Promise.reject(Error('Check the saved cleanup result before making another change.'));const id=view.packageId,visit=epoch;lastEdit={id,visit,action,data:clone(data)};saveFailure=null;busy++;readiness();const operation=flight.catch(()=>{}).then(async()=>{if(!view||view.packageId!==id||epoch!==visit)throw Error('The contract changed. Reopen the step.');const result=await call(route()+'/edit','POST',{expectedRevision:view.packageRevision,action,...data});if(view?.packageId===id&&epoch===visit){view=result;runEpoch++;render();}return result;}).catch(error=>{if(view?.packageId===id&&epoch===visit)saveFailure=error;throw error;}).finally(()=>{busy--;readiness();});flight=operation;return operation;}
 async function create(event){event.preventDefault();await flight.catch(()=>{});const name=$('create-name').value.trim();if(!name){$('create-name').focus();return;}const d=await call('/api/workbench/compositions','POST',{kind:'native',name,purpose:$('create-description').value.trim()||name});H.created?.();$('create-dialog').close();await adopt(d);await H.refreshList();H.tell('');}
 async function adopt(data){document.body.dataset.assisted="false";sharedFlow.destroy();sharedSerial++;sharedState={stamp:'',model:null,chosen:new Set(),loading:false,failure:''};draftSerial++;draftOwner='';draftState=null;draftLoading=false;clearTimeout(draftTimer);const recovered=!!saveFailure;testOpenRequest++;epoch++;view=data;restoreSetup();cleanupPending=null;cleanupAncillary=null;try{const pending=JSON.parse(sessionStorage.getItem(cleanupKey(view.packageId))||'null');if(pending?.id===view.packageId)cleanupPending=pending;}catch{}flight=Promise.resolve();saveFailure=null;run=null;sampleValues={};sampleGeneration++;selected='';order=[];let saved;try{saved=JSON.parse(sessionStorage.getItem('friel.native.context.'+view.packageId)||sessionStorage.getItem('friel.native.context')||'null');}catch{}if(saved?.compositionId===view.packageId){selected=saved.selected;order=saved.order||[];}
  const adoptingId=view.packageId,adoptingEpoch=epoch;const annotations=await call(route()+'/notes');if(view?.packageId!==adoptingId||epoch!==adoptingEpoch)return;planning=annotations;const [stored,geometry]=await Promise.all([call('/api/workbench/compositions/'+adoptingId+'/presentation'),call('/api/workbench/compositions/'+adoptingId+'/canvas-layout').catch(error=>({revision:0,layout:{nodes:{},routes:{}},loadError:error.message||'Layout unavailable'}))]);if(view?.packageId!==adoptingId||epoch!==adoptingEpoch)return;canvasLayout=geometry;canvasFailure=geometry.loadError?'Saved layout could not be loaded. Reload it before moving boxes.':'';restoredViewport=saved?.compositionId===view.packageId&&saved.canvas==='friel-inline-disclosure/1'?saved.viewport:null;allowInitialFit=true;order=[...stored,...view.steps.map(s=>s.occurrenceId).filter(id=>!stored.includes(id))];canvasKey='';render();savePresentation();if(recovered)H.tell('Contract reopened. Check the connections between steps before continuing.');document.querySelector(`[data-component="${selected}"] .board-open`)?.focus({preventScroll:true});
 }
 async function openIfNative(id){
  await flight.catch(()=>{});const d=await call('/api/workbench/compositions/'+id);if(!d.nativeComposition)return false;
  await adopt(d);return true;
 }
 function leave(){clearRefreshNotice();delete document.body.dataset.firstPass;$('first-pass-screen')?.remove();pendingWorkflowInspection=null;workflowPage?.leave();guide?.leave();$('zoom-fit').textContent='Fit';$('zoom-fit').setAttribute('aria-label','Fit to view');sharedFlow.destroy();sharedSerial++;sharedState={stamp:'',model:null,chosen:new Set(),loading:false,failure:''};setupDialog?.close();setupPending=null;$('composition-draft-status')?.remove();draftSerial++;draftOwner='';draftState=null;draftLoading=false;clearTimeout(draftTimer);document.querySelectorAll('.native-cleanup-notice').forEach(n=>n.remove());cleanupPending=null;cleanupAncillary=null;runePage?.leave();restoreTestPage();epoch++;view=null;$('workflow-rune').hidden=false;$('workflow-rune').disabled=true;$('workflow-rune').setAttribute('aria-describedby','workflow-rune-note');$('workflow-rune-note').hidden=false;$('visual-zoom-spacer').append($('visual-graph'));$('visual-graph').classList.remove('native-canvas');$('visual-graph').setAttribute('aria-label','Design Studio. Inputs, rule and output for this step.');$('component-overview').replaceChildren();delete document.body.dataset.nativeComposition;sessionStorage.removeItem('friel.native.context');history.replaceState(history.state,'','/');}
 async function resume(){const params=new URLSearchParams(location.search),id=params.get('composition'),inspect=params.get('workflowStep');if(!id)return false;if(params.has('preparation')){sessionStorage.setItem('friel.preparation.'+id,'progress');document.body.dataset.firstPass='loading';}if(params.get('calculationSequence')==='1'){try{sessionStorage.removeItem('friel.workflow.original.'+id);sessionStorage.setItem('friel.workflow.active.'+id,'true');}catch{}}if(/^[a-f0-9-]{36}$/.test(inspect||'')){pendingWorkflowInspection={compositionId:id,occurrenceId:inspect};try{sessionStorage.setItem('friel.workflow.active.'+id,'true');}catch{}}const opened=await openIfNative(id);
 const stepId=params.get('step');
 if(opened&&stepId&&view?.steps.some(s=>s.occurrenceId===stepId)){
  selected=stepId;sharedFlow.inspect(stepId);render();revealCanvasStep(stepId);
 }
 if(opened&&pendingWorkflowInspection&&view?.steps.some(step=>step.occurrenceId===inspect)){selected=inspect;if(workflowPage?.active()){pendingWorkflowInspection=null;sharedFlow.inspect(inspect);}render();}return opened;}
 function title(step){return step.name||'Unnamed step';}
 async function openHomeFunction(params){
  // Return through the canvas. Never launch a function belonging to a
  // different revision if the user edited the workflow in another view.
  const url=new URL(location.href);
  url.searchParams.set('desk','steps');url.searchParams.delete('definition');
  history.replaceState(history.state,'',url.pathname+url.search+url.hash);
  const owner=params.get('composition'),occurrence=params.get('workflowStep');
  const visit=epoch;
  try{await workflowPage?.settle();}
  catch{if(visit===epoch)H.tell('The calculation could not be loaded. Check the saved steps on the canvas.');return;}
  if(visit!==epoch||document.body.dataset.view!=='composition')return;
  const basis=workflowPage?.creationJobContext?.(),flow=workflowPage?.current();
  const step=flow?.steps.find(item=>item.occurrenceId===occurrence);
  if(view?.packageId!==owner||!basis?.saved||basis.definitionHash!==params.get('definition')||
     flow?.definition.finalOutput?.occurrenceId!==occurrence||step?.function?.kind!=='definition'){
    H.tell('The saved function has changed or is unavailable. Review the current steps on the canvas.');
    return;
  }
  await openFunction(step);
 }
 function typeLabel(p,locals=[]){const names={number:'Number',int:'Whole number',string:'Text',boolean:'Boolean',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date and time with zone'};return (names[p.type]||locals.find(t=>t.id===p.type)?.name||'Local type')+' · '+p.min+'..'+p.max;}
 const parkedKey=(contract,id)=>'friel.parked.'+contract+'.'+id;
 function functionContext(step,intent){selected=step.occurrenceId;savePresentation();const origin={compositionId:view.packageId,occurrenceId:step.occurrenceId,expectedRevision:view.packageRevision,attachment:step.function||null,componentName:title(step),firstOccurrenceId:view.instruction.stepOccurrences[0]?.id};
 origin.compositionHash=view.contentHash;
 origin.linked=view.instruction.bindings.some(b=>b.destination.occurrenceId===step.occurrenceId&&b.source.kind!=='input');
 const source=view.instruction.exports[0]?.source;
 origin.startIntent=intent;
 origin.finalSource=source;
 const activeFlow=workflowPage?.active()?workflowPage.current():null;
 if(activeFlow?.definition){
  const def=activeFlow.definition,final=def.finalOutput;
  const declaration=def.steps.find(s=>s.occurrenceId===step.occurrenceId);
  origin.finalSource=final;
  const producing=activeFlow.steps.find(s=>s.occurrenceId===final?.occurrenceId);
  origin.finalLabel=final?(final.fieldPath?.length?workflowPage.sourceLabel(final):producing?.step?.rune?.output?.name||producing?.name||'Saved result'):'None chosen';
  origin.outputUnit=declaration?.outputUnit||'';
  origin.inputUnits=declaration?.inputUnits||{};
  origin.originalInputs=step.step?.rune?.inputs||[];
  if(activeFlow.saved&&activeFlow.originalWording?.[step.occurrenceId]&&sameReference(declaration?.function,step.function))
   origin.originalWording=activeFlow.originalWording[step.occurrenceId];
 }else origin.finalLabel=source?sourceLabel(source):'None chosen';
 origin.producerNames=Object.fromEntries((activeFlow?.definition?.steps||view.steps).map(s=>[s.occurrenceId,activeFlow?.definition?s.name:title(s)]));
 origin.consumers=view.instruction.bindings.filter(b=>b.source.occurrenceId===step.occurrenceId).map(b=>{
  const consumer=view.steps.find(x=>x.occurrenceId===b.destination.occurrenceId);
  return consumer?title(consumer):'Another step';
 });
 if(activeFlow?.definition)origin.consumers=activeFlow.definition.steps.filter(s=>Object.values(s.reads||{}).some(read=>read.occurrenceId===step.occurrenceId)).map(s=>s.name);
 const parked=!step.function&&!intent&&sessionStorage.getItem(parkedKey(view.packageId,step.occurrenceId));
 if(parked&&/^[a-f0-9-]{36}$/.test(parked))origin.candidateFunctionId=origin.newFunctionId=parked;
 {
  const ids=workflowPage?.active()?workflowPage.current()?.definition?.sequence||order:order;
  origin.earlierSteps=ids.slice(0,Math.max(0,ids.indexOf(step.occurrenceId)));
 }
 const workflow=workflowPage?.current();if(step.function&&workflowPage?.active()&&workflow?.definition?.steps.some(item=>item.occurrenceId===step.occurrenceId&&sameReference(item.function,step.function)))origin.workflow={workflowId:view.packageId,revision:workflow.definition.revision,definitionHash:workflow.definition.contentHash,reference:clone(step.function),readingSources:window.FrielFormulaReading?.readingSources(workflow.steps,step.occurrenceId),readLabels:Object.fromEntries(Object.entries(workflow.definition.steps.find(item=>item.occurrenceId===step.occurrenceId).reads||{}).map(([port,source])=>[port,workflowPage.sourceLabel(source)]))};sessionStorage.setItem('friel.function.origin',JSON.stringify(origin));return origin;}
 async function createFunction(step,direct=!step.function,intent=null){await canvasSave;if(setupPending)throw Error('Check the saved setup result before opening the function editor.');if(cleanupPending)throw Error('Check the saved cleanup result before making another change.');const id=view.packageId,visit=epoch,occurrence=step.occurrenceId;await flight;if(view?.packageId!==id||epoch!==visit)return;const current=view.steps.find(s=>s.occurrenceId===occurrence);if(!current)throw Error('The originating step was removed.');const target=functionContext(current,intent);location.assign('/functions?from=composition'+(target.newFunctionId?'#'+target.newFunctionId:direct?'&create=new':''));}
 function reviewFunction(step,returnSelection=null,mode=null){if(!step?.function||step.function.kind!=='definition')return openFunction(step);const origin=functionContext(step);origin.reviewOnly=true;if(returnSelection!==null){origin.returnView='rune';origin.returnSelection=returnSelection;origin.returnCodeMode=mode;}sessionStorage.setItem('friel.function.origin',JSON.stringify(origin));location.assign('/functions?from=composition&review=1&revision='+step.function.revision+'#'+step.function.functionId);}
 async function openFunction(step){const owner=view?.packageId,visit=epoch,reference=clone(step.function);await canvasSave;if(owner!==view?.packageId||visit!==epoch)return;const selectedWorkflow=workflowPage?.active()?workflowPage.current():null,current=(selectedWorkflow?.steps||view.steps).find(s=>s.occurrenceId===step.occurrenceId);if(!current||!sameReference(current.function,reference))throw Error('The selected function changed. Review its latest saved reference.');step=current;if(setupPending){suggestSetup().catch(showError);return;}if(step.function.kind==='authored-java')throw Error('This function cannot be edited in Community.');if(reference.kind==='definition'&&reference.featureProfile==='native-connected/9'){
   const visual=await VisualStudio.getFunction(reference.functionId);
   if(visual.reference?.contentHash===reference.contentHash&&view?.packageId===owner&&epoch===visit){
    location.assign(VisualStudio.editor(owner,step.occurrenceId));return
   }
  }
  functionContext(step);const revision=step.function.kind==='definition'?'&revision='+step.function.revision:'';location.assign('/functions?from=composition'+revision+'#'+step.function.functionId);}
 async function chooseFunction(step){return createFunction(step);}


 function componentDraftStatus(){}
 async function saveTileDescription(step,value,expected){
    const id=view.packageId, k=step.occurrenceId;
    const result=await call(route()+'/notes','POST',{occurrenceId:k,description:value,previous:expected||''});
    if(view?.packageId===id)planning=result;
 }
 function editDescription(step){
   context('Step description',(box,dialog)=>{
    const input=el('textarea'), prior=planning?.components?.[step.occurrenceId]?.description||'';
    input.value=prior;input.maxLength=2000;input.setAttribute('aria-label','Description');
    box.append(input,button('Save',async()=>{await saveTileDescription(step,input.value,prior);dialog.close();render();}));
   });
 }
 function narrative(parent,note,id){if(!note?.description)return;const d=el('details','','component-narrative-disclosure');d.open=narrativeOpen.has(id);d.append(el('summary','Description'),el('p',note.description,'component-narrative'));d.addEventListener('toggle',()=>{if(d.open)narrativeOpen.add(id);else narrativeOpen.delete(id);requestAnimationFrame(()=>{H.layout();drawEdges();});});parent.append(d);}
 async function saveTileName(step,value){if(view?.steps.find(s=>s.occurrenceId===step.occurrenceId)?.name!==step.name)throw Error('The step name changed. Reopen it before editing.');return edit('renameComponent',{occurrenceId:step.occurrenceId,name:value});}

 function rename(step=null,onAdded=null){
  const owner=view.packageId,visit=epoch;
  context(step?'Rename step':'What should this step do?',(body,d)=>{
   const input=el('input'),choices=el('div','','one-start'),footer=el('div','','native-dialog-actions');
   input.value=step?.name==='Untitled step'?'':step?.name||'';
   input.maxLength=120;input.placeholder=step?'Step name':'Optional when choosing a task';
   d.classList.add('f-step-name');input.setAttribute('aria-label','Step name');
   let submitting=false;
   async function save(intent,example){
    if(submitting)return;
    if(owner!==view?.packageId||visit!==epoch)throw Error('The contract changed. Reopen the step.');
    const name=input.value.trim()||example;
    if(!name){input.focus();return;}
    submitting=true;body.inert=true;
    try{
     await edit(step?'renameComponent':'addComponent',{...(step?{occurrenceId:step.occurrenceId}:{}),name});
     if(!step){selected=view.steps.at(-1).occurrenceId;render();}
     d.close();
     if(intent)return await createFunction(view.steps.at(-1),intent!=='reuse',intent);
     if(!step&&typeof onAdded==='function')await onAdded();
     if(!step&&selected&&view?.packageId===owner){sharedFlow.inspect(selected);paintSharedFlow();revealCanvasStep(selected);}
    }finally{submitting=false;body.inert=false;}
   }
   const field=el('label','Step name');field.append(input);body.append(field);
   if(!step){
    for(const [id,label,help] of [
     ['amount','Calculate an amount','Add fees, multiply by a rate or set a cap.'],
     ['decision','Determine eligibility','Check whether a threshold is met.'],
     ['select','Choose between alternatives','Give different answers for each case.'],
     ['date','Choose a date','Use the earlier or later date.'],
     ['record','Return several values','Return a price, date and status together.'],
     ['advanced','Write a custom rule','Combine lists, calculations and conditions.']
    ]){
     const b=button(label,()=>save(id,label));b.append(el('small',help));choices.append(b);
    }
    body.append(choices);
    const reuse=button('Use a saved function',()=>save('reuse','Saved calculation'),'quiet');
    reuse.hidden=true;body.append(reuse);
    call('/api/functions').then(rows=>{if(reuse.isConnected)reuse.hidden=!rows.length;}).catch(()=>{});
   }
   footer.append(button('Cancel',()=>d.close()),button(step?'Save step':'Plan step only',()=>save(null,''),step?'primary':'quiet'));
   body.append(footer);d.querySelector('.native-dialog-close')?.remove();
   input.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();if(step)footer.lastChild.click();else choices.firstChild.focus();}});
  });
 }

 async function move(id,offset){if(cleanupPending)throw Error('Check the saved cleanup result before changing the layout.');const at=order.indexOf(id),to=at+offset;if(to<0||to>=order.length)return;const next=[...order];next.splice(at,1);next.splice(to,0,id);await call(route()+'/presentation','PUT',{expectedRevision:view.packageRevision,order:next});order=next;render();document.querySelector(`[data-component="${id}"] .board-open`)?.focus();}
 function binding(step,p){return view.instruction.bindings.find(b=>b.destination.occurrenceId===step.occurrenceId&&b.destination.inputPortId===p.id);}
 function sourceLabel(source){if(source.kind==='absent')return 'Explicitly absent';if(source.kind==='input')return view.composition.inputs.find(p=>p.instructionInputId===source.inputId)?.name||'Removed contract input';const step=view.steps.find(s=>s.occurrenceId===source.occurrenceId);const currentOutput=step?.step?.rune.output;let port=currentOutput?.id===source.outputPortId?currentOutput:null;const declarations=step?.step?.rune.localTypes||[],fields=[];for(const id of source.fieldPath){let declaration=declarations.find(d=>d.id===port?.type);for(let n=0;n<16&&declaration?.kind==='typeAlias';n++)declaration=declarations.find(d=>d.id===declaration.type);port=declaration?.fields?.find(f=>f.id===id);fields.push(port?.name||'Removed field');}return (step?title(step):'Removed step')+' → '+(currentOutput?.id===source.outputPortId?currentOutput.name:'Removed output')+(fields.length?' › '+fields.join(' › '):'');}
 function inputSourceLabel(source){return (source.kind==='input'?'Provided when running · ':source.kind==='output'?'From another step · ':'')+sourceLabel(source);}
 async function sources(step,p){const visit=epoch,id=view.packageId;const options=await call(route()+'/connection-options','POST',{occurrenceId:step.occurrenceId,inputPortId:p.id});if(epoch!==visit||view?.packageId!==id)return;context('Source for '+p.name,(body,d)=>{
  body.append(el('p','Choose how '+title(step)+' receives '+p.name+'. '+(p.min?'This value is required.':'This value is optional.'),'explain'));
  const current=binding(step,p)?.source;if(current)body.append(el('p','Current source: '+inputSourceLabel(current),'native-source-current'));
  const group=(label,copy)=>{const section=el('section','','native-source-group'),heading=el('h3',label);heading.id='native-source-'+uid();section.setAttribute('aria-labelledby',heading.id);section.append(heading,el('p',copy,'explain'));body.append(section);return section;};
  const supplied=group('Enter a value when testing','Create a contract input or reuse an existing one.');
  const name=el('input');name.value=p.name;name.maxLength=120;name.setAttribute('aria-label','Contract input name');const label=el('label','Contract input name');label.append(name);supplied.append(label,button('Ask me when testing',async()=>{await edit('bind',{occurrenceId:step.occurrenceId,inputPortId:p.id,source:{kind:'supplied',name:name.value}});d.close();}));
  const upstream=group('Use another step’s result','This step will run after the one you choose.');
  const hidden=el('details');hidden.append(el('summary','Unavailable sources'));
  for(const item of options){if(!item.allowed){hidden.append(el('p',item.label+' · '+(/cycle/i.test(item.reason)?'This would make a step depend on itself.':'This source cannot supply the required type of value.')));continue;}const same=current?.kind===item.source.kind&&(current.kind==='input'?current.inputId===item.source.inputId:current.kind==='output'?current.occurrenceId===item.source.occurrenceId&&current.outputPortId===item.source.outputPortId&&JSON.stringify(current.fieldPath)===JSON.stringify(item.source.fieldPath):true);const b=button(item.label+(same?' · current source':''),async()=>{await edit('bind',{occurrenceId:step.occurrenceId,inputPortId:p.id,source:item.source});d.close();},'source-option');b.disabled=!item.allowed;b.setAttribute('aria-pressed',String(same));if(item.reason)b.append(el('small',item.reason.includes('cycle')?'Would create a dependency cycle':item.reason));(item.source.kind==='input'?supplied:upstream).append(b);}
  if(!upstream.querySelector('button'))upstream.remove();
  if(p.min===0){const optional=group('Optional input','This function permits this input to be absent.');optional.append(button('Leave optional input absent',async()=>{await edit('bind',{occurrenceId:step.occurrenceId,inputPortId:p.id,source:{kind:'absent'}});d.close();}));}
  if(hidden.childElementCount>1)body.append(hidden);
  const b=binding(step,p);if(b)body.append(button('Clear input source',async()=>{await edit('unbind',{bindingId:b.id});d.close();}));
 });}
 async function finalChoice(step){const options=await call(route()+'/output-options','POST',{occurrenceId:step.occurrenceId});context('Contract result',(body,d)=>{for(const option of options)body.append(button(option.label,async()=>{await edit('finalOutput',{source:option.source});d.close();}));});}
 function drawEdges(){if(!view)return;if(document.body.dataset.view==='composition'&&$('navigator-board')?.classList.contains('shared-flow-board')){sharedFlow.draw();return;}const svg=$('step-edges');if(!svg)return;svg.querySelectorAll('path').forEach(p=>p.remove());const board=$('navigator-board'),bounds=board.getBoundingClientRect();if(!bounds.width||!board.offsetWidth)return;svg.setAttribute('viewBox',`0 0 ${board.scrollWidth} ${board.scrollHeight}`);svg.setAttribute('width',board.scrollWidth);svg.setAttribute('height',board.scrollHeight);
  for(const b of view.instruction.bindings){if(b.source.kind!=='output')continue;const a=board.querySelector(`[data-component="${b.source.occurrenceId}"] .native-output`),z=board.querySelector(`[data-component="${b.destination.occurrenceId}"] [data-input="${b.destination.inputPortId}"]`);if(!a||!z)continue;const x=(a.closest('.visual-card')||a).getBoundingClientRect(),y=z.getBoundingClientRect(),scale=board.offsetWidth/bounds.width;const forward=y.left>=x.right,x1=((forward?x.right:x.left)-bounds.left)*scale,y1=(x.top+x.height/2-bounds.top)*scale,x2=((forward?y.left:y.right)-bounds.left)*scale,y2=(y.top+y.height/2-bounds.top)*scale,direction=x2>=x1?1:-1,bend=direction*Math.max(28,Math.abs(x2-x1)*.45);const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d',`M${x1} ${y1} C${x1+bend} ${y1},${x2-bend} ${y2},${x2} ${y2}`);path.setAttribute('class','step-link');path.setAttribute('tabindex','0');path.setAttribute('role','button');path.setAttribute('aria-label','Inspect connection from '+sourceLabel(b.source));const inspect=()=>{const step=view.steps.find(s=>s.occurrenceId===b.destination.occurrenceId),port=step?.step?.rune.inputs.find(p=>p.id===b.destination.inputPortId);if(port)sources(step,port).catch(showError);};path.addEventListener('click',inspect);path.addEventListener('keydown',e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();inspect();}});svg.append(path);}
 }
 function revealCanvasStep(id){const card=$('navigator-board')?.querySelector('[data-component="'+CSS.escape(id)+'"]'),frame=$('visual-zoom-frame');if(!card||!frame||document.body.dataset.view!=='composition')return;const saved=H.viewport(),viewport={...saved,panX:saved.panX-frame.scrollLeft,panY:saved.panY-frame.scrollTop};frame.scrollLeft=0;frame.scrollTop=0;const zoom=viewport.zoom||1,left=card.offsetLeft*zoom+viewport.panX,right=left+card.offsetWidth*zoom,top=card.offsetTop*zoom+viewport.panY,bottom=top+card.offsetHeight*zoom;let {panX,panY}=viewport;if(right>frame.clientWidth-24)panX-=right-frame.clientWidth+24;if(left<24)panX+=24-left;if(bottom>frame.clientHeight-24)panY-=bottom-frame.clientHeight+24;if(top<24)panY+=24-top;if(panX!==saved.panX||panY!==saved.panY){H.restoreViewport({...viewport,panX,panY});drawEdges();savePresentation();}}
 function frameReadableCanvas(){fitCanvas();}
 function fitCanvas(){
  pendingCanvasFit={request:++fitRequest,id:view?.packageId,visit:epoch};queueCanvasFit();
 }
 function queueCanvasFit(){
  if(!pendingCanvasFit||fitQueued)return;fitQueued=true;
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
   fitQueued=false;const wanted=pendingCanvasFit;if(!wanted)return;
   if(wanted.request!==fitRequest||view?.packageId!==wanted.id||epoch!==wanted.visit){pendingCanvasFit=null;return;}
   if(document.body.dataset.view!=='composition'||document.body.dataset.firstPass)return;
   const frame=$('visual-zoom-frame');if(!frame?.getClientRects().length||frame.clientWidth<=32||frame.clientHeight<=100)return;
   H.layout();if(H.fitCanvas()===false)return;
   pendingCanvasFit=null;drawEdges();savePresentation();
  }));
 }
 // A newly generated canvas is initially behind the first-pass review. Retain
 // its opening fit until the visible frame has a measurable layout.
 if(typeof ResizeObserver==='function'&&$('visual-zoom-frame'))new ResizeObserver(queueCanvasFit).observe($('visual-zoom-frame'));
 if(typeof MutationObserver==='function')new MutationObserver(queueCanvasFit).observe(document.body,{attributes:true,attributeFilter:['data-first-pass','data-view']});
 function renameComposition(){
  const owner=view.packageId,visit=epoch,original=view.composition.name;
  context('Rename contract',(body,d)=>{
   d.classList.add('native-rename-contract');const label=el('label','Name'),input=el('input');input.value=original;input.required=true;input.setAttribute('aria-label','Name');label.append(input);
   let failedRename=null;d.addEventListener('close',()=>{if(failedRename&&saveFailure===failedRename){saveFailure=null;lastEdit=null;flight=flight.catch(()=>{});readiness();H.tell('');}});
   const footer=el('div','','native-dialog-actions'),cancel=button('Cancel',()=>d.close()),save=button('Done',async()=>{
    if(!save.isConnected||owner!==view?.packageId||visit!==epoch)return;
    const name=input.value.trim();if(!name){input.setCustomValidity('Enter a name.');input.reportValidity();input.focus();return;}
    if(name===original){d.close();return;}save.disabled=true;cancel.disabled=true;
    try{await edit('renameComposition',{name});d.close();}catch(error){failedRename=error;throw error;}finally{save.disabled=false;cancel.disabled=false;}
   },'primary');input.addEventListener('input',()=>input.setCustomValidity(''));input.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();save.click();}});d.addEventListener('cancel',event=>{if(save.disabled)event.preventDefault();});footer.append(cancel,save);body.append(label,footer);d.querySelector('.native-dialog-close').remove();
  });
 }
 function syncNavigator(){if(!view)return;H.adopt(view);$('select-contract').textContent=view.composition.name;$('composer-contract-name').textContent=view.composition.name;$('revision').textContent='Saved · revision '+view.packageRevision;const label=document.querySelector('.composer-save-label');if(label){label.textContent='Saved';label.title='Revision '+view.packageRevision;}
  const ids=new Set(view.steps.map(s=>s.occurrenceId));order=[...order.filter(id=>ids.has(id)),...ids].filter((id,n,all)=>all.indexOf(id)===n);if(!ids.has(selected))selected=order[0]||'';
  const list=$('step-list');list.replaceChildren();for(const id of order){const step=view.steps.find(s=>s.occurrenceId===id),control=button(title(step),()=>{selected=id;sharedFlow.inspect(id);render();document.querySelector(`[data-component="${id}"] .board-open`)?.focus();},'nav-step');control.dataset.occurrence=id;if(selected===id)control.setAttribute('aria-current','step');list.append(control);}
 }
 function render(){exampleJourney?.leave();delete document.body.dataset.workflowTest;if(!view)return;const entering=document.body.dataset.view!=='composition';if(entering){sharedSerial++;sharedState={stamp:'',model:null,chosen:new Set(),loading:false,failure:''};}H.adopt(view);document.body.dataset.nativeComposition='true';document.body.dataset.board='steps';document.body.dataset.stage=view.steps.length?'connected':'instruction';H.showView('composition');$('editor-fields').disabled=false;$('editor-waiting').hidden=true;$('editor-waiting-start').hidden=true;$('visual-graph').hidden=!view.steps.length;$('template-navigation').hidden=false;$('select-contract').hidden=false;$('select-contract').disabled=false;for(const id of ['next-task','step-empty'])if($(id))$(id).hidden=view.steps.length>0;$('select-contract').textContent=view.composition.name;$('composer-contract-name').textContent=view.composition.name;$('open-composition').value=view.packageId;$('revision').textContent='Saved · revision '+view.packageRevision;$('composer-run').disabled=false;$('workflow-test').disabled=false;testText('workflow-test','Test');$('component-connect').hidden=true;$('workflow-rune').hidden=!runePage;$('workflow-rune').disabled=!runePage||!!busy||!!saveFailure||!!cleanupPending;$('workflow-rune').removeAttribute('aria-describedby');$('workflow-rune-note').hidden=true;$('add-step').hidden=true;$('navigator-add-step').hidden=true;
  let recovery=$('native-save-recovery');if(!recovery){recovery=el('div','','recovery');recovery.id='native-save-recovery';recovery.append(el('span','Save failed. Your open editor values are retained. '),button('Retry saving',()=>{if(lastEdit&&lastEdit.id===view.packageId&&lastEdit.visit===epoch)return edit(lastEdit.action,lastEdit.data);}),button('Reopen saved contract',()=>openIfNative(view.packageId)));document.querySelector('.visual-workspace').prepend(recovery);}recovery.hidden=!saveFailure;const saveLabel=document.querySelector('.composer-save-label');if(saveLabel){saveLabel.textContent='Saved';saveLabel.title='Revision '+view.packageRevision;}
  syncNavigator();
  H.prepareNativeCanvas();$('visual-zoom-spacer').append($('visual-graph'));$('visual-graph').hidden=true;paintSharedFlow();requestSharedFlow();renderReadiness();savePresentation();readiness();const nextKey=JSON.stringify([view.packageId,order,sharedState.model?.review?.proposalHash]);if(entering||canvasKey!==view.packageId){canvasKey=view.packageId;restoredViewport=null;frameReadableCanvas();}else requestAnimationFrame(()=>{H.layout();drawEdges();});return;
  H.prepareNativeCanvas();const graph=$('visual-graph');$('visual-zoom-spacer').append(graph);const board=$('navigator-board');board.hidden=false;board.replaceChildren();const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');svg.id='step-edges';board.append(svg);const flow=el('div','','board-flow');board.append(flow);
  if(!view.steps.length)flow.append(button('+ Add step',()=>addComponent(),'native-empty'));
  for(const [position,id] of order.entries()){
   const step=view.steps.find(s=>s.occurrenceId===id),open=selected===id;
   const card=el('article','','step-flow-card board-step native-component'+(open?' is-open':''));card.dataset.component=id;
   const header=el('div','','native-component-header'),heading=el('div','','native-component-heading');
   heading.append(el('p',open?'Step '+(position+1):String(position+1),'board-kicker'),button(title(step),()=>{if(selected!==id){selected=id;render();document.querySelector(`[data-component="${id}"] .board-open`)?.focus({preventScroll:true});}else rename(step);},'board-open'));if(!open)heading.firstChild.setAttribute('aria-label','Step '+(position+1));
   const planned=planOwner===view.packageId?planning?.components?.[id]:null;narrative(heading,planned,id);
   const tools=el('div','','component-tools'),actions=el('details','','component-actions'),arrange=el('div','','component-arrangement');
   const menu=el('summary',open?'Actions':'⋯');menu.setAttribute('aria-label','Actions for '+title(step));actions.append(menu);if(!open){arrange.append(button('Open step',()=>{selected=id;render();document.querySelector(`[data-component="${id}"] .board-open`)?.focus({preventScroll:true});}));if(step.step?.rune)arrange.append(button('Use as contract result',()=>{actions.open=false;menu.focus();return finalChoice(step);}));}arrange.append(button('Edit description',()=>{actions.open=false;return editDescription(step);}));arrange.append(button('Move earlier',()=>move(id,-1)),button('Move later',()=>move(id,1)),button('Remove step',()=>{actions.open=false;menu.focus();return cleanupDialog('remove',id);}));actions.append(arrange);actions.addEventListener('keydown',event=>{if(event.key==='Escape'){event.preventDefault();actions.open=false;menu.focus();}});
   tools.append(actions);header.append(heading,tools);card.append(header);componentDraftStatus(card,step);
   flow.append(card);if(open){const canvas=el('div','','board-canvas');card.append(canvas);canvas.append(graph);renderSelected(step);}
   else renderSummary(card,step);
  }
  renderReadiness();savePresentation();readiness();const key=JSON.stringify([view.packageId,selected,order]);const needsFit=entering||key!==canvasKey;canvasKey=key;requestAnimationFrame(()=>{H.layout();drawEdges();});if(needsFit)fitCanvas();
 }
 function inputControl(step,p,expanded){
  const b=binding(step,p),problems=b?view.validation.findings.filter(f=>f.ownerId===b.id):[],choose=()=>{if(suppressConnectionClick){suppressConnectionClick=false;return;}return sources(step,p);};
  let card,control;
  if(expanded){const built=H.canvasCard('input',p.name,typeLabel(p,step.step.rune.localTypes||[]),'',undefined,problems.length?'error':b?'connected':'missing',{breakWords:false,onSelect:choose});card=built.card;card.classList.add('native-input');card.dataset.input=p.id;card.setAttribute('role','group');card.setAttribute('aria-label','Input '+p.name);if(b)card.append(el('p',inputSourceLabel(b.source),'visual-card-source'));control=button(b?'Change where this value comes from':'Choose source',choose,'visual-card-action board-accept');control.setAttribute('aria-label',p.name+': '+(b?'Change where this value comes from':'Choose source'));card.append(control,el('span','','visual-port'));for(const finding of problems)card.append(el('p',finding.message,'finding field-error'));}
  else{control=button('',choose,'board-drop board-accept native-port-row');control.append(el('span',p.name,'native-port-name'),el('span',summaryType(p,step.step.rune.localTypes||[]),'native-port-type'));control.setAttribute('aria-label','Input '+p.name+' · '+typeLabel(p,step.step.rune.localTypes||[])+' · '+(b?inputSourceLabel(b.source):'Choose an input source'));card=control;card.dataset.input=p.id;}
  card.classList.add('board-drop');card.addEventListener('pointerup',event=>{if(pendingOutput&&connectStart&&Math.hypot(event.clientX-connectStart.x,event.clientY-connectStart.y)>5){suppressConnectionClick=true;setTimeout(()=>suppressConnectionClick=false,0);const source=pendingOutput;pendingOutput=null;edit('bind',{occurrenceId:step.occurrenceId,inputPortId:p.id,source}).catch(showError);}});
  control.addEventListener('click',event=>{if(suppressConnectionClick){event.stopImmediatePropagation();suppressConnectionClick=false;}},true);return card;
 }
 function outputControl(step,expanded){
  const p=step.step.rune.output,choose=()=>{if(suppressConnectionClick){suppressConnectionClick=false;return;}return finalChoice(step);};let card,control;
  if(expanded){const built=H.canvasCard('output',p.name,typeLabel(p,step.step.rune.localTypes||[]),'',undefined,'',{breakWords:false,onSelect:choose});card=built.card;control=built.head.querySelector('button');card.prepend(el('span','','visual-port'));const exported=view.instruction.exports[0]?.source;if(exported?.occurrenceId===step.occurrenceId)card.append(el('p','Contract result · '+sourceLabel(exported),'visual-card-status'));card.append(button('Use as contract result',()=>finalChoice(step),'visual-card-action'));}
  else{control=button('',choose,'board-output native-port-row');control.append(el('span',p.name,'native-port-name'),el('span',summaryType(p,step.step.rune.localTypes||[]),'native-port-type'));control.title=typeLabel(p,step.step.rune.localTypes||[]);card=el('section','','board-produces native-summary-section');card.setAttribute('aria-label','Outputs');card.append(el('h3','Outputs','native-summary-label'),control);const exported=view.instruction.exports[0]?.source;if(exported?.occurrenceId===step.occurrenceId)card.append(el('p','Contract result · '+sourceLabel(exported),'native-summary-export'));}
  control.classList.add('native-output');control.setAttribute('aria-label','Output '+p.name+' from '+title(step));control.addEventListener('pointerdown',event=>{connectStart={x:event.clientX,y:event.clientY};pendingOutput={kind:'output',occurrenceId:step.occurrenceId,outputPortId:p.id,fieldPath:[]};});control.addEventListener('keydown',event=>{if(event.key==='Escape')pendingOutput=null;});return card;
 }
 const runtimeKey=id=>'friel.native.runtime.'+id;
 function readRuntimePending(id){try{const p=JSON.parse(sessionStorage.getItem(runtimeKey(id))||'null');return p?.id===id&&p.payload?.review?.packageId===id?p:null;}catch{return null;}}
 async function reloadCanvasLayout(){const id=view?.packageId,visit=epoch;if(!id)return;const result=await call(route()+'/canvas-layout');if(view?.packageId!==id||epoch!==visit)return;canvasLayout=result;canvasFailure='';canvasSave=Promise.resolve();sharedFlow.destroy();paintSharedFlow();}
 function saveCanvasLayout(layout){const id=view.packageId,visit=epoch,snapshot=clone(layout),focusToken=document.activeElement?.dataset.flowFocus;canvasSave=canvasSave.catch(()=>{}).then(async()=>{if(view?.packageId!==id||epoch!==visit)return;if(canvasFailure)throw Error('Reload the saved layout before moving another box.');canvasSaving=true;paintSharedFlow();try{const result=await call('/api/workbench/compositions/'+id+'/canvas-layout','PUT',{expectedRevision:view.packageRevision,expectedLayoutRevision:canvasLayout?.revision||0,layout:snapshot});if(view?.packageId===id&&epoch===visit){canvasLayout=result;canvasFailure='';}}catch(error){if(view?.packageId===id&&epoch===visit)canvasFailure='Layout save could not be confirmed. Reload the saved layout to continue.';throw error;}finally{canvasSaving=false;if(view?.packageId===id&&epoch===visit){paintSharedFlow();if(document.activeElement===document.body&&focusToken)document.querySelector('[data-flow-focus="'+CSS.escape(focusToken)+'"]')?.focus({preventScroll:true});}}});return canvasSave;}
 function sharedStamp(){return view?view.packageId+'/'+view.packageRevision+'/'+view.contentHash:'';}
 function paintSharedFlow(){
  if(!view||document.body.dataset.view!=='composition')return;
  const projection=sharedState.stamp===sharedStamp()?sharedState.runtime:null,projected=projection?.subject,ready=!!projected&&(projected.validation.ready||!!wholeResultSource(projected)),tested=projection?.count===0&&(sharedState.history||[]).some(r=>r.status==='COMPLETED'&&sameRunSubject(r,view)&&sameTestResult(r,view)&&(!r.functionHeads||!view.steps.some(s=>s.function&&r.functionHeads[s.function.functionId]!==s.headDefinitionHash)));
  const flowOptions={pickResult:()=>workflowPage?.active()?workflowPage.chooseFinalResult():chooseFinalResult(),trialApi:call,planFor:step=>planning?.components?.[step.occurrenceId],refreshGeometry:()=>sharedFlow.refresh?.(),readiness:{ready,label:tested?'Tested revision '+view.packageRevision:ready?'Ready to test':'Setup incomplete'},test:async()=>{await openRun(view.javaAuthoringPilot?{}:{reviewIntent:{}});},frame:frameReadableCanvas,subject:view,model:sharedState.stamp===sharedStamp()?sharedState.model:null,chosen:sharedState.chosen,selected,order,
   readOnly:!!view.javaAuthoringPilot,loading:sharedState.loading,applying:sharedApplying,failure:sharedState.failure,canvasLayout,layoutSaving:canvasSaving,layoutFailure:canvasFailure,saveLayout:saveCanvasLayout,reloadLayout:reloadCanvasLayout,fit:fitCanvas,locked:!!busy||!!saveFailure||!!setupPending||!!cleanupPending||!!draftStarting||!!draftState?.running||!!sharedState.loading,
   apply:applySharedFlow,retry:retrySharedFlow,error:showError,layout:H.layout,add:addComponent,capabilityLabel:step=>{if(!planning?.components?.[step.occurrenceId]?.description)return null;const item=draftOwner===view.packageId?draftState?.steps?.find(s=>s.occurrenceId===step.occurrenceId):null;return item?.label||null;},
   select:id=>{selected=id;sharedFlow.inspect(id);render();revealCanvasStep(id);},create:createFunction,open:openFunction,rename,description:editDescription,saveName:saveTileName,saveDescription:saveTileDescription,descriptionText:step=>planning?.components?.[step.occurrenceId]?.description||'',move,
   remove:id=>cleanupDialog('remove',id),source:sources,sourceLabel,output:finalChoice,logic:calculationCard,capability:componentDraftStatus,draftAction:null,reveal:revealCanvasStep,
   businessRule:step=>planning?.components?.[step.occurrenceId]?.description||step.step?.purpose||'',
   narrative:(parent,step)=>narrative(parent,planning?.components?.[step.occurrenceId],step.occurrenceId),
   toggle:(id,checked)=>{if(sharedApplying||setupPending||busy)return;if(checked)sharedState.chosen.add(id);else sharedState.chosen.delete(id);paintSharedFlow();requestAnimationFrame(()=>{H.layout();drawEdges();});}
  };
  const flow=workflowPage?.options(flowOptions);
  const effective=flow&&flow!==flowOptions?flow:{...flowOptions,connectInput:sources,tryCalculation:step=>openFunction(step),reviewContext:{definition:view,saved:true,contextKind:'composition'}};const assessed=guide?.update(effective)||effective;const decorateFlow=()=>{workflowPage?.decorate(flowOptions);guide?.decorate(assessed);sharedFlow.finishReview();};sharedFlow.paint({...assessed,checkingSequence:workflowPage?.checkingSequence?.(view.packageId),afterPaint:decorateFlow});decorateFlow();
 }
 function requestSharedFlow(){
  if(view?.javaAuthoringPilot)return;
  if(!view||document.body.dataset.view!=='composition'||busy||setupPending||cleanupPending||saveFailure||draftStarting||draftState?.running)return;
  const stamp=sharedStamp();if(sharedState.stamp===stamp&&(sharedState.loading||sharedState.model||sharedState.failure))return;
  sharedState={stamp,model:null,chosen:new Set(),loading:false,failure:''};if(!view.steps.some(s=>s.step?.rune)){paintSharedFlow();return;}
  const mine=++sharedSerial,owner=view.packageId,visit=epoch,revision=view.packageRevision,hash=view.contentHash;sharedState.loading=true;paintSharedFlow();
  Promise.all([call('/api/workbench/compositions/'+owner+'/setup/preview','POST',{expectedRevision:revision,contentHash:hash}),call('/api/workbench/compositions/'+owner+'/runtime/preview','POST',{expectedRevision:revision,contentHash:hash}).catch(()=>null),call('/api/workbench/compositions/'+owner+'/runs').catch(()=>[])]).then(([model,runtime,history])=>{
   if(mine!==sharedSerial||owner!==view?.packageId||visit!==epoch||sharedStamp()!==stamp)return;
   if(model.review?.packageId!==owner||model.review?.expectedRevision!==revision||model.review?.contentHash!==hash||!Array.isArray(model.proposals)||!Array.isArray(model.unresolved))throw Error('The proposed flow did not match this saved contract. Review the latest sources.');
   sharedState.model=model;sharedState.runtime=runtime;sharedState.history=history;sharedState.chosen=new Set(model.proposals.filter(p=>p.kind==='connection').map(p=>p.id));
  }).catch(error=>{if(mine===sharedSerial&&owner===view?.packageId&&visit===epoch&&sharedStamp()===stamp)sharedState.failure=error.message||'Proposed sources could not be loaded.';
  }).finally(()=>{if(mine!==sharedSerial||owner!==view?.packageId||visit!==epoch||sharedStamp()!==stamp)return;sharedState.loading=false;if(document.body.dataset.view==='composition'){paintSharedFlow();if(allowInitialFit){allowInitialFit=false;frameReadableCanvas();}}});
 }
 async function retrySharedFlow(){
  if(!view||sharedApplying||busy||setupPending)return;const owner=view.packageId,visit=epoch;await flight;const latest=await call('/api/workbench/compositions/'+owner);if(owner!==view?.packageId||visit!==epoch)return;view=latest;sharedSerial++;sharedState={stamp:'',model:null,chosen:new Set(),loading:false,failure:''};render();
 }
 async function applySharedFlow(){
  if(!view||sharedApplying||busy||setupPending||cleanupPending||sharedState.loading||!sharedState.model||sharedState.stamp!==sharedStamp()||!sharedState.chosen.size)return;
  const owner=view.packageId,visit=epoch,payload={requestId:uid(),review:clone(sharedState.model.review),selected:[...sharedState.chosen].sort()};
  rememberSetup({id:owner,implicit:true,payload:clone(payload)});sharedApplying=true;readiness();renderReadiness();paintSharedFlow();
  try{const result=await call('/api/workbench/compositions/'+owner+'/setup/apply-implicit','POST',payload);if(owner!==view?.packageId||visit!==epoch)return;
   if(result?.packageId!==owner||result.setupResult?.requestId!==payload.requestId||result.setupResult?.committedRevision!==payload.review.expectedRevision+1||result.packageRevision<result.setupResult.committedRevision)throw Error('The saved connections response could not be verified.');
   rememberSetup(null);view=result;runEpoch++;pruneSamples();sharedSerial++;sharedState={stamp:'',model:null,chosen:new Set(),loading:false,failure:''};if(document.body.dataset.view==='composition')render();H.tell('');
  }catch(error){if(owner!==view?.packageId||visit!==epoch)return;
   const definite=/^(SETUP-[A-Z-]+|RUNTIME-[A-Z-]+|CONFLICT-\d+|SCHEMA-\d+|IDENTITY-\d+|ACCESS-\d+|LIMIT-\d+):/.test(error.message||'');
   if(definite){rememberSetup(null);sharedState={stamp:sharedStamp(),model:null,chosen:new Set(),loading:false,failure:'Connections were not applied. '+error.message};}
   else sharedState.failure='The save could not be confirmed. Check the saved setup result before making another change.';
   if(document.body.dataset.view==='composition')render();
  }finally{sharedApplying=false;if(owner===view?.packageId&&visit===epoch){readiness();if(document.body.dataset.view==='composition'){paintSharedFlow();renderReadiness();}}}
 }

 // Preview and bulk application are separate, explicit authoring actions.
 let setupPending=null,setupDialog=null;
 const setupKey=id=>'friel.native.setup.'+id;
 function rememberSetup(value){setupPending=value;try{if(value)sessionStorage.setItem(setupKey(value.id),JSON.stringify(value));else if(view)sessionStorage.removeItem(setupKey(view.packageId));}catch{}}
 function restoreSetup(){setupPending=null;try{const saved=JSON.parse(sessionStorage.getItem(setupKey(view.packageId))||'null');if(saved?.id===view.packageId&&saved.payload?.review?.packageId===view.packageId&&typeof saved.payload.requestId==='string')setupPending=saved;}catch{}}
 function setupRecovery(){document.querySelectorAll('.native-setup-recovery').forEach(e=>e.remove());if(!setupPending||setupPending.id!==view?.packageId)return;const box=el('section','','native-cleanup-notice native-setup-recovery');box.append(el('p','Setup save needs a result check.'),button('Check saved setup',suggestSetup,'primary'));document.querySelector('.visual-workspace').prepend(box);}
 async function suggestSetup(){
  if(!view)return;if(!setupPending){if(document.body.dataset.view!=='composition')render();await retrySharedFlow();sharedFlow.openConnections();return;}if(setupDialog?.open){setupDialog.focus();return;}if(busy||submitting||runJob||refreshingSetup||draftStarting||draftState?.running){H.tell('Wait for the current save, draft or test to finish before suggesting setup.');return;}await flight.catch(()=>{});if(!view)return;if(setupDialog?.open)return;
  const owner=view.packageId,visit=epoch,fromView=document.body.dataset.view,fromRun=fromView==='run';let model=null,payload=setupPending?.id===owner?clone(setupPending.payload):null,working=false,selection=new Set();
  const d=context('Suggest setup',(body,dialog)=>{dialog.classList.add('native-setup-dialog');const notice=el('p','','native-setup-status');notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');const content=el('div','','native-setup-content'),footer=el('div','','native-dialog-actions');body.append(notice,content,footer);
   const valid=()=>dialog.open&&view?.packageId===owner&&epoch===visit&&document.body.dataset.view===fromView;
   const close=dialog.querySelector('.native-dialog-close');
   const setWorking=value=>{working=value;dialog.setAttribute('aria-busy',String(value));close.disabled=value&&!!payload;content.querySelectorAll('input').forEach(e=>e.disabled=value||!!payload);footer.querySelectorAll('button').forEach(e=>{if(e!==close)e.disabled=value;});if(!value&&!payload)apply.disabled=!selection.size;};
   const count=()=>{const n=selection.size;apply.textContent='Apply selected setup'+(n?' · '+n:'');apply.disabled=working||!n;};
   const apply=button('Apply selected setup',async()=>{
    if(working||!valid()||!selection.size&&!payload)return;
    if(!payload){payload={requestId:uid(),review:clone(model.review),selected:[...selection].sort()};rememberSetup({id:owner,payload:clone(payload)});setupRecovery();readiness();updateRunControls();}
    setWorking(true);notice.textContent='Saving selected setup…';
    try{
     const result=await call('/api/workbench/compositions/'+owner+'/setup/'+(setupPending?.implicit?'apply-implicit':'apply'),'POST',payload);if(!valid())return;
     if(result?.packageId!==owner||result.setupResult?.requestId!==payload.requestId||result.setupResult?.committedRevision!==payload.review.expectedRevision+1||result.packageRevision<result.setupResult.committedRevision)throw Error('The saved setup response could not be verified.');
     rememberSetup(null);view=result;runEpoch++;pruneSamples();if(fromRun){syncNavigator();setupRecovery();await openRun({fresh:true});}else render();dialog.close();H.tell('Selected setup saved. Review the remaining requirements before testing.');
    }catch(error){if(!valid())return;const definite=/^(SETUP-[A-Z-]+|RUNTIME-[A-Z-]+|CONFLICT-\d+|SCHEMA-\d+|IDENTITY-\d+|ACCESS-\d+|LIMIT-\d+):/.test(error.message||'');
     if(definite){rememberSetup(null);payload=null;selection.clear();apply.hidden=true;latest.hidden=false;notice.textContent='Setup was not applied. '+error.message;}
     else{notice.textContent='The save could not be confirmed. Retry the saved request to check its result. Earlier revisions are retained.';apply.textContent='Retry saved setup';apply.hidden=false;latest.hidden=true;}
    }finally{if(valid()){setWorking(false);if(!payload)apply.disabled=!selection.size;setupRecovery();readiness();updateRunControls();}}
   },'primary');
   const latest=button('Review latest setup',async()=>{if(working||!valid())return;setWorking(true);try{const saved=await call('/api/workbench/compositions/'+owner);if(!valid())return;view=saved;syncNavigator();await load();}catch(error){if(valid())notice.textContent=error.message;}finally{if(valid())setWorking(false);}},'');latest.hidden=true;footer.append(close,latest,apply);apply.disabled=true;
   const renderProposal=()=>{
    content.replaceChildren();selection=new Set(model.proposals.map(p=>p.id));
    content.append(el('p','Review the proposed connections and test inputs. Existing choices and the final-result selection are preserved.','native-setup-intro'));
    const groups=[['connection','Connect step outputs'],['reuse','Reuse existing test inputs'],['external','Provide test values']];
    for(const [kind,title]of groups){const rows=model.proposals.filter(p=>p.kind===kind);if(!rows.length)continue;const section=el('section','','native-setup-section');section.append(el('h3',title));const list=el('ul','','native-setup-options');for(const p of rows){const item=el('li'),label=el('label','','native-setup-choice'),input=el('input');input.type='checkbox';input.checked=true;input.value=p.id;input.addEventListener('change',()=>{if(input.checked)selection.add(p.id);else selection.delete(p.id);count();});const copy=el('span');copy.append(el('strong',p.kind==='external'?p.name:p.sourceLabel),el('span',p.type,'native-setup-type'));for(const t of p.targets)copy.append(el('span','→ '+t.componentName+' · '+t.inputName,'native-setup-target'));const why=el('details','','native-setup-reason');why.append(el('summary','Why this suggestion'),el('p',p.reason));label.append(input,copy);item.append(label,why);list.append(item);}section.append(list);content.append(section);}
    if(model.unresolved.length){const notes=el('details','','native-setup-unresolved');notes.open=true;notes.append(el('summary',model.unresolved.length+' requirement'+(model.unresolved.length===1?'':'s')+' still need review'));const list=el('ul');for(const item of model.unresolved){const row=el('li');row.append(el('strong',item.componentName+(item.inputName?' · '+item.inputName:'')),el('p',item.reason));list.append(row);}notes.append(list);content.append(notes);}
    const shared=model.proposals.filter(p=>p.kind==='external'&&p.targets.length>1).length;notice.textContent=model.proposals.length?model.proposals.length+' suggestions'+(shared?' · '+shared+' shared test input'+(shared===1?'':'s'):'')+(model.unresolved.length?' · '+model.unresolved.length+' requirements to review':''):'No unambiguous setup changes are available. Your existing choices are preserved.';apply.hidden=false;latest.hidden=true;count();
   };
   async function load(){if(!valid())return;setWorking(true);notice.textContent='Checking saved inputs and available outputs…';content.replaceChildren();footer.hidden=false;apply.disabled=true;latest.hidden=true;const revision=view.packageRevision,hash=view.contentHash;
    try{const result=await call('/api/workbench/compositions/'+owner+'/setup/preview','POST',{expectedRevision:revision,contentHash:hash});if(!valid())return;if(view.packageRevision!==revision||view.contentHash!==hash||result.review?.packageId!==owner||result.review?.expectedRevision!==revision||result.review?.contentHash!==hash||!Array.isArray(result.proposals)||!Array.isArray(result.unresolved))throw Error('The setup context changed. Review the latest saved setup.');model=result;renderProposal();}
    catch(error){if(valid()){notice.textContent=error.message||'Setup suggestions could not be loaded.';apply.hidden=true;latest.hidden=false;}}
    finally{if(valid()){footer.hidden=false;setWorking(false);if(!payload)apply.disabled=!selection.size;}}
   }
   dialog.addEventListener('cancel',event=>{if(working&&payload)event.preventDefault();});
   if(payload){notice.textContent='A previous setup save needs a result check. Retry sends the same saved request and cannot duplicate its inputs.';apply.textContent='Check saved setup';apply.disabled=false;}
   else queueMicrotask(()=>load());
  });setupDialog=d;const navigation=new MutationObserver(()=>{if(document.body.dataset.view!==fromView)d.close();});navigation.observe(document.body,{attributes:true,attributeFilter:['data-view']});d.addEventListener('close',()=>{navigation.disconnect();if(setupDialog===d)setupDialog=null;});
 }

 function calculationCard(step, {detailed=false}={}){
  const r=step.step.rune,box=el('div','','native-calculation-preview'),operators={add:'+',subtract:'−',multiply:'×',divide:'÷',eq:'=',ne:'≠',lt:'<',le:'≤',gt:'>',ge:'≥',and:'and',or:'or',concat:'join text'},unary={not:'Not',exists:'Has a value',absent:'Is absent'};let left=192,limited=false;
  box.setAttribute('role','group');box.setAttribute('aria-label','Saved calculation for '+(r.output.name||'Unnamed result'));
  const formula=!detailed&&window.FrielFormulaReading?.text(r,window.FrielFormulaReading.readingSources(workflowPage?.current()?.steps||view?.steps,step.occurrenceId));
  if(formula){
   const summary=el('p',formula,'saved-business-formula');
   const detail=el('details');
   detail.append(el('summary','Detailed logic'),calculationCard(step,{detailed:true}));
   box.append(summary,detail);
   return box;
  }
  const unavailable=message=>{limited=true;return el('span',message,'native-calculation-unresolved');};
  const literal=value=>{const text=String(value);if(text.length>160){limited=true;return text.slice(0,160)+'…';}return text;};
  function expression(e,depth=0,seen=new Set()){
   if(!e||typeof e!=='object')return unavailable('Missing expression');
   if(depth>16||--left<0)return unavailable('Further calculation in Builder');
   if(e.kind==='hole')return unavailable('Choose a value');
   if(e.kind==='reference'){const p=r.inputs.find(p=>p.id===e.inputId);return !p?unavailable('Missing input'):typeof p.name==='string'&&p.name.trim().length?el('span',p.name,'native-calculation-value'):unavailable('Unnamed input');}
   if(e.kind==='result')return e.outputId!==r.output.id?unavailable('Missing result'):typeof r.output.name==='string'&&r.output.name.trim().length?el('span',r.output.name,'native-calculation-value'):unavailable('Unnamed result');
   if(['number','int'].includes(e.kind))return (typeof e.value==='string'&&e.value.trim().length)||(typeof e.value==='number'&&Number.isFinite(e.value))?el('span',literal(e.value),'native-calculation-value'):unavailable('Missing number');
   if(e.kind==='string')return typeof e.value==='string'?el('span',e.value===''?'Empty text':literal(JSON.stringify(e.value)),'native-calculation-value'):unavailable('Missing text');
   if(e.kind==='boolean')return typeof e.value==='boolean'?el('span',e.value?'True':'False','native-calculation-value'):unavailable('Missing Boolean');
   if(['date','time','dateTime','zonedDateTime'].includes(e.kind))return typeof e.value==='string'&&e.value.trim().length?el('span',e.kind+' '+literal(e.value),'native-calculation-value'):unavailable('Missing '+e.kind);
   if(e.kind==='empty')return el('span','No value (absent)','native-calculation-value');
   if(e.kind==='alias'){
    const a=(r.aliases||[]).find(a=>a.id===e.aliasId);if(!a)return unavailable('Missing named calculation');if(seen.has(e.aliasId))return unavailable('Circular named calculation');const next=new Set(seen);next.add(e.aliasId);const value=el('span','','native-calculation-alias');value.append(el('span',a.name||'Unnamed calculation','native-calculation-alias-name'),expression(a.expression,depth+1,next));return value;
   }
   if(Object.hasOwn(operators,e.kind)){const group=el('span','','native-calculation-expression');group.append(document.createTextNode('('),expression(e.left,depth+1,seen),el('span',' '+operators[e.kind]+' ','native-calculation-operator'),expression(e.right,depth+1,seen),document.createTextNode(')'));return group;}
   if(Object.hasOwn(unary,e.kind)){const group=el('span','','native-calculation-expression');group.append(document.createTextNode(unary[e.kind]+' ('),expression(e.value,depth+1,seen),document.createTextNode(')'));return group;}
   if(e.kind==='if'){
    const decisions=el('span','','native-calculation-decisions'),rules=Array.isArray(e.rules)?e.rules:[];if(!rules.length)decisions.append(unavailable('Missing decision rule'));
    for(const [i,rule]of rules.slice(0,16).entries()){const branch=el('span','','native-calculation-branch'),condition=el('span','','native-calculation-condition'),result=el('span','','native-calculation-then');condition.append(el('span',i?'Else if ':'If ','native-calculation-word'),expression(rule?.when,depth+1,seen));result.append(el('span','Then return ','native-calculation-word'),expression(rule?.then,depth+1,seen));branch.append(condition,result);decisions.append(branch);}
    if(rules.length>16)decisions.append(unavailable('Further decision rules in Builder'));
    const otherwise=el('span','','native-calculation-otherwise');otherwise.append(el('span','Otherwise return ','native-calculation-word'),expression(e.otherwise,depth+1,seen));decisions.append(otherwise);return decisions;
   }
   return unavailable('Full calculation available in Builder');
  }
  const root=r.set?.expression,main=el('div','','native-calculation-main');
  if(r.set?.target!==r.output.id)main.append(unavailable('Result target is incomplete'));
  else if(root&&Object.hasOwn(operators,root.kind)){main.classList.add('native-calculation-binary');main.append(expression(root.left,1),el('span',operators[root.kind],'native-calculation-symbol'),expression(root.right,1));}
  else main.append(expression(root));
  box.append(main);
  const groups=[['Input requirements',r.conditions||[]],['Result requirements',r.postconditions||[]],['Additional result items',r.additions||[]]],types=(r.localTypes||[]).flatMap(t=>(t.conditions||[]).map(c=>({...c,name:t.name+' · '+(c.name||'Type rule')}))),valueRules=[...(r.inputs||[]),r.output,...(r.localTypes||[]).flatMap(t=>[t,...(t.fields||[])])].filter(p=>Object.keys(p.constraints||{}).length);
  groups.push(['Declared type requirements',types]);const count=groups.reduce((n,[,items])=>n+items.length,0)+valueRules.length;
  if(count){const extra=el('details','','native-calculation-extra');extra.append(el('summary','Further logic · '+count));for(const [label,items]of groups){if(!items.length)continue;extra.append(el('h4',label));for(const item of items.slice(0,16)){extra.append(el('p',item.name||label,'native-calculation-extra-name'),expression(item.expression));}if(items.length>16)extra.append(unavailable('Further requirements in Builder'));}if(valueRules.length)extra.append(el('p','Value rules on '+valueRules.map(p=>p.name||'Unnamed declaration').join(', ')+'. Inspect the function for full declarations.'));extra.addEventListener('toggle',()=>requestAnimationFrame(()=>H.layout()));box.append(extra);}
  if(limited)box.append(el('p','Partial preview. Inspect the function for the complete saved calculation and requirements.','native-calculation-note'));
  return box;
 }
 function renderSelected(step){
  const graph=$('visual-graph'),inputs=$('visual-inputs'),fn=$('visual-function'),output=$('visual-output'),r=step.step?.rune;graph.classList.add('native-canvas');graph.classList.toggle('empty',!step.function);graph.setAttribute('aria-label',title(step)+': Inputs, Function, Output');inputs.replaceChildren();fn.replaceChildren();output.replaceChildren();inputs.dataset.column='Inputs'+(r?' ('+r.inputs.length+')':'');fn.dataset.column='Function';output.dataset.column='Output';
  if(!step.function){const empty=el('div','','component-empty-function'),copy=el('div','','component-empty-copy');copy.append(el('h4','No function selected'),el('p','Create a new function or reuse a saved function on the Functions screen.','visual-empty'));empty.append(el('span','◇','component-empty-icon'),copy,button('Create function',()=>createFunction(step),'primary'));inputs.append(empty);return;}
  const built=H.canvasCard('function',step.step?.name||'Function unavailable','','',undefined,'',{breakWords:false,onSelect:()=>openFunction(step)}),status=el('p',step.function.kind==='draft'?'Saved draft':`Revision ${step.function.revision} · ${step.approved?'Approved':'Unapproved'}`,'visual-card-source');
  if(r){built.card.classList.add('native-calculation-card');}else{built.card.append(status);if(!planning?.components?.[step.occurrenceId]&&step.step?.purpose&&step.step.purpose!==step.step.name)built.card.append(el('p',step.step.purpose,'visual-card-description'));}
  if(step.function.kind==='definition')built.card.append(el('p','Version '+step.function.revision+' · '+(step.approved?'Approved':'Not approved'),'component-approval-state'));
  built.card.append(button('Open function',()=>openFunction(step),'visual-card-action component-open-function'));
  const details=el('details','','component-function-details');details.append(el('summary',r?'View logic':'Function details'));if(r)details.append(calculationCard(step));details.append(button('Change function',()=>chooseFunction(step),'visual-card-action'));
  if(r){details.append(status);if(step.step?.purpose)details.append(el('p',step.step.purpose,'visual-card-description'));}
  if(step.newerDraft)details.append(button('Newer draft available · review',()=>openFunction(step),'visual-card-action component-inspect-secondary'));
  if(r){const signature=el('dl','','component-signature');for(const p of [...r.inputs,r.output])signature.append(el('dt',p.name),el('dd',typeLabel(p,r.localTypes||[])));details.append(signature);}
  details.addEventListener('toggle',()=>requestAnimationFrame(()=>{H.layout();drawEdges();}));built.card.append(details);built.card.prepend(el('span','','visual-port input-anchor'));built.card.append(el('span','','visual-port output-anchor'));fn.append(built.card);
  if(step.referenceError)fn.append(el('p',step.referenceError,'field-error'));
  if(!r)return;for(const p of r.inputs)inputs.append(inputControl(step,p,true));output.append(outputControl(step,true));
 }
 function summaryType(p,locals){const full=typeLabel(p,locals);return full.slice(0,full.lastIndexOf(' · '))+(p.max===1?'':' list');}
 function renderSummary(card,step){
  if(!step.function){card.append(el('p','No function selected','native-summary-empty'),button('Create function',()=>createFunction(step)));return;}
  if(step.step?.rune){const inputs=el('section','','board-accepts native-summary-section');inputs.setAttribute('aria-label','Inputs');inputs.append(el('h3','Inputs','native-summary-label'));for(const p of step.step.rune.inputs)inputs.append(inputControl(step,p,false));if(!step.step.rune.inputs.length)inputs.append(el('p','No inputs','native-summary-empty'));card.append(inputs,outputControl(step,false));}
  else card.append(el('p',step.referenceError||'Function unavailable. Open step to inspect its saved reference.','field-error native-summary-empty'));
 }
 function findingMessage(finding){
  if(finding.code!=='INCOMPLETE-001')return finding.message;
  const step=view.steps.find(s=>s.occurrenceId===finding.ownerId),ports=step?.step?.rune.inputs.filter(p=>finding.message==='Connect '+p.name+' or explicitly choose absence for an optional input.')||[],port=ports.length===1?ports[0]:null;
  if(ports.length>1)return title(step)+': Choose a source for each unfinished input. Open its source chooser to see the choices allowed by its declared cardinality.';
  if(port)return title(step)+' · '+port.name+': Choose a source or enter a value when testing.'+(port.min===0?' You may also leave this optional input absent.':'');
  if(finding.message==="Choose the composition's final output.")return 'Choose an output, then select “Use as contract result”.';
  return (step?title(step)+': ':'')+finding.message;
 }
 const capturedRuns=new Map();let cleanupPending=null,cleanupAncillary=null;
 function cleanupInfo(subject=view){const present=new Set((subject?.instruction?.stepOccurrences||[]).map(c=>c.id)),owners=new Set(),missing=new Set(),removedBindings=[];for(const b of subject?.instruction?.bindings||[]){const into=!present.has(b.destination.occurrenceId),from=b.source.kind==='output'&&!present.has(b.source.occurrenceId);if(into||from){owners.add(b.id);removedBindings.push(b);if(into)missing.add(b.destination.occurrenceId);if(from)missing.add(b.source.occurrenceId);}}let final=false;for(const e of subject?.instruction?.exports||[])if(e.source?.kind==='output'&&!present.has(e.source.occurrenceId)){missing.add(e.source.occurrenceId);owners.add(subject.composition.id);final=true;}for(const input of subject?.composition?.inputs||[]){const consumers=(subject.instruction.bindings||[]).filter(b=>b.source.kind==='input'&&b.source.inputId===input.instructionInputId);if(consumers.length&&consumers.every(b=>owners.has(b.id)))owners.add(input.id);}return {needed:missing.size>0,owners,missing,final};}
 function cleanupKey(id){return 'friel.native.cleanup.'+id;}
 function rememberCleanup(value){cleanupPending=value;if(value)sessionStorage.setItem(cleanupKey(value.id),JSON.stringify(value));else if(view)sessionStorage.removeItem(cleanupKey(view.packageId));}
 function pruneSamples(){const ids=new Set(view.composition.inputs.map(p=>p.id));sampleValues=Object.fromEntries(Object.entries(sampleValues).filter(([id])=>ids.has(id)));sampleGeneration++;}
 function forgetRemovedSources(removed){const ids=new Set(removed),prefix='friel.function.sources.'+view.packageId+'.';for(const key of Object.keys(sessionStorage)){if(!key.startsWith(prefix))continue;try{const plan=JSON.parse(sessionStorage.getItem(key));const origin=JSON.parse(plan.origin);if(ids.has(origin.occurrenceId)){sessionStorage.removeItem(key);continue;}for(const [port,source]of Object.entries(plan.sources||{}))if(source.kind==='output'&&ids.has(source.occurrenceId)){delete plan.sources[port];delete plan.contracts?.[port];delete plan.validation?.[port];}sessionStorage.setItem(key,JSON.stringify(plan));}catch{}}
  try{const origin=JSON.parse(sessionStorage.getItem('friel.function.origin')||'null');if(origin?.compositionId===view.packageId&&ids.has(origin.occurrenceId))sessionStorage.removeItem('friel.function.origin');}catch{}pendingOutput=null;connectStart=null;suppressConnectionClick=false;
 }
 async function retryCleanupLayout(){const saved=cleanupAncillary;if(!saved||view?.packageId!==saved.id)return;await call(route()+'/presentation','PUT',{expectedRevision:view.packageRevision,order:order.filter(id=>view.steps.some(s=>s.occurrenceId===id))});cleanupAncillary=null;renderReadiness();}
 async function cleanupDialog(mode='repair',occurrence=null,recovery=null){
  if(setupPending)return suggestSetup();
  if(!view)return;if(cleanupPending&&!recovery)return cleanupDialog(cleanupPending.mode,cleanupPending.occurrence,cleanupPending);await flight.catch(()=>{});if(busy)return;const owner=view.packageId,visit=epoch,options={expectedRevision:view.packageRevision,contentHash:view.contentHash,mode,...(occurrence?{occurrenceId:occurrence}:{})};if(document.body.dataset.view!=='composition')render();let plan=recovery?.plan||null,previewing=false,saving=false,request=0,payload=recovery?.payload||null;
  const d=context(mode==='remove'?'Remove step?':'Review removed step connections',(body,dialog)=>{dialog.classList.add('native-cleanup-dialog');dialog.querySelector('.native-dialog-close').remove();const valid=()=>dialog.open&&view?.packageId===owner&&epoch===visit;
   const paint=()=>{body.replaceChildren();if(!plan){body.append(el('p',previewing?'Reviewing connections…':'The removal impact could not be loaded.'));if(!previewing)body.append(button('Retry review',()=>load()));body.append(button('Cancel',()=>dialog.close()));return;}const impact=plan.impact;if(mode==='remove'){
      dialog.classList.add('f-remove');
      dialog.querySelector('h2').textContent=impact.componentName?'Remove “'+impact.componentName+'”?':'Remove this step?';
    }else body.append(el('p','Review connections to steps you removed.','native-cleanup-intro'));
    const list=el('ul','','native-cleanup-effects');if(impact.incoming.length)list.append(el('li',impact.incoming.length+' connection'+(impact.incoming.length===1?'':'s')+' into the removed step will be removed.'));for(const consumer of impact.disconnected)list.append(el('li',(consumer.componentName||'Component')+' will need a new source for '+consumer.inputName+'.'));if(impact.clearsFinalResult)list.append(el('li','Choose another final result after removal.'));if(!list.children.length)list.append(el('li',mode==='remove'?'No other step depends on this one.':'Obsolete references will be removed.'));body.append(list);
    if(impact.inputChoices.length){const choices=el('fieldset','','native-cleanup-inputs');choices.append(el('legend','Remove unused runtime inputs'));for(const input of impact.inputChoices){const label=el('label'),check=el('input');check.type='checkbox';check.checked=input.selected;check.dataset.cleanupInput=input.publicInputId;check.disabled=previewing||saving||!!payload;check.addEventListener('change',()=>{const selected=[...body.querySelectorAll('[data-cleanup-input]:checked')].map(e=>e.dataset.cleanupInput);options.removeInputIds=selected;load(input.publicInputId);});label.append(check,el('span',input.name||'Unnamed input'));if(!input.touched)label.append(el('small','Already unused · optional'));choices.append(label);}body.append(choices);}
    if(mode==='repair'&&plan.finalOptions.length){const label=el('label','Final result'),select=el('select');select.id='cleanup-final-result';select.append(new Option('Choose later',''));for(const [n,choice]of plan.finalOptions.entries())select.append(new Option(choice.label,String(n)));const chosen=plan.finalOptions.findIndex(p=>JSON.stringify(p.source)===JSON.stringify(plan.review.finalSource));select.value=chosen<0?'':String(chosen);select.disabled=previewing||saving||!!payload;select.addEventListener('change',()=>{options.finalSource=select.value===''?null:clone(plan.finalOptions[Number(select.value)].source);load('final');});label.append(select);body.append(label);}
    if(mode!=='remove'){body.append(el('p','Earlier saved versions and test history are retained.','native-cleanup-history'));const details=el('details','','native-cleanup-technical');details.append(el('summary','Technical details'),el('pre',JSON.stringify({review:plan.review,impact:plan.impact,findings:plan.currentFindings},null,2)));body.append(details);}const actions=el('div','','native-dialog-actions');if(payload)actions.append(button('Review current saved contract',async()=>{if(!valid()||saving)return;const latest=await call('/api/workbench/compositions/'+owner);if(!valid()||latest.packageRevision<payload.review.expectedRevision)throw Error('The current saved version could not be confirmed.');view=latest;rememberCleanup(null);flight=Promise.resolve();saveFailure=null;lastEdit=null;pruneSamples();pendingOutput=null;connectStart=null;render();dialog.close();H.tell('Current saved version loaded. Review its connections before making another change.');}));actions.append(button('Cancel',()=>dialog.close()),button(saving?'Saving…':payload?'Check saved result':mode==='remove'?'Remove step':'Clean up removed step connections',submit,'primary'));for(const control of actions.querySelectorAll('button'))control.disabled=saving||previewing;body.append(actions);};
   const load=async focus=>{if(!valid()&&dialog.isConnected===false)return;const token=++request;previewing=true;paint();try{const result=await call('/api/workbench/compositions/'+owner+'/component-cleanup/preview','POST',options);if(!valid()||token!==request)return;plan=result;}catch(error){if(valid()&&token===request){plan=null;showError(error);}}finally{if(valid()&&token===request){previewing=false;paint();if(!focus)body.querySelector('.native-dialog-actions button')?.focus();if(focus==='final')body.querySelector('#cleanup-final-result')?.focus();else if(focus)body.querySelector(`[data-cleanup-input="${CSS.escape(focus)}"]`)?.focus();}}};
   const submit=async()=>{if(!valid()||saving||previewing||!plan)return;if(!payload){payload={requestId:uid(),review:clone(plan.review)};rememberCleanup({id:owner,mode,occurrence,plan:clone(plan),payload:clone(payload)});}saving=true;busy++;readiness();paint();const operation=flight.catch(()=>{}).then(()=>call('/api/workbench/compositions/'+owner+'/component-cleanup/apply','POST',payload));flight=operation;
    try{const result=await operation;if(view?.packageId!==owner||epoch!==visit)return;if(result.cleanupResult?.requestId!==payload.requestId)throw Error('The cleanup response did not match this review. Check the saved result.');view=result;rememberCleanup(null);saveFailure=null;lastEdit=null;pruneSamples();forgetRemovedSources(plan.impact.removedOccurrenceIds);order=order.filter(id=>view.steps.some(s=>s.occurrenceId===id));if(!view.steps.some(s=>s.occurrenceId===selected))selected=order[0]||view.steps[0]?.occurrenceId||'';render();dialog.close();H.tell('');try{await call(route()+'/presentation','PUT',{expectedRevision:view.packageRevision,order});cleanupAncillary=null;}catch(error){cleanupAncillary={id:owner};renderReadiness();}document.querySelector(`[data-component="${CSS.escape(selected)}"] .board-open`)?.focus({preventScroll:true});if(!selected)$('add-step').focus();}
    catch(error){if(valid()){saving=false;paint();showError({message:'Could not confirm the cleanup. Check the saved result before making another change. '+(error.message||'')});renderReadiness();}}
    finally{busy--;saving=false;readiness();if(valid())paint();}
   };
   dialog.addEventListener('cancel',event=>{if(saving)event.preventDefault();});paint();queueMicrotask(()=>{if(payload){paint();body.querySelector('.native-dialog-actions button')?.focus();}else load();});
  });return d;
 }
 function chooseFinalResult(){const choices=view.steps.filter(s=>s.step?.rune.output);if(!choices.length){$('add-step').focus();return;}context('Choose the contract’s final result',(body,d)=>{for(const step of choices)body.append(button(title(step)+' → '+step.step.rune.output.name,async()=>{await edit('finalOutput',{source:{kind:'output',occurrenceId:step.occurrenceId,outputPortId:step.step.rune.output.id,fieldPath:[]}});d.close();}));});}
 async function historicalSnapshot(record,id,token,opening,visit){if(!record||sameRunSubject(record,runView))return;try{const snapshot=await call('/api/workbench/compositions/'+id+'/runs/'+record.runId+'/snapshot');if(!sameReference(snapshot.composition,record.composition)||!Array.isArray(snapshot.steps)||new Set(snapshot.steps.map(s=>s.occurrenceId)).size!==snapshot.steps.length||snapshot.steps.some(s=>typeof s.occurrenceId!=='string'||typeof s.name!=='string'||s.step&&!Array.isArray(s.step.rune?.inputs)||(record.components||[]).some(row=>row.occurrenceId===s.occurrenceId&&row.function&&!sameReference(row.function,s.function))))return;if(view?.packageId===id&&epoch===visit&&runEpoch===token&&testOpenRequest===opening&&(run?.runId===record.runId||testHistory.some(item=>item.runId===record.runId))){capturedRuns.set(record.runId,snapshot);if(run?.runId===record.runId)renderRunResult();else renderTestHistory();}}catch{} }
 function renderReadiness(){setupRecovery();$('component-overview').replaceChildren();document.querySelectorAll('.native-cleanup-notice:not(.native-setup-recovery)').forEach(n=>n.remove());if(!view)return;const info=cleanupInfo(),notice=el('section','','native-cleanup-notice');if(cleanupPending?.id===view.packageId){notice.append(el('p','Cleanup needs a saved-result check.'),button('Check saved result',()=>cleanupDialog(cleanupPending.mode,cleanupPending.occurrence,cleanupPending)));}else if(cleanupAncillary?.id===view.packageId){notice.append(el('p','Cleanup saved. Canvas layout could not be saved.'),button('Retry layout save',retryCleanupLayout));}else if(info.needed){notice.append(el('p','Connections to removed steps need cleanup.'),button('Review removed step connections',()=>cleanupDialog()));}if(notice.children.length)document.querySelector('.visual-workspace').prepend(notice);}



 async function addComponent(onAdded){
  const id=view.packageId;
  await flight;await canvasSave;await workflowPage?.settle?.();
  if(view?.packageId!==id)return;
  const current=workflowPage?.current();
  if(current?.saved&&current.definition.profileLock.profile!=='friel-composer-workflow/4')return rename(null,onAdded);
  return FrielStepPicker.add(id,()=>rename(null,onAdded))
 }
 function stale(){sampleGeneration++;renderRunResult();}
 function scalarHelpers(state){const no=()=>{};let editor;const field=(parent,label,value,oninput,multi=false)=>{const l=el('label',label),input=el(multi?'textarea':'input');input.value=value;input.addEventListener('input',()=>oninput(input.value));l.append(input);parent.append(l);return input;};editor=window.FrielScalarEditor({state:()=>state,make:el,button,field,context:(title,fill)=>{const dialog=context(title,body=>fill(body));dialog.addEventListener('close',()=>editor?.contextClosed());return dialog;},done:body=>body.append(button('Done',()=>body.closest('dialog').close())),mutate:no,replace:no,node:no,hole:()=>({kind:'hole',nodeId:uid()}),closeContext:no,announce:H.tell,locked:()=>true,respectTestMin:true,moveInput:no,removeInput:no,inputEditor:no,valueControl:no,operationControl:no,undoHint:'',isScalar:()=>true});return editor;}
 function testSetup(){const setupSubject=runView||view;const page=$('composer-run-dialog');let panel=$('native-test-readiness');if(!panel){panel=el('section','','native-test-readiness');panel.id='native-test-readiness';panel.setAttribute('aria-labelledby','native-test-readiness-title');page.insertBefore(panel,page.querySelector('.run-columns'));}panel.replaceChildren();const ready=!!(setupSubject.validation.ready||wholeResultSource(setupSubject));panel.hidden=ready;const summary=$('run-execution-summary');summary.dataset.readiness=ready?'ready':setupSubject.validation.findings.some(f=>f.code!=='INCOMPLETE-001')?'invalid':'incomplete';summary.textContent='';if(ready)return;
  panel.append(el('h2','Finish setup','native-test-readiness-title'));panel.firstChild.id='native-test-readiness-title';const list=el('ul','','native-test-checklist'),used=new Set(),subject={id:view.packageId,revision:view.packageRevision,hash:view.contentHash,visit:epoch};
  const action=(label,occurrence,inputId)=>{let control;control=button(label,()=>{if(!control.isConnected||document.body.dataset.view!=='run'||runSubjectChanged||epoch!==subject.visit||view?.packageId!==subject.id||view.packageRevision!==subject.revision||view.contentHash!==subject.hash)return;if(occurrence)selected=occurrence;render();requestAnimationFrame(()=>{const card=occurrence&&document.querySelector(`[data-component="${occurrence}"]`),target=inputId?card?.querySelector(`[data-input="${inputId}"] .board-accept`):document.querySelector('.native-component.is-open .native-output');(target||card?.querySelector('.board-open')||$('add-step'))?.focus({preventScroll:true});if(inputId){const step=view.steps.find(s=>s.occurrenceId===occurrence),port=step?.step?.rune.inputs.find(p=>p.id===inputId);if(port)sources(step,port).catch(showError);}else if(label==='Choose output')chooseFinalResult();});},'native-test-fix');return control;};
  const row=(message,help,control)=>{const item=el('li'),copy=el('div');copy.append(el('p',message,'native-test-item-title'));if(help)copy.append(el('p',help,'native-test-item-help'));item.append(copy,control);list.append(item);};
  const obsolete=cleanupInfo();if(obsolete.needed){row('Removed step connections','',button('Review removed step connections',()=>cleanupDialog()));for(const finding of setupSubject.validation.findings)if(obsolete.owners.has(finding.ownerId)&&finding.code==='REF-001')used.add(finding);}
  for(const step of setupSubject.steps){const missing=step.step?.rune.inputs.filter(p=>!setupSubject.instruction.bindings.some(b=>b.destination.occurrenceId===step.occurrenceId&&b.destination.inputPortId===p.id)&&setupSubject.validation.findings.some(f=>f.ownerId===step.occurrenceId&&f.code==='INCOMPLETE-001'&&f.message==='Connect '+p.name+' or explicitly choose absence for an optional input.'))||[];if(!missing.length)continue;for(const finding of setupSubject.validation.findings)if(finding.ownerId===step.occurrenceId&&finding.code==='INCOMPLETE-001'&&missing.some(p=>finding.message==='Connect '+p.name+' or explicitly choose absence for an optional input.'))used.add(finding);for(const port of missing)row('Choose a new source for '+title(step)+' → '+(port.name||'Input'),'',action('Choose source',step.occurrenceId,port.id));}
  for(const finding of setupSubject.validation.findings){if(used.has(finding))continue;const step=view.steps.find(s=>s.occurrenceId===finding.ownerId);if(finding.code==='INCOMPLETE-001'&&finding.message==="Choose the composition's final output.")row('Choose the contract’s final result','',action('Choose output'));else row(findingMessage(finding),'',action(step?'Open '+title(step):'Back to Design Studio',step?.occurrenceId));}
  if(obsolete.needed){const detail=el('details','','native-cleanup-technical');detail.append(el('summary','Technical details'),el('pre',JSON.stringify(setupSubject.validation.findings.filter(f=>obsolete.owners.has(f.ownerId)),null,2)));panel.append(detail);}if(!list.children.length)row('Review the saved setup in Design Studio.','',action('Back to Design Studio'));panel.append(list);
 }
 let refreshingSetup=false,testRefreshError='',testHistory=[];
 async function openRun(options={}){
  if(!options.legacy&&workflowPage){
   const owner=view?.packageId,visit=epoch;
   if(options.reviewIntent&&!workflowPage.active())await workflowPage.prepare();
   await workflowPage.settle();
   if(view?.packageId!==owner||epoch!==visit)return;
   if(workflowPage.active())return workflowPage.openTest(options.reviewIntent);
  }
  delete document.body.dataset.workflowTest;$('composer-run-dialog').setAttribute('aria-labelledby','composer-run-title');
  if(refreshingSetup||document.body.dataset.view==='run'&&(runJob||submitting||loadingHistory))return;
  const id=view?.packageId,visit=epoch,token=++runEpoch,opening=++testOpenRequest,openingView=document.body.dataset.view;if(!id)return;
  const priorContracts=new Map((runView||view).inputContracts.map(input=>[input.id,input]));refreshingSetup=true;testRefreshError='';updateRunControls();
  try{
   await flight;if(view?.packageId!==id||epoch!==visit||runEpoch!==token||testOpenRequest!==opening||document.body.dataset.view!==openingView)return;
   let current=await call('/api/workbench/compositions/'+id);if(view?.packageId!==id||epoch!==visit||runEpoch!==token||testOpenRequest!==opening||document.body.dataset.view!==openingView)return;
   runtimePending=null;const pending=readRuntimePending(id);if(pending){const status=await call('/api/workbench/compositions/'+id+'/runtime/requests/'+pending.payload.requestId);if(status.status==='ready'){current=status;runtimePending=null;sessionStorage.removeItem(runtimeKey(id));}else if(status.status==='conflict'){runtimePending=null;sessionStorage.removeItem(runtimeKey(id));throw Error('The contract changed while test setup was being saved. Refresh setup to review the latest saved contract.');}else if(current.packageRevision>pending.payload.review.expectedRevision){runtimePending=null;sessionStorage.removeItem(runtimeKey(id));}else runtimePending=pending;}
   runtimePreview=null;let projected=current;
   try{const preview=await call('/api/workbench/compositions/'+id+'/runtime/preview','POST',{expectedRevision:current.packageRevision,contentHash:current.contentHash});if(view?.packageId!==id||epoch!==visit||runEpoch!==token||testOpenRequest!==opening||document.body.dataset.view!==openingView)return;if(preview.subject?.packageId!==id||preview.subject?.packageRevision!==current.packageRevision||preview.review?.contentHash!==current.contentHash)throw Error('Runtime input preview did not match the saved contract.');runtimePreview=preview;projected=preview.subject;}catch(error){if(!/^RUNTIME-INVALID:/.test(error.message||''))throw error;}

   const validInputs=new Map(projected.inputContracts.filter(input=>inputConsumers(projected,input).length).map(input=>[input.id,input]));sampleValues=Object.fromEntries(Object.entries(sampleValues).filter(([key])=>{const before=priorContracts.get(key),after=validInputs.get(key);return before&&after&&!before.referenceError&&!after.referenceError&&sameReference({port:before.port,locals:before.localTypes,contract:before.contractRef},{port:after.port,locals:after.localTypes,contract:after.contractRef});}));sampleGeneration++;
   view=current;syncNavigator();runView=clone(projected);submittedInputs=null;runJob=null;submitting=false;progressNotice='';failureRunId=null;runSubjectChanged=false;
   if(!testFlags)testFlags={inputNodes:[...$('composer-run-inputs').childNodes],stepNodes:[...$('composer-run-steps').childNodes],technicalInputNodes:[...$('composer-run-technical-inputs').childNodes],inputModeHidden:$('composer-run-input-mode').closest('details').hidden,readiness:$('run-execution-summary').getAttribute('data-readiness'),stale:$('composer-run-steps').getAttribute('data-stale')};
   H.showView('run');loadingHistory=true;for(const shared of ['composer-run-status','composer-run-evidence','run-results-help','composer-run-flow','composer-run-flow-inspection'])testText(shared,$(shared).textContent);
   for(const [node,value]of [['composer-run-title','Tests'],['run-nav-current','Tests'],['composer-run-revision',view.composition.name],['composer-run-execute','▷ Run test'],['run-samples-title','Test values'],['run-results-title','Result']])testText(node,value);
   testText(document.querySelector('#composer-run-dialog .run-page-head>.run-introduction'),'');$('composer-run-input-mode').closest('details').hidden=true;prepareRunProgress();testSetup();inputForms();mountExampleJourney();
   if(!options.fresh){$('composer-run-dialog').scrollTop=0;($('contract-tests-title')||$('composer-run-title')).focus({preventScroll:true});}
   $('composer-run-flow').textContent=view.validation.topologicalOrder.map(id=>title(view.steps.find(s=>s.occurrenceId===id))).join(' → ');
   let version=$('native-test-version');if(!version){version=el('p','','native-test-version');version.id='native-test-version';$('composer-run-technical').querySelector('summary').after(version);}version.textContent='Saved version '+view.packageRevision+' · exact function revisions and test evidence';$('composer-run-flow-inspection').textContent=JSON.stringify({composition:view.composition,instruction:view.instruction},null,2);
   run=null;renderedGeneration=sampleGeneration-1;renderRunResult();let history;
   try{const loaded=await Promise.all([call('/api/workbench/compositions/'+id+'/runs'),Promise.resolve(null)]);history=loaded[0];if(loaded[1])savedExampleCounts.set(id,(loaded[1].sets||[]).reduce((count,set)=>count+(set.examplesCount||0),0));}catch(error){if(view?.packageId===id&&epoch===visit&&runEpoch===token&&testOpenRequest===opening&&document.body.dataset.view==='run'){loadingHistory=false;testRefreshError=error.message||'Saved tests unavailable';progressNotice='Could not check previous tests. Your values are retained. Try Refresh setup again.';renderRunResult();}return;}
   if(view?.packageId!==id||epoch!==visit||runEpoch!==token||testOpenRequest!==opening||document.body.dataset.view!=='run')return;
   loadingHistory=false;testHistory=history.filter(record=>record?.composition?.id===id&&typeof record.runId==='string'&&/^[a-f0-9-]{36}$/.test(record.runId));const latest=testHistory[testHistory.length-1]||null;
   run=latest&&sameRunSubject(latest,runView)&&(!options.fresh||activeStatus(latest.status))&&(activeStatus(latest.status)||sameTestResult(latest,runView))?latest:null;renderedGeneration=run&&sameReference(run.inputs||{},sampleValues)?sampleGeneration:sampleGeneration-1;
   if(run&&activeStatus(run.status)){submittedInputs=clone(run.inputs||{});sampleValues=clone(submittedInputs);sampleGeneration++;renderedGeneration=sampleGeneration;runJob=makeRunJob(id,run.runId,token,sampleGeneration);inputForms();renderRunResult();pollRun(runJob).catch(showError);}else renderRunResult();
  }catch(error){if(options.fresh&&view?.packageId===id&&epoch===visit&&testOpenRequest===opening){testRefreshError=error.message||'Refresh unavailable';progressNotice='Could not refresh setup. Your values are retained. Try Refresh setup again.';renderRunResult();}else throw error;}
  finally{if(epoch===visit&&testOpenRequest===opening){refreshingSetup=false;updateRunControls();mountExampleJourney();if(options.fresh&&document.body.dataset.view==='run'&&!exampleJourney)$('native-test-refresh')?.focus({preventScroll:true});}}
 }
 function renderTestHistory(){
  const records=testHistory.filter(record=>record.runId!==run?.runId);let panel=$('native-previous-tests');
  if(!panel){panel=el('details','','native-test-history');panel.id='native-previous-tests';document.querySelector('.run-results').append(panel);}
  panel.hidden=!records.length;const opened=new Set([...panel.querySelectorAll('details[open]')].map(node=>node.dataset.historyRun));panel.replaceChildren(el('summary','Previous tests · '+records.length));
  for(const record of [...records].reverse()){
   const entry=el('details','','native-previous-test');entry.dataset.historyRun=record.runId;entry.open=opened.has(record.runId);entry.append(el('summary','Saved version '+record.composition.revision+' · '+testStatus(record.status)));
   const captured=sameRunSubject(record,runView)?runView.steps:capturedRuns.get(record.runId)?.steps||[];
   if(record.finalOutput){const step=captured.find(step=>step.occurrenceId===record.finalOutput.source?.occurrenceId);entry.append(el('p',step?title(step)+' → '+(step.step?.rune.output.name||'Result'):'Recorded result'),el('pre',testValue(record.finalOutput.present,record.finalOutput.actual),'native-history-result'));}
   for(const row of record.components||[]){const step=captured.find(step=>step.occurrenceId===row.occurrenceId),item=el('div','','native-history-component');item.append(el('p',(step?title(step):'Recorded step')+' · '+testStatus(row.status)),button('View recorded details',()=>inspectPreviousTest(record,row,step),'quiet'));entry.append(item);}
   entry.addEventListener('toggle',()=>{if(entry.open&&!sameRunSubject(record,runView)&&!capturedRuns.has(record.runId))historicalSnapshot(record,view.packageId,runEpoch,testOpenRequest,epoch);});panel.append(entry);
  }
 }
 async function inspectPreviousTest(record,row,step){
  const id=view.packageId,visit=epoch,runId=record.runId,occurrence=row.occurrenceId;
  const dialog=context((step?title(step):'Recorded step')+' · previous test',body=>{body.append(el('p','Recorded inputs, result and evidence.'),el('pre',JSON.stringify(row,null,2)));});
  if(!row.details||activeStatus(row.status))return;const key=id+'/'+runId+'/'+occurrence,body=dialog.querySelector('div');
  try{const detail=detailCache.get(key)||await call('/api/workbench/compositions/'+encodeURIComponent(id)+'/runs/'+encodeURIComponent(runId)+'/components/'+encodeURIComponent(occurrence));if(!dialog.open||view?.packageId!==id||epoch!==visit)return;
   if(detail.occurrenceId!==occurrence||row.componentRunId&&detail.componentRunId!==row.componentRunId||detail.runId&&detail.runId!==runId||row.function&&!sameReference(detail.function,row.function))throw Error('The returned details do not match this recorded step.');
   detailCache.set(key,clone(detail));body.replaceChildren(el('p','Recorded inputs, result and evidence.'),el('pre',JSON.stringify(detail,null,2)));
  }catch(error){if(dialog.open&&view?.packageId===id&&epoch===visit)body.append(el('p','Recorded details are unavailable. '+error.message,'field-error'));}
 }

 function display(v){return typeof v==='string'?v:typeof v==='boolean'?String(v):JSON.stringify(v,null,2);}
 function testStatus(status){return ({QUEUED:'Waiting to start…',RUNNING:'Running…',COMPLETED:'Test complete',FAILED:'Test failed',BLOCKED:'Blocked by an earlier step',INTERRUPTED:'Test stopped',EVIDENCE_FAILURE:'Test evidence could not be saved'})[status]||status;}
 function infrastructureFailure(record){return record?.status==='FAILED'&&(record.outcome?.phase==='infrastructure'||record.components?.some(row=>row.status==='FAILED'&&row.outcome?.phase==='infrastructure'));}
 function runStatus(record){return infrastructureFailure(record)?'Test service unavailable':testStatus(record?.status);}
 function testValue(present,actual){return present?(actual===''?'Empty text':display(actual)):'No value (absent)';}
 const activeStatus=s=>['QUEUED','RUNNING'].includes(s);
 const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
 const sameReference=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
 const sameRunSubject=(record,subject)=>!(subject===runView&&runtimePreview?.count>0)&&!!record?.composition&&record.composition.id===subject?.packageId&&record.composition.revision===subject.packageRevision&&record.composition.contentHash===subject.contentHash;
 function wholeResultReadiness(subject){return !!subject?.validation&&(subject.validation.ready||subject.validation.findings?.length>0&&subject.validation.findings.every(f=>f.ownerId===subject.composition.id&&f.code==='INCOMPLETE-001'&&f.message==="Choose the composition's final output.")&&[subject.composition,subject.instruction].every(owner=>['outputs','exports'].every(key=>Array.isArray(owner[key])&&!owner[key].length)));}
 function wholeResultSource(subject){
  return subject?.validation?.ready ? subject.instruction?.exports?.[0]?.source||null : null;
 }
 function sameResultSource(a,b){return !a||!b?a===b:sameReference({...a,fieldPath:a.fieldPath||[]},{...b,fieldPath:b.fieldPath||[]});}
 function sameTestResult(record,subject){const end=wholeResultSource(subject);return !end||sameResultSource(record.finalOutput?.source||subject.instruction.exports[0]?.source,end);}
 function resultSelectionContext(subject){const composition=clone(subject.composition),instruction=clone(subject.instruction);for(const owner of [composition,instruction]){delete owner.outputs;delete owner.exports;}return {composition,instruction,orchestrationLock:subject.orchestrationLock};}
 function orderedRunSteps(subject){const steps=subject?.steps||[],ids=subject?.validation.topologicalOrder||[];return [...ids.map(id=>steps.find(s=>s.occurrenceId===id)).filter(Boolean),...steps.filter(s=>!ids.includes(s.occurrenceId)).sort((a,b)=>a.occurrenceId.localeCompare(b.occurrenceId))];}
 function inputConsumers(subject,input){const declared=subject.composition.inputs.find(p=>p.id===input.id);return subject.instruction.bindings.filter(b=>b.source.kind==='input'&&b.source.inputId===declared?.instructionInputId).map(b=>({step:subject.steps.find(s=>s.occurrenceId===b.destination.occurrenceId),portId:b.destination.inputPortId})).filter(c=>c.step?.step?.rune.inputs.some(p=>p.id===c.portId));}
 function testInputValues(subject,values){const used=new Set(subject.inputContracts.filter(input=>inputConsumers(subject,input).length).map(input=>input.id));return Object.fromEntries(Object.entries(values).filter(([id])=>used.has(id)));}
 function inputForms(){
  const parent=$('composer-run-inputs'),technical=$('composer-run-technical-inputs'),focused=document.activeElement,snapshot=focused?.closest('#native-test-fields')?{token:focused.dataset.testControl,start:focused.selectionStart,end:focused.selectionEnd,input:focused.closest('[data-composition-input]')?.dataset.compositionInput}:null;let focusEditor;parent.replaceChildren();technical.replaceChildren();const subject=runView||view,steps=orderedRunSteps(subject),rank=new Map(steps.map((s,i)=>[s.occurrenceId,i])),groups=new Map();
  for(const input of subject.inputContracts){const consumers=inputConsumers(subject,input).sort((a,b)=>rank.get(a.step.occurrenceId)-rank.get(b.step.occurrenceId)||a.step.step.rune.inputs.findIndex(p=>p.id===a.portId)-b.step.step.rune.inputs.findIndex(p=>p.id===b.portId)||a.portId.localeCompare(b.portId));if(!consumers.length)continue;const first=consumers[0],key=first.step.occurrenceId;if(!groups.has(key))groups.set(key,{step:first.step,rank:rank.get(key),inputs:[]});groups.get(key).inputs.push({input,consumers});}
  if(!groups.size)parent.append(el('p',subject.validation.ready||wholeResultSource(subject)?'No test values needed.':'Set up inputs to enter test values.','native-test-empty'));
  const fields=el('fieldset','','native-test-fields');fields.id='native-test-fields';fields.append(el('legend','Values provided for this test','sr-only'));
  for(const group of [...groups.values()].sort((a,b)=>a.rank-b.rank)){const section=el('section','','native-input-group'),heading=el('h3',group.step?title(group.step):'Other inputs');section.dataset.inputGroup=group.step?.occurrenceId||'other';if(group.step)heading.prepend(el('span',String(rank.get(group.step.occurrenceId)+1),'native-input-number'));section.append(heading);if(group.step?.step?.name){const provenance=el('details','','native-input-function-details');provenance.append(el('summary',title(group.step)+' · Function'),el('p',group.step.step.name,'native-input-function'));technical.append(provenance);}
   group.inputs.sort((a,b)=>{const ports=group.step?.step?.rune.inputs||[],order=id=>{const n=ports.findIndex(p=>p.id===id);return n<0?Infinity:n;};return order(a.consumers[0]?.portId)-order(b.consumers[0]?.portId)||a.input.id.localeCompare(b.input.id);});
   const groupFields=el('div','','native-group-fields');if(group.inputs.length===2&&group.inputs.every(x=>!x.input.referenceError&&['number','int','string'].includes(x.input.port.type)&&x.input.port.min===1&&x.input.port.max===1))groupFields.classList.add('native-input-pair');section.append(groupFields);for(const {input,consumers}of group.inputs){const field=el('div','','native-sample-input');field.dataset.compositionInput=input.id;
    if(input.referenceError)field.append(el('p',input.name||'Input'),el('p',input.referenceError+' Review this input in Design Studio.','field-error'));
    else {const p={...input.port,id:input.id,name:input.name},state={id:input.id,featureProfile:'native-local/5',step:{rune:{inputs:[p],localTypes:input.localTypes||[],output:p,aliases:[],conditions:[],postconditions:[],additions:[],set:{expression:{kind:'hole'}}}}};focusEditor=scalarHelpers(state);focusEditor.testFields(field,sampleValues,rebuild=>{stale();if(rebuild)inputForms();});}
    const consumersById=[...new Map(consumers.map(c=>[c.step.occurrenceId,c.step])).values()];if(consumersById.length!==1||consumersById[0]?.occurrenceId!==group.step?.occurrenceId)field.append(el('p',consumersById.length?'Used by '+consumersById.map(title).join(', '):'No step uses this input. Review it in Design Studio.','native-input-use'));groupFields.append(field);
   }fields.append(section);
  }parent.append(fields);updateRunControls();if(snapshot?.token)focusEditor?.restoreTestFocus(parent,snapshot);else if(snapshot?.input)parent.querySelector(`[data-composition-input="${CSS.escape(snapshot.input)}"] input, [data-composition-input="${CSS.escape(snapshot.input)}"] button`)?.focus({preventScroll:true});
 }
 function prepareRunProgress(){
  if($('native-run-progress'))return;
  const execute=$('composer-run-execute'),back=$('composer-run-close');testFlags.executeHome={parent:execute.parentNode,next:execute.nextSibling};testFlags.backHome={parent:back.parentNode,next:back.nextSibling};
  const actions=el('div','','native-run-heading-actions');actions.id='native-run-heading-actions';back.before(actions);actions.append(back);const refresh=button('Refresh setup',()=>openRun({fresh:true}),'native-test-refresh');refresh.id='native-test-refresh';actions.append(refresh);const setup=button('Review connections',suggestSetup,'native-setup-open');setup.id='native-test-suggest-setup';actions.append(setup);document.querySelector('.run-samples').append(execute);
  const panel=el('section','','native-run-progress');panel.id='native-run-progress';panel.setAttribute('aria-labelledby','native-run-progress-title');const head=el('div','','native-run-section-heading'),heading=el('h2','Execution steps'),count=el('span','','native-run-count');heading.id='native-run-progress-title';count.id='native-run-count';head.append(heading,count);panel.append(head);
  const note=$('composer-run-status').closest('.run-test-note');testFlags.statusHome={parent:note.parentNode,next:note.nextSibling};panel.append(note);
  const feedback=el('div','','native-progress-feedback');feedback.id='native-progress-feedback';feedback.setAttribute('role','status');panel.append(feedback);
  const region=el('div','','native-run-viewport');region.id='native-run-viewport';region.setAttribute('role','region');region.setAttribute('aria-label','Execution steps');
  const graph=el('div','','native-run-graph native-run-list');graph.id='native-run-graph';region.append(graph);panel.append(region);
  
  const connections=el('details','','native-run-connections');connections.id='native-run-connections';connections.append(el('summary','Connections and received values'),el('ul'));panel.append(connections);document.querySelector('.run-results').append(panel);
  const flow=document.querySelector('.premium-run-flow');testFlags.flowHidden=flow.hidden;flow.hidden=true;
 }
 function updateRunControls(){const setup=$('native-test-suggest-setup');if(setup)setup.disabled=submitting||loadingHistory||refreshingSetup||!!runJob||!!busy;const locked=submitting||loadingHistory||refreshingSetup||!!runJob;const refresh=$('native-test-refresh');if(refresh){refresh.disabled=locked;refresh.textContent=refreshingSetup?'Refreshing…':'Refresh setup';refresh.title=runJob?'Wait for this test to finish or check its progress.':'Load the latest saved contract without running a test.';}const fields=$('native-test-fields');if(fields){fields.disabled=locked;fields.setAttribute('aria-busy',String(locked));}const execute=$('composer-run-execute');if(document.body.dataset.view==='run'&&execute){execute.disabled=locked||!!setupPending||runSubjectChanged||!!testRefreshError||!(runView?.validation.ready||wholeResultSource(runView));testText('composer-run-execute',submitting?'Starting…':runJob?(runJob.paused?'Progress unavailable':'Running…'):run?'▷ Run again':'▷ Run test');}}
 function clearRunSession(){runJob=null;submitting=false;loadingHistory=false;refreshingSetup=false;progressNotice='';runEpoch++;updateRunControls();}
 function graphRow(occurrence){const record=run?.components?.find(r=>r.occurrenceId===occurrence);if(!record)return null;const key=runKey(occurrence);return detailCache.has(key)?{...record,...detailCache.get(key)}:record;}
 function runKey(occurrence){return (runView?.packageId||'')+'/'+(run?.runId||failureRunId||'')+'/'+occurrence;}
 function provenance(binding,row){return row?.inputSources?.find(p=>p.bindingId===binding.id&&p.inputPortId===binding.destination.inputPortId&&sameReference(p.source,binding.source));}
 function receivedEdge(binding,row){const consumer=runView?.steps.find(s=>s.occurrenceId===binding.destination.occurrenceId);if(row?.function&&!sameReference(row.function,consumer?.function))return {state:'pending',label:'Reference differs'};const origin=provenance(binding,row);if(!origin)return {state:'pending',label:'Pending'};if(origin.compositionRunId!==run?.runId)return {state:'pending',label:'Not reported for this run'};if(origin.blocked)return {state:'blocked',label:'Blocked by an earlier step'};const upstream=graphRow(binding.source.occurrenceId),producer=runView?.steps.find(s=>s.occurrenceId===binding.source.occurrenceId);if(origin.compositionRunId!==run?.runId||!upstream?.componentRunId||origin.componentRunId!==upstream.componentRunId||upstream.status!=='COMPLETED'||upstream.function&&!sameReference(upstream.function,producer?.function))return {state:'pending',label:'Not reported for this run'};if(Object.hasOwn(row.inputs||{},binding.destination.inputPortId))return {state:'received',label:display(row.inputs[binding.destination.inputPortId])};const target=runView?.steps.find(s=>s.occurrenceId===binding.destination.occurrenceId)?.step?.rune.inputs.find(p=>p.id===binding.destination.inputPortId);if(row.inputs&&target?.min===0)return {state:'absent',label:'No value (absent)'};return {state:'pending',label:'Value not reported'};}
 function reportedInput(subject,step,port,row){
  const binding=subject.instruction.bindings.find(b=>b.destination.occurrenceId===step.occurrenceId&&b.destination.inputPortId===port.id);if(row?.inputs&&binding?.source.kind==='output')return receivedEdge(binding,row).label;if(row?.inputs&&Object.hasOwn(row.inputs,port.id))return display(row.inputs[port.id]);
  if(row?.inputs){if(binding?.source.kind==='output')return receivedEdge(binding,row).label;if(binding?.source.kind==='absent')return 'No value (absent)';return port.min===0?'No value (absent)':'Not supplied';}
  if(row?.details)return 'Inspect recorded inputs';if(binding?.source.kind==='input'){const input=subject.composition.inputs.find(i=>i.instructionInputId===binding.source.inputId),values=run?.inputs||submittedInputs||{};return input&&Object.hasOwn(values,input.id)?'Supplied: '+display(values[input.id]):run?'Not supplied':'Provided when running';}
  return binding?.source.kind==='absent'?'Optional input left absent':binding?.source.kind==='output'?'Waiting for an earlier result':'Choose input source in Design Studio';
 }
 function nodeOutcome(row){if(infrastructureFailure(row))return 'The test service could not run this step. Try again when the service is available.';if(row?.outcome?.status==='COMPLETED')return typeof row.outcome.present==='boolean'?testValue(row.outcome.present,row.outcome.actual):'Result not reported';if(row?.outcome?.message)return row.outcome.message;if(row?.status==='RUNNING')return 'Waiting for a result…';if(row?.details)return 'Inspect recorded result';return row?testStatus(row.status):run&&!activeStatus(run.status)?'Status not reported':'Not started';}
 function validDisplay(id,visit,runId){return view?.packageId===id&&epoch===visit&&document.body.dataset.view==='run'&&(run?.runId||failureRunId)===runId;}
 async function inspectRunStep(occurrence){
  const subject=runView,record=graphRow(occurrence),id=subject.packageId,visit=epoch,runId=run?.runId||failureRunId,matched=sameRunSubject(run,subject);if(!record)return;const step=(matched?subject.steps:capturedRuns.get(runId)?.steps||[]).find(s=>s.occurrenceId===occurrence);
  const dialog=context(step?title(step)+' · run details':'Recorded step details',body=>{body.append(el('p','Values reported when opened. Close to follow live progress.','native-inspection-note'));body.append(el('pre',JSON.stringify(record,null,2)));});
  if(!record.details||activeStatus(record.status))return;const key=runKey(occurrence);if(detailCache.has(key))return;
  const body=dialog.querySelector('div');body.append(el('p','Loading recorded details…','native-inspection-note'));
  try{const detail=await call('/api/workbench/compositions/'+encodeURIComponent(id)+'/runs/'+encodeURIComponent(runId)+'/components/'+encodeURIComponent(occurrence));if(!dialog.open||!validDisplay(id,visit,runId))return;
   if(detail.occurrenceId!==occurrence||record.componentRunId&&detail.componentRunId!==record.componentRunId||detail.runId&&detail.runId!==runId||step&&!sameReference(detail.function,step.function))throw Error('The returned details do not match this recorded step.');
   detailCache.set(key,clone(detail));body.replaceChildren(el('p','Recorded inputs, results and evidence for this step.','native-inspection-note'),el('pre',JSON.stringify(detail,null,2)));renderRunResult();
  }catch(error){if(dialog.open&&validDisplay(id,visit,runId))body.append(el('p','Recorded details are unavailable. '+error.message,'field-error'));}
 }
 function renderRunGraph(subject,matched){
  const graph=$('native-run-graph');if(!graph)return;
  const active=document.activeElement?.closest('#native-run-graph [data-run-occurrence]')?.dataset.runOccurrence,focusKind=document.activeElement?.matches('summary')?'summary':document.activeElement?.classList.contains('native-run-detail')?'.native-run-detail':'.native-run-inspect';
  const key=run?.runId||failureRunId||'pending',expanded=graph.dataset.runKey===key?new Set([...graph.querySelectorAll('details[open]')].map(node=>node.dataset.runOccurrence)):new Set();graph.dataset.runKey=key;
  const restoreFocus=()=>{if(active)graph.querySelector(`[data-run-occurrence="${CSS.escape(active)}"] ${focusKind}`)?.focus({preventScroll:true});};
  graph.replaceChildren();const list=$('native-run-connections').querySelector('ul');list.replaceChildren();
  if(run&&!matched){$('native-run-count').textContent='Recorded run';$('native-run-connections').hidden=true;graph.append(el('p','This recorded run belongs to a different saved version. Its evidence is preserved; the current step names and connections are not used for it.','native-historical-notice'));for(const row of run.components||[]){const captured=capturedRuns.get(run.runId)?.steps?.find(s=>s.occurrenceId===row.occurrenceId),line=el('details','','native-recorded-row');line.dataset.runOccurrence=row.occurrenceId;line.open=expanded.has(row.occurrenceId);line.append(el('summary',(captured?.name||'Recorded step '+row.occurrenceId)+' · '+testStatus(row.status)));const values=el('dl');for(const [id,value]of Object.entries(row.inputs||{})){values.append(el('dt',captured?.step?.rune.inputs.find(p=>p.id===id)?.name||id),el('dd',display(value)));}line.append(values,el('pre',nodeOutcome(row)),button('View recorded details',()=>inspectRunStep(row.occurrenceId),'native-run-inspect'));graph.append(line);}restoreFocus();return;}
  const steps=orderedRunSteps(subject),edges=subject.instruction.bindings.filter(b=>b.source.kind==='output');
  const completed=(run?.components||[]).filter(r=>r.status==='COMPLETED').length;$('native-run-count').textContent=completed+' of '+steps.length+' complete';graph.dataset.completed=completed;
  for(const [index,step]of steps.entries()){
   const row=graphRow(step.occurrenceId),status=row?.status||(run&&!activeStatus(run.status)?'UNKNOWN':'WAITING'),mismatch=row?.function&&!sameReference(row.function,step.function),card=el('details','','native-run-node');card.dataset.runOccurrence=step.occurrenceId;card.dataset.status=mismatch?'MISMATCH':status;card.open=expanded.has(step.occurrenceId);
   const summary=el('summary','','native-run-summary'),label=el('span','','native-run-step-label');label.append(el('span',title(step),'native-run-step-name'),el('span',mismatch?'Reference differs':status==='UNKNOWN'?'Status not reported':status==='COMPLETED'?'Complete':status==='RUNNING'?'Running…':status==='WAITING'?'Waiting':runStatus(row||{status}),'native-run-node-status'));
   const nodeStatus=label.querySelector('.native-run-node-status'),value=el('span','','native-run-step-value');value.append(nodeStatus);if(!mismatch&&status==='COMPLETED')value.append(el('span',' · '+nodeOutcome(row),'native-run-step-outcome'));summary.append(el('span',String(index+1),'native-run-step-number'),label,value,el('span','⌄','native-run-chevron'));summary.lastChild.setAttribute('aria-hidden','true');card.append(summary);
   const body=el('div','','native-run-step-body');if(step.step?.name)body.append(el('p','Function: '+step.step.name,'native-run-function'));
   const inputs=el('div','','native-run-inputs');inputs.append(el('h3','Inputs'));for(const port of step.step?.rune.inputs||[]){const line=el('div','','native-run-input-row');line.dataset.formalInput=port.id;line.append(el('span',port.name||'Unnamed input'),el('code',mismatch?'Reference differs':reportedInput(subject,step,port,row)));inputs.append(line);}body.append(inputs);
   const output=el('div','','native-run-output');output.append(el('h3',step.step?.rune.output.name||'Result'),el('pre',mismatch?'Recorded function reference differs. Inspect the evidence.':nodeOutcome(row)));body.append(output);
   if(row){const inspect=button(row.details?'View step details':'View recorded evidence',()=>inspectRunStep(step.occurrenceId),'native-run-inspect native-run-detail');inspect.setAttribute('aria-label',row.details?'View step details for '+title(step):'View recorded evidence for '+title(step));body.append(inspect);}else body.append(el('p','Received values and the result appear as this step runs.','native-inspection-note'));
   card.append(body);graph.append(card);
  }
  for(const edge of edges){const from=steps.find(s=>s.occurrenceId===edge.source.occurrenceId),to=steps.find(s=>s.occurrenceId===edge.destination.occurrenceId),port=to?.step?.rune.inputs.find(p=>p.id===edge.destination.inputPortId),received=receivedEdge(edge,graphRow(edge.destination.occurrenceId)),line=el('li',(from?title(from):'Unresolved step')+' → '+(to?title(to):'Unresolved step')+' · '+(port?.name||'Unresolved input')+': '+received.label);line.dataset.binding=edge.id;line.dataset.state=received.state;list.append(line);}
  $('native-run-connections').hidden=!edges.length;restoreFocus();
 }
 function drawRunEdges(subject=runView,matched=!run||sameRunSubject(run,runView)){
  const graph=$('native-run-graph');matched=!run||sameRunSubject(run,runView)||!!failureRunId;if(!graph||graph.classList.contains('native-run-list')||!subject||subject!==runView||!matched||document.body.dataset.view!=='run')return;graph.querySelector('svg')?.remove();const bounds=graph.getBoundingClientRect(),cards=new Map([...graph.querySelectorAll('.native-run-node')].map(card=>[card.dataset.runOccurrence,card]));if(!bounds.width)return;const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');const defs=document.createElementNS(svg.namespaceURI,'defs'),marker=document.createElementNS(svg.namespaceURI,'marker');marker.id='native-run-arrow';for(const [k,v]of Object.entries({viewBox:'0 0 10 10',refX:'9',refY:'5',markerWidth:'5',markerHeight:'5',orient:'auto-start-reverse'}))marker.setAttribute(k,v);const arrow=document.createElementNS(svg.namespaceURI,'path');arrow.setAttribute('d','M 0 0 L 10 5 L 0 10 z');arrow.setAttribute('class','native-run-arrow');marker.append(arrow);defs.append(marker);svg.append(defs);svg.setAttribute('class','native-run-wires');svg.setAttribute('aria-hidden','true');svg.setAttribute('width',graph.scrollWidth);svg.setAttribute('height',graph.scrollHeight);
  for(const binding of subject.instruction.bindings){if(binding.source.kind!=='output')continue;const a=cards.get(binding.source.occurrenceId)?.getBoundingClientRect(),b=cards.get(binding.destination.occurrenceId)?.getBoundingClientRect();if(!a||!b)continue;const horizontal=b.left>a.right-1,x1=horizontal?a.right-bounds.left:a.left+a.width/2-bounds.left,y1=horizontal?a.top+a.height/2-bounds.top:a.bottom-bounds.top,x2=horizontal?b.left-bounds.left:b.left+b.width/2-bounds.left,y2=horizontal?b.top+b.height/2-bounds.top:b.top-bounds.top,bend=horizontal?Math.max(16,(x2-x1)/2):Math.max(16,(y2-y1)/2),path=document.createElementNS(svg.namespaceURI,'path');path.dataset.binding=binding.id;path.setAttribute('marker-end','url(#native-run-arrow)');path.dataset.state=receivedEdge(binding,graphRow(binding.destination.occurrenceId)).state;path.setAttribute('d',horizontal?`M${x1} ${y1} C${x1+bend} ${y1},${x2-bend} ${y2},${x2} ${y2}`:`M${x1} ${y1} C${x1} ${y1+bend},${x2} ${y2-bend},${x2} ${y2}`);svg.append(path);const value=receivedEdge(binding,graphRow(binding.destination.occurrenceId)),label=document.createElementNS(svg.namespaceURI,'text');label.setAttribute('x',(x1+x2)/2);label.setAttribute('y',(y1+y2)/2-8);label.setAttribute('text-anchor','middle');label.textContent=value.label.length>12?value.label.slice(0,11)+'…':value.label;const full=document.createElementNS(svg.namespaceURI,'title');full.textContent=value.label;label.append(full);svg.append(label);
  }graph.prepend(svg);
 }
 function renderRunResult(){
  if(!view||!runView||!$('native-run-progress'))return;const box=$('composer-run-steps');box.replaceChildren();$('run-results-help').textContent='';const matched=!run||sameRunSubject(run,runView)||!!failureRunId,old=!!run&&(runSubjectChanged||renderedGeneration!==sampleGeneration||!matched||!!run.functionHeads&&view.steps.some(s=>s.function&&run.functionHeads[s.function.functionId]!==s.headDefinitionHash));box.dataset.stale=String(old);
  const reported=run?.components||[],running=reported.find(r=>r.status==='RUNNING'),step=matched?runView.steps.find(s=>s.occurrenceId===running?.occurrenceId):null,count=reported.filter(r=>r.status==='COMPLETED').length;let progressText=run?.status==='RUNNING'&&matched?(step?'Running '+title(step):'Running')+' · '+count+' of '+runView.steps.length+' steps completed':runStatus(run);let status=run?(old?'Previous test — setup or test values have changed. ':'')+progressText:submitting?'Starting the test…':loadingHistory?'Loading saved tests…':runView.validation.ready||wholeResultSource(runView)?'Run a test to see the result.':'Your result will appear here once setup is complete.';if(runSubjectChanged)status='The contract changed. Refresh setup to load its latest saved version.';
  const progress=$('composer-run-status');if(progress.textContent!==status)progress.textContent=status;const feedback=$('native-progress-feedback');feedback.replaceChildren();if(runSubjectChanged)feedback.append(el('p','Contract changed. Refresh setup to load its latest saved version.','field-error'));if(progressNotice)feedback.append(el('p',progressNotice));if(testRefreshError){const detail=el('details');detail.append(el('summary','Technical details'),el('p',testRefreshError));feedback.append(detail);}if(runJob?.paused){const job=runJob;feedback.append(button('Retry progress',()=>{if(currentRunJob(job))return pollRun(job);},'native-run-retry'));}
  renderRunGraph(runView,matched);const result=el('section','','native-final-output');result.dataset.status=run?.status||'NOT_RUN';result.dataset.stale=String(old);result.append(el('h3','Result'),el('p',old?'Previous test · inputs or setup changed':run?(run.status==='COMPLETED'?'Complete':runStatus(run)):submitting?'Starting…':loadingHistory?'Loading…':'Not run','native-output-status'));let sourceText='Choose an output in Design Studio.';const source=run?.finalOutput?.source||wholeResultSource(runView)||runView.instruction.exports[0]?.source;if(source){const step=(matched?runView.steps:capturedRuns.get(run?.runId)?.steps||[]).find(s=>s.occurrenceId===source.occurrenceId);sourceText=step?title(step)+' → '+(step.step?.rune.output.name||'Result'):'Output from this recorded run';}result.append(el('p',sourceText,'native-final-source'));
  if(run?.finalOutput)result.append(el('pre',testValue(run.finalOutput.present,run.finalOutput.actual),'native-final-value'));else result.append(el('p',run&&activeStatus(run.status)?'Computing…':run?(infrastructureFailure(run)?'The test service could not start. Try again when the service is available.':'No result available.'):'—','native-final-pending'));box.append(result);if(run?.message)box.append(el('p',run.message,'field-error'));$('composer-run-evidence').textContent=run?JSON.stringify(run,null,2):'';updateRunControls();renderTestHistory();exampleJourney?.update();
 }
 function currentRunJob(job){return runJob===job&&view?.packageId===job.id&&epoch===job.visit&&runEpoch===job.token&&testOpenRequest===job.opening&&document.body.dataset.view==='run';}
 function makeRunJob(id,runId,token,generation){return {id,runId,token,generation,visit:epoch,opening:testOpenRequest,fetching:false,paused:false};}
 async function pollRun(job){
  if(!currentRunJob(job)||job.fetching)return;job.fetching=true;job.paused=false;progressNotice='';renderRunResult();try{while(currentRunJob(job)){let record;try{record=await call('/api/workbench/compositions/'+encodeURIComponent(job.id)+'/runs/'+encodeURIComponent(job.runId));}catch(error){if(currentRunJob(job)){job.paused=true;progressNotice='Progress temporarily unavailable. The last reported state is retained. Retry checks the same run.';renderRunResult();}return;}
    if(!currentRunJob(job))return;const shortEvidenceFailure=record.status==='EVIDENCE_FAILURE'&&!record.composition&&!record.runId;if(!shortEvidenceFailure&&(!sameRunSubject(record,runView)||record.runId!==job.runId)){job.paused=true;progressNotice='The response did not match this run. Its values were not displayed.';renderRunResult();return;}
    run=clone(record);job.onProgress?.(run);failureRunId=record.status==='EVIDENCE_FAILURE'?job.runId:null;renderedGeneration=job.generation;if(!activeStatus(record.status)){runJob=null;renderRunResult();return;}renderRunResult();await new Promise(resolve=>setTimeout(resolve,750));
   }}finally{job.fetching=false;if(currentRunJob(job))updateRunControls();}
 }
 async function execute(onProgress){
  if(submitting||loadingHistory||refreshingSetup||testRefreshError||runJob||runSubjectChanged||!(runView?.validation.ready||wholeResultSource(runView))||document.body.dataset.view!=='run')return;submitting=true;let subject=clone(runView);const inputs=clone(testInputValues(subject,sampleValues)),visit=epoch,opening=testOpenRequest,generation=sampleGeneration,token=++runEpoch;submittedInputs=inputs;run=null;failureRunId=null;progressNotice='';document.querySelectorAll('.native-context[open]').forEach(dialog=>dialog.close());renderRunResult();
  try{await flight;if(view?.packageId!==subject.packageId||epoch!==visit||testOpenRequest!==opening||runEpoch!==token||document.body.dataset.view!=='run')return;
   if(runtimePreview?.count>0||runtimePending){try{const pending=runtimePending||{id:subject.packageId,payload:{requestId:uid(),review:clone(runtimePreview.review)}};runtimePending=pending;sessionStorage.setItem(runtimeKey(pending.id),JSON.stringify(pending));const prepared=await call('/api/workbench/compositions/'+subject.packageId+'/runtime/prepare','POST',pending.payload);if(view?.packageId!==subject.packageId||epoch!==visit||testOpenRequest!==opening||runEpoch!==token||document.body.dataset.view!=='run')return;if(prepared.packageId!==subject.packageId||prepared.runtimeResult?.requestId!==pending.payload.requestId||prepared.packageRevision!==pending.payload.review.expectedRevision+1||!sameReference(prepared.composition,subject.composition)||!sameReference(prepared.instruction,subject.instruction)||!sameReference(prepared.steps.map(s=>s.function),subject.steps.map(s=>s.function)))throw Error('The runtime setup could not be confirmed.');runtimePending=null;runtimePreview=null;sessionStorage.removeItem(runtimeKey(subject.packageId));view=prepared;subject=clone(prepared);runView=clone(prepared);syncNavigator();}catch(error){if(epoch!==visit||testOpenRequest!==opening||runEpoch!==token)return;if(/^(RUNTIME-[A-Z-]+|CONFLICT-\d+|ACCESS-\d+|SCHEMA-\d+):/.test(error.message||'')){runtimePending=null;sessionStorage.removeItem(runtimeKey(subject.packageId));}testRefreshError=error.message||'Runtime setup unavailable';progressNotice='Could not confirm the test setup. Your values are retained. Choose Refresh setup before trying again.';return;}}

   const request={requestId:uid(),expectedRevision:subject.packageRevision,compositionHash:subject.contentHash,inputs};let ticket;try{ticket=await call('/api/workbench/compositions/'+subject.packageId+'/runs','POST',request);}catch(error){if(epoch!==visit||testOpenRequest!==opening||runEpoch!==token)return;if(!/^([A-Z]+-[0-9]+|[0-9]{3}):/.test(error.message||'')){runJob=makeRunJob(subject.packageId,request.requestId,token,generation);runJob.paused=true;progressNotice='The run request could not be confirmed. Check its status before starting another test.';}else progressNotice='Could not start this test. '+error.message;return;}
   if(epoch!==visit||testOpenRequest!==opening||runEpoch!==token||document.body.dataset.view!=='run')return;runJob=makeRunJob(subject.packageId,request.requestId,token,generation);if(ticket.runId!==request.requestId||!sameRunSubject(ticket,subject)){runJob.paused=true;progressNotice='The response did not match the submitted run. Check its status.';return;}run=clone(ticket);runJob.onProgress=typeof onProgress==='function'?onProgress:null;runJob.onProgress?.(run);renderedGeneration=generation;submitting=false;renderRunResult();await pollRun(runJob);
  }finally{if(epoch===visit&&testOpenRequest===opening&&runEpoch===token){submitting=false;renderRunResult();}}
 }
 document.addEventListener('click',event=>{if(!view)return;const b=event.target.closest('button');if(!b)return;if(['view-home','view-composition','view-catalogue','view-configure','view-functions','new-composition','select-contract','composer-run-close'].includes(b.id)||b.classList.contains('native-test-fix')||b.closest('#step-list')){testOpenRequest++;clearRunSession();}if(b.id==='zoom-fit'){$('visual-zoom-frame').scrollTop=0;$('visual-zoom-frame').scrollLeft=0;}const actions={'add-step':addComponent,'navigator-add-step':addComponent,'workflow-test':async()=>{if(workflowPage?.active()&&!workflowPage.creationJobContext?.()?.saved){return openRun();}return openRun(view.javaAuthoringPilot?{}:{reviewIntent:{}});},'workflow-rune':async()=>{if(await workflowPage?.exportCurrent?.())return;return runePage?.open();},'composer-run':async()=>{if(workflowPage?.active()&&!workflowPage.creationJobContext?.()?.saved){return openRun();}return openRun(view.javaAuthoringPilot?{}:{reviewIntent:{}});},'composer-run-execute':execute,'composer-run-close':()=>render(),'view-composition':()=>render(),'select-contract':()=>workflowPage?.active()?workflowPage.renameOperation():renameComposition()};const action=actions[b.id]||(b.classList.contains('empty-add-component')?addComponent:null);if(action){event.preventDefault();event.stopImmediatePropagation();Promise.resolve(action()).catch(showError);}},true);
 // Background refresh owns only its notice; it never invalidates recorded evidence.
 let focusRefresh=null;
 function clearRefreshNotice(){$('native-refresh-notice')?.remove();}
 function refreshNotice(text){clearRefreshNotice();const note=el('div','','composer-feedback');note.id='native-refresh-notice';note.setAttribute('role','alert');const retry=button('Retry refresh',retryFunctionRefresh,'quiet-action');retry.id='native-refresh-retry';note.append(el('span',text),retry);document.querySelector('.task-navigation')?.after(note);}
 function retryFunctionRefresh(){
  const retry=$('native-refresh-retry'),notice=$('native-refresh-notice');
  if(retry){retry.disabled=true;retry.textContent='Refreshing…';}notice?.setAttribute('aria-busy','true');
  return refreshCurrentFunctions().finally(()=>{if(retry?.isConnected){retry.disabled=false;retry.textContent='Retry refresh';}if(notice?.isConnected)notice.setAttribute('aria-busy','false');});
 }
 function refreshCurrentFunctions(){
  if(!view||cleanupPending||!['composition','run'].includes(document.body.dataset.view))return Promise.resolve();
  const id=view.packageId,visit=epoch,screen=document.body.dataset.view,workflow=!!workflowPage?.active();
  const current=()=>view?.packageId===id&&epoch===visit&&document.body.dataset.view===screen&&!!workflowPage?.active()===workflow;
  if(focusRefresh?.id===id&&focusRefresh.visit===visit&&focusRefresh.screen===screen)return focusRefresh.promise;
  const job={id,visit,screen,promise:null};focusRefresh=job;
  job.promise=(async()=>{
   try{await flight;}catch{return;}
   if(!current())return;
   let latest;
   try{latest=await call('/api/workbench/compositions/'+encodeURIComponent(id));}
   catch(error){if(current())refreshNotice('Couldn’t check for function updates. Your saved contract and approved tests are unchanged. Select Retry refresh to try again.');return;}
   if(!current()||latest.packageRevision<view.packageRevision)return;
   clearRefreshNotice();
   try{
    if(screen==='run'&&!workflow&&latest.packageRevision!==view.packageRevision){runSubjectChanged=true;$('composer-run-execute').disabled=true;renderRunResult();$('composer-run-status').textContent='The contract changed. Refresh setup to load its latest saved version.';return;}
    view=latest;
    if(screen==='composition'&&!document.querySelector('.native-context[open],.workflow-dialog[open]')){
     if(workflow)paintSharedFlow();else render();
    }else if(screen==='run'&&!workflow)renderRunResult();
   }catch(error){if(current())refreshNotice('Your saved contract loaded, but the screen couldn’t be updated. Save any edits, then reload this page.');}
  })().finally(()=>{if(focusRefresh===job)focusRefresh=null;});
  return job.promise;
 }
 document.addEventListener?.('friel:view',event=>{
  if(event.detail?.view!=='composition'||document.body.dataset.view==='composition'||!view)return;
  const owner=view.packageId,visit=epoch;
  guide?.invalidate();
  requestAnimationFrame(()=>{
   if(view?.packageId===owner&&epoch===visit&&document.body.dataset.view==='composition')paintSharedFlow();
  });
 });
 window.addEventListener('focus',refreshCurrentFunctions);
 document.addEventListener('pointerup',()=>setTimeout(()=>{pendingOutput=null;connectStart=null;},0));document.addEventListener('pointercancel',()=>{pendingOutput=null;connectStart=null;});window.addEventListener('resize',()=>requestAnimationFrame(()=>{drawEdges();drawRunEdges();}));
 return {assisted,openHomeFunction,
  contractName:()=>workflowPage?.current()?.definition?.name||view?.composition?.name,
  savedSequence:()=>!!workflowPage?.current()?.saved,
  renameCurrent:name=>workflowPage.renameCurrent(name),
  settle:()=>flight,retainNavigation:async()=>{await flight;if(workflowPage?.retain&&!workflowPage.retain())throw Error('This tab could not retain the draft. Save it before leaving.');},openTest:intent=>openRun(intent?{reviewIntent:intent}:{}),active:()=>!!view,create,openIfNative,resume,leave,readiness,draw:drawEdges,focusSelected:()=>document.querySelector(`[data-component="${selected}"] .board-open`)?.focus({preventScroll:true}),openRune:async (selection,mode)=>{if(await workflowPage?.exportCurrent?.())return;return runePage?.open(selection,mode);}};
};
