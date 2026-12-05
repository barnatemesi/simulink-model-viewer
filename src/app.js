// Browser shell: file loading, navigation, pan/zoom, search and the details panel.
(function (SLX) {
  'use strict';
  const G = SLX.geometry;
  const $ = id => document.getElementById(id);
  const el = (tag, cls, txt) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (txt !== undefined) e.textContent = txt;
    return e;
  };

  const canvas = $('canvas'), stage = $('stage'), tree = $('tree'), details = $('details'), crumbs = $('crumbs');
  const search = $('search'), fileInput = $('file');

  const state = {
    model: null,
    sys: null,
    render: null,          // result of SLX.renderSystem for the current system
    view: { x: 0, y: 0, k: 1 },   // top-left model coordinate and scale (screen px per model px)
    views: new Map(),      // remembered view per system id
    selSid: null,
    selLine: null,
    collapsed: new Set(),
  };

  // ---------------------------------------------------------------- loading

  function showError(msg) {
    const e = $('error');
    e.textContent = msg;
    e.hidden = !msg;
  }

  async function openBuffer(buffer, name) {
    showError('');
    try {
      const model = await SLX.loadModel(buffer, name);
      state.model = model;
      state.sys = null;
      state.views.clear();
      state.collapsed.clear();
      state.selSid = null; state.selLine = null;
      document.title = model.name + ' – Simulink Model Viewer';
      $('empty').hidden = true;
      for (const id of ['btn-zoom-out', 'btn-zoom-in', 'btn-zoom-reset', 'btn-fit', 'btn-export']) $(id).disabled = false;
      search.disabled = false;
      search.value = '';
      const wanted = SLX.systemById(model, decodeURIComponent(location.hash.slice(1)));
      go(wanted || model.root, { replace: true });
    } catch (err) {
      console.error(err);
      showError('Could not open ' + name + ': ' + err.message);
    }
  }

  async function openFile(file) {
    if (!file) return;
    openBuffer(await file.arrayBuffer(), file.name);
  }

  // ---------------------------------------------------------------- view

  function stageSize() {
    const r = stage.getBoundingClientRect();
    return { w: Math.max(50, r.width), h: Math.max(50, r.height) };
  }

  function applyView() {
    const s = stageSize(), v = state.view;
    canvas.setAttribute('viewBox', [v.x, v.y, s.w / v.k, s.h / v.k].join(' '));
    $('btn-zoom-reset').textContent = Math.round(v.k * 100) + '%';
  }

  function fit() {
    if (!state.render) return;
    const b = state.render.bounds, s = stageSize();
    const k = Math.min(s.w / b.w, s.h / b.h, 2.5);
    state.view = { k, x: b.x - (s.w / k - b.w) / 2, y: b.y - (s.h / k - b.h) / 2 };
    applyView();
  }

  function zoomAt(factor, sx, sy) {
    const s = stageSize(), v = state.view;
    if (sx === undefined) { sx = s.w / 2; sy = s.h / 2; }
    const k = Math.min(16, Math.max(0.03, v.k * factor));
    const mx = v.x + sx / v.k, my = v.y + sy / v.k;
    state.view = { k, x: mx - sx / k, y: my - sy / k };
    applyView();
  }

  function centerOn(block) {
    const r = G.rect(block), s = stageSize();
    const k = Math.max(state.view.k, 1);
    state.view = { k, x: r.x + r.w / 2 - s.w / k / 2, y: r.y + r.h / 2 - s.h / k / 2 };
    applyView();
  }

  // ---------------------------------------------------------------- navigation

  function go(sys, opts) {
    opts = opts || {};
    if (!sys) return;
    if (state.sys) state.views.set(state.sys.id, state.view);
    const changed = state.sys !== sys;
    state.sys = sys;
    if (changed || opts.replace) { state.selSid = null; state.selLine = null; }
    if (opts.select) state.selSid = opts.select;

    state.render = SLX.renderSystem(state.model, sys);
    const b = state.render.bounds;
    canvas.innerHTML = '<rect x="' + (b.x - 1e5) + '" y="' + (b.y - 1e5) + '" width="' + (b.w + 2e5) + '" height="' + (b.h + 2e5) +
      '" fill="' + state.render.background + '"/>' + state.render.content;

    const remembered = state.views.get(sys.id);
    if (remembered && !opts.replace) { state.view = remembered; applyView(); } else fit();
    if (opts.select && opts.center) {
      const blk = sys.bySid.get(opts.select);
      if (blk) centerOn(blk);
    }
    for (let s = sys.parent; s; s = s.parent) state.collapsed.delete(s.id);

    const hash = '#' + encodeURIComponent(sys.id);
    if (location.hash !== hash) {
      if (opts.replace) history.replaceState(null, '', hash); else history.pushState(null, '', hash);
    }
    $('btn-up').disabled = !sys.parent;
    renderCrumbs();
    if (!search.value.trim()) renderTree();
    applySelection();
  }

  function chain(sys) {
    const out = [];
    for (let s = sys; s; s = s.parent) out.unshift(s);
    return out;
  }
  const flat = s => String(s).replace(/\s*\n\s*/g, ' ');

  function renderCrumbs() {
    crumbs.textContent = '';
    const list = chain(state.sys);
    list.forEach((s, i) => {
      if (i) crumbs.appendChild(el('span', 'chev', '›'));
      const b = el('button', i === list.length - 1 ? 'current' : '', flat(s.name));
      b.type = 'button';
      b.title = flat(s.name);
      if (i < list.length - 1) b.addEventListener('click', () => go(s));
      crumbs.appendChild(b);
    });
  }

  function renderTree() {
    tree.textContent = '';
    if (!state.model) return;
    const add = (sys, depth) => {
      const row = el('button', 'tree-row' + (sys === state.sys ? ' current' : ''));
      row.type = 'button';
      row.style.paddingLeft = 6 + depth * 14 + 'px';
      const isCollapsed = state.collapsed.has(sys.id);
      const caret = el('span', 'caret', sys.children.length ? (isCollapsed ? '▸' : '▾') : '');
      if (sys.children.length) {
        caret.addEventListener('click', ev => {
          ev.stopPropagation();
          if (state.collapsed.has(sys.id)) state.collapsed.delete(sys.id); else state.collapsed.add(sys.id);
          renderTree();
        });
      }
      row.appendChild(caret);
      row.appendChild(el('span', 'label', flat(sys.name)));
      row.appendChild(el('span', 'count', String(sys.blocks.length)));
      row.title = sys.path.map(flat).join(' / ') + ' — ' + sys.blocks.length + ' blocks';
      row.addEventListener('click', () => go(sys));
      tree.appendChild(row);
      if (!isCollapsed) sys.children.forEach(c => add(c, depth + 1));
    };
    add(state.model.root, 0);
  }

  // ---------------------------------------------------------------- search

  const SEARCH_PARAMS = ['GotoTag', 'Value', 'Gain', 'Expr', 'VariableName', 'SourceType', 'Operator', 'Function', 'ModelName', 'FunctionName'];

  function renderSearch(q) {
    tree.textContent = '';
    q = q.toLowerCase();
    let n = 0;
    for (const sys of state.model.systems) {
      for (const b of sys.blocks) {
        let hit = flat(b.name).toLowerCase().includes(q) || b.type.toLowerCase().includes(q);
        let why = '';
        if (!hit) {
          for (const p of SEARCH_PARAMS) {
            const v = b.params[p] !== undefined ? b.params[p] : b.instanceData && b.instanceData[p];
            if (v !== undefined && v !== null && String(v).toLowerCase().includes(q)) { hit = true; why = p + ' = ' + flat(v); break; }
          }
        }
        if (!hit) continue;
        if (++n > 200) continue;
        const row = el('button', 'result');
        row.type = 'button';
        row.appendChild(el('div', 'r-name', flat(b.name)));
        row.appendChild(el('div', 'r-sub', b.type + (why ? ' · ' + why : '') + ' — ' + sys.path.map(flat).join(' / ')));
        row.addEventListener('click', () => go(sys, { select: b.sid, center: true }));
        tree.appendChild(row);
      }
    }
    if (!n) tree.appendChild(el('div', 'none', 'No blocks match “' + q + '”.'));
    else if (n > 200) tree.appendChild(el('div', 'none', 'Showing 200 of ' + n + ' matches.'));
  }

  search.addEventListener('input', () => {
    if (!state.model) return;
    const q = search.value.trim();
    if (q) renderSearch(q); else renderTree();
  });

  // ---------------------------------------------------------------- selection + details

  function tagPeers(block) {
    if (block.type !== 'Goto' && block.type !== 'From') return [];
    const tag = SLX.getParam(state.model, block, 'GotoTag', 'A');
    const out = [];
    for (const sys of state.model.systems) {
      for (const b of sys.blocks) {
        if (b !== block && (b.type === 'Goto' || b.type === 'From') && SLX.getParam(state.model, b, 'GotoTag', 'A') === tag) out.push(b);
      }
    }
    return out;
  }

  function applySelection() {
    canvas.querySelectorAll('.selected, .related').forEach(n => n.classList.remove('selected', 'related'));
    const sys = state.sys;
    if (!sys) return;
    if (state.selSid && sys.bySid.has(state.selSid)) {
      const block = sys.bySid.get(state.selSid);
      const node = findBlockNode(state.selSid);
      if (node) node.classList.add('selected');
      for (const peer of tagPeers(block)) {
        if (peer.parent !== sys) continue;
        const pn = findBlockNode(peer.sid);
        if (pn) pn.classList.add('related');
      }
      renderBlockDetails(block);
    } else if (state.selLine !== null && sys.lines[state.selLine]) {
      const node = canvas.querySelector('.line[data-line="' + state.selLine + '"]');
      if (node) node.classList.add('selected');
      renderLineDetails(sys.lines[state.selLine]);
    } else {
      renderSystemDetails();
    }
  }

  function findBlockNode(sid) {
    for (const n of canvas.querySelectorAll('.block')) if (n.getAttribute('data-sid') === sid) return n;
    return null;
  }

  function table(rows) {
    const t = el('table');
    for (const [k, v] of rows) {
      const tr = el('tr');
      tr.appendChild(el('td', '', k));
      tr.appendChild(el('td', 'val', v === '' ? '(empty)' : String(v)));
      t.appendChild(tr);
    }
    return t;
  }

  function blockLink(block, prefix) {
    const b = el('button', 'link');
    b.type = 'button';
    b.appendChild(document.createTextNode((prefix || '') + flat(block.name)));
    b.appendChild(el('small', '', block.type + ' — ' + block.parent.path.map(flat).join(' / ')));
    b.addEventListener('click', () => go(block.parent, { select: block.sid, center: true }));
    return b;
  }

  const HIDDEN_PARAMS = new Set(['ZOrder']);

  function renderBlockDetails(block) {
    details.textContent = '';
    details.appendChild(el('h2', '', flat(block.name)));
    const st = block.type === 'Reference' ? SLX.getParam(state.model, block, 'SourceType', '') : '';
    details.appendChild(el('div', 'kind', block.type + (st ? ' · ' + st : '') + (block.mask ? ' · masked' : '') + ' · SID ' + block.sid));

    if (block.system) {
      const open = el('button', 'btn', 'Open subsystem (' + block.system.blocks.length + ' blocks)');
      open.type = 'button';
      open.addEventListener('click', () => go(block.system));
      details.appendChild(open);
    }
    if (block.type === 'Reference') {
      details.appendChild(el('div', 'muted', 'Library link: ' + flat(SLX.getParam(state.model, block, 'SourceBlock', '?')) + '. The linked content lives in the library file and is not shown.'));
    }

    const peers = tagPeers(block);
    if (block.type === 'Goto' || block.type === 'From') {
      details.appendChild(el('h3', '', 'Tag “' + SLX.getParam(state.model, block, 'GotoTag', 'A') + '” also used by'));
      if (!peers.length) details.appendChild(el('div', 'muted', 'No matching Goto/From blocks.'));
      peers.sort((a, b) => (a.type === b.type ? 0 : a.type === 'Goto' ? -1 : 1));
      for (const p of peers) details.appendChild(blockLink(p, p.type + ': '));
    }

    const rows = Object.entries(block.params).filter(([k]) => !HIDDEN_PARAMS.has(k));
    details.appendChild(el('h3', '', 'Parameters'));
    details.appendChild(rows.length ? table(rows) : el('div', 'muted', 'All parameters at their defaults.'));

    if (block.instanceData && Object.keys(block.instanceData).length) {
      details.appendChild(el('h3', '', 'Link instance data'));
      details.appendChild(table(Object.entries(block.instanceData)));
    }
    if (block.mask) {
      if (block.mask.params.length) {
        details.appendChild(el('h3', '', 'Mask parameters'));
        details.appendChild(table(block.mask.params.map(p => [p.prompt || p.name, p.value])));
      }
      if (block.mask.description) {
        details.appendChild(el('h3', '', 'Mask description'));
        details.appendChild(el('div', '', block.mask.description));
      }
    }
    const defs = state.model.defaults.blockParams[block.type];
    if (defs) {
      const drows = Object.entries(defs).filter(([k]) => block.params[k] === undefined);
      if (drows.length) {
        details.appendChild(el('h3', '', 'Defaults in effect'));
        details.appendChild(table(drows));
      }
    }
  }

  function lineEnds(line) {
    const dsts = [];
    const walk = l => { if (l.dst) dsts.push(l.dst); l.branches.forEach(walk); };
    walk(line);
    return dsts;
  }

  function renderLineDetails(line) {
    details.textContent = '';
    details.appendChild(el('h2', '', line.name ? flat(line.name) : 'Signal line'));
    details.appendChild(el('div', 'kind', 'Signal'));
    const sys = state.sys;
    details.appendChild(el('h3', '', 'From'));
    const src = line.src && sys.bySid.get(line.src.sid);
    details.appendChild(src ? blockLink(src, 'out ' + line.src.index + ' of ') : el('div', 'muted', 'Unconnected'));
    const dsts = lineEnds(line);
    details.appendChild(el('h3', '', 'To (' + dsts.length + ')'));
    if (!dsts.length) details.appendChild(el('div', 'muted', 'Unconnected'));
    for (const d of dsts) {
      const b = sys.bySid.get(d.sid);
      if (b) details.appendChild(blockLink(b, (d.type === 'in' ? 'in ' + d.index : d.type) + ' of '));
    }
  }

  function renderSystemDetails() {
    details.textContent = '';
    const sys = state.sys, model = state.model;
    if (!sys) return;
    details.appendChild(el('h2', '', flat(sys.name)));
    details.appendChild(el('div', 'kind', sys.parent ? 'Subsystem' : (model.kind === 'Library' ? 'Library' : 'Model') + (model.release ? ' · saved in ' + model.release : '')));

    const counts = new Map();
    for (const b of sys.blocks) counts.set(b.type, (counts.get(b.type) || 0) + 1);
    const rows = [['Blocks', sys.blocks.length], ['Lines', sys.lines.length], ['Subsystems', sys.children.length]];
    if (!sys.parent) rows.push(['Systems in model', model.systems.length], ['Blocks in model', model.bySid.size]);
    details.appendChild(table(rows));

    if (counts.size) {
      details.appendChild(el('h3', '', 'Block types here'));
      details.appendChild(table([...counts.entries()].sort((a, b) => b[1] - a[1])));
    }
    if (!sys.parent) {
      for (const fn of ['PreLoadFcn', 'PostLoadFcn', 'InitFcn', 'StartFcn', 'StopFcn']) {
        if (model.params[fn] && model.params[fn].trim()) {
          details.appendChild(el('h3', '', fn));
          details.appendChild(el('pre', '', model.params[fn].trim()));
        }
      }
    }
    details.appendChild(el('h3', '', 'Tips'));
    details.appendChild(el('div', 'muted', 'Click a block or line to inspect it. Double-click a subsystem to open it. Esc goes up one level, F fits the diagram, / searches.'));
  }

  // ---------------------------------------------------------------- pointer interaction

  let drag = null;
  let lastClick = { sid: null, t: 0 };

  canvas.addEventListener('pointerdown', ev => {
    if (!state.model || ev.button > 1) return;
    drag = { id: ev.pointerId, sx: ev.clientX, sy: ev.clientY, vx: state.view.x, vy: state.view.y, moved: false, target: ev.target };
    canvas.setPointerCapture(ev.pointerId);
  });

  canvas.addEventListener('pointermove', ev => {
    if (!drag || ev.pointerId !== drag.id) return;
    const dx = ev.clientX - drag.sx, dy = ev.clientY - drag.sy;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    canvas.classList.add('panning');
    state.view.x = drag.vx - dx / state.view.k;
    state.view.y = drag.vy - dy / state.view.k;
    applyView();
  });

  function endDrag(ev) {
    if (!drag || ev.pointerId !== drag.id) return;
    const d = drag;
    drag = null;
    canvas.classList.remove('panning');
    if (d.moved || ev.type === 'pointercancel') return;

    const t = d.target instanceof Element ? d.target : null;
    const blockNode = t && t.closest('.block');
    const lineNode = t && t.closest('.line');
    if (blockNode) {
      const sid = blockNode.getAttribute('data-sid');
      const now = Date.now();
      const block = state.sys.bySid.get(sid);
      if (lastClick.sid === sid && now - lastClick.t < 450 && block && block.system) {
        lastClick = { sid: null, t: 0 };
        go(block.system);
        return;
      }
      lastClick = { sid, t: now };
      state.selSid = sid; state.selLine = null;
    } else if (lineNode) {
      state.selLine = parseInt(lineNode.getAttribute('data-line'), 10);
      state.selSid = null;
    } else {
      state.selSid = null; state.selLine = null;
    }
    applySelection();
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  canvas.addEventListener('wheel', ev => {
    if (!state.model) return;
    ev.preventDefault();
    const r = canvas.getBoundingClientRect();
    const delta = ev.deltaMode === 1 ? ev.deltaY * 16 : ev.deltaY;
    zoomAt(Math.exp(-delta * (ev.ctrlKey ? 0.01 : 0.0015)), ev.clientX - r.left, ev.clientY - r.top);
  }, { passive: false });

  // ---------------------------------------------------------------- chrome

  $('btn-up').addEventListener('click', () => state.sys && state.sys.parent && go(state.sys.parent, { select: state.sys.block.sid }));
  $('btn-zoom-in').addEventListener('click', () => zoomAt(1.25));
  $('btn-zoom-out').addEventListener('click', () => zoomAt(0.8));
  $('btn-zoom-reset').addEventListener('click', () => zoomAt(1 / state.view.k));
  $('btn-fit').addEventListener('click', fit);
  $('btn-open').addEventListener('click', () => fileInput.click());
  $('btn-open-2').addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => { openFile(fileInput.files[0]); fileInput.value = ''; });

  $('btn-export').addEventListener('click', () => {
    if (!state.sys) return;
    const blob = new Blob([SLX.systemSvg(state.model, state.sys)], { type: 'image/svg+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = state.sys.path.map(flat).join('_').replace(/[^\w.-]+/g, '_') + '.svg';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });

  document.addEventListener('keydown', ev => {
    const typing = ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement;
    if (typing) {
      if (ev.key === 'Escape') { search.value = ''; search.blur(); if (state.model) renderTree(); }
      return;
    }
    if (!state.model || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.key === 'Escape') {
      if (state.selSid || state.selLine !== null) { state.selSid = null; state.selLine = null; applySelection(); }
      else if (state.sys.parent) go(state.sys.parent, { select: state.sys.block.sid });
    } else if (ev.key === 'Enter' && state.selSid) {
      const b = state.sys.bySid.get(state.selSid);
      if (b && b.system) go(b.system);
    } else if (ev.key === 'f' || ev.key === 'F' || ev.key === ' ') { ev.preventDefault(); fit(); }
    else if (ev.key === '+' || ev.key === '=') zoomAt(1.25);
    else if (ev.key === '-') zoomAt(0.8);
    else if (ev.key === '1') zoomAt(1 / state.view.k);
    else if (ev.key === '/') { ev.preventDefault(); search.focus(); }
  });

  window.addEventListener('hashchange', () => {
    if (!state.model) return;
    const sys = SLX.systemById(state.model, decodeURIComponent(location.hash.slice(1)));
    if (sys && sys !== state.sys) go(sys);
  });

  // Keep the same model point at the top-left when the window resizes.
  new ResizeObserver(() => { if (state.model) applyView(); }).observe(stage);

  // Drag and drop anywhere on the page
  let dragDepth = 0;
  const hasFiles = ev => ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', ev => { if (hasFiles(ev)) { dragDepth++; $('dropmask').hidden = false; ev.preventDefault(); } });
  window.addEventListener('dragover', ev => { if (hasFiles(ev)) ev.preventDefault(); });
  window.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) $('dropmask').hidden = true; });
  window.addEventListener('drop', ev => {
    if (!hasFiles(ev)) return;
    ev.preventDefault();
    dragDepth = 0;
    $('dropmask').hidden = true;
    openFile(ev.dataTransfer.files[0]);
  });

  renderSystemDetails();
  details.appendChild(el('div', 'muted', 'Open a model to see its structure and block parameters here.'));

  // When served over http(s), ?model=path/to/file.slx loads a model directly.
  const preset = new URLSearchParams(location.search).get('model');
  if (preset && location.protocol !== 'file:') {
    fetch(preset).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(buf => openBuffer(buf, preset)).catch(err => showError('Could not load ' + preset + ': ' + err.message));
  }
})(globalThis.SLX);
