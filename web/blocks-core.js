'use strict';
const BlockKit=(()=>{
const id=()=>crypto.randomUUID();
const types={number:'Number',percent:'Percentage',boolean:'Yes / No',string:'Text',date:'Date'};
// Shared, immutable declarations. Equal labels alone never make two local types compatible.
const identities={USD:'2f53d136-df4a-4a7d-8ff9-16ddbadfa0fe',GBP:'24d1040b-8a0d-494f-9e10-9cf99a76e475',EUR:'a04358bc-34cd-4d70-b208-127d7a71cd4c',percent:'df2e2aa3-159f-4b55-a77f-2ff3a3122ab1'};
function measure(t){
 return identities[t]?{id:identities[t],name:t==='percent'?'Percentage as fraction':'Amount in '+t,kind:'typeAlias',type:'number',constraints:{}}:null
}
// Match the bundled test schema, excluding its test and no-currency markers.
// Keep the original aliases. Derive other stable IDs from the three ASCII letters.
const currencyCodes=new Set('AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES VND VUV WST XAD XAF XAG XAU XBA XBB XBC XBD XCD XCG XDR XOF XPD XPF XPT XSU XUA YER ZAR ZMW ZWG'.split(' '));
for(const code of currencyCodes){
 const suffix=Array.from(code,c=>c.charCodeAt(0).toString(16)).join('');
 identities[code]??='cbd6cc4a-25cd-4ea3-87f8-000000'+suffix;
 types[code]=code+' amount'
}
const cash=t=>currencyCodes.has(t);
// Friel standalone measures v1. Field IDs, not display names, identify the
// schema across steps. The numeric aliases above remain readable for old saves.
const measures=(()=>{
 const key=n=>'87c21e55-2abe-427d-9ca2-00000000'+String(n).padStart(4,'0');
 const field=(n,name,type)=>({id:key(n),name,type,min:1,max:1});
 const record=(n,name,...fields)=>({kind:'record',id:key(n),name,fields,conditions:[]});
 const unit=record(1,'Unit Type',field(2,'Currency','string'));
 const money=record(3,'Money',field(4,'Value','number'),field(5,'Unit',unit.id));
 const basis={kind:'enum',id:key(6),name:'Quote Basis Enum',members:[
  {id:key(7),name:'Currency 1 Per Currency 2'},{id:key(8),name:'Currency 2 Per Currency 1'}]};
 const pair=record(9,'Quoted Currency Pair',field(10,'Currency 1','string'),
  field(11,'Currency 2','string'),field(12,'Quote Basis',basis.id));
 const quote=record(13,'Fx Rate',field(14,'Quoted Currency Pair',pair.id),field(15,'Rate','number'));
 const pack=(d,...values)=>({typeId:d.id,fields:Object.fromEntries(d.fields.map((f,i)=>[f.id,values[i]]))});
 function amount(code,value){
  if(!cash(code))throw Error('Select a currency for this amount.');
  return pack(money,value,pack(unit,code))
 }
 function unpack(code,v){
  if(v?.typeId!==money.id||v.fields?.[key(5)]?.typeId!==unit.id||v.fields[key(5)].fields?.[key(2)]!==code||v.fields[key(4)]==null)
   throw Error('Expected an amount in '+code+'.');
  return v.fields[key(4)]
 }
 const fx=(from,to,rate)=>pack(quote,pack(pair,from,to,{enumId:basis.id,memberId:key(8)}),rate);
 const moneyTypes=()=>structuredClone([unit,money]);
 const fxTypes=()=>structuredClone([basis,pair,quote]);
 return {money,unit,pair,basis,quote,amount,unpack,fx,moneyTypes,fxTypes}
})();
const numeric=t=>cash(t)||['number','percent'].includes(t);
const labels={fx:'Convert currency',days:'Add business days',total:'Sum',empty:'No result',if:'If / then / otherwise',add:'Add',subtract:'Subtract',multiply:'Multiply',divide:'Divide',min:'Minimum',max:'Maximum',halfUp:'Round',eq:'Equals',ne:'Does not equal',gt:'Greater than',ge:'At least',lt:'Less than',le:'At most',and:'And',or:'Or',not:'Not',fixed:'Fixed value'};
const sign={add:'+',subtract:'−',multiply:'×',divide:'÷',eq:'=',ne:'≠',gt:'>',ge:'≥',lt:'<',le:'≤',and:'and',or:'or',min:'min',max:'max',not:'not',halfUp:'round',if:'if'};
const cmp=['eq','ne','gt','ge','lt','le'],math=['add','subtract','multiply','divide','min','max'],logic=['and','or'];
const arity=k=>k==='if'?3:['not','halfUp'].includes(k)?1:['ref','fixed','total','empty'].includes(k)?0:2;
const fresh=k=>({k,a:Array(arity(k)).fill(null),...(k==='halfUp'?{scale:'2'}:{})});
const blank=()=>({name:'',out:'',inputs:[],root:null});
const at=(s,p)=>Array.from(p).reduce((v,c)=>v.a[Number(c)],s.root);
function put(s,p,v){if(!p)s.root=v;else at(s,p.slice(0,-1)).a[Number(p.slice(-1))]=v}
function walk(n,f,p=''){f(n,p);n?.a.forEach((v,i)=>walk(v,f,p+i))}
function shift(s,k=0){
 s=String(s).trim();if(!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)||s.length>250)throw Error('Enter a decimal number without currency or percentage signs.');
 const [a,b='']=s.replace(/^[+-]/,'').split('.');
 const raw='000'+a+b+'00',i=a.length+3+k;
 const w=raw.slice(0,i).replace(/^0+(?=\d)/,''),f=raw.slice(i).replace(/0+$/,'');
 return (s[0]==='-'&&(w!=='0'||f)?'-':'')+w+(f?'.'+f:'')
}
function wire(t,v){
 if(typeof v!=='string'||!v.trim())throw Error('Enter a value.');
 if(numeric(t))return shift(v,t==='percent'?-2:0);
 if(t==='boolean'){if(!['true','false'].includes(v))throw Error('Choose Yes or No.');return v==='true'}
 if(t==='date'&&!/^\d{4}-\d{2}-\d{2}$/.test(v))throw Error('Choose a date.');
 return v
}
function display(t,v,compiled=false){
 if(v===null)return 'No result';
 if(t==='string'){
  const text=String(v);
  // Keep normal prose legible. Make hidden characters distinguishable from
  // real dots, whitespace markers and pasted escape sequences.
  return '“'+text.replace(/\\/g,'\\\\').replace(/·/g,'\\·').replace(/^ +| +$| {2,}/g,x=>'·'.repeat(x.length)).replace(/\t/g,'\\t').replace(/\n/g,'\\n').replace(/\r/g,'\\r').replace(/[\u00a0\u200b\ufeff]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'))+'”'
 }
 if(t==='boolean')return String(v)==='true'?'Yes':'No';
 if(t==='percent')return (compiled?shift(v,2):v)+'%';
 if(cash(t))return t+' '+(compiled?shift(v):v);
 if(t==='number'&&compiled)return shift(v);
 return String(v)
}
function operationType(k,a,b,c,bad){
  if(k==='if'){
   if(a&&a!=='boolean')return bad('If needs a comparison or a Yes / No value.');
   if(b&&c&&b!==c)return bad('Then and Otherwise must give the same type of result.');
   return b||c||''
  }
  if(logic.includes(k)||k==='not'){
   if([a,b].some(t=>t&&t!=='boolean'))return bad('Use a Yes / No input or a comparison here.');
   return 'boolean'
  }
  if(cmp.includes(k)){
   if(a&&b&&a!==b)return bad('Compare values of the same type and currency.');
   if(!['eq','ne'].includes(k)&&a&&!numeric(a)&&a!=='date')return bad('Use Equals or Does not equal for text and Yes / No.');
   return 'boolean'
  }
  if([a,b].some(t=>t&&!numeric(t)))return bad('This calculation needs numbers, amounts or percentages.');
  if(k==='halfUp')return a;
  if(!a||!b)return '';
  if(k==='multiply'){
   if(cash(a)&&cash(b))return bad('An amount can be multiplied by a number or rate.');
   if(cash(a)||cash(b))return cash(a)?a:b;
   return a==='percent'&&b==='percent'?'percent':'number'
  }
  if(k==='divide'){
   if(a===b)return 'number';
   if(cash(b))return bad('Use the same currency on both sides of this division.');
   return a
  }
  return a===b?a:bad('Use matching types and currencies on both sides.')
}
function inspect(s){
 const holes=[],errors=[],used=new Set();
 function infer(n,p){
  if(!n){holes.push(p);return ''}
  const {k}=n;
  const [a,b,c]=n.a.map((v,i)=>infer(v,p+i));
  const bad=msg=>{errors.push({p,msg});return ''};
  if(k==='ref'){used.add(n.id);return s.inputs.find(x=>x.id===n.id)?.t||bad('Replace the missing input.')}
  if(k==='fixed'||k==='total'||k==='empty')return n.t;
  if(k==='fx'){
   if(!cash(n.from)||!cash(n.to)||n.from===n.to||a&&a!==n.from||b&&b!=='number')return bad('Use the original currency and a number for the exchange rate.');
   if(n.a[1]?.k==='fixed'){
    const rate=shift(n.a[1].v);
    if(rate==='0'||rate.startsWith('-'))return bad('Use a positive exchange rate in '+n.to+' per '+n.from+'.')
   }
   return n.to
  }
  if(k==='days'){
   if(a&&a!=='date'||b&&b!=='number')return bad('Choose a start date and a whole number of business days.');
   return 'date'
  }
  if(k==='divide'&&n.a[1]?.k==='fixed'&&shift(n.a[1].v)==='0')return bad('Division by zero is undefined.');
  return operationType(k,a,b,c,bad)
 }
 const out=infer(s.root,'');
 return {holes,errors,out,used}
}
// Products and ratios form a single exact quantity. Keep the denominator
// intact until the final quotient. Never cross a decision or a rounding point.
function group(n){
 return n?.k==='multiply'&&n.a.some(x=>x?.k==='divide'||group(x))
}
// Only explicit If outcomes introduce conditional dependencies. A fact
// also used outside the decision remains compulsory throughout.
function conditional(s){
 const must=new Set(s.inputs.filter(i=>i.source&&i.optional===false).map(i=>i.id)),optional=new Set();
 function visit(n,branch){
  if(!n)return;
  if(['ref','total','days'].includes(n.k)&&!n.fixedRows)(branch?optional:must).add(n.id);
  n.a.forEach((x,i)=>visit(x,branch||n.k==='if'&&i!==0))
 }
 visit(s.root,false);
 for(const x of must)optional.delete(x);
 return {optional}
}
function wholeDays(v){
 const count=shift(v);
 if(!/^[1-9][0-9]{0,2}$/.test(count)||Number(count)>260)throw Error('Use 1 to 260 whole business days.');
 return count
}
// A saved Round without a basis always uses the original decimal scale.
function places(n,t){
 const visible=t==='percent'&&n.basis==='percent',p=Number(n.scale);
 if(!/^(?:[0-9]|1[0-8])$/.test(n.scale)||visible&&p>16)throw Error('Choose up to 16 places for a percentage or 18 for a decimal rate.');
 return p+(visible?2:0)
}
const tooLarge='This rule is too large to verify. Move part of the calculation into an earlier function.';
function features(s){
 const lists=[],dates=[],fx=[],branch=conditional(s);
 let absent=false,divide=false;
 walk(s.root,(n,p)=>{
  if(!n)return;
  if(n.k==='total'&&!n.fixedRows)lists.push(n);
  if(n.k==='days')dates.push(n);
  if(n.k==='fx')fx.push(n);
  if(n.k==='empty')absent=true;
  if(n.k==='divide')divide=true
 });
 return {lists,dates,fx,absent,divide,...branch}
}
function definition(s,track,extras={},sizing=false){
 const id=sizing?()=> 'size-only':()=>crypto.randomUUID();
 const check=inspect(s),spec=features(s);
 if(check.errors.length||check.holes.length)throw Error(check.errors[0]?.msg||'Complete the rule before testing.');
 const localTypes=[],conditions=[],aliases=[],postconditions=[];
 // The optional trace is an internal scalar diagnostic, never a published rule.
 const structured=!track;
 const M=measures,amounts=new Map(),quotes=new Map();
 const register=types=>{for(const d of types)if(!localTypes.some(t=>t.id===d.id))localTypes.push(d)};
 if(structured){
  for(const input of s.inputs){
   if(!check.used.has(input.id))continue;
   if(cash(input.t)&&!(input.source&&input.legacyAmount))amounts.set(input.id,input.t);
   if(input.t!=='number'||input.source)continue;
   const uses=spec.fx.filter(n=>n.a[1]?.k==='ref'&&n.a[1].id===input.id);
   if(!uses.length)continue;
   const {from,to}=uses[0];
   if(uses.some(n=>n.from!==from||n.to!==to))throw Error('Choose a separate exchange rate for each currency pair.');
   quotes.set(input.id,{from,to});
  }
  extras.measures={amounts,quotes}
 }
 let built=0;
 const node=(kind,props={})=>{
  if(++built>4096)throw Error(tooLarge);
  return {kind,nodeId:id(),...props}
 };
 const bin=(kind,left,right)=>node(kind,{left,right});
 const literal=(value,kind='number')=>node(kind,{value});
 const ref=inputId=>node('reference',{inputId});
 const choose=(when,then,otherwise)=>node('if',{rules:[{id:id(),when,then}],otherwise});
 const empty=t=>node('empty',{type:structured&&cash(t)?M.money.id:numeric(t)?'number':t});
 const attr=(value,d,i)=>node('field',{value,fieldId:d.fields[i].id});
 const make=(d,...values)=>node('construct',{typeId:d.id,fields:d.fields.map((f,i)=>({fieldId:f.id,expression:values[i]}))});
 const moneyValue=x=>attr(x,M.money,0);
 const currency=x=>attr(attr(x,M.money,1),M.unit,0);
 // Only reuse the verified unit of a required, same-currency operand.
 // A conversion or a selected/omitted input must never supply the unit.
 function unitSource(n,code){
  if(n.k==='ref')return amounts.get(n.id)===code&&!spec.optional.has(n.id)?n.id:null;
  if(!['add','subtract','min','max','multiply','divide','halfUp'].includes(n.k))return null;
  for(const operand of n.a){
   const input=unitSource(operand,code);
   if(input)return input
  }
  return null
 }
 function amount(code,value,part){
  register(M.moneyTypes());
  const input=unitSource(part,code);
  const unit=input?attr(ref(input),M.money,1):make(M.unit,literal(code,'string'));
  return make(M.money,value,unit)
 }
 const fixedQuotes=new Map();
 function alias(name,expression){
  const aliasId=id();
  aliases.push({id:aliasId,name,expression});
  return ()=>node('alias',{aliasId})
 }
 function quoteValue(n,value){
  register(M.fxTypes());
  const basis=node('member',{enumId:M.basis.id,memberId:M.basis.members[1].id});
  const pair=make(M.pair,literal(n.from,'string'),literal(n.to,'string'),basis);
  const quote=make(M.quote,pair,value);
  if(n.a[1].k!=='fixed')return attr(quote,M.quote,1);
  const key=[n.from,n.to,value.value].join('/');
  if(!fixedQuotes.has(key))fixedQuotes.set(key,alias(n.from+' '+n.to+' quote '+(fixedQuotes.size+1),quote));
  return attr(fixedQuotes.get(key)(),M.quote,1)
 }
 const match=(v,text)=>bin('eq',v,literal(text,'string'));
 const validMoney=(v,code)=>bin('and',node('exists',{value:moneyValue(v())}),match(currency(v()),code));
 const clone=x=>{
  if(!x||typeof x!=='object')return x;
  if(Array.isArray(x))return x.map(clone);
  return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,k==='nodeId'||k==='id'?id():clone(v)]))
 };
 function port(i,name,t){
  let type=t;
  if(quotes.has(i)){
   register(M.fxTypes());type=M.quote.id
  }else if(structured&&cash(t)&&!s.inputs.some(x=>x.id===i&&x.source&&x.legacyAmount)){
   register(M.moneyTypes());type=M.money.id
  }else if(cash(t)||t==='percent'){
   const alias=t==='percent'?'Percentage as fraction':'Amount in '+t;
   let decl=localTypes.find(o=>o.name===alias);
   if(!decl){decl=measure(t);localTypes.push(decl)}
   type=decl.id
  }
  return {id:i,name,type,min:1,max:1}
 }
 let cost=0;
 function bound(n){if(++cost>800)throw Error(tooLarge);for(const x of n.a)bound(x);if(n.k==='max'||n.k==='min')for(const x of n.a)bound(x)}
 bound(s.root);
 const inputs=s.inputs.filter(x=>check.used.has(x.id)).map(x=>({...port(x.id,x.name,x.t),min:spec.optional.has(x.id)?0:1}));
 const output=port(s.outputId||id(),s.out||'Result',check.out);
 if(spec.absent||spec.optional.size)output.min=0;
 function rows(n,fields,name){
  const record={kind:'record',name,id:id(),conditions:[],fields};
  localTypes.push(record);
  inputs.push({id:n.id,name,type:record.id,min:spec.optional.has(n.id)?0:1,max:'*'});
  extras[n.id]={typeId:record.id,ids:fields.map(f=>f.id)}
 }
 for(const n of spec.lists){
  if(structured&&cash(n.t)&&n.adjust==='none'){
   register(M.moneyTypes());
   inputs.push({id:n.id,name:n.name,type:M.money.id,min:spec.optional.has(n.id)?0:1,max:'*'});
   extras[n.id]={plainMoney:true};continue
  }
  const fields=[port(id(),cash(n.t)&&structured?'Amount':'Value',n.t)];
  if(n.adjust!=='none')fields.push(port(id(),'Rate','percent'));
  rows(n,fields,n.name)
 }
 for(const n of spec.dates){
  rows(n,[port(id(),'Working date','date'),port(id(),'Sequence','number')],'Working days');
 }
 function field(n,itemId,i){return node('field',{value:node('item',{itemId}),fieldId:extras[n.id].ids[i]})}
 function total(n){
  if(n.fixedRows){
   const items=n.fixedRows.map(([v,r])=>{
    const item=literal(wire(n.t,v));
    if(n.adjust==='none')return item;
    const rate=literal(wire('percent',r));
    return bin('multiply',item,n.adjust==='apply'?rate:bin('subtract',literal('1'),rate))
   });
   function sum(lo,hi){
    if(hi-lo===1)return items[lo];
    const mid=Math.floor((lo+hi)/2);
    return bin('add',sum(lo,mid),sum(mid,hi))
   }
   if(!items.length||items.length>500)throw Error('Supply 1 to 500 fixed rows.');
   return sum(0,items.length)
  }
  const itemId=id(),item=extras[n.id].plainMoney?node('item',{itemId}):field(n,itemId,0);
  const v=structured&&cash(n.t)?moneyValue(item):item;
  let expression=v;
  if(n.adjust!=='none'){
   const rate=field(n,itemId,1);
   expression=bin('multiply',v,n.adjust==='apply'?rate:bin('subtract',literal('1'),rate))
  }
  return node(n.aggregate||'sum',{value:node('extract',{itemId,source:ref(n.id),expression})})
 }
 const needs=inputId=>node('exists',{value:ref(inputId)});
 const present=ids=>[...ids].map(needs).reduce((l,r)=>bin('and',l,r));
 const dateAliases=new Map();
 function dateAlias(n){
  if(dateAliases.has(n.id))return dateAliases.get(n.id);
  const seen=id(),target=id(),pick=id();
  const past=node('filter',{itemId:seen,source:ref(n.id),predicate:bin('le',field(n,seen,0),expr(n.a[0]))});
  const rank=bin('add',node('count',{value:past}),expr(n.a[1]));
  let predicate=bin('eq',field(n,target,1),rank);
  const ids=n.a.filter(v=>v.k==='ref'&&spec.optional.has(v.id)).map(v=>v.id);
  if(ids.length)predicate=choose(present(ids),predicate,literal(false,'boolean'));
  const answer=node('filter',{itemId:target,source:ref(n.id),predicate});
  const dates=node('extract',{source:answer,itemId:pick,expression:field(n,pick,0)});
  const aliasId=id();aliases.push({id:aliasId,name:'Selected working day',expression:dates});
  dateAliases.set(n.id,aliasId);
  return aliasId
 }
 function dateExpr(n){return node('onlyElement',{value:node('alias',{aliasId:dateAlias(n)})})}
 // An If inside arithmetic must protect its operands too. Lift just that
 // decision to the surrounding expression, preserving the operation tree.
 function split(n){
  if(n.k==='if'){
   const inner=split(n.a[0]);
   if(!inner)return n.a;
   const use=x=>({...n,a:[x,n.a[1],n.a[2]]});
   return [inner[0],use(inner[1]),use(inner[2])]
  }
  for(let j=0;j<n.a.length;j++){
   const inner=split(n.a[j]);
   if(!inner)continue;
   const use=x=>({...n,a:n.a.map((y,i)=>i===j?x:y)});
   return [inner[0],use(inner[1]),use(inner[2])]
  }
 }
 function idsOf(n){
  const ids=new Set();
  walk(n,x=>{if(['ref','total','days'].includes(x.k)&&spec.optional.has(x.id))ids.add(x.id)});
  return ids
 }
 // Every check follows the same branch and presence guards as its value.
 // A missing selected value fails a condition. No substitute values are used.
 function hasDivision(x){
  return x&&typeof x==='object'&&(x.kind==='divide'||Object.values(x).some(hasDivision))
 }
 function checkAlong(name,value,guards){
  for(let j=guards.length-1;j>=0;j--){
   const {condition,yes,ids}=guards[j];
   if(condition){
    const pass=literal(true,'boolean');
    value=choose(expr(condition),yes?value:pass,yes?pass:value)
   }
   if(ids.size)value=choose(present(ids),value,literal(true,'boolean'))
  }
  // Precision checks are generated for calculations, never recursively
  // for conditions. Keep the entire guarded path lazy inside one alias.
  if(hasDivision(value)){
   const aliasId=id();
   aliases.push({id:aliasId,name:'Check outcome '+(aliases.length+1),expression:value});
   value=node('alias',{aliasId})
  }
  conditions.push({id:id(),name,expression:value});
  if(conditions.length+aliases.length>64)throw Error(tooLarge)
 }
 function requirements(part,ids,guards){
  for(const x of ids){
   const label=inputs.find(i=>i.id===x)?.name||'value';
   checkAlong('Supply '+label.slice(0,85)+' for this outcome',needs(x),guards)
  }
  const scope=ids.size?[...guards,{ids}]:guards;
  walk(part,n=>{
   if(n.k==='fx'&&n.a[1].k!=='fixed'&&!quotes.has(n.a[1]?.id))checkAlong('Use a positive '+n.to+' per '+n.from+' exchange rate',bin('gt',expr(n.a[1]),literal('0')),scope);
   if(n.k==='days'){
    const count=()=>expr(n.a[1]);
    const range=bin('and',bin('ge',count(),literal('1')),bin('le',count(),literal('260')));
    const found=bin('eq',node('count',{value:node('alias',{aliasId:dateAlias(n)})}),literal('1','int'));
    checkAlong('Use 1 to 260 whole business days within the working calendar',bin('and',range,found),scope)
   }
  })
 }
 function compile(n,t,guards=[],collect=false){
  if(guards.length>32)throw Error(tooLarge);
  const fork=split(n),part=fork?fork[0]:n,ids=idsOf(part);
  if(collect)requirements(part,ids,guards);
  let value=expr(part);
  if(!fork&&structured&&cash(t)&&part.k!=='empty')
   value=amount(t,value,part);
  // Elide only an identity decision with a required predicate. Keep the
  // original visual tree and the separate branch-by-branch replay intact.
  const answer=(arm,v)=>arm.k==='fixed'&&arm.t==='boolean'&&arm.v===v;
  const identity=fork&&structured&&t==='boolean'&&!ids.size&&!spec.absent&&
   answer(fork[1],'true')&&answer(fork[2],'false');
  if(fork&&!identity){
   const arm=i=>compile(fork[i],t,[...guards,{condition:part,yes:i===1,ids}],collect);
   value=choose(value,arm(1),arm(2))
  }
  return ids.size?choose(present(ids),value,empty(t)):value
 }
 function product(n){
  const numerators=[],denominators=[];
  function collect(v){
   if(v.k==='multiply'){collect(v.a[0]);collect(v.a[1])}
   else if(v.k==='divide'){collect(v.a[0]);denominators.push(expr(v.a[1]))}
   else numerators.push(expr(v))
  }
  collect(n);
  const mul=a=>a.reduce((x,y)=>bin('multiply',x,y));
  return bin('divide',mul(numerators),mul(denominators))
 }
 function expr(n){
  const k=n.k;
  if(k==='ref'){
   if(amounts.has(n.id))return moneyValue(ref(n.id));
   if(quotes.has(n.id))return attr(ref(n.id),M.quote,1);
   return ref(n.id)
  }
  if(k==='fixed'){
   const v=literal(wire(n.t,n.v),numeric(n.t)?'number':n.t);
   return v
  }
  if(k==='empty')return empty(n.t);
  if(k==='total')return total(n);
  if(k==='days')return dateExpr(n);
  if(k==='not')return node(k,{value:expr(n.a[0])});
  if(k==='halfUp'){
   const t=inspect({...s,root:n}).out;
   if(!sizing&&t==='percent'&&n.basis==='ask')throw Error('Choose how to round the percentage.');
   return node(k,{value:expr(n.a[0]),scale:String(places(n,t))})
  }
  if(group(n))return product(n);
  const a=expr(n.a[0]),b=expr(n.a[1]);
  if(k==='min'||k==='max')return choose(bin(k==='min'?'lt':'gt',clone(a),clone(b)),a,b);
  if(k==='fx')return bin('multiply',a,structured&&!quotes.has(n.a[1].id)?quoteValue(n,b):b);
  return bin(k,a,b)
 }
 if(structured){
  const requireInput=(inputId,name,test)=>checkAlong(name,test,spec.optional.has(inputId)?[{ids:new Set([inputId])}]:[]);
  for(const [i,code] of amounts){
   requireInput(i,'Check '+code+' amount '+(conditions.length+1),validMoney(()=>ref(i),code))
  }
  for(const [i,q] of quotes){
   const path=()=>attr(ref(i),M.quote,0);
   // A required quote may be named once. Optional paths stay inside their guards.
   const base=spec.optional.has(i)?path:alias(q.from+' '+q.to+' pair '+(aliases.length+1),path());
   const pairField=j=>attr(base(),M.pair,j);
   const direction=node('member',{enumId:M.basis.id,memberId:M.basis.members[1].id});
   const pair=bin('and',match(pairField(0),q.from),match(pairField(1),q.to));
   const rate=bin('gt',attr(ref(i),M.quote,1),literal('0'));
   requireInput(i,'Use a positive '+q.to+' per '+q.from+' quote '+(conditions.length+1),
    bin('and',pair,bin('and',bin('eq',pairField(2),direction),rate)))
  }
  for(const n of spec.lists.filter(n=>cash(n.t))){
   const itemId=id(),item=()=>extras[n.id].plainMoney?node('item',{itemId}):field(n,itemId,0);
   const valid=node('filter',{itemId,source:ref(n.id),predicate:validMoney(item,n.t)});
   requireInput(n.id,'Check every '+n.t+' amount '+(conditions.length+1),
    bin('eq',node('count',{value:valid}),node('count',{value:ref(n.id)})))
  }
 }
 let expression=compile(s.root,check.out,[],true);
 if(track){
  const record={kind:'record',name:'Calculation path',id:id(),conditions:[],fields:[]};
  const fields=[];
  function include(n,p,guards){
   if(!n.a.length&&n.k!=='total')return;
   if(record.fields.length>60)throw Error(tooLarge);
   const t=inspect({...s,root:n}).out;
   const f=port(id(),'Block '+(record.fields.length+1),t);
   let wrapped=n;
   for(let j=guards.length-1;j>=0;j--){
    const [test,yes]=guards[j],none={k:'empty',t,a:[]};
    wrapped={k:'if',a:[test,yes?wrapped:none,yes?none:wrapped]}
   }
   const value=p?compile(wrapped,t):expression;
   if(guards.length||spec.absent||spec.optional.size)f.min=0;
   record.fields.push(f);track[p]={id:f.id,t};
   fields.push({fieldId:f.id,expression:value});
   if(n.k==='total'&&!n.fixedRows&&!guards.length){
    // Keep an ordered, Rune-computed breakdown of the rows. No arithmetic
    // is performed in the browser, including when duplicate rows are present.
    const lines={...port(id(),'Amounts by row',t),max:'*'};
    record.fields.push(lines);track['rows'+p]={id:lines.id,t};
    fields.push({fieldId:lines.id,expression:total(n).value});
   }
   if(n.k!=='halfUp'&&!group(n))n.a.forEach((v,i)=>include(v,p+i,n.k==='if'&&i?[...guards,[n.a[0],i===1]]:guards))
  }
  include(s.root,'',[]);
  localTypes.push(record);output.type=record.id;output.min=1;
  expression=node('construct',{typeId:record.id,fields})
 }
 verifySize(inputs,aliases,conditions,localTypes,expression);
 return {localTypes,inputs,output,set:{id:id(),target:output.id,expression},conditions,postconditions,aliases,additions:[]}
}
// Price the two translated trees, including the extra checks emitted by
// ExactRules and presence indicators for optional collections. Only compute
// counts and depths here. Generated Rune remains the authority on values.
function verifySize(inputs,aliases,conditions,types,expression){
 const scalar={size:1,depth:0},one={...scalar,one:true};
 const combine=(...children)=>({size:1+children.reduce((n,c)=>n+c.size,0),depth:1+Math.max(-1,...children.map(c=>c.depth))});
 const product=(l,r)=>l.one?r:r.one?l:combine(l,r);
 const condition=(p,y,n)=>combine(scalar,p,y,n); // includes the rule entry
 let checks=conditions.length+aliases.length,units=0;
 function charge(cost){
  units+=cost.size;
  if(units>1024||cost.depth>32||checks>64)throw Error(tooLarge)
 }
 function protect(guard,path){
  for(let i=path.length-1;i>=0;i--)guard=condition(path[i],guard,scalar);
  checks++;charge(guard)
 }
 function fraction(x,path){
  if(x.kind==='number')return [x.value==='1'?one:scalar,one];
  if(!x.left)return [scalar,one];
  const [a,b]=fraction(x.left,path),[c,d]=fraction(x.right,path);
  if(x.kind==='divide'){
   protect(combine(c,scalar),path);
   return [product(a,d),product(b,c)]
  }
  return [x.kind==='multiply'?product(a,c):combine(product(a,d),product(c,b)),product(b,d)]
 }
 function measure(x,path=[]){
  if(x.kind==='if'){
   const rule=x.rules[0],p=measure(rule.when,path),branch=path.concat(p);
   return condition(p,measure(rule.then,branch),measure(x.otherwise,branch))
  }
  if(x.kind==='halfUp'){
   const [a,b]=fraction(x.value,path);
   const score=product(product(a,b),x.scale==='0'?one:scalar),den=product(b,b);
   const limit=combine(score,product(den,scalar));
   protect(combine(limit,limit),path);
   return combine(combine(score,den))
  }
  if(x.kind==='construct')return combine(...x.fields.map(f=>measure(f.expression,path)));
  if(x.left){
   const a=measure(x.left,path),b=measure(x.right,path),pair=combine(a,b);
   if(x.kind==='divide'){
    protect(combine(b,scalar),path);
    protect(combine(combine(pair,b),a),path)
   }
   return pair
  }
  return combine(...Object.values(x).filter(v=>v?.nodeId).map(v=>measure(v,path)))
 }
 for(const a of [...aliases,...conditions])charge(measure(a.expression));
 charge(measure(expression));
 const hidden=inputs.filter(i=>i.max==='*'&&!i.min).length;
 if(inputs.length+hidden>32||types.length>32||types.reduce((sum,x)=>sum+(x.fields?.length||0),0)>128)throw Error(tooLarge)
}
// Generate dated reference data independently of the offset. No deadline
// is calculated by the calendar provider. Selection occurs in compiled Rune.
function calendar(start,holidays=[]){
 const d=new Date(start+'T00:00:00Z');
 if(!Number.isFinite(+d)||d.toISOString().slice(0,10)!==start)throw Error('Enter a valid calendar date.');
 d.setUTCMonth(0,1);
 const skip=new Set(holidays),rows=[];
 while(rows.length<530){
  const day=d.toISOString().slice(0,10);
  if(d.getUTCFullYear()>9999)break;
  if(d.getUTCDay()%6&&!skip.has(day))rows.push([day,String(rows.length+1)]);
  d.setUTCDate(d.getUTCDate()+1)
 }
 return rows
}
function payload(s,values,extras){
 const inputs={},info=inspect(s),spec=features(s);
 for(const x of s.inputs)if(info.used.has(x.id)){
  if(spec.optional.has(x.id)&&!values[x.id])continue;
  inputs[x.id]=wire(x.t,values[x.id])
 }
 function supply(n,rows){
  const {typeId,ids,plainMoney}=extras[n.id];
  if(extras.measures&&cash(n.t)){
   for(const row of rows)row[0]=measures.amount(n.t,row[0]);
   if(plainMoney){inputs[n.id]=rows.map(row=>row[0]);return}
  }
  inputs[n.id]=rows.map(row=>({typeId,fields:Object.fromEntries(ids.map((id,i)=>[id,row[i]]))}))
 }
 const value=n=>n.k==='ref'?inputs[n.id]:wire(n.t,n.v);
 for(const n of spec.dates){
  const days=value(n.a[1]);
  if(spec.optional.has(n.id)&&!value(n.a[0]))continue;
  if(!spec.optional.has(n.id))wholeDays(days);
  supply(n,calendar(value(n.a[0]),n.holidays))
 }
 for(const n of spec.lists){
  const entries=values[n.id];
  if(spec.optional.has(n.id)&&(!entries||Array.isArray(entries)&&entries.length===1&&entries[0].every(v=>v==='')))continue;
  if(!Array.isArray(entries)||!entries.length||entries.length>500)throw Error('Supply 1 to 500 rows for '+n.name+'.');
  supply(n,entries.map(([v,p])=>{
   const row=[wire(n.t,v)];
   if(n.adjust!=='none')row.push(wire('percent',p));
   return row
  }))
 }
 if(extras.measures){
  const {amounts,quotes}=extras.measures;
  for(const [i,code] of amounts)if(i in inputs)inputs[i]=measures.amount(code,inputs[i]);
  for(const [i,q] of quotes)if(i in inputs)inputs[i]=measures.fx(q.from,q.to,inputs[i]);
 }
 return inputs
}
async function api(url,body,method='POST'){
 const r=await fetch(url,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
 const data=await r.json();if(!r.ok)throw Error(window.FrielMessage(data.message)||'Could not complete this action.');return data
}
// This tab can return to an unchanged rule (e.g. Undo) without regenerating
// identities. Keep only revision references. All values are executed afresh.
const definitions=[new Map(),new Map()];
function remember(cache,key,entry){
 cache.delete(key);cache.set(key,entry);
 if(cache.size>20)cache.delete(cache.keys().next().value)
}
// Preparation publishes only a compiled artifact. It cannot receive test
// values or create a result. A click during preparation joins the same job.
async function reference(s,replay,values){
 const key=JSON.stringify(s),cache=definitions[replay?1:0];
 let pending=cache.get(key);
 if(!pending)pending=(async()=>{
  const track=replay?{}:undefined,extras={},rune=definition(s,track,extras),name=replay?'Visual replay':s.name||s.out||'New calculation';
  if(values)payload(s,values,extras);
  const draft=await api('/api/quick-functions',{featureProfile:'native-connected/9',name});
  const step={name,id:draft.id,purpose:'Calculate '+rune.output.name,rune};
  const d=await api('/api/quick-functions/'+draft.id+'/draft',{expectedDraftRevision:draft.editRevision,step},'PUT');
  if(d.findings?.length)throw Error(d.findings[0].message);
  const pin={expectedDraftRevision:d.editRevision,definitionHash:d.definitionHash};
  if(!values)await api('/api/quick-functions/'+d.id+'/playground-prepare',pin);
  return {key,track,extras,id:d.id,...pin}
 })();
 remember(cache,key,pending);
 try{return await pending}catch(err){
  if(cache.get(key)===pending)cache.delete(key);
  throw err
 }
}
function needsReplay(s){
 let more=false;
 if(!group(s.root)&&s.root.k!=='halfUp')walk(s.root,(n,p)=>{if(n.k==='total'||p&&n.a.length&&at(s,p.slice(0,-1)).k!=='halfUp')more=true});
 return more
}
async function prepare(s,current){
 if(!current())return;
 // No facts or predictions are passed to either preparation.
 await Promise.all([reference(s,false),needsReplay(s)?reference(s,true):null])
}
async function run(s,values,expected,status,replay=false,mode='value'){
 const info=inspect(s),spec=features(s);
 const wanted=mode==='absent'?{present:false}:mode==='value'&&expected?.trim()?{present:true,value:wire(info.out,expected)}:undefined;
 // An immediate test can also warm both immutable sources together.
 // Validate the inputs before starting work. Only trace() can run the
 // second definition, and only after the primary run has succeeded.
 if(!replay&&needsReplay(s)&&!definitions[0].has(JSON.stringify(s))){
  const extras={};definition(s,undefined,extras);payload(s,values,extras);
  await prepare(s,()=>true)
 }
 const current=await reference(s,replay,values);
 const {expectedDraftRevision,definitionHash,id:owner}=current;
 const inputs=payload(s,values,current.extras);
 status('Testing…');
 if(!replay&&wanted?.present&&cash(info.out))wanted.value=measures.amount(info.out,wanted.value);
 const requestId=id();
 const reply=await api('/api/quick-functions/'+owner+'/playground-run',{expectedDraftRevision,definitionHash,requestId,inputs,expected:wanted});
 const row=reply.run,o=row.outcome;
 if(row.runId!==requestId||row.definitionHash!==definitionHash||row.draftRevision!==expectedDraftRevision)throw Error('The test does not match this draft.');
 if(o.status!=='COMPLETED'){
  if(mode==='zero'&&o.status==='FAILED'&&o.phase==='precision'&&o.code==='PRECISION-001'&&o.message==='The divisor must be nonzero'&&o.runeSourceHash&&o.isolation?.execution?.exitCode===0&&o.nativeChecks?.some(c=>c.id===o.ownerId&&c.phase==='conditions'&&c.passed===false))
   return {refusal:true,value:'Division by zero was blocked',passed:true};
  if(o.phase==='precision'&&o.message?.startsWith('An exact quotient'))throw Error('This division has no exact result at the available precision. Check whether the agreement specifies rounding. No rounding was applied.');
  if(o.phase==='infrastructure'||o.phase==='compilation'){
   const reason=o.phase==='compilation'?'Friel could not check this rule.':'Friel could not finish the test on this computer.';
   throw Object.assign(Error(reason+' Your rule and inputs are unchanged.'),{detail:o.message||o.code})
  }
  throw Error(o.diagnostics?.[0]?.message||o.message||'The test could not finish.')
 }
 if(!reply.source||!o.runeSourceHash||wanted&&typeof reply.passed!=='boolean')throw Error('Friel could not confirm this result.');
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(reply.source));
 if(Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('')!==o.runeSourceHash)throw Error('The tested rule could not be confirmed.');
 if(replay){
  const parts={};
  for(const [p,f] of Object.entries(current.track))parts[p]=o.actual.fields[f.id]??null;
  return parts
 }
 if(!o.present&&!spec.absent||o.present&&o.actual==null)throw Error('A required result was unavailable.');
 const raw=o.present?(cash(info.out)?measures.unpack(info.out,o.actual):o.actual):null;
 return {raw,value:display(info.out,raw,true),hash:o.runeSourceHash,source:reply.source,passed:mode==='zero'?false:reply.passed}
}
// Explanatory arithmetic only, after the matching Rune result. Never convert
// amounts to JS floats. Do not silently round an intermediate quotient.
function previewRate(places){
 const sample='5555',k=Number(places);
 if(!Number.isInteger(k)||k<0||k>18)return '';
 const units=(BigInt(sample)*10n**BigInt(k)+50000n)/100000n;
 const digits=String(units).padStart(k+1,'0');
 const rate=k?digits.slice(0,-k)+'.'+digits.slice(-k):digits;
 return {rate,percent:display('percent',rate,true)}
}
function rounding(s,node,values,raw,t){
 function decimal(text){
  const [a,b='']=shift(text).split('.');
  return [BigInt(a+b),10n**BigInt(b.length)]
 }
 function fraction(n){
  if(n.k==='ref')return decimal(wire(s.inputs.find(i=>i.id===n.id).t,values[n.id]));
  if(n.k==='fixed')return decimal(wire(n.t,n.v));
  const [a,b]=fraction(n.a[0]),[c,d]=fraction(n.a[1]);
  switch(n.k){
   case 'add':return [a*d+c*b,b*d];
   case 'subtract':return [a*d-c*b,b*d];
   case 'multiply':return [a*c,b*d];
   case 'divide':return [a*d,b*c];
   default:throw Error('Unexpected rounding expression.')
  }
 }
 let [a,b]=fraction(node.a[0]);
 if(b<0n){a=-a;b=-b}
 const scale=10n**BigInt(places(node,t)),mag=a<0n?-a:a,rem=mag*scale%b;
 const rounded=(a<0n?-1n:1n)*(mag*scale/b+(2n*rem>=b?1n:0n));
 const [r,d]=decimal(raw);
 if(rounded*d!==r*scale)throw Error('Rounding does not match the tested rule.');
 let num=mag*(t==='percent'?100n:1n),rest=num%b;
 let text=String(num/b)+(rest?'.':'');
 for(let j=0;rest&&j<250;j++){
  rest*=10n;text+=String(rest/b);rest%=b
 }
 if(rest)text=num+' ÷ '+b;
 const prefix=cash(t)?t+' ':'';
 const before=prefix+(a<0n?'−':'')+text+(t==='percent'?'%':'');
 const digits=Number(node.scale);
 const units=t==='percent'?(node.basis==='percent'?' places in the displayed percentage':' places in the decimal rate'):digits===1?' decimal place':' decimal places';
 return 'Before rounding · '+before+' → '+display(t,raw,true)+' at '+digits+units+'. '+(rem*2n===b?'Exactly halfway, so the result rounds away from zero.':'Halfway values round away from zero.')
}
async function trace(s,values,answer){
 const parts=needsReplay(s)?await run(s,values,'',()=>{},true):{'':answer.raw};
 const same=(a,b,t)=>a==null||b==null?a===b:numeric(t)?shift(a)===shift(b):a===b;
 if(!same(parts[''],answer.raw,inspect(s).out))throw Error('The replay produced a different answer.');
 const steps={};let seq=0;
 function visit(n,p){
  const t=inspect({...s,root:n}).out;
  let raw=parts[p];
  if(n.k==='ref')raw=wire(t,values[n.id]);
  else if(n.k==='empty')raw=null;
  else if(n.k==='fixed')raw=wire(t,n.v);
  else if(n.k==='if'){
   const selected=visit(n.a[0],p+'0');
   if(typeof selected!=='boolean')throw Error('The condition could not be confirmed.');
   const i=selected?1:2;
   const v=visit(n.a[i],p+i);
   if(!same(raw,v,t))throw Error('The branch result differs from the decision.');
  }else if(n.k!=='halfUp'&&!group(n))n.a.forEach((v,i)=>visit(v,p+i));
  if(raw==null&&!['empty','if'].includes(n.k))throw Error('A block result was unavailable.');
  steps[p]={raw,value:display(t,raw,true),seq:++seq};
  if(n.k==='halfUp')steps[p].rounding=rounding(s,n,values,raw,t);
  if(n.k==='total'&&parts['rows'+p]){
   const rows=parts['rows'+p];
   if(!Array.isArray(rows)||rows.length!==values[n.id].length)throw Error('The replay did not include every row.');
   steps[p].rows=rows.map(v=>display(t,v,true));
  }
  return raw
 }
 const checked=visit(s.root,'');if(!same(checked,answer.raw,inspect(s).out))throw Error('The input differs from the result.');
 return steps
}
function capacity(s,info=inspect(s)){
 if(info.used.size+features(s).lists.length+features(s).dates.length>32)return 'Use at most 32 inputs, including lists and calendars.';
 if(info.holes.length){
  // An empty slot costs at least a single value. Estimate expansion now,
  // then price both complete definitions exactly once the rule is filled.
  let fields=0;
  function minimum(n,show=true){
   if(!n)return 1;
   const stops=n.k==='halfUp'||group(n);
   if(show&&(n.a.length||n.k==='total'))fields++;
   const children=n.a.reduce((sum,x)=>sum+minimum(x,show&&!stops),0);
   return 1+children*(['max','min'].includes(n.k)?2:1)
  }
  if(minimum(s.root)>800||fields>61)return tooLarge;
  // Check the lower bound for repeated caps and floors even before the
  // last amount is chosen. Stand-ins are confined to the size calculation.
  if(fields>5){
   const mock=n=>n?{...n,a:n.a.map(mock)}:{k:'fixed',t:'number',v:'1',a:[]};
   const filled={...s,root:mock(s.root)},check=inspect(filled);
   if(!check.errors.length&&capacity(filled,check)===tooLarge)return tooLarge
  }
  return ''
 }
 try{definition(s,undefined,{},true);if(needsReplay(s))definition(s,{}, {},true);return ''}
 catch(e){return e.message}
}
// Keep canonical type IDs on the original form control, including old drafts.
function typePicker(original){
 const all=[...original.options],currencies=all.filter(o=>cash(o.value));
 if(!currencies.length)return;
 const label=original.parentElement,group=document.createElement('div');
 group.className='unitPicker';
 const kinds=document.createElement('select');
 kinds.setAttribute('aria-label','Type');
 for(const o of all)if(!cash(o.value))kinds.add(new Option(o.text,o.value));
 kinds.add(new Option('Amount','amount'));
 const names=new Intl.DisplayNames(['en'],{type:'currency'});
 const choices=currencies.map(o=>[o.value,o.value+' · '+(names.of(o.value)||o.value)]).sort();
 const filter=document.createElement('input'),codes=document.createElement('select');
 filter.type='search';filter.placeholder='Search by code or currency name';
 filter.setAttribute('aria-label','Search currencies');codes.setAttribute('aria-label','Currency');
 const section=document.createElement('div');section.append('Currency',filter,codes);
 original.hidden=true;original.style.display='none';original.removeAttribute('required');
 label.after(group);group.append(kinds,section);
 const starting=original.value;
 kinds.value=cash(starting)?'amount':starting;
 function populate(){
  const query=filter.value.trim().toLowerCase();
  const matches=choices.filter(([,text])=>text.toLowerCase().includes(query));
  codes.replaceChildren(new Option(matches.length?'Choose currency':'No matching currency',''));
  for(const [id,text] of matches)codes.add(new Option(text,id));
  if(matches.some(([id])=>id===original.value))codes.value=original.value;
  else if(matches.length===1)codes.value=matches[0][0];
 }
 function sync(){
  section.hidden=kinds.value!=='amount';section.style.display=section.hidden?'none':'grid';
  codes.required=!section.hidden;
  const next=section.hidden?kinds.value:codes.value;
  // A partial search is not a type change. The visible required select
  // prevents submission until the choice is complete.
  if(!next||next===original.value)return;
  original.value=next;
  original.dispatchEvent(new Event('change'));
 }
 populate();codes.value=cash(starting)?starting:'';
 section.hidden=kinds.value!=='amount';section.style.display=section.hidden?'none':'grid';codes.required=!section.hidden;
 filter.oninput=()=>{populate();sync()};
 filter.onkeydown=ev=>{if(['Enter','ArrowDown'].includes(ev.key)){ev.preventDefault();codes.focus()}};
 kinds.onchange=()=>{sync();if(!section.hidden)filter.focus()};
 codes.onchange=sync;
}
return {measures,typePicker,previewRate,capacity,places,wholeDays,measure,prepare,operationType,trace,id,types,labels,sign,cmp,math,logic,arity,fresh,blank,at,put,walk,wire,display,inspect,definition,run,numeric,cash,features,group,calendar,payload}
})();
if(typeof module!=='undefined')module.exports=BlockKit;
