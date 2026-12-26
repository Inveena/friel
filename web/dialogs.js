'use strict';
window.FrielDialogs=(()=>{
const shapes={
 close:'M6 6l12 12M6 18L18 6',right:'M9 5l7 7-7 7',back:'M20 12H4m7-7-7 7 7 7',
 sliders:'M3 7h3m4 0h11M3 17h11m4 0h3M6 4h4v6H6zM14 14h4v6h-4z',
 lock:'M6 10h12q2 0 2 2v7q0 2-2 2H6q-2 0-2-2v-7q0-2 2-2zM7.5 10V7a4.5 4.5 0 019 0v3M12 14v3',
 link:'M9 15l6-6m-4-3 1-1a5 5 0 017 7l-3 3m-3 3-1 1a5 5 0 01-7-7l3-3',
 eye:'M2 12Q12-3 22 12Q12 27 2 12zM15.3 12a3.3 3.3 0 11-6.6 0 3.3 3.3 0 016.6 0',
 logic:'M3 3h6v6H3zM15 15h6v6h-6zM6 9v6q0 3 3 3h6M13 6h7m-3-3 3 3-3 3',
 trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
 add:'M5 12h14M12 5v14',minus:'M5 12h14',mul:'M6 6l12 12M6 18L18 6',divide:'M4 12h16M11.6 6h.8M11.6 18h.8',
 min:'M6 6l6 6 6-6M6 18h12',max:'M6 18l6-6 6 6M6 6h12',round:'M4 12h16M15 7l5 5-5 5M5 6h.4M8 6h.4M11 6h.4',
 fx:'M3 8h18l-4-4M21 16H3l4 4',days:'M4 5h16v16H4zM4 10h16M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2',
 sum:'M18 6V4H6l7 8-7 8h12v-2',list:'M4 6h1M4 12h1M4 18h1M9 6h11M9 12h11M9 18h11'
};
const hint={add:'Combine two values.',subtract:'Take the second from the first.',multiply:'Multiply two values.',divide:'Divide the first by the second.',min:'Use the lower value.',max:'Use the higher value.',halfUp:'Set the number of decimal places.',fx:'Apply an exchange rate.',days:'Skip weekends and dates you specify.',total:'Total a set of values.'};
const operations={subtract:'minus',multiply:'mul',halfUp:'round',total:'sum'};
function icon(k){
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),path=document.createElementNS(ns,'path');
 svg.setAttribute('aria-hidden','true');svg.setAttribute('viewBox','0 0 24 24');
 svg.setAttribute('class','fd-glyph');path.setAttribute('d',shapes[k]||shapes.list);
 svg.append(path);return svg;
}
function mark(k){
 const m=document.createElement('span');m.className='fd-mark fd-'+k;m.append(icon(k));return m;
}
function row(b,k,desc){
 if(b.classList.contains('fd-row'))return;
 const copy=document.createElement('span');copy.className='fd-copy';
 for(const n of [...b.childNodes]){
  if(n.nodeType===3){const label=document.createElement('strong');label.textContent=n.textContent;copy.append(label)}
  else copy.append(n);
 }
 if(desc){const small=document.createElement('small');small.textContent=desc;copy.append(small)}
 b.classList.add('fd-row');b.replaceChildren(mark(k),copy);
 if(!b.closest('.operations'))b.append(icon('right'));
}
function choices(d){
 d.querySelectorAll('.vp-body>button').forEach((b,i)=>row(b,['eye','logic'][i]||'list'));
 if(d.matches('.result-picker'))d.querySelectorAll(':scope>div>button').forEach(b=>row(b,'link'));
 if(d.id!=='pop')return;
 for(const b of d.querySelectorAll(':scope>.list>button:not(.danger),.sources>button,.sources>details>summary')){
  const {act,k}=b.dataset;
  if(b.tagName==='SUMMARY'){
   const quick=b.parentNode.querySelector('.quickUse');
   row(b,quick?'lock':'link',quick?'Use the same value every time.':b.parentNode.inert?'No compatible inputs yet.':'Choose an input already in this function.');
  }else if(act==='calculate'||act==='combine')row(b,operations[k]||k);
  else row(b,({newInput:'sliders',fixedInput:'lock',previous:'link',connect:'link',useEarlier:'link',makeList:'add',join:'logic',link:'logic'})[act]||({fixed:'lock',input:'sliders'})[k]||'list');
 }
}
function close(d){
 if(d.dispatchEvent(new Event('cancel',{cancelable:true}))&&d.open)d.close();
}
function control(k,label,run){
 const b=document.createElement('button');b.type='button';b.className='fd-'+k;
 b.setAttribute('aria-label',label);b.append(icon(k));b.onclick=run;return b;
}
function back(d,run){
 const h=d.querySelector('.fd-title');
 if(h)h.before(control('back','Back',run));
}
function open(d){
 d.classList.add('fd');
 const h=d.querySelector('h2'),pop=d.id==='pop';
 const danger=d.matches('.ct-dialog,.step-removal,.fd-warning,.f-remove')||!!d.querySelector('.form-buttons .danger,.resetActions,.formActions .fd-remove');
 d.classList.toggle('fd-destructive',danger);
 if(h){
  h.classList.add('fd-title');h.tabIndex=-1;
  if(!d.hasAttribute('aria-label')&&!d.hasAttribute('aria-labelledby'))d.setAttribute('aria-label',h.textContent);
  let x=d.querySelector('.vp-title button,.dialog-heading #context-close,:scope>.sides>[aria-label=Close],.fd-close');
  if(!x&&d.matches('.logic-source-dialog,.ft-dialog'))x=h.parentNode.querySelector('button');
  if(!x&&d.matches('.native-context,.workflow-dialog')){
   const bottom=d.querySelector(':scope>.native-dialog-close');
   if(bottom?.textContent==='Close')x=bottom;
  }
  if(!x){x=control('close','Close',()=>close(d));h.after(x)}
  if(!x.classList.contains('fd-close')){
   x.setAttribute('aria-label',x.getAttribute('aria-label')||'Close');
   x.classList.add('fd-close');x.replaceChildren(icon('close'));
  }
  if(danger&&!h.querySelector('.fd-mark'))h.prepend(mark('trash'));
 }
 choices(d);
 if(!d.open)d.showModal();
 d.scrollTop=0;
 const first=d.querySelector('[autofocus]')||(!danger&&d.querySelector('form input:not([hidden],[disabled],[type=hidden],[type=checkbox],[type=radio]),form select:not([hidden],[disabled])'));
 const target=first&&first.getClientRects().length?first:h;
 target?.focus({preventScroll:true});
 if(pop&&target?.type==='text')target.select();
}
function confirm(message,action){
 const origin=document.activeElement,owner=origin?.closest('dialog');
 return new Promise(resolve=>{
  const d=document.createElement('dialog'),title=document.createElement('h2'),body=document.createElement('p'),footer=document.createElement('div');
  const destructive=/^(Remove|Clear|Replace|Reopen)/.test(action);
  d.className=destructive?'fd-confirm fd-warning':'fd-confirm';
  title.textContent=action+'?';body.textContent=message;
  footer.className='fd-actions';
  const cancel=document.createElement('button'),ok=document.createElement('button');
  cancel.textContent='Cancel';cancel.onclick=()=>d.close();ok.textContent=action;ok.className=destructive?'danger':'primary';
  ok.onclick=()=>d.close('accept');footer.append(cancel,ok);d.append(title,body,footer);document.body.append(d);
  d.onclose=()=>{d.remove();resolve(d.returnValue==='accept'&&(!owner||owner.open&&origin.isConnected))};
  open(d);
 });
}
return {open,back,confirm,hint};
})();
