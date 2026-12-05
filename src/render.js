// Renders one system (diagram level) to SVG markup. Pure string output, so it
// works without a DOM (e.g. for a future command-line exporter).
(function (SLX) {
  'use strict';
  const G = SLX.geometry;
  const f = SLX.num, esc = SLX.esc, text = SLX.svgText, textWidth = SLX.textWidth;

  // Library names of blocks whose BlockType differs from the name Simulink gives them.
  const AUTO_NAMES = {
    Saturate: ['Saturation'], DiscreteIntegrator: ['Discrete-Time Integrator'], Sum: ['Sum', 'Add', 'Subtract', 'Sum of Elements'],
    Product: ['Product', 'Divide', 'Product of Elements'], Inport: ['In', 'Inport'], Outport: ['Out', 'Outport'],
    SubSystem: ['Subsystem', 'Atomic Subsystem', 'Triggered Subsystem', 'Enabled Subsystem', 'Function-Call Subsystem'],
    Trigonometry: ['Trigonometric Function'], RelationalOperator: ['Relational Operator'], UnitDelay: ['Unit Delay'],
    ZeroOrderHold: ['Zero-Order Hold'], ManualSwitch: ['Manual Switch'], MultiPortSwitch: ['Multiport Switch'],
    DiscretePulseGenerator: ['Pulse Generator'], FromWorkspace: ['From Workspace'], ToWorkspace: ['To Workspace'],
    Logic: ['Logical Operator'], Math: ['Math Function'], DataTypeConversion: ['Data Type Conversion'],
    TransferFcn: ['Transfer Fcn'], RateTransition: ['Rate Transition'], BusCreator: ['Bus Creator'],
    BusSelector: ['Bus Selector'], Reference: [], TriggerPort: ['Trigger'], EnablePort: ['Enable'],
    Sin: ['Sine Wave'], Signum: ['Sign'], 'Lookup_n-D': ['n-D Lookup Table', '1-D Lookup Table', '2-D Lookup Table'],
    MinMax: ['MinMax', 'Min', 'Max'], DataStoreMemory: ['Data Store Memory'], DataStoreRead: ['Data Store Read'],
    DataStoreWrite: ['Data Store Write'], ModelReference: ['Model'], SFunction: ['S-Function'],
  };

  function isAutomaticName(block) {
    const name = block.name.replace(/\s+/g, ' ').trim().replace(/\d+$/, '');
    const cands = (AUTO_NAMES[block.type] || []).concat([block.type, block.type.replace(/([a-z])([A-Z])/g, '$1 $2')]);
    return cands.some(c => c.toLowerCase() === name.toLowerCase());
  }

  function nameVisible(model, block) {
    if (SLX.getParam(model, block, 'ShowName', 'on') === 'off') return false;
    if (block.params.ShowName === 'on') return true;
    if (model.params.HideAutomaticNames === 'on' && SLX.getParam(model, block, 'HideAutomaticName', 'on') !== 'off') {
      return !isAutomaticName(block);
    }
    return true;
  }

  function fontSize(model, block) {
    const v = parseFloat(SLX.getParam(model, block, 'FontSize', '10'));
    return v > 0 ? v : 10;
  }

  function stripHtml(s) {
    if (!/<\s*(html|!doctype|p|span|div|body)\b/i.test(s)) return s;
    return s.replace(/<style[\s\S]*?<\/style>/gi, '').replace(/<head[\s\S]*?<\/head>/gi, '')
      .replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n').trim();
  }

  function Bounds() {
    this.x0 = Infinity; this.y0 = Infinity; this.x1 = -Infinity; this.y1 = -Infinity;
  }
  Bounds.prototype.add = function (x, y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < this.x0) this.x0 = x; if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y; if (y > this.y1) this.y1 = y;
  };

  function renderBlock(model, block, bounds) {
    const r = G.rect(block);
    const o = G.orientation(model, block);
    bounds.add(r.x, r.y); bounds.add(r.x + r.w, r.y + r.h);
    const commented = block.params.Commented && block.params.Commented !== 'off';

    let s = '<g class="block' + (commented ? ' commented' : '') + (block.system ? ' has-system' : '') +
      '" data-sid="' + esc(block.sid) + '"' + (commented ? ' opacity="0.4"' : '') + '>';
    s += '<title>' + esc(block.name.replace(/\n/g, ' ') + ' (' + block.type + ')') + '</title>';
    if (SLX.getParam(model, block, 'DropShadow', 'off') === 'on') {
      s += '<rect x="' + f(r.x + 3) + '" y="' + f(r.y + 3) + '" width="' + f(r.w) + '" height="' + f(r.h) + '" fill="#000" opacity="0.35"/>';
    }
    s += SLX.drawBlock(model, block);

    if (nameVisible(model, block)) {
      const size = fontSize(model, block);
      const rows = block.name.split('\n');
      const lh = size * 1.2;
      const blockH = rows.length * lh;
      const alt = SLX.getParam(model, block, 'NamePlacement', 'normal') === 'alternate';
      const fg = SLX.color(SLX.getParam(model, block, 'ForegroundColor', 'black'), '#000000');
      const wMax = Math.max.apply(null, rows.map(t => textWidth(t, size)));
      let x, y, anchor = 'middle';
      if (o === 'right' || o === 'left') {
        x = r.x + r.w / 2;
        y = alt ? r.y - 3 - blockH / 2 : r.y + r.h + 3 + blockH / 2;
        bounds.add(x - wMax / 2, y - blockH / 2); bounds.add(x + wMax / 2, y + blockH / 2);
      } else {
        y = r.y + r.h / 2;
        if (alt) { x = r.x - 4; anchor = 'end'; bounds.add(x - wMax, y - blockH / 2); }
        else { x = r.x + r.w + 4; anchor = 'start'; bounds.add(x + wMax, y + blockH / 2); }
      }
      s += '<g class="block-name">' + text(x, y, block.name, { size, anchor, fill: fg }) + '</g>';
    }
    s += '<rect class="hit" x="' + f(r.x) + '" y="' + f(r.y) + '" width="' + f(r.w) + '" height="' + f(r.h) + '" fill="transparent"/>';
    return s + '</g>';
  }

  function arrowHead(from, to, color) {
    let dx = to[0] - from[0], dy = to[1] - from[1];
    const len = Math.hypot(dx, dy);
    if (len < 0.01) return '';
    dx /= len; dy /= len;
    const L = 7, W = 3.2;
    const bx = to[0] - dx * L, by = to[1] - dy * L;
    return '<polygon class="arrow" points="' + f(to[0]) + ',' + f(to[1]) + ' ' + f(bx - dy * W) + ',' + f(by + dx * W) + ' ' +
      f(bx + dy * W) + ',' + f(by - dx * W) + '" fill="' + color + '"/>';
  }

  function renderLine(model, sys, line, index, bounds) {
    const route = G.routeLine(model, sys, line);
    if (!route.paths.length) return '';
    let wires = '', heads = '', d = '';
    let anyOpen = false;
    for (const p of route.paths) {
      p.pts.forEach(q => bounds.add(q[0], q[1]));
      const seg = 'M' + p.pts.map(q => f(q[0]) + ' ' + f(q[1])).join('L');
      d += seg;
      const color = p.open ? '#d0021b' : '#000';
      wires += '<path class="wire" d="' + seg + '" fill="none" stroke="' + color + '"' + (p.open ? ' stroke-dasharray="4 3"' : '') + '/>';
      if (p.open) anyOpen = true;
      if (p.arrow) {
        // Direction from the last point that is distinct from the tip.
        const tip = p.pts[p.pts.length - 1];
        let k = p.pts.length - 2;
        while (k > 0 && Math.hypot(p.pts[k][0] - tip[0], p.pts[k][1] - tip[1]) < 0.5) k--;
        heads += arrowHead(p.pts[k], tip, color);
      }
    }
    let s = '<g class="line' + (anyOpen ? ' open' : '') + '" data-line="' + index + '">';
    s += '<path class="wire-hit" d="' + d + '" fill="none" stroke="transparent" stroke-width="9"/>';
    s += wires + heads;
    for (const q of route.dots) s += '<circle class="dot" cx="' + f(q[0]) + '" cy="' + f(q[1]) + '" r="2.5" fill="#000"/>';

    if (line.name) {
      const p = route.paths[0].pts;
      // Label sits beside the first segment that is long enough to carry it.
      let a = p[0], b = p[1];
      for (let i = 1; i < p.length; i++) {
        if (Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) >= 20) { a = p[i - 1]; b = p[i]; break; }
      }
      const label = line.name.replace(/^<|>$/g, '');
      const horizontal = Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]);
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      s += '<g class="line-name">' + (horizontal
        ? text(mx, my + 9, label, { size: 9, fill: '#000' })
        : text(mx + 5, my, label, { size: 9, anchor: 'start', fill: '#000' })) + '</g>';
      const w = textWidth(label, 9);
      bounds.add(mx - w / 2, my - 6); bounds.add(mx + w, my + 16);
    }
    return s + '</g>';
  }

  function renderAnnotation(model, a, bounds) {
    const P = n => (a.params[n] !== undefined ? a.params[n] : model.defaults.annotation[n]);
    const pos = SLX.parseVec(a.params.Position);
    if (pos.length < 2) return '';
    const isArea = P('AnnotationType') === 'area_annotation';
    const size = parseFloat(P('FontSize')) > 0 ? parseFloat(P('FontSize')) : 10;
    const label = stripHtml(a.params.Name || a.params.Text || '');
    const rows = label.split('\n');
    const lh = size * 1.2;
    const bgRaw = a.params.BackgroundColor;
    const bg = SLX.color(bgRaw, null);
    let fg = SLX.color(P('ForegroundColor'), '#000000');
    let s = '<g class="annotation' + (isArea ? ' area' : '') + '">';

    if (pos.length >= 4) {
      const x = pos[0], y = pos[1], w = pos[2] - pos[0], h = pos[3] - pos[1];
      bounds.add(x, y); bounds.add(x + w, y + h);
      if (isArea) {
        if (P('DropShadow') === 'on') s += '<rect x="' + f(x + 3) + '" y="' + f(y + 3) + '" width="' + f(w) + '" height="' + f(h) + '" fill="#000" opacity="0.18"/>';
        s += '<rect x="' + f(x) + '" y="' + f(y) + '" width="' + f(w) + '" height="' + f(h) + '" fill="' + (bg || '#f0f0f0') + '" stroke="#a9a9c6" stroke-width="0.75"/>';
        // Area titles are drawn in the area's own colour in the file; use a readable tone instead.
        if (label) s += text(x + 6, y + 4 + lh / 2 + (rows.length - 1) * lh / 2, label, { size, anchor: 'start', fill: '#4a4a6a', weight: 'bold' });
      } else {
        if (bg && bgRaw && String(bgRaw).toLowerCase() !== 'white') s += '<rect x="' + f(x) + '" y="' + f(y) + '" width="' + f(w) + '" height="' + f(h) + '" fill="' + bg + '"/>';
        const ha = P('HorizontalAlignment') || 'center';
        const anchor = ha === 'left' ? 'start' : ha === 'right' ? 'end' : 'middle';
        const tx = ha === 'left' ? x + 2 : ha === 'right' ? x + w - 2 : x + w / 2;
        const va = P('VerticalAlignment') || 'middle';
        const blockH = rows.length * lh;
        const ty = va === 'top' ? y + blockH / 2 + 1 : va === 'bottom' ? y + h - blockH / 2 - 1 : y + h / 2;
        s += text(tx, ty, label, { size, anchor, fill: fg });
      }
    } else {
      // Older releases store only an anchor point (top centre of the text).
      const w = Math.max.apply(null, rows.map(t => textWidth(t, size)));
      const blockH = rows.length * lh;
      bounds.add(pos[0] - w / 2, pos[1]); bounds.add(pos[0] + w / 2, pos[1] + blockH);
      if (bg && bgRaw && String(bgRaw).toLowerCase() !== 'white') {
        s += '<rect x="' + f(pos[0] - w / 2 - 2) + '" y="' + f(pos[1]) + '" width="' + f(w + 4) + '" height="' + f(blockH) + '" fill="' + bg + '"/>';
      }
      s += text(pos[0], pos[1] + blockH / 2, label, { size, fill: fg });
    }
    return s + '</g>';
  }

  const zOf = o => parseFloat(o.params.ZOrder) || 0;

  /**
   * @returns {{content:string, bounds:{x:number,y:number,w:number,h:number}, background:string}}
   */
  SLX.renderSystem = function (model, sys) {
    G.prepareSystem(model, sys);
    const bounds = new Bounds();
    let areas = '', notes = '', lines = '', blocks = '';

    for (const a of sys.annotations.slice().sort((p, q) => zOf(p) - zOf(q))) {
      const P = a.params.AnnotationType !== undefined ? a.params.AnnotationType : model.defaults.annotation.AnnotationType;
      const svg = renderAnnotation(model, a, bounds);
      if (P === 'area_annotation') areas += svg; else notes += svg;
    }
    sys.lines.forEach((l, i) => { lines += renderLine(model, sys, l, i, bounds); });
    for (const b of sys.blocks.slice().sort((p, q) => zOf(p) - zOf(q))) blocks += renderBlock(model, b, bounds);

    if (!Number.isFinite(bounds.x0)) { bounds.x0 = 0; bounds.y0 = 0; bounds.x1 = 200; bounds.y1 = 100; }
    const m = 30;
    const screen = sys.params.ScreenColor !== undefined ? sys.params.ScreenColor : model.defaults.system.ScreenColor;
    return {
      content: '<g font-family="Helvetica, Arial, sans-serif" stroke-linejoin="round">' + areas + lines + blocks + notes + '</g>',
      bounds: { x: bounds.x0 - m, y: bounds.y0 - m, w: bounds.x1 - bounds.x0 + 2 * m, h: bounds.y1 - bounds.y0 + 2 * m },
      background: SLX.color(screen, '#ffffff'),
    };
  };

  /** Standalone SVG document for one system. */
  SLX.systemSvg = function (model, sys) {
    const r = SLX.renderSystem(model, sys);
    const b = r.bounds;
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + [b.x, b.y, b.w, b.h].map(f).join(' ') +
      '" width="' + f(b.w) + '" height="' + f(b.h) + '"><rect x="' + f(b.x) + '" y="' + f(b.y) + '" width="' + f(b.w) +
      '" height="' + f(b.h) + '" fill="' + r.background + '"/>' + r.content + '</svg>';
  };
})(globalThis.SLX = globalThis.SLX || {});
