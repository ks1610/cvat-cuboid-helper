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
      // best-effort UI refresh (redux action shape may differ between CVAT versions)
      const job = a.job.instance, qp = a.job.queryParameters || {};
      const frame = a.player.frame.number;
      const states = await job.annotations.get(frame, qp.showAllInterpolationTracks || false, qp.filters || []);
      let history; try { history = await job.actions.get(); } catch (e) {}
      store.dispatch({ type: 'UPDATE_ANNOTATIONS_SUCCESS', payload: { states, history } });
      post({ type: 'applied', ok: true });
    } catch (err) {
      post({ type: 'applied', ok: false, error: String(err && err.message || err) });
    }
  }

  window.addEventListener('message', (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.target !== TAG) return;
    if (d.op === 'request') snapshot(true);
    if (d.op === 'apply') apply(d);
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
