'use strict';
// Run with node tests/conditional-rules.cjs [seed]. The small evaluator below
// never compiles Rune. It checks the generated definition and each guard
// against independent evaluation of the visual tree using bounded integers.
const assert=require('node:assert/strict'),K=require('../web/blocks-core.js'),P=require('../web/placement.js');
if(!globalThis.crypto)globalThis.crypto=require('node:crypto').webcrypto;
const seed=Number(process.argv[2]||21497);
let rand=seed>>>0;
const int=m=>{rand=(Math.imul(rand,1664525)+1013904223)>>>0;return Math.floor((rand/4294967296)*m)};
const stats={seed,accepted:0,sizeRefusals:0,skipped:0,needed:0};
const tok=(k,...a)=>({k,a}),fixed=(v,t='number')=>({...tok('fixed'),v:String(v),t});
const op={add:(a,b)=>a+b,subtract:(a,b)=>a-b,gt:(a,b)=>a>b,eq:(a,b)=>a===b,min:Math.min,max:Math.max,lt:(a,b)=>a<b,and:(a,b)=>a&&b,or:(a,b)=>a||b};
function visual(n,f,used){
 if(n.k==='ref'){used.add(n.id);return f[n.id]}
 if(n.k==='fixed')return Number(n.v);
 if(n.k==='if')return visual(n.a[visual(n.a[0],f,used)?1:2],f,used);
 return op[n.k](...n.a.map(x=>visual(x,f,used)))
}
function read(e,f){
 switch(e.kind){
 case 'number':return Number(e.value);
 case 'boolean':return e.value;
 case 'empty':return null;
 case 'reference':assert(Object.hasOwn(f,e.inputId),'read an omitted input');return f[e.inputId];
 case 'exists':return Object.hasOwn(f,e.value.inputId);
 case 'if':{const r=e.rules[0];return read(read(r.when,f)?r.then:e.otherwise,f)}
 case 'construct':return Object.fromEntries(e.fields.map(x=>[x.fieldId,read(x.expression,f)]));
 default:return op[e.kind](read(e.left,f),read(e.right,f))
 }
}
// A seed can contain more oversized rules. Continue until the sample
// includes over a thousand actually checked expressions, even for that seed.
let generated=0;
while(generated<1200 || stats.accepted<=1000){
 assert(++generated<=2000,'too many rules rejected by the builder');
 const inputs=[],facts={};
 function variable(t){
  const id=K.id();inputs.push({id,t,name:'Value '+inputs.length});
  facts[id]=t==='boolean'?!!int(2):int(21)-10;return {...tok('ref'),id}
 }
 const test=()=>int(2)?variable('boolean'):tok('gt',variable('number'),fixed(int(8)-4));
 function gen(d){
  if(!d)return int(4)?variable('number'):fixed(int(5));
  switch(int(6)){
  case 0:return tok(int(2)?'max':'min',gen(d-1),fixed(0));
  case 1:return tok('add',gen(d-1),variable('number'));
  case 2:return tok('subtract',fixed(0),gen(d-1));
  default:return tok('if',test(),gen(d-1),gen(d-1))
  }
 }
 const root=tok('if',test(),gen(1+int(4)),gen(1+int(3)));
 const s={root,inputs,name:'Fictional test',out:'Amount'},check=P.check(s).replace('',root);
 if(!check.ok){
  assert.match(check.reason,/32 inputs|too large/);stats.sizeRefusals++;continue
 }
 const def=K.definition(s),track={},replay=K.definition(s,track);
 const required=new Set(),expected=visual(root,facts,required);
 const relevant=Object.fromEntries([...required].map(k=>[k,facts[k]]));
 for(const r of [def,replay]){
  for(const p of r.inputs)if(!required.has(p.id)){assert.equal(p.min,0);stats.skipped++}
  for(const f of [facts,relevant]){
   assert(r.conditions.every(c=>read(c.expression,f)===true));
   const result=read(r.set.expression,f);
   assert.equal(r===def?result:result[track[''].id],expected)
  }
  // Every missing fact on the selected route must be rejected.
  for(const key of required){
   const p=r.inputs.find(x=>x.id===key);
   if(p.min===1)continue;
   const f={...relevant};delete f[key];
   assert(r.conditions.some(c=>read(c.expression,f)===false));stats.needed++
  }
 }
 stats.accepted++
}
assert(stats.accepted>1000&&stats.skipped>1000&&stats.needed>1000);
assert.equal(stats.accepted+stats.sizeRefusals,generated);
console.log(JSON.stringify({...stats,generated}))
