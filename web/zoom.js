window.communityZoom=(nativeComposition)=>{
 const $=id=>document.getElementById(id), state={zoom:1,panX:0,panY:0,canvasBoard:true};
  function clampZoom(value) {
    return Math.min(2, Math.max(document.body.dataset.sharedComposer==='true'?0.15:0.5, value));
  }
  function boardMode() {
    if(nativeComposition?.active())return true;
    const steps = [];
    return Boolean(steps && steps.length > 1 && $('navigator-board'));
  }
  function zoomSurface() {
    return boardMode() && !$('navigator-board').hidden ? $('navigator-board') : $('visual-graph');
  }
  function paintZoom() {
    const graph = $('visual-graph');
    const surface = zoomSurface();
    if (!graph || !surface) return;
    const board = boardMode();
    if (board !== state.canvasBoard) {
      state.canvasBoard = board;
      state.zoom = 1;
      state.panX = 0;
      state.panY = 0;
      state.canvasPlaced = false;
    }
    if (!board && state.stepStarted && $('visual-zoom-frame').getClientRects().length && !state.canvasPlaced && (state.zoom === 1 || document.body.classList.contains('composer-canvas-layout'))) {
      const frame = $('visual-zoom-frame');
      const reference=document.body.classList.contains('composer-canvas-layout');
      state.panX = reference ? Math.min(106,Math.max(24,((frame?.clientWidth||graph.offsetWidth)-graph.offsetWidth*state.zoom)/2)) : Math.max(0, Math.round(((frame?.clientWidth || graph.offsetWidth) - graph.offsetWidth) / 2));
      state.panY = reference ? Math.min(120,Math.max(40,((frame?.clientHeight||500)-graph.offsetHeight*state.zoom)/3)) : 16;
      state.canvasPlaced = true;
    }
    graph.dataset.scale = String(state.zoom);
    graph.dataset.panX = String(Math.round(state.panX));
    graph.dataset.panY = String(Math.round(state.panY));
    if (surface !== graph) {
      graph.style.transform = 'none';
      surface.dataset.scale = graph.dataset.scale;
      surface.dataset.panX = graph.dataset.panX;
      surface.dataset.panY = graph.dataset.panY;
    }
    surface.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    $('zoom-level').textContent = `${Math.round(state.zoom * 100)}%`;
    $('zoom-in').disabled = state.zoom >= 1.999;
    $('zoom-out').disabled = state.zoom <= (document.body.dataset.sharedComposer==='true'?0.151:0.501);
    
    nativeComposition?.draw()
  }
  function rememberLayout() {
    const graph = $('visual-graph'), frame = $('visual-zoom-frame');
    const surface = zoomSurface();
    if (!graph || !frame || !surface) return;
    surface.style.transform = 'none';
    if (surface !== graph) {
      graph.style.transform = 'none';
      surface.style.width = 'max-content';
      graph.style.width = '100%';
      const flow = surface.querySelector('.board-flow');
      const native = nativeComposition?.active();
      const contentWidth = Math.ceil(Math.max(flow?.scrollWidth || 0, flow?.offsetWidth || 0, 320) + (native ? (flow?.offsetLeft || 0) + parseFloat(getComputedStyle(surface).paddingRight) : 0));
      const contentHeight = Math.ceil((flow ? flow.offsetTop + flow.offsetHeight : 0) + (native ? parseFloat(getComputedStyle(surface).paddingBottom) : 16));
      surface.style.width = `${Math.max(contentWidth, frame.clientWidth)}px`;
      surface.dataset.layoutWidth = String(contentWidth);
      surface.dataset.layoutHeight = String(contentHeight);
      graph.dataset.layoutWidth = surface.dataset.layoutWidth;
      graph.dataset.layoutHeight = surface.dataset.layoutHeight;
      return;
    }
    const room = Math.max(320, frame.clientWidth - 32);
    const compact=document.body.classList.contains('composer-canvas-layout');
    const emptyWidth=compact?776:840;
    graph.style.width = `${Math.min(graph.classList.contains('empty') ? emptyWidth : compact?1024:1280, room)}px`;
    let bottom = Math.max(graph.offsetHeight, graph.scrollHeight);
    graph.querySelectorAll('.visual-card').forEach(card => {
      const column = card.offsetParent;
      const y = (column && column !== graph ? column.offsetTop : 0) + card.offsetTop + card.offsetHeight;
      bottom = Math.max(bottom, y);
    });
    graph.dataset.layoutWidth = String(graph.offsetWidth);
    graph.dataset.layoutHeight = String(Math.ceil(bottom + 12));
  }
  function frameRoom() {
    const frame = $('visual-zoom-frame');
    if (!frame || frame.getClientRects().length === 0) return Math.max(360, window.innerHeight - 220);
    if(document.body.classList.contains('composer-canvas-layout')){const shared=document.body.dataset.sharedComposer==='true',legend=shared?$('canvas-status-legend'):null;return Math.max(shared?120:240,Math.floor(window.innerHeight-frame.getBoundingClientRect().top-(legend?.offsetHeight||0)));}
    const footer = frame.parentElement?.querySelector('.canvas-footer');
    const below = (footer?.offsetHeight || 0) + 12;
    return Math.max(320, Math.floor(window.innerHeight - frame.getBoundingClientRect().top - below));
  }
  function sizeFrame() {
    const frame = $('visual-zoom-frame'), graph = $('visual-graph');
    if (!frame || !graph) return;
    const needed = Math.ceil(Number(graph.dataset.layoutHeight || graph.offsetHeight) * state.zoom);
    const room = frameRoom();
    const height = document.body.classList.contains('composer-canvas-layout') ? room : state.zoom <= 1.01 ? Math.max(needed, room) : room;
    frame.style.flex = '0 0 auto';
    frame.style.height = `${height}px`;
    frame.style.minHeight = `${height}px`;
  }
  function applyZoom() {
    rememberLayout();
    sizeFrame();
    paintZoom();
  }
  function setZoomAround(next, clientX, clientY) {
    const frame = $('visual-zoom-frame');
    const rect = frame.getBoundingClientRect();
    const pointerX = clientX - rect.left;
    const pointerY = clientY - rect.top;
    const old = state.zoom || 1;
    const contentX = (pointerX - state.panX) / old;
    const contentY = (pointerY - state.panY) / old;
    const scale = clampZoom(next);
    state.zoom = scale;
    state.panX = pointerX - contentX * scale;
    state.panY = pointerY - contentY * scale;
    sizeFrame();
    paintZoom();
  }
  function setZoom(next) {
    const frame = $('visual-zoom-frame');
    const rect = frame.getBoundingClientRect();
    setZoomAround(Math.round(clampZoom(next) * 10) / 10, rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (nativeComposition?.active()) {
      const surface = zoomSurface(), width = Number(surface.dataset.layoutWidth) * state.zoom, height = Number(surface.dataset.layoutHeight) * state.zoom;
      if (width <= frame.clientWidth - 48) state.panX = Math.max(24, Math.min(state.panX, frame.clientWidth - width - 24));
      if (height <= frame.clientHeight - 100) state.panY = Math.max(24, Math.min(state.panY, frame.clientHeight - height - 76));
      else if (getComputedStyle(surface.querySelector('.board-flow')).flexDirection === 'row') state.panY = Math.max(24, state.panY);
      paintZoom();
    }
  }
  function fitZoom() {
    const frame = $('visual-zoom-frame'), graph = $('visual-graph');
    // First-pass review keeps the canvas hidden. Do not consume its opening fit
    // using a zero-sized viewport; the native controller retries when it is visible.
    if (!frame || !graph || document.body.dataset.firstPass || !frame.getClientRects().length || frame.clientWidth <= 32 || frame.clientHeight <= 100) return false;
    rememberLayout();
    const layoutW = Number(graph.dataset.layoutWidth);
    const layoutH = Number(graph.dataset.layoutHeight);
    if (!Number.isFinite(layoutW) || !Number.isFinite(layoutH) || layoutW <= 0 || layoutH <= 0) { paintZoom(); return false; }
    const room = frameRoom();
    if (document.body.dataset.sharedComposer === 'true') {
      const width = Math.max(1, layoutW), height = Math.max(1, layoutH);
      const availableWidth = Math.max(1, frame.clientWidth - 32), availableHeight = Math.max(1, Math.min(frame.clientHeight, room) - 100);
      state.zoom = Math.max(document.getElementById('fr-steps') ? .9 : .001, Math.min(1, availableWidth / width, availableHeight / height));
      sizeFrame();
      state.panX = Math.max(16, (frame.clientWidth - width * state.zoom) / 2);
      state.panY = Math.max(16, 16 + (availableHeight - height * state.zoom) / 2);
      frame.scrollTop = 0; frame.scrollLeft = 0; paintZoom(); centreSingle(); return true;
    }
    if (nativeComposition?.active()) {
      const width = Math.max(1, layoutW), height = Math.max(1, layoutH);
      state.zoom = clampZoom(Math.floor(Math.min(1, Math.max(1, room - 100) / height, Math.max(1, frame.clientWidth - 48) / width) * 100) / 100);
      sizeFrame();
      state.panX = Math.max(24, (frame.clientWidth - width * state.zoom) / 2);
      state.panY = Math.max(24, 24 + (frame.clientHeight - 100 - height * state.zoom) / 2);
      paintZoom();
      return true;
    }
    const scale = Math.min(1, room / Math.max(layoutH, 1), Math.max(frame.clientWidth, 320) / Math.max(layoutW, 1));
    state.zoom = clampZoom(Math.round(scale * 100) / 100);
    sizeFrame();
    state.panX = Math.max(0, (frame.clientWidth - layoutW * state.zoom) / 2);
    state.panY = Math.max(0, (frame.clientHeight - layoutH * state.zoom) / 2);
    paintZoom();
    return true;
  }

 // Fit the actual single card, including any canvas padding, after the
 // inspector changes the usable width. Preserve zoom and manual panning.
 const frame=$('visual-zoom-frame');
 function centreSingle(){
  const board=$('navigator-board'),cards=board.querySelectorAll('.fr-card');
  if(cards.length!==1||frame.inert||!frame.clientWidth||!cards[0].offsetWidth)return;
  const box=frame.getBoundingClientRect(),card=cards[0].getBoundingClientRect();
  if(card.width>frame.clientWidth)return;
  state.panX+=box.left+(frame.clientWidth-card.width)/2-card.left;
  paintZoom()
 }
 new ResizeObserver(centreSingle).observe(frame);
 $('zoom-out').onclick=()=>setZoom(state.zoom-.1);
 $('zoom-in').onclick=()=>setZoom(state.zoom+.1);
 $('zoom-fit').onclick=fitZoom;
 return {applyZoom,fitZoom,state,paintZoom};
};