// The launcher supplies the only use of the fragment. Never put it in an HTTP URL.
(() => {
  'use strict';
  const request = window.fetch.bind(window);
  const id = 'friel.launch';
  if (location.pathname === '/launch') {
    const ticket = location.hash.slice(1);
    history.replaceState(null, '', '/launch');
    const failed = () => { document.body.textContent = 'Open Friel Community from the desktop to start a new session.'; };
    if (!/^[0-9a-f]{64}$/.test(ticket)) return failed();
    request('/launch', {method:'POST', headers:{'X-Friel-Launch':ticket},
      credentials:'omit', redirect:'error', cache:'no-store'})
      .then(async response => {
        if (!response.ok) throw Error();
        const key = await response.text();
        if (!/^[0-9a-f]{64}$/.test(key)) throw Error();
        sessionStorage.setItem(id, key);
        location.replace('/');
      }).catch(failed);
    return;
  }
  const key = sessionStorage.getItem(id);
  if (!key) { location.replace('/launch'); return; }
  window.fetch = (url, options = {}) => {
    const req = new Request(url, options);
    const target = new URL(req.url);
    if (target.origin !== location.origin) return Promise.reject(new Error('Local requests only'));
    if (target.pathname.startsWith('/api/')) req.headers.set('X-Friel-Session', key);
    return request(req, {credentials:'omit', redirect:'error'});
  };
})();
