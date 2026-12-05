// Tiny XML parser, sufficient for the XML that Simulink writes into .slx files.
// Produces plain nodes: { tag, attrs, children, text }.
(function (SLX) {
  'use strict';

  const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

  function decode(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return String.fromCodePoint(code);
      }
      return ENT[e] !== undefined ? ENT[e] : m;
    });
  }

  SLX.parseXml = function (src) {
    const root = { tag: '#root', attrs: {}, children: [], text: '' };
    const stack = [root];
    const n = src.length;
    const attrRe = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let i = 0;

    while (i < n) {
      const lt = src.indexOf('<', i);
      const top = stack[stack.length - 1];
      if (lt < 0) { top.text += decode(src.slice(i)); break; }
      if (lt > i) top.text += decode(src.slice(i, lt));

      const c = src.charCodeAt(lt + 1);
      if (c === 33 /* ! */) {
        if (src.startsWith('<!--', lt)) {
          const e = src.indexOf('-->', lt + 4);
          i = e < 0 ? n : e + 3;
        } else if (src.startsWith('<![CDATA[', lt)) {
          const e = src.indexOf(']]>', lt + 9);
          top.text += src.slice(lt + 9, e < 0 ? n : e);
          i = e < 0 ? n : e + 3;
        } else {
          const e = src.indexOf('>', lt);
          i = e < 0 ? n : e + 1;
        }
        continue;
      }
      if (c === 63 /* ? */) {
        const e = src.indexOf('?>', lt);
        i = e < 0 ? n : e + 2;
        continue;
      }
      if (c === 47 /* / */) {
        if (stack.length > 1) stack.pop();
        const e = src.indexOf('>', lt);
        i = e < 0 ? n : e + 1;
        continue;
      }

      // Opening tag: find its closing '>' while respecting quoted attribute values.
      let j = lt + 1, q = 0;
      for (; j < n; j++) {
        const ch = src.charCodeAt(j);
        if (q) { if (ch === q) q = 0; }
        else if (ch === 34 || ch === 39) q = ch;
        else if (ch === 62) break;
      }
      let body = src.slice(lt + 1, j);
      const selfClose = body.charCodeAt(body.length - 1) === 47;
      if (selfClose) body = body.slice(0, -1);

      const sp = body.search(/\s/);
      const node = { tag: sp < 0 ? body : body.slice(0, sp), attrs: {}, children: [], text: '' };
      if (sp >= 0) {
        attrRe.lastIndex = 0;
        let m;
        const rest = body.slice(sp);
        while ((m = attrRe.exec(rest))) node.attrs[m[1]] = decode(m[2] !== undefined ? m[2] : m[3]);
      }
      top.children.push(node);
      if (!selfClose) stack.push(node);
      i = j + 1;
    }
    return root;
  };

  SLX.xml = {
    child(node, tag) {
      for (const c of node.children) if (c.tag === tag) return c;
      return null;
    },
    children(node, tag) {
      return node.children.filter(c => c.tag === tag);
    },
    /** Collect direct <P Name="..."> children into a plain object. */
    params(node) {
      const out = {};
      for (const c of node.children) if (c.tag === 'P' && c.attrs.Name) out[c.attrs.Name] = c.text;
      return out;
    },
  };
})(globalThis.SLX = globalThis.SLX || {});
