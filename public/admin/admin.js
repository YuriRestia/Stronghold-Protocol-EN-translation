// public/admin/admin.js — the admin dashboard page (GitHub #249): a login form, then a per-day disk-usage chart
// (drag across it to select a day range) and download/delete. No framework, no build step: this is the whole page.
// Every piece of text inserted into the DOM from a server response goes through textContent, never innerHTML with
// that value inlined — the only innerHTML templates here are built from this file's own fixed strings and `me`
// (the admin's own name, which the server already restricts to letters/digits/_/-).

const app = document.getElementById('app');
const api = (path, opts = {}) => fetch(`/admin/api${path}`, { credentials: 'same-origin', ...opts });
const fmtBytes = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`);

let me = null;
let stats = { on: false, days: [] };
let metric = 'bytes'; // 'bytes' | 'files'
let chartType = 'bar'; // 'bar' | 'stacked'
let selection = null; // { from, to } indices into stats.days, inclusive
let pendingDownload = null; // { id, label } awaiting a scoped delete
let status = null; // { text, error } shown under the panel
let busy = false; // prevents concurrent downloads/deletes on double-click

async function boot() {
  try {
    const r = await api('/me');
    if (r.ok) { me = (await r.json()).name; await loadStats(); renderDashboard(); }
    else renderLogin();
  } catch {
    renderLogin('Could not reach the server.');
  }
}

function renderLogin(error) {
  app.innerHTML = `
    <h1>Admin dashboard</h1>
    <form id="login">
      <label for="name">Name</label>
      <input id="name" name="username" autocomplete="username" required />
      <label for="token">Token</label>
      <input id="token" name="token" type="password" autocomplete="current-password" required />
      <div class="row" style="margin-top:16px"><button class="primary" type="submit">Log in</button></div>
      <p class="msg error" id="err"></p>
    </form>`;
  if (error) app.querySelector('#err').textContent = error;
  app.querySelector('#login').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = app.querySelector('#name').value;
    const token = app.querySelector('#token').value;
    const r = await api('/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, token }) });
    if (r.ok) { me = (await r.json()).name; await loadStats(); renderDashboard(); }
    else renderLogin((await r.json().catch(() => ({}))).error || 'login failed');
  });
}

async function loadStats() {
  const r = await api('/stats');
  if (r.ok) stats = await r.json();
}

/** Cumulative [from,to) fractions (0..1) of each day along the current metric -- used by the stacked chart and, for
 * both chart types, to turn a drag's pixel range into a set of day indices. */
function segments() {
  const vals = stats.days.map((d) => (metric === 'bytes' ? d.bytes : d.files));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  let acc = 0;
  return vals.map((v) => { const from = acc; acc += v; return { from: from / total, to: acc / total }; });
}
function dayIndexAtFraction(frac, segs) {
  for (let i = 0; i < segs.length; i++) if (frac <= segs[i].to || i === segs.length - 1) return i;
  return segs.length - 1;
}

function drawChart(canvas) {
  const ctx = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = w * dpr; canvas.height = h * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  if (!stats.days.length) { ctx.fillStyle = '#8a9b94'; ctx.font = '13px system-ui'; ctx.fillText('No records yet.', 10, 20); return; }
  const vals = stats.days.map((d) => (metric === 'bytes' ? d.bytes : d.files));
  if (chartType === 'bar') {
    const max = Math.max(...vals, 1);
    const n = stats.days.length;
    const bw = w / n;
    vals.forEach((v, i) => {
      const bh = Math.max(1, (v / max) * (h - 4));
      const selected = selection && i >= selection.from && i <= selection.to;
      ctx.fillStyle = selected ? '#17f9b7' : '#2a9e7f';
      ctx.fillRect(i * bw + 1, h - bh, Math.max(0, bw - 2), bh);
    });
  } else {
    segments().forEach((s, i) => {
      const selected = selection && i >= selection.from && i <= selection.to;
      ctx.fillStyle = selected ? '#17f9b7' : '#2a9e7f';
      ctx.fillRect(s.from * w, 0, Math.max(0, (s.to - s.from) * w - 1), h);
    });
  }
}

function selectionDays() {
  if (!selection) return null;
  return stats.days.slice(selection.from, selection.to + 1).map((d) => d.day);
}
function selectionLabel() {
  if (!selection) return '';
  const sel = stats.days.slice(selection.from, selection.to + 1);
  if (!sel.length) return '';
  const files = sel.reduce((n, d) => n + d.files, 0);
  const bytes = sel.reduce((n, d) => n + d.bytes, 0);
  const days = sel.map((d) => d.day);
  const range = days.length === 1 ? days[0] : `${days[0]} .. ${days[days.length - 1]}`;
  return `${range}: ${files} game(s), ${fmtBytes(bytes)}`;
}

async function doDownload(days, label) {
  if (busy) return;
  if (Array.isArray(days) && !days.length) return;
  busy = true;
  renderDashboard();
  try {
    const q = days === 'all' ? 'all' : days.join(',');
    const r = await fetch(`/admin/api/download?days=${encodeURIComponent(q)}`, { credentials: 'same-origin' });
    if (!r.ok) { status = { text: (await r.json().catch(() => ({}))).error || 'download failed', error: true }; return; }
    const id = r.headers.get('X-SP-Download-Id');
    const cd = r.headers.get('Content-Disposition') || '';
    const m = cd.match(/filename="([^"]+)"/);
    const fallback = `records-${label}-${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}.zip`;
    const filename = m && /^records-[A-Za-z0-9._-]+\.zip$/.test(m[1]) ? m[1] : fallback;
    const blob = await r.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    pendingDownload = id ? { id, label } : null;
    status = { text: `Downloaded ${label}.`, error: false };
  } catch {
    status = { text: 'Download interrupted.', error: true };
  } finally {
    busy = false;
    renderDashboard();
  }
}

async function doDelete() {
  if (!pendingDownload || busy) return;
  busy = true;
  renderDashboard();
  try {
    const r = await api('/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ downloadId: pendingDownload.id }) });
    const body = await r.json().catch(() => ({}));
    status = r.ok
      ? { text: `Deleted ${body.deleted} record(s)${body.failed?.length ? `, ${body.failed.length} failed` : ''}.`, error: false }
      : { text: body.error || 'delete failed', error: true };
    pendingDownload = null;
    selection = null;
    await loadStats();
  } catch {
    status = { text: 'Delete failed.', error: true };
  } finally {
    busy = false;
    renderDashboard();
  }
}

// Drag-to-select state lives outside renderDashboard: the chart is a fresh <canvas> every render (innerHTML
// replaces it), but the window-level mousemove/mouseup listeners below are attached exactly once, for the page's
// whole life -- re-attaching them on every render would stack a new pair each time and never remove the old ones.
let dragStartIndex = null;
function currentIndexAt(clientX) {
  const canvas = document.getElementById('chart');
  if (!canvas || !stats.days.length) return 0;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0) return 0;
  const frac = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
  return chartType === 'bar' ? Math.min(stats.days.length - 1, Math.floor(frac * stats.days.length)) : dayIndexAtFraction(frac, segments());
}
window.addEventListener('mousemove', (e) => {
  if (dragStartIndex === null) return;
  const i = currentIndexAt(e.clientX);
  selection = { from: Math.min(dragStartIndex, i), to: Math.max(dragStartIndex, i) };
  const canvas = document.getElementById('chart');
  if (canvas) drawChart(canvas);
  const info = document.getElementById('selection-info');
  if (info) info.textContent = `Selected: ${selectionLabel()}`;
  const dl = document.getElementById('dl-selected');
  if (dl) dl.disabled = false;
});
window.addEventListener('mouseup', () => {
  if (dragStartIndex === null) return;
  dragStartIndex = null;
  renderDashboard();
});

function renderDashboard() {
  const weekCutoff = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10);
  const weekDays = stats.days.filter((d) => d.day >= weekCutoff).map((d) => d.day);
  app.innerHTML = `
    <div class="row" style="justify-content:space-between">
      <h1>Admin dashboard</h1>
      <div class="row"><span class="msg" id="who"></span><button id="logout">Log out</button></div>
    </div>
    <div class="panel">
      <h2>Match records</h2>
      ${stats.on ? '' : '<p class="msg error">SP_RECORDS is not set on this server — nothing to show.</p>'}
      <div class="row" style="margin-bottom:10px">
        <span class="toggle-group">
          <button data-metric="bytes" class="${metric === 'bytes' ? 'active' : ''}">MB</button>
          <button data-metric="files" class="${metric === 'files' ? 'active' : ''}">Games</button>
        </span>
        <span class="toggle-group">
          <button data-chart="bar" class="${chartType === 'bar' ? 'active' : ''}">Bar</button>
          <button data-chart="stacked" class="${chartType === 'stacked' ? 'active' : ''}">Stacked</button>
        </span>
      </div>
      <canvas id="chart"></canvas>
      <p class="selection-info" id="selection-info"></p>
      <div class="row" style="margin-top:12px">
        <button id="dl-selected" ${selection && !busy ? '' : 'disabled'}>Download selected</button>
        <button id="dl-week" ${weekDays.length && !busy ? '' : 'disabled'}>Download last 7 days</button>
        <button id="dl-all" class="primary" ${stats.days.length && !busy ? '' : 'disabled'}>Download all time</button>
      </div>
      ${pendingDownload ? `<div class="row" style="margin-top:10px"><button id="delete-downloaded" class="danger" ${busy ? 'disabled' : ''}></button></div>` : ''}
      <p class="msg" id="status"></p>
    </div>
    <footer>SP_ADMIN_TOKENS-gated · HTTPS or local network only · GitHub #249</footer>`;

  app.querySelector('#who').textContent = me;
  app.querySelector('#selection-info').textContent = selection ? `Selected: ${selectionLabel()}` : 'Drag across the chart to select a day range.';
  const allBtn = app.querySelector('#dl-all');
  allBtn.textContent = `Download all time (${fmtBytes(stats.days.reduce((n, d) => n + d.bytes, 0))})`;
  const delBtn = app.querySelector('#delete-downloaded');
  if (delBtn) delBtn.textContent = `Delete the ${pendingDownload.label} records I just downloaded`;
  const statusEl = app.querySelector('#status');
  if (status) { statusEl.textContent = status.text; statusEl.classList.add(status.error ? 'error' : 'ok'); }

  app.querySelector('#logout').addEventListener('click', async () => {
    await api('/logout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    me = null; status = null; selection = null; pendingDownload = null; busy = false; renderLogin();
  });
  app.querySelectorAll('[data-metric]').forEach((b) => b.addEventListener('click', () => { metric = b.dataset.metric; selection = null; renderDashboard(); }));
  app.querySelectorAll('[data-chart]').forEach((b) => b.addEventListener('click', () => { chartType = b.dataset.chart; selection = null; renderDashboard(); }));
  app.querySelector('#dl-selected')?.addEventListener('click', () => doDownload(selectionDays(), 'selected'));
  app.querySelector('#dl-week')?.addEventListener('click', () => doDownload(weekDays, 'last-7-days'));
  allBtn.addEventListener('click', () => doDownload('all', 'all-time'));
  delBtn?.addEventListener('click', doDelete);

  const canvas = app.querySelector('#chart');
  drawChart(canvas);
  canvas.addEventListener('mousedown', (e) => {
    if (!stats.days.length) return;
    dragStartIndex = currentIndexAt(e.clientX);
    selection = { from: dragStartIndex, to: dragStartIndex };
    drawChart(canvas);
  });
}

boot();
