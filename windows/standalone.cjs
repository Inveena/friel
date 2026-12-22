'use strict';
// Match, alternative and deliberately wrong prediction through Function Builder.
module.exports=async ({p,mark,q,tap,act,by,save,settle,base,assert})=>{
 await q('#functions-tab').click();await by('New function').click();await q('#inputs').waitFor();
 await tap('.add');await act('newInput');await q('#pop [name=name]').fill('Visits');await save();
 const drag=async(a,b)=>{
   const f=await q(a).boundingBox(),g=await q(b).boundingBox();
   await p.mouse.move(f.x+18,f.y+12);await p.mouse.down();
   await p.mouse.move(g.x+g.width/2,g.y+g.height/2,{steps:18});await p.mouse.up()
 };
 await drag('[data-pick=if]','[data-drop=""]');await q('.predicate').waitFor();
 await drag('.piece.fact','[data-drop="0"]');await tap('#pop [data-k=eq]');
 for(const [path,v] of [['01','5'],['1','10'],['2','0']]){
   await tap('[data-drop="'+path+'"]');await tap('dialog [data-k=fixed]');
   await q('#pop [name=v]').fill(v);await save();
 }
 for(const [action,name] of [['name','Visit bonus'],['out','Bonus']]){
   await act(action);await q('#pop [name=name]').fill(name);await save()
 }
 await act('clearRule');await q('[data-drop=""]').waitFor();
 await act('undo');await by('= Equals').waitFor();
 await act('redo');await q('[data-drop=""]').waitFor();
 await act('undo');await by('= Equals').waitFor();
 await act('saveCopy');await q('#pop [name=name]').fill('Bonus draft');await save();
 await p.getByText(/Saved .*Bonus draft.* on this computer/).waitFor();
 await q('#exit').click();await by('Bonus draft').waitFor();
 await q('#filter').fill('missing item');await by('No matching functions').waitFor();
 await q('#filter').fill('bonus');await by('Bonus draft').click();await by('= Equals').waitFor();
 await act('read');assert.match(await q('.rule').innerText(),/Visits/);
 mark('Drag, comparison, clear, undo, redo, draft search and reopen passed');
 await act('test');
 for(const [v,want,actual] of [['5','10','10'],['6','0','0'],['5','11','10']]){
   await q('[data-value]').first().fill(v);
   if(!await q('#want').isVisible())await tap('.prediction summary');
   await q('#want').fill(want);await tap('#testForm [type=submit]');
   await q('#result strong').waitFor({timeout:180000});
   assert.equal(await q('#result strong').innerText(),actual);
   const text=await q('#result').innerText();
   assert.equal(/Matches expected result/.test(text),want===actual);
   if(want!==actual)assert.match(text,/Expected 11/);
   assert.match(await q('#source').textContent(),/Tested Rune/);
   mark('Standalone Rune '+v+' expected '+want+' actual '+actual)
 }
 await q('#exit').click();await q('#contracts-tab').click();await settle();
 assert.equal(new URL(p.url()).origin,base)
};
