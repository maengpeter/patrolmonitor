/*
 * File: app.js
 * Version: v2.1.1
 * Updated: 2026-12-28 15:19
 */

(function () {
  'use strict';

  const APP_VERSION = 'v2.1.1';
  const APP_UPDATED = '2026-12-28';
  const SESSION_LOCK_MS = 60 * 60 * 1000; // 1 hour idle lock

  const STORAGE_KEYS = {
    API_URL: 'pm_api_url',
    API_KEY: 'pm_api_key',
    LAST_YEAR: 'pm_last_year',
    USER_EMAIL: 'pm_user_email',
    LAST_ACTIVE: 'pm_last_active'
  };

  // Fallback demo account used ONLY when GAS URL is not configured (Demo Mode)
  const DEMO_USERS = {
    'demo@example.com': '0000'
  };

  const CATEGORIES = ['AA', 'WS', 'FA', 'PP', 'TT', 'BB'];
  const PAGE_SIZE = 100;
  const IDB_NAME = 'patrol_monitor_cache';
  const IDB_STORE = 'year_payloads';

  const state = {
    tab: 'main', // main | building | guard | search | wsfa
    year: localStorage.getItem(STORAGE_KEYS.LAST_YEAR) || '2026',
    years: ['2026'],
    yearConfig: {},
    userEmails: [],
    apiUrl: localStorage.getItem(STORAGE_KEYS.API_URL) || '',
    apiKey: localStorage.getItem(STORAGE_KEYS.API_KEY) || '',
    userEmail: localStorage.getItem(STORAGE_KEYS.USER_EMAIL) || '',
    locked: false,
    isDemo: false,
    loading: false,
    lastSyncedAt: null,
    spreadsheetTitle: '',

    // Active year data
    records: [], // [{ row, ts, cp, category, buildingAbb, floor, guardInitial }]
    guards: [],  // [{ name, initial, status, shifts }]

    // View states
    mainFilter: 'all', // all | 48h | FA | WS | BB | PP | TT
    mainQuery: '',
    mainLimit: PAGE_SIZE,

    guardStatusFilter: 'All', // All | Active | Inactive
    buildingSort: 'count', // count | alpha

    drilldown: null, // { type: 'building'|'guard', title, stats?, filterFn }
    drillLimit: PAGE_SIZE,

    wsfaSubTab: 'WS', // WS | FA
    wsfaLimit: PAGE_SIZE,

    searchForm: {
      beginDate: '2026-01-01',
      endDate: toDateInputValue(new Date()),
      guardInitial: '',
      buildingAbb: '',
      category: ''
    },
    searchResults: null,
    searchLimit: PAGE_SIZE,

    deferredPrompt: null
  };

  // DOM References
  const $menuBtn = document.getElementById('menuBtn');
  const $drawerBackdrop = document.getElementById('drawerBackdrop');
  const $sideDrawer = document.getElementById('sideDrawer');
  const $closeDrawerBtn = document.getElementById('closeDrawerBtn');
  const $drawerYearList = document.getElementById('drawerYearList');
  const $drawerSettingsBtn = document.getElementById('drawerSettingsBtn');
  const $drawerUserEmail = document.getElementById('drawerUserEmail');
  const $drawerLogoutBtn = document.getElementById('drawerLogoutBtn');

  const $yearSelectBtn = document.getElementById('yearSelectBtn');
  const $refreshBtn = document.getElementById('refreshBtn');
  const $statusBanner = document.getElementById('statusBanner');
  const $statusBannerText = document.getElementById('statusBannerText');
  const $statusBannerBtn = document.getElementById('statusBannerBtn');
  const $viewRoot = document.getElementById('viewRoot');
  const $navItems = Array.from(document.querySelectorAll('.nav-item'));

  const $detailModal = document.getElementById('detailModal');
  const $detailModalTitle = document.getElementById('detailModalTitle');
  const $detailModalBody = document.getElementById('detailModalBody');
  const $closeDetailBtn = document.getElementById('closeDetailBtn');

  const $pickerModal = document.getElementById('pickerModal');
  const $pickerModalTitle = document.getElementById('pickerModalTitle');
  const $pickerList = document.getElementById('pickerList');
  const $closePickerBtn = document.getElementById('closePickerBtn');

  const $settingsModal = document.getElementById('settingsModal');
  const $closeSettingsBtn = document.getElementById('closeSettingsBtn');
  const $apiUrlInput = document.getElementById('apiUrlInput');
  const $apiKeyInput = document.getElementById('apiKeyInput');
  const $saveSettingsBtn = document.getElementById('saveSettingsBtn');
  const $copyInviteBtn = document.getElementById('copyInviteBtn');
  const $inviteMsg = document.getElementById('inviteMsg');
  const $useDemoBtn = document.getElementById('useDemoBtn');
  const $adminYearList = document.getElementById('adminYearList');
  const $adminYearInput = document.getElementById('adminYearInput');
  const $adminSheetIdInput = document.getElementById('adminSheetIdInput');
  const $saveYearBtn = document.getElementById('saveYearBtn');
  const $adminMsg = document.getElementById('adminMsg');
  const $adminUserList = document.getElementById('adminUserList');
  const $adminUserEmailInput = document.getElementById('adminUserEmailInput');
  const $adminUserPassInput = document.getElementById('adminUserPassInput');
  const $saveUserBtn = document.getElementById('saveUserBtn');
  const $adminUserMsg = document.getElementById('adminUserMsg');
  const $installSection = document.getElementById('installSection');
  const $installPwaBtn = document.getElementById('installPwaBtn');

  const $authOverlay = document.getElementById('authOverlay');
  const $authTitle = document.getElementById('authTitle');
  const $authSubtitle = document.getElementById('authSubtitle');
  const $authForm = document.getElementById('authForm');
  const $authEmailGroup = document.getElementById('authEmailGroup');
  const $authEmailInput = document.getElementById('authEmailInput');
  const $authLockedEmailBox = document.getElementById('authLockedEmailBox');
  const $authPasswordLabel = document.getElementById('authPasswordLabel');
  const $authPasswordInput = document.getElementById('authPasswordInput');
  const $authError = document.getElementById('authError');
  const $authSubmitBtn = document.getElementById('authSubmitBtn');
  const $authSwitchAccountBtn = document.getElementById('authSwitchAccountBtn');
  const $authOpenSetupBtn = document.getElementById('authOpenSetupBtn');

  // --- IndexedDB Cache ---

  function openCacheDb() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) {
        reject(new Error('IndexedDB unavailable'));
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function cacheGet(year) {
    try {
      const db = await openCacheDb();
      return await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(`year_${year}`);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch (_) {
      return null;
    }
  }

  async function cacheSet(year, payload) {
    try {
      const db = await openCacheDb();
      await new Promise((resolve) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(payload, `year_${year}`);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
    } catch (_) {
      // ignore
    }
  }

  // --- Session & 1-Hour Idle Lock ---

  function touchActivity() {
    if (state.userEmail && !state.locked) {
      localStorage.setItem(STORAGE_KEYS.LAST_ACTIVE, String(Date.now()));
    }
  }

  function checkSessionState() {
    const email = localStorage.getItem(STORAGE_KEYS.USER_EMAIL) || '';
    state.userEmail = email;
    updateDrawerUserUI();

    if (!email) {
      showAuthOverlay('login');
      return false;
    }

    const lastActive = Number(localStorage.getItem(STORAGE_KEYS.LAST_ACTIVE) || 0);
    if (!lastActive || Date.now() - lastActive >= SESSION_LOCK_MS) {
      state.locked = true;
      showAuthOverlay('lock');
      return false;
    }

    state.locked = false;
    hideAuthOverlay();
    return true;
  }

  function showAuthOverlay(mode) {
    $authError.classList.add('hidden');
    $authPasswordInput.value = '';

    if (mode === 'lock') {
      $authTitle.textContent = 'Session Locked';
      $authSubtitle.textContent = 'Locked after 1 hour of inactivity. Enter password to unlock.';
      $authEmailGroup.classList.add('hidden');
      $authEmailInput.required = false;
      $authLockedEmailBox.textContent = state.userEmail;
      $authLockedEmailBox.classList.remove('hidden');
      $authPasswordLabel.textContent = 'Unlock Password';
      $authSubmitBtn.textContent = 'Unlock';
      $authSwitchAccountBtn.classList.remove('hidden');
    } else {
      $authTitle.textContent = 'Patrol Monitor';
      $authSubtitle.textContent = state.apiUrl
        ? 'Sign in with your authorized email'
        : 'First time? Tap "GAS Connection Setup" below to connect your GAS URL.';
      $authEmailGroup.classList.remove('hidden');
      $authEmailInput.required = true;
      $authLockedEmailBox.classList.add('hidden');
      $authPasswordLabel.textContent = 'Password';
      $authSubmitBtn.textContent = 'Sign In';
      $authSwitchAccountBtn.classList.add('hidden');
    }

    $authOverlay.classList.remove('hidden');
  }

  function hideAuthOverlay() {
    $authOverlay.classList.add('hidden');
  }

  async function verifyCredentials(email, password) {
    const cleanEmail = email.trim().toLowerCase();
    const cleanPass = password.trim();

    if (!state.apiUrl) {
      // Demo Mode verification
      if (DEMO_USERS[cleanEmail] && DEMO_USERS[cleanEmail] === cleanPass) {
        return { ok: true, email: cleanEmail };
      }
      return { ok: false, error: 'GAS URL is not connected yet. Tap "GAS Connection Setup" below first (or use Demo: demo@example.com / 0000).' };
    }

    const url = new URL(state.apiUrl);
    url.searchParams.set('action', 'login');
    url.searchParams.set('email', cleanEmail);
    url.searchParams.set('password', cleanPass);
    if (state.apiKey) {
      url.searchParams.set('key', state.apiKey);
    }

    const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  }

  function handleLogout() {
    closeDrawer();
    localStorage.removeItem(STORAGE_KEYS.USER_EMAIL);
    localStorage.removeItem(STORAGE_KEYS.LAST_ACTIVE);
    state.userEmail = '';
    state.locked = false;
    $authEmailInput.value = '';
    updateDrawerUserUI();
    showAuthOverlay('login');
  }

  // --- Drawer Controls ---

  function openDrawer() {
    updateDrawerUserUI();
    $sideDrawer.classList.add('open');
    $drawerBackdrop.classList.remove('hidden');
  }

  function closeDrawer() {
    $sideDrawer.classList.remove('open');
    $drawerBackdrop.classList.add('hidden');
  }

  function getYearTheme(yearStr) {
    const curYear = new Date().getFullYear();
    const y = parseInt(yearStr, 10);
    if (isNaN(y) || y === curYear) return 'current';
    if (y === curYear - 1) return 'prev';
    return 'other';
  }

  function applyYearTheme(yearStr) {
    const theme = getYearTheme(yearStr);
    document.documentElement.setAttribute('data-year-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        theme === 'prev' ? '#0891b2' : theme === 'other' ? '#d97706' : '#144a7c'
      );
    }
  }

  function updateDrawerUserUI() {
    $drawerUserEmail.textContent = state.userEmail || 'Not signed in';
    renderDrawerYearList();
  }

  function renderDrawerYearList() {
    if (!$drawerYearList) return;
    const years = (state.years && state.years.length > 0 ? state.years : [state.year]).slice().sort().reverse();
    $drawerYearList.innerHTML = years
      .map((y) => {
        const isActive = y === state.year;
        const theme = getYearTheme(y);
        const countHtml = isActive
          ? `<span class="drawer-year-count">${state.records.length.toLocaleString()} records</span>`
          : '';
        return `
          <button type="button" class="drawer-year-item ${isActive ? 'active' : ''}" data-drawer-year="${escapeHtml(y)}">
            <span class="drawer-year-left">
              <span class="drawer-year-dot ${theme}"></span>
              <span>${escapeHtml(y)}</span>
            </span>
            ${countHtml}
          </button>
        `;
      })
      .join('');

    $drawerYearList.querySelectorAll('[data-drawer-year]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetYear = btn.dataset.drawerYear;
        closeDrawer();
        if (targetYear && targetYear !== state.year) {
          loadData(targetYear, false);
        }
      });
    });
  }

  // --- Utilities ---

  function toDateInputValue(d) {
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function formatShortTime(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '-';
    const m = MONTHS[d.getMonth()];
    const day = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${m}. ${day} ${hh}:${mi}`;
  }

  function formatFullTime(ts) {
    if (!ts) return '-';
    const d = new Date(ts);
    if (isNaN(d.getTime())) return '-';
    const m = MONTHS[d.getMonth()];
    const day = String(d.getDate()).padStart(2, '0');
    const yyyy = d.getFullYear();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${m} ${day} ${yyyy} ${hh}:${mi}`;
  }

  /**
   * Parses Check Point format (e.g. "AA_DGC2, Wellness Centre door out/ MA"):
   *  - Category: first 2 chars (AA, WS, FA, PP, TT, BB)
   *  - Building Abb: 3 letters immediately after '_' (e.g. DGC, NEU, WEL, RSC, RGK)
   *  - Floor: character immediately after building abb if digit/code (e.g. 2, 0, 1, P)
   *  - Guard Initial: trimmed token after last '/', fallback last 2 chars
   */
  function parseRecords(rawList) {
    const len = rawList.length;
    const out = new Array(len);

    for (let i = 0; i < len; i++) {
      const item = rawList[i];
      let ts = 0;
      let cp = '';
      let row = i + 2;

      if (Array.isArray(item)) {
        ts = Number(item[0]) || 0;
        cp = String(item[1] || '').trim();
      } else if (item && typeof item === 'object') {
        row = item.row || i + 2;
        if (typeof item.t === 'number') {
          ts = item.t;
        } else if (item.t) {
          const parsed = Date.parse(item.t);
          ts = isNaN(parsed) ? 0 : parsed;
        }
        cp = String(item.cp || '').trim();
      }

      const category = cp.length >= 2 ? cp.slice(0, 2).toUpperCase() : '';
      const usIdx = cp.indexOf('_');
      let buildingAbb = '';
      let floor = '';
      if (usIdx >= 0 && cp.length >= usIdx + 4) {
        buildingAbb = cp.slice(usIdx + 1, usIdx + 4).toUpperCase().replace(/[^A-Z0-9]/g, '');
        const nextCh = cp.charAt(usIdx + 4);
        if (nextCh && /[0-9A-Za-z]/.test(nextCh)) {
          floor = nextCh.toUpperCase();
        }
      } else if (cp.length >= 6) {
        buildingAbb = cp.slice(3, 6).toUpperCase().replace(/[^A-Z0-9]/g, '');
      }

      const slashIdx = cp.lastIndexOf('/');
      const guardInitial = slashIdx >= 0
        ? cp.slice(slashIdx + 1).trim().toUpperCase()
        : cp.slice(-2).toUpperCase();

      out[i] = { row, ts, cp, category, buildingAbb, floor, guardInitial };
    }

    out.sort((a, b) => b.ts - a.ts);
    return out;
  }

  function categorySymbolSvg(category) {
    if (category === 'FA') {
      return `<span class="cp-sym sym-fa" aria-hidden="true">${bellIconSvg()}</span>`;
    }
    if (category === 'WS') {
      return `<span class="cp-sym sym-ws" aria-hidden="true">${dropletIconSvg()}</span>`;
    }
    if (category === 'BB') {
      return `<span class="cp-sym sym-bb" aria-hidden="true">${dotIconSvg()}</span>`;
    }
    if (category === 'PP') {
      return `<span class="cp-sym sym-pp" aria-hidden="true">${dotIconSvg()}</span>`;
    }
    if (category === 'TT') {
      return `<span class="cp-sym sym-tt" aria-hidden="true">${dotIconSvg()}</span>`;
    }
    return `<span class="cp-sym sym-aa" aria-hidden="true">${dotIconSvg()}</span>`;
  }

  /**
   * Renders Check Point without outer boxes.
   * - colorText = false (Main, Drilldown): uniform text color, colored leading symbol only.
   * - colorText = true (WS & FA tabs, Search results): colored text per category + colored symbol, no borders.
   */
  function renderCheckPoint(cp, category, colorText = false) {
    const safeCp = escapeHtml(cp);
    const catCls = category ? `cat-${category.toLowerCase()}` : '';
    const extraCls = colorText ? `color-text ${catCls}` : '';
    return `<span class="cp-line ${extraCls}">${categorySymbolSvg(category)}<span>${safeCp}</span></span>`;
  }

  function bellIconSvg() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>`;
  }

  function dropletIconSvg() {
    return `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"></path></svg>`;
  }

  function dotIconSvg() {
    return `<svg width="8" height="8" viewBox="0 0 10 10" fill="currentColor"><circle cx="5" cy="5" r="4"></circle></svg>`;
  }

  function setStatusBanner(message, isError = false, btnLabel = 'Settings') {
    if (!message) {
      $statusBanner.classList.add('hidden');
      return;
    }
    $statusBanner.classList.remove('hidden');
    $statusBanner.classList.toggle('error', isError);
    $statusBannerText.textContent = message;
    $statusBannerBtn.textContent = btnLabel;
  }

  function showAdminMessage(msg, isError = false) {
    if (!msg) {
      $adminMsg.classList.add('hidden');
      return;
    }
    $adminMsg.textContent = msg;
    $adminMsg.className = `admin-msg ${isError ? 'error' : 'ok'}`;
  }

  // --- Sample Demo Data ---

  function buildDemoPayload(year) {
    const y = parseInt(year, 10) || 2026;
    const now = new Date();
    const baseTime = new Date(y, now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());

    const guards = [
      { name: 'Guard Alpha', initial: 'GA', status: 'Active', shifts: 120 },
      { name: 'Guard Bravo', initial: 'GB', status: 'Active', shifts: 135 },
      { name: 'Guard Charlie', initial: 'GC', status: 'Active', shifts: 140 },
      { name: 'Guard Delta', initial: 'GD', status: 'Active', shifts: 110 },
      { name: 'Guard Echo', initial: 'GE', status: 'Inactive', shifts: 35 }
    ];

    const sampleCheckPoints = [
      'AA_BLD1, Main Entrance Door / GA',
      'AA_BLD2, West Corridor / GB',
      'BB_BLD2, AED Station 2nd Floor / GC',
      'TT_BLD2, Temperature Check / GC',
      'WS_BLD3, Mechanical Room / GA',
      'FA_BLD4, Fire Panel Room / GD',
      'PP_BLD1, East Parking Lot / GB',
      'AA_BLD3, South Hallway / GA',
      'WS_BLD4, Basement Valve Check / GC',
      'FA_BLD1, Alarm Pull Station / GA',
      'BB_BLD1, First Aid Kit / GD',
      'AA_BLD5, Lobby Inside / GE'
    ];

    const records = [];
    for (let i = 0; i < 84; i++) {
      const ts = baseTime.getTime() - i * 2.5 * 3600 * 1000;
      const cp = sampleCheckPoints[i % sampleCheckPoints.length];
      records.push([ts, cp]);
    }

    return {
      ok: true,
      version: APP_VERSION,
      format: 'compact-v1',
      year: String(y),
      years: ['2026', '2025', '2024'],
      yearConfig: {
        '2026': 'DEMO_2026_SHEET_ID',
        '2025': 'DEMO_2025_SHEET_ID',
        '2024': 'DEMO_2024_SHEET_ID'
      },
      spreadsheetTitle: `Demo ${y} Patrol Record`,
      generatedAt: new Date().toISOString(),
      records,
      guards
    };
  }

  // --- Data Loading ---

  async function loadData(targetYear, forceRefresh = false) {
    const year = String(targetYear || state.year || '2026');
    state.year = year;
    localStorage.setItem(STORAGE_KEYS.LAST_YEAR, year);
    applyYearTheme(year);

    const todayStr = toDateInputValue(new Date());
    const currentYearStr = String(new Date().getFullYear());
    state.searchForm.beginDate = `${year}-01-01`;
    state.searchForm.endDate = year === currentYearStr ? todayStr : `${year}-12-31`;
    state.searchResults = null;
    state.drilldown = null;

    if (!state.apiUrl) {
      state.isDemo = true;
      applyPayload(buildDemoPayload(year));
      setStatusBanner('Demo Mode: Open left menu → Settings to connect your GAS Web App URL.', false, 'Settings');
      return;
    }

    state.isDemo = false;
    setLoading(true);

    if (!forceRefresh) {
      const cached = await cacheGet(year);
      if (cached) {
        applyPayload(cached);
      }
    }

    try {
      const url = new URL(state.apiUrl);
      url.searchParams.set('action', 'data');
      url.searchParams.set('year', year);
      if (state.apiKey) {
        url.searchParams.set('key', state.apiKey);
      }

      const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Unknown API error');

      await cacheSet(data.year || year, data);
      applyPayload(data);
      setStatusBanner('');
    } catch (err) {
      setStatusBanner(`Sync failed (${err.message}). Showing cached data if available.`, true, 'Settings');
    } finally {
      setLoading(false);
    }
  }

  function applyPayload(data) {
    if (Array.isArray(data.years) && data.years.length > 0) {
      state.years = data.years;
    }
    if (data.yearConfig && typeof data.yearConfig === 'object') {
      state.yearConfig = data.yearConfig;
    }
    if (Array.isArray(data.userEmails)) {
      state.userEmails = data.userEmails;
    }
    if (data.year) {
      state.year = String(data.year);
      localStorage.setItem(STORAGE_KEYS.LAST_YEAR, state.year);
    }
    applyYearTheme(state.year);
    state.spreadsheetTitle = data.spreadsheetTitle || '';
    state.lastSyncedAt = data.generatedAt ? new Date(data.generatedAt) : new Date();

    state.records = parseRecords(data.records || []);
    state.guards = (data.guards || []).map((g) => ({
      name: g.name || '',
      initial: (g.initial || '').toUpperCase().trim(),
      status: g.status || 'Active',
      shifts: Number(g.shifts !== undefined ? g.shifts : g.untilToday) || 0
    }));

    renderYearSelector();
    renderAdminYearList();
    renderAdminUserList();
    updateDrawerUserUI();
    renderCurrentView();
  }

  function setLoading(flag) {
    state.loading = flag;
    $refreshBtn.classList.toggle('spinning', flag);
  }

  function renderYearSelector() {
    if ($yearSelectBtn) {
      $yearSelectBtn.textContent = state.year;
    }
  }

  function openPickerModal(title, options, selectedValue, onSelect) {
    $pickerModalTitle.textContent = title;
    $pickerList.innerHTML = options
      .map((opt, idx) => {
        const isSel = opt.value === selectedValue;
        return `
          <button type="button" class="picker-option ${isSel ? 'selected' : ''}" data-p-idx="${idx}">
            <span>${escapeHtml(opt.label)}</span>
            ${isSel ? '<span>&#10003;</span>' : ''}
          </button>
        `;
      })
      .join('');

    $pickerList.querySelectorAll('[data-p-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = options[Number(btn.dataset.pIdx)];
        $pickerModal.classList.add('hidden');
        if (picked && typeof onSelect === 'function') {
          onSelect(picked.value);
        }
      });
    });

    $pickerModal.classList.remove('hidden');
  }

  // --- In-App Analytics ---

  function computeGuardStats() {
    const map = {};
    const recs = state.records;
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      const ini = r.guardInitial;
      if (!ini) continue;
      let s = map[ini];
      if (!s) {
        s = { total: 0, ws: 0, fa: 0, pp: 0, tt: 0, bb: 0 };
        map[ini] = s;
      }
      s.total += 1;
      switch (r.category) {
        case 'WS': s.ws += 1; break;
        case 'FA': s.fa += 1; break;
        case 'PP': s.pp += 1; break;
        case 'TT': s.tt += 1; break;
        case 'BB': s.bb += 1; break;
      }
    }

    const seenInitials = new Set();
    const list = state.guards.map((g) => {
      seenInitials.add(g.initial);
      const s = map[g.initial] || { total: 0, ws: 0, fa: 0, pp: 0, tt: 0, bb: 0 };
      const shifts = g.shifts || 0;
      const avg = shifts > 0 ? Math.round(s.total / shifts) : '-';
      return { ...g, ...s, shifts, avg };
    });

    Object.keys(map).forEach((ini) => {
      if (!seenInitials.has(ini)) {
        const s = map[ini];
        list.push({
          name: `Unknown (${ini})`,
          initial: ini,
          status: 'Inactive',
          shifts: 0,
          avg: '-',
          ...s
        });
      }
    });

    return list;
  }

  function computeBuildingStats() {
    const map = {};
    const recs = state.records;
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i];
      const abb = r.buildingAbb;
      if (!abb) continue;
      let b = map[abb];
      if (!b) {
        b = { abb, count: 0, ws: 0, fa: 0, bb: 0 };
        map[abb] = b;
      }
      b.count += 1;
      if (r.category === 'WS') b.ws += 1;
      else if (r.category === 'FA') b.fa += 1;
      else if (r.category === 'BB') b.bb += 1;
    }

    const list = Object.values(map);
    if (state.buildingSort === 'alpha') {
      list.sort((a, b) => a.abb.localeCompare(b.abb));
    } else {
      list.sort((a, b) => b.count - a.count);
    }
    return list;
  }

  function computeCategorySummary(list) {
    const s = { total: list.length, ws: 0, fa: 0, pp: 0, tt: 0, bb: 0 };
    for (let i = 0; i < list.length; i++) {
      switch (list[i].category) {
        case 'WS': s.ws += 1; break;
        case 'FA': s.fa += 1; break;
        case 'PP': s.pp += 1; break;
        case 'TT': s.tt += 1; break;
        case 'BB': s.bb += 1; break;
      }
    }
    return s;
  }

  // --- View Rendering ---

  function renderCurrentView() {
    $navItems.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === state.tab);
    });

    if (state.drilldown) {
      renderDrilldownView();
      return;
    }

    switch (state.tab) {
      case 'main': renderMainView(); break;
      case 'building': renderBuildingView(); break;
      case 'guard': renderGuardView(); break;
      case 'search': renderSearchView(); break;
      case 'wsfa': renderWsFaView(); break;
      default: renderMainView();
    }
  }

  let mainSearchTimer = null;

  function renderMainView() {
    const isCurrentYear = parseInt(state.year, 10) === new Date().getFullYear();
    if (!isCurrentYear && state.mainFilter === '48h') {
      state.mainFilter = 'all';
    }

    const nowMs = Date.now();
    const cutoff48h = nowMs - 48 * 3600 * 1000;
    const q = state.mainQuery.trim().toLowerCase();

    const filtered = state.records.filter((r) => {
      if (state.mainFilter === '48h' && r.ts < cutoff48h) return false;
      if (state.mainFilter !== 'all' && state.mainFilter !== '48h' && r.category !== state.mainFilter) return false;
      if (q) {
        if (
          !r.cp.toLowerCase().includes(q) &&
          !r.guardInitial.toLowerCase().includes(q) &&
          !r.buildingAbb.toLowerCase().includes(q)
        ) {
          return false;
        }
      }
      return true;
    });

    const visible = filtered.slice(0, state.mainLimit);

    let html = `
      <div class="toolbar">
        <div class="search-input-wrap">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2">
            <circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input id="mainSearchInput" class="search-input" type="search" placeholder="Filter checkpoint, building, guard..." value="${escapeHtml(state.mainQuery)}" />
        </div>
        <div class="chip-row">
          <button class="chip ${state.mainFilter === 'all' ? 'active' : ''}" data-mfilter="all" type="button">All</button>
          ${isCurrentYear ? `<button class="chip ${state.mainFilter === '48h' ? 'active' : ''}" data-mfilter="48h" type="button">48h</button>` : ''}
          <button class="chip fa ${state.mainFilter === 'FA' ? 'active' : ''}" data-mfilter="FA" type="button">${bellIconSvg()} FA</button>
          <button class="chip ws ${state.mainFilter === 'WS' ? 'active' : ''}" data-mfilter="WS" type="button">${dropletIconSvg()} WS</button>
          <button class="chip ${state.mainFilter === 'BB' ? 'active' : ''}" data-mfilter="BB" type="button">BB</button>
          <button class="chip pp ${state.mainFilter === 'PP' ? 'active' : ''}" data-mfilter="PP" type="button">PP</button>
          <button class="chip ${state.mainFilter === 'TT' ? 'active' : ''}" data-mfilter="TT" type="button">TT</button>
        </div>
      </div>
      <div class="meta-bar">
        <span>${escapeHtml(state.year)} Patrol Records</span>
        <span class="count-pill">${filtered.length.toLocaleString()}</span>
      </div>
    `;

    if (visible.length === 0) {
      html += `<div class="empty-state">No patrol records match the current filter.</div>`;
    } else {
      html += `
        <div class="list-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Time</th>
                <th>Check Point</th>
                <th class="num">Guard</th>
              </tr>
            </thead>
            <tbody>
              ${visible
                .map(
                  (r, idx) => `
                <tr data-rec-idx="${idx}">
                  <td class="time-cell">${escapeHtml(formatShortTime(r.ts))}</td>
                  <td>${renderCheckPoint(r.cp, r.category, false)}</td>
                  <td class="num"><span class="guard-badge">${escapeHtml(r.guardInitial)}</span></td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;

      if (filtered.length > visible.length) {
        html += `<button id="mainLoadMore" class="load-more-btn" type="button">Load More (${visible.length.toLocaleString()} of ${filtered.length.toLocaleString()})</button>`;
      }
    }

    $viewRoot.innerHTML = html;

    const $input = document.getElementById('mainSearchInput');
    if ($input) {
      $input.addEventListener('input', (e) => {
        const val = e.target.value;
        clearTimeout(mainSearchTimer);
        mainSearchTimer = setTimeout(() => {
          state.mainQuery = val;
          state.mainLimit = PAGE_SIZE;
          renderMainView();
          const refocused = document.getElementById('mainSearchInput');
          if (refocused) {
            refocused.focus();
            refocused.setSelectionRange(refocused.value.length, refocused.value.length);
          }
        }, 150);
      });
    }

    $viewRoot.querySelectorAll('[data-mfilter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.mainFilter = btn.dataset.mfilter;
        state.mainLimit = PAGE_SIZE;
        renderMainView();
      });
    });

    $viewRoot.querySelectorAll('tr[data-rec-idx]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const rec = visible[Number(tr.dataset.recIdx)];
        if (rec) openDetailModal(rec);
      });
    });

    const $more = document.getElementById('mainLoadMore');
    if ($more) {
      $more.addEventListener('click', () => {
        state.mainLimit += PAGE_SIZE;
        renderMainView();
      });
    }
  }

  function renderBuildingView() {
    const list = computeBuildingStats();

    let html = `
      <div class="meta-bar">
        <span>Buildings (${escapeHtml(state.year)})</span>
        <div style="display:flex;align-items:center;gap:6px;">
          <button class="mini-toggle" id="bldgSortBtn" type="button">Sort: ${state.buildingSort === 'count' ? 'Count' : 'A-Z'}</button>
          <span class="count-pill">${list.length}</span>
        </div>
      </div>
    `;

    if (list.length === 0) {
      html += `<div class="empty-state">No building codes found in ${escapeHtml(state.year)} records.</div>`;
    } else {
      html += `<div class="building-grid">`;
      list.forEach((b, idx) => {
        html += `
          <div class="building-card" data-b-idx="${idx}">
            <div class="building-top">
              <span class="building-abb">${escapeHtml(b.abb)}</span>
              <span class="building-count">${b.count.toLocaleString()}</span>
            </div>
            <div class="building-sub-stats">
              <span class="sub-ws">WS ${b.ws}</span>
              <span class="sub-fa">FA ${b.fa}</span>
              <span>BB ${b.bb}</span>
            </div>
          </div>
        `;
      });
      html += `</div>`;
    }

    $viewRoot.innerHTML = html;

    const $sortBtn = document.getElementById('bldgSortBtn');
    if ($sortBtn) {
      $sortBtn.addEventListener('click', () => {
        state.buildingSort = state.buildingSort === 'count' ? 'alpha' : 'count';
        renderBuildingView();
      });
    }

    $viewRoot.querySelectorAll('.building-card').forEach((card) => {
      card.addEventListener('click', () => {
        const b = list[Number(card.dataset.bIdx)];
        if (!b) return;
        state.drillLimit = PAGE_SIZE;
        state.drilldown = {
          type: 'building',
          title: `Building: ${b.abb}`,
          filterFn: (r) => r.buildingAbb === b.abb
        };
        renderCurrentView();
      });
    });
  }

  function renderGuardView() {
    const allGuards = computeGuardStats();
    const activeCount = allGuards.filter((g) => g.status.toLowerCase() === 'active').length;
    const inactiveCount = allGuards.length - activeCount;

    const list = allGuards.filter((g) => {
      if (state.guardStatusFilter === 'Active') return g.status.toLowerCase() === 'active';
      if (state.guardStatusFilter === 'Inactive') return g.status.toLowerCase() !== 'active';
      return true;
    });

    let html = `
      <div class="chip-row" style="margin-bottom: 6px;">
        <button class="chip ${state.guardStatusFilter === 'All' ? 'active' : ''}" data-gstatus="All" type="button">All (${allGuards.length})</button>
        <button class="chip ${state.guardStatusFilter === 'Active' ? 'active' : ''}" data-gstatus="Active" type="button">Active (${activeCount})</button>
        <button class="chip ${state.guardStatusFilter === 'Inactive' ? 'active' : ''}" data-gstatus="Inactive" type="button">Inactive (${inactiveCount})</button>
      </div>
      <div class="meta-bar">
        <span>Guard Analytics (${escapeHtml(state.year)})</span>
        <span class="count-pill">${state.records.length.toLocaleString()} tags</span>
      </div>
    `;

    if (list.length === 0) {
      html += `<div class="empty-state">No guards found for this filter.</div>`;
    } else {
      html += `
        <div class="list-wrap table-scroll">
          <table class="data-table guard-table">
            <thead>
              <tr>
                <th>Guard</th>
                <th class="num">Total</th>
                <th class="num" title="Rounded integer: Total / Shift">Avg</th>
                <th class="num">WS</th>
                <th class="num">FA</th>
                <th class="num">PP</th>
                <th class="num">TT</th>
                <th class="num">BB</th>
              </tr>
            </thead>
            <tbody>
              ${list
                .map(
                  (g, idx) => `
                <tr data-g-idx="${idx}">
                  <td>
                    <div class="guard-name-cell">${escapeHtml(g.name)}</div>
                    <div class="guard-meta-cell">
                      <span>${escapeHtml(g.initial)}</span>
                      ${g.status.toLowerCase() !== 'active' ? `<span class="inactive-tag">Inactive</span>` : ''}
                    </div>
                  </td>
                  <td class="num" style="font-weight:700;">${g.total.toLocaleString()}</td>
                  <td class="num" style="font-weight:700;">${g.avg}</td>
                  <td class="num" style="color:var(--ws-text);font-weight:600;">${g.ws.toLocaleString()}</td>
                  <td class="num" style="color:var(--fa-text);font-weight:600;">${g.fa.toLocaleString()}</td>
                  <td class="num" style="color:var(--pp-text);font-weight:600;">${g.pp.toLocaleString()}</td>
                  <td class="num">${g.tt.toLocaleString()}</td>
                  <td class="num">${g.bb.toLocaleString()}</td>
                </tr>
              `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    }

    $viewRoot.innerHTML = html;

    $viewRoot.querySelectorAll('[data-gstatus]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.guardStatusFilter = btn.dataset.gstatus;
        renderGuardView();
      });
    });

    $viewRoot.querySelectorAll('tr[data-g-idx]').forEach((tr) => {
      tr.addEventListener('click', () => {
        const g = list[Number(tr.dataset.gIdx)];
        if (!g) return;
        state.drillLimit = PAGE_SIZE;
        state.drilldown = {
          type: 'guard',
          title: `${g.name} (${g.initial})`,
          stats: g,
          filterFn: (r) => r.guardInitial === g.initial
        };
        renderCurrentView();
        openGuardDetailModal(g);
      });
    });
  }

  function renderDrilldownView() {
    const filtered = state.records.filter(state.drilldown.filterFn);
    const visible = filtered.slice(0, state.drillLimit);
    const isGuardDrill = state.drilldown.type === 'guard' && state.drilldown.stats;

    let html = `
      <div class="drill-header">
        <button id="drillBackBtn" class="back-btn" type="button">&larr; Back</button>
        <div class="drill-title" style="flex:1;">${escapeHtml(state.drilldown.title)}</div>
        ${isGuardDrill ? `<button id="drillSummaryBtn" class="mini-toggle" type="button">Summary</button>` : ''}
      </div>
    `;

    if (!isGuardDrill) {
      const summary = computeCategorySummary(filtered);
      html += `
        <div class="summary-strip">
          <span>Total <b>${summary.total.toLocaleString()}</b></span>
          <span class="sub-ws">WS <b>${summary.ws.toLocaleString()}</b></span>
          <span class="sub-fa">FA <b>${summary.fa.toLocaleString()}</b></span>
          <span class="sub-pp">PP <b>${summary.pp.toLocaleString()}</b></span>
          <span>TT <b>${summary.tt.toLocaleString()}</b></span>
          <span>BB <b>${summary.bb.toLocaleString()}</b></span>
        </div>
      `;
    }

    html += renderDeckListHtml(visible, false);

    if (filtered.length > visible.length) {
      html += `<button id="drillLoadMore" class="load-more-btn" type="button">Load More (${visible.length.toLocaleString()} of ${filtered.length.toLocaleString()})</button>`;
    }

    $viewRoot.innerHTML = html;

    document.getElementById('drillBackBtn').addEventListener('click', () => {
      state.drilldown = null;
      renderCurrentView();
    });

    if (isGuardDrill) {
      const $sumBtn = document.getElementById('drillSummaryBtn');
      if ($sumBtn) {
        $sumBtn.addEventListener('click', () => openGuardDetailModal(state.drilldown.stats));
      }
    }

    bindDeckClicks(visible);

    const $more = document.getElementById('drillLoadMore');
    if ($more) {
      $more.addEventListener('click', () => {
        state.drillLimit += PAGE_SIZE;
        renderDrilldownView();
      });
    }
  }

  function renderSearchView() {
    const f = state.searchForm;
    const allGuards = computeGuardStats();
    const buildingCodes = Array.from(new Set(state.records.map((r) => r.buildingAbb).filter(Boolean))).sort();

    const selectedGuardObj = allGuards.find((g) => g.initial === f.guardInitial);
    const guardDisplayLabel = selectedGuardObj
      ? `${selectedGuardObj.name} (${selectedGuardObj.initial})`
      : 'All Guards';
    const buildingDisplayLabel = f.buildingAbb || 'All Buildings';

    const catButtons = ['']
      .concat(CATEGORIES)
      .map((cat) => {
        const label = cat || 'All';
        const active = f.category === cat ? 'active' : '';
        return `<button type="button" class="cat-pill ${active}" data-cat="${escapeHtml(cat)}">${escapeHtml(label)}</button>`;
      })
      .join('');

    const isCurrentYear = parseInt(state.year, 10) === new Date().getFullYear();
    const topPresetHtml = isCurrentYear
      ? `
        <div class="chip-row" style="margin-bottom: 8px;">
          <button type="button" class="chip" data-preset="today">Today</button>
          <button type="button" class="chip" data-preset="7d">Last 7 Days</button>
          <button type="button" class="chip" data-preset="30d">Last 30 Days</button>
          <button type="button" class="chip" data-preset="ytd">Full ${escapeHtml(state.year)}</button>
        </div>`
      : `<div class="search-year-notice">&#9432; Viewing ${escapeHtml(state.year)} archive data (Past Year)</div>`;

    let html = `
      <div class="search-card">
        ${topPresetHtml}

        <div class="form-grid">
          <div class="form-group">
            <label class="form-label" for="sBeginDate">Start Date</label>
            <input id="sBeginDate" class="form-control" type="date" value="${escapeHtml(f.beginDate)}" />
          </div>
          <div class="form-group">
            <label class="form-label" for="sEndDate">End Date</label>
            <input id="sEndDate" class="form-control" type="date" value="${escapeHtml(f.endDate)}" />
          </div>
          <div class="form-group full">
            <label class="form-label">Guard Name (Optional)</label>
            <button id="sGuardBtn" class="picker-trigger" type="button">${escapeHtml(guardDisplayLabel)}</button>
          </div>
          <div class="form-group full">
            <label class="form-label">Building (Optional)</label>
            <button id="sBuildingBtn" class="picker-trigger" type="button">${escapeHtml(buildingDisplayLabel)}</button>
          </div>
          <div class="form-group full">
            <label class="form-label">Category (Optional)</label>
            <div class="cat-pills">${catButtons}</div>
          </div>
        </div>

        <div class="btn-row">
          <button id="runSearchBtn" class="btn btn-primary" type="button">Search</button>
          <button id="resetSearchBtn" class="btn btn-secondary" type="button">Reset</button>
        </div>
      </div>
    `;

    if (state.searchResults !== null) {
      const visible = state.searchResults.slice(0, state.searchLimit);
      html += `
        <div class="meta-bar" style="margin-top: 4px;">
          <span>Search Results (${escapeHtml(state.year)})</span>
          <div style="display:flex;align-items:center;gap:6px;">
            <button id="searchSummaryBtn" class="mini-toggle" type="button">Summary</button>
            <span class="count-pill">${state.searchResults.length.toLocaleString()}</span>
          </div>
        </div>
      `;
      // Search results use colored category text WITHOUT borders
      html += renderDeckListHtml(visible, true);
      if (state.searchResults.length > visible.length) {
        html += `<button id="searchLoadMore" class="load-more-btn" type="button">Load More (${visible.length.toLocaleString()} of ${state.searchResults.length.toLocaleString()})</button>`;
      }
    }

    $viewRoot.innerHTML = html;

    document.getElementById('sBeginDate').addEventListener('change', (e) => {
      state.searchForm.beginDate = e.target.value;
    });
    document.getElementById('sEndDate').addEventListener('change', (e) => {
      state.searchForm.endDate = e.target.value;
    });
    document.getElementById('sGuardBtn').addEventListener('click', () => {
      const opts = [{ value: '', label: 'All Guards' }].concat(
        allGuards.map((g) => ({ value: g.initial, label: `${g.name} (${g.initial})` }))
      );
      openPickerModal('Guard Selection', opts, state.searchForm.guardInitial, (val) => {
        state.searchForm.guardInitial = val;
        renderSearchView();
      });
    });
    document.getElementById('sBuildingBtn').addEventListener('click', () => {
      const opts = [{ value: '', label: 'All Buildings' }].concat(
        buildingCodes.map((abb) => ({ value: abb, label: abb }))
      );
      openPickerModal('Building Selection', opts, state.searchForm.buildingAbb, (val) => {
        state.searchForm.buildingAbb = val;
        renderSearchView();
      });
    });

    $viewRoot.querySelectorAll('[data-cat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.searchForm.category = btn.dataset.cat;
        renderSearchView();
      });
    });

    $viewRoot.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const now = new Date();
        const preset = btn.dataset.preset;
        if (preset === 'today') {
          const t = toDateInputValue(now);
          state.searchForm.beginDate = t;
          state.searchForm.endDate = t;
        } else if (preset === '7d') {
          const past = new Date(now.getTime() - 6 * 86400000);
          state.searchForm.beginDate = toDateInputValue(past);
          state.searchForm.endDate = toDateInputValue(now);
        } else if (preset === '30d') {
          const past = new Date(now.getTime() - 29 * 86400000);
          state.searchForm.beginDate = toDateInputValue(past);
          state.searchForm.endDate = toDateInputValue(now);
        } else if (preset === 'ytd') {
          state.searchForm.beginDate = `${state.year}-01-01`;
          state.searchForm.endDate = `${state.year}-12-31`;
        }
        executeSearch();
      });
    });

    document.getElementById('runSearchBtn').addEventListener('click', executeSearch);

    document.getElementById('resetSearchBtn').addEventListener('click', () => {
      const todayStr = toDateInputValue(new Date());
      const currentYearStr = String(new Date().getFullYear());
      state.searchForm = {
        beginDate: `${state.year}-01-01`,
        endDate: state.year === currentYearStr ? todayStr : `${state.year}-12-31`,
        guardInitial: '',
        buildingAbb: '',
        category: ''
      };
      state.searchResults = null;
      renderSearchView();
    });

    if (state.searchResults) {
      const visible = state.searchResults.slice(0, state.searchLimit);
      bindDeckClicks(visible);
      const $sumBtn = document.getElementById('searchSummaryBtn');
      if ($sumBtn) {
        $sumBtn.addEventListener('click', () => openSearchSummaryModal());
      }
      const $more = document.getElementById('searchLoadMore');
      if ($more) {
        $more.addEventListener('click', () => {
          state.searchLimit += PAGE_SIZE;
          renderSearchView();
        });
      }
    }
  }

  function executeSearch() {
    const f = state.searchForm;
    const startMs = f.beginDate ? new Date(`${f.beginDate}T00:00:00`).getTime() : -Infinity;
    const endMs = f.endDate ? new Date(`${f.endDate}T00:00:00`).getTime() + 86400000 : Infinity;

    state.searchResults = state.records.filter((r) => {
      if (r.ts < startMs || r.ts >= endMs) return false;
      if (f.guardInitial && r.guardInitial !== f.guardInitial) return false;
      if (f.buildingAbb && r.buildingAbb !== f.buildingAbb) return false;
      if (f.category && r.category !== f.category) return false;
      return true;
    });
    state.searchLimit = PAGE_SIZE;
    renderSearchView();
    openSearchSummaryModal();
  }

  function renderWsFaView() {
    const wsList = state.records.filter((r) => r.category === 'WS');
    const faList = state.records.filter((r) => r.category === 'FA');
    const activeList = state.wsfaSubTab === 'WS' ? wsList : faList;
    const visible = activeList.slice(0, state.wsfaLimit);

    let html = `
      <div class="segmented">
        <button class="seg-btn ${state.wsfaSubTab === 'WS' ? 'active' : ''}" data-sub="WS" type="button">
          <span class="sub-ws" style="display:inline-flex">${dropletIconSvg()}</span> WS (${wsList.length.toLocaleString()})
        </button>
        <button class="seg-btn ${state.wsfaSubTab === 'FA' ? 'active' : ''}" data-sub="FA" type="button">
          <span class="sub-fa" style="display:inline-flex">${bellIconSvg()}</span> FA (${faList.length.toLocaleString()})
        </button>
      </div>
    `;

    // Both WS & FA tabs use colored text WITHOUT outer borders
    if (state.wsfaSubTab === 'WS') {
      if (visible.length === 0) {
        html += `<div class="empty-state">No WS records for ${escapeHtml(state.year)}.</div>`;
      } else {
        html += `
          <div class="list-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Check Point</th>
                  <th class="num">Guard</th>
                </tr>
              </thead>
              <tbody>
                ${visible
                  .map(
                    (r, idx) => `
                  <tr data-rec-idx="${idx}">
                    <td class="time-cell">${escapeHtml(formatShortTime(r.ts))}</td>
                    <td>${renderCheckPoint(r.cp, r.category, true)}</td>
                    <td class="num"><span class="guard-badge">${escapeHtml(r.guardInitial)}</span></td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>
        `;
      }
    } else {
      html += renderDeckListHtml(visible, true);
    }

    if (activeList.length > visible.length) {
      html += `<button id="wsfaLoadMore" class="load-more-btn" type="button">Load More (${visible.length.toLocaleString()} of ${activeList.length.toLocaleString()})</button>`;
    }

    $viewRoot.innerHTML = html;

    $viewRoot.querySelectorAll('[data-sub]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.wsfaSubTab = btn.dataset.sub;
        state.wsfaLimit = PAGE_SIZE;
        renderWsFaView();
      });
    });

    if (state.wsfaSubTab === 'WS') {
      $viewRoot.querySelectorAll('tr[data-rec-idx]').forEach((tr) => {
        tr.addEventListener('click', () => {
          const rec = visible[Number(tr.dataset.recIdx)];
          if (rec) openDetailModal(rec);
        });
      });
    } else {
      bindDeckClicks(visible);
    }

    const $more = document.getElementById('wsfaLoadMore');
    if ($more) {
      $more.addEventListener('click', () => {
        state.wsfaLimit += PAGE_SIZE;
        renderWsFaView();
      });
    }
  }

  function renderDeckListHtml(list, colorText = false) {
    if (!list || list.length === 0) {
      return `<div class="empty-state">No patrol records found.</div>`;
    }
    return `
      <div class="deck-list">
        ${list
          .map(
            (r, idx) => `
            <div class="deck-item" data-deck-idx="${idx}">
              <div class="deck-header">
                <span class="deck-time">${escapeHtml(formatFullTime(r.ts))}</span>
                <span class="guard-badge">${escapeHtml(r.guardInitial)}</span>
              </div>
              <div class="deck-cp">${renderCheckPoint(r.cp, r.category, colorText)}</div>
            </div>
          `
          )
          .join('')}
      </div>
    `;
  }

  function bindDeckClicks(list) {
    $viewRoot.querySelectorAll('.deck-item[data-deck-idx]').forEach((item) => {
      item.addEventListener('click', () => {
        const rec = list[Number(item.dataset.deckIdx)];
        if (rec) openDetailModal(rec);
      });
    });
  }

  // --- Modals & Admin Year-Sheet Manager ---

  function openDetailModal(rec) {
    const matchedGuard = state.guards.find((g) => g.initial === rec.guardInitial);
    $detailModalTitle.textContent = 'Patrol Record Detail';

    $detailModalBody.innerHTML = `
      <div class="detail-row">
        <span class="detail-key">Patrol Time</span>
        <span class="detail-val">${escapeHtml(formatFullTime(rec.ts))}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Check Point</span>
        <span class="detail-val">${renderCheckPoint(rec.cp, rec.category, true)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Category</span>
        <span class="detail-val">${escapeHtml(rec.category || '-')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Building</span>
        <span class="detail-val">${escapeHtml(rec.buildingAbb || '-')}${rec.floor ? ` (Floor ${escapeHtml(rec.floor)})` : ''}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Guard</span>
        <span class="detail-val">${matchedGuard ? `${escapeHtml(matchedGuard.name)} (${escapeHtml(rec.guardInitial)})` : escapeHtml(rec.guardInitial || '-')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Sheet Row</span>
        <span class="detail-val">#${rec.row.toLocaleString()}</span>
      </div>
    `;
    $detailModal.classList.remove('hidden');
  }

  function openGuardDetailModal(g) {
    $detailModalTitle.textContent = `${g.name} (${g.initial})`;

    $detailModalBody.innerHTML = `
      <div class="detail-row">
        <span class="detail-key">Year</span>
        <span class="detail-val">${escapeHtml(state.year)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Status</span>
        <span class="detail-val">${escapeHtml(g.status || 'Active')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Total Tags</span>
        <span class="detail-val">${g.total.toLocaleString()}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Avg / Shift</span>
        <span class="detail-val">${g.avg}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key" style="color:var(--ws-text);">WS</span>
        <span class="detail-val" style="color:var(--ws-text);">${g.ws.toLocaleString()}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key" style="color:var(--fa-text);">FA</span>
        <span class="detail-val" style="color:var(--fa-text);">${g.fa.toLocaleString()}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key" style="color:var(--pp-text);">PP</span>
        <span class="detail-val" style="color:var(--pp-text);">${g.pp.toLocaleString()}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">TT</span>
        <span class="detail-val">${g.tt.toLocaleString()}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">BB</span>
        <span class="detail-val">${g.bb.toLocaleString()}</span>
      </div>
    `;
    $detailModal.classList.remove('hidden');
  }

  function openSearchSummaryModal() {
    const list = state.searchResults || [];
    const summary = computeCategorySummary(list);
    const f = state.searchForm;
    const matchedGuard = f.guardInitial ? state.guards.find((g) => g.initial === f.guardInitial) : null;
    const guardText = matchedGuard
      ? `${matchedGuard.name} (${matchedGuard.initial})`
      : (f.guardInitial || 'All Guards');

    const catRows = [
      { label: 'WS', count: summary.ws, style: 'color:var(--ws-text);' },
      { label: 'FA', count: summary.fa, style: 'color:var(--fa-text);' },
      { label: 'PP', count: summary.pp, style: 'color:var(--pp-text);' },
      { label: 'TT', count: summary.tt, style: '' },
      { label: 'BB', count: summary.bb, style: '' }
    ]
      .filter((c) => c.count > 0)
      .map(
        (c) => `
      <div class="detail-row">
        <span class="detail-key" ${c.style ? `style="${c.style}"` : ''}>${c.label}</span>
        <span class="detail-val" ${c.style ? `style="${c.style}"` : ''}>${c.count.toLocaleString()}</span>
      </div>`
      )
      .join('');

    $detailModalTitle.textContent = `Search Result (${state.year})`;
    $detailModalBody.innerHTML = `
      <div class="detail-row">
        <span class="detail-key">Date Range</span>
        <span class="detail-val">${escapeHtml(f.beginDate || '-')} ~ ${escapeHtml(f.endDate || '-')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Guard</span>
        <span class="detail-val">${escapeHtml(guardText)}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Building</span>
        <span class="detail-val">${escapeHtml(f.buildingAbb || 'All Buildings')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Category</span>
        <span class="detail-val">${escapeHtml(f.category || 'All')}</span>
      </div>
      <div class="detail-row">
        <span class="detail-key">Total Found</span>
        <span class="detail-val">${summary.total.toLocaleString()}</span>
      </div>
      ${catRows}
    `;
    $detailModal.classList.remove('hidden');
  }

  function renderAdminYearList() {
    const years = Object.keys(state.yearConfig || {}).sort().reverse();
    if (years.length === 0) {
      $adminYearList.innerHTML = `<p class="helper-text">No years linked yet. Add a Year and Spreadsheet ID below.</p>`;
      return;
    }

    $adminYearList.innerHTML = years
      .map((y) => {
        const id = state.yearConfig[y] || '';
        const shortId = id.length > 18 ? `${id.slice(0, 10)}...${id.slice(-6)}` : id;
        const isCurrent = y === state.year;
        return `
          <div class="year-row ${isCurrent ? 'current' : ''}">
            <div class="year-row-info">
              <span class="year-badge">${escapeHtml(y)}</span>
              <span class="sheet-id-preview" title="${escapeHtml(id)}">${escapeHtml(shortId)}</span>
            </div>
            <div class="year-row-actions">
              <button type="button" class="mini-btn" data-edit-year="${escapeHtml(y)}">Edit</button>
              <button type="button" class="mini-btn primary" data-open-year="${escapeHtml(y)}">${isCurrent ? 'Active' : 'Open'}</button>
              ${years.length > 1 ? `<button type="button" class="mini-btn danger" data-del-year="${escapeHtml(y)}">&times;</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    $adminYearList.querySelectorAll('[data-edit-year]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const y = btn.dataset.editYear;
        $adminYearInput.value = y;
        $adminSheetIdInput.value = state.yearConfig[y] || '';
        $adminSheetIdInput.focus();
      });
    });

    $adminYearList.querySelectorAll('[data-open-year]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const y = btn.dataset.openYear;
        $settingsModal.classList.add('hidden');
        loadData(y, false);
      });
    });

    $adminYearList.querySelectorAll('[data-del-year]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeleteYear(btn.dataset.delYear));
    });
  }

  async function handleSaveYear() {
    const year = $adminYearInput.value.trim();
    const sheetId = $adminSheetIdInput.value.trim();

    if (!/^\d{4}$/.test(year)) {
      showAdminMessage('Please enter a valid 4-digit year (e.g. 2026).', true);
      return;
    }
    if (!sheetId) {
      showAdminMessage('Please enter a Google Spreadsheet ID or URL.', true);
      return;
    }
    if (!state.apiUrl) {
      showAdminMessage('Save your Google Apps Script Web App URL above first.', true);
      return;
    }

    $saveYearBtn.disabled = true;
    $saveYearBtn.textContent = 'Connecting...';
    showAdminMessage('');

    try {
      const url = new URL(state.apiUrl);
      url.searchParams.set('action', 'saveYear');
      url.searchParams.set('year', year);
      url.searchParams.set('spreadsheetId', sheetId);
      if (state.apiKey) url.searchParams.set('key', state.apiKey);

      const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to save year');

      state.years = data.years || state.years;
      state.yearConfig = data.yearConfig || state.yearConfig;
      renderYearSelector();
      renderAdminYearList();

      $adminYearInput.value = '';
      $adminSheetIdInput.value = '';
      showAdminMessage(`Connected ${year} (${data.spreadsheetTitle || 'Sheet'})! Loading...`, false);

      await loadData(year, true);
      $settingsModal.classList.add('hidden');
    } catch (err) {
      showAdminMessage(`Error: ${err.message}`, true);
    } finally {
      $saveYearBtn.disabled = false;
      $saveYearBtn.textContent = 'Save & Connect Year';
    }
  }

  async function handleDeleteYear(year) {
    if (!state.apiUrl) return;
    if (!confirm(`Remove year ${year} from the connected sheets list?`)) return;

    try {
      const url = new URL(state.apiUrl);
      url.searchParams.set('action', 'deleteYear');
      url.searchParams.set('year', year);
      if (state.apiKey) url.searchParams.set('key', state.apiKey);

      const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to delete year');

      state.years = data.years || [];
      state.yearConfig = data.yearConfig || {};
      renderYearSelector();
      renderAdminYearList();
      showAdminMessage(`Removed ${year}.`, false);

      if (state.year === year && state.years.length > 0) {
        loadData(state.years[0], false);
      }
    } catch (err) {
      showAdminMessage(`Error: ${err.message}`, true);
    }
  }

  function showAdminUserMessage(msg, isError = false) {
    if (!msg) {
      $adminUserMsg.classList.add('hidden');
      return;
    }
    $adminUserMsg.textContent = msg;
    $adminUserMsg.className = `admin-msg ${isError ? 'error' : 'ok'}`;
  }

  function renderAdminUserList() {
    const emails = state.userEmails || [];
    if (emails.length === 0) {
      $adminUserList.innerHTML = `<p class="helper-text">${state.apiUrl ? 'Sign in and sync to manage shared users.' : 'Connect GAS URL above to manage shared users.'}</p>`;
      return;
    }

    $adminUserList.innerHTML = emails
      .map((em) => {
        const isSelf = em === state.userEmail;
        return `
          <div class="year-row ${isSelf ? 'current' : ''}">
            <div class="year-row-info">
              <span class="sheet-id-preview" style="font-family:inherit;font-weight:600;color:var(--text);" title="${escapeHtml(em)}">${escapeHtml(em)}</span>
            </div>
            <div class="year-row-actions">
              <button type="button" class="mini-btn" data-edit-user="${escapeHtml(em)}">Reset PW</button>
              ${emails.length > 1 ? `<button type="button" class="mini-btn danger" data-del-user="${escapeHtml(em)}">&times;</button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');

    $adminUserList.querySelectorAll('[data-edit-user]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $adminUserEmailInput.value = btn.dataset.editUser;
        $adminUserPassInput.value = '';
        $adminUserPassInput.focus();
      });
    });

    $adminUserList.querySelectorAll('[data-del-user]').forEach((btn) => {
      btn.addEventListener('click', () => handleDeleteUser(btn.dataset.delUser));
    });
  }

  async function handleSaveUser() {
    const email = $adminUserEmailInput.value.trim().toLowerCase();
    const password = $adminUserPassInput.value.trim();

    if (!email || !email.includes('@')) {
      showAdminUserMessage('Please enter a valid email address.', true);
      return;
    }
    if (!password) {
      showAdminUserMessage('Please enter a password.', true);
      return;
    }
    if (!state.apiUrl) {
      showAdminUserMessage('Connect your GAS Web App URL above first.', true);
      return;
    }

    $saveUserBtn.disabled = true;
    $saveUserBtn.textContent = 'Saving...';
    showAdminUserMessage('');

    try {
      const url = new URL(state.apiUrl);
      url.searchParams.set('action', 'saveUser');
      url.searchParams.set('email', email);
      url.searchParams.set('password', password);
      if (state.apiKey) url.searchParams.set('key', state.apiKey);

      const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to save user');

      state.userEmails = data.userEmails || state.userEmails;
      renderAdminUserList();
      $adminUserEmailInput.value = '';
      $adminUserPassInput.value = '';
      showAdminUserMessage(`Saved ${email} (synced to all admins).`, false);
    } catch (err) {
      showAdminUserMessage(`Error: ${err.message}`, true);
    } finally {
      $saveUserBtn.disabled = false;
      $saveUserBtn.textContent = 'Add / Update User';
    }
  }

  async function handleDeleteUser(email) {
    if (!state.apiUrl) return;
    if (!confirm(`Remove ${email} from authorized users?`)) return;

    try {
      const url = new URL(state.apiUrl);
      url.searchParams.set('action', 'deleteUser');
      url.searchParams.set('email', email);
      if (state.apiKey) url.searchParams.set('key', state.apiKey);

      const res = await fetch(url.toString(), { method: 'GET', redirect: 'follow' });
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'Failed to remove user');

      state.userEmails = data.userEmails || [];
      renderAdminUserList();
      showAdminUserMessage(`Removed ${email}.`, false);
    } catch (err) {
      showAdminUserMessage(`Error: ${err.message}`, true);
    }
  }

  function openSettingsModal() {
    closeDrawer();
    $apiUrlInput.value = state.apiUrl;
    $apiKeyInput.value = state.apiKey;
    showAdminMessage('');
    showAdminUserMessage('');
    $inviteMsg.classList.add('hidden');
    renderAdminYearList();
    renderAdminUserList();
    $settingsModal.classList.remove('hidden');
  }

  // --- Event Wiring ---

  $menuBtn.addEventListener('click', openDrawer);
  $closeDrawerBtn.addEventListener('click', closeDrawer);
  $drawerBackdrop.addEventListener('click', closeDrawer);
  $drawerSettingsBtn.addEventListener('click', openSettingsModal);
  $drawerLogoutBtn.addEventListener('click', handleLogout);

  $navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.tab = btn.dataset.tab;
      state.drilldown = null;
      renderCurrentView();
      window.scrollTo({ top: 0, behavior: 'instant' });
    });
  });

  $yearSelectBtn.addEventListener('click', () => {
    const opts = (state.years && state.years.length > 0 ? state.years : [state.year])
      .slice()
      .sort()
      .reverse()
      .map((y) => ({ value: y, label: y }));
    openPickerModal('Year Selection', opts, state.year, (val) => {
      if (val && val !== state.year) {
        loadData(val, false);
      }
    });
  });

  $closePickerBtn.addEventListener('click', () => $pickerModal.classList.add('hidden'));
  $pickerModal.addEventListener('click', (e) => {
    if (e.target === $pickerModal) $pickerModal.classList.add('hidden');
  });

  $refreshBtn.addEventListener('click', () => {
    loadData(state.year, true);
  });

  $statusBannerBtn.addEventListener('click', openSettingsModal);

  $closeDetailBtn.addEventListener('click', () => $detailModal.classList.add('hidden'));
  $detailModal.addEventListener('click', (e) => {
    if (e.target === $detailModal) $detailModal.classList.add('hidden');
  });

  $closeSettingsBtn.addEventListener('click', () => $settingsModal.classList.add('hidden'));
  $settingsModal.addEventListener('click', (e) => {
    if (e.target === $settingsModal) $settingsModal.classList.add('hidden');
  });

  $saveSettingsBtn.addEventListener('click', () => {
    state.apiUrl = $apiUrlInput.value.trim();
    state.apiKey = $apiKeyInput.value.trim();
    localStorage.setItem(STORAGE_KEYS.API_URL, state.apiUrl);
    localStorage.setItem(STORAGE_KEYS.API_KEY, state.apiKey);
    $settingsModal.classList.add('hidden');
    if (state.userEmail && !state.locked) {
      loadData(state.year, true);
    } else {
      showAuthOverlay(state.userEmail ? 'lock' : 'login');
    }
  });

  $useDemoBtn.addEventListener('click', () => {
    state.apiUrl = '';
    state.apiKey = '';
    localStorage.removeItem(STORAGE_KEYS.API_URL);
    localStorage.removeItem(STORAGE_KEYS.API_KEY);
    $settingsModal.classList.add('hidden');
    if (state.userEmail && !state.locked) {
      loadData('2026', true);
    } else {
      showAuthOverlay(state.userEmail ? 'lock' : 'login');
    }
  });

  $saveYearBtn.addEventListener('click', handleSaveYear);
  $saveUserBtn.addEventListener('click', handleSaveUser);

  $copyInviteBtn.addEventListener('click', async () => {
    const apiUrl = $apiUrlInput.value.trim() || state.apiUrl;
    if (!apiUrl) {
      $inviteMsg.textContent = 'Enter GAS Web App URL first.';
      $inviteMsg.className = 'admin-msg error';
      return;
    }
    const shareUrl = `${window.location.origin}${window.location.pathname}?api=${encodeURIComponent(apiUrl)}`;
    try {
      await navigator.clipboard.writeText(shareUrl);
      $inviteMsg.textContent = 'Invite link copied! Share with other admins (Access Key & password still required).';
      $inviteMsg.className = 'admin-msg ok';
    } catch (_) {
      window.prompt('Copy this invite link:', shareUrl);
    }
  });

  // Auth Form Events
  $authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = state.locked ? state.userEmail : $authEmailInput.value.trim();
    const password = $authPasswordInput.value.trim();

    $authSubmitBtn.disabled = true;
    $authSubmitBtn.textContent = 'Checking...';
    $authError.classList.add('hidden');

    try {
      const result = await verifyCredentials(email, password);
      if (!result.ok) {
        $authError.textContent = result.error || 'Login failed.';
        $authError.classList.remove('hidden');
        return;
      }

      state.userEmail = result.email || email.toLowerCase();
      state.locked = false;
      localStorage.setItem(STORAGE_KEYS.USER_EMAIL, state.userEmail);
      localStorage.setItem(STORAGE_KEYS.LAST_ACTIVE, String(Date.now()));
      updateDrawerUserUI();
      hideAuthOverlay();
      loadData(state.year, false);
    } catch (err) {
      $authError.textContent = `Connection error: ${err.message}`;
      $authError.classList.remove('hidden');
    } finally {
      $authSubmitBtn.disabled = false;
      $authSubmitBtn.textContent = state.locked ? 'Unlock' : 'Sign In';
    }
  });

  $authSwitchAccountBtn.addEventListener('click', handleLogout);
  $authOpenSetupBtn.addEventListener('click', openSettingsModal);

  // Track user activity & enforce 1-hour lock
  ['click', 'keydown', 'touchstart'].forEach((evt) => {
    window.addEventListener(evt, touchActivity, { passive: true });
  });

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.userEmail) {
      checkSessionState();
    }
  });

  setInterval(() => {
    if (state.userEmail && !state.locked) {
      checkSessionState();
    }
  }, 30000);

  // --- PWA Install Prompt & Service Worker ---

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredPrompt = e;
    $installPwaBtn.classList.remove('hidden');
  });

  $installPwaBtn.addEventListener('click', async () => {
    if (!state.deferredPrompt) return;
    state.deferredPrompt.prompt();
    await state.deferredPrompt.userChoice;
    state.deferredPrompt = null;
    $installPwaBtn.classList.add('hidden');
  });

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => {
        // SW registration requires HTTPS or localhost
      });
    });
  }

  // --- Auto-apply ?api= invite parameter (never includes Access Key or password) ---
  (function applyInviteParam() {
    try {
      const qs = new URLSearchParams(window.location.search);
      const invitedApi = (qs.get('api') || '').trim();
      if (invitedApi && invitedApi.startsWith('https://script.google.com/')) {
        state.apiUrl = invitedApi;
        localStorage.setItem(STORAGE_KEYS.API_URL, invitedApi);
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (_) {
      // ignore
    }
  })();

  // --- Initialize ---
  if (checkSessionState()) {
    loadData(state.year, false);
  }
})();
