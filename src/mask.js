// Interprets the drawing commands of a mask icon (plot, disp, text, patch, ...).
// Mask icons are MATLAB code; this handles the common case of literal numeric
// expressions and silently skips statements it cannot evaluate.
(function (SLX) {
  'use strict';

  function tokenize(src) {
    const toks = [];
    const n = src.length;
    let i = 0, ws = true;
    const push = (t, v) => { toks.push({ t, v, ws }); ws = false; };
    while (i < n) {
      const c = src[i];
      if (c === ' ' || c === '\t' || c === '\r') { ws = true; i++; continue; }
      if (c === '\n') { push('sep', '\n'); ws = true; i++; continue; }
      if (c === '%') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '.' && src.startsWith('...', i)) { while (i < n && src[i] !== '\n') i++; i++; ws = true; continue; }
      if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        const m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(src.slice(i));
        push('num', parseFloat(m[0]));
        i += m[0].length;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        const m = /^[A-Za-z_]\w*/.exec(src.slice(i));
        push('id', m[0]);
        i += m[0].length;
        continue;
      }
      if (c === "'" || c === '"') {
        const prev = toks[toks.length - 1];
        const isTranspose = c === "'" && !ws && prev &&
          (prev.t === 'num' || prev.t === 'id' || (prev.t === 'op' && (prev.v === ')' || prev.v === ']' || prev.v === "'")));
        if (isTranspose) { push('op', "'"); i++; continue; }
        let j = i + 1, s = '';
        while (j < n) {
          if (src[j] === c) {
            if (src[j + 1] === c) { s += c; j += 2; continue; }
            break;
          }
          s += src[j++];
        }
        push('str', s);
        i = j + 1;
        continue;
      }
      if (c === '.' && '*/^'.includes(src[i + 1] || '')) { push('op', src[i + 1]); i += 2; if (src[i] === "'") i++; continue; }
      push('op', c);
      i++;
    }
    return toks;
  }

  // Split into statements at newlines / ';' / ',' outside any brackets.
  function statements(toks) {
    const out = [];
    let cur = [], depth = 0;
    for (const t of toks) {
      if (t.t === 'op' && (t.v === '(' || t.v === '[')) depth++;
      else if (t.t === 'op' && (t.v === ')' || t.v === ']')) depth = Math.max(0, depth - 1);
      const isSep = depth === 0 && (t.t === 'sep' || (t.t === 'op' && (t.v === ';' || t.v === ',')));
      if (isSep) { if (cur.length) out.push(cur); cur = []; }
      else if (t.t !== 'sep' || depth > 0) cur.push(t);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  const FUNCS = {
    sin: Math.sin, cos: Math.cos, tan: Math.tan, exp: Math.exp, sqrt: Math.sqrt, abs: Math.abs,
    log: Math.log, log10: Math.log10, atan: Math.atan, asin: Math.asin, acos: Math.acos,
    round: Math.round, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
  };

  function Parser(toks, env) {
    let p = 0;
    let matrixDepth = 0;
    const peek = () => toks[p];
    const isOp = v => toks[p] && toks[p].t === 'op' && toks[p].v === v;
    const expect = v => { if (!isOp(v)) throw new Error('expected ' + v); p++; };

    const bin = (a, b, f) => {
      if (typeof a === 'string' || typeof b === 'string') throw new Error('string arithmetic');
      if (a.length === 1) return b.map(x => f(a[0], x));
      if (b.length === 1) return a.map(x => f(x, b[0]));
      if (a.length !== b.length) throw new Error('size mismatch');
      return a.map((x, i) => f(x, b[i]));
    };

    function range() {
      const a = additive();
      if (!isOp(':')) return a;
      p++;
      const b = additive();
      let step = [1], stop = b;
      if (isOp(':')) { p++; step = b; stop = additive(); }
      const out = [];
      const s = step[0];
      if (!s || !isFinite(s)) throw new Error('bad range');
      for (let v = a[0], k = 0; (s > 0 ? v <= stop[0] + 1e-12 : v >= stop[0] - 1e-12) && k < 100000; k++, v = a[0] + k * s) out.push(v);
      return out;
    }

    function additive() {
      let a = term();
      for (;;) {
        const t = peek();
        if (!t || t.t !== 'op' || (t.v !== '+' && t.v !== '-')) break;
        // Inside [ ], "1 -2" is two elements while "1 - 2" and "1-2" are one.
        if (matrixDepth > 0 && t.ws && toks[p + 1] && !toks[p + 1].ws) break;
        p++;
        const b = term();
        a = bin(a, b, t.v === '+' ? (x, y) => x + y : (x, y) => x - y);
      }
      return a;
    }

    function term() {
      let a = unary();
      for (;;) {
        const t = peek();
        if (!t || t.t !== 'op' || (t.v !== '*' && t.v !== '/')) break;
        p++;
        const b = unary();
        a = bin(a, b, t.v === '*' ? (x, y) => x * y : (x, y) => x / y);
      }
      return a;
    }

    function unary() {
      if (isOp('-')) { p++; const v = unary(); if (typeof v === 'string') throw new Error('bad'); return v.map(x => -x); }
      if (isOp('+')) { p++; return unary(); }
      return power();
    }

    function power() {
      let a = postfix();
      if (isOp('^')) { p++; const b = unary(); a = bin(a, b, Math.pow); }
      return a;
    }

    function postfix() {
      const v = primary();
      while (isOp("'")) p++; // transpose: shapes are not tracked
      return v;
    }

    function args() {
      const list = [];
      const saved = matrixDepth;
      matrixDepth = 0;
      expect('(');
      if (!isOp(')')) {
        for (;;) {
          list.push(range());
          if (isOp(',')) { p++; continue; }
          break;
        }
      }
      expect(')');
      matrixDepth = saved;
      return list;
    }

    function primary() {
      const t = peek();
      if (!t) throw new Error('unexpected end');
      if (t.t === 'num') { p++; return [t.v]; }
      if (t.t === 'str') { p++; return t.v; }
      if (t.t === 'id') {
        p++;
        if (isOp('(') && !(matrixDepth > 0 && peek().ws)) {
          const a = args();
          const num = k => { if (!a[k] || typeof a[k] === 'string') throw new Error('bad arg'); return a[k]; };
          if (FUNCS[t.v]) return num(0).map(FUNCS[t.v]);
          switch (t.v) {
            case 'zeros': case 'ones': {
              const cnt = a.reduce((m, x) => m * num(a.indexOf(x))[0], 1);
              return new Array(cnt).fill(t.v === 'ones' ? 1 : 0);
            }
            case 'linspace': {
              const lo = num(0)[0], hi = num(1)[0], cnt = a[2] ? num(2)[0] : 100;
              return Array.from({ length: cnt }, (_, k) => cnt > 1 ? lo + (hi - lo) * k / (cnt - 1) : hi);
            }
            case 'length': case 'numel': return [num(0).length];
            case 'max': return [Math.max(...num(0))];
            case 'min': return [Math.min(...num(0))];
            case 'fliplr': case 'flipud': return num(0).slice().reverse();
            case 'double': case 'single': return num(0);
          }
          if (env[t.v] && typeof env[t.v] !== 'string' && a.length === 1) {
            return num(0).map(k => { const v = env[t.v][k - 1]; if (v === undefined) throw new Error('index'); return v; });
          }
          throw new Error('unknown function ' + t.v);
        }
        if (t.v === 'pi') return [Math.PI];
        if (t.v === 'NaN' || t.v === 'nan') return [NaN];
        if (env[t.v] !== undefined) return env[t.v];
        throw new Error('unknown variable ' + t.v);
      }
      if (isOp('(')) {
        const saved = matrixDepth;
        matrixDepth = 0;
        p++;
        const v = range();
        expect(')');
        matrixDepth = saved;
        return v;
      }
      if (isOp('[')) {
        p++;
        matrixDepth++;
        let out = [];
        let str = null;
        while (!isOp(']')) {
          const t2 = peek();
          if (!t2) throw new Error('unterminated [');
          if (t2.t === 'sep' || (t2.t === 'op' && (t2.v === ',' || t2.v === ';'))) { p++; continue; }
          const v = range();
          if (typeof v === 'string') str = (str || '') + v; else out = out.concat(v);
        }
        p++;
        matrixDepth--;
        return str !== null && !out.length ? str : out;
      }
      throw new Error('unexpected token ' + t.v);
    }

    this.args = args;
    this.expr = range;
    this.done = () => p >= toks.length;
    this.pos = () => p;
  }

  const COLORS = { r: 'red', g: 'green', b: 'blue', c: 'cyan', m: 'magenta', y: '#c9a400', k: 'black', w: 'white' };

  /**
   * @param {string} code   mask Display code
   * @param {string} units  'autoscale' | 'normalized' | 'pixels'
   * @param {{x,y,w,h}} r   block rectangle
   * @param {string} fg     stroke colour
   * @returns {string} SVG markup ('' if nothing could be drawn)
   */
  SLX.maskIcon = function (code, units, r, fg) {
    if (!code || !code.trim()) return '';
    const env = {};
    const lines = [];   // { pts: [[x,y]], color, fill }
    const texts = [];   // { x, y, s, color, centered }
    let color = fg;

    for (const st of statements(tokenize(code))) {
      try {
        if (st[0].t !== 'id') continue;
        const name = st[0].v;
        // assignment:  name = expr
        if (st[1] && st[1].t === 'op' && st[1].v === '=') {
          env[name] = new Parser(st.slice(2), env).expr();
          continue;
        }
        if (!st[1] || st[1].v !== '(') continue;
        const a = new Parser(st.slice(1), env).args();
        const isNum = v => v !== undefined && typeof v !== 'string';
        if (name === 'plot') {
          let k = 0;
          while (k < a.length) {
            if (!isNum(a[k])) { k++; continue; }
            let xs = a[k], ys;
            if (isNum(a[k + 1])) { ys = a[k + 1]; k += 2; }
            else { ys = xs; xs = ys.map((_, i) => i + 1); k += 1; }
            if (xs.length === 1 && ys.length > 1) xs = ys.map(() => xs[0]);
            if (ys.length === 1 && xs.length > 1) ys = xs.map(() => ys[0]);
            let c = color;
            if (typeof a[k] === 'string') { const m = /[rgbcmykw]/.exec(a[k]); if (m) c = COLORS[m[0]]; k++; }
            let seg = [];
            for (let i = 0; i < Math.min(xs.length, ys.length); i++) {
              if (Number.isFinite(xs[i]) && Number.isFinite(ys[i])) seg.push([xs[i], ys[i]]);
              else { if (seg.length > 1) lines.push({ pts: seg, color: c }); seg = []; }
            }
            if (seg.length > 1) lines.push({ pts: seg, color: c });
          }
        } else if (name === 'patch') {
          if (isNum(a[0]) && isNum(a[1])) {
            const pts = a[0].map((x, i) => [x, a[1][i]]).filter(q => Number.isFinite(q[0]) && Number.isFinite(q[1]));
            let fill = color;
            if (isNum(a[2]) && a[2].length === 3) fill = 'rgb(' + a[2].map(v => Math.round(v * 255)).join(',') + ')';
            else if (typeof a[2] === 'string' && COLORS[a[2][0]]) fill = COLORS[a[2][0]];
            if (pts.length > 2) lines.push({ pts, color: fill, fill });
          }
        } else if (name === 'disp' || name === 'fprintf') {
          if (typeof a[0] === 'string') texts.push({ s: a[0].replace(/\\n/g, '\n'), centered: true, color });
        } else if (name === 'text') {
          if (isNum(a[0]) && isNum(a[1]) && typeof a[2] === 'string') texts.push({ x: a[0][0], y: a[1][0], s: a[2], color, args: a.slice(3) });
        } else if (name === 'color') {
          if (typeof a[0] === 'string') color = a[0].toLowerCase() === 'black' ? fg : SLX.color ? SLX.color(a[0], fg) : a[0];
        }
      } catch (e) {
        // unsupported statement: skip it
      }
    }
    if (!lines.length && !texts.length) return '';

    // Coordinate mapping
    let mapX, mapY;
    if (units === 'normalized') {
      mapX = x => r.x + x * r.w; mapY = y => r.y + (1 - y) * r.h;
    } else if (units === 'pixels') {
      mapX = x => r.x + x; mapY = y => r.y + r.h - y;
    } else {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      const acc = (x, y) => { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); };
      lines.forEach(l => l.pts.forEach(q => acc(q[0], q[1])));
      texts.forEach(t => { if (!t.centered) acc(t.x, t.y); });
      if (!isFinite(x0)) { x0 = 0; x1 = 1; y0 = 0; y1 = 1; }
      const sx = x1 - x0 || 1, sy = y1 - y0 || 1;
      const mx = r.w * 0.08, my = r.h * 0.08;
      mapX = x => r.x + mx + (x - x0) / sx * (r.w - 2 * mx);
      mapY = y => r.y + my + (1 - (y - y0) / sy) * (r.h - 2 * my);
    }

    const f = v => (Math.round(v * 100) / 100).toString();
    const escT = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    let svg = '';
    for (const l of lines) {
      const pts = l.pts.map(q => f(mapX(q[0])) + ',' + f(mapY(q[1]))).join(' ');
      svg += l.fill
        ? '<polygon points="' + pts + '" fill="' + l.fill + '" stroke="' + fg + '" stroke-width="1"/>'
        : '<polyline points="' + pts + '" fill="none" stroke="' + l.color + '" stroke-width="1"/>';
    }
    for (const t of texts) {
      const rows = t.s.split('\n');
      const x = t.centered ? r.x + r.w / 2 : mapX(t.x);
      const y = t.centered ? r.y + r.h / 2 : mapY(t.y);
      let anchor = t.centered ? 'middle' : 'start';
      if (t.args) {
        for (let k = 0; k + 1 < t.args.length; k++) {
          if (typeof t.args[k] === 'string' && /horizontalAlignment/i.test(t.args[k]) && typeof t.args[k + 1] === 'string') {
            anchor = /center/i.test(t.args[k + 1]) ? 'middle' : /right/i.test(t.args[k + 1]) ? 'end' : 'start';
          }
        }
      }
      rows.forEach((row, i) => {
        const yy = y + (i - (rows.length - 1) / 2) * 12;
        svg += '<text x="' + f(x) + '" y="' + f(yy) + '" font-size="10" text-anchor="' + anchor +
          '" dominant-baseline="central" fill="' + t.color + '">' + escT(row) + '</text>';
      });
    }
    return svg;
  };
})(globalThis.SLX = globalThis.SLX || {});
