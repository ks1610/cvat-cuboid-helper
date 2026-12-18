// Runs in the PAGE context: reads CVAT's redux store and edits cuboids.
(() => {
  if (window.__cvatCuboidBridge) return;
  window.__cvatCuboidBridge = true;
  const TAG = 'cvat-cuboid-helper';
  let store = null, lastJob = null, lastSig = '';
  const seen = new Set();

  function findStore() {
    const root = document.getElementById('root');
    if (!root) return null;
    const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
    const start = key ? root[key] : root._reactRootContainer?._internalRoot?.current;
    if (!start) return null;
    const q = [start];
    let n = 0;
    while (q.length && n++ < 8000) {
      const f = q.shift();
      const s = f.memoizedProps && f.memoizedProps.store;
      if (s && typeof s.getState === 'function' && typeof s.subscribe === 'function') return s;
      if (f.child) q.push(f.child);
      if (f.sibling) q.push(f.sibling);
    }
    return null;
  }

  const post = (data) => window.postMessage({ source: TAG, ...data }, '*');

  function halfZ(p) { // half of the vertical extent of a rotated box (three.js XYZ euler)
    const [rx, ry, rz, sx, sy, sz] = p.slice(3, 9);
    const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
    return (Math.abs(b * f - a * e * d) * sx + Math.abs(b * e + a * f * d) * sy + Math.abs(a * c) * sz) / 2;
  }


  // ---------- point-cloud ground estimation ----------
  function lzf(inp, outLen) {
    const out = new Uint8Array(outLen); let i = 0, o = 0;
    while (i < inp.length) {
      let c = inp[i++];
      if (c < 32) { c++; while (c--) out[o++] = inp[i++]; }
      else {
        let len = c >> 5, ref = o - ((c & 31) << 8) - 1;
        if (len === 7) len += inp[i++];
        ref -= inp[i++]; len += 2;
        while (len--) out[o++] = out[ref++];
      }
    }
    return out;
  }
  function parsePCD(buf) {
    const u8 = new Uint8Array(buf);
    const head = new TextDecoder('latin1').decode(u8.subarray(0, Math.min(u8.length, 4096)));
    const m = /DATA\s+(ascii|binary_compressed|binary)[ \t]*\r?\n/.exec(head);
    if (!m) throw new Error('bad pcd header');
    const hl = m.index + m[0].length, H = head.slice(0, hl);
    const get = (k) => { const r = new RegExp('^' + k + '\\s+(.*)$', 'm').exec(H); return r ? r[1].trim().split(/\s+/) : null; };
    const fields = get('FIELDS'), size = get('SIZE').map(Number), type = get('TYPE');
    const count = (get('COUNT') || fields.map(() => '1')).map(Number);
    const n = +get('POINTS')[0];
    const ix = fields.indexOf('x'), iy = fields.indexOf('y'), iz = fields.indexOf('z');
    if (ix < 0 || iy < 0 || iz < 0) throw new Error('no xyz');
    const xyz = new Float32Array(n * 3);
    const mode = m[1];
    if (mode === 'ascii') {
      const col = (f) => count.slice(0, f).reduce((s, c) => s + c, 0);
      const cx = col(ix), cy = col(iy), cz = col(iz);
      const lines = new TextDecoder().decode(u8.subarray(hl)).split('\n');
      for (let k = 0; k < n; k++) {
        const t = lines[k].trim().split(/\s+/);
        xyz[3 * k] = +t[cx]; xyz[3 * k + 1] = +t[cy]; xyz[3 * k + 2] = +t[cz];
      }
      return xyz;
    }
    for (const f of [ix, iy, iz]) if (type[f] !== 'F') throw new Error('xyz must be float');
    const rd = (dv, f, off) => (size[f] === 8 ? dv.getFloat64(off, true) : dv.getFloat32(off, true));
    if (mode === 'binary') {
      const dv = new DataView(buf, hl);
      const stride = size.reduce((s, z, i) => s + z * count[i], 0);
      const off = (f) => size.slice(0, f).reduce((s, z, i) => s + z * count[i], 0);
      const ox = off(ix), oy = off(iy), oz = off(iz);
      for (let k = 0; k < n; k++) {
        xyz[3 * k] = rd(dv, ix, k * stride + ox); xyz[3 * k + 1] = rd(dv, iy, k * stride + oy); xyz[3 * k + 2] = rd(dv, iz, k * stride + oz);
      }
      return xyz;
    }
    // binary_compressed: [u32 compSize][u32 rawSize][lzf data], stored field by field
    const hdv = new DataView(buf, hl, 8);
    const cs = hdv.getUint32(0, true), us = hdv.getUint32(4, true);
    const raw = lzf(u8.subarray(hl + 8, hl + 8 + cs), us);
    const dv = new DataView(raw.buffer);
    const off = (f) => n * size.slice(0, f).reduce((s, z, i) => s + z * count[i], 0);
    const ox = off(ix), oy = off(iy), oz = off(iz);
    for (let k = 0; k < n; k++) {
      xyz[3 * k] = rd(dv, ix, ox + k * size[ix]); xyz[3 * k + 1] = rd(dv, iy, oy + k * size[iy]); xyz[3 * k + 2] = rd(dv, iz, oz + k * size[iz]);
    }
    return xyz;
  }
  function estimateGround(xyz, p) {
    const R = Math.hypot(p[6], p[7]) / 2 + 4, R2 = R * R, zs = [];
    for (let i = 0; i < xyz.length; i += 3) {
      const dx = xyz[i] - p[0], dy = xyz[i + 1] - p[1], z = xyz[i + 2];
      if (dx * dx + dy * dy <= R2 && isFinite(z)) zs.push(z);
    }
    if (zs.length < 30) return { z: null, n: zs.length };
    zs.sort((x, y) => x - y);
    return { z: zs[Math.floor(zs.length * 0.05)], n: zs.length };
  }
  const pc = { key: null, xyz: null, err: null };
  async function loadPoints(a) {
    const key = a.job.instance.id + ':' + a.player.frame.number;
    if (pc.key === key) return pc;
    pc.key = key; pc.xyz = null; pc.err = null;
    try {
      const fd = a.player.frame.data;
      let d = await fd.data(() => {});
      if (d && d.imageData) d = d.imageData;
      let buf;
      if (d instanceof ArrayBuffer) buf = d;
      else if (d && d.arrayBuffer) buf = await d.arrayBuffer();
      else if (typeof d === 'string') buf = await (await fetch(d)).arrayBuffer();
      else throw new Error('unknown frame data');
      pc.xyz = parsePCD(buf);
    } catch (e) { pc.err = String(e && e.message || e); }
    return pc;
  }
  let gTimer = 0;
  function scheduleGround(active) {
    clearTimeout(gTimer);
    if (!active) return;
    gTimer = setTimeout(async () => {
      try {
        const a = store.getState().annotation;
        const r = await loadPoints(a);
        if (!r.xyz) return post({ type: 'ground', clientID: active.clientID, z: null, n: 0, err: r.err || 'no points' });
        const g = estimateGround(r.xyz, active.points);
        post({ type: 'ground', clientID: active.clientID, z: g.z, n: g.n, err: g.z === null ? 'too few points near box' : null });
      } catch (e) { post({ type: 'ground', clientID: active.clientID, z: null, n: 0, err: String(e) }); }
    }, 150);
  }
  window.__cvatCuboidBridgeTest = { parsePCD, estimateGround };

  function snapshot(force) {
    if (!store) return;
    const a = store.getState().annotation;
    const job = a && a.job && a.job.instance;
    if (!job) return;
    if (job.id !== lastJob) { lastJob = job.id; seen.clear(); lastSig = ''; }
    const states = (a.annotations && a.annotations.states) || [];
    const cubes = states.filter((s) => s.shapeType === 'cuboid' && s.points && s.points.length >= 9);
    const newIds = [];
    cubes.forEach((s) => {
      if (!seen.has(s.clientID)) {
        seen.add(s.clientID);
        if (s.serverID === undefined || s.serverID === null) newIds.push(s.clientID);
      }
    });
    const act = cubes.find((s) => s.clientID === a.annotations.activatedStateID);
    const active = act ? { clientID: act.clientID, label: act.label && act.label.name, points: act.points.slice(0, 9) } : null;
    const frame = a.player && a.player.frame ? a.player.frame.number : 0;
    const sig = JSON.stringify([job.id, frame, active]) + newIds.join(',');
    if (!force && sig === lastSig && !newIds.length) return;
    lastSig = sig;
    post({ type: 'state', jobID: job.id, frame, active, newIds, count: cubes.length });
    scheduleGround(active);
  }

  async function refreshAnnotations(a) {
    const job = a.job.instance, qp = a.job.queryParameters || {};
    const frame = a.player.frame.number;
    const states = await job.annotations.get(frame, qp.showAllInterpolationTracks || false, qp.filters || []);
    let history; try { history = await job.actions.get(); } catch (e) {}
    store.dispatch({ type: 'UPDATE_ANNOTATIONS_SUCCESS', payload: { states, history } });
  }

  async function apply({ clientID, size, bottomTo }) {
    try {
      const a = store.getState().annotation;
      const st = a.annotations.states.find((s) => s.clientID === clientID);
      if (!st) throw new Error('box not found on this frame');
      const p = Array.from(st.points);
      if (size) { p[6] = size[0]; p[7] = size[1]; p[8] = size[2]; }
      if (typeof bottomTo === 'number') p[2] = bottomTo + halfZ(p);
      st.points = p;
      await st.save();
      // Refresh CVAT's object list and selected-cuboid details.
      await refreshAnnotations(a);
      post({ type: 'applied', ok: true });
    } catch (err) {
      post({ type: 'applied', ok: false, error: String(err && err.message || err) });
    }
  }

  async function rotate({ clientID, delta, degrees }) {
    try {
      const a = store.getState().annotation;
      const st = a.annotations.states.find((s) => s.clientID === clientID);
      if (!st) throw new Error('box not found on this frame');
      if (st.shapeType !== 'cuboid' || !st.points || st.points.length < 9) throw new Error('selected object is not a 3D cuboid');
      if (!Number.isFinite(delta)) throw new Error('invalid rotation angle');
      const p = Array.from(st.points);
      const current = Number.isFinite(p[5]) ? p[5] : 0;
      // CVAT stores Euler angles in radians; rz is the vertical-axis rotation.
      // Preserve the cuboid center and dimensions.
      p[5] = ((current + delta + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
      st.points = p;
      await st.save();
      await refreshAnnotations(a);
      post({ type: 'rotated', ok: true, degrees });
    } catch (err) {
      post({ type: 'rotated', ok: false, degrees, error: String(err && err.message || err) });
    }
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.target !== TAG) return;
    if (d.op === 'request') snapshot(true);
    if (d.op === 'apply') apply(d);
    if (d.op === 'rotate') rotate(d);
  });

  const iv = setInterval(() => {
    store = findStore();
    if (!store) return;
    clearInterval(iv);
    let raf = 0;
    store.subscribe(() => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => snapshot(false)); });
    post({ type: 'ready' });
    snapshot(true);
  }, 1000);
})();
