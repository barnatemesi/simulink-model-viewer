// Block appearance. Simulink draws block icons in code rather than storing them,
// so each block type gets a small drawing routine here; unknown types fall back
// to a labelled rectangle.
(function (SLX) {
  'use strict';
  const G = SLX.geometry;

  const NAMED = {
    black: '#000000', white: '#ffffff', red: '#ff0000', green: '#00ff00', blue: '#0000ff',
    cyan: '#00ffff', magenta: '#ff00ff', yellow: '#ffff00', gray: '#808080', grey: '#808080',
    lightblue: '#aeeaff', orange: '#ff8000', darkgreen: '#008000', automatic: null,
  };

  /** Simulink colour ("red" or "[r, g, b]") -> CSS colour. */
  SLX.color = function (v, fallback) {
    if (v == null || v === '') return fallback;
    const s = String(v).trim();
    if (s[0] === '[') {
      const c = SLX.parseVec(s);
      if (c.length >= 3) return 'rgb(' + c.slice(0, 3).map(x => Math.round(Math.max(0, Math.min(1, x)) * 255)).join(',') + ')';
      return fallback;
    }
    const n = NAMED[s.toLowerCase()];
    return n || fallback;
  };

  const esc = (SLX.esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'));
  const f = (SLX.num = v => String(Math.round(v * 100) / 100));
  const textWidth = (SLX.textWidth = (s, size) => {
    let w = 0;
    for (const ch of String(s)) w += /[ilI.,:;|!'\[\]() tfjr]/.test(ch) ? 0.3 : /[mwMW@]/.test(ch) ? 0.85 : /[A-Z0-9_]/.test(ch) ? 0.64 : 0.54;
    return w * size;
  });

  /** Multi-line text, vertically centred on y. */
  function text(x, y, s, o) {
    o = o || {};
    const size = o.size || 10;
    const rows = String(s).split('\n');
    const lh = size * 1.2;
    let out = '';
    rows.forEach((row, i) => {
      out += '<text x="' + f(x) + '" y="' + f(y + (i - (rows.length - 1) / 2) * lh) + '" font-size="' + f(size) +
        '" text-anchor="' + (o.anchor || 'middle') + '" dominant-baseline="central" fill="' + (o.fill || '#000') + '"' +
        (o.weight ? ' font-weight="' + o.weight + '"' : '') + (o.italic ? ' font-style="italic"' : '') +
        '>' + esc(row) + '</text>';
    });
    return out;
  }
  SLX.svgText = text;

  // Text that must fit inside a block: fall back to `alt`, then shrink, then truncate.
  function fit(c, s, o) {
    o = o || {};
    s = String(s == null ? '' : s).trim();
    const maxW = o.maxW || Math.max(8, c.w - 6);
    let size = o.size || 10;
    if (textWidth(s, size) > maxW && o.alt) s = o.alt;
    while (textWidth(s, size) > maxW && size > 7) size -= 0.5;
    if (textWidth(s, size) > maxW) {
      while (s.length > 1 && textWidth(s + '…', size) > maxW) s = s.slice(0, -1);
      s += '…';
    }
    return text(o.x !== undefined ? o.x : c.cx, o.y !== undefined ? o.y : c.cy, s, { size, fill: c.fg, anchor: o.anchor });
  }

  const frame = c => '<rect x="' + f(c.x) + '" y="' + f(c.y) + '" width="' + f(c.w) + '" height="' + f(c.h) +
    '" fill="' + c.bg + '" stroke="' + c.fg + '"/>';

  // Polyline in block-relative units (0..1, y down).
  function poly(c, pts, extra) {
    return '<polyline points="' + pts.map(p => f(c.x + p[0] * c.w) + ',' + f(c.y + p[1] * c.h)).join(' ') +
      '" fill="none" stroke="' + c.fg + '"' + (extra || '') + '/>';
  }
  const line = (x1, y1, x2, y2, stroke, extra) => '<line x1="' + f(x1) + '" y1="' + f(y1) + '" x2="' + f(x2) + '" y2="' + f(y2) +
    '" stroke="' + stroke + '"' + (extra || '') + '/>';

  function fraction(c, num, den) {
    const wNum = textWidth(num, 10), wDen = textWidth(den, 10);
    const hw = Math.min(Math.max(wNum, wDen) / 2 + 2, c.w / 2 - 2);
    return frame(c) + fit(c, num, { y: c.cy - 7 }) + line(c.cx - hw, c.cy, c.cx + hw, c.cy, c.fg) + fit(c, den, { y: c.cy + 7 });
  }

  const labelled = (c, s, alt) => frame(c) + fit(c, s, { alt });

  function inPort(c, i) { return G.portPos(c.model, c.b, 'in', i); }
  function outPort(c, i) { return G.portPos(c.model, c.b, 'out', i); }

  // Labels just inside the block next to each input port ("+", "-", "1", names...).
  function portLabels(c, type, labels, o) {
    o = o || {};
    let out = '';
    labels.forEach((s, i) => {
      if (s == null || s === '') return;
      const p = G.portPos(c.model, c.b, type, i + 1);
      const d = o.inset || 4;
      const size = o.size || 9;
      let anchor = 'middle', x = p.x - p.nx * d, y = p.y - p.ny * d;
      if (p.nx < -0.5) anchor = 'start'; else if (p.nx > 0.5) anchor = 'end';
      else y = p.y - p.ny * (d + size * 0.45);
      if (o.centered) { anchor = 'middle'; x = p.x - p.nx * d; y = p.y - p.ny * d; }
      out += text(x, y, s, { size, anchor, fill: c.fg });
    });
    return out;
  }

  function switchIcon(c, fromPort) {
    const po = outPort(c, 1), pi = inPort(c, fromPort);
    const k = Math.min(c.w, c.h) * 0.22;
    const a = [pi.x - pi.nx * k, pi.y - pi.ny * k], b = [po.x - po.nx * k, po.y - po.ny * k];
    let s = frame(c);
    const n = G.portCounts(c.model, c.b).in;
    for (let i = 1; i <= n; i++) {
      const p = inPort(c, i);
      s += line(p.x, p.y, p.x - p.nx * k, p.y - p.ny * k, c.fg);
      s += '<circle cx="' + f(p.x - p.nx * k) + '" cy="' + f(p.y - p.ny * k) + '" r="1.5" fill="' + c.bg + '" stroke="' + c.fg + '"/>';
    }
    s += line(po.x, po.y, b[0], b[1], c.fg) + line(a[0], a[1], b[0], b[1], c.fg);
    s += '<circle cx="' + f(b[0]) + '" cy="' + f(b[1]) + '" r="1.5" fill="' + c.bg + '" stroke="' + c.fg + '"/>';
    return s;
  }

  function subsystemPortNames(c) {
    const sys = c.b.system;
    const res = { in: [], out: [] };
    if (!sys) return res;
    for (const blk of sys.blocks) {
      const kind = blk.type === 'Inport' ? 'in' : blk.type === 'Outport' ? 'out' : null;
      if (!kind) continue;
      const idx = parseInt(SLX.getParam(c.model, blk, 'Port', '1'), 10) || 1;
      res[kind][idx - 1] = blk.name.replace(/\s*\n\s*/g, ' ');
    }
    return res;
  }

  const SIMPLE = {
    Abs: '|u|', Signum: 'sign', Sqrt: '√u', DataTypeConversion: 'Convert', RateTransition: 'RT',
    Derivative: 'du/dt', Stop: 'STOP', Merge: 'Merge', Fcn: 'f(u)', Lookup: '1-D T(u)', 'Lookup_n-D': 'n-D T(u)',
    Lookup2D: '2-D T(u)', Interpolation_n_D: 'n-D T(k,f)', DeadZone: 'dead zone', Quantizer: 'quant',
    RateLimiter: 'rate lim', Backlash: 'backlash', Relay: 'relay', Assertion: 'assert', Width: 'width',
    Concatenate: 'concat', Reshape: 'reshape', Selector: 'select', Assignment: 'assign', DotProduct: '·',
    DataTypeDuplicate: 'same DT', SignalConversion: 'copy', SignalSpecification: 'spec', InitialCondition: '[IC]',
    HitCross: 'hit', DigitalClock: '12:34', PermuteDimensions: 'permute', Squeeze: 'squeeze',
    ActionPort: 'Action', ResetPort: 'Reset', If: 'if', SwitchCase: 'case', MATLABFcn: 'MATLAB\nFunction',
  };

  const DRAW = {
    Inport(c) {
      return '<rect x="' + f(c.x) + '" y="' + f(c.y) + '" width="' + f(c.w) + '" height="' + f(c.h) + '" rx="' + f(Math.min(c.w, c.h) / 2) +
        '" fill="' + c.bg + '" stroke="' + c.fg + '"/>' + fit(c, c.P('Port', '1'));
    },
    Constant: c => labelled(c, c.P('Value', '1'), '-C-'),
    Gain(c) {
      const { x, y, w, h, cx, cy } = c;
      const pts = c.o === 'right' ? [[x, y], [x + w, cy], [x, y + h]]
        : c.o === 'left' ? [[x + w, y], [x, cy], [x + w, y + h]]
          : c.o === 'down' ? [[x, y], [x + w, y], [cx, y + h]]
            : [[x, y + h], [x + w, y + h], [cx, y]];
      const horiz = c.o === 'right' || c.o === 'left';
      const tx = c.o === 'right' ? cx - w / 6 : c.o === 'left' ? cx + w / 6 : cx;
      const ty = c.o === 'down' ? cy - h / 6 : c.o === 'up' ? cy + h / 6 : cy;
      return '<polygon points="' + pts.map(p => f(p[0]) + ',' + f(p[1])).join(' ') + '" fill="' + c.bg + '" stroke="' + c.fg + '"/>' +
        fit(c, c.P('Gain', '1'), { alt: '-K-', x: tx, y: ty, maxW: (horiz ? w : w * 0.7) * 0.6 });
    },
    Sum(c) {
      const slots = G.sumSlots(c.model, c.b).filter(s => s !== '|').map(s => s === '-' ? '−' : s);
      if (G.isRoundSum(c.model, c.b)) {
        return '<ellipse cx="' + f(c.cx) + '" cy="' + f(c.cy) + '" rx="' + f(c.w / 2) + '" ry="' + f(c.h / 2) +
          '" fill="' + c.bg + '" stroke="' + c.fg + '"/>' +
          portLabels(c, 'in', slots, { inset: Math.min(c.w, c.h) * 0.27, size: Math.min(9, c.h * 0.42), centered: true });
      }
      return frame(c) + portLabels(c, 'in', slots, { inset: 6, size: 10, centered: true });
    },
    Product(c) {
      const inputs = String(c.P('Inputs', '2')).trim();
      if (/\//.test(inputs)) {
        const signs = inputs.split('').filter(s => s === '*' || s === '/').map(s => s === '*' ? '×' : '÷');
        return frame(c) + portLabels(c, 'in', signs, { inset: 6, size: 10, centered: true });
      }
      return frame(c) + text(c.cx, c.cy, '×', { size: Math.min(16, c.h * 0.6), fill: c.fg });
    },
    Mux(c) {
      const bar = c.P('DisplayOption', 'none') === 'bar' || c.b.type === 'BusCreator' || c.b.type === 'BusSelector';
      if (bar) return '<rect x="' + f(c.x) + '" y="' + f(c.y) + '" width="' + f(c.w) + '" height="' + f(c.h) + '" fill="' + c.fg + '" stroke="' + c.fg + '"/>';
      return frame(c);
    },
    From(c) {
      const vis = c.P('TagVisibility', 'local');
      const tag = c.P('GotoTag', 'A');
      return frame(c) + fit(c, vis === 'scoped' ? '{' + tag + '}' : '[' + tag + ']');
    },
    SubSystem(c) {
      let s = frame(c);
      const mask = c.b.mask;
      let icon = '';
      if (mask && mask.display) {
        icon = SLX.maskIcon(mask.display, (mask.displayAttrs.IconUnits || 'autoscale').toLowerCase(), c, c.fg);
        s += icon;
      }
      const sf = c.P('SFBlockType', 'NONE');
      if (!mask || !mask.display) {
        const names = subsystemPortNames(c);
        const counts = G.portCounts(c.model, c.b);
        const maxIn = Math.max(0, c.w / 2 - 6), maxOut = maxIn;
        const clip = (arr, maxW) => arr.map(n => {
          if (!n) return n;
          while (n.length > 2 && textWidth(n, 9) > maxW) n = n.slice(0, -2) + '…';
          return n;
        });
        s += portLabels(c, 'in', clip(names.in.slice(0, counts.in), maxIn)) + portLabels(c, 'out', clip(names.out.slice(0, counts.out), maxOut));
        if (sf && sf !== 'NONE' && !names.in.length && !names.out.length) s += fit(c, sf);
      }
      // Trigger / enable symbols at the control ports
      const pc = G.portCounts(c.model, c.b);
      for (let i = 1; i <= (pc.trigger || 0); i++) {
        const p = G.portPos(c.model, c.b, 'trigger', i);
        const bx = p.x - p.nx * 9, by = p.y - p.ny * 9;
        s += '<polyline points="' + [[-4, 4], [0, 4], [0, -4], [4, -4]].map(q => f(bx + q[0]) + ',' + f(by + q[1])).join(' ') +
          '" fill="none" stroke="' + c.fg + '"/>';
      }
      for (let i = 1; i <= (pc.enable || 0); i++) {
        const p = G.portPos(c.model, c.b, 'enable', i);
        const bx = p.x - p.nx * 9, by = p.y - p.ny * 9;
        s += '<polyline points="' + [[-5, 4], [-2, 4], [-2, -4], [2, -4], [2, 4], [5, 4]].map(q => f(bx + q[0]) + ',' + f(by + q[1])).join(' ') +
          '" fill="none" stroke="' + c.fg + '"/>';
      }
      return s;
    },
    Scope(c) {
      const ix = c.x + c.w * 0.17, iy = c.y + c.h * 0.14, iw = c.w * 0.66, ih = c.h * 0.5;
      return frame(c) + '<rect x="' + f(ix) + '" y="' + f(iy) + '" width="' + f(iw) + '" height="' + f(ih) + '" rx="1.5" fill="#fff" stroke="' + c.fg + '"/>';
    },
    Display: c => frame(c),
    Integrator: c => fraction(c, '1', 's'),
    DiscreteIntegrator: c => fraction(c, 'K Ts', 'z-1'),
    UnitDelay: c => fraction(c, '1', 'z'),
    TransferFcn: c => fraction(c, 'num(s)', 'den(s)'),
    DiscreteTransferFcn: c => fraction(c, 'num(z)', 'den(z)'),
    DiscreteFilter: c => fraction(c, 'num(z)', 'den(z)'),
    StateSpace: c => labelled(c, "x' = Ax+Bu\ny = Cx+Du", 'ss'),
    Delay: c => labelled(c, 'z^-' + c.P('DelayLength', '1'), 'z^-N'),
    Memory: c => frame(c) + poly(c, [[0.2, 0.72], [0.45, 0.72], [0.45, 0.28], [0.8, 0.28]]),
    ZeroOrderHold: c => frame(c) + poly(c, [[0.15, 0.8], [0.15, 0.6], [0.38, 0.6], [0.38, 0.4], [0.62, 0.4], [0.62, 0.2], [0.85, 0.2]]),
    Saturate: c => frame(c) + line(c.x + c.w * 0.5, c.y + c.h * 0.15, c.x + c.w * 0.5, c.y + c.h * 0.85, c.fg, ' stroke-opacity="0.35"') +
      line(c.x + c.w * 0.12, c.cy, c.x + c.w * 0.88, c.cy, c.fg, ' stroke-opacity="0.35"') +
      poly(c, [[0.15, 0.75], [0.35, 0.75], [0.65, 0.25], [0.85, 0.25]]),
    Step: c => frame(c) + poly(c, [[0.2, 0.75], [0.5, 0.75], [0.5, 0.25], [0.8, 0.25]]),
    Ramp: c => frame(c) + poly(c, [[0.15, 0.8], [0.4, 0.8], [0.85, 0.2]]),
    DiscretePulseGenerator: c => frame(c) + poly(c, [[0.12, 0.7], [0.28, 0.7], [0.28, 0.3], [0.5, 0.3], [0.5, 0.7], [0.72, 0.7], [0.72, 0.3], [0.88, 0.3]]),
    Sin(c) {
      const pts = [];
      for (let i = 0; i <= 24; i++) pts.push([0.15 + 0.7 * i / 24, 0.5 - 0.3 * Math.sin(2 * Math.PI * i / 24)]);
      return frame(c) + poly(c, pts);
    },
    Clock(c) {
      const r = Math.min(c.w, c.h) * 0.36;
      return frame(c) + '<circle cx="' + f(c.cx) + '" cy="' + f(c.cy) + '" r="' + f(r) + '" fill="none" stroke="' + c.fg + '"/>' +
        line(c.cx, c.cy, c.cx, c.cy - r * 0.75, c.fg) + line(c.cx, c.cy, c.cx + r * 0.55, c.cy, c.fg);
    },
    Terminator(c) {
      const p = inPort(c, 1);
      const tx = -p.ny, ty = p.nx; // tangent to the port side
      const k = Math.min(c.w, c.h) * 0.3;
      return line(p.x, p.y, c.cx, c.cy, c.fg) +
        line(c.cx + tx * k, c.cy + ty * k, c.cx - tx * k, c.cy - ty * k, c.fg, ' stroke-width="3"');
    },
    Ground(c) {
      const p = outPort(c, 1);
      const tx = -p.ny, ty = p.nx;
      const k = Math.min(c.w, c.h) * 0.3;
      let s = line(p.x, p.y, c.cx, c.cy, c.fg);
      [1, 0.65, 0.3].forEach((m, i) => {
        const ox = c.cx - p.nx * i * 3, oy = c.cy - p.ny * i * 3;
        s += line(ox + tx * k * m, oy + ty * k * m, ox - tx * k * m, oy - ty * k * m, c.fg);
      });
      return s;
    },
    Trigonometry: c => labelled(c, c.P('Operator', 'sin')),
    Math: c => labelled(c, c.P('Operator', 'exp')),
    Rounding: c => labelled(c, c.P('Operator', 'floor')),
    MinMax: c => labelled(c, c.P('Function', 'min')),
    RelationalOperator: c => labelled(c, c.P('Operator', '>=')),
    Logic: c => labelled(c, c.P('Operator', 'AND')),
    Bias(c) {
      const b = String(c.P('Bias', '0')).trim();
      return labelled(c, 'u' + (b[0] === '-' ? b : '+' + b), 'u+b');
    },
    FromWorkspace: c => labelled(c, c.P('VariableName', 'simin')),
    ToWorkspace: c => labelled(c, c.P('VariableName', 'simout')),
    FromFile: c => labelled(c, c.P('FileName', 'untitled.mat')),
    ToFile: c => labelled(c, c.P('Filename', 'untitled.mat')),
    DataStoreMemory: c => labelled(c, c.P('DataStoreName', 'A')),
    DataStoreRead: c => labelled(c, c.P('DataStoreName', 'A')),
    DataStoreWrite: c => labelled(c, c.P('DataStoreName', 'A')),
    ModelReference: c => labelled(c, String(c.P('ModelName', c.P('ModelNameDialog', 'model'))).replace(/\.slx$|\.mdl$/i, '')),
    'S-Function': c => labelled(c, c.P('FunctionName', 'system')),
    ManualSwitch: c => switchIcon(c, String(c.P('CurrentSetting', c.P('sw', '1'))) === '1' ? 1 : 2),
    Switch: c => switchIcon(c, 1),
    MultiPortSwitch(c) {
      const n = G.portCounts(c.model, c.b).in;
      const labels = [''];
      for (let i = 1; i < n; i++) labels.push(String(i));
      return frame(c) + portLabels(c, 'in', labels, { size: 8 });
    },
    TriggerPort: c => frame(c) + poly(c, [[0.25, 0.75], [0.5, 0.75], [0.5, 0.25], [0.75, 0.25]]),
    EnablePort: c => frame(c) + poly(c, [[0.2, 0.7], [0.35, 0.7], [0.35, 0.3], [0.65, 0.3], [0.65, 0.7], [0.8, 0.7]]),
    Reference(c) {
      const st = c.P('SourceType', '');
      if (st === 'Compare To Constant') return labelled(c, c.P('relop', '<=') + ' ' + c.P('const', '0'), st);
      if (st === 'Compare To Zero') return labelled(c, c.P('relop', '<=') + ' 0', st);
      let label = st;
      if (!label) {
        const src = String(c.P('SourceBlock', '')).replace(/\n/g, ' ');
        label = src.slice(src.lastIndexOf('/') + 1);
      }
      let s = frame(c);
      if (c.b.mask && c.b.mask.display) {
        const icon = SLX.maskIcon(c.b.mask.display, (c.b.mask.displayAttrs.IconUnits || 'autoscale').toLowerCase(), c, c.fg);
        if (icon) return s + icon;
      }
      return s + fit(c, label || 'Library link');
    },
  };
  DRAW.Outport = DRAW.Inport;
  DRAW.Goto = DRAW.From;
  DRAW.Demux = DRAW.Mux;
  DRAW.BusCreator = DRAW.Mux;
  DRAW.BusSelector = DRAW.Mux;
  DRAW.SFunction = DRAW['S-Function'];
  DRAW.Saturation = DRAW.Saturate;

  /** SVG markup for one block's icon (no name label). */
  SLX.drawBlock = function (model, block) {
    const r = G.rect(block);
    const c = {
      model, b: block,
      x: r.x, y: r.y, w: r.w, h: r.h, cx: r.x + r.w / 2, cy: r.y + r.h / 2,
      o: G.orientation(model, block),
      fg: SLX.color(SLX.getParam(model, block, 'ForegroundColor', 'black'), '#000000'),
      bg: SLX.color(SLX.getParam(model, block, 'BackgroundColor', 'white'), '#ffffff'),
      P: (n, d) => { const v = SLX.getParam(model, block, n); return v === undefined ? d : v; },
    };
    try {
      const fn = DRAW[block.type];
      if (fn) return fn(c);
      if (SIMPLE[block.type]) return labelled(c, SIMPLE[block.type]);
      return labelled(c, block.type.replace(/([a-z])([A-Z])/g, '$1 $2'));
    } catch (e) {
      return frame(c) + fit(c, block.type);
    }
  };
})(globalThis.SLX = globalThis.SLX || {});
