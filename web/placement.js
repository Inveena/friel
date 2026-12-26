'use strict';
// A partly built rule is legal if its unfilled slots have at least one
// consistent set of types. Use the same operator table as completed rules.
const Placement=(K=>{
 const all=Object.keys(K.types), bool='boolean';
 const valueKey=k=>k==='fixed'||k==='input'||k.startsWith('ref:');
 const family=k=>K.math.slice(0,4).includes(k);
 const word=t=>({number:'a number',string:'text',date:'a date',boolean:'Yes or No',percent:'a percentage'})[t]||'a '+t+' amount';
 const bad=reason=>({ok:false,reason});
 function check(s){
  const memo=new WeakMap(),slots=new Map();
  // Currency rules depend on equality. Unused codes are interchangeable
  // during inference, so evaluate one representative for an open slot.
  const used=new Set(s.inputs.map(i=>i.t));
  K.walk(s.root,n=>{if(n){used.add(n.t);used.add(n.from);used.add(n.to)}});
  function matching(types,accept){
   let unused;
   return types.filter(t=>K.cash(t)&&!used.has(t)?(unused??=accept(t)):accept(t))
  }
  function possibilities(n){
   if(!n)return all;
   if(memo.has(n))return memo.get(n);
   const choices=resolve(n);memo.set(n,choices);return choices
  }
  function resolve(n){
   if(n.k==='ref')return s.inputs.filter(i=>i.id===n.id).map(i=>i.t);
   if(['fixed','empty','total'].includes(n.k))return [n.t];
   const [a,b,c]=n.a.map(possibilities);
   if(n.k==='fx')return a.includes(n.from)&&b.includes('number')?[n.to]:[];
   if(n.k==='days')return a.includes('date')&&b.includes('number')?['date']:[];
   if(n.k==='if')return a.includes(bool)?b.filter(t=>c.includes(t)):[];
   const outputs=new Set();
   for(const x of a)for(const y of b||[undefined]){
    const t=K.operationType(n.k,x,y,undefined,()=>null);
    if(t)outputs.add(t)
   }
   return [...outputs]
  }
  // Copy the path only, leaving the user's draft and undo history untouched.
  function atPath(root,p,value){
   if(!p)return value;
   const a=root.a.slice();a[p[0]]=atPath(a[p[0]],p.slice(1),value);
   return {...root,a}
  }
  function allowed(p){
   if(!slots.has(p))slots.set(p,matching(all,t=>possibilities(atPath(s.root,p,{k:'fixed',t,v:'1',a:[]})).length>0));
   return slots.get(p)
  }
  function hint(p){
   const parent=p&&K.at(s,p.slice(0,-1)),pos=p.slice(-1),types=allowed(p);
   if(parent?.k==='if'&&pos==='0')return 'If needs a Yes or No answer. Use Compare to check a value.';
   if(parent?.k==='if'&&types.length===1){
    const other=pos==='1'?'Otherwise':'Then';
    return (pos==='1'?'Then':'Otherwise')+' needs '+word(types[0])+', like '+other+'.'
   }
   if(parent?.k==='and'||parent?.k==='or'||parent?.k==='not')return 'Use a comparison or a Yes / No input here.';
   if(parent?.k==='fx')return pos==='1'?'Use a number for the rate, in '+parent.to+' per '+parent.from+'.':'Use an amount in '+parent.from+'.';
   if(types.length===1&&K.cash(types[0]))return 'Use '+types[0]+' here. To change currencies, choose Convert currency.';
   if(types.length===1)return 'This space needs '+word(types[0])+'.';
   if(types.length&&types.every(K.numeric))return 'Use a number, percentage or matching amount here.';
   return 'That block does not fit here. Choose a highlighted space.'
  }
  // A branch may return a Boolean expression even while If is still blank.
  // Check the whole tree for type compatibility regardless of edit order.
  function candidate(root,p){
   const reason=precision(root);if(reason)return bad(reason);
   if(!possibilities(root).length)return bad(hint(p));
   const state={...s,root},info=K.inspect(state);
   if(info.errors.length)return bad(info.errors[0].msg);
   const issue=K.capacity(state,info);
   return issue?bad(issue):{ok:true,root}
  }
  function replace(p,n){return candidate(atPath(s.root,p,n),p)}
  function pick(p,k){
   const old=K.at(s,p);
   if(k.startsWith('saved:')){
    const list=s.savedLists?.find(i=>i.id===k.slice(6));
    if(!list||old||(!K.cash(list.t)&&list.t!=='number')||list.fixedRows?.length===0)return bad('Choose an empty space for this list.');
    return replace(p,list)
   }
   if(old?.a.length&&valueKey(k))return bad('Choose a single value to replace, or an empty space.');
   if(old?.a.length&&K.inspect({...s,root:old}).holes.length)return bad('Fill an empty space in this block first.');
   if(['total','empty','fx','days'].includes(k)){
    let choices=[];
    if(k==='days'){
     const n={...K.fresh(k),holidays:[]};n.a[0]=old;
     return replace(p,n)
    }
    if(k==='fx'){
     const from=possibilities(old).filter(K.cash),to=allowed(p).filter(K.cash);
     for(const x of from){
      const y=to.find(t=>t!==x);
      if(y)return replace(p,{k,from:x,to:y,a:[old,null]})
     }
    }else if(!old){
     choices=matching(allowed(p),t=>(k==='empty'||K.cash(t)||t==='number')&&replace(p,{k,t,a:[]}).ok)
    }
    return choices.length?{ok:true,choices}:bad(k==='empty'?'Choose No result in a Then or Otherwise outcome.':hint(p))
   }
   if(k==='fixed'||k==='input'){
    const choices=allowed(p);return choices.length?{ok:true,choices}:bad(hint(p))
   }
   if(k==='compare'){
    const choices=K.cmp.filter(op=>pick(p,op).ok);
    return choices.length?{ok:true,choices}:pick(p,'eq')
   }
   const n=k.startsWith('ref:')?{k:'ref',id:k.slice(4),a:[]}:K.fresh(k);
   if(k==='halfUp')n.basis='ask';
   if(old&&n.a.length)n.a[k==='if'?2:0]=old;
   return replace(p,n)
  }
  function move(from,to){
   if(from.startsWith(to)||to.startsWith(from))return bad('');
   const a=K.at(s,from),b=K.at(s,to);
   const root=atPath(atPath(s.root,from,b),to,a);
   return candidate(root,to)
  }
  return {pick,move,allowed,replace,possibilities}
 }
 function precision(root){
  let calendars=0,size=0;
  function visit(n,path='',inRound=false,division=false,inCondition=false){
   if(!n)return '';
   if(++size>400||path.length>24)return 'Break this rule into smaller calculations before adding more blocks.';
   if(n.k==='if'&&n.a[1]?.k==='empty'&&n.a[2]?.k==='empty')return 'Give at least one branch a result.';
   if(n.k==='empty'&&(!path||!/^[12]+$/.test(path)||!isOutcome(root,path)))return 'Use No result as a final Then or Otherwise outcome.';
   if(n.k==='days'){
    if(++calendars>1)return 'Use one working calendar per function.';
    if(n.a.some(x=>x&&!['ref','fixed'].includes(x.k)))return 'Choose a date and a day count from inputs or fixed values.';
    if(n.a[1]?.k==='fixed')try{K.wholeDays(n.a[1].v)}catch(e){return e.message}
   }
   if(n.k==='fx'){
    if(n.a[1]&&!['ref','fixed'].includes(n.a[1].k))return 'Use a fixed exchange rate or a number input.';
    if(n.a[1]?.k==='fixed'&&Number(n.a[1].v)<=0)return 'Enter a positive exchange rate.';
   }
   if(inRound&&(n.k==='total'||n.a.length&&!family(n.k)))return 'Round a single calculation. Put Round inside the branch that needs it.';
   if(division&&['halfUp','total'].includes(n.k))return 'Use division with individual, unrounded values. Round the final amount.';
   if(n.k==='halfUp'&&inCondition)return 'Apply rounding to the amount returned by a decision, outside its condition.';
   for(let i=0;i<n.a.length;i++){
    const problem=visit(n.a[i],path+i,inRound||n.k==='halfUp',division||n.k==='divide',inCondition||n.k==='if'&&i===0);
    if(problem)return problem
   }
   return ''
  }
  function isOutcome(n,p){
   for(const i of p){if(n?.k!=='if')return false;n=n.a[i]}
   return true
  }
  return visit(root)
 }
 return {check,precision,word}
})(typeof module!=='undefined'&&module.exports?require('./blocks-core.js'):BlockKit);
if(typeof module!=='undefined')module.exports=Placement;
