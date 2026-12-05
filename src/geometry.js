// Block geometry: orientation, port counts, port positions and line routing.
// Simulink does not store port positions; they are re-derived here from the
// block rectangle, its orientation and its port counts.
(function (SLX) {
  'use strict';
  const G = (SLX.geometry = {});

  const PORT_KEYS = ['in', 'out', 'enable', 'trigger', 'state', 'lconn', 'rconn', 'ifaction', 'reset'];
  const TOP_PORTS = ['enable', 'trigger', 'ifaction', 'reset', 'state'];

  const SOURCES = new Set(['Constant', 'Inport', 'InportShadow', 'From', 'Step', 'Clock', 'DigitalClock',
    'DiscretePulseGenerator', 'FromWorkspace', 'FromFile', 'FromSpreadsheet', 'Ground', 'SignalGenerator',
    'Sin', 'Ramp', 'RandomNumber', 'UniformRandomNumber', 'BandLimitedWhiteNoise', 'DataStoreRead',
    'SignalBuilder', 'Chirp', 'Counter', 'RepeatingSequence']);
  const SINKS = new Set(['Outport', 'Goto', 'Terminator', 'Scope', 'Display', 'ToWorkspace', 'ToFile',
    'Stop', 'DataStoreWrite', 'Assertion', 'XYGraph', 'FloatingScope']);
  const PORTLESS = new Set(['TriggerPort', 'EnablePort', 'ActionPort', 'ResetPort', 'DataStoreMemory',
    'GotoTagVisibility', 'StateEnablePort', 'EventListener', 'ArgIn', 'ArgOut']);

  function countList(s, fallback) {
    if (s == null) return fallback;
    s = String(s).trim();
    if (/^\d+$/.test(s)) return parseInt(s, 10);
    if (/^[\s|+\-*\/]+$/.test(s)) return s.replace(/[|\s]/g, '').length;
    const v = SLX.parseVec(s);
    return v.length || fallback;
  }

  G.rect = function (block) {
    const p = SLX.parseVec(block.params.Position);
    if (p.length < 4) return { x: 0, y: 0, w: 30, h: 30 };
    return { x: p[0], y: p[1], w: p[2] - p[0], h: p[3] - p[1] };
  };

  /** 'right' | 'left' | 'down' | 'up' — the direction signals flow through the block. */
  G.orientation = function (model, block) {
    if (block._orient) return block._orient;
    let o = block.params.Orientation;
    if (!o) {
      const rot = parseInt(SLX.getParam(model, block, 'BlockRotation', '0'), 10) || 0;
      const mirror = SLX.getParam(model, block, 'BlockMirror', 'off') === 'on';
      // BlockRotation is counter-clockwise; verified against line data: 270 -> inputs at the bottom.
      if (rot === 270) o = mirror ? 'down' : 'up';
      else if (rot === 90) o = mirror ? 'up' : 'down';
      else if (rot === 180) o = mirror ? 'right' : 'left';
      else o = mirror ? 'left' : 'right';
    }
    return (block._orient = o);
  };

  G.isRoundSum = function (model, block) {
    return block.type === 'Sum' && SLX.getParam(model, block, 'IconShape', 'rectangular') === 'round';
  };

  G.portCounts = function (model, block) {
    if (block._ports) return block._ports;
    const c = { in: 1, out: 1, enable: 0, trigger: 0, state: 0, lconn: 0, rconn: 0, ifaction: 0, reset: 0 };
    const P = n => SLX.getParam(model, block, n);
    if (block.params.Ports !== undefined) {
      const v = SLX.parseVec(block.params.Ports);
      c.in = 0; c.out = 0;
      v.forEach((n, i) => { if (PORT_KEYS[i]) c[PORT_KEYS[i]] = n; });
    } else {
      const t = block.type;
      if (SOURCES.has(t)) c.in = 0;
      else if (SINKS.has(t)) c.out = 0;
      else if (PORTLESS.has(t)) { c.in = 0; c.out = 0; }
      if (t === 'Mux' || t === 'BusCreator' || t === 'Merge' || t === 'MinMax' || t === 'Logic') c.in = countList(P('Inputs'), t === 'MinMax' ? 1 : 2);
      else if (t === 'Demux') c.out = countList(P('Outputs'), 2);
      else if (t === 'Sum' || t === 'Product') c.in = countList(P('Inputs'), 2);
      else if (t === 'Scope') c.in = countList(P('NumInputPorts'), 1);
      else if (t === 'MultiPortSwitch') c.in = countList(P('Inputs'), 3) + 1;
      else if (t === 'Switch') c.in = 3;
      else if (t === 'ManualSwitch' || t === 'RelationalOperator') c.in = 2;
    }
    return (block._ports = c);
  };

  // Make sure every port a line refers to exists, even if our defaults undercount.
  G.prepareSystem = function (model, sys) {
    if (sys._prepared) return;
    sys._prepared = true;
    const bump = end => {
      if (!end) return;
      const b = sys.bySid.get(end.sid);
      if (!b) return;
      const c = G.portCounts(model, b);
      if (c[end.type] === undefined) c[end.type] = 0;
      if (c[end.type] < end.index) c[end.type] = end.index;
    };
    const walk = l => { bump(l.src); bump(l.dst); l.branches.forEach(walk); };
    sys.lines.forEach(walk);
  };

  // Offset of port i (1-based) of n along a side of the given length. Simulink
  // centres the ports and rounds their spacing to a multiple of 5 px (halves round
  // down); the resulting position is then snapped to the 5 px grid (see portPos).
  // Both rules were derived from line data in real models.
  function spread(len, n, i) {
    let sp = len / n;
    if (sp >= 5) sp = 5 * Math.ceil(sp / 5 - 0.5);
    return len / 2 + (i - (n + 1) / 2) * sp;
  }
  const snap5 = v => Math.floor(v / 5 + 0.5) * 5;

  /** Slot layout of a Sum block's "Inputs" string, e.g. "|+-" -> ['|','+','-']. */
  G.sumSlots = function (model, block) {
    const s = String(SLX.getParam(model, block, 'Inputs', '++')).trim();
    if (/^\d+$/.test(s)) return new Array(parseInt(s, 10)).fill('+');
    return s.split('').filter(ch => ch !== ' ');
  };

  /**
   * Position of a port in diagram coordinates, plus its outward normal.
   * @returns {{x:number,y:number,nx:number,ny:number}}
   */
  G.portPos = function (model, block, type, index) {
    const r = G.rect(block);
    const o = G.orientation(model, block);
    const horiz = o === 'right' || o === 'left';
    const cw = horiz ? r.w : r.h, ch = horiz ? r.h : r.w;
    const c = G.portCounts(model, block);
    let px, py, nx, ny;
    let snap = 'side'; // which canonical axis the port was spread along: 'side' (y), 'top' (x) or null

    if (type === 'in' || type === 'lconn') {
      px = 0; nx = -1; ny = 0;
      if (type === 'in' && G.isRoundSum(model, block)) {
        // Inputs sit on the left half of the circle, top -> left -> bottom, one per slot.
        const slots = G.sumSlots(model, block);
        let seen = 0, slot = 0;
        for (let k = 0; k < slots.length; k++) {
          if (slots[k] !== '|' && ++seen === index) { slot = k; break; }
        }
        const a = slots.length > 1 ? Math.PI / 2 + Math.PI * slot / (slots.length - 1) : Math.PI;
        snap = null;
        nx = Math.cos(a); ny = -Math.sin(a);
        px = cw / 2 + (cw / 2) * nx;
        py = ch / 2 + (ch / 2) * ny;
      } else {
        py = spread(ch, Math.max(c[type], index, 1), index);
      }
    } else if (type === 'out' || type === 'rconn') {
      px = cw; nx = 1; ny = 0;
      py = spread(ch, Math.max(c[type], index, 1), index);
    } else {
      // Control ports (enable, trigger, ...) share the top edge.
      let total = 0, pos = 0;
      for (const k of TOP_PORTS) {
        if (k === type) pos = total + index;
        total += c[k] || 0;
      }
      if (!pos) { pos = total + 1; total += 1; }
      px = spread(cw, Math.max(total, 1), pos); py = 0; nx = 0; ny = -1;
      snap = 'top';
    }

    let x, y, ox, oy;
    if (o === 'right') { x = px; y = py; ox = nx; oy = ny; }
    else if (o === 'left') { x = cw - px; y = py; ox = -nx; oy = ny; }
    else if (o === 'down') { x = py; y = px; ox = ny; oy = nx; }
    else { x = py; y = cw - px; ox = ny; oy = -nx; }
    x += r.x; y += r.y;
    // Canonical y maps to diagram y for horizontal blocks and to x for rotated ones.
    if (snap) {
      if ((snap === 'side') === horiz) y = snap5(y); else x = snap5(x);
    }
    return { x, y, nx: ox, ny: oy };
  };

  /**
   * Resolve a line (with its branches) to polylines in diagram coordinates.
   * @returns {{paths: Array<{pts:number[][], arrow:boolean, open:boolean, dst:object}>, dots:number[][]}}
   */
  G.routeLine = function (model, sys, line) {
    G.prepareSystem(model, sys);
    const out = { paths: [], dots: [] };
    const endPos = end => {
      const b = end && sys.bySid.get(end.sid);
      return b ? G.portPos(model, b, end.type, end.index) : null;
    };

    function walk(node, start, isRoot) {
      const pts = [];
      let cur = start;
      let rel = node.points;
      if (!cur) {
        // No source: the first point is absolute.
        if (!rel.length) return;
        cur = rel[0].slice();
        rel = rel.slice(1);
      }
      pts.push(cur);
      for (const p of rel) {
        cur = [cur[0] + p[0], cur[1] + p[1]];
        pts.push(cur);
      }
      const e = endPos(node.dst);
      if (e) pts.push([e.x, e.y]);
      const open = (!e && !node.branches.length) || (isRoot && !start);
      if (pts.length > 1) out.paths.push({ pts, arrow: !!e, open, dst: node.dst });
      if (node.branches.length) {
        out.dots.push(cur);
        for (const b of node.branches) walk(b, cur, false);
      }
    }

    const s = endPos(line.src);
    walk(line, s ? [s.x, s.y] : null, true);
    return out;
  };

  /** Lines whose final segment is slightly skewed — a sign of a wrong port position. */
  G.diagnose = function (model) {
    const bad = [];
    let total = 0;
    for (const sys of model.systems) {
      for (const line of sys.lines) {
        for (const path of G.routeLine(model, sys, line).paths) {
          for (let i = 1; i < path.pts.length; i++) {
            total++;
            const dx = Math.abs(path.pts[i][0] - path.pts[i - 1][0]);
            const dy = Math.abs(path.pts[i][1] - path.pts[i - 1][1]);
            if (dx > 0.01 && dy > 0.01) {
              const d = path.dst && sys.bySid.get(path.dst.sid);
              const s = line.src && sys.bySid.get(line.src.sid);
              bad.push({
                system: sys.path.join('/'), dx, dy, seg: i + '/' + (path.pts.length - 1),
                src: s ? s.type + ':' + s.name + ' ' + s.params.Position + ' #' + line.src.index : '?',
                dst: d ? d.type + ':' + d.name + ' ' + d.params.Position + ' #' + path.dst.type + path.dst.index : '?',
              });
            }
          }
        }
      }
    }
    return { total, bad };
  };
})(globalThis.SLX = globalThis.SLX || {});
