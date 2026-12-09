/* Nearby — Web Bluetooth device finder. No server, no tracking: everything stays on this phone. */
(function () {
  'use strict';
  var C = window.NearbyClassifier;
  var STORE_KEY = 'nearby.v1';
  var LIVE_MS = 20000;
  var APP_VERSION = '1.0.0';
  var BLUEFY_URL = 'https://apps.apple.com/us/app/bluefy-web-ble-browser/id1492822055';

  var MFR_IDS = [0x004C, 0x0006, 0x0075, 0x00E0, 0x0087, 0x009E, 0x0057, 0x012D, 0x0171, 0x0157, 0x038F, 0x0059, 0x0002, 0x000F, 0x001D, 0x027D, 0x0553, 0x006B, 0x0067, 0x00C4, 0x05A7, 0x005D];
  var SERVICE_IDS = [0x1800, 0x180A, 0x180D, 0x180F, 0x1812, 0x1816, 0xFE2C, 0xFD44, 0xFEAA, 0xFE95, 0xFEE0, 0xFD5A, 0xFEED];

  /* ---------- tiny helpers ---------- */
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function icon(name, cls) { return '<svg class="i' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"/></svg>'; }
  var fmtFull = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  var fmtTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  var fmtDay = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' });
  function dubai(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var sameDay = fmtDay.format(d) === fmtDay.format(new Date());
    return (sameDay ? 'Today ' + fmtTime.format(d) : fmtFull.format(d).replace(',', '')) ;
  }
  function ago(ts) {
    var s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 5) return 'just now';
    if (s < 60) return s + 's ago';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' d ago';
  }
  var toastT;
  function toast(msg) {
    var t = $('#toast'); t.textContent = msg; t.hidden = false;
    clearTimeout(toastT); toastT = setTimeout(function () { t.hidden = true; }, 3800);
  }

  /* ---------- capability detection ---------- */
  var ua = navigator.userAgent || '';
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var inIframe = false; try { inIframe = window.self !== window.top; } catch (e) { inIframe = true; }
  var bt = navigator.bluetooth;
  var cap = {
    secure: window.isSecureContext !== false,
    iframe: inIframe,
    ios: isIOS,
    bluefy: /Bluefy/i.test(ua),
    bluetooth: !!bt,
    liveScan: !!(bt && typeof bt.requestLEScan === 'function'),
    pick: !!(bt && typeof bt.requestDevice === 'function'),
    watchAds: typeof window.BluetoothDevice !== 'undefined' && !!window.BluetoothDevice.prototype && 'watchAdvertisements' in window.BluetoothDevice.prototype,
    getDevices: !!(bt && typeof bt.getDevices === 'function'),
    wake: 'wakeLock' in navigator,
    adapter: null
  };
  if (bt && bt.getAvailability) bt.getAvailability().then(function (a) { cap.adapter = a; renderAll(); }).catch(function () {});

  /* ---------- state ---------- */
  var state = { devices: {}, scan: null, watching: {}, filter: 'all', sort: 'signal', q: '', portable: false, wake: false, tab: 'devices', demo: false };
  var wakeLock = null;

  function load() {
    try {
      var raw = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
      if (raw.devices) state.devices = raw.devices;
      if (raw.prefs) { state.sort = raw.prefs.sort || 'signal'; state.portable = !!raw.prefs.portable; }
    } catch (e) { state.devices = {}; }
  }
  var saveT;
  function save() {
    clearTimeout(saveT);
    saveT = setTimeout(function () {
      try {
        var out = {};
        Object.keys(state.devices).forEach(function (k) { if (!state.devices[k].demo) out[k] = state.devices[k]; });
        localStorage.setItem(STORE_KEY, JSON.stringify({ v: 1, devices: out, prefs: { sort: state.sort, portable: state.portable } }));
      } catch (e) { /* storage full or blocked: keep running in memory */ }
    }, 600);
  }

  /* ---------- device model ---------- */
  function classifyRecord(d) {
    var mfr = {};
    Object.keys(d.mfr || {}).forEach(function (k) {
      var samples = d.mfr[k] || [];
      mfr[k] = Number(k) === 0x004C ? samples.join('') : samples[samples.length - 1];
    });
    var res = C.classify({ name: d.name, manufacturerData: mfr, appearance: d.appearance, uuids: d.uuids });
    if (d.typeOverride && C.TYPES[d.typeOverride]) {
      var t = C.TYPES[d.typeOverride];
      res.type = d.typeOverride; res.label = t.label; res.group = t.group; res.icon = t.icon; res.portable = !!t.portable;
      res.confidence = 'high'; res.score = 1; res.reasons = ['You set this type manually'].concat(res.reasons);
    }
    d.cls = res;
    return d;
  }

  function upsert(id, patch, now) {
    now = now || Date.now();
    var d = state.devices[id];
    if (!d) { d = state.devices[id] = { id: id, firstSeen: now, count: 0, mfr: {}, uuids: [] }; }
    if (patch.name) d.name = patch.name;
    if (patch.rssi != null && !isNaN(patch.rssi)) { d.rssi = patch.rssi; d.rssiAvg = d.rssiAvg == null ? patch.rssi : Math.round(d.rssiAvg * 0.6 + patch.rssi * 0.4); }
    if (patch.txPower != null) d.txPower = patch.txPower;
    if (patch.appearance != null) d.appearance = patch.appearance;
    if (patch.uuids && patch.uuids.length) {
      patch.uuids.forEach(function (u) { if (d.uuids.indexOf(u) < 0 && d.uuids.length < 24) d.uuids.push(u); });
    }
    if (patch.mfr) {
      Object.keys(patch.mfr).forEach(function (k) {
        var arr = d.mfr[k] = d.mfr[k] || [];
        if (arr.indexOf(patch.mfr[k]) < 0) { arr.push(patch.mfr[k]); if (arr.length > 6) arr.shift(); }
      });
    }
    if (patch.demo) d.demo = true;
    d.lastSeen = now; d.count++;
    classifyRecord(d);
    return d;
  }

  /* ---------- Bluetooth events ---------- */
  function dvHex(dv) { return C.hex(C.toBytes(dv)); }
  function onAdv(ev) {
    try {
      var id = (ev.device && ev.device.id) || ev.id || 'unknown';
      var mfr = null;
      if (ev.manufacturerData && ev.manufacturerData.forEach) {
        mfr = {}; ev.manufacturerData.forEach(function (v, k) { mfr[k] = dvHex(v); });
      }
      var uuids = (ev.uuids || []).map(function (u) { return typeof u === 'number' ? C.shortUuid(u) : String(u).toLowerCase(); });
      if (ev.serviceData && ev.serviceData.forEach) ev.serviceData.forEach(function (v, k) { uuids.push(typeof k === 'number' ? C.shortUuid(k) : String(k).toLowerCase()); });
      upsert(id, {
        name: ev.name || (ev.device && ev.device.name) || '', rssi: ev.rssi, txPower: ev.txPower,
        appearance: ev.appearance, uuids: uuids, mfr: mfr
      });
      scheduleRender(); save();
    } catch (e) { console.warn('advertisement parse failed', e); }
  }

  async function watchDevice(dev) {
    if (!dev) return false;
    upsert(dev.id, { name: dev.name || '' });
    if (!cap.watchAds || typeof dev.watchAdvertisements !== 'function') return false;
    if (state.watching[dev.id]) return true;
    var ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    dev.addEventListener('advertisementreceived', onAdv);
    try {
      await dev.watchAdvertisements(ac ? { signal: ac.signal } : undefined);
      state.watching[dev.id] = { dev: dev, ac: ac };
      return true;
    } catch (e) {
      dev.removeEventListener('advertisementreceived', onAdv);
      console.warn('watchAdvertisements failed', e);
      return false;
    }
  }
  function stopWatching() {
    Object.keys(state.watching).forEach(function (k) {
      var w = state.watching[k];
      try { w.ac && w.ac.abort(); } catch (e) {}
      try { w.dev.removeEventListener('advertisementreceived', onAdv); } catch (e) {}
    });
    state.watching = {};
  }

  async function startLive() {
    if (!cap.liveScan) return toast('Continuous scan isn\'t available in this browser.');
    try {
      var scan = await bt.requestLEScan({ acceptAllAdvertisements: true, keepRepeatedDevices: true });
      bt.addEventListener('advertisementreceived', onAdv);
      state.scan = scan;
      await setWake(state.wake);
      toast('Scanning. Devices will appear as they advertise.');
    } catch (e) {
      console.warn('requestLEScan failed', e);
      if (e && e.name === 'NotAllowedError') toast('Permission was declined. Tap Start live scan to try again.');
      else toast('Live scan couldn\'t start (' + (e && e.name || 'error') + '). Use “Pick a nearby device”, or see Help.');
    }
    renderAll();
  }
  function stopLive() {
    try { state.scan && state.scan.stop(); } catch (e) {}
    try { bt && bt.removeEventListener('advertisementreceived', onAdv); } catch (e) {}
    state.scan = null; releaseWake(); renderAll();
  }

  async function pick() {
    if (!cap.pick) return;
    var attempts = [
      { acceptAllDevices: true, optionalManufacturerData: MFR_IDS, optionalServices: SERVICE_IDS },
      { acceptAllDevices: true, optionalServices: SERVICE_IDS },
      { acceptAllDevices: true }
    ];
    for (var i = 0; i < attempts.length; i++) {
      try {
        var dev = await bt.requestDevice(attempts[i]);
        var watched = await watchDevice(dev);
        var d = state.devices[dev.id];
        toast((d && d.name ? d.name : 'Device') + ' added' + (watched ? '' : ' (name only, since this browser can\'t stream signal)'));
        await setWake(state.wake);
        renderAll(); save();
        return;
      } catch (e) {
        if (e && e.name === 'NotFoundError') { return; }           // user closed the picker
        if (e && (e.name === 'TypeError' || e.name === 'SecurityError') && i < attempts.length - 1) continue;
        toast('Couldn\'t open the device picker (' + (e && e.name || 'error') + ').');
        return;
      }
    }
  }

  async function resumeKnown() {
    if (!cap.getDevices) return;
    try {
      var devs = await bt.getDevices();
      var n = 0;
      for (var i = 0; i < devs.length; i++) { if (await watchDevice(devs[i])) n++; }
      if (n) { toast('Watching ' + n + ' previously allowed device' + (n > 1 ? 's' : '')); renderAll(); }
    } catch (e) { /* not supported on this build */ }
  }

  /* ---------- wake lock ---------- */
  async function setWake(on) {
    state.wake = on;
    if (!cap.wake) return;
    if (on && (state.scan || Object.keys(state.watching).length)) {
      try { wakeLock = await navigator.wakeLock.request('screen'); } catch (e) {}
    } else releaseWake();
  }
  function releaseWake() { try { wakeLock && wakeLock.release(); } catch (e) {} wakeLock = null; }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && state.wake && (state.scan || Object.keys(state.watching).length)) setWake(true); });

  /* ---------- rendering ---------- */
  var rafT = null;
  function scheduleRender() { if (rafT) return; rafT = setTimeout(function () { rafT = null; renderAll(); }, 450); }

  function scanMode() {
    if (state.scan) return 'live';
    if (Object.keys(state.watching).length) return 'watch';
    return 'idle';
  }

  function renderStatus() {
    var m = scanMode(), pill = $('#statusPill'), txt = $('#statusText');
    pill.className = 'pill ' + (m === 'live' ? 'live' : m === 'watch' ? 'watch' : (cap.bluetooth && cap.secure && !cap.iframe ? 'idle' : 'off'));
    txt.textContent = m === 'live' ? 'Scanning' : m === 'watch' ? 'Watching ' + Object.keys(state.watching).length : (cap.bluetooth && cap.secure && !cap.iframe ? 'Ready' : 'History only');
  }

  function renderBanner() {
    var b = '';
    var url = esc(location.href.split('#')[0]);
    if (!cap.secure) {
      b = banner('bad', 'x', 'Needs a secure (https) page', 'Bluetooth only works on a secure address. Open this app using its https:// link.');
    } else if (cap.iframe) {
      b = banner('warn', 'x', 'Open Nearby in its own tab', 'Bluetooth is blocked inside embedded frames. Open the app directly in your browser.', '<a class="btn secondary" target="_top" href="' + url + '">Open Nearby full screen</a>');
    } else if (!cap.bluetooth && cap.ios) {
      b = banner('info', 'bt', 'On iPhone, open Nearby in Bluefy',
        'Safari and Chrome on iPhone don\'t allow websites to use Bluetooth. The free <strong>Bluefy</strong> browser does. Install it, then open this page inside Bluefy.',
        '<div class="btn-row"><a class="btn primary" href="' + BLUEFY_URL + '" target="_blank" rel="noopener">Get Bluefy (App Store)</a>' +
        '<a class="btn secondary" id="openBluefy" href="bluefy://open?url=' + encodeURIComponent(location.href.split('#')[0]) + '">Open in Bluefy</a>' +
        '<button class="btn ghost" id="copyUrl" type="button">Copy page link</button></div>' +
        '<p style="margin-top:8px;font-size:12.5px">Your saved history below still works here.</p>');
    } else if (!cap.bluetooth) {
      b = banner('warn', 'bt', 'This browser can\'t use Bluetooth',
        'Web Bluetooth isn\'t available here. Try <strong>Chrome</strong> on Android or desktop (Windows, macOS, Linux, ChromeOS), or <strong>Bluefy</strong> on iPhone. Firefox and desktop Safari don\'t support it.' +
        '<br>You can still browse, search and edit your saved history.');
    } else if (cap.adapter === false) {
      b = banner('warn', 'bt', 'Bluetooth looks switched off', 'Turn Bluetooth on (and on Android, Location too), then try again.');
    } else if (!cap.liveScan) {
      b = banner('info', 'bt', 'Pick-a-device mode',
        'This browser doesn\'t offer continuous scanning' + (cap.ios ? '' : ', but Chrome on Android can: enable <code>Experimental Web Platform features</code> in <code>chrome://flags</code>') + '. Until then tap <strong>Pick a nearby device</strong>, choose a device, and repeat. Everything you pick is saved to your history.',
        '<button class="btn ghost" type="button" data-goto="help">Show me how</button>');
    }
    $('#banner').innerHTML = b;
    var cu = $('#copyUrl'); if (cu) cu.onclick = function () { copy(location.href.split('#')[0]); };
  }
  function banner(kind, ic, title, html, extra) {
    return '<div class="banner ' + kind + '" role="note">' + icon(ic) + '<div><h3>' + esc(title) + '</h3><p>' + html + '</p>' + (extra || '') + '</div></div>';
  }

  function renderScanner() {
    var m = scanMode(), h = '';
    var canBT = cap.bluetooth && cap.secure && !cap.iframe;
    if (canBT) {
      if (cap.liveScan) {
        h += m === 'live'
          ? '<button class="btn stop" id="btnStop" type="button">' + icon('stop') + 'Stop scanning</button>'
          : '<button class="btn primary" id="btnLive" type="button">' + icon('bt') + 'Start live scan</button>';
      }
      h += '<button class="btn ' + (cap.liveScan ? 'secondary' : 'primary') + '" id="btnPick" type="button">' + icon('plus') + 'Pick a nearby device</button>';
      if (m === 'watch' && !state.scan) h += '<button class="btn ghost" id="btnStopWatch" type="button">Stop watching</button>';
    } else if (cap.ios && !cap.bluetooth) {
      h += '<button class="btn primary" type="button" data-goto="help">' + icon('help') + 'How to scan on iPhone</button>';
    } else {
      h += '<button class="btn secondary" type="button" data-goto="help">' + icon('help') + 'Setup help</button>';
    }
    $('#scanActions').innerHTML = h;
    $('#wakeRow').hidden = !(canBT && cap.wake);
    $('#wakeToggle').checked = state.wake;
    $('#scanNote').textContent = m === 'live' ? 'Listening for advertisements. Keep this page open and in front, since browsers pause scanning in the background.'
      : canBT ? 'Tip: stand near the devices you care about. Closer devices show stronger signal.' : 'Scanning is unavailable here. Your history stays viewable.';
    var el;
    if ((el = $('#btnLive'))) el.onclick = startLive;
    if ((el = $('#btnStop'))) el.onclick = stopLive;
    if ((el = $('#btnPick'))) el.onclick = pick;
    if ((el = $('#btnStopWatch'))) el.onclick = function () { stopWatching(); releaseWake(); renderAll(); };
  }

  function visibleDevices() {
    var q = state.q.trim().toLowerCase();
    var list = Object.keys(state.devices).map(function (k) { return state.devices[k]; }).filter(function (d) { return !!d.cls; });
    var counts = { all: list.length };
    list.forEach(function (d) { counts[d.cls.group] = (counts[d.cls.group] || 0) + 1; });
    var out = list.filter(function (d) {
      if (state.filter !== 'all' && d.cls.group !== state.filter) return false;
      if (state.portable && !d.cls.portable) return false;
      if (q) {
        var hay = [d.name, d.nickname, d.cls.label, d.cls.brand, d.cls.model, d.cls.owner].join(' ').toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });
    var s = state.sort;
    out.sort(function (a, b) {
      if (s === 'signal') { var ra = a.rssiAvg == null ? -999 : a.rssiAvg, rb = b.rssiAvg == null ? -999 : b.rssiAvg; return rb - ra || b.lastSeen - a.lastSeen; }
      if (s === 'recent') return b.lastSeen - a.lastSeen;
      if (s === 'first') return b.firstSeen - a.firstSeen;
      if (s === 'name') return displayName(a).localeCompare(displayName(b));
      if (s === 'type') return a.cls.label.localeCompare(b.cls.label) || displayName(a).localeCompare(displayName(b));
      return 0;
    });
    return { list: out, counts: counts, total: list.length };
  }
  function displayName(d) { return d.nickname || d.name || 'Unnamed device'; }
  function isLive(d) { return (scanMode() !== 'idle' || state.demo && d.demo) && Date.now() - d.lastSeen < LIVE_MS; }

  function renderStats(v) {
    var live = Object.keys(state.devices).filter(function (k) { return isLive(state.devices[k]); }).length;
    var portable = Object.keys(state.devices).filter(function (k) { return state.devices[k].cls && state.devices[k].cls.portable; }).length;
    $('#stats').innerHTML = stat(v.total, 'Devices found') + stat(live, 'Around you now') + stat(portable, 'Portable / handheld');
  }
  function stat(n, l) { return '<div class="stat"><b>' + n + '</b><span>' + l + '</span></div>'; }

  function renderChips(v) {
    $('#chips').innerHTML = C.GROUPS.map(function (g) {
      var n = v.counts[g.key] || 0;
      if (g.key !== 'all' && !n && state.filter !== g.key) return '';
      return '<button type="button" role="tab" aria-selected="' + (state.filter === g.key) + '" class="fchip' + (state.filter === g.key ? ' on' : '') + '" data-f="' + g.key + '">' + esc(g.label) + '<em>' + n + '</em></button>';
    }).join('');
  }

  function cardHTML(d) {
    var c = d.cls, p = C.proximity(d.rssiAvg != null ? d.rssiAvg : d.rssi), live = isLive(d);
    var sub = [c.label + (c.model && c.model !== c.label && c.model.toLowerCase().indexOf(c.label.toLowerCase().split(' ')[0]) < 0 ? ' · ' + c.model : ''), c.brand].filter(Boolean).join(' · ');
    var bars = '';
    for (var i = 1; i <= 4; i++) bars += '<i class="' + (i <= p.bars ? 'on' : '') + '"></i>';
    return '<button type="button" class="card g-' + c.group + '" data-id="' + esc(d.id) + '" aria-label="' + esc(displayName(d) + ', ' + c.label + ', ' + p.label) + '">' +
      '<div class="ico">' + icon(c.icon) + '</div>' +
      '<div class="main">' +
        '<div class="title' + (d.name || d.nickname ? '' : ' dim') + '">' + esc(displayName(d)) + '</div>' +
        '<div class="sub">' + esc(sub) + '</div>' +
        '<div class="tags">' +
          (live ? '<span class="tag live">Live</span>' : '') +
          (c.portable ? '<span class="tag portable">Portable</span>' : '') +
          '<span class="tag c-' + c.confidence + '">' + (c.confidence === 'high' ? 'High' : c.confidence === 'medium' ? 'Medium' : 'Low') + ' confidence</span>' +
          (c.owner ? '<span class="tag mine">' + esc(c.owner) + '</span>' : '') +
        '</div>' +
        '<div class="times">First seen ' + esc(dubai(d.firstSeen)) + '<br>Last seen ' + esc(dubai(d.lastSeen)) + ' · ' + esc(ago(d.lastSeen)) + '</div>' +
      '</div>' +
      '<div class="sig"><div class="bars" aria-hidden="true">' + bars + '</div><div class="prox ' + p.key + '">' + esc(p.label) + '</div>' +
        '<div class="rssi">' + (d.rssi != null ? esc(d.rssi + ' dBm') : '') + '</div>' + (p.approx ? '<div class="rssi">' + esc(p.approx) + '</div>' : '') + '</div>' +
    '</button>';
  }

  function renderList() {
    var v = visibleDevices();
    renderStats(v); renderChips(v);
    $('#list').innerHTML = v.list.map(cardHTML).join('');
    var empty = $('#empty');
    if (!v.list.length) {
      empty.hidden = false;
      if (v.total) empty.innerHTML = icon('search') + '<h3>No matches</h3><p>Try a different filter or clear the search.</p>';
      else {
        var canBT = cap.bluetooth && cap.secure && !cap.iframe;
        empty.innerHTML = icon('bt') + '<h3>No devices yet</h3><p>' + (canBT
          ? (cap.liveScan ? 'Tap <strong>Start live scan</strong>' : 'Tap <strong>Pick a nearby device</strong>') + ' and nearby phones, watches, laptops, earbuds and cars will show up here with names and types.'
          : 'Bluetooth isn\'t available in this browser. Devices you scan on a supported browser will appear here afterwards.') +
          '</p><p style="margin-top:10px"><button class="btn ghost" type="button" id="emptyDemo" style="display:inline-flex">Preview with demo devices</button></p>';
        var ed = $('#emptyDemo'); if (ed) ed.onclick = loadDemo;
      }
    } else empty.hidden = true;
  }

  function renderAll() { renderStatus(); renderBanner(); renderScanner(); renderList(); renderCaps(); }

  function renderCaps() {
    var rows = [
      [cap.secure, 'Secure page (https)', cap.secure ? '' : 'Bluetooth needs https.'],
      [!cap.iframe, 'Opened as a full page', cap.iframe ? 'Embedded frames can\'t use Bluetooth.' : ''],
      [cap.bluetooth, 'Web Bluetooth', cap.bluetooth ? '' : (cap.ios ? 'Not in Safari/Chrome on iPhone. Use Bluefy.' : 'Not supported by this browser.')],
      [cap.liveScan ? true : cap.bluetooth ? 'maybe' : false, 'Continuous live scan', cap.liveScan ? '' : cap.bluetooth ? 'Off. Enable “Experimental Web Platform features” in chrome://flags.' : ''],
      [cap.watchAds ? true : cap.bluetooth ? 'maybe' : false, 'Signal + data for picked devices', cap.watchAds ? '' : 'Names only, since this browser lacks watchAdvertisements.'],
      [cap.adapter === null ? 'maybe' : cap.adapter, 'Bluetooth adapter on', cap.adapter === null ? 'Not checked yet.' : cap.adapter ? '' : 'Turn Bluetooth on.'],
      ['no', 'Wi-Fi scanning', 'Not possible from any web page. See “Why can\'t it see Wi-Fi?”']
    ];
    var el = $('#capList');
    if (!el) return;
    el.innerHTML = rows.map(function (r) {
      var cls = r[0] === true ? 'yes' : r[0] === 'maybe' ? 'maybe' : 'no';
      var ic = r[0] === true ? 'check' : r[0] === 'maybe' ? 'help' : 'x';
      return '<li class="cap-' + cls + '"><svg class="i ' + cls + '"><use href="#i-' + ic + '"/></svg><div>' + esc(r[1]) + (r[2] ? '<small>' + esc(r[2]) + '</small>' : '') + '</div></li>';
    }).join('');
  }

  /* ---------- detail sheet ---------- */
  function openSheet(id) {
    var d = state.devices[id]; if (!d) return;
    var c = d.cls, p = C.proximity(d.rssiAvg != null ? d.rssiAvg : d.rssi);
    var typeOpts = '<option value="">Auto-detect (' + esc(C.TYPES[c.type === d.typeOverride ? classifyAuto(d) : c.type].label) + ')</option>' +
      Object.keys(C.TYPES).map(function (k) { return '<option value="' + k + '"' + (d.typeOverride === k ? ' selected' : '') + '>' + esc(C.TYPES[k].label) + '</option>'; }).join('');
    var mfrRows = Object.keys(d.mfr || {}).map(function (k) {
      var id16 = Number(k);
      return '<div class="raw"><strong>' + esc(C.COMPANIES[id16] || 'Company') + '</strong> (0x' + id16.toString(16).toUpperCase().padStart(4, '0') + ')<br>' + esc((d.mfr[k][d.mfr[k].length - 1] || '').slice(0, 120)) + '</div>';
    }).join('');
    var sheet = $('#sheet');
    sheet.innerHTML = '<div class="sheet g-' + c.group + '">' +
      '<div class="sheet-h"><div class="ico">' + icon(c.icon) + '</div><div><h3>' + esc(displayName(d)) + '</h3><div class="sub">' + esc(c.label + (c.brand ? ' · ' + c.brand : '')) + '</div></div>' +
      '<button class="x" id="sheetX" type="button" aria-label="Close">' + icon('x') + '</button></div>' +
      '<div class="tags">' + (c.portable ? '<span class="tag portable">Portable</span>' : '') + '<span class="tag c-' + c.confidence + '">' + c.confidence + ' confidence (' + Math.round(c.score * 100) + '%)</span>' + (d.demo ? '<span class="tag">Demo</span>' : '') + '</div>' +
      '<dl class="kv">' +
        '<dt>Signal</dt><dd>' + esc(p.label) + (d.rssi != null ? ' · ' + d.rssi + ' dBm' : '') + (p.approx ? ' · ' + esc(p.approx) : '') + '</dd>' +
        '<dt>First seen</dt><dd>' + esc(dubai(d.firstSeen)) + ' (Dubai)</dd>' +
        '<dt>Last seen</dt><dd>' + esc(dubai(d.lastSeen)) + ' · ' + esc(ago(d.lastSeen)) + '</dd>' +
        '<dt>Sightings</dt><dd>' + d.count + '</dd>' +
        (c.model ? '<dt>Model</dt><dd>' + esc(c.model) + '</dd>' : '') +
        (d.txPower != null ? '<dt>Tx power</dt><dd>' + esc(d.txPower) + ' dBm</dd>' : '') +
        (d.appearance ? '<dt>Appearance</dt><dd>0x' + Number(d.appearance).toString(16).toUpperCase() + '</dd>' : '') +
        (d.uuids && d.uuids.length ? '<dt>Services</dt><dd>' + esc(d.uuids.join(', ')) + '</dd>' : '') +
      '</dl>' +
      '<h3 style="font-size:13px;color:var(--mut);text-transform:uppercase;letter-spacing:.5px">Why this type?</h3>' +
      '<ul class="why">' + c.reasons.map(function (r) { return '<li>' + esc(r) + '</li>'; }).join('') + '</ul>' +
      (mfrRows ? '<h3 style="font-size:13px;color:var(--mut);text-transform:uppercase;letter-spacing:.5px;margin-top:12px">Raw manufacturer data</h3>' + mfrRows : '') +
      '<label class="field">Your name for it<input id="fNick" type="text" maxlength="40" placeholder="e.g. Dad\'s car" value="' + esc(d.nickname || '') + '"></label>' +
      '<label class="field">Type<select id="fType">' + typeOpts + '</select></label>' +
      '<div class="btn-row"><button class="btn primary" id="sheetSave" type="button">Save</button><button class="btn danger" id="sheetForget" type="button">Forget</button></div>' +
      '</div>';
    if (!sheet.open) sheet.showModal();
    $('#sheetX').onclick = function () { sheet.close(); };
    $('#sheetSave').onclick = function () {
      d.nickname = $('#fNick').value.trim() || undefined;
      d.typeOverride = $('#fType').value || undefined;
      classifyRecord(d); save(); sheet.close(); renderAll(); toast('Saved');
    };
    $('#sheetForget').onclick = function () { delete state.devices[id]; save(); sheet.close(); renderAll(); toast('Device forgotten'); };
  }
  function classifyAuto(d) { var t = d.typeOverride; d.typeOverride = undefined; var r = classifyRecord(d).cls.type; d.typeOverride = t; classifyRecord(d); return r; }

  /* ---------- demo + tools ---------- */
  function loadDemo() {
    var now = Date.now();
    var demo = [
      { id: 'demo-1', name: 'Alex\u2019s iPhone', rssi: -48, mfr: { 76: '100540186f1234' } },
      { id: 'demo-2', name: 'Alex\u2019s Apple Watch', rssi: -52 },
      { id: 'demo-3', name: 'MacBook Pro', rssi: -63, mfr: { 76: '0c0e0001020304' } },
      { id: 'demo-4', name: 'AirPods Pro', rssi: -58, mfr: { 76: '071901' + '0e20' + '55990000000000000000000000000000000000' } },
      { id: 'demo-5', name: 'Galaxy S24', rssi: -71, mfr: { 117: '420401' } },
      { id: 'demo-6', name: 'BMW 12345', rssi: -77, uuids: ['111e'] },
      { id: 'demo-7', name: 'Tesla Model Y', rssi: -88 },
      { id: 'demo-8', name: 'DESKTOP-ABC', rssi: -69 },
      { id: 'demo-9', name: 'LAPTOP-XYZ', rssi: -74 },
      { id: 'demo-10', name: '', rssi: -66, mfr: { 76: '1005431a6f1234' } },
      { id: 'demo-11', name: '', rssi: -80, mfr: { 76: '12190010aabbcc' } },
      { id: 'demo-12', name: 'JBL Flip 6', rssi: -61 }
    ];
    demo.forEach(function (x, i) {
      var d = upsert(x.id, { name: x.name, rssi: x.rssi, mfr: x.mfr, uuids: x.uuids, demo: true }, now - i * 1500);
      d.firstSeen = now - (3 + i) * 60000; d.demo = true; d.count = 12 + i;
    });
    state.demo = true;
    renderAll(); switchTab('devices'); toast('Demo devices loaded. They are not saved.');
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast('Copied'); }, function () { toast('Copy failed. Select and copy manually.'); });
    else toast('Copy not available. Select it manually.');
  }

  function switchTab(name) {
    state.tab = name;
    $$('.view').forEach(function (v) { v.classList.toggle('active', v.id === 'view-' + name); });
    $$('.tab').forEach(function (t) { t.classList.toggle('active', t.dataset.view === name); });
    window.scrollTo(0, 0);
  }

  /* ---------- wiring ---------- */
  function wire() {
    $$('.tab').forEach(function (t) { t.onclick = function () { switchTab(t.dataset.view); }; });
    document.addEventListener('click', function (e) {
      var g = e.target.closest('[data-goto]'); if (g) { switchTab(g.dataset.goto); return; }
      var f = e.target.closest('.fchip'); if (f) { state.filter = f.dataset.f; renderList(); return; }
      var c = e.target.closest('.card'); if (c) openSheet(c.dataset.id);
    });
    $('#search').oninput = function (e) { state.q = e.target.value; renderList(); };
    $('#sort').value = state.sort;
    $('#sort').onchange = function (e) { state.sort = e.target.value; save(); renderList(); };
    $('#portableOnly').checked = state.portable;
    $('#portableOnly').onchange = function (e) { state.portable = e.target.checked; save(); renderList(); };
    $('#wakeToggle').onchange = function (e) { setWake(e.target.checked); };
    $('#demoBtn').onclick = loadDemo;
    $('#clearBtn').onclick = function () {
      if (!confirm('Clear all saved devices from this phone?')) return;
      state.devices = {}; state.demo = false; try { localStorage.removeItem(STORE_KEY); } catch (e) {} renderAll(); toast('History cleared');
    };
    $('#exportBtn').onclick = function () {
      var rows = Object.keys(state.devices).filter(function (k) { return !state.devices[k].demo; }).map(function (k) {
        var d = state.devices[k];
        return { name: displayName(d), type: d.cls.label, brand: d.cls.brand, confidence: d.cls.confidence, rssi: d.rssi, firstSeenDubai: dubai(d.firstSeen), lastSeenDubai: dubai(d.lastSeen), sightings: d.count };
      });
      if (!rows.length) return toast('Nothing to export yet.');
      var blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'nearby-history.json'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    };
    $('#copyFlag').onclick = function () { copy('chrome://flags/#enable-experimental-web-platform-features'); };
    $('#verLine').textContent = 'Nearby v' + APP_VERSION + ' · no server, no tracking';
    $('#sheet').addEventListener('click', function (e) { if (e.target === $('#sheet')) $('#sheet').close(); });
    setInterval(function () { if (state.tab === 'devices' && !$('#sheet').open) renderList(); }, 3000);
  }

  function registerSW() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('sw.js').catch(function (e) { console.warn('SW registration failed', e); });
    }
  }

  load();
  Object.keys(state.devices).forEach(function (k) { classifyRecord(state.devices[k]); });
  wire(); renderAll(); registerSW();
  if (/[?&]demo=1/.test(location.search)) loadDemo();
  if (cap.bluetooth && cap.secure && !cap.iframe) resumeKnown();
  window.__nearby = { state: state, cap: cap, classify: C.classify };   // handy for debugging/tests
})();
