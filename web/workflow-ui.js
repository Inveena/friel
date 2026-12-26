/* Ordered workflow authoring reuses the freeform Composer renderer. */
// The executable workflow owns its steps. Its source outline can be less detailed.
window.FrielWorkflowEdits = {
  merge(definition, preview, basis) {
    const source=definition.sourceComposition, fresh=preview.definition;
    if (!source || basis.id!==source.id || basis.revision!==source.revision || basis.contentHash!==source.contentHash ||
        fresh.workflowId!==definition.workflowId || fresh.sourceComposition?.id!==source.id || fresh.sourceComposition.revision<source.revision)
      throw Error('The outline changed during this edit. Reopen the canvas before importing it.');
    const next=structuredClone(definition), oldIds=new Set(basis.occurrences), incoming=new Map(fresh.steps.map(s=>[s.occurrenceId,s]));
    const present=new Set(next.sequence), usedFacts=new Set();
    function noteFacts(step) {
      for(const read of [...Object.values(step.reads||{}),step.condition,step.collection]) if(read?.kind==='input')usedFacts.add(read.inputId);
    }
    // A newly attached function may fill an empty tile. Completed steps and their wiring are authoritative.
    next.steps=next.steps.map(old=>{
      const candidate=incoming.get(old.occurrenceId);
      if(old.kind!=='placeholder'||!candidate?.function)return old;
      const step={...structuredClone(candidate),...old,kind:candidate.kind||'function',function:structuredClone(candidate.function),reads:structuredClone(candidate.reads||{})};
      delete step.placeholder;
      const valid=new Set((preview.steps||[]).find(s=>s.occurrenceId===old.occurrenceId)?.step?.rune?.inputs?.map(p=>p.id)||Object.keys(step.reads));
      for(const [key,value] of Object.entries(old.reads||{}))if(valid.has(key))step.reads[key]=value;
      noteFacts(step);return step;
    });
    for(const id of fresh.sequence)if(!present.has(id)&&!oldIds.has(id)){
      const step=structuredClone(incoming.get(id));next.sequence.push(id);next.steps.push(step);noteFacts(step);
    }
    const facts=new Set(next.externalInputs.map(f=>f.id));
    for(const fact of fresh.externalInputs)if(usedFacts.has(fact.id)&&!facts.has(fact.id))next.externalInputs.push(structuredClone(fact));
    next.sourceComposition=structuredClone(fresh.sourceComposition);return next;
  },
  sameCalculation(a,b) {
    if(!a?.workflowId||a.workflowId!==b?.workflowId||a.sourceComposition?.id!==b.sourceComposition?.id)return false;
    const shape=d=>{const {revision,createdAt,contentHash,sourceComposition,...body}=d;return body;};
    const sorted=v=>Array.isArray(v)?v.map(sorted):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,sorted(v[k])])):v;
    return JSON.stringify(sorted(shape(a)))===JSON.stringify(sorted(shape(b)));
  }
};
// Explain exact saved validation without changing its execution decision.
window.FrielWorkflowReadiness = {
  items(view, finalConfirmed = true) {
    const definition=view?.definition||{},steps=definition.steps||[],shown=view?.steps||[],items=[];
    const find=id=>steps.find(step=>step.occurrenceId===id),display=id=>shown.find(step=>step.occurrenceId===id)||find(id);
    const name=id=>display(id)?.name||'Contract',number=id=>(definition.sequence||[]).indexOf(id)+1;
    const unfinished=new Set(steps.filter(step=>step.kind==='placeholder').map(step=>step.occurrenceId));
    const design=id=>view?.stepDefinitions?.components?.[id]||{};
    const calculation=id=>design(id).operation?.kind==='calculation'||!!design(id).unresolvedRules?.length;

    for(const id of definition.sequence||[])if(unfinished.has(id))items.push({kind:'step',occurrenceId:id,number:number(id),title:name(id),message:calculation(id)?(design(id).unresolvedRules?.[0]||find(id).placeholder?.reason||'The calculation has not been drafted yet.'):design(id).operation?.kind==='input'?'Define the named input this step records.':'Define the input this step records, or create a function to calculate its result.',actionLabel:calculation(id)?'View calculation':design(id).operation?.kind==='input'?'Define input':'Review step'});
    for(const finding of view?.validation?.findings||[]){
      const id=finding.ownerId,consumer=find(id),code=finding.code||'';
      // Explain the service's finding at the consuming input. Never infer a
      // connection from matching names or from the planned business steps.
      if(consumer&&['REF-001','SEQUENCE-001','REQUIRED-001','TYPE-001'].includes(code)){
        const step=display(id),ports=step?.step?.rune?.inputs||step?.observation?.inputs||[];
        const title=n=>'Step '+number(n)+' “'+name(n)+'”';
        let explained=false;
        for(const port of ports){
          const ref=consumer.reads?.[port.id];
          let detail='';
          if(!ref&&code==='REQUIRED-001'&&consumer.itemInputId!==port.id)detail='has no source';
          else if(ref?.kind==='output'){
            const from=ref.occurrenceId,producer=display(from);
            const contract=producer?.step?.rune||producer?.observation||producer?.choice||producer?.placeholder;
            if(!producer)detail='refers to a step that is no longer present';
            else if(number(from)>=number(id))detail='needs a result from '+title(from)+' before that step can produce it';
            else if(contract?.output?.id){
              if(contract.output.id!==ref.outputPortId)detail='needs an output that '+title(from)+' does not produce';
              else if(ref.fieldPath?.length&&Array.isArray(contract.localTypes)){
                let field=contract.output;
                const types=new Map(contract.localTypes.map(t=>[t.id,t]));
                for(const part of ref.fieldPath){
                  let type=types.get(field.type);
                  const seen=new Set();
                  while(type?.kind==='typeAlias'&&!seen.has(type.id)){seen.add(type.id);type=types.get(type.type);}
                  field=type?.fields?.find(f=>f.id===part);
                  if(!field){detail='needs a field that '+title(from)+' does not return';break;}
                }
              }
            }
          }
          if(!detail)continue;
          items.push({kind:'connection',occurrenceId:id,inputId:port.id,producerId:ref?.occurrenceId,
            number:number(id),title:name(id),message:title(id)+' needs “'+port.name+'”. This input '+detail+'. Choose an available source or change the producing step.',actionLabel:'Review connection'});
          explained=true;
        }
        if(explained)continue;
      }
      if(unfinished.has(id)&&code==='PLACEHOLDER-TYPE-001')continue;
      if(code==='FINAL-001'){if(unfinished.has(definition.finalOutput?.occurrenceId)&&definition.finalOutput?.outputPortId&&find(definition.finalOutput.occurrenceId)?.placeholder?.output?.id===definition.finalOutput.outputPortId&&!(definition.finalOutput.fieldPath||[]).length)continue;if(!items.some(item=>item.kind==='final'))items.push({kind:'final',title:'Overall result',message:'Choose the result this contract should return.',actionLabel:'Choose result'});continue;}
      if(['SCOPE-001','UNIT-001'].includes(code)&&consumer){
        const key=code==='SCOPE-001'?'businessScope':'unit',expected=code==='SCOPE-001'?consumer.inputScopes:consumer.inputUnits;let explained=false;
        for(const [portId,source]of Object.entries(consumer.reads||{})){
          let actual='',sourceTitle='Supplied value';
          if(source.kind==='output'){const producer=find(source.occurrenceId);actual=producer?.[code==='SCOPE-001'?'outputScope':'outputUnit']||'';sourceTitle=name(source.occurrenceId);}
          else if(source.kind==='input'){const fact=(definition.externalInputs||[]).find(f=>f.id===source.inputId);actual=fact?.[key]||'';sourceTitle=fact?.name||sourceTitle;}
          else if(source.kind==='literal'){actual=source[key]||'';sourceTitle='Fixed value';}
          else continue;
          const wanted=expected?.[portId];if(!wanted||wanted===actual)continue;explained=true;
          // An unfinished producer has not declared its result yet. Its own row
          // is the useful next action; a second scope warning hides that cause.
          if(source.kind==='output'&&unfinished.has(source.occurrenceId))continue;
          const port=display(id)?.step?.rune?.inputs?.find(p=>p.id===portId),input=port?.name||'An input';
          items.push({kind:code==='SCOPE-001'?'meaning':'unit',occurrenceId:id,number:number(id),title:name(id),message:code==='SCOPE-001'?input+' expects “'+wanted+'”. '+sourceTitle+' is described as “'+(actual||'meaning not specified')+'”.':input+' needs '+wanted+'. '+sourceTitle+' uses '+(actual||'no stated unit')+'.',actionLabel:'Review connection'});
        }
        if(explained)continue;
      }
      const raw=String(finding.message||''),message=/[\[{]|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(raw)?'Review this step’s rule and its input connections.':raw||'Review this step before testing.';
      items.push({kind:'review',occurrenceId:consumer?id:undefined,number:consumer?number(id):0,title:consumer?name(id):'Contract',message,actionLabel:consumer?'Review step':'Open canvas'});
    }
    if(!finalConfirmed&&!items.some(item=>item.kind==='final'))items.push({kind:'final',title:'Overall result',message:'Confirm the result this contract should return.',actionLabel:'Choose result'});
    return items;
  }
};
window.FrielWorkflowUI = H => {
  'use strict';
  const $ = id => document.getElementById(id);
  const copy = value => structuredClone(value);
  const node = (tag, text = '', cls = '') => { const e = document.createElement(tag); e.textContent = text; e.className = cls; return e; };
  const uid = () => crypto.randomUUID();
  const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
  const sameJson=(a,b)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b));
  const api = (path, method = 'GET', body) => H.api(path, body === undefined ? undefined : H.json(method, body));
  const examplesJourney=window.FrielContractTests.create({api,tell:message=>H.tell(message)});
  let advancedExamples=false;let sharedInputGroups=[],savedVersionChanged=false;
  let finishReceipt=null;
  let recoveryPreview=null;
  let outputConfirmed=false,selectedExamples=[],exploringAssumed=false;
  let owner = '', active = false, data = null, legacy = null, pending = false, dirty = false, failure = '', serial = 0;
  let layout = null, layoutEpoch=0, layoutFailure = '', layoutSaving = false, layoutFlight = Promise.resolve(), values = {}, valuesStamp = '', tab = 'scenario';
  let run = null, runInputs = '', runHash = '', runPending = false, polling = false, history = [], nextHistoryCursor=null, testSession = 0;
  let uncertainRequest=null;
  let simulatedValues = {}, simulatedAbsent = {};
  let currentForm = null, example = false, uncertainRunId = '', exampleBusy = false, assumptions = [];
  let sequenceCheck=null;
  let profileRefreshNeeded=false,profileConflicts=[],restoring=false,restoreRequested=false,loadFlight=null,loadFailure='';
  let sessionFailure='', draftConflict=false, currentSaved=null, sessionTimer=null, autoRevision=-1;
  let scenarios=[], selectedScenario=null, scenarioName='', expectationEnabled=false, expectationPresent=true, expectationText='', expectationOrigin='user', expectationDescription='',expectationSuggestedBy='',expectationProposalId='',expectationConsidered=false;
  const routed=definition=>definition?.profileLock?.profile==='friel-composer-workflow/5';
  const nativeAware=definition=>routed(definition)||['friel-composer-workflow/3','friel-composer-workflow/4','friel-java-pilot-workflow/1'].includes(definition?.profileLock?.profile);
  const route = suffix => (nativeAware(data?.definition)?'/api/workbench/composer-workflows/':'/api/workbench/workflows/') + encodeURIComponent(owner) + (suffix || '');
  const button = (label, fn, cls = '') => { const b = node('button', label, cls); b.type = 'button'; b.addEventListener('click', () => Promise.resolve(fn()).catch(error)); return b; };
  function persistSession(){
    clearTimeout(sessionTimer);if(!owner||!data)return true;
    const saved={workflowId:owner,definition:data.definition,saved:data.saved,dirty,outputConfirmed,exploringAssumed,selectedExamples,values,simulatedValues,simulatedAbsent,scenarioName,selectedScenario,expectation:{enabled:expectationEnabled,present:expectationPresent,text:expectationText,origin:expectationOrigin,description:expectationDescription,suggestedBy:expectationSuggestedBy,proposalId:expectationProposalId,considered:expectationConsidered},uncertainRunId,uncertainRequest};
    try{sessionStorage.setItem('friel.workflow.draft.'+owner,JSON.stringify(saved));sessionFailure='';return true;}catch{sessionFailure='Save your draft before leaving. This tab could not keep a copy.';return false;}
  }
  function scheduleSession(){clearTimeout(sessionTimer);sessionTimer=setTimeout(persistSession,150);}
  function readSession(){try{return JSON.parse(sessionStorage.getItem('friel.workflow.draft.'+owner)||'null');}catch{return null;}}
  function restoreSession(saved){outputConfirmed=saved.outputConfirmed===true;exploringAssumed=!!saved.exploringAssumed;selectedExamples=Array.isArray(saved.selectedExamples)?copy(saved.selectedExamples):[];values=copy(saved.values||{});simulatedValues=copy(saved.simulatedValues||{});simulatedAbsent=copy(saved.simulatedAbsent||{});scenarioName=saved.scenarioName||'';selectedScenario=saved.selectedScenario||null;expectationEnabled=!!saved.expectation?.enabled;expectationPresent=saved.expectation?.present!==false;expectationText=saved.expectation?.text||'';expectationOrigin=saved.expectation?.origin||'user';expectationDescription=saved.expectation?.description||'';expectationSuggestedBy=saved.expectation?.suggestedBy||'';expectationProposalId=saved.expectation?.proposalId||'';expectationConsidered=saved.expectation?.considered===true;uncertainRunId=saved.uncertainRunId||'';uncertainRequest=saved.uncertainRequest||null;}
  async function retainBeforeNavigation(fn){capture();if(!persistSession())throw Error(sessionFailure);await layoutFlight;return fn();}
  document.addEventListener?.('click',event=>{if(owner&&data){capture();if(!persistSession()&&dirty){const target=event.target?.closest?.('button,a');if(target&&(target.tagName==='A'||/^(view-|new-composition|select-contract)/.test(target.id||''))){event.preventDefault();event.stopImmediatePropagation();H.tell(sessionFailure);}}}},true);
  window.addEventListener?.('beforeunload',event=>{if(owner&&data&&!persistSession()&&dirty){event.preventDefault();event.returnValue='';}});
  function error(e) { failure = e.message || String(e); H.tell(failure); if ($('workflow-test-page')) renderTest(); else H.render(); }
  function leave() { saveFlight=null;changeFlight=null;saveAttempt=null;saveIssue="";sequenceCheck=null;completeHistory=null;recoveryPreview=null;compilationFlights.clear();advancedExamples=false;examplesJourney?.leave();capture();persistSession();clearTimeout(sessionTimer);for(const d of document.querySelectorAll?.('.workflow-dialog')||[])d.close();serial++; testSession++; cardIndexCache=null; active = false; outputConfirmed=false;selectedExamples=[];exploringAssumed=false;data = null; legacy = null; owner = ''; pending = false; failure = ''; runPending = false; uncertainRunId = '';uncertainRequest=null; exampleBusy=false;assumptions=[];dirty=false;run=null;history=[];nextHistoryCursor=null;values={};currentForm=null;layout=null;layoutEpoch=0;layoutFailure='';profileRefreshNeeded=false;profileConflicts=[];restoring=false;restoreRequested=false;loadFlight=null;loadFailure='';simulatedValues={};simulatedAbsent={};example=false;autoRevision=-1;scenarios=[];selectedScenario=null;scenarioName='';expectationEnabled=false;expectationText='';expectationSuggestedBy='';expectationProposalId='';expectationConsidered=false; $('workflow-test-page')?.remove(); $('composer-run-dialog')?.setAttribute('aria-labelledby','composer-run-title');delete document.body.dataset.workflowTest; delete document.body.dataset.sequentialWorkflow;document.querySelector('.composer-save-summary')?.setAttribute('aria-label','Save status and messages'); }
  function sourceName(source, definition=data?.definition) {
    if (!source) return 'Choose where this value comes from';
    if(source.kind==='election')return 'Agreement election · '+(typeof source.value==='object'?JSON.stringify(source.value):source.value);if(source.kind==='election')return 'Agreement election · '+source.value;
    if(source.kind==='literal')return 'Fixed amount · '+source.value;
    if (source.kind === 'absent') return 'Explicitly absent';
    if (source.kind === 'input') return 'You supply this value · ' + ((definition?.externalInputs || []).find(p => p.id === source.inputId)?.name || source.inputId);
    const savedStep=definition?.steps?.find(s=>s.occurrenceId===source.occurrenceId),liveStep=data?.steps.find(s => s.occurrenceId === source.occurrenceId),s=JSON.stringify(savedStep?.function)===JSON.stringify(liveStep?.function)?liveStep:savedStep;let port=s?.step?.rune.output,fields=[];for(const id of source.fieldPath||[]){let type=s?.step?.rune.localTypes?.find(t=>t.id===port?.type);for(let n=0;n<8&&type?.kind==='typeAlias';n++)type=s?.step?.rune.localTypes?.find(t=>t.id===type.type);port=type?.fields?.find(f=>f.id===id);fields.push(port?.name||'Selected field');}
    return 'From '+(s?.name||'calculation '+String((definition?.sequence.indexOf(source.occurrenceId)??-1)+1))+' · ' + ((s?.function?.kind==='supplied-java'&&s.outputScope?s.outputScope:s?.step?.rune.output.name) || s?.name || 'Output') + (fields.length ? ' › '+fields.join(' › ') : '');
  }
  function sequenceSteps() { return (data?.definition.sequence || []).map(id => data.steps.find(s => s.occurrenceId === id)).filter(Boolean); }
  function definitionStep(id) { return data.definition.steps.find(s => s.occurrenceId === id); }
  function placeholderSteps(){return sequenceSteps().filter(s=>definitionStep(s.occurrenceId)?.kind==='placeholder');}
  function placeholderOf(step){return definitionStep(step.occurrenceId)?.placeholder||step.placeholder;}
  function outputOf(step){if(!step)return undefined;const port=placeholderOf(step)?.output||step.step?.rune.output,def=definitionStep(step.occurrenceId);return def?.function?.kind==='supplied-java'&&def.outputScope&&port?{...port,name:def.outputScope}:port;}
  function canRun(){return !!(finalResultConfirmed()&&(data?.validation?.ready||data?.validation?.readyToSimulate||data?.validation?.testable));}
  function completed(row){return ['COMPLETED','SIMULATED'].includes(row?.status);}
  function valueStamp(){return JSON.stringify({values,simulatedValues,simulatedAbsent});}
  function retainSimulationContracts(previous,next){const contracts=new Map((previous?.steps||[]).filter(s=>s.kind==='placeholder').map(s=>[s.occurrenceId,JSON.stringify([s.placeholder?.output?.id,s.placeholder?.output?.type,s.placeholder?.output?.min,s.placeholder?.output?.max,s.placeholder?.localTypes])]));const valid=new Set((next?.steps||[]).filter(s=>s.kind==='placeholder'&&contracts.get(s.occurrenceId)===JSON.stringify([s.placeholder?.output?.id,s.placeholder?.output?.type,s.placeholder?.output?.min,s.placeholder?.output?.max,s.placeholder?.localTypes])).map(s=>s.occurrenceId));simulatedValues=Object.fromEntries(Object.entries(simulatedValues).filter(([id])=>valid.has(id)));simulatedAbsent=Object.fromEntries(Object.entries(simulatedAbsent).filter(([id])=>valid.has(id)));}

  function statusLabel(status){return ({COMPLETED:'Completed',SIMULATED:'Simulated output',WAITING:'Waiting',RUNNING:'Running',FAILED:'Failed',SKIPPED:'Skipped',CANCELLED:'Cancelled'})[status]||status||'Waiting';}
  function typeName(port){const names={number:'Number',int:'Integer',integer:'Integer',boolean:'Yes / No',string:'Text',date:'Date',time:'Time',dateTime:'Date and time',zonedDateTime:'Date, time and zone'};return (names[port?.type]||port?.type||'Choose output type')+((port?.max??1)!==1?' · list':'');}
  function setupLabel(){return H.guide?.assessment().status.label||'Assessment not available';}
  function sourceSummary(source,port){if(source?.kind==='input'){const fact=(data.externalInputs||data.definition.externalInputs||[]).find(f=>f.id===source.inputId);return fact?.name===port?.name?'You supply this value':'You supply this value · '+(fact?.name||'Choose input');}return sourceName(source);}

  // Canvas cards describe the selected definition, never the last run or its values.
  // Index only published outputs in this workflow scope; child internals are not state entries.
  let cardIndexCache=null;
  function applicableRule(step, definitions) {
    const branch = step?.branch;
    if (!branch) return '';
    return definitions.get(branch.choiceId)?.choice?.alternatives?.find(rule => rule.id === branch.alternativeId)?.name || '';
  }
  function cardIndex(){
    if(cardIndexCache?.data===data&&cardIndexCache.definition===data?.definition)return cardIndexCache;
    const definition=data?.definition||{},steps=new Map((data?.steps||[]).map(step=>[step.occurrenceId,step])),definitions=new Map((definition.steps||[]).map(step=>[step.occurrenceId,step])),positions=new Map(),published=[],priorCounts=new Map();
    (definition.sequence || []).forEach((id, index) => {
      positions.set(id, index);
      priorCounts.set(id, published.length);
      const def = definitions.get(id), output = outputOf(steps.get(id) || def);
      if (!output?.name) return;
      const qualifier = def?.kind === 'placeholder' ? 'Available only after completion or an explicitly assumed result'
        : def?.branch ? 'Only if the applicable rule produces a result'
        : def?.kind === 'conditional' ? 'When the condition is met and an output is produced'
        : output.min === 0 && def?.kind !== 'forEach' ? 'If produced' : '';
      published.push({occurrenceId: id, index, step: String(index + 1).padStart(2, '0'), name: output.name, qualifier});
    });
    return cardIndexCache={data,definition,steps,definitions,positions,published,priorCounts,facts:new Map((data?.externalInputs||definition.externalInputs||[]).map(fact=>[fact.id,fact])),typeIndexes:new WeakMap()};
  }
  function cardTypes(locals){const cache=cardIndex().typeIndexes;let types=cache.get(locals);if(!types){types=new Map(locals.map(type=>[type.id,type]));cache.set(locals,types);}return types;}
  function valuePresentation(port,locals=[],unit='',sourceIdentity={}){
    return window.FrielValuePresentation.describe(port,locals,{unit,sourceIdentity});
  }
  function cardPort(port,locals=[],unit='',identity={}){
    return window.FrielValuePresentation.summary(valuePresentation(port||{name:'Output to specify'},locals,unit,identity));
  }
  function cardSource(source){
    const index=cardIndex();
    if(!source)return 'Choose where this value comes from';
    if(source.kind==='election')return 'Agreement election · '+source.value;
    if(source.kind==='literal')return 'Fixed amount · '+source.value;
    if(source.kind==='absent')return 'Explicitly absent';
    if(source.kind==='input'){const fact=index.facts.get(source.inputId);return fact?.name?'You supply this value · '+fact.name:'Scenario input unavailable';}
    if(source.kind!=='output')return 'Source to specify';
    const position=index.positions.get(source.occurrenceId);if(position===undefined)return 'Earlier output unavailable';
    const def=index.definitions.get(source.occurrenceId),producer=index.steps.get(source.occurrenceId),locals=producer?.step?.rune?.localTypes||[],types=cardTypes(locals),output=outputOf(producer);
    if(!output?.id||source.outputPortId!==output.id)return 'From '+(producer?.name||'calculation '+String(position+1))+' · Output unavailable';
    let port=output;const names=[];for(const fieldId of source.fieldPath||[]){let type=types.get(port?.type),seen=new Set();for(let n=0;n<16&&type?.kind==='typeAlias'&&!seen.has(type.id);n++){seen.add(type.id);type=types.get(type.type);}port=type?.fields?.find(field=>field.id===fieldId);names.push(port?.name||'Field unavailable');}
    return 'From '+(producer?.name||'calculation '+String(position+1))+' · '+(output?.name||'Output unavailable')+(names.length?' › '+names.join(' › '):'');
  }
  function cardCollectionName(source){const index=cardIndex();if(source?.kind==='input')return index.facts.get(source.inputId)?.name||'Collection to specify';if(source?.kind==='output')return cardSource(source).split(' · ').slice(1).join(' · ')||'Collection to specify';return 'Collection to specify';}
  function cardInputSource(source,name){return source?.kind==='input'&&cardIndex().facts.get(source.inputId)?.name===name?'You supply this value':cardSource(source);}
  function cardDefinition(step){
    const index=cardIndex(),def=index.definitions.get(step.occurrenceId)||step,selected=index.steps.get(step.occurrenceId)||step,placeholder=def.kind==='placeholder'?def.placeholder:null,rune=selected.step?.rune||{},out=outputOf(selected),inputs=[],behavior=[];
    if(placeholder){const spec=data.stepDefinitions?.components?.[step.occurrenceId];for(const input of spec?.inputContracts||[])inputs.push({name:input.name,source:input.sourceOccurrenceId?'Earlier step output':input.sourcing?.kind==='history'?'Contract history':'Source to bind later',optional:input.min===0});if(!spec)for(const name of placeholder.inputs||[])inputs.push({name,source:'',optional:false});}
    else {if(def.kind==='forEach')inputs.push({name:cardCollectionName(def.collection),source:cardSource(def.collection),sourceRef:def.collection,optional:false});for(const port of rune.inputs||[]){if(def.kind==='forEach'&&port.id===def.itemInputId)continue;inputs.push({name:port.name||'Unnamed input',...cardPort(port,rune.localTypes||[],def.inputUnits?.[port.id],{definitionHash:data.definition.contentHash,occurrenceId:step.occurrenceId,portId:port.id}),source:(data.businessInputs||[]).find(input=>input.occurrenceId===step.occurrenceId&&input.inputPortId===port.id&&input.source?.kind==='input')?.originLabel || cardInputSource(def.reads?.[port.id],port.name),sourceRef:def.reads?.[port.id],optional:port.min===0});}}
    if(def.kind==='choice'){
      const refs=new Map();
      for(const alternative of def.choice.alternatives)for(const test of alternative.when)
        refs.set(JSON.stringify(test.source),test.source);
      for(const reference of refs.values())inputs.push({name:sourceName(reference),source:cardSource(reference),sourceRef:reference,shape:'Deciding value'});
    }
    const rule = applicableRule(def, index.definitions);
    const applicability = rule ? 'Applicable rule · ' + rule : '';
    if(applicability)behavior.push(applicability);
    if(def.kind==='conditional')behavior.push('Runs when '+cardSource(def.condition).replace(/^You supply this value · /,'')+' is Yes');
    if(def.kind==='forEach')behavior.push('For each item in '+cardCollectionName(def.collection));
    if(def.kind==='aggregate')behavior.push('Combines the list using this calculation');
    if(def.childDefinition)behavior.push('Grouped calculations: '+(def.childDefinition.name||'Unnamed subcomposition')+' · version '+def.childDefinition.revision);
    if(def.kind==='forEach'&&Number.isInteger(def.maxItems))behavior.push('Maximum '+def.maxItems+' items');
    const count=index.priorCounts.get(step.occurrenceId)||0,output=cardPort(out,placeholder?.localTypes||rune.localTypes||[],def.outputUnit,{definitionHash:data.definition.contentHash,occurrenceId:step.occurrenceId,portId:out?.id});if(def.kind==='forEach')output.optional=false;else if(def.kind==='conditional')output.optional=true;
    return {observation:def.kind==='observation',inputs,output,badge:placeholder?'Step needs review':def.kind==='observation'?'Input defined':!def.childDefinition&&!def.function&&def.kind!=='choice'?'Choose a calculation':'',behavior,applicability,expectedInputs:!!placeholder,actionLabel:def.kind==='observation'?'View input':placeholder?'Review step':def.kind==='choice'?'View applicable rules':def.childDefinition?'Open grouped calculations':def.function?.kind==='supplied-java'?'View provided function':'Open function',history:(data.stepDefinitions?.components?.[step.occurrenceId]?.inputContracts||[]).filter(i=>i.sourcing?.kind==='history').map(i=>({name:i.name,eventType:i.sourcing.eventType})),stateEffects:data.stepDefinitions?.components?.[step.occurrenceId]?.stateEffects||[],state:{adds:output.name,allRetained:()=>index.published.slice(0,count).map(({occurrenceId,name,step:producer,qualifier})=>({name,step:producer,qualifier,used:Object.values(def.reads||{}).some(source=>source.kind==='output'&&source.occurrenceId===occurrenceId)})),retains:index.published.slice(Math.max(0,count-2),count).map(({name,step,qualifier})=>({name,step,qualifier})),retainedCount:count,qualifier:'Design preview · no values recorded',note:placeholder?'Available only after completion or an explicitly assumed result':def.kind==='conditional'?'Added when the condition is met and an output is produced':def.branch?'Added only if the applicable rule produces a result':output.optional?'Added only if an output is produced':!out?'Define the output before execution':''}};
  }
  function observationDetails(step){
    const spec=data.stepDefinitions?.components?.[step.occurrenceId],definition=definitionStep(step.occurrenceId),output=definition.observation?.output||{},metadata=cardDefinition(step);
    const name=output.name||step.name,isDate=output.type==='date',modalOwner=owner,modalSnapshot=fingerprint();
    dialog(name,(body,d)=>{
      d.classList.add('workflow-input-dialog');
      const icon=paths=>window.FrielWorkspaceShell.iconPaths(paths),heading=d.querySelector('h2'),head=node('div','','input-details-heading'),art=node('span','','input-details-art'),title=node('div','','input-details-title');
      art.append(icon(isDate?['M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z','M7 3v4M17 3v4M3 11h18M7 15h2M15 15h2M7 18h2']:['M5 4h14v16H5Z','M8 8h8M8 12h8M8 16h5']));
      d.insertBefore(head,heading);title.append(node('p','Input details','input-details-eyebrow'),heading);head.append(art,title);
      const dismiss=button('',()=>d.close(),'input-details-dismiss');dismiss.setAttribute('aria-label','Close input details');dismiss.title='Close';dismiss.append(icon(['m6 6 12 12M18 6 6 18']));head.append(dismiss);
      body.classList.add('input-details-body');body.append(node('span','Input defined','input-details-status'),node('p','Recorded for use by later steps.','input-details-description'));
      const presentation=valuePresentation(output,definition.observation?.localTypes||step.step?.rune?.localTypes||[],definition.outputUnit,{definitionHash:data.definition.contentHash,occurrenceId:step.occurrenceId,portId:output.id});
      const note=definition.scope?.inputDescriptions?.[definition.observation?.inputId]??definition.outputScope;
      if(note)body.append(node('p',note,'input-details-metadata'));
      if(definition.observation?.inputs?.length===1&&definition.reads?.[definition.observation.inputId]?.kind==='input'&&
        (definition.scope?.inputDescriptions||['Agreement','User','Authorised decision','External source'].includes((definition.outputScope||'').split(' · ')[0])))
       body.append(button('Edit observation',()=>{d.close();return FrielStepPicker.edit(modalOwner,step.occurrenceId)}));
      body.append(window.FrielValuePresentation.render(presentation,{heading:presentation.kind==='record'?'Values in this input':'Input structure'}));
      if(definition.outputUnit){const review=button(window.FrielValuePresentation.measure(definition.outputUnit)?.kind==='currency'?'Review currency basis':'Review units and meaning',async()=>{if(owner!==modalOwner||fingerprint()!==modalSnapshot)throw Error('The contract changed. Reopen this input before reviewing its units.');d.close();await meaningEditor(step);},'vp-more');body.append(review);}
      if(spec?.operation?.kind==='determination'&&spec.operation.authority)body.append(node('p','Responsible party · '+spec.operation.authority,'input-details-metadata'));
      for(const effect of spec?.stateEffects||[])body.append(node('p','Retained fact · '+effect.stateKey+' · '+effect.description+' · Confirmed by '+effect.eventType,'input-details-metadata'));
      const footer=node('div','','input-details-footer'),close=d.querySelector('.native-dialog-close');close.classList.add('primary');footer.append(close);d.append(footer);
    });
  }
  function functionDetails(step){
    const def=definitionStep(step.occurrenceId);if(!def||!step.function)return;
    const id=owner,before=fingerprint(),metadata=cardDefinition(step),rune=step.step?.rune||{},reference=step.function;
    const purpose=String(step.step?.purpose||legacy?.businessRule?.(step)||'').trim(),rule=String(legacy?.businessRule?.(step)||purpose).trim();
    const summary=purpose.length>300?purpose.slice(0,297).replace(/\s+\S*$/,'')+'…':purpose;
    dialog(step.name||step.step?.name||'Function',(body,d)=>{
      d.classList.add('workflow-input-dialog','workflow-function-dialog');
      const icon=paths=>window.FrielWorkspaceShell.iconPaths(paths),heading=d.querySelector('h2'),head=node('div','','input-details-heading'),art=node('span','','input-details-art'),title=node('div','','input-details-title');
      art.append(icon(['M6 3h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z','M8 7h8M8 11h1M12 11h1M16 11h1M8 15h1M12 15h1M16 15h1M8 18h1M12 18h1M16 18h1']));
      d.insertBefore(head,heading);title.append(node('p','Function details','input-details-eyebrow'),heading);head.append(art,title);
      const dismiss=button('',()=>d.close(),'input-details-dismiss');dismiss.setAttribute('aria-label','Close function details');dismiss.append(icon(['m6 6 12 12M18 6 6 18']));head.append(dismiss);
      body.classList.add('input-details-body');const status=node('div','','function-details-status');if(reference.kind==='authored-java')status.append(node('span','Authored Java','input-details-status'));status.append(node('span',step.approved?'Function reviewed':'Function drafted','input-details-status'),node('span',['definition','authored-java'].includes(reference.kind)?'Saved version '+reference.revision:'Draft','function-details-version'));body.append(status);
      const description=node('p',reference.kind==='authored-java'?'Opening saved business rule…':summary,'input-details-description');if(summary||reference.kind==='authored-java')body.append(description);
      const disclosure=(label,count)=>{const section=node('details','','function-details-disclosure'),heading=node('summary');heading.append(node('span',label),...(count===undefined?[]:[node('span',String(count),'function-details-count')]),icon(['m6 9 6 6 6-6']));section.append(heading);return section;};
      const uses=node('section','','function-details-uses'),usesTitle=node('h3','','function-details-section-title');usesTitle.append(node('span','What this calculation uses'),node('small',metadata.inputs.length+' inputs'));uses.append(usesTitle);
      for(const input of metadata.inputs){
        const port=(rune.inputs||[]).find(p=>p.id===input.presentation?.id||p.name===input.name),presentation=input.presentation||valuePresentation(port||{name:input.name},rune.localTypes||[]),section=node('details','','function-details-input-schema'),title=node('summary');title.append(node('span',input.name),node('small',presentation.format+(input.optional?' · Optional':'')));section.append(title);
        const source=input.sourceRef;let label=input.source||'';if(source?.kind==='output'){const position=cardIndex().positions.get(source.occurrenceId);if(position!==undefined)label='From step '+String(position+1).padStart(2,'0')+' · '+(cardIndex().steps.get(source.occurrenceId)?.name||'Earlier result');}
        if(label)section.append(node('p',label,'function-details-input-source'));
        section.addEventListener('toggle',()=>{if(!section.open||section.dataset.loaded)return;section.dataset.loaded='true';section.append(window.FrielValuePresentation.render(presentation));});uses.append(section);
      }
      if(!metadata.inputs.length)uses.append(node('p','No inputs are required.','function-details-note'));body.append(uses);
      const result=node('section','','function-details-result'),resultHeading=node('h3','','function-details-section-title');resultHeading.append(node('span','What it returns'));result.append(resultHeading);
      const resultPresentation=valuePresentation(rune.output||{name:metadata.output.name},rune.localTypes||[],def.outputUnit,{definitionHash:data.definition.contentHash,occurrenceId:step.occurrenceId,portId:rune.output?.id});result.append(node('p',metadata.output.name,'function-details-note'),window.FrielValuePresentation.render(resultPresentation));body.append(result);
      const rules=disclosure('How the calculation works');if(rule&&reference.kind!=='authored-java')rules.append(node('p',rule,'function-details-rule'));
      for(const behavior of metadata.behavior||[])rules.append(node('p',behavior,'function-details-rule'));
      if(rune.set&&legacy?.logic){const detail=node('details','','function-details-saved-logic');detail.append(node('summary','Saved calculation'),legacy.logic(step));rules.append(detail);}else if(!rule)rules.append(node('p','Open the function editor to inspect the complete calculation.','function-details-note'));
      body.append(rules);
      const footer=node('div','','input-details-footer'),close=d.querySelector('.native-dialog-close'),edit=button('Open function editor',async()=>{
        if(owner!==id||!active||fingerprint()!==before)throw Error('The contract changed. Close this summary and reopen the function before editing.');
        await retainBeforeNavigation(()=>legacy.open(step));d.close();
      },'function-details-editor');edit.prepend(icon(['m16 3 5 5M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 6Z']));close.classList.add('primary');footer.append(edit,close);d.append(footer);
    });
  }

  function inspectDefinitionState(body,step){
    const metadata=cardDefinition(step),index=cardIndex(),count=metadata.state.retainedCount;const design=data.stepDefinitions?.components?.[step.occurrenceId];for(const effect of design?.stateEffects||[])body.append(node('h4','Retained contract fact'),node('p',effect.stateKey+' · '+effect.description+' · Confirmed event '+effect.eventType));for(const input of design?.inputContracts||[])if(input.sourcing?.kind==='history')body.append(node('h4','Contract history read'),node('p',input.name+' · Last '+input.sourcing.eventType+' as of '+input.sourcing.asOfInput));body.append(node('h4','Expected information after this step'),node('p','Design preview · not a calculated result','shared-inspector-note'),node('h4','Adds'),node('p',metadata.state.adds));if(metadata.state.note)body.append(node('p',metadata.state.note,'workflow-muted'));
    body.append(node('h4','Retains'));if(!count){body.append(node('p','No earlier step outputs'));return;}
    const list=node('div','','workflow-definition-state-list');body.append(list);let shown=0;const more=button('Show more retained outputs',()=>appendPage());
    function appendPage(){const end=Math.min(count,shown+20);for(;shown<end;shown++){const item=index.published[shown],row=node('section','','shared-inspector-input');row.append(node('strong',item.name),node('p','Step '+item.step+(item.qualifier?' · '+item.qualifier:''),'workflow-muted'));list.append(row);}more.textContent='Show more retained outputs ('+shown+' of '+count+')';if(shown>=count)more.remove();}
    body.append(more);appendPage();
  }
  function inspectDefinitionRows(body,rows,renderRow,label){
    const list=node('div','','workflow-definition-detail-list');body.append(list);let shown=0;const more=button('Show more '+label,()=>appendPage());
    function appendPage(){const end=Math.min(rows.length,shown+20);for(;shown<end;shown++)list.append(renderRow(rows[shown]));more.textContent='Show more '+label+' ('+shown+' of '+rows.length+')';if(shown>=rows.length)more.remove();}
    body.append(more);appendPage();
  }
  function inspectDefinitionInputs(body,step){
    const metadata=cardDefinition(step);body.append(node('h4',metadata.expectedInputs?'Inputs (expected)':'Inputs'),node('p','This step can use supplied values and earlier results. See the values in Tests.','shared-inspector-note'));
    if(!metadata.inputs.length){body.append(node('p',metadata.expectedInputs?'Inputs to specify during implementation':'No declared inputs'));return;}
    inspectDefinitionRows(body,metadata.inputs,input=>{const row=node('section','','shared-inspector-input');row.append(node('strong',input.name+(input.optional?' · Optional':'')));if(input.source)row.append(node('p',input.source,'workflow-muted'));return row;},'inputs');
  }
  function inspectDefinitionOutput(body,step){
    const metadata=cardDefinition(step),index=cardIndex(),def=index.definitions.get(step.occurrenceId)||step,selected=index.steps.get(step.occurrenceId)||step,placeholder=def.kind==='placeholder'?def.placeholder:null,rune=selected.step?.rune||{},output=outputOf(selected),locals=placeholder?.localTypes||rune.localTypes||[],types=cardTypes(locals);let declared=types.get(output?.type),seen=new Set();
    for(let n=0;n<16&&declared?.kind==='typeAlias'&&!seen.has(declared.id);n++){seen.add(declared.id);declared=types.get(declared.type);}
    body.append(node('h4','Output'),node('p',metadata.output.name),node('p',metadata.output.shape+(metadata.output.optional?' · Optional':''),'workflow-muted'),node('p','Actual values appear in Tests.','shared-inspector-note'));
    const choice=declared?.kind==='choice',fields=declared?.kind==='record'?(declared.fields||[]):choice?(declared.alternatives||[]).map(field=>({...field,name:types.get(field.type)?.name||cardPort({type:field.type},locals).shape,min:1,max:1})):[];
    if(!fields.length)return;body.append(node('h4',choice?'Alternatives':'Fields'));inspectDefinitionRows(body,fields,field=>{const row=node('section','','shared-inspector-input'),shape=cardPort(field,locals);row.append(node('strong',field.name||'Unnamed field'),node('p',shape.shape+(shape.optional?' · Optional':''),'workflow-muted'));return row;},choice?'alternatives':'fields');
  }
  function openCardStep(step){if(definitionStep(step.occurrenceId)?.kind==='observation')return observationDetails(step);const def=definitionStep(step.occurrenceId);if(def?.kind==='choice')return choiceDetails(step);if(def?.kind==='placeholder')return reviewUnfinishedStep(step);if(def?.function?.kind==='supplied-java')return providedDetails(step);if(def?.childDefinition)return retainBeforeNavigation(()=>openChild(def.childDefinition));if(step.function?.kind==='authored-java'&&step.step?.rune)return functionDetails(step);return retainBeforeNavigation(()=>step.function?.kind==='supplied-java'?providedDetails(step):step.function?legacy.open(step):legacy.create(step));}
  function choiceDetails(step){
    const definition=definitionStep(step.occurrenceId),choices=data.validation?.choices?.find(row=>row.occurrenceId===step.occurrenceId);
    dialog(step.name,(body,d)=>{
      body.append(node('p','Returns '+definition.choice.output.name+' from the rule that applies.'));
      if(definition.choice.selection==='first-match')body.append(node('p','The first applicable rule takes precedence.'));
      for(const alternative of definition.choice.alternatives){
        const state=choices?.alternatives.find(row=>row.id===alternative.id);
        const section=node('details','','function-details-disclosure');
        section.append(node('summary',alternative.name+(state?.ready===false?' · Needs attention':'')));
        if(alternative.default)section.append(node('p','Applies when no other rule matches.'));
        for(const test of alternative.when){
          const source=sourceName(test.source);
          const term=test.kind==='equals'?' equals '+String(test.value):test.kind==='present'?' is supplied':' is absent';
          section.append(node('p',source+term));
        }
        if(alternative.question){
          section.append(node('p',alternative.question));
        }else if(alternative.noAction)section.append(node('p','No action is required.'));
        else section.append(node('p','Returns '+sourceName(alternative.result)+'.'));
        for(const member of sequenceSteps().filter(item=>item.branch?.choiceId===step.occurrenceId&&item.branch?.alternativeId===alternative.id)){
          const open=button(member.name,()=>{d.close();return openCardStep(member);});
          const approval=H.guide?.row(member.occurrenceId).canvasStatus;
          if(data.saved&&!dirty&&approval?.code==='CONTRACT_APPROVED'&&approval.definitionHash===data.definition.contentHash){
            open.classList.add('workflow-approved-branch');
            open.append(node('small','Part of approved contract'));
          }
          section.append(open);
        }
        for(const ref of alternative.sourceReferences||[])if(ref.quote){
          const wording=node('details');wording.append(node('summary',ref.clause||'Source wording'),node('blockquote',ref.quote));section.append(wording);
        }
        body.append(section);
      }
    });
  }
  function reviewUnfinishedStep(step){
    const original=definitionStep(step.occurrenceId);if(original?.kind!=='placeholder')return;
    const id=owner,snapshot=fingerprint();
    dialog('Review '+step.name,(body,d)=>{
      body.append(node('p',original.placeholder.description||'Review what this step should do.'));
      const note=data.stepDefinitions?.components?.[step.occurrenceId]||{},calculation=note.operation?.kind==='calculation'||!!note.unresolvedRules?.length;
      body.append(node('p',calculation?(note.unresolvedRules?.[0]||'This calculation has not been drafted yet. Finish the missing calculations to prepare it for testing.'):'Define the named input. Values are entered in test scenarios.','workflow-muted'));
      for(const source of note.sourceReferences||[]){const section=node('details');section.append(node('summary',(source.clause||'Source wording')+(source.label||source.blockId?' · '+(source.label||source.blockId):'')),node('p',source.quote||'Check the wording in the original agreement.'));body.append(section);}
      const go=fn=>{if(owner!==id||fingerprint()!==snapshot)throw Error('This step changed. Reopen it before continuing.');d.close();return fn();},actions=node('div','','shared-inspector-actions');
      if(data.definition.profileLock?.profile==='friel-composer-workflow/4'||routed(data.definition))actions.append(button('Define input',()=>go(()=>defineInput(step)),'primary'));
      actions.append(button('Create function',()=>go(()=>retainBeforeNavigation(()=>legacy.create(step)))));if(calculation){const type=node('details');type.append(node('summary','Change how this step is implemented'),actions);body.append(type);}else body.append(actions);
      const reuse=node('div','','fr-reuse');reuse.append(node('h4','Use an existing calculation'),button('Choose a saved function',()=>go(()=>chooseSavedFunction(step))),button('Choose a provided calculation',()=>go(()=>chooseProvided(step))));body.append(reuse);
    });
  }

  const compilationFlights=new Map();
  function prepareCompilation(){
    if(!data?.definition||!nativeAware(data.definition)||data.validation?.ready===false)return Promise.resolve();
    if(window.FrielDesktop?.compiler===false)return Promise.resolve();
    const definition=copy(data.definition),key=JSON.stringify(definition);
    if(!compilationFlights.has(key)){
      const job=api('/api/workbench/composer-workflows/'+encodeURIComponent(definition.workflowId)+'/compilation','POST',{definition}).then(result=>{if(result.status!=='READY')compilationFlights.delete(key);return result;}).catch(()=>{compilationFlights.delete(key);return null;});
      compilationFlights.set(key,job);window.FrielDesktop?.preparing(definition,job);
    }
    return compilationFlights.get(key);
  }
  function load(){
    if(restoring&&loadFlight)return loadFlight;
    if(pending||!owner)return Promise.resolve();try{sessionStorage.removeItem('friel.workflow.original.'+owner);}catch{}const id=owner;restoring=true;restoreRequested=true;loadFailure='';
    const job=loadImpl().catch(error=>{if(owner===id)loadFailure=error.message||'Friel could not restore these steps.';throw error;}).finally(()=>{if(loadFlight===job)restoring=false;});loadFlight=job;return job;
  }
  async function settle(){
    const id=owner;let requested=active||restoring||restoreRequested;try{requested=requested||sessionStorage.getItem('friel.workflow.active.'+id)==='true';}catch{}
    if(!requested)return null;
    if(changeFlight)await changeFlight;
    if(saveFlight)await saveFlight;
    if(restoring&&loadFlight)await loadFlight;else if(!data&&!loadFailure)await load();
    if(owner!==id)throw Error('The contract changed while its steps were loading.');
    if(loadFailure)throw Error('Friel could not restore these steps. Review them in Design Studio before generating code. '+loadFailure);
    if(!active||!data)throw Error('The selected steps are unavailable. Review them in Design Studio before generating code.');
    if(pending)throw Error('A contract change is still in progress. Try again in a moment.');
    return data;
  }
  async function loadImpl() {
    if (pending || !owner) return;
    const mine = ++serial, id = owner, originalGeometry = H.geometry?.(), opening = !active || !data; pending = true; failure = ''; H.render();
    try {
      let result;try{result=await api('/api/workbench/composer-workflows/'+encodeURIComponent(id));}catch(e){if(!/404|REF-001|NOT-FOUND/i.test(e.message||''))throw e;result=await api('/api/workbench/workflows/'+encodeURIComponent(id));}
      if (mine !== serial || owner !== id) return;
      if (!result.definition || !Array.isArray(result.steps) || !Array.isArray(result.definition.sequence)) throw Error('Friel could not load all the steps.');
      savedVersionChanged=false;const retained=readSession();currentSaved=result;data=result;outputConfirmed=!!result.saved||JSON.stringify(legacy?.subject?.instruction?.exports?.[0]?.source)===JSON.stringify(result.definition.finalOutput);dirty=false;draftConflict=false;active=true;run=null;values={};valuesStamp='';history=[];
      if(retained?.workflowId===id&&retained.definition){
        restoreSession(retained);
        if(retained.dirty){data={definition:copy(retained.definition),saved:retained.saved,steps:(retained.definition.sequence||[]).map(oid=>{const old=retained.definition.steps.find(step=>step.occurrenceId===oid),fresh=result.steps.find(step=>step.occurrenceId===oid);return JSON.stringify(old?.function)===JSON.stringify(fresh?.function)?{...fresh,...old}:old;}),externalInputs:copy(retained.definition.externalInputs||[]),validation:{ready:false,findings:[{message:'Restoring your draft…'}]}};dirty=true;
          if(!nativeAware(retained.definition)&&JSON.stringify(result.definition.profileLock)!==JSON.stringify(retained.definition.profileLock)){profileRefreshNeeded=true;failure='This retained draft uses an earlier execution setup. Your order, choices and test values are preserved. Refresh execution setup to continue.';data.validation={ready:false,readyToSimulate:false,findings:[{message:failure}]};}
          else{const restored=await api((nativeAware(retained.definition)?'/api/workbench/composer-workflows/':'/api/workbench/workflows/')+encodeURIComponent(owner)+'/validate','POST',{definition:retained.definition});if(mine!==serial||owner!==id)return;data=restored;dirty=true;draftConflict=nativeAware(result.definition)===nativeAware(retained.definition)&&Number(result.definition.revision)!==Number(retained.definition.revision);if(draftConflict&&result.saved&&preparationBasis(result.definition)===preparationBasis(retained.definition)){
            data=result;dirty=false;draftConflict=false;
          }
          if(draftConflict)failure='The saved contract changed. Your draft is still separate.';}}
        else{retainSimulationContracts(retained.definition,result.definition);const oldFacts=new Map((retained.definition.externalInputs||[]).map(f=>[f.id,JSON.stringify([f.contract,f.contractRef,f.localTypes])]));values=Object.fromEntries((result.externalInputs||result.definition.externalInputs||[]).filter(f=>oldFacts.get(f.id)===JSON.stringify([f.contract,f.contractRef,f.localTypes])&&Object.hasOwn(values,f.id)).map(f=>[f.id,values[f.id]]));}
      }
      sharedInputGroups=data.definition.steps.some(step=>step.kind==='observation')?await api('/api/workbench/testing-library/input-groups','POST',{definition:copy(data.definition)}).catch(()=>[]):[];if(mine!==serial||owner!==id)return;
      persistSession();
      if(dirty&&!draftConflict&&!profileRefreshNeeded&&nativeAware(data.definition)&&
         !window.FrielWorkflowReadiness.items(data).some(item=>item.kind==='connection')){
        try{await saveCurrent();}catch(e){if(mine===serial&&owner===id)failure=e.message;}
        if(mine!==serial||owner!==id)return;
      }
      prepareCompilation();
      const applicationNotice=sessionStorage.getItem('friel.workflow.application.notice.'+owner);if(applicationNotice){sessionStorage.removeItem('friel.workflow.application.notice.'+owner);H.tell(applicationNotice);}
      try { sessionStorage.setItem('friel.workflow.active.' + owner, 'true'); } catch {}
      // Saved workflow geometry is authoritative. A fresh workflow gets its own horizontal layout.
      layoutFailure='';try { layout = await api(route('/layout')); } catch { layout={revision:0,layout:{nodes:{},routes:{}}};layoutFailure='The saved canvas layout could not be loaded. Reload it before moving boxes.'; }
      if (mine !== serial || owner !== id) return;
      if(opening)requestAnimationFrame(()=>{if(owner===id&&active)legacy?.frame?.();});
    } finally { if (mine === serial && owner === id) { pending = false; H.render();H.revealStep?.(); } }
  }
  // The original composition can have blank steps that the saved workflow
  // has already filled. Never offer a new function while resolving that choice.
  function checkSequence(id) {
    const ticket={};
    sequenceCheck=ticket;
    const current=()=>owner===id&&sequenceCheck===ticket;
    const original='friel.workflow.original.'+id,selected='friel.workflow.active.'+id;
    async function resolveSavedStep(){
      const parameters=new URLSearchParams(location.search),same=parameters.get('composition')===id;
      if(same&&parameters.get('originalSetup')==='1'){
        sessionStorage.setItem(original,'true');sessionStorage.removeItem(selected);
      }else if(same&&parameters.get('calculationSequence')==='1'){
        sessionStorage.removeItem(original);sessionStorage.setItem(selected,'true');
      }
      if(sessionStorage.getItem(original)==='true')return;
      if(sessionStorage.getItem(selected)==='true'){
        // Finish the current canvas paint before load requests another render.
        await Promise.resolve();
        if(current())await load().catch(error);
        return;
      }
      const saved=await api('/api/workbench/composer-workflows/'+encodeURIComponent(id));
      if(!current()||active||restoreRequested||sessionStorage.getItem(original)==='true')return;
      if(saved.saved&&nativeAware(saved.definition)){
        sessionStorage.setItem(selected,'true');
        await load();
      }
    }
    resolveSavedStep().catch(e=>{
      if(current()&&!/404|REF-001|NOT-FOUND/i.test(e.message||''))H.tell('The saved calculation sequence could not be checked. Your saved versions are unchanged.');
    }).finally(()=>{
      if(!current())return;
      sequenceCheck=null;
      if(!active||!data)H.render();
    });
  }
  function decorate(options) {
    if (owner !== options.subject.packageId) {
      const id=options.subject.packageId; leave(); owner=id;checkSequence(id);
    }
    legacy = options;
    if(active&&data&&!data.saved&&!dirty&&!Object.keys(values).length&&!run&&!runPending&&!pending&&data.definition.sourceComposition?.revision!==options.subject.packageRevision&&autoRevision!==options.subject.packageRevision){autoRevision=options.subject.packageRevision;queueMicrotask(()=>load().catch(error));}
    const nav=$('step-list');if(nav){const byId=new Map([...nav.children].map(e=>[e.dataset.occurrence,e]));for(const id of active&&data?data.definition.sequence:options.order){const row=byId.get(id);if(row){if(active&&data)row.textContent=data.steps.find(s=>s.occurrenceId===id)?.name||row.textContent;nav.append(row);}}}
    const bar = $('shared-flow-review'); if (!bar) return;
    const actions = bar.querySelector('.implicit-flow-actions'); if (!actions) return;
    const existing = actions.querySelector('.workflow-mode-switch'); existing?.remove();
    let parentContext;try{parentContext=JSON.parse(sessionStorage.getItem('friel.workflow.parent.'+owner)||'null');}catch{}if(parentContext?.parentId){const back=button('Back to main contract',()=>location.assign('/?composition='+encodeURIComponent(parentContext.parentId)),'workflow-parent-return');if(!actions.querySelector('.workflow-parent-return'))actions.prepend(back);}
    const toggle = button(active||restoreRequested ? 'View original contract setup' : pending ? 'Preparing calculation sequence…' : 'Open calculation sequence', async () => {
      if (pending) return;
      if (active||restoreRequested) { capture();if(!persistSession())throw Error(sessionFailure);active = false;restoreRequested=false;loadFailure=''; try { sessionStorage.removeItem('friel.workflow.active.' + owner);sessionStorage.setItem('friel.workflow.original.'+owner,'true'); } catch {}const originalUrl=new URL(location.href);originalUrl.searchParams.delete('calculationSequence');originalUrl.searchParams.set('originalSetup','1');window.history.replaceState(history.state,'',originalUrl.pathname+originalUrl.search);H.render(); }
      else await load();
    }, 'workflow-mode-switch'); toggle.disabled = pending || options.locked; const more=actions.querySelector('.readable-more-menu');(more||actions).querySelector('.workflow-mode-explanation')?.remove();toggle.classList.add('quiet-action');toggle.hidden=true;bar.append(toggle);
    actions.querySelector('.workflow-advanced-tools')?.remove();
    if (active && data) {
      const shownName=data.definition.name||options.subject.composition.name;if($('composer-contract-name'))$('composer-contract-name').textContent=shownName;if($('select-contract'))$('select-contract').textContent=shownName;const activeUrl=new URL(location.href);if(activeUrl.searchParams.get('composition')===owner){activeUrl.searchParams.set('calculationSequence','1');activeUrl.searchParams.delete('originalSetup');window.history.replaceState(history.state,'',activeUrl.pathname+activeUrl.search);}
      document.body.dataset.sequentialWorkflow = 'true';document.querySelector('.composer-save-summary')?.setAttribute('aria-label','Messages');
      const draftBanner=$('composition-draft-status');if(draftBanner&&!draftBanner.classList.contains('creation-progress')&&draftBanner.getAttribute('aria-busy')!=='true'&&!draftBanner.classList.contains('is-failed')&&!draftBanner.classList.contains('is-paused'))draftBanner.hidden=true;const draftMenu=actions.querySelector('.readable-more-menu');if(options.draftAction&&draftMenu)draftMenu.append(button('Earlier drafting tools',()=>retainBeforeNavigation(options.draftAction)));
      const auto=nativeAware(data.definition)||!!data.saved;
      const caption=node('span',window.FrielWorkflowReadiness.items(data).some(item=>item.kind==='connection')?'Not saved':saveIssue?'Save failed':saveFlight?'Saving…':dirty?'Changes pending':data.saved?'Saved':'Draft','workflow-save-state');
      caption.setAttribute('role','status');
      const primary=actions.querySelector('.readable-flow-primary');
      actions.querySelectorAll('.workflow-save-state,.workflow-save,.fr-studio-status').forEach(item=>item.remove());
      if(auto&&!saveIssue)actions.insertBefore(caption,primary||null);
      if(auto&&data.saved&&!dirty&&!saveIssue&&!saveFlight&&nativeAware(data.definition)&&window.FrielRelease){
        const hash=data.definition.contentHash;
        const note=node('span','','fr-studio-status');caption.after(note);
        window.FrielRelease.watch(owner,()=>note.isConnected&&!dirty&&data?.definition.contentHash===hash,
          s=>{if(s.definitionHash===hash)note.textContent=window.FrielRelease.summary(s);},()=>{note.remove();});
      }
      if((!auto&&(dirty||!data.saved)&&(data.definition.sequence?.length||data.saved)||saveIssue)&&!draftConflict){
        const save=button(auto?'Retry save':'Save',saveWorkflow,'workflow-save');
        save.disabled=!!options.locked||pending||runPending||profileRefreshNeeded||!!saveFlight;
        actions.insertBefore(save,primary||null);
      }
      if(primary){primary.textContent='Tests';primary.classList.add('primary');}
      if((data.definition.sourceComposition?.revision||0)!==options.subject.packageRevision){const notice=node('p','Import the latest changes from Design Studio to include new steps and functions.','workflow-caption');notice.append(button('Import contract changes',importComposerChanges));bar.append(notice);}
      if(profileRefreshNeeded){bar.append(button('Refresh execution setup',refreshExecutionSetup));for(const text of profileConflicts)bar.append(node('p',text,'workflow-muted'));}
      if (failure||sessionFailure) bar.append(node('p', failure||sessionFailure, 'field-error'));if(draftConflict&&currentSaved)bar.append(button('Use latest saved · retain draft for recovery',()=>{sessionStorage.setItem('friel.workflow.recovery.'+owner,sessionStorage.getItem('friel.workflow.draft.'+owner));data=currentSaved;dirty=false;draftConflict=false;failure='';persistSession();H.render();}));let recovery;try{recovery=sessionStorage.getItem('friel.workflow.recovery.'+owner);}catch{}if(recovery)bar.append(button('Restore retained draft',async()=>{const saved=JSON.parse(recovery);restoreSession(saved);await validateDraft(saved.definition);}));
    } else {if($('composer-contract-name'))$('composer-contract-name').textContent=options.subject.composition.name;if($('select-contract'))$('select-contract').textContent=options.subject.composition.name;delete document.body.dataset.sequentialWorkflow;document.querySelector('.composer-save-summary')?.setAttribute('aria-label','Save status and messages');}
  }
  function options(base) {
    if (!active || !data || owner !== base.subject.packageId) return base;
    const bindings = [];
    for (const step of data.definition.steps) for (const [portId, source] of Object.entries(step.reads || {})) bindings.push({id: step.occurrenceId + '/' + portId, destination: {occurrenceId: step.occurrenceId, inputPortId: portId}, source});
    const stepIds = new Set(data.steps.map(step => step.occurrenceId));
    const subject = {...base.subject, steps: data.steps, contentHash: JSON.stringify(data.definition), instruction: {...base.subject.instruction, bindings, exports: data.definition.finalOutput ? [{source: data.definition.finalOutput}] : []}};
    const connections = new Map();
    for(const item of window.FrielWorkflowReadiness.items(data)){
      if(item.kind!=='connection')continue;
      if(!connections.has(item.occurrenceId))connections.set(item.occurrenceId,[]);
      connections.get(item.occurrenceId).push(item);
    }
    const planFor=step=>data.stepDefinitions?.components?.[step.occurrenceId]||base.planFor?.(step);
    const descriptionText=step=>{
      const placeholder=placeholderOf(step);
      if(placeholder)return placeholder.description||'';
      const manual=base.descriptionText?.(step)??'',version=planFor(step);
      if(version?.studioDescriptionBase===manual)return version.description||'';
      return manual;
    };
    return {...base, planFor, connections, editSource, subject, allSteps:data.steps, order: data.definition.sequence.filter(id => stepIds.has(id)), sequence: true, model: {proposals: [], unresolved: []}, chosen: new Set(), loading: pending,
      locked: base.locked || pending || runPending, applying: false, failure: failure || '', layoutSaving, layoutFailure, layoutEpoch, canvasLayout: layout,
      saveLayout, reloadLayout: async () => { layout = await api(route('/layout'));layoutFailure='';layoutEpoch++; H.render(); },
      openContractRune: nativeAware(data.definition)&&!base.readOnly?exportCurrent:undefined,
      readiness: {ready: canRun(), label: setupLabel()},reviewContext:reviewContext(),reviewedInputs:dirty?null:data.reviewedInputs,originalWording:dirty?null:data.originalWording,tryCalculation:step=>definitionStep(step.occurrenceId)?.childDefinition?executionEditor(step):definitionStep(step.occurrenceId)?.function?.kind==='supplied-java'?providedDetails(step):retainBeforeNavigation(()=>base.open(step)),saveOperation:saveWorkflow,chooseFinalResult,openRoutedStep:id=>openCardStep(data.steps.find(step=>step.occurrenceId===id)),retain:persistSession,
      add:()=>{const id=owner,before=fingerprint();return base.add(async()=>{
        if(owner!==id||!active||before!==fingerprint())return;
        await importComposerChanges();
      });},
      test: reviewOrTest, move: reorder, remove:removeTile, saveName:async(step,value)=>{if(pending||runPending)throw Error('Wait for Friel to save your changes.');const d=copy(data.definition),target=d.steps.find(s=>s.occurrenceId===step.occurrenceId);if(!target||target.name!==step.name)throw Error('The step changed.');target.name=value;await validateDraft(d);},saveDescription:async(step,value,expected)=>{if(pending||runPending)throw Error('Wait for Friel to save your changes.');const target=definitionStep(step.occurrenceId);if(target?.kind==='placeholder'){if(expected!==undefined&&(target.placeholder?.description||'')!==expected)throw Error('The description changed. Reopen it before editing.');const d=copy(data.definition);d.steps.find(s=>s.occurrenceId===step.occurrenceId).placeholder.description=value;await validateDraft(d);}else{
        if(expected!==undefined&&expected!==descriptionText(step))throw Error('The description changed. Reopen it before editing.');
        await base.saveDescription(step,value,base.descriptionText?.(step)??'');
      }},descriptionText, source: editSource, sourceLabel: sourceName,
      open: step => definitionStep(step.occurrenceId)?.function?.kind==='supplied-java'?providedDetails(step):definitionStep(step.occurrenceId)?.childDefinition ? executionEditor(step) : step.function?.kind==='authored-java'?functionDetails(step):retainBeforeNavigation(()=>base.open(step)), create: (step,direct=!step.function) => definitionStep(step.occurrenceId)?.childDefinition ? executionEditor(step) : retainBeforeNavigation(()=>base.create(step,direct)),
      output: async step => { const d = copy(data.definition); d.finalOutput = {kind: 'output', occurrenceId: step.occurrenceId, outputPortId: step.step.rune.output.id, fieldPath: []}; outputConfirmed=true;await validateDraft(d); },
      inspectBody, cardDefinition, openCardStep, businessRule:step=>placeholderOf(step)?.description||base.businessRule?.(step)||step.step?.purpose||'', narrative: null, capability: null, toggle: () => {}, apply: () => {},
      onDataSources: reviewOrTest, onCollected: reviewOrTest};
  }
  let exportOpening=false;
  async function exportCurrent(){
    if(!active||!nativeAware(data?.definition))return false;
    if(exportOpening)return true;
    const requested=owner;
    await settle();
    await ensureSaved();
    if(owner!==requested||exportOpening)return true;
    const selected=owner,snapshot=fingerprint(),version=data.definition.contentHash,epoch=serial,url=location.href,view=document.body.dataset.view;
    let left=false;const navigation=()=>{left=true;};const observer=new MutationObserver(()=>{if(document.body.dataset.view!==view)left=true;});observer.observe(document.body,{attributes:true,attributeFilter:['data-view']});
    window.addEventListener('popstate',navigation);window.addEventListener('pagehide',navigation);exportOpening=true;
    try{
      await H.settle();
      if(left||!active||owner!==selected||serial!==epoch||fingerprint()!==snapshot||location.href!==url||document.body.dataset.view!==view||pending||dirty||!data?.saved)return true;
      location.assign('/rune-workspace?draftCode=1&composition='+encodeURIComponent(selected)+'&definitionHash='+encodeURIComponent(version));
    }finally{observer.disconnect();window.removeEventListener('popstate',navigation);window.removeEventListener('pagehide',navigation);exportOpening=false;}
    return true;
  }
  async function renameCurrent(name){
    await settle();
    if(!active||!data||!currentSaved?.saved)return false;
    if(!name||name.length>120)throw Error('Choose a contract name of up to 120 characters.');
    if(name!==data.definition.name) {
      const next=copy(data.definition);
      next.name=name;
      await validateDraft(next);
      await ensureSaved();
      if(data.definition.name!==name)throw Error('The saved name changed. Reopen this contract and review the latest version.');
    }
    return true;
  }
  function renameOperation(){
    dialog('Rename contract',(body,d)=>{
      const label=node('label','','workflow-fact'),input=node('input');
      input.value=data.definition.name||'';
      input.maxLength=120;
      label.append(node('span','Contract name'),input);
      body.append(label,button('Rename',async()=>{
          const name=input.value.trim();
          if(!name)throw Error('Enter a contract name.');
          if(name!==data.definition.name){
            const next=copy(data.definition);
            next.name=name;
            await validateDraft(next);
          }
          d.close();
        },'primary'));
    });
  }
  function validFinalResult(){
    const source=data?.definition?.finalOutput;if(!source?.kind)return false;
    if(source.kind==='input')return !!(data.externalInputs||data.definition.externalInputs||[]).find(f=>f.id===source.inputId)?.contract?.type;
    if(source.kind!=='output')return false;const step=data.steps.find(s=>s.occurrenceId===source.occurrenceId);let port=outputOf(step||{});if(!port?.type||port.id!==source.outputPortId)return false;
    const locals=step?.step?.rune?.localTypes||placeholderOf(step||{})?.localTypes||[];for(const id of source.fieldPath||[]){let type=locals.find(t=>t.id===port.type);for(let n=0;n<16&&type?.kind==='typeAlias';n++)type=locals.find(t=>t.id===type.type);port=type?.fields?.find(f=>f.id===id);if(!port?.type)return false;}return true;
  }
  function finalResultConfirmed(){return !!(validFinalResult()&&(outputConfirmed||(data?.saved&&!dirty)));}
  function finalResultLabel(){if(!validFinalResult())return 'Needs defining';if(!finalResultConfirmed())return 'Needs your confirmation';return sourceName(data.definition.finalOutput);}
  function reviewContext(){return {ensureSaved,definition:data.definition,saved:!!data.saved&&!dirty,contextKind:nativeAware(data.definition)?'composer-workflow':'workflow',finalResultConfirmed:finalResultConfirmed()};}
  function guideContext(){return {...reviewContext(),currentDefinition:()=>data?.definition,adopt:(view,examples)=>adoptPrepared(view,examples,true)};}
  function preparationBasis(definition){const basis=copy(definition);for(const key of ['contentHash','revision','createdAt'])delete basis[key];return JSON.stringify(canonical(basis));}
  async function adoptPrepared(view,examples=[],confirmed=false){
    if(!view?.definition||view.definition.workflowId!==owner||!Array.isArray(view.definition.sequence)||!Array.isArray(view.steps))throw Error('The proposed changes belong to another operation. Your draft is preserved.');
    const old=data?.definition,oldFacts=new Map((old?.externalInputs||[]).map(f=>[f.id,JSON.stringify([f.contract,f.contractRef,f.localTypes])]));
    const kept=Object.fromEntries((view.externalInputs||view.definition.externalInputs||[]).filter(f=>oldFacts.get(f.id)===JSON.stringify([f.contract,f.contractRef,f.localTypes])&&Object.hasOwn(values,f.id)).map(f=>[f.id,values[f.id]]));
    retainSimulationContracts(old||{steps:[]},view.definition);data=view;dirty=true;values=kept;outputConfirmed=confirmed?validFinalResult():outputConfirmed;profileRefreshNeeded=false;profileConflicts=[];draftConflict=false;failure='';selectedExamples=copy(examples).map(e=>({...e,definitionBasis:preparationBasis(view.definition)}));run=null;runHash='';history=[];nextHistoryCursor=null;H.guide?.invalidate();persistSession();H.render();
    if(nativeAware(data.definition)){try{await saveCurrent();}finally{H.render();}}
  }
  async function refreshCreatedJob(job){
    if(!active||!data||!job?.workflowRevision)return undefined;
    if(Number(data.definition.revision)>=Number(job.workflowRevision))return true;
    if(dirty||pending||runPending||exampleBusy||uncertainRunId||document.body.dataset.view!=='composition')return false;
    await load();return Number(data?.definition?.revision)>=Number(job.workflowRevision);
  }
  async function reviewCreatedJob(job){
    if(!owner||!data||pending||runPending)return;
    if(data.saved&&!dirty&&Number(data.definition.revision)>=Number(job.workflowRevision))return;
    capture();if(!persistSession())throw Error(sessionFailure);
    const key='friel.workflow.draft.'+owner,previous=sessionStorage.getItem(key);if(previous)sessionStorage.setItem('friel.workflow.recovery.'+owner,previous);
    sessionStorage.removeItem(key);await load();H.tell('The saved first pass is open. Your earlier draft is retained for recovery.');
  }
  document.addEventListener?.('friel:plan-amendment',event=>{const detail=event.detail;if(!detail?.compositionId)return;
    (async()=>{if(owner!==detail.compositionId)return;if(!active)await load();if(owner!==detail.compositionId||!data)return;
      if(dirty||pending||runPending||data.definition.contentHash!==detail.baseDefinitionHash){H.tell('The contract changed. Review the current draft before applying this amendment.');return;}
      await adoptPrepared(detail.view,[],false);H.tell('The amended plan is saved. Review the updated steps.');
    })().catch(error);
  });
  function chooseFinalResult(onChosen){
    dialog('Choose the contract result',(body,d)=>{
      d.classList.add('result-picker');
      body.append(node('p','Select the value this contract should return.','workflow-muted'));
      let found=false;for(const step of sequenceSteps()){const port=outputOf(step);if(!port?.type)continue;found=true;body.append(button(step.name===port.name?port.name:step.name+' · '+port.name,async()=>{const next=copy(data.definition),selected={kind:'output',occurrenceId:step.occurrenceId,outputPortId:port.id,fieldPath:[]};const chosen=next.steps.find(x=>x.occurrenceId===step.occurrenceId);
      const wasAutomatic=chosen?.scope?.automaticResult;
      if(wasAutomatic)chosen.scope.automaticResult=false;
      if(!wasAutomatic&&sameJson(next.finalOutput,selected)){outputConfirmed=true;persistSession();d.close();if(typeof onChosen==='function')onChosen();else H.render();return;}next.finalOutput=selected;await validateDraft(next);outputConfirmed=true;persistSession();H.guide?.invalidate();d.close();if(typeof onChosen==='function')onChosen();else H.render();}));}
      if(!found)body.append(node('p','Define a step’s result before choosing the overall result.'));
    });
  }
  function replacementMeaningChoices(step,descriptor){
    const old=definitionStep(step.occurrenceId),names=new Map((step.step?.rune?.inputs||[]).map(p=>[p.id,p.name])),keys=[...new Set([...Object.keys(old?.inputScopes||{}),...Object.keys(old?.inputUnits||{})])],ports=descriptor.inputs||[];
    const hasOrphans=keys.some(id=>!ports.some(p=>p.id===id));if(!hasOrphans&&!old?.outputScope&&!old?.outputUnit)return Promise.resolve({inputScopes:copy(old?.inputScopes||{}),inputUnits:copy(old?.inputUnits||{}),outputScope:old?.outputScope||'',outputUnit:old?.outputUnit||''});
    return new Promise(resolve=>{let completed=false;const d=dialog('Review what the replacement values mean',(body)=>{
      body.append(node('p','Your earlier saved version retains its declarations. Decide how those meanings apply to this replacement before it is put in your draft.','workflow-muted'));const choices=[];
      for(const id of keys){const row=node('section','','shared-inspector-input');row.append(node('h3',names.get(id)||'A previously defined input'));if(old.inputScopes?.[id])row.append(node('p','Whose value or what it refers to: '+old.inputScopes[id]));if(old.inputUnits?.[id])row.append(node('p','Unit or currency: '+old.inputUnits[id]));const label=node('label','','workflow-fact'),select=node('select');label.append(node('span','Which replacement value has this meaning?'),select);const blank=node('option','Choose…');blank.value='';select.append(blank);for(const port of ports){const option=node('option',port.name);option.value=port.id;select.append(option);}const none=node('option','This meaning does not apply to the replacement');none.value='__not_applicable__';select.append(none);if(ports.some(p=>p.id===id))select.value=id;select.setAttribute('aria-label','Replacement value for '+(names.get(id)||'previous input'));row.append(label);body.append(row);choices.push({id,select});}
      const scopeLabel=node('label','','workflow-fact'),scope=node('input'),unitLabel=node('label','','workflow-fact'),unit=node('input');scope.value=old.outputScope||'';unit.value=old.outputUnit||'';scopeLabel.append(node('span','What the replacement result refers to'),scope);unitLabel.append(node('span','Result unit or currency'),unit);if(old.outputScope||old.outputUnit)body.append(node('p','Review the result meaning as well. Change these declarations if the replacement produces something different.'),scopeLabel,unitLabel);
      const status=node('p','','field-error');body.append(status,button('Use these reviewed meanings',()=>{try{const scopes={},units={};for(const row of choices){if(!row.select.value)throw Error('Choose how each previous meaning applies to the replacement.');if(row.select.value==='__not_applicable__')continue;for(const [from,to]of [[old.inputScopes||{},scopes],[old.inputUnits||{},units]])if(from[row.id]){if(to[row.select.value]&&to[row.select.value]!==from[row.id])throw Error('Different parties or units cannot be assigned to the same replacement value.');to[row.select.value]=from[row.id];}}completed=true;resolve({inputScopes:scopes,inputUnits:units,outputScope:scope.value.trim(),outputUnit:unit.value.trim()});d.close();}catch(e){status.textContent=e.message;}},'primary'));
    });d.addEventListener('close',()=>{if(!completed)resolve(null);});});
  }
  async function attachDescriptor(step,descriptor,snapshot){
    const id=owner;if(fingerprint()!==snapshot)throw Error('The operation changed. Reopen the function choices.');
    if(sameJson(definitionStep(step.occurrenceId)?.function,descriptor.reference)){H.tell('This exact function version is already selected.');return false;}const meanings=await replacementMeaningChoices(step,descriptor);if(!meanings)return false;if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed while you reviewed its meaning. Your newer work is retained.');
    const upgraded=nativeAware(data.definition)?data:await api('/api/workbench/composer-workflows/'+encodeURIComponent(id)+'/prepare','POST',{definition:copy(data.definition)});
    if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed while the draft was being prepared.');
    const next=copy(upgraded.definition),target=next.steps.find(s=>s.occurrenceId===step.occurrenceId);if(!target||target.childDefinition)throw Error('Open the grouped calculations before choosing an individual function.');
    const oldPort=outputOf(step),oldReads=copy(target.reads||{}),oldInputs=step.step?.rune?.inputs||[];target.function=copy(descriptor.reference);delete target.placeholder;if(target.kind==='placeholder')target.kind='function';target.reads={};if(Object.keys(meanings.inputScopes).length)target.inputScopes=meanings.inputScopes;else delete target.inputScopes;if(Object.keys(meanings.inputUnits).length)target.inputUnits=meanings.inputUnits;else delete target.inputUnits;if(meanings.outputScope)target.outputScope=meanings.outputScope;else delete target.outputScope;if(meanings.outputUnit)target.outputUnit=meanings.outputUnit;else delete target.outputUnit;
    for(const port of descriptor.inputs||[]){const old=oldInputs.find(p=>p.id===port.id);if(oldReads[port.id]&&old&&sameJson([old.name,old.type,old.min,old.max],[port.name,port.type,port.min,port.max])){target.reads[port.id]=oldReads[port.id];continue;}const fact={id:uid(),name:port.name+' · '+target.name,scope:target.occurrenceId,contract:copy(port),localTypes:copy(descriptor.localTypes||[]),contractRef:{function:copy(descriptor.reference),inputId:port.id}};if(target.inputScopes?.[port.id])fact.businessScope=target.inputScopes[port.id];if(target.inputUnits?.[port.id])fact.unit=target.inputUnits[port.id];next.externalInputs.push(fact);target.reads[port.id]={kind:'input',inputId:fact.id};}
    const retarget=source=>{if(source?.kind==='output'&&source.occurrenceId===target.occurrenceId&&source.outputPortId===oldPort?.id&&!(source.fieldPath||[]).length)source.outputPortId=descriptor.output.id;};
    for(const node of next.steps){Object.values(node.reads||{}).forEach(retarget);retarget(node.condition);retarget(node.collection);}retarget(next.finalOutput);
    const checked=await api('/api/workbench/composer-workflows/'+encodeURIComponent(id)+'/validate','POST',{definition:next});if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed. The proposed function has not overwritten it.');await adoptPrepared(checked,[],false);return true;
  }
  async function chooseSavedFunction(step){
    const id=owner,snapshot=fingerprint(),functions=await api('/api/functions');if(owner!==id||fingerprint()!==snapshot)return;
    dialog('Choose a saved function',(body,d)=>{
      body.append(node('p','Choose an exact saved version. This changes your working draft only; original saved functions and approvals are preserved.','workflow-muted'));
      const list=node('div');body.append(list);for(const fn of functions||[]){const section=node('section','','shared-inspector-input');section.append(node('h3',fn.name||'Saved function'));const versions=node('div');section.append(button('Show saved versions',async()=>{const rows=await api('/api/functions/'+encodeURIComponent(fn.id)+'/revisions');versions.replaceChildren();for(const ref of rows)versions.append(button('Version '+ref.revision+(ref.approved?' · review recorded':' · not approved'),async()=>{if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed. Reopen the saved function list.');const selected=await api('/api/functions/'+encodeURIComponent(fn.id)+'/revisions/'+encodeURIComponent(ref.revision));const r=selected.step?.rune;if(!r)throw Error('This saved function has no supported input and result definition.');if(await attachDescriptor(step,{name:selected.step.name,reference:selected.reference,inputs:r.inputs,output:r.output,localTypes:r.localTypes||[]},snapshot)){d.close();H.tell('Saved function selected in your working draft. Review its information sources.');}}));if(!rows.length)versions.append(node('p','No immutable saved version is available. Open this function in the authoring tools to prepare one.'));}),versions);list.append(section);}
      if(!functions?.length)body.append(node('p','No saved functions are available yet.'));
    });
  }
  async function chooseProvided(step){
    const id=owner,snapshot=fingerprint(),catalogue=await api('/api/workbench/provided-functions');if(owner!==id||fingerprint()!==snapshot)return;
    dialog('Choose a provided calculation',(body,d)=>{
      body.append(node('p','This changes your working draft only. Review its information sources and save explicitly when ready. The existing saved version and approvals stay unchanged.','workflow-muted'));
      for(const descriptor of catalogue.functions||[]){const row=node('section','','shared-inspector-input');row.append(node('h3',descriptor.name),node('p',descriptor.purpose||''),button('Use '+descriptor.name,async()=>{
        if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed. Reopen the provided calculation list.');
        if(await attachDescriptor(step,descriptor,snapshot)){d.close();H.tell('Provided calculation selected in your draft. Review where its values come from, then save when ready.');}
      },'primary'));body.append(row);}
      if(!catalogue.functions?.length)body.append(node('p','No provided calculations are available. Existing authoring tools remain available.'));
    });
  }
  async function providedDetails(step){
    const ref=definitionStep(step.occurrenceId)?.function||step.function;if(ref?.kind!=='supplied-java')return;
    const catalogue=await api('/api/workbench/provided-functions'),descriptor=(catalogue.functions||[]).find(item=>sameJson(item.reference,ref));if(!descriptor)throw Error('This exact provided function is unavailable. Its saved reference is preserved.');
    dialog('Provided function · '+descriptor.name,(body)=>{
      body.append(node('p',descriptor.purpose||''),node('p','You can try this calculation independently, even when the rest of the operation is unfinished. It does not need approval before testing.','workflow-muted'));
      const fields=new Map(),form=node('div','','workflow-control-form');for(const port of descriptor.inputs||[]){const label=node('label','','workflow-fact'),input=node('input');input.type='text';input.inputMode='decimal';const source=definitionStep(step.occurrenceId)?.reads?.[port.id];input.value=source?.kind==='literal'?source.value:source?.kind==='input'?values[source.inputId]||'':'';label.append(node('span',port.name),input);form.append(label);fields.set(port.id,input);}body.append(form);
      const expectedLabel=node('label','','workflow-fact'),expected=node('input');expected.type='text';expected.inputMode='decimal';expectedLabel.append(node('span','Expected result · optional for an exploratory example'),expected);body.append(expectedLabel);
      const modeLabel=node('label','','workflow-fact'),expectedMode=node('select');modeLabel.append(node('span','Expected outcome'),expectedMode);for(const [value,label]of [['value','Return an amount (leave blank to explore)'],['AMOUNT-001','Reject a negative amount'],['INCREMENT-001','Reject a zero or negative rounding amount']]){const option=node('option',label);option.value=value;expectedMode.append(option);}body.insertBefore(modeLabel,expectedLabel);expectedMode.addEventListener('change',()=>{expectedLabel.hidden=expectedMode.value!=='value';changed();});
      const status=node('div','','composer-provided-result'),review=node('section','','composer-provided-review');body.append(status,review);let test=null,busy=false;
      const changed=()=>{if(!test)return;status.querySelector('.composer-provided-stale')?.remove();status.prepend(node('p','Previous example · the values have changed. Try this example again to check the new values.','composer-provided-stale'));review.querySelectorAll('button').forEach(b=>b.disabled=true);};for(const input of fields.values())input.addEventListener('input',changed);expected.addEventListener('input',changed);
      const tryButton=button('Try this example',async()=>{if(busy)return;busy=true;tryButton.disabled=true;for(const input of fields.values())input.disabled=true;expected.disabled=true;expectedMode.disabled=true;status.replaceChildren(node('p','Calculating this example…'));review.replaceChildren();const inputs={};
        try{for(const [id,input]of fields){if(!input.value.trim())throw Error('Supply each value before trying the calculation.');inputs[id]=input.value.trim();}test=await api('/api/workbench/provided-functions/test','POST',{requestId:uid(),reference:copy(ref),inputs,...(expectedMode.value!=='value'?{expectation:{kind:'rejection',code:expectedMode.value,stage:'execution',origin:'user',description:'Expected rejection considered for this example.'}}:expected.value.trim()?{expectation:{present:true,actual:expected.value.trim(),origin:'user',description:'Expected result considered for this standalone provided-function example.'}}:{})});
          const rejected=test.outcome?.status==='REJECTED',complete=test.outcome?.status==='COMPLETED',messages={'AMOUNT-001':'Amount must be zero or positive. No result was calculated.','INCREMENT-001':'Rounding amount must be greater than zero. No result was calculated.'};status.replaceChildren(node('h3',rejected?'Input rejected':complete?'Actual result':'Calculation could not finish'),node(complete?'pre':'p',complete?display(test.outcome.actual):messages[test.outcome?.code]||'No result was calculated. Check the supplied values or inspect Technical details.'),node('p',test.comparison?.status==='MATCHES'?(rejected?'Matches the expected rejection':'Matches the expected result'):test.comparison?.status==='DIFFERENT'?'Different from the expected outcome':rejected?'No expected rejection was specified; this is not a passed check.':'Exploratory result · no expected outcome was specified.'));const technical=node('details');technical.append(node('summary','Technical details'),node('pre',JSON.stringify(test,null,2)));status.append(technical);
          const recorded=node('details');recorded.append(node('summary','Values used for this recorded example'),node('pre',JSON.stringify({inputs,expected:expectedMode.value!=='value'?{rejection:expectedMode.value}:expected.value.trim()||'No expected outcome supplied'},null,2)));status.append(recorded);
          const checks=node('label','','workflow-expectation-toggle'),checked=node('input');checked.type='checkbox';checks.append(checked,node('span','I have reviewed this function and considered the expected outcome'));const whoLabel=node('label','','workflow-fact'),who=node('input');whoLabel.append(node('span','Reviewer name'),who);const approve=button('Record review for this function',async()=>{if(!checked.checked||!who.value.trim())throw Error('Consider the function and enter your reviewer name before recording the review.');approve.disabled=true;try{await api('/api/workbench/provided-functions/approval','POST',{requestId:uid(),reference:copy(ref),runId:test.runId,reviewer:who.value.trim(),reviewedSource:true});H.guide?.invalidate();review.append(node('p','Review recorded for this exact provided-function version.'));H.render();}finally{approve.disabled=false;}});approve.disabled=test.comparison?.status!=='MATCHES'||test.outcome?.status!=='COMPLETED';review.append(checks,whoLabel,approve);
        }catch(e){status.append(node('p',e.message||String(e),'field-error'));}finally{busy=false;tryButton.disabled=false;for(const input of fields.values())input.disabled=false;expected.disabled=false;expectedMode.disabled=false;H.guide?.invalidate();}});
      body.append(tryButton);const details=node('details');details.append(node('summary','Inputs, result and exact version'),node('pre',JSON.stringify(descriptor,null,2)));body.append(details);
    });
  }
  async function saveLayout(next) {
    const id = owner, snapshot = copy(next);
    layoutFlight = layoutFlight.catch(() => {}).then(async () => {
      if (owner !== id || !active) return;
      layoutSaving = true; H.render();
      try { const response = await api(route('/layout'), 'PUT', {expectedLayoutRevision: layout?.revision || 0, layout: snapshot}); if (owner === id){layout = response;layoutFailure='';} }
      catch(e){if(owner===id)layoutFailure='The canvas move could not be confirmed. Reload the saved layout before moving more boxes.';throw e;}
      finally { if (owner === id) { layoutSaving = false; H.render(); } }
    });
    return layoutFlight;
  }
  // A test, navigation or export must see the same server revision as the editor.
  let changeFlight=null,saveFlight=null,saveAttempt=null,saveIssue='';
  function validateDraft(definition){
    if(changeFlight)return changeFlight;
    const task=validateChange(definition).finally(()=>{if(changeFlight===task)changeFlight=null;});
    changeFlight=task;
    return task;
  }
  async function validateChange(definition) {
    if (pending || runPending) return;
    const id = owner, mine = ++serial; pending = true; failure = '';
    try {
      const result = await api((nativeAware(definition)?'/api/workbench/composer-workflows/':'/api/workbench/workflows/')+encodeURIComponent(id)+'/validate', 'POST', {definition});
      if (owner !== id || mine !== serial) return;
      if (!result.definition || result.definition.workflowId !== data.definition.workflowId) throw Error('Friel could not verify the revised steps.');
      retainSimulationContracts(data.definition,result.definition);data = result; dirty = true;persistSession();
      const connection=window.FrielWorkflowReadiness.items(data).find(item=>item.kind==='connection');
      if(connection)return;
      // An original, unprepared workflow must pass through /prepare before its
      // first save. Tests invoke ensureSaved for that transition.
      if((nativeAware(data.definition)||currentSaved?.saved)&&!profileRefreshNeeded&&!draftConflict)await saveCurrent();
    } finally { if (owner === id && mine === serial) { pending = false;if(document.body.dataset.workflowTest==='true')renderTest();else H.render(); } }
  }
  function rebaseExecutionDraft(previous,fresh){
    const next=copy(previous),oldSteps=new Map(previous.steps.map(step=>[step.occurrenceId,step])),freshSteps=new Map(fresh.steps.map(step=>[step.occurrenceId,step])),conflicts=[];
    next.steps=fresh.steps.map(step=>{const old=oldSteps.get(step.occurrenceId);if(!old)return copy(step);if(old.function&&step.function&&JSON.stringify(old.function)!==JSON.stringify(step.function))conflicts.push(old.name+': the saved function changed; your retained function selection is kept.');
      if(step.kind==='placeholder'&&old.kind!=='placeholder')return copy(old);
      return {...copy(step),...copy(old),reads:{...copy(step.reads||{}),...copy(old.reads||{})}};
    });
    for(const old of previous.steps)if(!freshSteps.has(old.occurrenceId)){next.steps.push(copy(old));conflicts.push(old.name+': this step is no longer in the original composition; it remains in your retained workflow for review.');}
    const ids=new Set(next.steps.map(step=>step.occurrenceId));next.sequence=[...previous.sequence.filter(id=>ids.has(id)),...fresh.sequence.filter(id=>!previous.sequence.includes(id))];
    const facts=new Map([...fresh.externalInputs,...previous.externalInputs].map(fact=>[fact.id,copy(fact)]));next.externalInputs=[...facts.values()];next.profileLock=copy(fresh.profileLock);next.sourceComposition=copy(fresh.sourceComposition);if(!next.finalOutput?.occurrenceId)next.finalOutput=copy(fresh.finalOutput);
    return {definition:next,conflicts};
  }
  async function refreshExecutionSetup(){
    if(!profileRefreshNeeded||pending||runPending||!currentSaved)return;capture();if(!persistSession())throw Error(sessionFailure);sessionStorage.setItem('friel.workflow.recovery.'+owner,sessionStorage.getItem('friel.workflow.draft.'+owner));const next=rebaseExecutionDraft(data.definition,currentSaved.definition);profileConflicts=next.conflicts;
    await validateDraft(next.definition);if(JSON.stringify(data.definition.profileLock)===JSON.stringify(currentSaved.definition.profileLock)){profileRefreshNeeded=false;failure='';dirty=true;persistSession();H.tell('Execution setup refreshed in your draft. The previous draft is retained for recovery; no contract was saved or run.');H.render();}
  }
  async function importComposerChanges(){
    if(pending||runPending||!data)return;
    const id=owner,start=serial,before=fingerprint(),definition=copy(data.definition);
    const basisUrl='/api/workbench/composer-workflows/'+encodeURIComponent(id)+'/source-steps/'+encodeURIComponent(definition.sourceComposition.revision);
    const [fresh,basis]=await Promise.all([api(route('/preview')),api(basisUrl)]);
    if(owner!==id||start!==serial||!active||pending||runPending||before!==fingerprint())return;
    await validateDraft(window.FrielWorkflowEdits.merge(definition,fresh,basis));
  }
  async function refreshTest(){
    capture();if(dirty)await ensureSaved();
    const id=owner,before=new Map(scenarioFacts().map(f=>[f.id,JSON.stringify([f.contract,f.localTypes,f.contractRef])])),entered=copy(values),latest=await api(route());if(owner!==id)return;
    retainSimulationContracts(data.definition,latest.definition);data=latest;currentSaved=latest;savedVersionChanged=false;values=Object.fromEntries((data.externalInputs||data.definition.externalInputs||[]).filter(f=>before.get(f.id)===JSON.stringify([f.contract,f.localTypes,f.contractRef])&&Object.hasOwn(entered,f.id)).map(f=>[f.id,entered[f.id]]));const page=await api(route('/history?limit=50'));history=page.runs||[];nextHistoryCursor=page.nextCursor||null;failure='';examplesJourney?.clearFailure();renderTest();
  }
  function saveCurrent(){
    if(saveFlight)return saveFlight;
    const connection=window.FrielWorkflowReadiness.items(data).find(item=>item.kind==='connection');
    if(connection)throw Error(connection.message);
    if(draftConflict||profileRefreshNeeded||savedVersionChanged)throw Error('Review the newer contract version before continuing. Your draft is retained.');
    const id=owner,before=data,definition=copy(data.definition),key=JSON.stringify(definition);
    // A retry after a lost acknowledgement sends exactly the original request.
    if(saveAttempt?.key!==key)saveAttempt={key,requestId:uid()};
    const request={definition,expectedRevision:definition.revision||0,requestId:saveAttempt.requestId};
    saveIssue='';
    const task=api(route('/save'),'POST',request).then(saved=>{
      if(owner!==id||data!==before||key!==JSON.stringify(data.definition))throw Error('The contract changed while saving. Check the latest version.');
      if(!saved.saved||saved.definition?.workflowId!==id||
         !window.FrielWorkflowEdits.sameCalculation(definition,saved.definition))throw Error('The saved calculation differs. Review it before testing.');
      data=saved;currentSaved=saved;dirty=false;draftConflict=false;saveAttempt=null;failure='';
      persistSession();H.guide?.invalidate();
    }).catch(e=>{
      if(owner!==id||data!==before)throw e;
      saveIssue='Could not save the latest changes. '+e.message;
      failure=saveIssue;
      throw Error(saveIssue);
    }).finally(()=>{if(saveFlight===task)saveFlight=null;});
    saveFlight=task;
    return task;
  }
  async function ensureSaved(){
    const id=owner;
    if(changeFlight)await changeFlight;
    if(saveFlight)await saveFlight;
    if(id!==owner||!active||!data||pending||draftConflict||profileRefreshNeeded||savedVersionChanged)
      throw Error('Review the current contract in Design Studio before continuing.');
    if(!data.saved||dirty)await saveWorkflow();
    if(id!==owner||!data?.saved||dirty)throw Error('The latest changes could not be saved. Retry in Design Studio.');
    return reviewContext();
  }
  async function saveWorkflow() {
    if (!data || pending || runPending || legacy?.locked) return;
    const id = owner, mine = ++serial, before=fingerprint(); pending = true; failure = ''; H.render();
    try {
      if(!nativeAware(data.definition)&&(!data.saved||!data.validation?.ready&&!data.validation?.readyToSimulate||!finalResultConfirmed())){const prepared=await api('/api/workbench/composer-workflows/'+encodeURIComponent(id)+'/prepare','POST',{definition:copy(data.definition)});if(owner!==id||mine!==serial||fingerprint()!==before)return;data=prepared;dirty=true;}
      await saveCurrent();
      if(owner===id&&mine===serial)prepareCompilation();
    } finally { if (owner === id && mine === serial) { pending = false;if(document.body.dataset.workflowTest==='true')renderTest();else H.render(); } }
  }
  function removeTile(occurrenceId){
    const id=owner,before=fingerprint(),target=definitionStep(occurrenceId);if(!target)return;
    if(data.definition.steps.length<=1)return dialog('Keep at least one step',(body,d)=>{
      body.append(node('p','A contract needs at least one step. Add another step before removing this one.'));
      const actions=node('div','','native-dialog-actions');
      actions.append(button('Got it',()=>d.close()));body.append(actions);
    });
    dialog('Remove step?',(body,d)=>{d.querySelector('.native-dialog-close').remove();d.classList.add('step-removal');body.append(node('p','Remove '+target.name+' from this draft? The saved function and original contract stay in the Library. Later steps that use this result will need a new source.'));const actions=node('div','','native-dialog-actions');actions.append(button('Cancel',()=>d.close()),button('Remove step',async()=>{if(owner!==id||fingerprint()!==before||pending||runPending)throw Error('The steps changed. Review them before removing this step.');const next=copy(data.definition);next.steps=next.steps.filter(step=>step.occurrenceId!==occurrenceId);next.sequence=next.sequence.filter(value=>value!==occurrenceId);for(const step of next.steps){for(const [key,source]of Object.entries(step.reads||{}))if(source?.occurrenceId===occurrenceId)delete step.reads[key];for(const key of ['condition','collection'])if(step[key]?.occurrenceId===occurrenceId)step[key]={};}if(next.finalOutput?.occurrenceId===occurrenceId){next.finalOutput={};outputConfirmed=false;}await validateDraft(next);d.close();},'danger'));body.append(actions);});
  }
  async function reorder(id, offset) {
    const d = copy(data.definition), from = d.sequence.indexOf(id), to = from + offset;
    if (from < 0 || to < 0 || to >= d.sequence.length) return;
    d.sequence.splice(from, 1); d.sequence.splice(to, 0, id); await validateDraft(d);
  }
  function dialog(title, fill) {
    const d = node('dialog', '', 'editor-dialog workflow-dialog'), head = node('h2', title), body = node('div');
    head.id = 'workflow-dialog-' + uid(); d.setAttribute('aria-labelledby', head.id);
    const prior = document.activeElement; d.append(head, body, button('Close', () => d.close(), 'native-dialog-close'));
    d.addEventListener('close', () => { d.remove();if(prior?.isConnected)prior.focus();else ($(prior?.id)||$('workflow-test-title')||document.querySelector('.shared-inspector-close'))?.focus(); }); document.body.append(d); fill(body, d); FrielDialogs.open(d); return d;
  }
  function inspectBody(body, step, inspection) {
    if (!active || !data) return false;
    if (!step || inspection === 'connections' || inspection === 'inputs') {
      body.append(node('p','Select a step to see its inputs and rule. Open Tests to see results.','shared-inspector-note'),button(window.FrielLabels?.testAction || 'Tests',reviewOrTest,'primary'));return true;
    }
    if(inspection==='state'){inspectDefinitionState(body,step);return true;}
    if(inspection==='definition-inputs'){inspectDefinitionInputs(body,step);return true;}
    if(inspection==='definition-output'||inspection==='output'){inspectDefinitionOutput(body,step);return true;}
    const def=definitionStep(step.occurrenceId),before=data.definition.sequence.indexOf(step.occurrenceId),placeholder=def?.kind==='placeholder'?def.placeholder:null;
    const out=outputOf(step);
    body.append(node('p','Step '+String(before+1).padStart(2,'0')+(placeholder?' · Step needs review':def.kind==='observation'?' · Records an input':''),'shared-inspector-note'));
    
    body.append(node('h4','Needs'));
    if(placeholder){const inputs=placeholder.inputs||[];if(!inputs.length)body.append(node('p','Inputs will be specified during implementation.','workflow-muted'));for(const name of inputs)body.append(node('p',name));body.append(node('p','Define a named input for this step, or create a function to calculate its result. Enter input values in test scenarios.','workflow-muted'));}
    else for (const port of step.step?.rune.inputs || []) {
      const row=node('section','','shared-inspector-input');row.append(node('strong',port.name));
      row.append(node('p',def.kind==='forEach'&&port.id===def.itemInputId?'Each item in '+sourceName(def.collection):sourceSummary(def?.reads?.[port.id],port)));
      row.append(button('Change where this value comes from',()=>editSource(step,port)));body.append(row);
    }
    body.append(node('h4','Produces'),node('p',out?.name||'Output to specify'));
    body.append(node('small',placeholder?(out?.type?'Simulated output · '+typeName(out):'Choose the result type before exploring with an assumed value'):def.kind==='observation'?'Recorded when you run a test':'Calculated when you run a test','workflow-muted'));
    if(placeholder){if(placeholder.reason)body.append(node('p',placeholder.reason,'workflow-muted'));if(data.definition.profileLock?.profile==='friel-composer-workflow/4'||routed(data.definition))body.append(button('Define input',()=>defineInput(step),'primary'));body.append(button('Explore with an assumed result',()=>placeholderEditor(step)),button('Choose a provided calculation',()=>chooseProvided(step)),button('Choose a saved function',()=>chooseSavedFunction(step)));}
    if(out?.type)body.append(button('Use as final result',async()=>{const d=copy(data.definition);d.finalOutput={kind:'output',occurrenceId:step.occurrenceId,outputPortId:out.id,fieldPath:[]};outputConfirmed=true;await validateDraft(d);}));
    const actions=node('div','','shared-inspector-actions');
    if(!placeholder)actions.append(button('Tests',reviewOrTest));
    if(H.openLogicReview)actions.append(button('Review step logic',()=>{document.querySelector('.native-context[open]')?.close();return H.openLogicReview(step.occurrenceId);}));
    if(def.kind==='observation')actions.append(button('View input',()=>observationDetails(step),'primary'));else actions.append(button(placeholder?'Create function':def?.childDefinition?'Open child canvas':'Open function',()=>openCardStep(step),placeholder?'':'primary'));
    if(!placeholder)actions.append(button('Review units and meaning',()=>meaningEditor(step)));if(!placeholder&&def.kind!=='observation')actions.append(button('Choose a saved function',()=>chooseSavedFunction(step)),button('Choose a provided calculation',()=>chooseProvided(step)),button('Calculation behaviour',()=>executionEditor(step)));
    const earlier=button('Move earlier in sequence',()=>reorder(step.occurrenceId,-1)),later=button('Move later in sequence',()=>reorder(step.occurrenceId,1));earlier.disabled=before===0;later.disabled=before===data.definition.sequence.length-1;actions.append(earlier,later);body.append(actions);
    for(const item of window.FrielWorkflowReadiness.items(data).filter(item=>item.occurrenceId===step.occurrenceId&&item.kind!=='step'))body.append(node('p',item.message,'field-error'));
    return true;
  }
  function defineInput(step){
    const id=owner,snapshot=fingerprint(),original=copy(definitionStep(step.occurrenceId)),output=copy(outputOf(step)||{});
    if(data.definition.profileLock?.profile!=='friel-composer-workflow/4'&&!routed(data.definition)||original?.kind!=='placeholder')throw Error('Reopen the step’s current definition before changing it.');
    const spec=data.stepDefinitions?.components?.[step.occurrenceId],declared=spec?.outputContract||{},locals=copy(original.placeholder.localTypes||[]);
    const expected=key=>[...new Set((data.definition.steps||[]).flatMap(consumer=>Object.entries(consumer.reads||{}).filter(([,source])=>source.kind==='output'&&source.occurrenceId===step.occurrenceId).map(([port])=>consumer[key]?.[port]).filter(Boolean)))];
    const scopes=expected('inputScopes'),units=expected('inputUnits');
    dialog('Define input',(body,d)=>{
      let defining=false;d.addEventListener('cancel',event=>{if(defining)event.preventDefault();});
      body.append(node('p','Define the information this step will record. Enter its value later in Tests.','workflow-muted'));
      const form=node('div','','workflow-control-form'),name=node('input'),type=node('select'),unit=node('input');
      name.value=output.name||step.name;name.maxLength=120;name.required=true;name.addEventListener('input',()=>name.setCustomValidity(''));
      const choices=[['','Choose a type…'],['number','Number'],['int','Whole number'],['boolean','Yes / No'],['string','Text'],['date','Date'],['time','Time'],['dateTime','Date and time'],['zonedDateTime','Date, time and zone']];
      for(const local of locals)choices.push([local.id,local.name||'Defined type']);
      for(const [value,label]of choices){const option=node('option',label);option.value=value;type.append(option);}type.value=output.type||'';type.required=true;
      unit.value=original.outputUnit||declared.unit||(units.length===1?units[0]:'');unit.maxLength=120;
      for(const [label,input]of [['Input name',name],['Type',type],['Unit',unit]]){const field=node('label','','workflow-fact');field.append(node('span',label),input);form.append(field);}body.append(form);
      body.append(node('p','For example, a unit can be USD, Base Currency or days. Leave it blank where no unit applies.','workflow-muted'));
      if(output.min===0||(output.max??1)!==1)body.append(node('p',[(output.max??1)!==1?'A list of values':'',output.min===0?'May be absent':''].filter(Boolean).join(' · '),'workflow-muted'));
      const actions=node('div','','shared-inspector-actions');actions.append(button('Cancel',()=>d.close()),button('Define input',async()=>{
        if(defining||pending||runPending)return;if(owner!==id||fingerprint()!==snapshot)throw Error('The contract changed. Reopen this step before making the change.');
        if(!name.value.trim()){name.setCustomValidity('Enter an input name.');name.reportValidity();return;}if(!type.value){type.reportValidity();return;}
        const definition=copy(data.definition),target=definition.steps.find(s=>s.occurrenceId===step.occurrenceId),inputName=name.value.trim(),scope=original.outputScope||declared.businessScope||(scopes.length===1?scopes[0]:inputName),currency=unit.value.trim();
        const result={...copy(output),id:output.id||uid(),name:inputName,type:type.value,min:output.min??1,max:output.max??1},port={...copy(result),id:uid()},factId=uid();
        const observation={localTypes:locals,inputs:[port],output:result,inputId:port.id};
        for(const key of Object.keys(target))delete target[key];Object.assign(target,{occurrenceId:original.occurrenceId,name:original.name,kind:'observation',reads:{[port.id]:{kind:'input',inputId:factId}},observation,outputScope:scope,outputUnit:currency,inputScopes:{[port.id]:scope},inputUnits:{[port.id]:currency}});
        definition.externalInputs.push({id:factId,name:inputName,scope:target.occurrenceId,contractRef:{kind:'framework'},contract:copy(port),localTypes:copy(locals),businessScope:scope,unit:currency});
        defining=true;const controls=[...d.querySelectorAll('button')];controls.forEach(b=>b.disabled=true);
        try{await validateDraft(definition);if(owner!==id||definitionStep(original.occurrenceId)?.observation?.inputId!==port.id)return;d.close();H.guide?.invalidate();H.render();H.tell('Input defined. Enter its value in Tests. Save the contract to keep the definition.');}finally{defining=false;controls.forEach(b=>b.disabled=false);}
      },'primary'));body.append(actions);
    });
  }
  function placeholderEditor(step){
    const original=copy(placeholderOf(step)||{});
    dialog('Simulated output · '+step.name,(body,d)=>{
      body.append(node('p','Define the output this step will eventually produce. A simulation uses an example value of this type; it does not implement the calculation.','workflow-muted'));
      const specification=node('div','','workflow-control-form'),descriptionLabel=node('label','','workflow-fact'),description=node('textarea');description.value=original.description||'';description.rows=3;description.maxLength=600;descriptionLabel.append(node('span','What this step does'),description);const inputsLabel=node('label','','workflow-fact'),inputs=node('textarea');inputs.value=(original.inputs||[]).join('\n');inputs.rows=3;inputsLabel.append(node('span','Expected inputs · one per line'),inputs);specification.append(descriptionLabel,inputsLabel);body.append(specification);
      const form=node('div','','workflow-control-form'),nameLabel=node('label','','workflow-fact'),name=node('input');name.value=original.output?.name||'';name.maxLength=120;nameLabel.append(node('span','Output name'),name);form.append(nameLabel);
      const typeLabel=node('label','','workflow-fact'),type=node('select');for(const [value,label]of [['','Choose a type…'],['number','Number'],['boolean','Yes / No'],['string','Text'],['date','Date'],['time','Time'],['dateTime','Date and time'],['zonedDateTime','Date, time and zone'],['int','Integer']]){const option=node('option',label);option.value=value;type.append(option);}type.value=original.output?.type||'';typeLabel.append(node('span','Output type'),type);form.append(typeLabel);
      const listLabel=node('label','','workflow-expectation-toggle'),list=node('input');list.type='checkbox';list.checked=(original.output?.max??1)!==1;listLabel.append(list,node('span','This output is a list of values'));form.append(listLabel);
      const maxLabel=node('label','','workflow-fact'),max=node('input');max.type='number';max.min='2';max.max='1000';max.value=String(list.checked?original.output.max:100);maxLabel.append(node('span','Maximum list size'),max);maxLabel.hidden=!list.checked;list.addEventListener('change',()=>maxLabel.hidden=!list.checked);form.append(maxLabel);
      const optionalLabel=node('label','','workflow-expectation-toggle'),optional=node('input');optional.type='checkbox';optional.checked=original.output?.min===0;optionalLabel.append(optional,node('span','This output may be absent'));form.append(optionalLabel);body.append(form);
      const status=node('p','','field-error');body.append(status,button('Apply output specification',async()=>{try{if(!name.value.trim()||!type.value)throw Error('Enter the output name and choose its type.');const next=copy(data.definition),target=next.steps.find(s=>s.occurrenceId===step.occurrenceId);target.kind='placeholder';target.placeholder={...original,description:description.value.trim(),inputs:inputs.value.split(/\n/).map(value=>value.trim()).filter(Boolean),output:{...original.output,id:original.output?.id||uid(),name:name.value.trim(),type:type.value,min:optional.checked?0:1,max:list.checked?Number(max.value):1},localTypes:original.localTypes||[]};if(next.finalOutput?.occurrenceId===step.occurrenceId)next.finalOutput.outputPortId=target.placeholder.output.id;await validateDraft(next);d.close();}catch(e){status.textContent=e.message;}},'primary'));
    });
  }
  async function meaningEditor(step){
    const openingOwner=owner,openingSnapshot=fingerprint();let original=copy(definitionStep(step.occurrenceId));const ports=step.step?.rune?.inputs||[],known=new Set(ports.map(p=>p.id)),oldKeys=[...new Set([...Object.keys(original.inputUnits||{}),...Object.keys(original.inputScopes||{})])];
    if(oldKeys.some(id=>!known.has(id))){const reviewed=await replacementMeaningChoices(step,{inputs:ports});if(!reviewed)return;if(owner!==openingOwner||fingerprint()!==openingSnapshot)throw Error('The operation changed while you reviewed its meaning. Reopen these details before applying.');const next=copy(data.definition),target=next.steps.find(s=>s.occurrenceId===step.occurrenceId);target.inputUnits=reviewed.inputUnits;target.inputScopes=reviewed.inputScopes;target.outputUnit=reviewed.outputUnit;target.outputScope=reviewed.outputScope;await validateDraft(next);if(owner!==openingOwner)return;original=copy(definitionStep(step.occurrenceId));}
    const id=owner,snapshot=fingerprint();
    dialog('Review units and meaning',(body,d)=>{
      body.append(node('p','These declarations describe the values. They do not convert an amount or currency. Earlier calculations and pinned child definitions are not changed by this panel.','workflow-muted'));
      const rows=[],field=(title,value)=>{const label=node('label','','workflow-fact'),input=node('input');input.value=value||'';label.append(node('span',title),input);return {label,input};};
      for(const port of ports){const section=node('section','','shared-inspector-input'),unit=field('Unit/currency',original.inputUnits?.[port.id]),scope=field('What this value represents',original.inputScopes?.[port.id]);section.append(node('h3',port.name),unit.label,scope.label);body.append(section);rows.push({port,unit:unit.input,scope:scope.input});}
      const result=node('section','','shared-inspector-input'),outUnit=field('Unit/currency',original.outputUnit),outScope=field('What this result represents',original.outputScope);result.append(node('h3',outputOf(step)?.name||'Result'),outUnit.label,outScope.label);body.append(result);
      const propagate=node('input'),propagateLabel=node('label','','workflow-expectation-toggle');propagate.type='checkbox';propagate.checked=false;propagateLabel.append(propagate,node('span','Also declare these meanings on supplied or fixed values that have no declaration yet'));body.append(propagateLabel,node('p','Existing conflicting declarations require the correct source or an explicit conversion. This does not relabel earlier outputs or override a child calculation.','workflow-muted'));
      if(original.function?.kind==='supplied-java'&&/^friel\.round-(up|down)-to-increment\//.test(original.function.moduleId)){const common=field('A single unit/currency for amount, rounding amount and result','');body.append(common.label,button('Fill these unit declarations for review',()=>{if(!common.input.value.trim()){status.textContent='Enter the unit or currency you intend all three values to use.';return;}status.textContent='';for(const row of rows)row.unit.value=common.input.value.trim();outUnit.input.value=common.input.value.trim();}));}
      const status=node('p','','field-error');body.append(status,button('Apply reviewed declarations',async()=>{try{if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed. Reopen its meaning details before applying.');const next=copy(data.definition),target=next.steps.find(s=>s.occurrenceId===step.occurrenceId),units={},scopes={};
        for(const row of rows){const unit=row.unit.value.trim(),scope=row.scope.value.trim();if(unit)units[row.port.id]=unit;if(scope)scopes[row.port.id]=scope;if(propagate.checked){const source=target.reads?.[row.port.id];let supplied;if(source?.kind==='input')supplied=next.externalInputs.find(f=>f.id===source.inputId);else if(source?.kind==='literal')supplied=source;if(supplied){for(const [key,value]of [['unit',unit],['businessScope',scope]]){if(!value)continue;if(supplied[key]&&supplied[key]!==value)throw Error(row.port.name+' already has a different '+(key==='unit'?'unit/currency':'meaning')+'. Choose the appropriate source or an explicit conversion.');supplied[key]=value;}}}}
        if(Object.keys(units).length)target.inputUnits=units;else delete target.inputUnits;if(Object.keys(scopes).length)target.inputScopes=scopes;else delete target.inputScopes;if(outUnit.input.value.trim())target.outputUnit=outUnit.input.value.trim();else delete target.outputUnit;if(outScope.input.value.trim())target.outputScope=outScope.input.value.trim();else delete target.outputScope;await validateDraft(next);d.close();
      }catch(e){status.textContent=e.message;}},'primary'));
    });
  }
  function editSource(step, port) {
    dialog('Where should '+port.name+' come from?',(body,d)=>{
      body.append(node('p','Choose an earlier result or a value you will supply. Check that it describes the intended thing and uses the right units.'));
      const existing=definitionStep(step.occurrenceId)?.reads?.[port.id],choices=availableSources(step),select=node('select'),blank=node('option','Choose information…');blank.value='';select.append(blank);
      if(port.min===0)choices.push({label:'Leave this optional value absent',source:{kind:'absent'}});
      choices.forEach((choice,index)=>{const option=node('option',choice.label);option.value=String(index);select.append(option);});select.setAttribute('aria-label','Where this information comes from');
      const at=choices.findIndex(choice=>sameJson(choice.source,existing));select.value=at<0?'':String(at);body.append(select);
      const fixedAllowed=nativeAware(data.definition)&&port.type==='number',useFixed=node('input'),fixedLabel=node('label','','workflow-expectation-toggle'),fixedFields=node('div','','workflow-control-form'),fixed=node('input'),unit=node('input'),scope=node('input');useFixed.type='checkbox';useFixed.checked=existing?.kind==='literal';fixedLabel.append(useFixed,node('span','Use a fixed amount'));fixed.type='text';fixed.inputMode='decimal';fixed.value=existing?.kind==='literal'?existing.value:'';unit.value=existing?.kind==='literal'?existing.unit||'':'';scope.value=existing?.kind==='literal'?existing.businessScope||'':'';
      const field=(title,input)=>{const label=node('label','','workflow-fact');label.append(node('span',title),input);return label;};fixedFields.append(field('Fixed amount',fixed));
      const declaredUnit=definitionStep(step.occurrenceId)?.inputUnits?.[port.id],declaredScope=definitionStep(step.occurrenceId)?.inputScopes?.[port.id];
      if(fixedAllowed){const meanings=node('details');meanings.append(node('summary','Optional unit/currency and meaning'));fixedFields.append(meanings);meanings.append(node('p','Confirm the meaning of this fixed amount explicitly. The application will not assume a currency or change a unit.','workflow-muted'));if(declaredUnit)meanings.append(node('p','This calculation expects the unit or currency '+declaredUnit+'.'));if(declaredScope)meanings.append(node('p','This calculation expects a value referring to '+declaredScope+'.'));meanings.append(field('Unit/currency of the fixed amount',unit),field('What this fixed amount represents',scope));}
      const updateFixed=()=>{fixedFields.hidden=!useFixed.checked;select.disabled=useFixed.checked;};useFixed.addEventListener('change',updateFixed);updateFixed();if(fixedAllowed)body.append(fixedLabel,fixedFields);
      body.append(button('Use this information',async()=>{let source;if(fixedAllowed&&useFixed.checked){if(!fixed.value.trim())throw Error('Enter the fixed amount.');source={kind:'literal',value:fixed.value.trim()};if(unit.value.trim())source.unit=unit.value.trim();if(scope.value.trim())source.businessScope=scope.value.trim();}else{const selected=select.value===''?null:choices[Number(select.value)];if(!selected)throw Error('Choose where this value comes from.');source=copy(selected.source);}const next=copy(data.definition);next.steps.find(s=>s.occurrenceId===step.occurrenceId).reads[port.id]=source;await validateDraft(next);d.close();},'primary'));
    });
  }
  function availableSources(step) {
    const choices = (data.externalInputs || data.definition.externalInputs || []).map(f => ({label: 'You supply · ' + f.name, source: {kind: 'input', inputId: f.id}, contract: factContract(f)}));
    for(const earlier of sequenceSteps().slice(0,data.definition.sequence.indexOf(step.occurrenceId))) {
      const out=outputOf(earlier);if(out&&out.type){const visit=(port,path,depth)=>{const source={kind:'output',occurrenceId:earlier.occurrenceId,outputPortId:out.id,fieldPath:path};choices.push({label:sourceName(source),source,contract:port});if(depth>=8||(port.max??1)!==1)return;let type=earlier.step.rune.localTypes?.find(t=>t.id===port.type);for(let i=0;i<8&&type?.kind==='typeAlias';i++)type=earlier.step.rune.localTypes?.find(t=>t.id===type.type);for(const field of type?.fields||[])visit(field,[...path,field.id],depth+1);};visit(out,[],0);}
    }
    return choices;
  }
  function sourcePicker(label, choices, selected) {
    const field=node('label','','workflow-fact'), select=node('select');field.append(node('span',label));
    const blank=node('option','Choose a source…');blank.value='';select.append(blank);
    choices.forEach((c,i)=>{const option=node('option',c.label);option.value=String(i);select.append(option);});
    const at=choices.findIndex(c=>JSON.stringify(c.source)===JSON.stringify(selected));select.value=at<0?'':String(at);field.append(select);
    return {field,value:()=>select.value===''?null:choices[Number(select.value)]?.source,select};
  }
  function executionEditor(step) {
    const openingOwner=owner,openingSnapshot=fingerprint(),original=copy(definitionStep(step.occurrenceId));
    dialog('Execution for '+step.name,(body,d)=>{
      if(original.childDefinition)body.append(node('p','This operation retains the exact grouped-calculation version shown here. Opening its child canvas shows the child’s current saved setup; it does not replace this pinned version.','workflow-muted'));const form=node('div','','workflow-control-form'),label=node('label','','workflow-fact'),kind=node('select');label.append(node('span','Calculation behaviour'));
      for(const [value,text] of [['function','Run function'],['conditional','Run when a condition is true'],['aggregate','Aggregate with this function'],['subcomposition','Run a saved subcomposition'],['forEach','Run a subcomposition for each item']]){const option=node('option',text);option.value=value;kind.append(option);}kind.value=original.kind||'function';label.append(kind);form.append(label);const config=node('div','','workflow-control-config');form.append(config);body.append(form);
      let child=original.childDefinition||null,condition=null,collection=null,item=null,limit=null,mappings=[],library=[],childSelection=0;
      const sources=availableSources(step);
      function renderConfig(){config.replaceChildren();mappings=[];condition=null;collection=null;item=null;limit=null;
        if(kind.value==='conditional'){const choices=sources.filter(c=>(c.contract.type||c.contract.typeId)==='boolean'&&(c.contract.max??1)===1);condition=sourcePicker('Run only when',choices,original.condition);config.append(condition.field,node('p','False skips this step and leaves its output absent. A later consumer must allow that absence.','workflow-muted'));}
        if(['forEach','subcomposition'].includes(kind.value)||child&&kind.value==='conditional'){
          const picker=node('label','','workflow-fact'),select=node('select');picker.append(node('span','Linked contract'));const first=node('option',child?.name||'Choose a contract with saved steps…');first.value='';select.append(first);
          for(const row of library.filter(r=>(r.packageId||r.id)!==owner)){const option=node('option',row.name||'Saved contract');option.value=row.packageId||row.id;select.append(option);}picker.append(select);config.append(picker);
          select.addEventListener('change',async()=>{if(!select.value)return;const selected=select.value,mine=++childSelection;try{let response;try{response=await api('/api/workbench/composer-workflows/'+encodeURIComponent(selected));}catch(e){if(!/404|REF-001|NOT-FOUND/i.test(e.message||''))throw e;response=await api('/api/workbench/workflows/'+encodeURIComponent(selected));}if(!response.saved||!response.validation?.ready)throw Error('Save a complete child calculation before using it here.');if(response.definition.workflowId===data.definition.workflowId)throw Error('A calculation sequence cannot contain itself.');if(nativeAware(data.definition)&&!nativeAware(response.definition))response=await api('/api/workbench/composer-workflows/'+encodeURIComponent(selected)+'/prepare','POST',{definition:response.definition});if(mine!==childSelection||!d.open)return;if(owner!==openingOwner||fingerprint()!==openingSnapshot)throw Error('The operation changed. Reopen grouped calculation settings before choosing a child.');child=copy(response.definition);renderConfig();}catch(e){if(mine===childSelection&&d.open)error(e);}});
          if(child){config.append(node('p','Pinned child · '+child.name+' · version '+child.revision,'workflow-muted'),button('Open child canvas',()=>openChild(child)));
            if(kind.value==='forEach'){
              collection=sourcePicker('Collection to process',sources.filter(c=>(c.contract.max??1)!==1),original.collection);config.append(collection.field);
              const itemField=node('label','','workflow-fact');item=node('select');itemField.append(node('span','Child fact supplied by each item'));for(const fact of child.externalInputs||[]){const option=node('option',fact.name);option.value=fact.id;item.append(option);}item.value=original.itemInputId||child.externalInputs[0]?.id||'';itemField.append(item);config.append(itemField);
              const maxField=node('label','','workflow-fact');limit=node('input');limit.type='number';limit.min='2';limit.max='100';limit.value=String(original.maxItems||20);maxField.append(node('span','Maximum items'),limit);config.append(maxField);item.addEventListener('change',renderMappings);
            }
            const mapBox=node('div','','workflow-control-mappings');config.append(mapBox);
            function renderMappings(){mapBox.replaceChildren();mappings=[];for(const fact of child.externalInputs||[]){if(kind.value==='forEach'&&fact.id===item?.value)continue;const p=sourcePicker(fact.name,sources,original.reads?.[fact.id]);mappings.push({id:fact.id,...p});mapBox.append(p.field);}}
            renderMappings();
          }
        }else if(kind.value==='aggregate')config.append(node('p','The selected native function must consume a collection and define the aggregation itself. This setting never invents summation, grouping or rounding rules.','workflow-muted'));
      }
      kind.addEventListener('change',()=>{if(['function','aggregate'].includes(kind.value))child=null;renderConfig();});renderConfig();
      api('/api/workbench/compositions').then(rows=>{if(!d.open)return;library=Array.isArray(rows)?rows:[];renderConfig();}).catch(()=>{});
      const status=node('p','','field-error');body.append(status,button('Apply execution settings',async()=>{
        try{if(owner!==openingOwner||fingerprint()!==openingSnapshot)throw Error('The operation changed. Reopen calculation settings before applying.');let next=copy(data.definition);if(child&&nativeAware(child)&&!nativeAware(next))next=(await api('/api/workbench/composer-workflows/'+encodeURIComponent(openingOwner)+'/prepare','POST',{definition:next})).definition;if(owner!==openingOwner||fingerprint()!==openingSnapshot)throw Error('The operation changed while the grouped draft was prepared. Your newer work is retained.');const target=next.steps.find(s=>s.occurrenceId===step.occurrenceId);target.kind=kind.value;
          if(condition){const value=condition.value();if(!value)throw Error('Choose a required boolean condition.');target.condition=value;}else delete target.condition;
          if(['forEach','subcomposition'].includes(kind.value)||child&&kind.value==='conditional'){
            if(!child)throw Error('Choose a saved contract to link.');target.childDefinition=copy(child);target.outputPortId=target.outputPortId||uid();delete target.function;target.reads={};
            for(const mapping of mappings){const value=mapping.value();if(!value)throw Error('Choose a source for '+mapping.field.querySelector('span').textContent+'.');target.reads[mapping.id]=value;}
            if(kind.value==='forEach'){if(!collection?.value())throw Error('Choose a collection source.');target.collection=collection.value();target.itemInputId=item.value;target.maxItems=Number(limit.value);}
            else{delete target.collection;delete target.itemInputId;delete target.maxItems;}
            if(next.finalOutput?.occurrenceId===target.occurrenceId)next.finalOutput={kind:'output',occurrenceId:target.occurrenceId,outputPortId:target.outputPortId,fieldPath:[]};
          }else{delete target.childDefinition;delete target.outputPortId;delete target.collection;delete target.itemInputId;delete target.maxItems;if(!target.function){const sourceStep=legacy.subject.steps.find(s=>s.occurrenceId===target.occurrenceId);if(!sourceStep?.function)throw Error('Choose an existing function in the original contract first.');target.function=copy(sourceStep.function);target.reads=copy(original.reads||{});}}
          await validateDraft(next);d.close();
        }catch(e){status.textContent=e.message;}
      },'primary'));
    });
  }
  async function openChild(child){
    const target=child.sourceComposition?.id||child.workflowId;
    if(dirty)await ensureSaved();
    if(!persistSession())throw Error(sessionFailure);await layoutFlight;await H.settle();try{sessionStorage.setItem('friel.workflow.active.'+target,'true');sessionStorage.setItem('friel.workflow.parent.'+target,JSON.stringify({parentId:owner}));}catch{}
    location.assign('/?composition='+encodeURIComponent(target));
  }
  function overview(body){body.append(node('p','Select a step to see its inputs and output. Open Tests to see the values and results for each step.','shared-inspector-note'),button(window.FrielLabels?.testAction || 'Tests',reviewOrTest,'primary'));}
  function display(value) { return value === undefined ? 'Absent' : typeof value === 'object' ? JSON.stringify(value, null, 2) : String(value); }
  function parseExactJson(text) {
    if(text.length>262144)throw Error('Use a value within 256 KiB.');let i=0;const space=()=>{while(/\s/.test(text[i]||'')&&i<text.length)i++;};
    const string=()=>{const start=i++;let escaped=false;while(i<text.length){const c=text[i++];if(!escaped&&c==='"')return JSON.parse(text.slice(start,i));if(!escaped&&c==='\\')escaped=true;else escaped=false;}throw Error('The JSON text is incomplete.');};
    const value=depth=>{if(depth>16)throw Error('Use at most 16 nested value levels.');space();const c=text[i];
      if(c==='"')return string();
      if(c==='{'){i++;const result={},keys=new Set();space();if(text[i]==='}'){i++;return result;}for(;;){space();if(text[i]!=='"')throw Error('A JSON field name is required.');const key=string();if(keys.has(key))throw Error('A JSON field is repeated: '+key);keys.add(key);space();if(text[i++]!==':')throw Error('A colon is required after the field name.');Object.defineProperty(result,key,{value:value(depth+1),enumerable:true,writable:true,configurable:true});space();const end=text[i++];if(end==='}')return result;if(end!==',')throw Error('A comma or closing brace is required.');}}
      if(c==='['){i++;const result=[];space();if(text[i]===']'){i++;return result;}for(;;){result.push(value(depth+1));if(result.length>1024)throw Error('Use at most 1024 collection items.');space();const end=text[i++];if(end===']')return result;if(end!==',')throw Error('A comma or closing bracket is required.');}}
      for(const [token,result]of [['true',true],['false',false],['null',null]])if(text.startsWith(token,i)){i+=token.length;return result;}
      const number=text.slice(i).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);if(number){i+=number[0].length;return number[0];}throw Error('Supply a valid typed JSON value.');
    };const result=value(0);space();if(i!==text.length)throw Error('Unexpected content after the JSON value.');return result;
  }
  function factContract(f) { return f.contract || f.port || {}; }
  function parseInput(f, text) {
    if (text === '') return undefined;
    const c = factContract(f), type = c.type || c.typeId;
    if ((c.max ?? 1) !== 1 || !['number', 'int', 'integer', 'boolean', 'string', 'date', 'dateTime', 'time', 'zonedDateTime'].includes(type)) return parseExactJson(text);
    if (type === 'boolean') {if(!['true','false'].includes(text))throw Error('Use true or false for '+f.name+'.');return text === 'true';}
    if (['number','int','integer'].includes(type)) { if (!/^-?\d+(\.\d+)?$/.test(text)) throw Error('Enter a decimal value for ' + f.name + '.'); return text; }
    return text;
  }
  function capture() {
    if (!currentForm) return;
    for (const input of currentForm.querySelectorAll('[data-workflow-input]')) values[input.dataset.workflowInput] = input.value;
    for(const input of currentForm.querySelectorAll('[data-workflow-simulated]'))simulatedValues[input.dataset.workflowSimulated]=input.value;
    scheduleSession();
  }
  function inputValues() { capture(); const result = {}; for (const f of scenarioFacts()) { const value = parseInput(f, values[f.id] || ''); if (value !== undefined) result[f.id] = value; } return result; }
  function fingerprint() { return JSON.stringify(data.definition); }
  function simulationRequest(){
    capture();const steps=placeholderSteps();if(!steps.length)return undefined;const outputs={};
    for(const step of steps){const port=outputOf(step);if(!port?.type)throw Error('Choose the output type for '+step.name+' in Design Studio before simulating.');if(simulatedAbsent[step.occurrenceId]){if(port.min!==0)throw Error(step.name+' requires a simulated output.');outputs[step.occurrenceId]={present:false};continue;}
      const actual=parseInput({name:port.name||step.name,contract:port},simulatedValues[step.occurrenceId]||'');if(actual===undefined)throw Error('Supply a simulated output for '+step.name+'.');outputs[step.occurrenceId]={present:true,actual};
    }return {outputs};
  }
  function restoreSimulation(value){simulatedValues={};simulatedAbsent={};for(const [id,result]of Object.entries(value?.outputs||{})){simulatedAbsent[id]=result.present===false;if(result.actual!==undefined)simulatedValues[id]=typeof result.actual==='object'?JSON.stringify(result.actual,null,2):String(result.actual);}}
  function inputControl(port,id,value,onChange,simulated=false){
    const type=port.type||port.typeId;let input;
    if(type==='boolean'&&(port.max??1)===1){input=node('select');for(const [v,l]of [['','Choose…'],['true','Yes'],['false','No']]){const o=node('option',l);o.value=v;input.append(o);}}
    else if((port.max??1)!==1||!['number','int','string','date','time','dateTime','zonedDateTime'].includes(type)){input=node('textarea');input.rows=3;input.placeholder=(port.max??1)!==1?'For example, [100, 200]':'Typed JSON value';}
    else {input=node('input');input.type=type==='date'?'date':'text';if(['number','int'].includes(type))input.inputMode='decimal';}
    input.value=value||'';input.disabled=runPending;input.required=(port.min??1)>0;if(simulated)input.dataset.workflowSimulated=id;else input.dataset.workflowInput=id;input.addEventListener('input',()=>{onChange(input.value);scheduleSession();});return input;
  }

  function brokenOutline(){
    const d=data?.definition;
    return !!(active&&data?.saved&&!dirty&&nativeAware(d)&&d.revision>1&&!d.finalOutput?.kind&&d.steps.length&&d.steps.every(s=>s.kind==='placeholder'&&!s.placeholder?.output?.type&&!Object.keys(s.reads||{}).length));
  }
  async function checkRecoverable(id,before) {
    if(!brokenOutline())return;
    const response=await api(route('/recover-steps'));
    if(owner===id&&data?.definition.contentHash===before&&response.available&&response.basisHash===before&&response.expectedRevision===data.definition.revision){
      recoveryPreview=response;if(document.body.dataset.workflowTest==='true')renderTest();
    }
  }
  async function restoreSteps(proposal) {
    if(pending||runPending||!brokenOutline()||data.definition.contentHash!==proposal.basisHash||owner!==proposal.definition.workflowId)
      throw Error('The contract changed. Reopen Tests to check the latest version.');
    const id=owner,mine=++serial;pending=true;failure='';renderTest();
    try{
      const response=await api(route('/save'),'POST',{definition:proposal.definition,expectedRevision:proposal.expectedRevision,requestId:uid()});
      if(owner!==id||mine!==serial)return;
      if(!response.saved||response.definition?.workflowId!==id||!response.validation?.ready||response.definition.revision!==proposal.expectedRevision+1)
        throw Error('Reopen the canvas to check which version was saved.');
      data=response;currentSaved=response;dirty=false;outputConfirmed=true;draftConflict=false;recoveryPreview=null;run=null;runHash='';
      H.guide?.invalidate();persistSession();prepareCompilation();H.tell('Steps restored from version '+proposal.fromRevision+'. The contract is ready for a new test.');
    }finally{if(owner===id&&mine===serial){pending=false;if(document.body.dataset.workflowTest==='true')renderTest();else H.render();}}
  }
  async function reviewOrTest() {
    if(data?.saved && !dirty)return openTest({});
    return openTest();
  }
  async function openTest(reviewIntent) {
    if (!active || !data) return false;
    advancedExamples=false;
    const id=owner;
    await H.settle();
    if(owner!==id)return false;
    if(!changeFlight&&!saveFlight&&!draftConflict&&!data.definition.sequence?.length){
      H.tell('Add a step in Design Studio before running a test.');
      return false;
    }
    if(nativeAware(data.definition)||!data.saved||dirty)await ensureSaved();
    if(owner!==id)return false;
    failure = ''; H.showView('run'); document.body.dataset.workflowTest = 'true';$('composer-run-dialog')?.setAttribute('aria-labelledby','workflow-test-title');
    void checkRecoverable(id,data.definition.contentHash).catch(e=>{if(owner===id)error(e);});
    renderTest();
    if(reviewIntent)await examplesJourney?.enterReview?.(reviewIntent);
    ($('contract-tests-title')||$('workflow-test-title'))?.focus({preventScroll: true});
    try { const [found,savedScenarios] = await Promise.all([api(route('/history?limit=50')),api(route('/scenarios'))]); if (owner === id && document.body.dataset.workflowTest === 'true') { history = found.runs || [];nextHistoryCursor=found.nextCursor||null;scenarios=Array.isArray(savedScenarios)?savedScenarios:[]; renderTest(); } } catch (e) { if (owner === id) error(e); }
    return true;
  }
  function renderTest() {
    if (!active || !data || document.body.dataset.view !== 'run') return;
    if(examplesJourney&&!advancedExamples){renderExamplesJourney();return;}
    capture(); let page = $('workflow-test-page'); if (!page) { page = node('section', '', 'workflow-test-page'); page.id = 'workflow-test-page'; $('composer-run-dialog').append(page); }
    page.replaceChildren(); currentForm = null;
    const header = node('div', '', 'workflow-test-heading'), title = node('div'); title.append(node('p', data.definition.name || legacy.subject.composition.name, 'eyebrow'));
    const h = node('h1', 'Tests'); h.id = 'workflow-test-title'; h.tabIndex = -1; title.append(h, node('p', data.saved && !dirty ? 'Contract version ' + data.definition.revision : 'Draft · Friel records the version you test', 'workflow-version'));
    const actions = node('div', '', 'workflow-test-actions'); actions.append(button(window.FrielLabels?.compose||'Logic', () => { document.body.dataset.workflowTest = ''; H.back(); }), button('Refresh setup', refreshTest));
    const execute = button(runPending ? 'Running…' : placeholderSteps().length?'▷ Explore with assumed results':'▷ Try this example', executeTest, 'primary'); execute.disabled = pending || runPending || exampleBusy || !!uncertainRunId || !canRun(); actions.append(execute);if(runPending&&run?.runId)actions.append(button('Cancel test',async()=>{const response=await api(route('/runs/'+run.runId+'/cancel'),'POST',{});if(response.runId!==run.runId)throw Error('Cancellation response did not match this test.');run=response;if(typeof onProgress==='function')onProgress(response);else renderTest();})); header.append(title, actions); page.append(header);if(advancedExamples&&examplesJourney)page.append(button('Back to examples',()=>{advancedExamples=false;renderTest();}));
    if (failure) page.append(node('p', failure, 'field-error'));
    if(uncertainRunId&&uncertainRequest)page.append(button('Retry the same submitted request',retrySubmitted));
    if(uncertainRunId)page.append(button('Check submitted test status',async()=>{const record=await api(route('/runs/'+uncertainRunId));if(record.runId!==uncertainRunId)throw Error('Recorded test identity differs.');run=record;if(!['QUEUED','RUNNING'].includes(record.status)){uncertainRunId='';uncertainRequest=null;persistSession();}tab='results';renderTest();}));
    const readiness = node('p', canRun()?(placeholderSteps().length?'This exploration uses assumed results. It does not check unfinished calculations.':'The calculation can run. Testing and review status are recorded separately.'):'Some preparation is needed before the complete operation can run. You can still open completed calculations to try them individually.', 'workflow-test-readiness'); readiness.setAttribute('role', 'status'); page.append(readiness);const guided=H.guide?.update(options(legacy));if(guided)H.guide.testPanel(page,guided);
    const nav = node('div', '', 'workflow-tabs'); nav.setAttribute('role','tablist');
    for (const [key, label] of [['scenario','Example'],['inputs','Values'],['results','Results'],['history','Previous tests']]) { const b = button(label, () => { capture(); tab = key; renderTest(); }); b.id = 'workflow-tab-' + key; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(tab === key)); b.setAttribute('aria-controls','workflow-tab-panel'); nav.append(b); }
    nav.addEventListener('keydown', e => { const buttons = [...nav.querySelectorAll('button')], at = buttons.indexOf(document.activeElement); if (['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) { e.preventDefault(); const to = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length; buttons[to].click(); document.getElementById(buttons[to].id)?.focus(); } }); page.append(nav);
    const panel = node('section', '', 'workflow-tab-panel'); panel.id = 'workflow-tab-panel'; panel.setAttribute('role','tabpanel'); panel.setAttribute('aria-labelledby','workflow-tab-' + tab); page.append(panel);
    if (tab === 'scenario') renderScenario(panel); else if (tab === 'inputs') renderInputs(panel); else if (tab === 'results') renderResults(panel); else renderHistory(panel);
  }
  let completeHistory=null;
  async function recordedScenario(reference){
    const selected=owner;
    if(!completeHistory)completeHistory=(async()=>{
      const first=await api(route('/history?limit=50'));if(owner!==selected)throw Error('Contract changed while reading history.');const rows=[...(first.runs||[])];let cursor=first.nextCursor;const seen=new Set();
      while(cursor){if(seen.has(cursor))throw Error('Repeated test-history page.');seen.add(cursor);
        const page=await api(route('/history?limit=50&cursor='+encodeURIComponent(cursor)));if(owner!==selected)throw Error('Contract changed while reading history.');rows.push(...(page.runs||[]));cursor=page.nextCursor;}
      return rows;
    })().catch(error=>{completeHistory=null;throw error;});
    const rows=await completeHistory;
    const match=rows.find(row=>row.scenario?.id===reference.id&&row.scenario.revision===reference.revision&&['COMPLETED','FAILED','REJECTED','CANCELLED','INTERRUPTED'].includes(row.status));
    return match?api(route('/runs/'+encodeURIComponent(match.runId))):null;
  }
  async function exactScenarioBase(example,testId){
    if(example.rerunRecorded&&example.testRevision){
      const recorded=await api(route('/scenarios/'+encodeURIComponent(testId)+'/revisions/'+example.testRevision));
      if(recorded.contentHash!==example.testContentHash)throw Error('The recorded scenario identity differs. Open its result again.');
      return recorded;
    }
    const known=scenarios.find(s=>s.scenarioId===testId);
    if(!known){if(example.testRevision>0)throw Error('This saved test is no longer listed. Refresh saved tests before continuing.');return null;}
    const prior=await api(route('/scenarios/'+encodeURIComponent(testId)));
    const expected=example.testRevision??known.revision;
    if(prior.revision!==expected||example.testContentHash&&prior.contentHash!==example.testContentHash)
      throw Error('A newer test version was saved. Your draft is retained. Open the latest saved test before creating another version.');
    return prior;
  }
  async function saveTestContract(){
    const from={revision:data.definition.revision,hash:data.definition.contentHash||fingerprint()};
    const selectedOwner=owner,selectedSnapshot=fingerprint();
    const latest=await api(route());if(owner!==selectedOwner||fingerprint()!==selectedSnapshot)throw Error('The operation changed before testing. Review the current version.');
    if(!data.saved||dirty||latest.definition.contentHash!==data.definition.contentHash){
      if(latest.definition.revision!==data.definition.revision){if(dirty){savedVersionChanged=true;throw Error('Another tab saved conflicting contract edits. Your test values are retained.');}data=latest;currentSaved=latest;savedVersionChanged=false;persistSession();return from;}
      await saveCurrent();
    }
    return from;
  }
  async function runJourneyExample(example,onProgress){
    if(!active||!data||pending||runPending||exampleBusy||uncertainRunId)throw Error('Wait for the current preparation or test, or check its recorded status before running another example.');
    if(!(data.validation?.ready||data.validation?.testable)||!finalResultConfirmed()||profileRefreshNeeded)throw Error('Finish the executable operation and confirm its final result before running this example.');
    const from=await saveTestContract();
    const id=owner,snapshot=fingerprint(),definition=copy(data.definition),definitionHash=definition.contentHash,priorRunId=run?.runId;
    if(typeof definitionHash!=='string'||!definitionHash)throw Error('Refresh this operation to confirm its exact calculation version before testing.');
    await prepareCompilation();
    if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed during compilation preparation. Review its current version before testing.');
    if(pending||runPending||exampleBusy||uncertainRunId)throw Error('Wait for the current preparation or test, or check its recorded status before running another example.');
    values=Object.fromEntries(Object.entries(example.inputs).map(([key,value])=>[key,typeof value==='object'?JSON.stringify(value,null,2):String(value)]));
    const submittedExpectation=data.definition.profileLock?.profile==='friel-java-pilot-workflow/1'?(example.expectation??undefined):example.expectation;
    restoreExpectation(submittedExpectation);
    scenarioName=example.name;const simulation=simulationRequest(),testId=example.testId||example.savedExampleId||example.id;
    let prior=await exactScenarioBase(example,testId);
    if(example.rerunRecorded&&(!prior||prior.definitionHash!==definitionHash||!sameJson(prior.inputs,example.inputs)||!sameJson(prior.expectation,submittedExpectation)))throw Error('The repeated test must use its exact recorded definition, inputs and expectation.');
    if(!example.rerunRecorded&&(example.newVersionPending||!prior||prior.definitionHash!==definitionHash||prior.name!==example.name||!sameJson(prior.inputs,example.inputs)||!sameJson(prior.expectation,submittedExpectation)||!sameJson(prior.simulation,simulation)))prior=await api(route('/scenarios'),'POST',{scenarioId:testId,name:example.name,inputs:copy(example.inputs),definitionHash,expectedRevision:prior?.revision||0,requestId:uid(),...(submittedExpectation?{expectation:copy(submittedExpectation)}:{}),...(simulation?{simulation}: {})});
    if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed while saving this test. Its saved revision is retained.');
    completeHistory=null;selectedScenario=prior;scenarios=await api(route('/scenarios'));const expectedInputs=copy(inputValues());await executeTest(onProgress,data.definition.profileLock?.profile==='friel-java-pilot-workflow/1'?{expectation:copy(submittedExpectation)}:undefined);
    if(owner!==id||fingerprint()!==snapshot)throw Error('The operation changed during this example.');
    if(uncertainRunId||!run||runPending)throw Error(failure||'The submitted test status is uncertain. Check its recorded status.');
    if(!run.runId||run.runId===priorRunId||run.workflowId!==id||run.definition?.contentHash!==definitionHash||!sameJson(run.definition,definition)||!sameJson(run.inputs||{},expectedInputs))throw Error('The recorded test did not match this submitted example and calculation version. Its earlier evidence remains available; check the recorded tests before running again.');
    return {record:copy(run),...(from.hash!==definitionHash?{contextAdvance:{verified:true,from,to:{revision:definition.revision,hash:definitionHash}}}:{})};
  }
  function allScenarioFacts(){
    const used=new Set(),common=new Set();
    const add=(source,required)=>{if(source?.kind==='input'){used.add(source.inputId);if(required)common.add(source.inputId);}};
    for(const step of data?.definition.steps||[]){
      const required=!step.branch;
      for(const source of Object.values(step.reads||{}))add(source,required);
      for(const key of ['condition','collection'])add(step[key],required);
      for(const alternative of step.choice?.alternatives||[]){
        add(alternative.result,false);
        for(const test of alternative.when)add(test.source,required);
      }
    }
    add(data?.definition.finalOutput,true);
    return (data?.externalInputs||data?.definition.externalInputs||[]).filter(f=>used.has(f.id))
      .map(f=>routed(data?.definition)&&!common.has(f.id)?{...f,branchInput:true,contract:{...f.contract,min:0}}:f);
  }
  function workflowFinalContract(){
    const selected=data.steps.find(s=>s.occurrenceId===data.definition.finalOutput?.occurrenceId);let port=outputOf(selected);const locals=selected?.step?.rune.localTypes||[];
    for(const id of data.definition.finalOutput?.fieldPath||[]){let t=locals.find(t=>t.id===port?.type),seen=new Set();while(t?.kind==='typeAlias'&&!seen.has(t.id)){seen.add(t.id);t=locals.find(item=>item.id===t.type);}port=t?.fields?.find(field=>field.id===id);}
    return {port:port||{},locals};
  }
  function renderExamplesJourney(){
    capture();currentForm=null;const container=$('composer-run-dialog');if(!container)return;
    examplesJourney.mount({container,key:'workflow/'+owner,context:()=>{const final=workflowFinalContract();return {originalWording:dirty?null:data.originalWording,manualOnly:!H.assisted?.()||data.definition.profileLock?.profile==='friel-java-pilot-workflow/1',kind:nativeAware(data.definition)?'composer-workflow':'workflow',id:owner,name:data.definition.name||legacy.subject.composition.name,revision:data.definition.revision,hash:data.definition.contentHash||fingerprint(),savedCount:scenarios.length,definition:copy(data.definition),versionConflict:savedVersionChanged,ready:!!(!savedVersionChanged&&data.validation?.ready&&finalResultConfirmed()&&!pending&&!runPending&&!exampleBusy&&!profileRefreshNeeded&&!uncertainRunId),busy:!!(pending||runPending||exampleBusy),setupItems:window.FrielWorkflowReadiness.items(data,finalResultConfirmed()),finalLabel:finalResultLabel(),finalContract:final.port,finalUnit:definitionStep(data.definition.finalOutput?.occurrenceId)?.outputUnit||'',finalLocalTypes:final.locals,stepDefinitions:copy(data.stepDefinitions||{}),valueSteps:copy(data.steps),sharedInputGroups,saveBeforeRun:!data.saved||dirty,fields:allScenarioFacts().map(f=>({...copy(f),unit:f.unit||data.definition.externalInputs?.find(x=>x.id===f.id)?.unit,contract:factContract(f)}))};},
      saveForTest:saveTestContract,openLogicReview:H.openLogicReview,onApproved:()=>H.guide?.invalidate(),
      values:()=>{try{return inputValues();}catch{return {}; }},parse:parseInput,
      back:()=>{examplesJourney.leave();delete document.body.dataset.workflowTest;H.back();},refresh:refreshTest,advanced:()=>{examplesJourney.leave();advancedExamples=true;renderTest();},
      reviewSetup:item=>{if(item.kind==='final')return chooseFinalResult(()=>renderTest());examplesJourney.leave();delete document.body.dataset.workflowTest;H.back();const step=data.steps.find(step=>step.occurrenceId===item.occurrenceId);if(step&&definitionStep(step.occurrenceId)?.kind==='placeholder')return reviewUnfinishedStep(step);if(step&&['meaning','unit'].includes(item.kind))return meaningEditor(step);if(item.occurrenceId)H.inspectStep?.(item.occurrenceId);},
      recoverSetup:parent=>{
        if(!brokenOutline()||!recoveryPreview||recoveryPreview.basisHash!==data.definition.contentHash)return false;
        const proposal=recoveryPreview,box=node('section','','oe-setup');box.append(node('h2','Restore the working steps'),node('p','Version '+proposal.fromRevision+' has the same '+data.definition.steps.length+' steps, with their inputs, calculation rules and result connected. Restoring saves a new version and keeps the earlier tests.'),button('Restore steps from version '+proposal.fromRevision,()=>restoreSteps(proposal),'primary'));box.querySelector('button').disabled=pending||runPending;parent.append(box);return true;
      },
      previousTestId:()=>history.find(r=>r.status==='COMPLETED'&&r.definitionHash!==data.definition.contentHash)?.runId,
      recover:parent=>{if(savedVersionChanged)parent.append(button('Refresh saved setup',refreshTest));if(failure)parent.append(node('p',failure,'oe-error'));if(uncertainRunId){const box=node('details','','oe-setup');box.open=true;box.append(node('summary','Check the submitted test'));if(uncertainRequest)box.append(button('Retry the same submitted request',retrySubmitted));box.append(button('Check submitted test status',async()=>{const record=await api(route('/runs/'+uncertainRunId));if(record.runId!==uncertainRunId)throw Error('Recorded test identity differs.');run=record;if(!['QUEUED','RUNNING'].includes(record.status)){uncertainRunId='';uncertainRequest=null;persistSession();}renderTest();}));parent.append(box);}},
      runOne:runJourneyExample,loadRun:id=>api(route('/runs/'+encodeURIComponent(id))),
      diagnostics:record=>api(route('/runs/'+encodeURIComponent(record.runId)+'/diagnostics')),
      loadComponent:(record,id)=>api(route('/runs/'+encodeURIComponent(record.runId)+'/components/'+encodeURIComponent(id))),
      resultSchema:async record=>api('/api/workbench/'+(nativeAware(record.definition)?'composer-workflows':'workflows')+'/'+encodeURIComponent(record.workflowId)+'/validate','POST',{definition:copy(record.definition)}),
      resultReview:async(record,approve)=>{const kind=nativeAware(record.definition)?'composer-workflow':'workflow',path='/api/workbench/test-result-reviews/'+kind+'/'+encodeURIComponent(record.workflowId)+'/'+encodeURIComponent(record.runId),response=await api(path,approve?'POST':'GET',approve?{definitionHash:record.definition.contentHash,runHash:record.contentHash}:undefined);if(approve)H.guide?.invalidate();return response;},

      saveExample:async example=>{if(example.context!==examplesJourney.contextStamp())throw Error('The contract changed. Review this draft before saving. Your values are retained.');if(!finalResultConfirmed())throw Error('Choose or confirm the result to test above, then save the draft again. Your values are retained.');const from=await saveTestContract();const testId=example.testId||example.savedExampleId||example.id;const prior=await exactScenarioBase(example,testId);const expected=example.expectation?copy(example.expectation):undefined;const request={scenarioId:testId,name:example.name,inputs:copy(example.inputs),definitionHash:data.definition.contentHash,expectedRevision:prior?.revision||0,requestId:uid(),...(expected?{expectation:expected}:{})};if(!nativeAware(data.definition)&&request.expectation){delete request.expectation.suggestedBy;delete request.expectation.considered;delete request.expectation.proposalId;}const saved=await api(route('/scenarios'),'POST',request);scenarios=await api(route('/scenarios'));return {...saved,...(from.hash!==data.definition.contentHash?{contextAdvance:{verified:true,from,to:{revision:data.definition.revision,hash:data.definition.contentHash}}}:{})};},
      recordedTests:()=>history,recordedForScenario:recordedScenario,
      savedExamples:()=>scenarios.map(saved=>({id:saved.scenarioId,name:saved.name||'Saved example',open:async loadSaved=>{const record=await api(route('/scenarios/'+encodeURIComponent(saved.scenarioId)));loadSaved({...record,id:record.scenarioId,origin:'user'},record.definitionHash===data.definition.contentHash&&!dirty);}})),
      history:async(parent,loadSaved,openResult)=>{if(!scenarios.length&&!history.length)parent.append(node('p','No saved examples or previous tests.'));for(const saved of scenarios){const item=node('section','','oe-history-item');item.append(node('strong',saved.name||'Saved example'),button('Use saved example',async()=>{const record=await api(route('/scenarios/'+encodeURIComponent(saved.scenarioId)));loadSaved?.({...record,id:record.scenarioId,origin:'user'},record.definitionHash===data.definition.contentHash&&!dirty); }));parent.append(item);}for(const saved of history){const item=node('section','','oe-history-item');item.append(node('strong',(saved.status||'Recorded')+' · '+(saved.createdAt||saved.runId)),button('View recorded result',async()=>{const exact=await api(route('/runs/'+saved.runId));if(exact.runId!==saved.runId)throw Error('Recorded test identity differs.');openResult(exact);}));parent.append(item);}if(nextHistoryCursor)parent.append(button('Load older tests',async()=>{const page=await api(route('/history?limit=50&cursor='+encodeURIComponent(nextHistoryCursor)));history.push(...(page.runs||[]));nextHistoryCursor=page.nextCursor||null;renderTest();}));parent.append(button('Original contract tests',async()=>{examplesJourney.leave();active=false;delete document.body.dataset.workflowTest;try{sessionStorage.removeItem('friel.workflow.active.'+owner);}catch{}H.legacyTest();}));}
    });

  }
  function scenarioFacts(){
    if(routed(data?.definition))return allScenarioFacts();
    const used=new Set();for(const step of data?.definition.steps||[]){const knownFalse=step.kind==='conditional'&&step.condition?.kind==='input'&&values[step.condition.inputId]==='false';if(!knownFalse)for(const source of Object.values(step.reads||{}))if(source.kind==='input')used.add(source.inputId);for(const key of ['condition','collection'])if(step[key]?.kind==='input')used.add(step[key].inputId);}
    return (data?.externalInputs||data?.definition.externalInputs||[]).filter(f=>used.has(f.id));
  }
  function expectation(){
    if(!expectationEnabled)return undefined;const value={present:expectationPresent,origin:expectationOrigin,description:expectationDescription};if(nativeAware(data.definition)&&expectationSuggestedBy){value.suggestedBy=expectationSuggestedBy;if(expectationProposalId)value.proposalId=expectationProposalId;value.considered=expectationConsidered;}if(expectationPresent){let port=data.steps.find(s=>s.occurrenceId===data.definition.finalOutput?.occurrenceId)?.step?.rune.output;const step=data.steps.find(s=>s.occurrenceId===data.definition.finalOutput?.occurrenceId);for(const id of data.definition.finalOutput?.fieldPath||[]){const type=step?.step?.rune.localTypes?.find(t=>t.id===port?.type);port=type?.fields?.find(f=>f.id===id);}if(!port)throw Error('Choose the contract result before entering an expected result.');if(port.type==='string'&&(port.max??1)===1)value.actual=expectationText;else{const parsed=parseInput({name:'Expected result',contract:port},expectationText);if(parsed===undefined)throw Error('Enter the expected result, or choose an absent expected result.');value.actual=parsed;}}return value;
  }
  function restoreExpectation(value){expectationEnabled=!!value;expectationPresent=value?.present!==false;expectationOrigin=value?.origin||'user';expectationDescription=value?.description||'';expectationSuggestedBy=value?.suggestedBy||'';expectationProposalId=value?.proposalId||'';expectationConsidered=value?.considered===true;expectationText=value?.actual===undefined?'':typeof value.actual==='object'?JSON.stringify(value.actual,null,2):String(value.actual);}
  async function chooseScenario(id){
    if(!id){selectedScenario=null;scenarioName='';values={};restoreSimulation(null);restoreExpectation(null);renderTest();return;}
    const record=await api(route('/scenarios/'+encodeURIComponent(id)));if(examplesJourney){advancedExamples=false;renderTest();H.tell('Saved tests open in the version-aware test list. Use Create new version to change a recorded test.');return;}if(record.definitionHash!==data.definition.contentHash||dirty)throw Error('This scenario belongs to a different contract version. Its original test evidence remains in Previous tests.');selectedScenario=record;scenarioName=record.name;values=Object.fromEntries(Object.entries(record.inputs||{}).map(([key,value])=>[key,typeof value==='object'?JSON.stringify(value,null,2):String(value)]));restoreExpectation(record.expectation);restoreSimulation(record.simulation);example=false;assumptions=[];renderTest();
  }
  async function saveScenario(){
    if(!data.saved||dirty||runPending)return;const inputs=inputValues(),id=selectedScenario?.scenarioId||uid(),expected=expectation();const record=await api(route('/scenarios'),'POST',{scenarioId:id,name:scenarioName.trim()||'Test scenario',inputs,definitionHash:data.definition.contentHash,expectedRevision:selectedScenario?.revision||0,requestId:uid(),...(simulationRequest()?{simulation:simulationRequest()}:{}),...(expected?{expectation:expected}:{})});selectedScenario=record;scenarioName=record.name;scenarios=await api(route('/scenarios'));H.tell('Example saved for this exact operation version.');renderTest();
  }
  function scenarioControls(panel){
    const card=node('section','','workflow-card');card.append(node('h2','Saved examples'));const grid=node('div','','workflow-input-grid'),pickLabel=node('label','','workflow-fact'),picker=node('select');pickLabel.append(node('span','Example'));const blank=node('option','New example');blank.value='';picker.append(blank);for(const record of scenarios){const option=node('option',record.name||'Saved scenario');option.value=record.scenarioId;if(record.definitionHash&&record.definitionHash!==data.definition.contentHash)option.textContent+=' · earlier version';picker.append(option);}picker.value=selectedScenario?.scenarioId||'';picker.disabled=runPending;picker.addEventListener('change',()=>chooseScenario(picker.value).catch(error));pickLabel.append(picker);const nameLabel=node('label','','workflow-fact'),name=node('input');nameLabel.append(node('span','Example name'));name.value=scenarioName;name.maxLength=120;name.disabled=runPending;name.addEventListener('input',()=>{scenarioName=name.value;scheduleSession();});nameLabel.append(name);grid.append(pickLabel,nameLabel);card.append(grid);const save=button('Save example',saveScenario);save.disabled=!data.saved||dirty||runPending;card.append(save);if(!data.saved||dirty)card.append(node('p','Save this version to retain a named example. An unapproved calculation can still be tried when its required information is present.','workflow-muted'));
    const expected=node('details','','workflow-expectation');expected.open=expectationEnabled;expected.append(node('summary','What should happen in this example?'));const enabledLabel=node('label','','workflow-expectation-toggle'),enabled=node('input');enabled.type='checkbox';enabled.checked=expectationEnabled;enabled.disabled=runPending;enabled.addEventListener('change',()=>{expectationEnabled=enabled.checked;renderTest();});enabledLabel.append(enabled,node('span','I have an expected outcome to compare with the actual result'));expected.append(enabledLabel);
    if(expectationEnabled){const form=node('div','','workflow-control-form'),presence=node('select');for(const [value,label]of [['true','A value is expected'],['false','An absent result is expected']]){const option=node('option',label);option.value=value;presence.append(option);}presence.value=String(expectationPresent);presence.setAttribute('aria-label','Expected result presence');presence.addEventListener('change',()=>{expectationPresent=presence.value==='true';renderTest();});form.append(presence);
      if(expectationPresent){const field=node('label','','workflow-fact'),value=node('textarea');field.append(node('span','Expected value'));value.rows=3;value.value=expectationText;value.placeholder='Exact value, or typed JSON for a structured result';value.addEventListener('input',()=>{expectationText=value.value;scheduleSession();});field.append(value);form.append(field);}
      const origin=node('select');for(const [value,label]of [['user','Value entered by me'],['independent','Independent reference result']]){const option=node('option',label);option.value=value;origin.append(option);}origin.value=expectationOrigin;origin.setAttribute('aria-label','Expectation source');origin.addEventListener('change',()=>expectationOrigin=origin.value);const description=node('input');description.value=expectationDescription;description.placeholder='Reference or explanation';description.setAttribute('aria-label','Expectation reference');description.addEventListener('input',()=>{expectationDescription=description.value;scheduleSession();});form.append(origin,description,node('p','A supplied example does not establish an independent expected result. Matching a reference and completing execution are reported separately.','workflow-muted'));form.querySelectorAll('input,textarea,select').forEach(e=>e.disabled=runPending);expected.append(form);}
    card.append(expected);panel.append(card);
  }
  function renderScenario(panel) {
    scenarioControls(panel);
    const card = node('section', '', 'workflow-card'); card.append(node('h2','Prepare an example'), node('p','Supply the values this operation asks for. Input labels show which earlier results are reused.'));
    const summary = node('section','','workflow-card'); summary.append(node('h2','What this test uses'), node('p',String(scenarioFacts().length) + ' values you supply · ' + data.definition.sequence.length + ' calculations'),node('p','Overall result · ' + finalResultLabel()));
    const placeholders=placeholderSteps();if(placeholders.length){summary.append(node('p',placeholders.length+' calculation'+(placeholders.length===1?' is':'s are')+' not finished. Complete the steps before testing the contract.'));for(const step of placeholders)if(!outputOf(step)?.type)summary.append(button('Specify output · '+step.name,()=>placeholderEditor(step)));summary.append(button('Explore with assumed results',()=>{exploringAssumed=true;tab='inputs';renderTest();}));}
    if(!canRun()){const facts=data.validation?.findings||[];summary.append(node('h3','Finish setup'));for(const step of placeholders)summary.append(node('p','Open “'+step.name+'” in Design Studio to record a value or create a function.','field-error'));if(!placeholders.length)for(const f of facts.slice(0,6))summary.append(node('p',f.message,'field-error'));summary.append(button('Open Design Studio',()=>{delete document.body.dataset.workflowTest;H.back();}));}panel.append(summary);
  }
  function renderInputs(panel) {
    const facts=scenarioFacts(),form=node('div','','workflow-values-form');currentForm=form;
    if(example)panel.append(node('p','Example values loaded. Review the assumptions and complete any missing values.','workflow-example-note'));
    if(assumptions.length){const notes=node('details','','workflow-card');notes.open=true;notes.append(node('summary','Example assumptions'));for(const text of assumptions)notes.append(node('p',text));panel.append(notes);}
    const supplied=node('section','','workflow-card');supplied.append(node('h2','Supplied values'),node('p','Enter each fact once. The steps reuse it wherever needed.','workflow-muted'));const grid=node('div','','workflow-input-grid');
    for(const fact of facts){const port=factContract(fact),field=node('label','','workflow-fact');field.append(node('span',fact.name));const input=inputControl(port,fact.id,values[fact.id],value=>values[fact.id]=value);if(port.type==='boolean'&&data.definition.steps.some(s=>s.kind==='conditional'&&s.condition?.inputId===fact.id))input.addEventListener('change',()=>{capture();renderTest();});field.append(input,node('small',(port.min===0?'Optional':'Required')+' · '+typeName(port)+(fact.businessScope?' · '+fact.businessScope:'')+(fact.unit?' · '+fact.unit:'')));grid.append(field);}
    if(!facts.length)grid.append(node('p','This process needs no supplied facts.'));supplied.append(grid);form.append(supplied);
    const placeholders=placeholderSteps();if(placeholders.length){const card=node('details','','workflow-card workflow-simulation');card.open=exploringAssumed;card.addEventListener('toggle',()=>{exploringAssumed=card.open;scheduleSession();});card.append(node('summary','Explore with assumed results · optional'),node('p','These calculations are not finished. If you choose to explore, you supply an assumed result for each. These assumptions do not count as checked calculations.','workflow-muted'));const mockGrid=node('div','','workflow-input-grid');
      for(const step of placeholders){const out=outputOf(step),field=node('section','','workflow-fact workflow-simulated-fact');field.append(node('h3',String(data.definition.sequence.indexOf(step.occurrenceId)+1).padStart(2,'0')+' · '+step.name),node('p',placeholderOf(step)?.description||'Calculation not finished','workflow-muted'));
        if(!out?.type){field.append(node('p','Choose the output type to enable this simulation.','field-error'),button('Specify output',()=>placeholderEditor(step)));}
        else{const label=node('label','','workflow-fact');label.append(node('span',out.name||'Simulated output'));const input=inputControl(out,step.occurrenceId,simulatedValues[step.occurrenceId],value=>simulatedValues[step.occurrenceId]=value,true);input.disabled=runPending||!!simulatedAbsent[step.occurrenceId];label.append(input,node('small',typeName(out)));field.append(label);if(out.min===0){const absentLabel=node('label','','workflow-expectation-toggle'),absent=node('input');absent.type='checkbox';absent.checked=!!simulatedAbsent[step.occurrenceId];absent.disabled=runPending;absent.addEventListener('change',()=>{simulatedAbsent[step.occurrenceId]=absent.checked;capture();scheduleSession();renderTest();});absentLabel.append(absent,node('span','Simulate an absent output'));field.append(absentLabel);}}
        mockGrid.append(field);
      }card.append(mockGrid,node('p','A simulation checks the flow using these assumed outputs. It does not verify the unimplemented calculations or qualify the contract for approved export.','workflow-muted'));form.append(card);
    }panel.append(form);
    const derived=node('details','','workflow-card');derived.append(node('summary','Calculated automatically'));for(const step of sequenceSteps())if(definitionStep(step.occurrenceId)?.kind!=='placeholder'&&outputOf(step))derived.append(node('p',outputOf(step).name+' · step '+(data.definition.sequence.indexOf(step.occurrenceId)+1)));panel.append(derived);
  }
  function renderResults(panel) {
    const stale = run && (runHash !== fingerprint() || runInputs !== valueStamp());
    const result = node('section','','workflow-card workflow-final'); result.append(node('p',stale ? 'Previous test · setup or values changed' : run?.status === 'SIMULATED' ? 'Simulation' : run?.status === 'COMPLETED' ? 'Completed' : run?.status || 'Not run','workflow-result-status'));
    const problem=window.FrielValidation.failure(run);
    if(problem)result.append(node('p',problem.message,'field-error'));
    if(run?.status==='COMPLETED'&&!run?.comparison)result.append(node('p','Calculated · no expected outcome was supplied, so this is not a passed check.','workflow-muted'));
    if(run?.comparison)result.append(node('p',run.comparison.status==='MATCHES'?'Matches expected result':run.comparison.status==='DIFFERENT'?'Different from expected result':run.comparison.status,'workflow-comparison'));
    result.append(node('h2','Final result'),node('pre',completed(run) && run.finalOutput ? display(run.finalOutput.present === false ? undefined : run.finalOutput.actual) : '—'));
    if(run?.status==='SIMULATED'||run?.simulation)result.append(node('p','Includes supplied outputs for unimplemented steps. These values are assumptions for this simulation.','workflow-simulation-note'));
    if (run?.message) result.append(node('p',run.message,'field-error')); if (!run) result.append(node('p','Try an example to see the actual result and each calculation’s output.')); panel.append(result);
    const rows = run?.components || run?.steps || [], strip = node('div','','workflow-step-strip'),captured=run?.definition,visibleSteps=captured?(captured.sequence||[]).map(id=>{const recorded=(captured.steps||[]).find(s=>s.occurrenceId===id),current=data.steps.find(s=>s.occurrenceId===id);return {...current,...recorded};}):sequenceSteps();
    const summaryCard=node('section','','workflow-card workflow-output-summary');summaryCard.append(node('h2','Step results'));const table=node('table'),head=node('thead'),headRow=node('tr');for(const label of ['Step','Result','How obtained'])headRow.append(node('th',label));head.append(headRow);table.append(head);const tbody=node('tbody');
    for(const [index,step]of visibleSteps.entries()){const row=rows.find(r=>r.occurrenceId===step.occurrenceId),line=node('tr'),label=node('td');label.append(node('strong',String(index+1).padStart(2,'0')+' · '+step.name));const value=node('td',completed(row)?display(row.outcome?.present===false?undefined:row.outcome?.actual):run?statusLabel(row?.status):'Not run');line.append(label,value,node('td',row?.status==='SIMULATED'?'Supplied for simulation':row?.status==='COMPLETED'?'Calculated':run?statusLabel(row?.status):'—'));tbody.append(line);}table.append(tbody);const scroll=node('div','','workflow-table-scroll');scroll.append(table);summaryCard.append(scroll);panel.append(summaryCard);
    for (const [index,step] of visibleSteps.entries()) { const row = rows.find(r=>r.occurrenceId===step.occurrenceId); const d=node('details','','workflow-step'); d.dataset.status=row?.status||'WAITING'; const summary=node('summary'); summary.append(node('span',String(index+1).padStart(2,'0'),'workflow-step-number'),node('strong',step.name),node('span',row?statusLabel(row.status):(run?.status==='FAILED'?'Not run':'Waiting'),'workflow-step-status')); d.append(summary);
      const body=node('div','','workflow-step-body');if(row?.detailsAvailable)body.append(button('Load recorded step details',async()=>{const detail=await api(route('/runs/'+run.runId+'/components/'+step.occurrenceId));if(detail.occurrenceId!==step.occurrenceId)throw Error('Recorded step identity differs.');const at=run.components.findIndex(r=>r.occurrenceId===step.occurrenceId);run.components[at]=detail;renderTest();}));body.append(node('h3','Used')); for(const p of step.step?.rune.inputs||[]) body.append(node('p',p.name+' · '+sourceName((captured?.steps?.find(s=>s.occurrenceId===step.occurrenceId)||definitionStep(step.occurrenceId))?.reads?.[p.id],captured||data.definition)),node('code',display(row?.inputs?.[p.id])));
      body.append(node('h3',row?.status==='SIMULATED'?'Supplied simulated output':'Produced'),node('pre',completed(row)?display(row.outcome?.present===false?undefined:row.outcome?.actual):run?'No output produced':'Run a test to see this output')); if(row?.outcome?.message)body.append(node('p',row.outcome.message,'field-error'));if(row?.children?.length){const childBox=node('div','','workflow-child-results');const show=button('Show child execution · '+row.children.length,()=>{show.remove();for(const [n,child]of row.children.entries()){const group=node('details','','workflow-card');group.append(node('summary',(child.itemIndex===undefined?'Linked contract':'Item '+(child.itemIndex+1))+' · '+(child.result?.status||'Recorded')));for(const part of child.components||[])group.append(node('p',(part.name||part.occurrenceId)+' · '+part.status),node('pre',display(part.outcome?.present===false?undefined:part.outcome?.actual)));childBox.append(group);}});body.append(show,childBox);}
      body.append(node('h3','Earlier results available')); for(const earlier of visibleSteps.slice(0,index)){const old=rows.find(r=>r.occurrenceId===earlier.occurrenceId); if(completed(old))body.append(node('p',(earlier.step?.rune.output.name||earlier.name)+' · '+display(old.outcome?.actual)));} d.append(body); strip.append(d); }
    const execution=node('details','','workflow-card');execution.append(node('summary','Execution details'),strip);panel.append(execution); const evidence=node('details','','workflow-card'); evidence.append(node('summary','Technical evidence'),node('pre',run?JSON.stringify(run,null,2):'No execution recorded.'));panel.append(evidence);
  }
  function renderHistory(panel) {
    if(!history.length)panel.append(node('p','No tests yet for these steps. Earlier tests are available in the original contract.'));
    for(const record of history){const card=node('section','','workflow-card');card.append(node('strong',record.status==='SIMULATED'?'Simulation':statusLabel(record.status)||'Recorded test'),node('p',record.createdAt||record.runId),button('View recorded result',async()=>{capture();const exact=await api(route('/runs/'+record.runId));if(exact.runId!==record.runId)throw Error('Recorded run identity differs.');run=exact;runHash=JSON.stringify(exact.definition||{});runInputs='recorded-history';tab='results';renderTest();}));panel.append(card);}
    if(nextHistoryCursor)panel.append(button('Load older tests',async()=>{const page=await api(route('/history?limit=50&cursor='+encodeURIComponent(nextHistoryCursor)));history.push(...(page.runs||[]));nextHistoryCursor=page.nextCursor||null;renderTest();}));
    panel.append(button('Original contract tests',async()=>{active=false;delete document.body.dataset.workflowTest;try{sessionStorage.removeItem('friel.workflow.active.'+owner);}catch{}H.legacyTest();}));
  }
  async function retrySubmitted(){
    if(!uncertainRequest||runPending)return;const request=copy(uncertainRequest),id=owner,session=++testSession;runPending=true;failure='';tab='results';renderTest();
    try{let record=await api(route('/run'),'POST',request);if(owner!==id||session!==testSession)return;if(record.runId!==request.requestId)throw Error('The recovered request identity differs.');run=record;runHash=JSON.stringify(request.definition);runInputs=valueStamp();
      while(['QUEUED','RUNNING'].includes(run.status)&&owner===id&&session===testSession){renderTest();await new Promise(resolve=>setTimeout(resolve,750));record=await api(route('/runs/'+request.requestId));if(owner!==id||session!==testSession)return;if(record.runId!==request.requestId)throw Error('The recovered run identity differs.');run=record;}
      if(owner===id&&session===testSession){uncertainRunId='';uncertainRequest=null;persistSession();}
    }catch(e){if(owner===id&&session===testSession)failure='The original test request is retained for another status check. '+e.message;}finally{if(owner===id&&session===testSession){runPending=false;H.guide?.invalidate();renderTest();}}
  }
  async function executeTest(onProgress,pilotSubmission){
    if(!canRun()||runPending||pending||exampleBusy||uncertainRunId)return;const input=inputValues(),expected=data.definition.profileLock?.profile==='friel-java-pilot-workflow/1'&&pilotSubmission?copy(pilotSubmission.expectation):expectation(),simulation=simulationRequest(),id=owner,session=++testSession,definition=copy(data.definition),requestId=uid();runPending=true;failure='';uncertainRunId=requestId;run=null;persistSession();runHash=JSON.stringify(definition);runInputs=valueStamp();tab='results';renderTest();
    try{const scenarioMatches=selectedScenario&&selectedScenario.definitionHash===data.definition.contentHash&&!dirty&&JSON.stringify(selectedScenario.inputs)===JSON.stringify(input)&&JSON.stringify(selectedScenario.simulation)===JSON.stringify(simulation)&&(data.definition.profileLock?.profile!=='friel-java-pilot-workflow/1'||sameJson(selectedScenario.expectation,expected)),request={requestId,definition,inputs:input,...(simulation?{simulation}:{}),...(expected?{expectation:expected}:{}),...(scenarioMatches?{scenario:{id:selectedScenario.scenarioId,revision:selectedScenario.revision,contentHash:selectedScenario.contentHash}}:{})};uncertainRequest=copy(request);persistSession();let response=await api(route('/run'),'POST',request);if(owner!==id||session!==testSession)return;if(response.runId!==requestId)throw Error('The test response did not match the submitted request.');run=response;if(typeof onProgress==='function')onProgress(response);uncertainRunId='';uncertainRequest=null;persistSession();renderTest();
      while(['QUEUED','RUNNING'].includes(run.status)&&owner===id&&session===testSession){await new Promise(resolve=>setTimeout(resolve,300));response=await api(route('/runs/'+requestId));if(owner!==id||session!==testSession)return;if(response.runId!==requestId)throw Error('The progress response did not match this test.');run=response;if(typeof onProgress==='function')onProgress(response);else renderTest();}
      if(owner===id&&session===testSession){const page=await api(route('/history?limit=50'));history=page.runs||[];nextHistoryCursor=page.nextCursor||null;}
    }catch(e){if(owner===id&&session===testSession){const definite=!run&&/^(?:SCHEMA|IDENTITY|CONFLICT|ACCESS|LIMIT|REQUIRED|INPUT|TYPE|INCOMPLETE|PIN|SCOPE|UNIT|EXPECTED|SCENARIO|SIMULATION|PLACEHOLDER|SEQUENCE|CAPABILITY|BUSY)-[A-Z0-9-]+:/.test(e.message||'');uncertainRunId=definite?'':requestId;if(definite)uncertainRequest=null;persistSession();failure=definite?'The test could not start. '+e.message:'The test status could not be confirmed. Check its recorded status before starting another run. '+e.message;}}
    finally{if(owner===id&&session===testSession){runPending=false;H.guide?.invalidate();renderTest();}}
  }
  const checkingSequence=id=>owner!==id||(!active&&(!!sequenceCheck||pending));
  return {options,decorate,checkingSequence,openTest,leave,reviewStep:id=>{const step=data?.steps.find(step=>step.occurrenceId===id);if(step&&definitionStep(id)?.kind==='placeholder')return reviewUnfinishedStep(step);if(step&&definitionStep(id)?.kind==='observation')return observationDetails(step);return H.inspectStep?.(id);},prepare:load,refreshCreatedJob,reviewCreatedJob,chooseFinalResult,creationJobContext:()=>active&&data?{saved:!!data.saved&&!dirty,definitionHash:data.definition.contentHash,revision:data.definition.revision}:null,settle,guideContext,refreshPresentation:renderTest,exportCurrent,renameOperation,renameCurrent,retain:()=>{capture();return persistSession();},current:()=>active?data:null,sourceLabel:sourceName,active:()=>active};
};
