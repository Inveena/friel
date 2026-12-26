/* One checked candidate per saved subject/policy. No contract, test or approval writes. */
(() => {
 'use strict';
 async function reconnectRead(){const r=await fetch('/',{cache:'no-store',credentials:'same-origin'});if(!r.ok)throw Error('Friel could not reconnect. Reopen this canvas to try again.');}
 async function api(path,body){
  const options=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{cache:'no-store'};
  let response=await fetch(path,options),value=await response.json();
  if(!body&&response.status===403&&value.code==='ACCESS-001'){await reconnectRead();response=await fetch(path,options);value=await response.json();}
  if(!response.ok){const error=Error(value.message||value.error?.message||'The export request failed.');error.status=response.status;error.code=value.code||value.error?.code;throw error;}
  return value;
 }
 async function downloadFile(path,body,filename,stillCurrent){
  const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  if(!response.ok){const value=await response.json(),error=Error(value.message||value.error?.message||'The download failed.');error.status=response.status;throw error;}
  const blob=await response.blob();
  if(!await stillCurrent())return false;
  const url=URL.createObjectURL(blob),anchor=document.createElement('a');anchor.href=url;anchor.download=filename;
  document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1500);return true;
 }
 function downloadTested(id,receipt,artifact,stillCurrent){
  return downloadFile('/api/workbench/logic-review/'+encodeURIComponent(id)+'/download-rune',
    {definitionHash:receipt.definitionHash,approvalHash:receipt.contentHash,artifact},receipt.downloads[artifact].filename,stillCurrent);
 }
 window.FrielContractExport=Object.freeze({api,downloadFile,downloadTested,reconnectRead});
})();
