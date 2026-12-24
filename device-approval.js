/* CarrClerek multi-device approval client */
(function () {
  'use strict';
  async function deviceInfo() {
    try {
      const p = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.DeviceIdentity;
      if (p && p.getDeviceInfo) {
        const v = await p.getDeviceInfo();
        if (v && v.deviceId) return v;
      }
    } catch (e) { console.warn('Native device identity unavailable', e); }
    let id = localStorage.getItem('carrclerek_installation_id');
    if (!id) {
      id = window.crypto && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, ch => {
            const n = Math.random() * 16 | 0;
            return (ch === 'x' ? n : (n & 3 | 8)).toString(16);
          });
      localStorage.setItem('carrclerek_installation_id', id);
    }
    return { deviceId: id, deviceName: 'Android / WebView' };
  }
  async function invoke(body) {
    const { data, error } = await supa.functions.invoke('device-approval', { body });
    if (error) throw new Error(error.message || 'Pemeriksaan perangkat gagal.');
    if (!data || data.ok !== true) throw new Error(data && data.error || 'Pemeriksaan perangkat gagal.');
    return data;
  }
  async function checkDevice() {
    const d = await deviceInfo();
    const r = await invoke({ action: 'check', device_id: d.deviceId, device_name: d.deviceName });
    return { ...r, info: d };
  }
  function showDenied(status) {
    const msg = status === 'pending'
      ? 'Perangkat baru terdaftar dan menunggu persetujuan admin. Hubungi admin setelah mengirim permintaan.'
      : status === 'rejected'
        ? 'Perangkat ditolak oleh admin. Login tidak diizinkan.'
        : status === 'blocked'
          ? 'Perangkat ini diblokir oleh admin. Login tidak diizinkan.'
          : 'Perangkat belum disetujui admin.';
    if (typeof authMsg === 'function') authMsg(msg);
  }

  // GPS no longer gates user access. Keep saved store/location data for admin maps,
  // but disable the old periodic GPS enforcement after device approval is enabled.
  window.startUserLocationWatch = function () {};
  // Keep subscription/account checks, but no longer compare device GPS with the store.
  window.startUserStatusWatch = function (userId) {
    stopUserStatusWatch();
    if (!userId) return;
    const check = async () => {
      const { data, error } = await supa.from('profiles')
        .select('is_active,expires_at,full_name,username,store_id')
        .eq('id', userId).maybeSingle();
      if (error || !data) return;
      if (data.is_active === false) {
        stopUserCountdown(); stopUserStatusWatch();
        await supa.auth.signOut();
        document.getElementById('appShell').style.display = 'none';
        showLoginPage(); authMsg('Akun dinonaktifkan oleh admin.');
        return;
      }
      if (data.expires_at && new Date(data.expires_at).getTime() <= Date.now()) {
        stopUserCountdown(); stopUserStatusWatch();
        await supa.auth.signOut();
        document.getElementById('appShell').style.display = 'none';
        showLoginPage(); authMsg('Masa aktif akun sudah habis. Hubungi admin.');
        return;
      }
      if (data.expires_at) {
        const ms = new Date(data.expires_at).getTime();
        if (Number.isFinite(ms) && ms !== userCountdownExpiry) startUserCountdown(data.expires_at);
      }
      if (typeof maybeShow20HourWarning === 'function') maybeShow20HourWarning(data, { id: userId });
    };
    check();
    userStatusTimer = setInterval(check, 10000);
  };

  // This is the final login handler used by the current app version.
  window.loginUser = async function () {
    const email = document.getElementById('authEmail').value.trim();
    const password = document.getElementById('authPassword').value;
    if (!email || !password) { authMsg('Email dan password wajib diisi.'); return; }
    authMsg('');
    const { data, error } = await supa.auth.signInWithPassword({ email, password });
    if (error) { authMsg(error.message); return; }
    const user = data.user;
    const r = await supa.from('profiles')
      .select('id,username,full_name,role,is_active,expires_at,created_at,last_login_at,store_id,location_name,location_latitude,location_longitude')
      .eq('id', user.id).maybeSingle();
    if (r.error || !r.data) {
      await supa.auth.signOut();
      authMsg(r.error ? 'Profil user belum dapat dibaca: ' + r.error.message : 'Profil user belum ada. Hubungi admin.');
      return;
    }
    if ((r.data.role || 'user').toLowerCase() === 'admin') {
      showAdmin(r.data, user);
      if (typeof loadSubscriptionSettings === 'function') await loadSubscriptionSettings();
      if (typeof loadSubscriptionPackages === 'function') await loadSubscriptionPackages();
      if (typeof loadSubscriptionAdminPackages === 'function') loadSubscriptionAdminPackages();
      if (typeof loadSubscriptionAdminPayments === 'function') loadSubscriptionAdminPayments();
      return;
    }
    if (r.data.is_active === false) {
      await supa.auth.signOut(); authMsg('Akun dinonaktifkan oleh admin.'); return;
    }
    let device;
    try { device = await checkDevice(); }
    catch (e) {
      await supa.auth.signOut();
      authMsg('Verifikasi perangkat gagal: ' + e.message + '\nLogin ditolak demi keamanan.');
      return;
    }
    if (device.status !== 'approved') {
      await supa.auth.signOut();
      showDenied(device.status);
      return;
    }
    if (r.data.expires_at && new Date(r.data.expires_at).getTime() <= Date.now()) {
      if (typeof showExpiredSubscriptionGate === 'function') await showExpiredSubscriptionGate(r.data, user);
      else { await supa.auth.signOut(); authMsg('Masa aktif akun sudah habis.'); }
      return;
    }
    // Location is no longer a login condition; store location fields remain untouched.
    await recordUserLogin(user.id);
    const refreshed = await supa.from('profiles')
      .select('id,username,full_name,role,is_active,expires_at,created_at,last_login_at,store_id,location_name,location_latitude,location_longitude')
      .eq('id', user.id).maybeSingle();
    const profile = refreshed.data || r.data;
    showUserApp(profile, user);
    if (typeof renderUserSubscriptionCard === 'function') await renderUserSubscriptionCard(profile, user);
    if (typeof maybeShow20HourWarning === 'function') maybeShow20HourWarning(profile, user);
    setTimeout(() => openRules(true), 120);
  };

  async function loadDeviceRows() {
    const status = document.getElementById('carrDeviceStatus');
    const tbody = document.getElementById('carrDeviceRows');
    if (!tbody || !status) return;
    status.textContent = 'Memuat perangkat...';
    try {
      const result = await invoke({ action: 'list' });
      const rows = result.devices || [];
      const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const totals = document.getElementById('carrDeviceTotals');
      if (totals) totals.textContent = 'Disetujui ' + rows.filter(x=>x.status==='approved').length +
        ' • Menunggu ' + rows.filter(x=>x.status==='pending').length +
        ' • Ditolak ' + rows.filter(x=>x.status==='rejected').length +
        ' • Diblokir ' + rows.filter(x=>x.status==='blocked').length;
      tbody.innerHTML = rows.map(d => {
        const p = d.profile || {};
        const who = p.full_name || p.username || d.user_id;
        const actions = d.status === 'pending'
          ? '<button class="admin-mini admin-green" data-do="approved">Setujui</button><button class="admin-mini admin-danger" data-do="rejected">Tolak</button>'
          : '<button class="admin-mini admin-green" data-do="approved">Izinkan</button><button class="admin-mini admin-danger" data-do="blocked">Blokir</button>';
        return '<tr><td><b>'+esc(who)+'</b><br>'+esc(p.store_id || '')+'<br><small>'+esc(d.device_name)+'<br>'+esc(d.device_id)+'</small></td><td>'+esc(d.status.toUpperCase())+'</td><td><small>'+esc(new Date(d.registered_at).toLocaleString('id-ID'))+'</small></td><td>'+actions+'<button class="admin-mini" data-do="remove">Hapus</button></td></tr>';
      }).join('') || '<tr><td colspan="4">Belum ada perangkat.</td></tr>';
      tbody.querySelectorAll('[data-do]').forEach(btn => btn.addEventListener('click', async () => {
        const row = btn.closest('tr');
        const item = rows[Array.from(tbody.children).indexOf(row)];
        if (!item) return;
        const action = btn.dataset.do;
        if (action === 'remove' && !confirm('Hapus perangkat ini?')) return;
        btn.disabled = true;
        try {
          if (action === 'remove') await invoke({ action: 'remove', id: item.id });
          else await invoke({ action: 'set_status', id: item.id, status: action });
          await loadDeviceRows();
        } catch (e) { status.textContent = 'Gagal: ' + e.message; btn.disabled = false; }
      }));
      status.textContent = 'Total ' + rows.length + ' perangkat.';
    } catch (e) { status.textContent = 'Gagal memuat: ' + e.message; }
  }

  function addAdminCard() {
    const wrap = document.querySelector('#adminPage .admin-wrap');
    if (!wrap || wrap.querySelector('[data-device-approval-card]')) return;
    const card = document.createElement('section');
    card.className = 'admin-card';
    card.dataset.deviceApprovalCard = '1';
    card.innerHTML = '<div class="admin-title">📱 Manajemen Perangkat</div><div class="admin-muted">Setiap HP harus disetujui admin sebelum dapat menggunakan akun.</div><div id="carrDeviceTotals" class="admin-muted" style="margin:10px 0"></div><button class="admin-mini admin-green" id="carrDeviceRefresh">Muat / Perbarui</button><div id="carrDeviceStatus" class="admin-muted" style="margin:10px 0"></div><div style="overflow:auto"><table class="admin-table" style="min-width:650px"><thead><tr><th>User / HP</th><th>Status</th><th>Terdaftar</th><th>Aksi</th></tr></thead><tbody id="carrDeviceRows"></tbody></table></div>';
    wrap.insertBefore(card, wrap.children[1] || null);
    card.querySelector('#carrDeviceRefresh').addEventListener('click', loadDeviceRows);
    loadDeviceRows();
  }
  function watchAdmin() {
    const page = document.getElementById('adminPage');
    if (!page) return;
    const observer = new MutationObserver(() => { if (page.classList.contains('show')) addAdminCard(); });
    observer.observe(page, { attributes: true, attributeFilter: ['class'], childList: true, subtree: true });
    if (page.classList.contains('show')) addAdminCard();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watchAdmin);
  else watchAdmin();

  // Check for admin revocation every 30 seconds while user session is active.
  const originalShow = window.showUserApp;
  if (typeof originalShow === 'function' && !originalShow.__deviceApprovalWrapped) {
    const wrapped = function () {
      const result = originalShow.apply(this, arguments);
      if (window.carrDeviceTimer) clearInterval(window.carrDeviceTimer);
      window.carrDeviceTimer = setInterval(async () => {
        try {
          const state = await checkDevice();
          if (state.status !== 'approved') {
            clearInterval(window.carrDeviceTimer);
            await supa.auth.signOut();
            showDenied(state.status);
            document.getElementById('appShell').style.display = 'none';
            showLoginPage();
          }
        } catch (e) { console.warn('Device recheck failed:', e); }
      }, 30000);
      return result;
    };
    wrapped.__deviceApprovalWrapped = true;
    window.showUserApp = wrapped;
  }
})();
