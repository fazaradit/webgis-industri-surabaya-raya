/* =====================================================================
   WebGIS Sebaran Kawasan Industri Surabaya Raya
   Leaflet 1.9 - data statis (GeoJSON) hasil analisis QGIS/PostGIS
   ===================================================================== */
'use strict';

const INITIAL_VIEW = { center: [-7.26, 112.68], zoom: 11 };
const STUDY_BOUNDS = [[-7.59, 112.32], [-6.86, 113.00]];
const REDUCE_MOTION = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const MOTION_MS = REDUCE_MOTION ? 0 : 0.9;

/* ------------------------------------------------------------ peta dasar */
const map = L.map('map', {
  center: INITIAL_VIEW.center,
  zoom: INITIAL_VIEW.zoom,
  minZoom: 8,
  maxZoom: 18,
  zoomControl: false,
  preferCanvas: true,
  attributionControl: true,
});

const baseLayers = {
  'OpenStreetMap': L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  }),
  'Citra satelit (Esri)': L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 18,
      attribution: 'Tiles &copy; Esri: Source Esri, Maxar, Earthstar Geographics',
    }),
  'OpenStreetMap HOT': L.tileLayer(
    'https://{s}.tile.openstreetmap.fr/hot/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap contributors, Tiles style by HOT',
    }),
};

baseLayers['OpenStreetMap'].addTo(map);

L.control.layers(baseLayers, null, { position: 'topright', collapsed: true }).addTo(map);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 120 }).addTo(map);

/* ------------------------------------------------------------ util */
const fmt = new Intl.NumberFormat('id-ID');

const esc = (v) => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));

function popup(title, kicker, rows) {
  const body = rows
    .filter(([, v]) => v !== undefined && v !== null && v !== '' && v !== '-')
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`)
    .join('');
  return `<div class="popup-kicker">${esc(kicker || '')}</div>
          <div class="popup-title">${esc(title)}</div>
          ${body ? `<table class="popup-table">${body}</table>` : ''}`;
}

/* ------------------------------------------------------------ definisi layer */
const layerDefs = [
  {
    id: 'kde', label: 'Kepadatan industri (KDE)', group: 'Analisis', type: 'image', on: false,
    legend: [['#ffffe5', 'Rendah'], ['#fec44f', 'Sedang'], ['#993404', 'Tinggi']],
  },
  {
    id: 'kecamatan', label: 'Batas kecamatan', group: 'Wilayah', on: false,
    legend: [['#94a3b8', 'Batas kecamatan', 'line']],
  },
  {
    id: 'kabupaten', label: 'Batas kabupaten/kota', group: 'Wilayah', on: true,
    legend: [['#334155', 'Batas kabupaten/kota', 'line']],
  },
  {
    id: 'jalan',
    label: 'Jalan utama', group: 'Aksesibilitas', on: true,
    legend: [
      ['#d7191c', 'Jalan tol', 'line'],
      ['#f59e0b', 'Jalan nasional', 'line'],
      ['#fb923c', 'Jalan primer', 'line'],
      ['#94a3b8', 'Jalan sekunder', 'line'],
    ],
  },
  {
    id: 'buffer', label: 'Buffer tol & pelabuhan', group: 'Aksesibilitas', on: false,
    legend: [
      ['#6baed6', 'Buffer 2 km (tol)'],
      ['#3182bd', 'Buffer 5 km'],
      ['#08519c', 'Buffer 10 km'],
      ['#2ca25f', 'Buffer pelabuhan'],
    ],
  },
  {
    id: 'service_area', label: 'Service area 30 menit', group: 'Aksesibilitas', on: false,
    legend: [['#762a83', 'Jangkauan gabungan 30 menit']],
  },
  {
    id: 'kesesuaian', label: 'Zona kesesuaian lahan', group: 'Analisis', on: false,
    legend: [
      ['#1a9850', 'Sangat sesuai'],
      ['#91cf60', 'Sesuai'],
      ['#fee08b', 'Cukup sesuai'],
    ],
  },
  {
    id: 'calon', label: 'Calon lokasi industri (digitasi)', group: 'Analisis', on: false,
    legend: [['#7b3294', 'Calon lokasi (4 poligon)']],
  },
  {
    id: 'kawasan', label: 'Kawasan industri (275)', group: 'Industri', on: true,
    legend: [
      ['#d94801', 'Kawasan industri'],
      ['#fdae6b', 'Klaster industri'],
    ],
  },
  {
    id: 'pelabuhan', label: 'Pelabuhan & bandara', group: 'Industri', on: true,
    legend: [
      ['#045a8d', 'Pelabuhan', 'point'],
      ['#0570b0', 'Terminal ferry', 'point'],
      ['#6a51a3', 'Bandara', 'point'],
      ['#969696', 'Fasilitas lain', 'point'],
    ],
  },
];

const state = {};        // id -> L.layer / L.imageOverlay
const featureIndex = []; // pencarian kawasan
const enabled = {};      // id -> bool

layerDefs.forEach((d) => { enabled[d.id] = !!d.on; });

/* ------------------------------------------------------------ style */
const styleKawasan = (f) => ({
  color: '#7f2704', weight: 0.7,
  fillColor: f.properties.kelas === 'Kawasan industri' ? '#d94801' : '#fdae6b',
  fillOpacity: 0.72,
});

const styleJalan = (f) => {
  const k = f.properties.kelas_jalan;
  const palette = {
    'Tol': ['#d7191c', 2.4],
    'Jalan nasional': ['#f59e0b', 1.9],
    'Jalan primer': ['#fb923c', 1.2],
    'Jalan sekunder': ['#94a3b8', 0.7],
  };
  const [c, w] = palette[k] || ['#cbd5e1', 0.6];
  return { color: c, weight: w, opacity: k === 'Jalan sekunder' ? 0.55 : 0.9 };
};

const styleCalon = {
  color: '#4a1a5c', weight: 1.6, dashArray: '6 4',
  fillColor: '#7b3294', fillOpacity: 0.45,
};

const styleKesesuaian = (f) => {  const c = { 'Sangat sesuai': '#1a9850', 'Sesuai': '#91cf60', 'Cukup sesuai': '#fee08b' }[f.properties.kelas] || '#cccccc';
  return { color: '#4d4d4d', weight: 0.4, fillColor: c, fillOpacity: 0.5 };
};

const styleBuffer = (f) => {
  const p = f.properties;
  let c = '#3182bd';
  if (p.jenis === 'Buffer pelabuhan') c = '#2ca25f';
  else if (p.jarak_km === 2) c = '#6baed6';
  else if (p.jarak_km === 10) c = '#08519c';
  return { color: c, weight: 0.8, fillColor: c, fillOpacity: 0.10, dashArray: '4 3' };
};

const styleService = {
  color: '#4c1d95', weight: 0.8, opacity: 0.55,
  fillColor: '#762a83', fillOpacity: 0.10,
};

/* ------------------------------------------------------------ loader */
async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Gagal memuat ${url} (${r.status})`);
  return r.json();
}

function register(mapLayer, def) {
  state[def.id] = mapLayer;
  if (enabled[def.id]) mapLayer.addTo(map);
}

async function buildLayers() {
  const [kawasan, kecamatan, kabupaten, jalan, pelabuhan, buffer, kesesuaian, calon, service, kdeMeta] =
    await Promise.all([
      getJSON('data/kawasan_industri.geojson'),
      getJSON('data/kecamatan.geojson'),
      getJSON('data/kabupaten.geojson'),
      getJSON('data/jalan.geojson'),
      getJSON('data/pelabuhan.geojson'),
      getJSON('data/buffer.geojson'),
      getJSON('data/kesesuaian.geojson'),
      getJSON('data/calon_lokasi.geojson'),
      getJSON('data/service_gabungan.geojson'),
      getJSON('data/kde_bounds.json'),
    ]);

  /* KDE overlay */
  const kde = L.imageOverlay('data/kde.png', kdeMeta.bounds, {
    opacity: 0.78, interactive: false, alt: 'Peta kerapatan kawasan industri',
  });
  register(kde, layerDefs.find((d) => d.id === 'kde'));

  /* batas kecamatan */
  const lyrKec = L.geoJSON(kecamatan, {
    style: { color: '#94a3b8', weight: 0.6, dashArray: '3 3', fill: false },
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindTooltip(p.kecamatan, { className: 'estate-label', direction: 'center' });
      l.bindPopup(popup(p.kecamatan, 'Kecamatan', [
        ['Kabupaten/kota', p.kabupaten],
        ['Luas', fmt.format(p.luas_km2) + ' km2'],
        ['Populasi', fmt.format(p.populasi) + ' jiwa'],
        ['Kepadatan', fmt.format(Math.round(p.kepadatan)) + ' jiwa/km2'],
      ]));
    },
  });
  register(lyrKec, layerDefs.find((d) => d.id === 'kecamatan'));

  /* batas kabupaten */
  const lyrKab = L.geoJSON(kabupaten, {
    style: { color: '#334155', weight: 1.8, dashArray: '7 4', fill: false },
    onEachFeature: (f, l) => {
      l.bindPopup(popup(f.properties.kabupaten, 'Kabupaten/kota', []));
    },
  });
  register(lyrKab, layerDefs.find((d) => d.id === 'kabupaten'));

  /* jalan */
  const lyrJalan = L.geoJSON(jalan, {
    style: styleJalan,
    onEachFeature: (f, l) => {
      const p = f.properties;
      if (!p.name) return;
      l.bindPopup(popup(p.name, p.kelas_jalan, [['Panjang', (p.panjang_km || 0).toFixed(2) + ' km']]));
    },
  });
  register(lyrJalan, layerDefs.find((d) => d.id === 'jalan'));

  /* buffer */
  const lyrBuffer = L.geoJSON(buffer, {
    style: styleBuffer,
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(popup(p.nama, 'Analisis buffer', [
        ['Jenis', p.jenis],
        ['Luas', fmt.format(Math.round(p.luas_km2)) + ' km2'],
      ]));
    },
  });
  register(lyrBuffer, layerDefs.find((d) => d.id === 'buffer'));

  /* service area */
  const lyrSa = L.geoJSON(service, {
    style: styleService,
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(popup(p.kawasan, 'Service area 30 menit', [
        ['Jumlah kawasan', fmt.format(p.jumlah_kawasan)],
      ]));
      l.bindTooltip(p.kawasan, { className: 'estate-label', direction: 'center' });
    },
  });
  register(lyrSa, layerDefs.find((d) => d.id === 'service_area'));

  /* kesesuaian */
  const lyrKes = L.geoJSON(kesesuaian, {
    style: styleKesesuaian,
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(popup(p.kelas, 'Zona kesesuaian lahan', [
        ['Luas', fmt.format(Math.round(p.luas_ha)) + ' ha'],
        ['', '(' + fmt.format(Math.round(p.luas_km2)) + ' km2)'],
      ]));
    },
  });
  register(lyrKes, layerDefs.find((d) => d.id === 'kesesuaian'));

  /* calon lokasi hasil digitasi */
  const lyrCalon = L.geoJSON(calon, {
    style: styleCalon,
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(popup(p.label, 'Calon lokasi (digitasi)', [
        ['Kecamatan', p.kecamatan + ' (' + p.kabupaten + ')'],
        ['Luas', fmt.format(Math.round(p.luas_ha)) + ' ha'],
        ['Kesesuaian', p.kesesuaian],
        ['Jarak kawasan eksisting', (p.jarak_industri_km || 0).toFixed(2) + ' km'],
      ]));
      l.bindTooltip(p.label, { className: 'estate-label', direction: 'top', sticky: true });
      featureIndex.push({ name: p.nama, layer: l, kab: p.kabupaten });
    },
  });
  register(lyrCalon, layerDefs.find((d) => d.id === 'calon'));

  /* kawasan industri */
  const lyrInd = L.geoJSON(kawasan, {
    style: styleKawasan,
    onEachFeature: (f, l) => {
      const p = f.properties;
      const nama = (p.name && p.name.trim()) ? p.name : (p.nama && p.nama !== 'Tanpa nama' ? p.nama : 'Kawasan industri tanpa nama');
      l.bindPopup(popup(nama, p.kelas || 'Kawasan industri', [
        ['Kabupaten/kota', p.kabupaten || '-'],
        ['Luas', fmt.format(Math.round(p.luas_ha)) + ' ha'],
      ]));
      if (p.name && p.name.trim()) {
        l.bindTooltip(p.name, { className: 'estate-label', direction: 'top', sticky: true });
        featureIndex.push({ name: p.name, layer: l, kab: p.kabupaten });
      }
    },
  });
  register(lyrInd, layerDefs.find((d) => d.id === 'kawasan'));

  /* pelabuhan & bandara */
  const lyrPel = L.geoJSON(pelabuhan, {
    pointToLayer: (f, latlng) => {
      const j = f.properties.jenis;
      const color = { 'Pelabuhan': '#045a8d', 'Terminal ferry': '#0570b0', 'Bandara': '#6a51a3' }[j] || '#969696';
      return L.circleMarker(latlng, {
        radius: j === 'Bandara' ? 7 : 5.5,
        color: '#ffffff', weight: 1.6, fillColor: color, fillOpacity: 1,
      });
    },
    onEachFeature: (f, l) => {
      const p = f.properties;
      l.bindPopup(popup(p.nama || 'Fasilitas tanpa nama', p.jenis || 'Fasilitas', []));
      if (p.nama) l.bindTooltip(p.nama, { className: 'estate-label', direction: 'top' });
    },
  });
  register(lyrPel, layerDefs.find((d) => d.id === 'pelabuhan'));

  buildLayerList();
  buildLegend();
}

/* ------------------------------------------------------------ panel layer */
function buildLayerList() {
  const host = document.getElementById('layer-list');
  const groups = [...new Set(layerDefs.map((d) => d.group))];
  host.innerHTML = groups.map((g) => {
    const rows = layerDefs.filter((d) => d.group === g).map((d) => {
      const color = d.legend[0][0];
      const cls = d.legend[0][2] === 'line' ? 'dot line' : 'dot';
      return `<label class="layer-row">
        <input type="checkbox" data-layer="${d.id}" ${enabled[d.id] ? 'checked' : ''}>
        <span class="${cls}" style="background:${color}"></span>
        <span>${d.label}</span>
      </label>`;
    }).join('');
    return `<div class="layer-group">${g}</div>${rows}`;
  }).join('');

  host.querySelectorAll('input[type=checkbox]').forEach((el) => {
    el.addEventListener('change', () => {
      const id = el.dataset.layer;
      enabled[id] = el.checked;
      const lyr = state[id];
      if (!lyr) return;
      if (el.checked) lyr.addTo(map); else map.removeLayer(lyr);
      buildLegend();
    });
  });
}

/* ------------------------------------------------------------ legenda */
function buildLegend() {
  const host = document.getElementById('legend');
  const defs = layerDefs.filter((d) => enabled[d.id] && d.legend);
  if (!defs.length) { host.innerHTML = '<p class="about-mini">Tidak ada layer aktif.</p>'; return; }
  host.innerHTML = defs.map((d) => {
    const rows = d.legend.map(([c, t, kind]) => {
      const cls = kind === 'line' ? 'sw line' : kind === 'point' ? 'sw point' : 'sw';
      return `<div class="legend-row"><span class="${cls}" style="background:${c}"></span><span>${t}</span></div>`;
    }).join('');
    return `<div class="legend-block"><h3>${d.label.replace(/\s*\(\d+\)/, '')}</h3>${rows}</div>`;
  }).join('');
}

/* ------------------------------------------------------------ pencarian */
function initSearch() {
  const input = document.getElementById('search');
  const box = document.getElementById('search-results');

  const unique = [];
  const seen = new Set();
  featureIndex.forEach((f) => {
    const key = f.name.toLowerCase();
    if (!seen.has(key)) { seen.add(key); unique.push(f); }
  });
  unique.sort((a, b) => a.name.localeCompare(b.name, 'id'));

  function setOpen(open) {
    box.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    if (!open) box.innerHTML = '';
  }

  function render(q) {
    const term = q.trim().toLowerCase();
    if (term.length < 2) { setOpen(false); return; }
    const hits = unique.filter((f) => f.name.toLowerCase().includes(term)).slice(0, 9);
    if (!hits.length) {
      box.innerHTML = `<p class="empty">Tidak ada kawasan bernama "${esc(q.trim())}". Coba kata kunci lain.</p>`;
    } else {
      box.innerHTML = hits.map((f) =>
        `<button type="button" role="option" aria-selected="false" data-name="${esc(f.name)}">${esc(f.name)}<br><small>${esc(f.kab || '')}</small></button>`).join('');
    }
    setOpen(true);
  }

  input.addEventListener('input', (e) => render(e.target.value));
  input.addEventListener('focus', (e) => { if (e.target.value.trim().length >= 2) render(e.target.value); });

  box.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (!btn) return;
    const f = unique.find((x) => x.name === btn.dataset.name);
    if (!f) return;
    setOpen(false);
    input.value = f.name;
    const bounds = f.layer.getBounds();
    map.flyToBounds(bounds.pad(0.35), { maxZoom: 15, duration: MOTION_MS });
    setTimeout(() => f.layer.openPopup(), REDUCE_MOTION ? 60 : 1000);
    if (window.innerWidth <= 900) document.getElementById('sidebar').classList.remove('open');
  });

  document.addEventListener('click', (e) => {
    if (!e.target.closest('.search-block')) setOpen(false);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { setOpen(false); input.blur(); }
    if (e.key === 'Enter' && !box.hidden) {
      const first = box.querySelector('button');
      if (first) first.click();
    }
  });
}

/* ------------------------------------------------------------ statistik */
async function initStats() {
  try {
    const s = await getJSON('data/ringkasan.json');
    const items = [
      [fmt.format(s.n_industri), 'kawasan industri'],
      [fmt.format(s.luas_industri_ha), 'hektare terpetakan'],
      [fmt.format(s.n_kecamatan_industri), 'kecamatan memiliki industri'],
      [(s.populasi / 1e6).toFixed(2).replace('.', ','), 'juta jiwa (2020)'],
    ];
    document.getElementById('stats').innerHTML = items
      .map(([v, t]) => `<div class="stat"><b>${v}</b><span>${t}</span></div>`).join('');
  } catch (err) {
    console.warn(err);
  }
}

/* ------------------------------------------------------------ interaksi peta */
function initMapUI() {
  const coords = document.getElementById('coords');
  const btnReset = document.getElementById('btn-reset');
  const btnFull = document.getElementById('btn-full');
  const btnDrawer = document.getElementById('btn-drawer');
  const sidebar = document.getElementById('sidebar');
  const isMobile = () => window.innerWidth <= 900;

  map.setView(INITIAL_VIEW.center, INITIAL_VIEW.zoom);
  const home = { center: L.latLng(INITIAL_VIEW.center), zoom: INITIAL_VIEW.zoom };
  const showCoords = (latlng) => {
    coords.textContent = `${latlng.lat.toFixed(4)}, ${latlng.lng.toFixed(4)} · z${map.getZoom()}`;
  };
  showCoords(home.center);

  setTimeout(() => map.invalidateSize(), 60);
  map.on('mousemove', (e) => showCoords(e.latlng));
  map.on('moveend', () => showCoords(map.getCenter()));

  btnReset.addEventListener('click', () => {
    map.flyTo(home.center, home.zoom, { duration: REDUCE_MOTION ? 0 : 0.8 });
  });

  const syncFull = () => {
    const on = !!document.fullscreenElement;
    btnFull.setAttribute('aria-pressed', String(on));
    btnFull.setAttribute('aria-label', on ? 'Keluar layar penuh' : 'Layar penuh');
    btnFull.title = on ? 'Keluar layar penuh' : 'Layar penuh';
  };
  btnFull.addEventListener('click', () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.();
    } else {
      document.exitFullscreen?.();
    }
  });
  document.addEventListener('fullscreenchange', syncFull);
  syncFull();

  /* modal dengan jebakan fokus */
  const modal = document.getElementById('modal');
  let lastFocus = null;
  const focusables = () => [...modal.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')]
    .filter((el) => !el.disabled && el.offsetParent !== null);

  const openModal = () => {
    lastFocus = document.activeElement;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    document.getElementById('modal-close').focus();
  };
  const closeModal = () => {
    if (modal.hidden) return;
    modal.hidden = true;
    document.body.style.overflow = '';
    if (lastFocus && typeof lastFocus.focus === 'function') lastFocus.focus();
  };

  document.getElementById('btn-info').addEventListener('click', openModal);
  document.getElementById('modal-close').addEventListener('click', closeModal);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  modal.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const list = focusables();
    if (!list.length) return;
    const first = list[0];
    const last = list[list.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  /* panel samping */
  const setDrawer = (open) => {
    sidebar.classList.toggle('open', open);
    btnDrawer.setAttribute('aria-expanded', String(open));
    btnDrawer.textContent = open ? 'Tutup' : 'Panel';
    if (isMobile() && !open) sidebar.setAttribute('inert', '');
    else sidebar.removeAttribute('inert');
  };
  btnDrawer.addEventListener('click', () => setDrawer(!sidebar.classList.contains('open')));
  map.on('click', () => setDrawer(false));
  setDrawer(false);

  let lastMobile = isMobile();
  window.addEventListener('resize', () => {
    const now = isMobile();
    if (now !== lastMobile) { lastMobile = now; setDrawer(false); }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!modal.hidden) { closeModal(); return; }
    const results = document.getElementById('search-results');
    if (isMobile() && sidebar.classList.contains('open') && results.hidden) setDrawer(false);
  });
}

/* ------------------------------------------------------------ start */
(async function start() {
  initMapUI();
  await initStats();
  try {
    await buildLayers();
    initSearch();
  } catch (err) {
    console.error(err);
    document.getElementById('stats').innerHTML =
      `<div class="stat" style="grid-column:1/-1"><b>Data gagal dimuat</b><span>${esc(err.message)}. Jalankan melalui server lokal (bukan file://).</span></div>`;
  }
})();








