document.addEventListener('DOMContentLoaded', () => {
  const origFetch = window.fetch;
  window.fetch = async (...args) => {
    const res = await origFetch(...args);
    if (res.status === 401) window.location.reload();
    return res;
  };

  const dbSelect = document.getElementById('db-select');
  const keyList = document.getElementById('key-list');
  const keyDetail = document.getElementById('key-detail');
  const pagination = document.getElementById('pagination');
  const firstBtn = document.getElementById('first-btn');
  const prevBtn = document.getElementById('prev-btn');
  const nextBtn = document.getElementById('next-btn');
  const lastBtn = document.getElementById('last-btn');
  const pageIndicator = document.getElementById('page-indicator');

  const redisVersion = document.getElementById('redis-version');
  const redisMemory = document.getElementById('redis-memory');
  const mobileVersion = document.getElementById('mobile-version');
  const sidebarTitle = document.getElementById('sidebar-title');
  const patternInput = document.getElementById('pattern-input');
  const deleteBar = document.getElementById('delete-bar');
  const deleteBtn = document.getElementById('delete-btn');
  const selectedCount = document.getElementById('selected-count');
  const selectAllCb = document.getElementById('select-all-cb');

  const settingsBtn = document.getElementById('settings-btn');
  const settingsPanel = document.getElementById('settings-panel');
  const maxKeysInput = document.getElementById('max-keys');
  const maxValuesInput = document.getElementById('max-values');
  const fontSizeInput = document.getElementById('font-size');
  const fontSizeLabel = document.getElementById('font-size-label');
  const darkToggle = document.getElementById('dark-toggle');
  const groupToggle = document.getElementById('group-toggle');

  let pageSize = 500;
  let detailPageSize = 100;

  let activeEl = null;
  let currentDb = 0;
  let currentPattern = '*';
  let allKeys = [];
  let page = 0;
  let detailData = null;
  let detailPage = 0;
  let selectedKeys = new Set();
  let groupEnabled = false;
  let expandedGroups = new Set();
  let ttlTimer = null;
  let ttlRemaining = -1;

  function clearTtlTimer() {
    if (ttlTimer) { clearInterval(ttlTimer); ttlTimer = null; }
  }

  function startTtlTimer(ttl) {
    clearTtlTimer();
    if (ttl <= 0) return;
    ttlRemaining = ttl;
    updateTtlDisplay();
    ttlTimer = setInterval(() => {
      ttlRemaining--;
      if (ttlRemaining <= 0) {
        ttlRemaining = 0;
        clearTtlTimer();
      }
      updateTtlDisplay();
    }, 1000);
  }

  function updateTtlDisplay() {
    const el = document.getElementById('ttl-display');
    if (!el) return;
    el.textContent = ttlRemaining > 0 ? ttlRemaining + 's' : 'TTL Expired!';
  }

  function lsGet(key, def = null) {
    try { const v = localStorage.getItem(key); return v !== null ? v : def; } catch { return def; }
  }

  function lsSet(key, val) {
    try { localStorage.setItem(key, String(val)); } catch {}
  }

  const typeColorVariants = {
    badge: {
      string: 'text-green-700 bg-green-100',
      list: 'text-blue-700 bg-blue-100',
      set: 'text-purple-700 bg-purple-100',
      hash: 'text-orange-700 bg-orange-100',
      zset: 'text-teal-700 bg-teal-100',
      geo: 'text-amber-700 bg-amber-100',
      hyperloglog: 'text-indigo-700 bg-indigo-100',
      stream: 'text-pink-700 bg-pink-100',
    },
    detail: {
      string: 'text-green-600 bg-green-50',
      list: 'text-blue-600 bg-blue-50',
      set: 'text-purple-600 bg-purple-50',
      hash: 'text-orange-600 bg-orange-50',
      zset: 'text-teal-600 bg-teal-50',
      geo: 'text-amber-600 bg-amber-50',
      hyperloglog: 'text-indigo-600 bg-indigo-50',
      stream: 'text-pink-600 bg-pink-50',
      unknown: 'text-gray-600 bg-gray-50',
    },
  };

  function saveDb() {
    lsSet('redisAdminDb', currentDb);
  }

  async function loadDatabases() {
    try {
      const res = await fetch('?action=databases');
      if (!res.ok) throw new Error();
      const data = await res.json();

      let savedDb = null;
      const v = lsGet('redisAdminDb'); if (v !== null) savedDb = parseInt(v, 10);

      const available = new Set(data.databases.map(d => d.id));
      if (savedDb !== null && !available.has(savedDb)) savedDb = null;

      let hasSelected = false;
      for (const db of data.databases) {
        const opt = document.createElement('option');
        opt.value = db.id;
        opt.textContent = db.count > 0 ? db.id + ' (' + db.count + ')' : db.id + ' (empty)';
        const shouldSelect = savedDb !== null ? db.id === savedDb : (!hasSelected && (db.count > 0 || db.id === 0));
        if (shouldSelect) {
          opt.selected = true;
          currentDb = db.id;
          hasSelected = true;
        }
        dbSelect.appendChild(opt);
      }
    } catch {
      dbSelect.innerHTML = '<option value="0">0 (empty)</option>';
    }
  }

  async function loadKeys() {
    clearTtlTimer();
    allKeys = [];
    page = 0;
    activeEl = null;
    selectedKeys.clear();
    expandedGroups.clear();
    updateDeleteBar();
    keyList.innerHTML = '<div class="px-5 py-3 text-sm text-gray-400">Loading…</div>';
    keyDetail.innerHTML = '';

    try {
      const url = '?action=keys&db=' + currentDb + '&pattern=' + encodeURIComponent(currentPattern);
      const res = await fetch(url);
      if (!res.ok) throw new Error('Failed to fetch keys');
      const data = await res.json();
      allKeys = data.keys || [];
    } catch {
      keyList.innerHTML = '<div class="px-5 py-3 text-sm text-red-500">Could not connect to Redis</div>';
      pagination.classList.add('hidden');
      return;
    }

    renderKeys();
    updatePagination();
  }

  function renderKeys() {
    keyList.innerHTML = '';

    if (!allKeys.length) {
      keyList.innerHTML = '<div class="px-5 py-3 text-sm text-gray-400">No keys found</div>';
      updateDeleteBar();
      return;
    }

    if (!groupEnabled) {
      const start = page * pageSize;
      const end = start + pageSize;
      const slice = allKeys.slice(start, end);
      if (!slice.length) {
        keyList.innerHTML = '<div class="px-5 py-3 text-sm text-gray-400">No keys found</div>';
        updateDeleteBar();
        return;
      }
      for (const item of slice) {
        keyList.appendChild(createKeyRow(item, false));
      }
      updateDeleteBar();
      return;
    }

    const groups = computeGroups(allKeys);
    const totalPages = Math.ceil(groups.length / pageSize) || 1;
    if (page >= totalPages) page = Math.max(0, totalPages - 1);
    const start = page * pageSize;
    const end = start + pageSize;
    const slice = groups.slice(start, end);

    for (const group of slice) {
      const isExpandable = group.keys.length > 1 || group.keys[0].name !== group.name;

      if (!isExpandable) {
        keyList.appendChild(createKeyRow(group.keys[0], false));
        continue;
      }

      const isExpanded = expandedGroups.has(group.name);

      const header = document.createElement('div');
      header.className = 'px-5 py-1.5 text-xs text-gray-700 cursor-pointer hover:bg-gray-100 transition-colors flex items-center gap-2 min-w-0 select-none';

      const arrow = document.createElement('span');
      arrow.className = 'text-[10px] shrink-0 text-gray-400 w-3 text-center';
      arrow.textContent = isExpanded ? '▼' : '▶';

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'shrink-0 accent-blue-500 cursor-pointer';
      const allSelected = group.keys.every(k => selectedKeys.has(k.name));
      const someSelected = group.keys.some(k => selectedKeys.has(k.name));
      cb.checked = allSelected;
      cb.indeterminate = someSelected && !allSelected;
      cb.addEventListener('change', (e) => {
        e.stopPropagation();
        for (const k of group.keys) {
          if (cb.checked) selectedKeys.add(k.name);
          else selectedKeys.delete(k.name);
        }
        updateDeleteBar();
        renderKeys();
      });

      const name = document.createElement('span');
      name.className = 'truncate font-semibold';
      name.textContent = group.name;

      const count = document.createElement('span');
      count.className = 'text-gray-400 shrink-0 ml-auto';
      count.textContent = group.keys.length + ' keys';

      header.appendChild(arrow);
      header.appendChild(cb);
      header.appendChild(name);
      header.appendChild(count);
      header.addEventListener('click', (e) => {
        if (e.target === cb) return;
        if (isExpanded) expandedGroups.delete(group.name);
        else expandedGroups.add(group.name);
        renderKeys();
      });
      keyList.appendChild(header);

      if (isExpanded) {
        for (const item of group.keys) {
          keyList.appendChild(createKeyRow(item, true));
        }
      }
    }
    updateDeleteBar();
  }

  function getTotalCount() {
    if (!groupEnabled) return allKeys.length;
    return computeGroups(allKeys).length;
  }

  function updatePagination() {
    if (!allKeys.length) {
      pagination.classList.add('hidden');
      return;
    }
    pagination.classList.remove('hidden');
    const total = getTotalCount();
    const totalPages = Math.ceil(total / pageSize) || 1;
    pageIndicator.textContent = 'Page ' + (page + 1) + ' / ' + totalPages;
    firstBtn.disabled = page === 0;
    prevBtn.disabled = page === 0;
    nextBtn.disabled = page >= totalPages - 1;
    lastBtn.disabled = page >= totalPages - 1;
  }

  function getCurrentPageKeys() {
    if (!groupEnabled) {
      const start = page * pageSize;
      const end = start + pageSize;
      return allKeys.slice(start, end);
    }
    const groups = computeGroups(allKeys);
    const totalPages = Math.ceil(groups.length / pageSize) || 1;
    const gStart = page * pageSize;
    const gEnd = gStart + pageSize;
    const slice = groups.slice(gStart, gEnd);
    const names = [];
    for (const g of slice) {
      for (const k of g.keys) names.push(k.name);
    }
    return names;
  }

  function updateDeleteBar() {
    const count = selectedKeys.size;
    if (count > 0) {
      deleteBar.classList.remove('hidden');
      selectedCount.textContent = count + ' selected';
    } else {
      deleteBar.classList.add('hidden');
    }
    if (selectAllCb) {
      const pageKeys = getCurrentPageKeys();
      if (!pageKeys.length) { selectAllCb.checked = false; selectAllCb.indeterminate = false; return; }
      const allSelected = pageKeys.every(n => selectedKeys.has(n));
      const someSelected = pageKeys.some(n => selectedKeys.has(n));
      selectAllCb.checked = allSelected;
      selectAllCb.indeterminate = someSelected && !allSelected;
    }
  }

  function computeGroups(keys) {
    const map = {};
    for (const k of keys) {
      const g = k.name.includes(':') ? k.name.split(':')[0] : k.name;
      if (!map[g]) map[g] = [];
      map[g].push(k);
    }
    const names = Object.keys(map).sort();
    return names.map(n => ({ name: n, keys: map[n] }));
  }

  function createKeyRow(item, indent) {
    const el = document.createElement('div');
    el.className = (indent ? 'pl-10 ' : '') + 'px-5 py-1.5 text-xs text-gray-700 cursor-pointer hover:bg-gray-100 transition-colors flex items-center gap-2 min-w-0';
    el.dataset.originalClass = el.className;
    el.dataset.keyName = item.name;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'shrink-0 accent-blue-500 cursor-pointer';
    cb.dataset.keyName = item.name;
    cb.checked = selectedKeys.has(item.name);
    cb.addEventListener('change', (e) => {
      e.stopPropagation();
      if (cb.checked) selectedKeys.add(item.name);
      else selectedKeys.delete(item.name);
      updateDeleteBar();
    });

    const badge = document.createElement('span');
    badge.className = 'text-[10px] font-semibold px-1.5 py-0.5 rounded shrink-0 ' + (typeColorVariants.badge[item.type] || 'text-gray-700 bg-gray-100');
    badge.textContent = item.type.charAt(0).toUpperCase();

    const name = document.createElement('span');
    name.className = 'truncate';
    const showCount = item.count > 0 && item.type !== 'string' && item.type !== 'unknown';
    name.textContent = item.name + (showCount ? ' (' + item.count + ')' : '');

    el.appendChild(cb);
    el.appendChild(badge);
    el.appendChild(name);
    el.addEventListener('click', (e) => {
      if (e.target === cb) return;
      selectKey(item.name, el);
    });
    return el;
  }

  if (selectAllCb) {
    selectAllCb.addEventListener('change', () => {
      const pageKeys = getCurrentPageKeys();
      for (const n of pageKeys) {
        if (selectAllCb.checked) selectedKeys.add(n);
        else selectedKeys.delete(n);
      }
      updateDeleteBar();
      renderKeys();
    });
  }

  deleteBtn.addEventListener('click', async () => {
    const keys = Array.from(selectedKeys);
    if (!keys.length) return;
    if (!confirm('Delete ' + keys.length + ' selected key' + (keys.length > 1 ? 's' : '') + '?')) return;
    try {
      const res = await fetch('?action=delete&db=' + currentDb, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'keys=' + encodeURIComponent(JSON.stringify(keys)),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      selectedKeys.clear();
      loadKeys();
    } catch (e) {
      console.error('[deleteKeys]', e);
      alert('Failed to delete keys');
    }
  });

  document.getElementById('flush-btn').addEventListener('click', async () => {
    if (!confirm('Flush entire database ' + currentDb + '?')) return;
    try {
      const res = await fetch('?action=flushdb&db=' + currentDb, { method: 'POST' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      loadKeys();
    } catch (e) {
      console.error('[flushDb]', e);
      alert('Failed to flush database');
    }
  });

  const addKeyForm = document.getElementById('add-key-form');
  const addKeyType = document.getElementById('add-key-type');

  document.getElementById('add-key-btn').addEventListener('click', () => {
    addKeyForm.classList.toggle('hidden');
    if (!addKeyForm.classList.contains('hidden')) {
      document.getElementById('add-key-name').focus();
    }
  });

  addKeyType.addEventListener('change', () => {
    const t = addKeyType.value;
    document.getElementById('add-key-field').classList.toggle('hidden', t !== 'hash' && t !== 'stream');
    document.getElementById('add-key-score').classList.toggle('hidden', t !== 'zset');
    document.getElementById('add-key-lon').classList.toggle('hidden', t !== 'geo');
    document.getElementById('add-key-lat').classList.toggle('hidden', t !== 'geo');
  });

  document.getElementById('add-key-cancel').addEventListener('click', () => {
    addKeyForm.classList.add('hidden');
  });

  document.getElementById('add-key-save').addEventListener('click', async () => {
    const key = document.getElementById('add-key-name').value.trim();
    const type = addKeyType.value;
    const value = document.getElementById('add-key-value').value;
    if (!key) { alert('Key name cannot be empty'); return; }
    if (!value) { alert('Value cannot be empty'); return; }
    const parts = { key, type, value, db: currentDb };
    if (type === 'hash' || type === 'stream') {
      parts.field = document.getElementById('add-key-field').value;
      if (!parts.field) { alert('Field cannot be empty'); return; }
    }
    if (type === 'zset') {
      parts.score = document.getElementById('add-key-score').value;
      if (!parts.score) { alert('Score cannot be empty'); return; }
    }
    if (type === 'geo') {
      parts.lon = document.getElementById('add-key-lon').value;
      parts.lat = document.getElementById('add-key-lat').value;
      if (!parts.lon) { alert('Longitude is required'); return; }
      if (!parts.lat) { alert('Latitude is required'); return; }
    }
    try {
      const body = Object.entries(parts).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
      const res = await fetch('?action=set', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      for (const inp of addKeyForm.querySelectorAll('input')) inp.value = '';
      addKeyForm.classList.add('hidden');
      loadKeys();
    } catch (e) {
      console.error('[addKey]', e);
      alert('Failed to add key');
    }
  });

  function goToPage(n) {
    const total = getTotalCount();
    const totalPages = Math.ceil(total / pageSize) || 1;
    const newPage = n === Infinity ? totalPages - 1 : Math.max(0, Math.min(totalPages - 1, n));
    if (newPage !== page) { page = newPage; renderKeys(); updatePagination(); }
  }

  async function selectKey(key, el) {
    clearTtlTimer();
    if (activeEl) {
      activeEl.className = activeEl.dataset.originalClass || 'px-5 py-1.5 text-xs text-gray-700 cursor-pointer hover:bg-gray-100 transition-colors flex items-center gap-2 min-w-0';
    }
    activeEl = el;
    const hasIndent = el.dataset.originalClass?.includes('pl-10');
    const indentClass = hasIndent ? 'pl-10 ' : '';
    el.className = indentClass + 'px-5 py-1.5 text-xs bg-blue-50 text-blue-700 cursor-pointer transition-colors flex items-center gap-2 min-w-0 font-medium';

      keyDetail.innerHTML = '<div class="text-sm text-gray-400">Loading…</div>';

    try {
      const res = await fetch('?action=get&key=' + encodeURIComponent(key) + '&db=' + currentDb + '&offset=0&count=' + detailPageSize);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data || data.error) throw new Error(data?.error || 'Server error');
      detailData = data;
      detailPage = 0;
      ttlRemaining = data.ttl > 0 ? data.ttl : -1;
      renderDetailSlice();
      startTtlTimer(data.ttl);
      saveSelectedKey(key);
      if (window.innerWidth < 768) {
        keyDetail.scrollIntoView({ behavior: 'smooth' });
      }
    } catch (e) {
      console.error('[selectKey]', e);
      keyDetail.innerHTML = '<div class="text-sm text-red-500">Failed to load value</div>';
    }
  }

  function renderDetailSlice() {
    const data = detailData;
    if (!data) return;

    let ttlLabel;
    if (data.ttl === -1) {
      ttlLabel = 'No expiration';
    } else if (ttlRemaining === 0) {
      ttlLabel = 'TTL Expired!';
    } else if (ttlRemaining > 0) {
      ttlLabel = ttlRemaining + 's';
    } else {
      ttlLabel = data.ttl + 's';
    }

    let html = '';

    html += '<div class="mb-6">';
    html += '  <div class="flex items-center gap-3 mb-1">';
    html += '    <h2 class="text-lg font-semibold text-gray-800 break-all font-mono">' + escapeHtml(data.key) + '</h2>';
    html += '    <span class="text-xs font-medium px-2 py-0.5 rounded ' + (typeColorVariants.detail[data.type] || typeColorVariants.detail.unknown) + '">' + data.type + '</span>';
    html += '  </div>';
    if (data.memory_usage) {
      html += '  <div class="text-xs text-gray-400">Mem: ' + escapeHtml(data.memory_usage) + ' &middot; <span id="ttl-display">' + ttlLabel + '</span></div>';
    } else {
      html += '  <div id="ttl-display" class="text-xs text-gray-400">' + ttlLabel + '</div>';
    }
    html += '  <div class="key-actions flex flex-wrap gap-2 mt-2">';
    html += '    <button data-action-ttl="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-2 py-0.5 rounded border border-gray-200 cursor-pointer">Set TTL</button>';
    html += '    <button data-action-rename="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-2 py-0.5 rounded border border-gray-200 cursor-pointer">Rename</button>';
    html += '    <button data-action-delete="" class="text-xs text-red-600 hover:text-red-800 bg-red-50 hover:bg-red-100 px-2 py-0.5 rounded border border-red-200 cursor-pointer">Delete</button>';
    if (data.type === 'hash' || data.type === 'set' || data.type === 'zset' || data.type === 'geo' || data.type === 'list' || data.type === 'stream' || data.type === 'hyperloglog') {
      html += '    <button data-action-add="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-2 py-0.5 rounded border border-gray-200 cursor-pointer">+ Add Entry</button>';
    }
    if (data.type === 'zset') {
      html += '    <button data-action-view-geo="" class="text-xs text-amber-600 hover:text-amber-800 bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded border border-amber-200 cursor-pointer">View as Geo</button>';
    }
    if (data.type === 'geo') {
      html += '    <button data-action-view-zset="" class="text-xs text-teal-600 hover:text-teal-800 bg-teal-50 hover:bg-teal-100 px-2 py-0.5 rounded border border-teal-200 cursor-pointer">View as Zset</button>';
    }
    html += '  </div>';
    html += '</div>';
    if (data.type === 'hash' || data.type === 'set' || data.type === 'zset' || data.type === 'list' || data.type === 'stream' || data.type === 'hyperloglog') {
      html += '<div id="add-entry-form" class="hidden mb-4 flex flex-wrap items-center gap-1.5">';
      if (data.type === 'hash' || data.type === 'stream') {
        html += '  <input id="add-field" type="text" placeholder="Field" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-28 font-mono">';
        html += '  <input id="add-value" type="text" placeholder="Value" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-40 font-mono">';
      } else if (data.type === 'set') {
        html += '  <input id="add-value" type="text" placeholder="Member" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-40 font-mono">';
      } else if (data.type === 'list') {
        html += '  <input id="add-value" type="text" placeholder="Value" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-40 font-mono">';
      } else if (data.type === 'zset') {
        html += '  <input id="add-score" type="number" step="any" placeholder="Score" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-20 font-mono">';
        html += '  <input id="add-value" type="text" placeholder="Member" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-40 font-mono">';
      } else if (data.type === 'geo') {
        html += '  <input id="add-lon" type="number" step="any" placeholder="Lon" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-24 font-mono">';
        html += '  <input id="add-lat" type="number" step="any" placeholder="Lat" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-24 font-mono">';
        html += '  <input id="add-value" type="text" placeholder="Member" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-40 font-mono">';
      } else if (data.type === 'hyperloglog') {
        html += '  <input id="add-value" type="text" placeholder="Member" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-40 font-mono">';
      }
      html += '  <button data-action-add-save="" class="text-xs text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 px-1.5 py-0.5 rounded border border-green-200 cursor-pointer">✓</button>';
      html += '  <button data-action-add-cancel="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200 cursor-pointer">✕</button>';
      html += '</div>';
    }

    if (data.value === null) {
      html += '<div class="text-sm text-gray-400 italic">(empty or unsupported type)</div>';
      keyDetail.innerHTML = html;
      return;
    }

    if (data.type === 'string') {
      html += '<div class="relative group">';
      html += '  <pre class="text-xs bg-gray-50 border border-gray-200 rounded p-4 overflow-x-auto whitespace-pre-wrap break-all font-mono">' + escapeHtml(String(data.value)) + '</pre>';
      html += '  <button data-edit-string="" class="absolute top-2 right-2 text-gray-400 hover:text-gray-700 hover:bg-gray-100 transition-colors text-xs bg-white rounded px-1.5 py-0.5 border border-gray-200 cursor-pointer" title="Edit">✎</button>';
      html += '</div>';
      keyDetail.innerHTML = html;
      return;
    }

    if (data.type === 'hyperloglog') {
      html += '<div class="text-sm">';
      html += '  <div class="font-mono text-gray-500 mb-1">HyperLogLog cardinality (estimated):</div>';
      html += '  <div class="text-2xl font-bold">' + escapeHtml(String(data.value)) + '</div>';
      html += '</div>';
      keyDetail.innerHTML = html;
      return;
    }

    let entries;
    let renderMode;

    if (data.type === 'list') {
      entries = data.value.map((v, i) => ({key: String(i), value: v}));
      renderMode = 'kv';
    } else if (data.type === 'set') {
      entries = Array.isArray(data.value) ? data.value.map(v => ({key: v, value: null})) : [];
      renderMode = 'single';
    } else if (data.type === 'hash') {
      entries = Object.entries(data.value).map(([k, v]) => ({key: k, value: v}));
      renderMode = 'kv';
    } else if (data.type === 'zset') {
      entries = Object.entries(data.value).map(([k, v]) => ({key: k, value: null, score: v}));
      renderMode = 'score';
    } else if (data.type === 'geo') {
      entries = data.value.map(v => ({
        key: v.member,
        value: null,
        lon: v.lon ?? 0,
        lat: v.lat ?? 0,
        score: v.score ?? 0,
      }));
      renderMode = 'geo';
    } else if (data.type === 'stream') {
      entries = Object.entries(data.value).map(([id, fields]) => ({key: id, value: fields, isStream: true}));
      renderMode = 'stream';
    } else {
      keyDetail.innerHTML = '<div class="text-sm text-gray-400 italic">(unsupported type)</div>';
      return;
    }

    const totalItems = data.total ?? entries.length;
    const totalPages = Math.ceil(totalItems / detailPageSize) || 1;
    if (detailPage >= totalPages) detailPage = totalPages - 1;

    if (renderMode === 'single') {
      html += '<div class="space-y-0.5">';
      for (const item of entries) {
        html += '  <div class="font-mono text-xs break-all bg-gray-50 border border-gray-200 rounded px-3 py-1">' + escapeHtml(String(item.key)) + '</div>';
      }
      html += '</div>';
    } else if (renderMode === 'kv') {
      html += '<div class="border border-gray-200 rounded overflow-hidden">';
      html += '  <table class="w-full text-xs">';
      for (const item of entries) {
        html += '    <tr class="border-b border-gray-100 last:border-0">';
        html += '      <td class="px-3 py-1.5 font-mono text-gray-500 border-r border-gray-100 bg-gray-50 whitespace-nowrap align-top">' + escapeHtml(item.key) + '</td>';
        html += '      <td class="px-3 py-1.5 font-mono break-all group relative">';
        html += '        <span class="value-text">' + escapeHtml(String(item.value)) + '</span>';
        html += '        <button data-edit-value="' + escapeHtml(item.key) + '" class="edit-btn ml-1 text-gray-400 hover:text-gray-700 hover:bg-gray-100 rounded px-1 transition-colors text-xs cursor-pointer" title="Edit">✎</button>';
        html += '      </td>';
        html += '    </tr>';
      }
      html += '  </table>';
      html += '</div>';
    } else if (renderMode === 'score') {
      html += '<div class="space-y-0.5">';
      for (const item of entries) {
        html += '  <div class="flex items-center gap-3 text-xs">';
        html += '    <span class="font-mono break-all bg-gray-50 border border-gray-200 rounded px-3 py-1 flex-1">' + escapeHtml(item.key) + '</span>';
        html += '    <span class="text-gray-400 tabular-nums whitespace-nowrap">' + item.score + '</span>';
        html += '  </div>';
      }
      html += '</div>';
    } else if (renderMode === 'geo') {
      html += '<div class="border border-gray-200 rounded overflow-hidden">';
      html += '  <table class="w-full text-xs">';
      for (const item of entries) {
        html += '    <tr class="border-b border-gray-100 last:border-0">';
        html += '      <td class="px-3 py-1.5 font-mono text-gray-500 border-r border-gray-100 bg-gray-50 whitespace-nowrap">' + escapeHtml(item.key) + '</td>';
        html += '      <td class="px-3 py-1.5 font-mono bg-gray-50 whitespace-nowrap">' + escapeHtml(item.lon.toFixed(4)) + '</td>';
        html += '      <td class="px-3 py-1.5 font-mono whitespace-nowrap">' + escapeHtml(item.lat.toFixed(4)) + '</td>';
        html += '      <td class="px-3 py-1.5 font-mono">' + escapeHtml(item.score) + '</td>';
        html += '    </tr>';
      }
      html += '  </table>';
      html += '</div>';
    } else if (renderMode === 'stream') {
      html += '<div class="space-y-1.5">';
      for (const item of entries) {
        html += '  <div class="border border-gray-200 rounded overflow-hidden">';
        html += '    <div class="px-2.5 py-0.5 text-xs font-mono text-gray-500 bg-gray-50 border-b border-gray-200">' + escapeHtml(item.key) + '</div>';
        html += '    <table class="w-full text-xs">';
        for (const [field, val] of Object.entries(item.value || {})) {
          html += '      <tr class="border-b border-gray-100 last:border-0">';
          html += '        <td class="px-2.5 py-0.5 font-mono text-gray-500 border-r border-gray-100 bg-gray-50 whitespace-nowrap">' + escapeHtml(field) + '</td>';
          html += '        <td class="px-2.5 py-0.5 font-mono break-all">' + escapeHtml(String(val)) + '</td>';
          html += '      </tr>';
        }
        html += '    </table>';
        html += '  </div>';
      }
      html += '</div>';
    }

    if (totalPages > 1) {
      html += '<div class="mt-4 flex items-center justify-center gap-2 text-sm border-t border-gray-200 pt-3">';
      html += '  <button data-detail-page="first" class="px-2 py-1 rounded text-xs text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"' + (detailPage === 0 ? ' disabled' : '') + '>≪</button>';
      html += '  <button data-detail-page="prev" class="px-2 py-1 rounded text-xs text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"' + (detailPage === 0 ? ' disabled' : '') + '>←</button>';
      html += '  <span class="text-xs text-gray-400">' + (detailPage + 1) + ' / ' + totalPages + '</span>';
      html += '  <button data-detail-page="next" class="px-2 py-1 rounded text-xs text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"' + (detailPage >= totalPages - 1 ? ' disabled' : '') + '>→</button>';
      html += '  <button data-detail-page="last" class="px-2 py-1 rounded text-xs text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"' + (detailPage >= totalPages - 1 ? ' disabled' : '') + '>≫</button>';
      html += '</div>';
    }

    keyDetail.innerHTML = html;
  }

  keyDetail.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-detail-page]');
    if (btn) {
      if (!detailData) return;
      const action = btn.dataset.detailPage;
      const total = getDetailTotal();
      const totalPages = Math.ceil(total / detailPageSize) || 1;
      let newPage = detailPage;
      if (action === 'first') newPage = 0;
      else if (action === 'prev') newPage = Math.max(0, detailPage - 1);
      else if (action === 'next') newPage = Math.min(totalPages - 1, detailPage + 1);
      else if (action === 'last') newPage = totalPages - 1;
      if (newPage !== detailPage) {
        detailPage = newPage;
        await fetchDetailSlice(detailPage * detailPageSize);
      }
      return;
    }

    const editBtn = e.target.closest('[data-edit-value], [data-edit-string]');
    if (editBtn) {
      const cell = editBtn.closest('td') || editBtn.closest('.relative.group');
      if (!cell) return;
      const valueSpan = cell.querySelector('.value-text') || cell.querySelector('pre');
      if (!valueSpan) return;
      const currentValue = valueSpan.textContent;
      const isLong = currentValue.length > 80;

      editBtn.style.display = 'none';
      if (valueSpan.tagName === 'PRE') valueSpan.style.display = 'none';
      else valueSpan.style.display = 'none';

      const input = document.createElement(isLong ? 'textarea' : 'input');
      if (isLong) {
        input.rows = 3;
        input.className = 'w-full border border-blue-300 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:border-blue-500 resize-y';
      } else {
        input.type = 'text';
        input.className = 'w-full border border-blue-300 rounded px-2 py-1 text-xs font-mono focus:outline-none focus:border-blue-500';
      }
      input.value = currentValue;
      input.dataset.originalValue = currentValue;

      const actions = document.createElement('div');
      actions.className = 'flex gap-1 mt-1';
      actions.innerHTML = '<button data-save-edit="" class="text-xs text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 px-1.5 py-0.5 rounded border border-green-200 cursor-pointer">✓</button><button data-cancel-edit="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200 cursor-pointer">✕</button>';

      if (valueSpan.tagName === 'PRE') {
        cell.insertBefore(input, editBtn);
      } else {
        cell.insertBefore(input, editBtn);
      }
      cell.appendChild(actions);
      input.focus();
      return;
    }

    const saveBtn = e.target.closest('[data-save-edit]');
    if (saveBtn) {
      const cell = saveBtn.closest('td') || saveBtn.closest('.relative.group');
      if (!cell) return;
      const input = cell.querySelector('textarea, input');
      if (!input) return;
      const field = cell.querySelector('[data-edit-value]')?.dataset.editValue;
      const isString = cell.querySelector('[data-edit-string]') !== null;
      const newValue = input.value;

      try {
        const body = 'key=' + encodeURIComponent(detailData.key) + '&type=' + (isString ? 'string' : detailData.type) + '&field=' + encodeURIComponent(field || '') + '&value=' + encodeURIComponent(newValue) + '&db=' + currentDb;
        const res = await fetch('?action=set', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        if (detailData) {
          await fetchDetailSlice(detailPage * detailPageSize);
        }
      } catch (err) {
        console.error('[setValue]', err);
        alert('Failed to save value');
      }
      return;
    }

    const cancelBtn = e.target.closest('[data-cancel-edit]');
    if (cancelBtn) {
      const cell = cancelBtn.closest('td') || cancelBtn.closest('.relative.group');
      if (!cell) return;
      const input = cell.querySelector('textarea, input');
      const editBtn = cell.querySelector('[data-edit-value], [data-edit-string]');
      const valueSpan = cell.querySelector('.value-text') || cell.querySelector('pre');
      const actions = cell.querySelector('[data-save-edit]')?.closest('div') || cell.querySelector('[data-cancel-edit]')?.closest('div');
      if (input) input.remove();
      if (actions) actions.remove();
      if (editBtn) editBtn.style.display = '';
      if (valueSpan) valueSpan.style.display = '';
      return;
    }

    const ttlBtn = e.target.closest('[data-action-ttl]');
    if (ttlBtn) {
      const actionsDiv = ttlBtn.closest('.key-actions');
      if (!actionsDiv) return;
      if (actionsDiv.querySelector('input')) return;
      actionsDiv.dataset.originalContent = actionsDiv.innerHTML;
      const currentTtl = detailData.ttl;
      const val = currentTtl > 0 ? currentTtl : '';
      actionsDiv.innerHTML = '<span class="text-xs text-gray-500">TTL (seconds):</span>' +
        '<input type="number" id="ttl-input" value="' + val + '" placeholder="-1 (none)" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-20" />' +
        '<button data-action-ttl-save="" class="text-xs text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 px-1.5 py-0.5 rounded border border-green-200 cursor-pointer">✓</button>' +
        '<button data-action-ttl-cancel="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200 cursor-pointer">✕</button>';
      const inp = actionsDiv.querySelector('#ttl-input');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }

    const ttlSave = e.target.closest('[data-action-ttl-save]');
    if (ttlSave) {
      const actionsDiv = ttlSave.closest('.key-actions');
      if (!actionsDiv) return;
      const input = actionsDiv.querySelector('#ttl-input');
      if (!input) return;
      const ttlValue = parseInt(input.value, 10);
      if (isNaN(ttlValue) || ttlValue < -1) { alert('Invalid TTL (use -1 for no expiration, or 0+ for seconds)'); return; }
      try {
        const body = 'key=' + encodeURIComponent(detailData.key) + '&ttl=' + ttlValue + '&db=' + currentDb;
        const res = await fetch('?action=ttl', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        await selectKey(detailData.key, activeEl);
      } catch (err) {
        console.error('[setTtl]', err);
        alert('Failed to set TTL');
        if (actionsDiv.dataset.originalContent) actionsDiv.innerHTML = actionsDiv.dataset.originalContent;
      }
      return;
    }

    const ttlCancel = e.target.closest('[data-action-ttl-cancel]');
    if (ttlCancel) {
      const actionsDiv = ttlCancel.closest('.key-actions');
      if (!actionsDiv) return;
      if (actionsDiv.dataset.originalContent) actionsDiv.innerHTML = actionsDiv.dataset.originalContent;
      return;
    }

    const renameBtn = e.target.closest('[data-action-rename]');
    if (renameBtn) {
      const actionsDiv = renameBtn.closest('.key-actions');
      if (!actionsDiv) return;
      if (actionsDiv.querySelector('input')) return;
      actionsDiv.dataset.originalContent = actionsDiv.innerHTML;
      actionsDiv.innerHTML = '<span class="text-xs text-gray-500">New name:</span>' +
        '<input type="text" id="rename-input" value="' + escapeHtml(detailData.key) + '" class="text-xs border border-gray-200 rounded px-1 py-0.5 w-48 font-mono" />' +
        '<button data-action-rename-save="" class="text-xs text-green-600 hover:text-green-800 bg-green-50 hover:bg-green-100 px-1.5 py-0.5 rounded border border-green-200 cursor-pointer">✓</button>' +
        '<button data-action-rename-cancel="" class="text-xs text-gray-500 hover:text-gray-700 bg-gray-50 hover:bg-gray-100 px-1.5 py-0.5 rounded border border-gray-200 cursor-pointer">✕</button>';
      const inp = actionsDiv.querySelector('#rename-input');
      if (inp) { inp.focus(); inp.select(); }
      return;
    }

    const renameSave = e.target.closest('[data-action-rename-save]');
    if (renameSave) {
      const actionsDiv = renameSave.closest('.key-actions');
      if (!actionsDiv) return;
      const input = actionsDiv.querySelector('#rename-input');
      if (!input) return;
      const newKey = input.value.trim();
      if (!newKey) { alert('Key name cannot be empty'); return; }
      try {
        const body = 'key=' + encodeURIComponent(detailData.key) + '&newkey=' + encodeURIComponent(newKey) + '&db=' + currentDb;
        const res = await fetch('?action=rename', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        detailData.key = newKey;
        await loadKeys();
        const newEl = keyList.querySelector('[data-key-name="' + CSS.escape(newKey) + '"]')?.closest('.flex');
        await selectKey(newKey, newEl || activeEl);
      } catch (err) {
        console.error('[renameKey]', err);
        alert('Failed to rename key');
        if (actionsDiv.dataset.originalContent) actionsDiv.innerHTML = actionsDiv.dataset.originalContent;
      }
      return;
    }

    const renameCancel = e.target.closest('[data-action-rename-cancel]');
    if (renameCancel) {
      const actionsDiv = renameCancel.closest('.key-actions');
      if (!actionsDiv) return;
      if (actionsDiv.dataset.originalContent) actionsDiv.innerHTML = actionsDiv.dataset.originalContent;
      return;
    }

    const addBtn = e.target.closest('[data-action-add]');
    if (addBtn) {
      const form = document.getElementById('add-entry-form');
      if (!form) return;
      form.classList.remove('hidden');
      const firstInput = form.querySelector('input');
      if (firstInput) firstInput.focus();
      return;
    }

    const addCancel = e.target.closest('[data-action-add-cancel]');
    if (addCancel) {
      const form = document.getElementById('add-entry-form');
      if (form) form.classList.add('hidden');
      return;
    }

    const addSave = e.target.closest('[data-action-add-save]');
    if (addSave) {
      const form = document.getElementById('add-entry-form');
      if (!form) return;
      const inputs = form.querySelectorAll('input');
      const type = detailData.type;
      const parts = { key: detailData.key, type, db: currentDb };
      if (type === 'hash' || type === 'stream') {
        parts.field = inputs[0].value;
        parts.value = inputs[1].value;
      } else if (type === 'zset') {
        parts.score = inputs[0].value;
        parts.value = inputs[1].value;
      } else if (type === 'geo') {
        parts.lon = inputs[0].value;
        parts.lat = inputs[1].value;
        parts.value = inputs[2].value;
      } else if (type === 'hyperloglog') {
        parts.value = inputs[0].value;
      } else {
        parts.value = inputs[0].value;
      }
      if (!parts.value) { alert('Value cannot be empty'); return; }
      if ((type === 'hash' || type === 'stream') && !parts.field) { alert('Field cannot be empty'); return; }
      if (type === 'geo') {
        if (!parts.lon) { alert('Longitude is required'); return; }
        if (!parts.lat) { alert('Latitude is required'); return; }
      }
      try {
        const body = Object.entries(parts).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
        const res = await fetch('?action=set', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const json = await res.json();
        if (json.error) throw new Error(json.error);
        for (const inp of inputs) inp.value = '';
        form.classList.add('hidden');
        detailPage = 0;
        await fetchDetailSlice(0);
      } catch (err) {
        console.error('[addEntry]', err);
        alert('Failed to add entry');
      }
      return;
    }

    const deleteBtn = e.target.closest('[data-action-delete]');
    if (deleteBtn) {
      if (!confirm('Delete key "' + detailData.key + '"?')) return;
      const keyToDelete = detailData.key;
      try {
        const res = await fetch('?action=delete&db=' + currentDb, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'keys=' + encodeURIComponent(JSON.stringify([keyToDelete])),
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        clearTtlTimer();
        activeEl = null;
        detailData = null;
        keyDetail.innerHTML = '';
        selectedKeys.delete(keyToDelete);
        updateDeleteBar();
        await loadKeys();
      } catch (err) {
        console.error('[deleteKey]', err);
        alert('Failed to delete key');
      }
      return;
    }

    const viewGeoBtn = e.target.closest('[data-action-view-geo]');
    if (viewGeoBtn) {
      const key = detailData.key;
      try {
        const res = await fetch('?action=get&key=' + encodeURIComponent(key) + '&db=' + currentDb + '&type=geo');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        detailData = data;
        detailPage = 0;
        renderDetailSlice();
      } catch (err) {
        console.error('[viewGeo]', err);
        alert('Failed to view as geo');
      }
      return;
    }

    const viewZsetBtn = e.target.closest('[data-action-view-zset]');
    if (viewZsetBtn) {
      const key = detailData.key;
      try {
        const res = await fetch('?action=get&key=' + encodeURIComponent(key) + '&db=' + currentDb);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (data.error) throw new Error(data.error);
        detailData = data;
        detailPage = 0;
        renderDetailSlice();
      } catch (err) {
        console.error('[viewZset]', err);
        alert('Failed to view as zset');
      }
      return;
    }
  });

  async function fetchDetailSlice(offset) {
    const key = detailData.key;
    const isGeo = detailData.type === 'geo';
    try {
      const res = await fetch('?action=get&key=' + encodeURIComponent(key) + '&db=' + currentDb + '&offset=' + offset + '&count=' + detailPageSize + (isGeo ? '&type=geo' : ''));
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      detailData.value = data.value;
      if (data.total !== undefined) detailData.total = data.total;
      renderDetailSlice();
    } catch (e) {
      console.error('[fetchDetailSlice]', e);
    }
  }

  function getDetailTotal() {
    if (detailData?.total !== undefined && detailData?.total !== null) return detailData.total;
    if (!detailData || !detailData.value) return 0;
    if (typeof detailData.value === 'string') return 1;
    if (Array.isArray(detailData.value)) return detailData.value.length;
    return Object.keys(detailData.value).length;
  }

  function loadSettings() {
    const v1 = lsGet('redisAdminMaxKeys'); if (v1) { pageSize = parseInt(v1, 10); maxKeysInput.value = pageSize; }
    const v2 = lsGet('redisAdminMaxValues'); if (v2) { detailPageSize = parseInt(v2, 10); maxValuesInput.value = detailPageSize; }
    const v3 = lsGet('redisAdminFontSize'); if (v3) { fontSizeInput.value = v3; }
    if (lsGet('redisAdminGroupEnabled') === 'true') {
      groupEnabled = true;
      if (groupToggle) groupToggle.checked = true;
    }
    loadDarkMode();
    applyFontSize();
  }

  function saveSettings() {
    lsSet('redisAdminMaxKeys', pageSize);
    lsSet('redisAdminMaxValues', detailPageSize);
    lsSet('redisAdminFontSize', fontSizeInput.value);
    lsSet('redisAdminGroupEnabled', groupEnabled);
  }

  function applyFontSize() {
    const pct = parseInt(fontSizeInput.value, 10);
    document.documentElement.style.fontSize = (16 * pct / 100) + 'px';
    fontSizeLabel.textContent = pct + '%';
  }

  function saveSelectedKey(key) {
    lsSet('redisAdminSelectedKey', JSON.stringify({ key, db: currentDb }));
  }

  function restoreSelectedKey() {
    const raw = lsGet('redisAdminSelectedKey');
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!saved || saved.db !== currentDb) return;
    const idx = allKeys.findIndex(k => k.name === saved.key);
    if (idx < 0) return;

    let pageIdx = Math.floor(idx / pageSize);

    if (groupEnabled) {
      const groupName = saved.key.includes(':') ? saved.key.split(':')[0] : saved.key;
      expandedGroups.add(groupName);
      const groups = computeGroups(allKeys);
      const gIdx = groups.findIndex(g => g.name === groupName);
      if (gIdx >= 0) pageIdx = Math.floor(gIdx / pageSize);
    }

    if (pageIdx !== page) {
      page = pageIdx;
    }
    renderKeys();
    updatePagination();
    const el = keyList.querySelector('[data-key-name="' + CSS.escape(saved.key) + '"]');
    if (el) selectKey(saved.key, el);
  }

  function applyDarkMode(dark) {
    document.documentElement.classList.toggle('dark', dark);
    if (darkToggle) darkToggle.classList.toggle('on', dark);
  }

  function loadDarkMode() {
    applyDarkMode(lsGet('redisAdminDarkMode') === 'true');
  }

  function saveDarkMode(dark) {
    lsSet('redisAdminDarkMode', dark);
  }

  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    settingsPanel.classList.toggle('hidden');
  });

  maxKeysInput.addEventListener('change', () => {
    pageSize = Math.max(50, parseInt(maxKeysInput.value, 10) || 500);
    maxKeysInput.value = pageSize;
    saveSettings();
    renderKeys();
    updatePagination();
  });

  maxValuesInput.addEventListener('change', () => {
    detailPageSize = Math.max(10, parseInt(maxValuesInput.value, 10) || 100);
    maxValuesInput.value = detailPageSize;
    saveSettings();
    if (detailData) {
      detailPage = 0;
      fetchDetailSlice(0);
    }
  });

  fontSizeInput.addEventListener('input', () => {
    applyFontSize();
    saveSettings();
  });

  if (darkToggle) {
    darkToggle.addEventListener('click', () => {
      const dark = !document.documentElement.classList.contains('dark');
      applyDarkMode(dark);
      saveDarkMode(dark);
    });
  }

  if (groupToggle) {
    groupToggle.addEventListener('change', () => {
      groupEnabled = groupToggle.checked;
      expandedGroups.clear();
      page = 0;
      saveSettings();
      renderKeys();
      updatePagination();
    });
  }

  const logoutBtn = document.getElementById('logout-btn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      try {
        await fetch('?action=logout', { method: 'POST' });
      } catch {}
      window.location.reload();
    });
  }

  document.addEventListener('click', (e) => {
    if (!settingsPanel.classList.contains('hidden') && !settingsPanel.contains(e.target) && e.target !== settingsBtn) {
      settingsPanel.classList.add('hidden');
    }
  });

  function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
  }

  dbSelect.addEventListener('change', () => {
    currentDb = parseInt(dbSelect.value, 10);
    currentPattern = '*';
    patternInput.value = '*';
    saveDb();
    loadKeys();
  });

  function applyPattern() {
    const val = patternInput.value.trim();
    currentPattern = val ? '*' + val + '*' : '*';
    loadKeys();
  }

  patternInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      applyPattern();
    }
  });

  patternInput.addEventListener('blur', applyPattern);

  firstBtn.addEventListener('click', () => goToPage(0));
  prevBtn.addEventListener('click', () => goToPage(page - 1));
  nextBtn.addEventListener('click', () => goToPage(page + 1));
  lastBtn.addEventListener('click', () => goToPage(Infinity));

  async function loadVersion() {
    try {
      const res = await fetch('?action=version');
      if (!res.ok) throw new Error();
      const data = await res.json();
      redisVersion.textContent = data.type + ' ' + data.version + (data.release_stage ? ' (' + data.release_stage + ')' : '');
      redisMemory.textContent = data.used_memory_human;
      const mobMem = document.getElementById('mobile-memory');
      if (mobileVersion) mobileVersion.textContent = data.type + ' ' + data.version + (data.release_stage ? ' (' + data.release_stage + ')' : '');
      if (mobMem) mobMem.textContent = data.used_memory_human;
      document.getElementById('mem-peak').textContent = data.peak_memory;
      document.getElementById('connected-clients').textContent = data.connected_clients;
    } catch {
      redisVersion.textContent = 'Redis ?';
    }
  }

  async function showRedisInfo() {
    clearTtlTimer();
    activeEl = null;
    keyDetail.innerHTML = '<div class="text-sm text-gray-400">Loading info…</div>';
    try {
      const res = await fetch('?action=info');
      if (!res.ok) throw new Error();
      const data = await res.json();

      let html = '<div class="mb-4"><h2 class="text-lg font-semibold text-gray-800">Redis Info</h2></div>';
      html += '<table class="w-full text-sm border border-gray-200 rounded overflow-hidden">';
      for (const [key, val] of Object.entries(data)) {
        if (typeof val === 'object' && val !== null) {
          html += '  <tr class="border-b border-gray-100 bg-gray-50">';
          html += '    <td class="px-4 py-2 font-semibold text-gray-600 border-r border-gray-200" colspan="2">' + escapeHtml(key) + '</td>';
          html += '  </tr>';
          for (const [sk, sv] of Object.entries(val)) {
            html += '  <tr class="border-b border-gray-100">';
            html += '    <td class="px-4 py-1.5 font-mono text-gray-500 border-r border-gray-100 whitespace-nowrap w-1/3">' + escapeHtml(sk) + '</td>';
            html += '    <td class="px-4 py-1.5 font-mono break-all">' + escapeHtml(String(sv)) + '</td>';
            html += '  </tr>';
          }
        } else {
          html += '  <tr class="border-b border-gray-100">';
          html += '    <td class="px-4 py-1.5 font-mono text-gray-500 border-r border-gray-100 whitespace-nowrap w-1/3">' + escapeHtml(key) + '</td>';
          html += '    <td class="px-4 py-1.5 font-mono break-all">' + escapeHtml(String(val)) + '</td>';
          html += '  </tr>';
        }
      }
      html += '</table>';
      keyDetail.innerHTML = html;
    } catch {
      keyDetail.innerHTML = '<div class="text-sm text-red-500">Failed to load Redis info</div>';
    }
    if (window.innerWidth < 768) {
      keyDetail.scrollIntoView({ behavior: 'smooth' });
    }
  }

  [redisVersion, mobileVersion].forEach(el => el && el.addEventListener('click', showRedisInfo));

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js');
  }

  loadSettings();
  loadDatabases().then(() => loadKeys()).then(() => restoreSelectedKey());
  loadVersion();
});
