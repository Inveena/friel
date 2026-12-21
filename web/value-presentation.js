/* Read-only descriptions of declared values. No values, bindings or saved data are changed. */
window.FrielValuePresentation = (() => {
  'use strict';
  const scalarNames={number:'Number',int:'Whole number',integer:'Whole number',boolean:'Yes / No',string:'Text',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date, time and zone'};
  const pluralNames={number:'numbers',int:'whole numbers',integer:'whole numbers',boolean:'Yes / No values',string:'text values',date:'dates',time:'times',dateTime:'dates and times',zonedDateTime:'dates, times and zones'};
  const numeric=t=>['number','int','integer'].includes(t), own=(v,k)=>Object.prototype.hasOwnProperty.call(v||{},k);
  let currencies;try{currencies=new Set(Intl.supportedValuesOf('currency'));}catch{currencies=new Set();}
  function measure(unit,currency){
    if(currency){
      if(currency.kind==='fixed'&&currency.code)return {kind:'currency',label:String(currency.code),detail:'',identity:currency};
      if(currency.kind==='reference')return {kind:'currency',label:'Currency from '+(currency.label||'a declared field'),detail:currency.perItem?'From the same list item':'',identity:currency};
      if(currency.kind==='symbolic')return {kind:'currency',label:currency.label||'Contract base currency',detail:'Currency code not specified',identity:currency};
      if(currency.kind==='unresolved')return {kind:'currency',label:'Currency needs clarification',detail:currency.reason||'No currency has been selected',identity:currency};
    }
    if(!unit)return null;unit=String(unit).trim();if(!unit)return null;
    if(/^base currency$/i.test(unit))return {kind:'currency',label:'Contract base currency',detail:'Currency code not specified'};
    if(currencies.has(unit))return {kind:'currency',label:unit,detail:''};
    return {kind:'unit',label:unit,detail:''};
  }
  function describe(port={},locals=[],options={}){
    const types=new Map(locals.map(t=>[t.id,t])),memo=new Map();
    const resolved=p=>{let type=p.type||p.typeId,d=types.get(type),seen=new Set();while(d?.kind==='typeAlias'){if(seen.has(type))return {type,decl:d,aliasCycle:true};seen.add(type);type=d.type;d=types.get(type);}return {type,decl:d};};
    function stats(p,seen=new Set()){
      const {type,decl,aliasCycle}=resolved(p);if(aliasCycle||seen.has(type))return {numbers:0,leaves:0,complex:true,explicitUnits:false};
      if((p.max??1)!==1&&String(p.max??1)!=='1')return {numbers:0,leaves:0,complex:true,explicitUnits:false};
      if(!decl)return {numbers:numeric(type)?1:0,leaves:1,complex:!scalarNames[type],explicitUnits:!!p.unit};
      if(decl.kind!=='record')return {numbers:0,leaves:1,complex:true,explicitUnits:false};if(memo.has(type))return memo.get(type);
      const next=new Set(seen).add(type),parts=(decl.fields||[]).map(f=>stats(f,next)),out={numbers:parts.reduce((n,s)=>n+s.numbers,0),leaves:parts.reduce((n,s)=>n+s.leaves,0),complex:parts.some(s=>s.complex),explicitUnits:parts.some(s=>s.explicitUnits)||!!p.unit};memo.set(type,out);return out;
    }
    const canonical=v=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):Array.isArray(v)?v.map(canonical):v;
    const annotation=options.annotation&&options.sourceIdentity&&JSON.stringify(canonical(options.annotation.sourceIdentity))===JSON.stringify(canonical(options.sourceIdentity))?options.annotation:null;
    const annotations=options.fieldMetadata||annotation?.fieldMetadata||{};
    function node(p,path,ancestors,inherited,alternative=false){
      const {type,decl,aliasCycle}=resolved(p),kind=aliasCycle?'reference':decl?.kind==='record'?'record':decl?.kind==='choice'?'choice':['enum','enumeration'].includes(decl?.kind)?'enum':scalarNames[type]?'scalar':'unresolved';
      const many=String(p.max??1)!=='1',shape=stats({...p,max:1}),metadata=annotations[JSON.stringify(path)]||{},explicit=measure(p.unit||metadata.unit,metadata.currency),root=path.length===0?measure(options.unit,options.currency||annotation?.currency):null;
      const declaredMeasure=explicit||root||inherited,recursive=aliasCycle||ancestors.includes(type),groupUnit=kind==='record'&&!shape.complex&&shape.numbers>0&&(shape.numbers===shape.leaves||shape.numbers===1);
      const effective=numeric(type)?declaredMeasure:groupUnit?declaredMeasure:null,uniform=kind==='record'&&shape.numbers===shape.leaves&&shape.numbers>0&&!shape.complex&&!shape.explicitUnits&&!Object.keys(annotations).some(key=>key.startsWith(JSON.stringify(path).slice(0,-1))&&key!==JSON.stringify(path));
      const fields=kind==='record'?decl.fields||[]:kind==='choice'?decl.alternatives||[]:[],count=fields.length,flatAmounts=kind==='record'&&fields.every(f=>numeric(resolved(f).type)&&String(f.max??1)==='1');
      const name=p.name||decl?.name||scalarNames[type]||'Unnamed value';let format=numeric(type)&&effective?.kind==='currency'?'Amount':scalarNames[type]|| (kind==='record'?(flatAmounts&&uniform&&effective?.kind==='currency'?count+' monetary '+(count===1?'amount':'amounts'):count+' '+(count===1?'field':'fields')):kind==='choice'?'Choice of '+count+' '+(count===1?'alternative':'alternatives'):kind==='enum'?'Defined choice':kind==='reference'?'Recursive type reference':'Type details unavailable');
      if(recursive&&kind!=='scalar')format='Reference to '+(decl?.name||name);
      const result={id:p.id,name,type,kind:many?'list':kind,itemKind:kind,path:[...path],sourceIdentity:options.sourceIdentity||null,optional:Number(p.min??1)===0,alternative,min:p.min??1,max:p.max??1,format:many?'List of '+(kind==='record'?'records':kind==='choice'?'choices':kind==='enum'?'defined choices':numeric(type)&&effective?.kind==='currency'?'amounts':pluralNames[type]||'values'):format,description:p.description||metadata.description||'',measure:(kind==='record'&&!uniform)?null:effective,declaredMeasure,uniformMeasure:uniform,recursive,count:many?undefined:count};
      result.children=()=>{
        if(recursive)return [];
        if(many)return [node({...p,min:1,max:1,name:'Each item'},[...path,'*'],ancestors,declaredMeasure,alternative)];
        const next=[...ancestors,type];return fields.map(f=>node(kind==='choice'?{...f,min:0,max:1}:f,[...path,f.id],next,groupUnit?declaredMeasure:null,kind==='choice'));
      };
      result.members=()=>kind==='enum'?(decl.members||[]).map(m=>({id:m.id,name:m.name||'Unnamed option'})):[];
      result.cardinality=many?(p.max==='*'?(Number(p.min??1)===0?'Zero or more items':'At least '+(p.min??1)+' items'):(p.min??1)+' to '+p.max+' items'):'';
      result.measureScopeUnresolved=!!declaredMeasure&&!effective&&!['scalar','enum','choice'].includes(kind)&&!many;
      return result;
    }
    return node(port,[],[],null);
  }
  const el=(tag,text='',cls='')=>{const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;};
  function unitNode(m){const n=el('span','','vp-unit');n.append(el('span',m.kind==='currency'?'Currency basis':'Unit','vp-unit-label'),el('span',m.label,'vp-unit-value'));if(m.detail)n.append(el('small',m.detail));return n;}
  function render(value,{heading='',presence=true}={}){
    const root=el('section','','vp-schema');if(heading)root.append(el('h3',heading,'vp-heading'));root.append(el('p',value.format+(value.optional?' · Optional':''),'vp-summary'));
    function nested(v,host,depth=0,hideMeasure=false){
      if(v.kind==='list'){host.append(el('p',v.cardinality,'vp-cardinality'));const item=v.children()[0];if(item)nested(item,host,depth+1,hideMeasure);return;}
      if(v.recursive){host.append(el('p',v.format+'. Open the referenced type in the function editor for its declaration.','vp-note'));return;}
      if(['record','choice'].includes(v.kind)){
        if(v.kind==='choice')host.append(el('p','Choose one alternative.','vp-note'));
        const children=v.children(),wrap=el('div','','vp-table-wrap'),table=el('table','','vp-table'),thead=el('thead'),tr=el('tr');for(const label of [v.kind==='choice'?'Alternative':'Field','Format',...(presence?['Presence']:[])]){const th=el('th',label);th.scope='col';tr.append(th);}thead.append(tr);table.append(thead);const tbody=el('tbody');table.append(tbody);wrap.append(table);host.append(wrap);let shown=0;
        const more=el('button','','vp-more');more.type='button';
        function append(){more.remove();for(const child of children.slice(shown,shown+20)){
          const row=el('tr'),name=el('th');name.scope='row';name.append(el('span',child.name));if(child.description)name.append(el('small',child.description,'vp-note'));const format=el('td');format.append(el('span',child.format));if(child.measure&&!v.uniformMeasure)format.append(unitNode(child.measure));if(child.cardinality)format.append(el('small',child.cardinality,'vp-note'));row.append(name,format);if(presence)row.append(el('td',child.alternative?'Alternative':child.optional?'Optional':'Required'));
          tbody.append(row);if(child.kind!=='scalar'&&!child.recursive){const childRow=el('tr','','vp-child-row'),cell=el('td'),details=el('details','','vp-nested'),summary=el('summary',child.kind==='enum'?'Show options':child.kind==='choice'?'Show alternatives':child.kind==='list'?'Show item fields':'Show fields');cell.colSpan=presence?3:2;details.append(summary);details.addEventListener('toggle',()=>{if(!details.open||details.dataset.loaded)return;details.dataset.loaded='true';const box=el('div','','vp-nested-content');details.append(box);nested(child,box,depth+1,v.uniformMeasure);});cell.append(details);childRow.append(cell);tbody.append(childRow);}else if(child.recursive)name.append(el('small','Recursive reference','vp-note'));
        }shown+=20;if(shown<children.length){more.textContent='Show more fields ('+Math.min(shown,children.length)+' of '+children.length+')';host.append(more);}}
        more.addEventListener('click',append);append();
      }else if(v.kind==='enum'){const members=v.members();const list=el('ul','','vp-options');let shown=0;const more=el('button','','vp-more');more.type='button';const append=()=>{more.remove();for(const m of members.slice(shown,shown+20))list.append(el('li',m.name));shown+=20;if(shown<members.length){more.textContent='Show more options';host.append(more);}};host.append(list);more.addEventListener('click',append);append();}
      if(v.measure&&!hideMeasure)host.append(unitNode(v.measure));
      if(v.measureScopeUnresolved)host.append(el('p','Declared unit: '+v.declaredMeasure.label+'. Its field-level scope has not been specified.','vp-note'));
      if(v.kind==='unresolved')host.append(el('p','The saved type reference is retained. Open the function editor to inspect its declaration.','vp-note'));
    }
    nested(value,root);return root;
  }
  function summary(value){const children=value.kind==='list'?value.children()[0]?.children()||[]:value.children();return {name:value.name,shape:value.format,optional:value.optional,fields:children.map(f=>f.name),fieldDetails:children.map(f=>({name:f.name,shape:f.format,optional:f.optional})),presentation:value};}
  return {describe,render,summary,measure};
})();
