// Turns an .slx file (ArrayBuffer) into a plain model tree:
//   model  { name, release, params, root, systems, bySid, defaults }
//   system { id, name, path[], params, blocks[], lines[], annotations[], bySid, block, parent, children[] }
//   block  { sid, type, name, params, instanceData, mask, system, parent }
//   line   { name, params, src, dst, points[[dx,dy]], branches[] }
(function (SLX) {
  'use strict';
  const X = SLX.xml;

  /** "[1, 2; 3 4]" -> [1,2,3,4] */
  SLX.parseVec = function (s) {
    if (s == null) return [];
    const out = [];
    for (const t of String(s).replace(/[\[\]]/g, ' ').split(/[\s,;]+/)) {
      if (t === '') continue;
      const v = Number(t);
      if (!Number.isNaN(v)) out.push(v);
    }
    return out;
  };

  function parsePoints(s) {
    if (!s) return [];
    const pts = [];
    for (const row of String(s).replace(/[\[\]]/g, '').split(';')) {
      const v = SLX.parseVec(row);
      if (v.length >= 2) pts.push([v[0], v[1]]);
    }
    return pts;
  }

  // "12#out:1", "843#trigger" -> { sid, type, index }
  function parseEnd(s) {
    if (!s) return null;
    const m = /^(.+)#([A-Za-z]+)(?::(\d+))?$/.exec(String(s).trim());
    if (!m) return null;
    return { sid: m[1], type: m[2].toLowerCase(), index: m[3] ? parseInt(m[3], 10) : 1 };
  }

  function buildLine(node) {
    const p = X.params(node);
    return {
      name: p.Name || '',
      params: p,
      src: parseEnd(p.Src),
      dst: parseEnd(p.Dst),
      points: parsePoints(p.Points),
      branches: X.children(node, 'Branch').map(buildLine),
    };
  }

  function buildMask(node) {
    const disp = X.child(node, 'Display');
    const txt = tag => { const c = X.child(node, tag); return c ? c.text : ''; };
    return {
      display: disp ? disp.text : '',
      displayAttrs: disp ? disp.attrs : {},
      type: txt('Type'),
      description: txt('Description'),
      params: X.children(node, 'MaskParameter').map(mp => ({
        name: mp.attrs.Name || '',
        type: mp.attrs.Type || '',
        prompt: (X.child(mp, 'Prompt') || {}).text || '',
        value: (X.child(mp, 'Value') || {}).text || '',
      })),
    };
  }

  SLX.loadModel = async function (buffer, fileName) {
    const head = new Uint8Array(buffer, 0, Math.min(4, buffer.byteLength));
    if (!(head[0] === 0x50 && head[1] === 0x4b)) {
      const start = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)));
      if (/^\s*(Model|Library)\s*\{/.test(start)) {
        throw new Error('This is a legacy text-format .mdl file, which is not supported yet. Re-save it as .slx in Simulink.');
      }
      throw new Error('Not an .slx file (expected a ZIP archive).');
    }

    const zip = SLX.readZip(buffer);
    const bdEntry = zip.get('simulink/blockdiagram.xml');
    if (!bdEntry) {
      if ([...zip.keys()].some(k => /\.slxp$|protected/i.test(k))) throw new Error('Protected models cannot be viewed.');
      throw new Error('No simulink/blockdiagram.xml in this archive — is it a Simulink model?');
    }
    const bd = SLX.parseXml(await bdEntry.text());
    const info = X.child(bd, 'ModelInformation') || bd;
    const top = X.child(info, 'Model') || X.child(info, 'Library') || X.child(info, 'Subsystem');
    if (!top) throw new Error('Unrecognised block diagram file (no <Model> or <Library> element).');

    // R2019b+ stores each system in its own part: simulink/systems/system_*.xml
    const extSystems = new Map();
    for (const [name, entry] of zip) {
      const m = /^simulink\/systems\/(.+)\.xml$/.exec(name);
      if (!m) continue;
      const sysNode = X.child(SLX.parseXml(await entry.text()), 'System');
      if (sysNode) extSystems.set(m[1], sysNode);
    }

    // Defaults live either inline (older releases) or in bddefaults.xml.
    const defaults = { block: {}, annotation: {}, line: {}, system: {}, blockParams: {} };
    const readDefaults = holder => {
      if (!holder) return;
      const grab = (tag, into) => { const c = X.child(holder, tag); if (c) Object.assign(into, X.params(c)); };
      grab('BlockDefaults', defaults.block);
      grab('AnnotationDefaults', defaults.annotation);
      grab('LineDefaults', defaults.line);
      grab('SystemDefaults', defaults.system);
      const bpd = X.child(holder, 'BlockParameterDefaults');
      if (bpd) for (const b of X.children(bpd, 'Block')) {
        defaults.blockParams[b.attrs.BlockType] = Object.assign(defaults.blockParams[b.attrs.BlockType] || {}, X.params(b));
      }
    };
    readDefaults(top);
    const defEntry = zip.get('simulink/bddefaults.xml');
    if (defEntry) readDefaults(X.child(SLX.parseXml(await defEntry.text()), 'BlockDiagramDefaults'));

    let release = '';
    const core = zip.get('metadata/mwcoreProperties.xml');
    if (core) {
      const m = /<matlabRelease>([^<]*)</.exec(await core.text());
      if (m) release = m[1];
    }

    const name = String(fileName || 'model').replace(/^.*[\\/]/, '').replace(/\.slx$/i, '');
    const model = {
      name, release, fileName: fileName || '',
      kind: top.tag,
      params: X.params(top),
      defaults,
      systems: [],
      bySid: new Map(),
      root: null,
    };

    function buildSystem(node, ownerBlock, parent) {
      if (node.attrs.Ref && extSystems.has(node.attrs.Ref)) node = extSystems.get(node.attrs.Ref);
      const sys = {
        id: ownerBlock ? ownerBlock.sid : 'root',
        name: ownerBlock ? ownerBlock.name : name,
        path: parent ? parent.path.concat(ownerBlock.name) : [name],
        params: X.params(node),
        blocks: [], lines: [], annotations: [],
        bySid: new Map(),
        block: ownerBlock || null,
        parent: parent || null,
        children: [],
      };
      model.systems.push(sys);
      if (parent) parent.children.push(sys);

      for (const c of node.children) {
        if (c.tag === 'Block') {
          const maskNode = X.child(c, 'Mask');
          const inst = X.child(c, 'InstanceData');
          const b = {
            sid: c.attrs.SID || '',
            type: c.attrs.BlockType || 'Unknown',
            name: c.attrs.Name || '',
            params: X.params(c),
            instanceData: inst ? X.params(inst) : null,
            mask: maskNode ? buildMask(maskNode) : null,
            system: null,
            parent: sys,
          };
          sys.blocks.push(b);
          sys.bySid.set(b.sid, b);
          model.bySid.set(b.sid, b);
          const sub = X.child(c, 'System');
          if (sub) b.system = buildSystem(sub, b, sys);
        } else if (c.tag === 'Line') {
          sys.lines.push(buildLine(c));
        } else if (c.tag === 'Annotation') {
          sys.annotations.push({ sid: c.attrs.SID || '', params: X.params(c) });
        }
      }
      return sys;
    }

    const rootNode = X.child(top, 'System');
    if (!rootNode) throw new Error('The model contains no root system.');
    model.root = buildSystem(rootNode, null, null);
    return model;
  };

  /** Effective value of a block parameter: explicit, then link instance data, then defaults. */
  SLX.getParam = function (model, block, name, fallback) {
    let v = block.params[name];
    if (v !== undefined) return v;
    if (block.instanceData && (v = block.instanceData[name]) !== undefined) return v;
    const tp = model.defaults.blockParams[block.type];
    if (tp && (v = tp[name]) !== undefined) return v;
    if ((v = model.defaults.block[name]) !== undefined) return v;
    return fallback;
  };

  SLX.systemById = function (model, id) {
    if (!id || id === 'root') return model.root;
    const b = model.bySid.get(String(id));
    return b && b.system ? b.system : null;
  };
})(globalThis.SLX = globalThis.SLX || {});
