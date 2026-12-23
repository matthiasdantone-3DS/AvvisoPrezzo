/* AvvisoPrezzo - logica applicazione */

const STORAGE_KEY = 'avvisoprezzo_products_v1';
const SETTINGS_KEY = 'avvisoprezzo_settings_v1';

let products = [];
let settings = { intervalMinutes: 15, autoCheck: true };
let checkTimer = null;
let editingId = null;
let priceChart = null;

// ---------- Utilità ----------
function uid() { return 'p_' + Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

function formatMoney(value, currency) {
  if (value == null || isNaN(value)) return '—';
  const cur = currency || 'EUR';
  try {
    return new Intl.NumberFormat('it-IT', { style: 'currency', currency: cur }).format(value);
  } catch (e) {
    return value.toFixed(2) + ' ' + cur;
  }
}

function formatDate(ts) {
  if (!ts) return 'mai';
  return new Date(ts).toLocaleString('it-IT', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
}

function decodeHtml(s) {
  const t = document.createElement('textarea');
  t.innerHTML = s;
  return t.value;
}

function toNumber(s) {
  if (s == null) return NaN;
  s = String(s).trim().replace(/\s/g, '');
  if (s.includes(',') && s.includes('.')) {
    if (s.lastIndexOf(',') > s.lastIndexOf('.')) {
      return parseFloat(s.replace(/\./g, '').replace(',', '.'));
    }
    return parseFloat(s.replace(/,/g, ''));
  }
  if (s.includes(',')) {
    const parts = s.split(',');
    if (parts.length === 2 && parts[1].length <= 2) return parseFloat(s.replace(',', '.'));
    return parseFloat(s.replace(/,/g, ''));
  }
  return parseFloat(s);
}

function showToast(msg, ms) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.hidden = true; }, ms || 3000);
}

// ---------- Storage ----------
function loadState() {
  try { products = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]'); } catch (e) { products = []; }
  try { settings = Object.assign(settings, JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}')); } catch (e) {}
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(products));
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

// ---------- Fetch prezzo ----------
async function fetchHtml(url) {
  // prova diretto
  try {
    const r = await fetch(url, { mode: 'cors', credentials: 'omit', cache: 'no-store' });
    if (r.ok) return await r.text();
  } catch (e) { /* CORS o rete */ }
  // proxy cors.dev (GET gratuito)
  const r = await fetch('https://proxy.cors.dev/' + url, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.text();
}

function extractFromJsonLd(html) {
  let name = null;
  let price = null;
  let currency = null;
  const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html)) !== null) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch (e) { continue; }
    const list = [];
    if (Array.isArray(data)) list.push(...data);
    else if (data && data['@graph']) list.push(...data['@graph']);
    else list.push(data);
    for (const item of list) {
      if (!item) continue;
      const types = Array.isArray(item['@type']) ? item['@type'] : [item['@type']];
      if (types.includes('Product')) {
        if (item.name && !name) name = item.name;
        const offers = Array.isArray(item.offers) ? item.offers[0] : item.offers;
        if (offers && price == null) {
          const p = offers.price ?? offers.lowPrice ?? offers.highPrice ?? offers.priceSpecification?.price;
          if (p != null) {
            price = toNumber(p);
            if (offers.priceCurrency) currency = offers.priceCurrency;
          }
        }
      }
    }
  }
  return { name, price, currency };
}

function extractPrice(html) {
  const out = { name: null, price: null, currency: null };

  // 1. JSON-LD
  const ld = extractFromJsonLd(html);
  if (ld.name) out.name = ld.name;
  if (ld.price != null && !isNaN(ld.price)) { out.price = ld.price; out.currency = ld.currency || out.currency; }

  // 2. Open Graph / product meta
  if (!out.name) {
    const og = html.match(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']+)["']/i)
            || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:title["']/i);
    if (og) out.name = decodeHtml(og[1]);
  }
  if (out.price == null) {
    const ogp = html.match(/<meta[^>]*property=["'](?:product:price:amount|og:price:amount)["'][^>]*content=["']([^"']+)["']/i)
             || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["'](?:product:price:amount|og:price:amount)["']/i);
    if (ogp) {
      out.price = toNumber(ogp[1]);
      const ogc = html.match(/<meta[^>]*property=["'](?:product:price:currency|og:price:currency)["'][^>]*content=["']([^"']+)["']/i);
      if (ogc) out.currency = ogc[1];
    }
  }

  // 3. title fallback per nome
  if (!out.name) {
    const t = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    if (t) out.name = decodeHtml(t[1].split('|')[0].split(' - ')[0].trim()).slice(0, 90);
  }

  // 4. regex fallback per prezzo
  if (out.price == null || isNaN(out.price)) {
    const patterns = [
      /€\s*([\d\.\s]+,\d{1,2})/,
      /([\d\.\s]+,\d{1,2})\s*€/,
      /EUR\s*([\d\.,]+)/i,
      /\$\s*([\d,]+\.\d{1,2})/,
      /([\d,]+\.\d{1,2})\s*\$/,
    ];
    for (const p of patterns) {
      const mm = html.match(p);
      if (mm) {
        const v = toNumber(mm[1]);
        if (!isNaN(v) && v > 0) { out.price = v; break; }
      }
    }
  }

  if (!out.currency) out.currency = 'EUR';
  if (out.price != null && isNaN(out.price)) out.price = null;
  return out;
}

async function fetchPrice(url) {
  const html = await fetchHtml(url);
  return extractPrice(html);
}

// ---------- Notifiche ----------
function updateNotifBtn() {
  const btn = document.getElementById('notifBtn');
  if (!('Notification' in window)) {
    btn.textContent = 'Avvisi non supportati';
    btn.disabled = true;
    return;
  }
  if (Notification.permission === 'granted') {
    btn.textContent = 'Avvisi attivi ✓';
    btn.classList.remove('btn-secondary');
    btn.classList.add('btn-primary');
  } else if (Notification.permission === 'denied') {
    btn.textContent = 'Avvisi bloccati';
    btn.disabled = true;
  } else {
    btn.textContent = 'Attiva avvisi nel browser';
  }
}

async function requestNotifPermission() {
  if (!('Notification' in window)) { showToast('Il browser non supporta le notifiche'); return; }
  try {
    await Notification.requestPermission();
    updateNotifBtn();
    if (Notification.permission === 'granted') showToast('Avvisi attivati');
  } catch (e) { showToast('Impossibile attivare gli avvisi'); }
}

function sendNotification(title, body, url) {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, icon: 'https://cdn.jsdelivr.net/npm/bootstrap-icons@1.11.3/icons/tag.svg' });
    if (url) n.onclick = () => { window.open(url, '_blank'); n.close(); };
  } catch (e) { /* ignore */ }
}

// ---------- Prodotti ----------
function findProduct(id) { return products.find(p => p.id === id); }

async function addProduct(url, name, target) {
  const p = {
    id: uid(),
    url,
    name: name || null,
    targetPrice: target,
    currency: 'EUR',
    currentPrice: null,
    lastChecked: null,
    history: [],
    alertedBelow: false,
    status: 'unknown',
    error: null,
    createdAt: Date.now(),
  };
  products.unshift(p);
  saveState();
  render();
  // verifica subito
  await checkProduct(p.id, true);
}

async function checkProduct(id, silent) {
  const p = findProduct(id);
  if (!p) return;
  p.status = 'checking';
  render();
  try {
    const res = await fetchPrice(p.url);
    if (res.price == null) throw new Error('Prezzo non trovato nella pagina');
    const prevPrice = p.currentPrice;
    p.currentPrice = res.price;
    if (res.name && !p.name) p.name = res.name;
    if (res.currency) p.currency = res.currency;
    p.lastChecked = Date.now();
    p.error = null;
    p.status = 'ok';
    // history
    const last = p.history[p.history.length - 1];
    if (!last || last.price !== res.price) {
      p.history.push({ t: Date.now(), price: res.price });
      if (p.history.length > 60) p.history.shift();
    }
    // alert
    if (p.targetPrice != null && res.price <= p.targetPrice) {
      if (!p.alertedBelow) {
        p.alertedBelow = true;
        sendNotification(
          'Prezzo in obiettivo! 🎉',
          `${p.name || 'Prodotto'} ora costa ${formatMoney(res.price, p.currency)} (obiettivo ${formatMoney(p.targetPrice, p.currency)})`,
          p.url
        );
        if (!silent) showToast(`Prezzo in obiettivo per ${p.name || 'prodotto'}!`);
      }
    } else {
      p.alertedBelow = false;
    }
    // notifica anche se sceso rispetto a prima ma non sotto obiettivo? no
    saveState();
  } catch (e) {
    p.status = 'error';
    p.error = e.message || 'Errore';
    p.lastChecked = Date.now();
    saveState();
    if (!silent) showToast('Errore verifica: ' + p.error);
  }
  render();
  updateLastCheckLabel();
}

async function checkAll(silent) {
  for (const p of [...products]) {
    await checkProduct(p.id, silent);
  }
  updateLastCheckLabel();
}

function updateLastCheckLabel() {
  const el = document.getElementById('lastCheck');
  const last = products.reduce((a,p) => Math.max(a, p.lastChecked || 0), 0);
  el.textContent = 'Ultimo controllo: ' + formatDate(last || null);
}

function removeProduct(id) {
  if (!confirm('Rimuovere questo prodotto dalla lista?')) return;
  products = products.filter(p => p.id !== id);
  saveState();
  render();
}

function updateTarget(id, value) {
  const p = findProduct(id);
  if (!p) return;
  p.targetPrice = value;
  p.alertedBelow = false;
  saveState();
  render();
}

// ---------- Render ----------
function statusBadge(p) {
  if (p.status === 'error') return '<span class="status-badge error">Errore</span>';
  if (p.currentPrice == null) return '<span class="status-badge unknown">Sconosciuto</span>';
  if (p.targetPrice != null && p.currentPrice <= p.targetPrice) return '<span class="status-badge below">In obiettivo ✓</span>';
  return '<span class="status-badge above">Sopra obiettivo</span>';
}

function render() {
  const list = document.getElementById('productList');
  const empty = document.getElementById('emptyState');
  document.getElementById('countBadge').textContent = products.length;

  if (products.length === 0) {
    empty.hidden = false;
    list.innerHTML = '';
    return;
  }
  empty.hidden = true;

  list.innerHTML = products.map(p => {
    const name = p.name || 'Prodotto senza nome';
    const safeUrl = p.url.replace(/"/g, '&quot;');
    return `
      <article class="product-card" data-id="${p.id}">
        <div class="product-head">
          <div>
            <h3 class="product-name"><a href="${safeUrl}" target="_blank" rel="noopener">${escapeHtml(name)}</a></h3>
            <span class="product-url">${escapeHtml(p.url)}</span>
          </div>
          ${statusBadge(p)}
        </div>
        <div class="price-row">
          <div class="price-block">
            <p class="price-label">Prezzo attuale</p>
            <p class="price-value ${p.targetPrice != null && p.currentPrice != null && p.currentPrice <= p.targetPrice ? 'ok' : ''}">${formatMoney(p.currentPrice, p.currency)}</p>
          </div>
          <div class="price-block">
            <p class="price-label">Prezzo obiettivo</p>
            <p class="price-value target">${formatMoney(p.targetPrice, p.currency)}</p>
          </div>
        </div>
        ${p.error ? `<p class="status error">${escapeHtml(p.error)}</p>` : ''}
        <p class="product-meta">Ultimo controllo: ${formatDate(p.lastChecked)} · ${p.history.length} rilevazioni</p>
        <div class="product-actions">
          <button class="btn btn-secondary btn-small" data-action="check" data-id="${p.id}">Verifica ora</button>
          <button class="btn btn-secondary btn-small" data-action="chart" data-id="${p.id}">Andamento</button>
          <button class="btn btn-secondary btn-small" data-action="edit" data-id="${p.id}">Modifica obiettivo</button>
          <button class="btn btn-danger btn-small" data-action="remove" data-id="${p.id}">Rimuovi</button>
        </div>
      </article>
    `;
  }).join('');

  // bind actions
  list.querySelectorAll('[data-action]').forEach(btn => {
    btn.addEventListener('click', (e) => {
      const id = btn.getAttribute('data-id');
      const action = btn.getAttribute('data-action');
      if (action === 'check') checkProduct(id, false);
      else if (action === 'chart') showChart(id);
      else if (action === 'edit') openEdit(id);
      else if (action === 'remove') removeProduct(id);
    });
  });
}

function escapeHtml(s) {
  return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}

// ---------- Grafico ----------
function showChart(id) {
  const p = findProduct(id);
  if (!p) return;
  document.getElementById('chartTitle').textContent = 'Andamento: ' + (p.name || 'prodotto');
  const modal = document.getElementById('chartModal');
  modal.hidden = false;
  const ctx = document.getElementById('priceChart').getContext('2d');
  if (priceChart) { priceChart.destroy(); priceChart = null; }
  const labels = p.history.map(h => new Date(h.t).toLocaleDateString('it-IT', { day:'2-digit', month:'2-digit' }));
  const data = p.history.map(h => h.price);
  priceChart = new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'Prezzo',
        data,
        borderColor: '#0d6efd',
        backgroundColor: 'rgba(13,110,253,0.1)',
        tension: 0.25,
        fill: true,
        pointRadius: 4,
      }]
    },
    options: {
      responsive: true,
      plugins: { legend: { display: false } },
      scales: {
        y: { beginAtZero: false, ticks: { callback: v => formatMoney(v, p.currency) } }
      }
    }
  });
  if (p.targetPrice != null) {
    // linea obiettivo
    priceChart.options.plugins.annotation = {};
  }
}

// ---------- Edit modal ----------
function openEdit(id) {
  editingId = id;
  const p = findProduct(id);
  document.getElementById('editTarget').value = p.targetPrice != null ? p.targetPrice : '';
  document.getElementById('editModal').hidden = false;
}

// ---------- Auto check ----------
function setupAutoCheck() {
  if (checkTimer) { clearInterval(checkTimer); checkTimer = null; }
  const mins = settings.intervalMinutes || 0;
  if (mins > 0) {
    checkTimer = setInterval(() => {
      if (document.visibilityState === 'visible') checkAll(true);
    }, mins * 60 * 1000);
  }
}

// ---------- Init ----------
document.addEventListener('DOMContentLoaded', () => {
  loadState();
  // settings ui
  const sel = document.getElementById('intervalSelect');
  sel.value = String(settings.intervalMinutes || 15);
  sel.addEventListener('change', () => {
    settings.intervalMinutes = parseInt(sel.value, 10);
    settings.autoCheck = settings.intervalMinutes > 0;
    saveState();
    setupAutoCheck();
    showToast(settings.intervalMinutes > 0 ? 'Controllo automatico attivato' : 'Controllo automatico disattivato');
  });

  updateNotifBtn();
  document.getElementById('notifBtn').addEventListener('click', requestNotifPermission);

  document.getElementById('addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = document.getElementById('urlInput').value.trim();
    const name = document.getElementById('nameInput').value.trim();
    const target = parseFloat(document.getElementById('targetInput').value);
    const statusEl = document.getElementById('addStatus');
    const btn = document.getElementById('addBtn');
    if (!url) { statusEl.textContent = 'Inserisci un URL valido.'; statusEl.className = 'status error'; return; }
    if (isNaN(target) || target < 0) { statusEl.textContent = 'Inserisci un prezzo obiettivo valido.'; statusEl.className = 'status error'; return; }
    btn.disabled = true;
    statusEl.textContent = 'Aggiunta in corso, lettura del prezzo...';
    statusEl.className = 'status';
    try {
      await addProduct(url, name || null, target);
      statusEl.textContent = 'Prodotto aggiunto.';
      statusEl.className = 'status ok';
      document.getElementById('addForm').reset();
    } catch (err) {
      statusEl.textContent = 'Errore: ' + (err.message || err);
      statusEl.className = 'status error';
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById('checkAllBtn').addEventListener('click', () => checkAll(false));
  document.getElementById('clearAllBtn').addEventListener('click', () => {
    if (products.length === 0) return;
    if (!confirm('Svuotare tutta la lista?')) return;
    products = [];
    saveState();
    render();
  });

  document.getElementById('closeChart').addEventListener('click', () => {
    document.getElementById('chartModal').hidden = true;
    if (priceChart) { priceChart.destroy(); priceChart = null; }
  });
  document.getElementById('chartModal').addEventListener('click', (e) => {
    if (e.target.id === 'chartModal') {
      document.getElementById('chartModal').hidden = true;
      if (priceChart) { priceChart.destroy(); priceChart = null; }
    }
  });

  document.getElementById('closeEdit').addEventListener('click', () => {
    document.getElementById('editModal').hidden = true;
    editingId = null;
  });
  document.getElementById('editForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = parseFloat(document.getElementById('editTarget').value);
    if (isNaN(v) || v < 0) { showToast('Valore non valido'); return; }
    updateTarget(editingId, v);
    document.getElementById('editModal').hidden = true;
    editingId = null;
    showToast('Obiettivo aggiornato');
  });

  render();
  updateLastCheckLabel();
  setupAutoCheck();
});
