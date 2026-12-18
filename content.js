// Isolated world: panel UI + storage (chrome.storage.local, shared by CVAT Local & Online).
(() => {
  const TAG = 'cvat-cuboid-helper';
  const r = (a, b) => [a, b];
  const DEFAULT_TYPES = [
    { "name": "Sedan, hatchback", "cls": "car", "L": [3.8, 5.0], "W": [1.70, 1.90], "H": [1.40, 1.60] },
    { "name": "SUV, minivan, van chở người", "cls": "car", "L": [4.4, 5.3], "W": [1.80, 2.10], "H": [1.65, 2.10] },
    { "name": "Bán tải", "cls": "truck", "L": [5.2, 6.2], "W": [1.85, 2.10], "H": [1.80, 2.00] },
    { "name": "Xe tải hộp, tải nhẹ", "cls": "truck", "L": [5.5, 9.0], "W": [2.00, 2.55], "H": [2.40, 3.50] },
    { "name": "Xe tải nặng, đầu kéo", "cls": "truck", "L": [6.0, 12.0], "W": [2.40, 2.60], "H": [3.00, 4.00] },
    { "name": "Rơ-moóc sau đầu kéo", "cls": "trailer", "L": [8.0, 16.0], "W": [2.50, 2.60], "H": [3.50, 4.10] },
    { "name": "Rơ-moóc nhỏ", "cls": "trailer", "L": [2.0, 5.0], "W": [1.50, 2.20], "H": [0.80, 2.50] },
    { "name": "Xe buýt thường", "cls": "bus", "L": [10.0, 12.5], "W": [2.50, 2.60], "H": [3.00, 3.50] },
    { "name": "Xe buýt nối toa", "cls": "bus", "L": [17.0, 18.5], "W": [2.50, 2.60], "H": [3.00, 3.40] },
    { "name": "Máy xúc, cần cẩu, xe lu", "cls": "construction_vehicle", "L": [4.0, 12.0], "W": [2.00, 3.20], "H": [2.50, 4.00] },
    { "name": "Người lớn", "cls": "pedestrian", "L": [0.4, 0.9], "W": [0.5, 0.9], "H": [1.50, 1.95] },
    { "name": "Trẻ em", "cls": "pedestrian", "L": [0.3, 0.6], "W": [0.3, 0.6], "H": [0.90, 1.40] },
    { "name": "Xe máy có người", "cls": "motorcycle", "L": [1.8, 2.3], "W": [0.70, 0.95], "H": [1.40, 1.80] },
    { "name": "Xe đạp có người", "cls": "bicycle", "L": [1.6, 1.9], "W": [0.50, 0.70], "H": [1.60, 1.90] },
    { "name": "Xe máy, xe đạp dựng", "cls": "motorcycle / bicycle", "L": [1.6, 2.2], "W": [0.50, 0.90], "H": [1.00, 1.30] },
    { "name": "Rào bê tông, rào nước", "cls": "barrier", "L": [1.0, 3.0], "W": [0.40, 0.70], "H": [0.80, 1.10] }
  ];

  const S = { types: DEFAULT_TYPES, sel: 0, tol: 0.15, auto: true, swap: false, groundZ: 0, gmode: 'auto', gAuto: null, frame: null, jobID: null, active: null, pending: null, lastAutoApplyKey: null };
  const mid = (x) => +((x[0] + x[1]) / 2).toFixed(2);
  const fmt = (x) => (typeof x === 'number' ? x.toFixed(2) : '–');
  const effGround = () => {
    const g = S.gAuto;
    if (S.gmode === 'auto' && g && S.active && g.id === S.active.clientID && g.z !== null) return { z: g.z, src: `auto · ${g.n} pts` };
    if (S.gmode === 'auto') return { z: S.groundZ, src: `manual (auto unavailable${g && g.err ? ': ' + g.err : ' yet'})`, warn: true };
    return { z: S.groundZ, src: 'manual' };
  };
  const halfZ = (p) => {
    const [rx, ry, rz, sx, sy, sz] = p.slice(3, 9);
    const a = Math.cos(rx), b = Math.sin(rx), c = Math.cos(ry), d = Math.sin(ry), e = Math.cos(rz), f = Math.sin(rz);
    return (Math.abs(b * f - a * e * d) * sx + Math.abs(b * e + a * f * d) * sy + Math.abs(a * c) * sz) / 2;
  };
  const dims = (p) => (S.swap ? { L: p[7], W: p[6], H: p[8] } : { L: p[6], W: p[7], H: p[8] });
  const sizeOf = (t) => (S.swap ? [mid(t.W), mid(t.L), mid(t.H)] : [mid(t.L), mid(t.W), mid(t.H)]);

  // ---------- storage ----------
  const store = chrome.storage.local;
  const persist = () => store.set({ types: S.types, sel: S.sel, tol: S.tol, auto: S.auto, swap: S.swap, gmode: S.gmode });
  const groundKey = () => `ground:${location.host}:${S.jobID}`;

  // ---------- UI ----------
  const host = document.createElement('div');
  // Dock inside CVAT's right-hand Objects Sidebar.
  host.style.cssText = 'position:relative;z-index:4;display:none;width:100%;flex:0 0 auto;padding:8px 6px 10px;';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
  <style>
    *{box-sizing:border-box;font:12px/1.4 system-ui,sans-serif}
    .p{width:100%;max-height:46vh;overflow:auto;background:#1e2227;color:#e6e6e6;border:1px solid #3a4048;border-radius:8px;box-shadow:0 3px 12px #0004}
    .h{padding:6px 10px;background:#2b3138;cursor:default;display:flex;justify-content:space-between;font-weight:600;position:sticky;top:0;z-index:1}
    .b{padding:10px;display:flex;flex-direction:column;gap:8px}
    select,input,textarea,button{background:#11151a;color:#e6e6e6;border:1px solid #3a4048;border-radius:4px;padding:4px 6px;width:100%}
    button{cursor:pointer;background:#2f6feb;border:0}button.s{background:#3a4048}
    table{width:100%;border-collapse:collapse}td{padding:2px 4px;border-bottom:1px solid #2b3138}
    .ok{color:#4cd964}.bad{color:#ff6b6b}.warn{color:#ffcc00}.m{color:#9aa4ad}
    .r{display:flex;gap:6px;align-items:center}.r>*{flex:1}.r label{display:flex;gap:4px;align-items:center}.r input[type=checkbox]{width:auto}
    h4{margin:2px 0;color:#9aa4ad;font-weight:600;text-transform:uppercase;font-size:10px}
    textarea{height:110px;font-family:monospace;font-size:11px}
  </style>
  <div class="p"><div class="h" id="hd"><span>3D Cuboid Helper</span><span id="tg" style="cursor:pointer">–</span></div>
  <div class="b" id="body">
    <h4>Quick rotation · selected cuboid</h4>
    <div class="r"><button id="rot90">Rotate 90° ↻</button><button id="rot180">Rotate 180°</button></div>
    <h4>1 · Object type</h4>
    <select id="type"></select>
    <table id="sz"></table>
    <div class="r"><label><input type="checkbox" id="auto">Auto-apply on new box</label><label><input type="checkbox" id="swap">Length = Y axis</label></div>
    <button id="apply">Apply size to selected box</button>
    <h4>2 · Selected box</h4>
    <div id="box" class="m">Select a cuboid in CVAT…</div>
    <div class="r"><span>Ground</span><select id="gm"><option value="auto">Auto (point cloud)</option><option value="manual">Manual Z</option></select></div>
    <div class="r"><span>Manual Z (m)</span><input id="gz" type="number" step="0.01"><span>Tol (m)</span><input id="tol" type="number" step="0.01"></div>
    <div class="r"><button class="s" id="setg">Ground = box bottom</button><button class="s" id="snap">Snap box to ground</button></div>
    <div id="msg" class="m"></div>
    <details><summary class="m">Manage object types</summary>
      <textarea id="json"></textarea>
      <div class="r"><button class="s" id="save">Save JSON</button><button class="s" id="reset">Reset default</button></div>
      <button class="s" id="addbox" style="margin-top:6px">Add type from selected box (±10%)</button>
    </details>
  </div></div>`;
  document.documentElement.appendChild(host);
  const $ = (id) => root.getElementById(id);
  const say = (t, c = 'm') => { $('msg').className = c; $('msg').textContent = t; };

  function renderType() {
    const t = S.types[S.sel];
    $('sz').innerHTML = t
      ? `<tr><td>CVAT class</td><td colspan=2><b>${t.cls}</b></td></tr>` +
        ['L', 'W', 'H'].map((k, i) => `<tr><td>${['Length', 'Width', 'Height'][i]}</td><td>${t[k][0]} – ${t[k][1]} m</td><td class="m">default ${mid(t[k])}</td></tr>`).join('')
      : '';
  }
  function renderOptions() {
    const sel = $('type'); sel.textContent = '';
    S.types.forEach((t, i) => { const o = document.createElement('option'); o.value = i; o.textContent = `${t.name} (${t.cls})`; sel.appendChild(o); });
    sel.value = S.sel; renderType();
    $('json').value = JSON.stringify(S.types, null, 1);
  }

  // Select the first configured object type whose CVAT class matches the
  // label on the currently selected Shape/Track cuboid.
  function autoSelectTypeForLabel(label) {
    if (!label) return false;
    const normalized = String(label).trim().toLowerCase();
    const index = S.types.findIndex((type) =>
      String(type.cls || '').split('/').some((cls) => cls.trim().toLowerCase() === normalized)
    );
    if (index < 0) return false;
    if (S.sel !== index) {
      S.sel = index;
      $('type').value = String(index);
      renderType();
      persist();
      say(`Object type selected: "${S.types[index].name}" (label: ${label}).`, 'ok');
    }
    return true;
  }
  function renderBox() {
    const a = S.active, t = S.types[S.sel];
    if (!a) { $('box').className = 'm'; $('box').textContent = 'Select a cuboid in CVAT…'; return; }
    const p = a.points, d = dims(p), bottom = p[2] - halfZ(p), G = effGround(), dist = bottom - G.z;
    const state = Math.abs(dist) <= S.tol ? ['On ground', 'ok'] : dist > 0 ? ['FLOATING', 'bad'] : ['BELOW ground', 'warn'];
    const chk = (v, rg) => (!rg ? '' : v >= rg[0] - 0.005 && v <= rg[1] + 0.005 ? '<span class="ok">✓</span>' : '<span class="bad">✗</span>');
    $('box').className = '';
    $('box').innerHTML = `<table>
      <tr><td>Label</td><td colspan=2>${a.label || '?'}${t && a.label && !t.cls.toLowerCase().split('/').map((s) => s.trim()).includes(a.label.toLowerCase()) ? ' <span class="warn">≠ ' + t.cls + '</span>' : ''}</td></tr>
      <tr><td>Length</td><td>${fmt(d.L)} m</td><td>${t ? chk(d.L, t.L) : ''}</td></tr>
      <tr><td>Width</td><td>${fmt(d.W)} m</td><td>${t ? chk(d.W, t.W) : ''}</td></tr>
      <tr><td>Height</td><td>${fmt(d.H)} m</td><td>${t ? chk(d.H, t.H) : ''}</td></tr>
      <tr><td>Center Z</td><td colspan=2>${fmt(p[2])} m</td></tr>
      <tr><td>Bottom Z</td><td colspan=2>${fmt(bottom)} m</td></tr>
      <tr><td>Ground Z</td><td colspan=2 class="${G.warn ? 'warn' : ''}">${fmt(G.z)} m <span class="m">${G.src}</span></td></tr>
      <tr><td><b>Gap to ground</b></td><td colspan=2><b class="${state[1]}">${fmt(dist)} m · ${state[0]}</b></td></tr></table>`;
  }

  // ---------- bridge ----------
  const send = (d) => window.postMessage({ target: TAG, ...d }, '*');
  window.addEventListener('message', async (e) => {
    const d = e.data;
    if (e.source !== window || !d || d.source !== TAG) return;
    if (d.type === 'ready' || d.type === 'state') {
      mountInObjectsSidebar();
      if (d.type === 'state') {
        if (d.jobID !== S.jobID) {
          S.jobID = d.jobID;
          const k = groundKey(); const v = (await store.get(k))[k];
          S.groundZ = typeof v === 'number' ? v : 0; $('gz').value = S.groundZ;
        }
        if (d.frame !== S.frame) { S.frame = d.frame; S.gAuto = null; }
        S.active = d.active;
        if (S.active) {
          const matched = autoSelectTypeForLabel(S.active.label);
          const applyKey = `${S.jobID}:${S.frame}:${S.active.clientID}:${S.active.label || ''}:${S.sel}`;
          // Apply the selected type's default dimensions once when a different
          // cuboid/label/type becomes active. Avoid repeated saves on Redux updates.
          if (matched && applyKey !== S.lastAutoApplyKey && S.types[S.sel]) {
            S.lastAutoApplyKey = applyKey;
            send({ op: 'apply', clientID: S.active.clientID, size: sizeOf(S.types[S.sel]) });
            say(`Selected "${S.types[S.sel].name}" → size applied to selected cuboid.`, 'ok');
          }
        } else {
          S.lastAutoApplyKey = null;
        }
        renderBox();
        if (S.auto && d.newIds && d.newIds.length && S.types[S.sel]) {
          d.newIds.forEach((id) => send({ op: 'apply', clientID: id, size: sizeOf(S.types[S.sel]) }));
          say(`New box → size of "${S.types[S.sel].name}" applied.`, 'ok');
        }
      }
    }
    if (d.type === 'ground') { S.gAuto = { id: d.clientID, z: d.z, n: d.n, err: d.err }; renderBox(); }
    if (d.type === 'applied') say(d.ok ? 'Applied.' : `Failed: ${d.error}. Try changing frame to refresh.`, d.ok ? 'ok' : 'bad');
    if (d.type === 'rotated') say(d.ok ? `Rotated ${d.degrees}°.` : `Rotation failed: ${d.error}`, d.ok ? 'ok' : 'bad');
  });

  // The sidebar is created by CVAT after this content script starts. Re-attach
  // the docked panel whenever CVAT rebuilds its sidebar DOM.
  function mountInObjectsSidebar() {
    const sidebar = document.querySelector('.cvat-objects-sidebar > .ant-layout-sider-children');
    if (!sidebar) { host.style.display = 'none'; return false; }
    if (host.parentElement !== sidebar) sidebar.appendChild(host);
    host.style.display = '';
    return true;
  }
  const sidebarObserver = new MutationObserver(() => {
    if (host.isConnected && host.parentElement?.classList.contains('ant-layout-sider-children')) return;
    mountInObjectsSidebar();
  });
  sidebarObserver.observe(document.documentElement, { childList: true, subtree: true });

  // ---------- events ----------
  $('type').onchange = (e) => { S.sel = +e.target.value; renderType(); renderBox(); persist(); };
  $('auto').onchange = (e) => { S.auto = e.target.checked; persist(); };
  $('swap').onchange = (e) => { S.swap = e.target.checked; renderBox(); persist(); };
  $('tol').onchange = (e) => { S.tol = +e.target.value || 0.15; renderBox(); persist(); };
  $('gm').onchange = (e) => { S.gmode = e.target.value; persist(); renderBox(); };
  $('gz').onchange = (e) => { S.gmode = 'manual'; $('gm').value = 'manual'; persist(); S.groundZ = +e.target.value || 0; store.set({ [groundKey()]: S.groundZ }); renderBox(); };
  $('apply').onclick = () => S.active && S.types[S.sel] ? send({ op: 'apply', clientID: S.active.clientID, size: sizeOf(S.types[S.sel]) }) : say('Select a box and a type first.', 'warn');
  $('rot90').onclick = () => S.active ? send({ op: 'rotate', clientID: S.active.clientID, delta: Math.PI / 2, degrees: 90 }) : say('Select a cuboid first.', 'warn');
  $('rot180').onclick = () => S.active ? send({ op: 'rotate', clientID: S.active.clientID, delta: Math.PI, degrees: 180 }) : say('Select a cuboid first.', 'warn');
  $('setg').onclick = () => {
    if (!S.active) return say('Select a box first.', 'warn');
    S.groundZ = +(S.active.points[2] - halfZ(S.active.points)).toFixed(3); $('gz').value = S.groundZ; S.gmode = 'manual'; $('gm').value = 'manual'; persist();
    store.set({ [groundKey()]: S.groundZ }); renderBox(); say('Ground set from box bottom.', 'ok');
  };
  $('snap').onclick = () => S.active ? send({ op: 'apply', clientID: S.active.clientID, bottomTo: effGround().z }) : say('Select a box first.', 'warn');
  $('save').onclick = () => {
    try {
      const j = JSON.parse($('json').value);
      if (!Array.isArray(j) || !j.every((t) => t.name && t.cls && t.L && t.W && t.H)) throw new Error('need [{name,cls,L:[a,b],W:[a,b],H:[a,b]}]');
      S.types = j; S.sel = 0; persist(); renderOptions(); say('Saved.', 'ok');
    } catch (err) { say('Invalid JSON: ' + err.message, 'bad'); }
  };
  $('reset').onclick = () => { S.types = DEFAULT_TYPES; S.sel = 0; persist(); renderOptions(); say('Defaults restored.'); };
  $('addbox').onclick = () => {
    if (!S.active) return say('Select a box first.', 'warn');
    const name = prompt('Type name?'); if (!name) return;
    const d = { L: S.active.points[6], W: S.active.points[7], H: S.active.points[8] };
    const rg = (v) => [+(v * 0.9).toFixed(2), +(v * 1.1).toFixed(2)];
    S.types.push({ name, cls: S.active.label || 'Unknown', L: rg(d.L), W: rg(d.W), H: rg(d.H) });
    S.sel = S.types.length - 1; persist(); renderOptions(); say('Type added.', 'ok');
  };
  let open = true;
  $('tg').onclick = () => { open = !open; $('body').style.display = open ? '' : 'none'; $('tg').textContent = open ? '–' : '+'; };

  store.get(['types', 'sel', 'tol', 'auto', 'swap', 'gmode']).then((v) => {
    if (Array.isArray(v.types) && v.types.length) S.types = v.types;
    S.sel = Math.min(v.sel || 0, S.types.length - 1);
    S.tol = v.tol || 0.15; S.auto = v.auto !== false; S.swap = !!v.swap; S.gmode = v.gmode || 'auto'; $('gm').value = S.gmode;
    $('auto').checked = S.auto; $('swap').checked = S.swap; $('tol').value = S.tol;
    renderOptions(); send({ op: 'request' });
  });
})();
