/* CarrClerek: VVIP 1 + VVIP 2, admin-controlled per-user access. */
(function () {
  'use strict';
  var busy = false;
  var FEATURE_KEYS = ['vvip1', 'vvip2'];

  function nativeApp() {
    var c = window.Capacitor;
    return !!(c && typeof c.isNativePlatform === 'function' && c.isNativePlatform());
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }
  function styleOnce() {
    if (document.getElementById('carrVvipOnlyStyle')) return;
    var s = document.createElement('style');
    s.id = 'carrVvipOnlyStyle';
    s.textContent = [
      '#userModuleHome > *:not(#carrVvipUserTiles){display:none!important}',
      '#strukTrakerNativeCard,#stockSTShiftNativeCard{display:none!important}',
      '#userLocationStatus,#subscriptionUserCard,#userPoCard,#appShell > .card{display:none!important}',
      '#adminPage [data-carr-admin-activity]{display:none!important}',
      '#carrVvipUserTiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;width:100%;grid-column:1/-1}',
      '.carr-vvip-tile{min-width:0;border:1px solid #d6b56b;border-radius:18px;background:linear-gradient(145deg,#fff9e9,#fff);padding:18px 12px;text-align:left;color:#251b08;box-shadow:0 8px 22px #0001}',
      '.carr-vvip-tile:disabled{opacity:.55}',
      '.carr-vvip-tile .carr-vvip-crown{font-size:27px;margin-bottom:8px}',
      '.carr-vvip-tile strong{display:block;font-size:17px;font-weight:900}',
      '.carr-vvip-tile small{display:block;color:#78653d;margin-top:5px;line-height:1.4}',
      '@media(max-width:360px){#carrVvipUserTiles{grid-template-columns:1fr}}'
    ].join('\n');
    document.head.appendChild(s);
  }
  function ensureUserTiles(home) {
    var wrap = document.getElementById('carrVvipUserTiles');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'carrVvipUserTiles';
      home.appendChild(wrap);
    } else if (wrap.parentNode !== home) home.appendChild(wrap);
    return wrap;
  }
  async function currentUser() {
    var r = await supa.auth.getUser();
    if (r.error || !r.data || !r.data.user) throw new Error('Sesi login tidak ditemukan.');
    return r.data.user;
  }
  async function getFeatureData(userId) {
    var results = await Promise.all([
      supa.from('vvip_feature_settings').select('feature_key,title,url,is_enabled').in('feature_key', FEATURE_KEYS),
      supa.from('vvip_user_access').select('feature_key,is_enabled').eq('user_id', userId)
    ]);
    if (results[0].error) throw new Error('Pengaturan VVIP belum siap. Jalankan SQL VVIP terbaru di Supabase.');
    if (results[1].error) throw new Error('Hak akses VVIP gagal dibaca. Jalankan SQL VVIP terbaru di Supabase.');
    var settings = {};
    var access = {};
    (results[0].data || []).forEach(function (x) { settings[x.feature_key] = x; });
    (results[1].data || []).forEach(function (x) { access[x.feature_key] = !!x.is_enabled; });
    return {settings: settings, access: access};
  }
  async function openFeature(key) {
    try {
      var user = await currentUser();
      var data = await getFeatureData(user.id);
      var profile = await supa.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (profile.error) throw profile.error;
      var isAdmin = String(profile.data && profile.data.role || '').toLowerCase() === 'admin';
      var item = data.settings[key];
      if (!item || !item.is_enabled || (!isAdmin && !data.access[key])) {
        alert('Akses untuk fitur ini belum diberikan oleh admin atau sedang dinonaktifkan.');
        await refreshUserTiles();
        return;
      }
      var url = String(item.url || '').trim();
      var parsed;
      try { parsed = new URL(url); } catch (e) { throw new Error('URL fitur belum diatur admin.'); }
      if (parsed.protocol !== 'https:') throw new Error('URL fitur harus menggunakan HTTPS.');
      var plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.StrukTraker;
      if (!plugin || typeof plugin.openVVIP !== 'function') {
        throw new Error('Fitur VVIP belum tersedia di APK ini. APK perlu diperbarui satu kali.');
      }
      await plugin.openVVIP({url: url});
      try {
        await supa.rpc('record_carrclerek_activity', {
          p_event_type: 'feature',
          p_feature_name: String(item.title || key),
          p_store_code: null
        });
      } catch (logError) { console.warn('[VVIP] activity log failed', logError); }
    } catch (e) {
      alert(e && e.message ? e.message : 'Fitur VVIP gagal dibuka.');
    }
  }
  async function refreshUserTiles() {
    if (!nativeApp() || typeof supa === 'undefined' || !supa.auth) return;
    var home = document.getElementById('userModuleHome');
    if (!home) return;
    styleOnce();
    var wrap = ensureUserTiles(home);
    try {
      var user = await currentUser();
      var profile = await supa.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (profile.error) throw profile.error;
      var isAdmin = String(profile.data && profile.data.role || '').toLowerCase() === 'admin';
      var data = await getFeatureData(user.id);
      var visible = FEATURE_KEYS.map(function (key, index) {
        var item = data.settings[key];
        if (!item || !item.is_enabled || (!isAdmin && !data.access[key])) return null;
        if (!item.url || !/^https:\/\//i.test(String(item.url))) return null;
        return {key:key,title:item.title || ('VVIP ' + (index + 1))};
      }).filter(Boolean);
      var signature = JSON.stringify({admin:isAdmin,visible:visible});
      if (wrap.dataset.signature === signature) return;
      wrap.dataset.signature = signature;
      wrap.innerHTML = '';
      visible.forEach(function (item) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'carr-vvip-tile';
        btn.innerHTML = '<div class="carr-vvip-crown">👑</div><strong>' + esc(item.title) + '</strong><small>Ketuk untuk membuka fitur khusus</small>';
        btn.addEventListener('click', function () { openFeature(item.key); });
        wrap.appendChild(btn);
      });
      if (!wrap.children.length) {
        var empty = document.createElement('div');
        empty.style.cssText = 'grid-column:1/-1;padding:18px;border:1px dashed #c9b98e;border-radius:14px;color:#6b6048;text-align:center;background:#fffdf6';
        empty.textContent = isAdmin ? 'Aktifkan VVIP 1 atau VVIP 2 melalui panel admin.' : 'Belum ada akses VVIP yang diberikan kepada akun ini.';
        wrap.appendChild(empty);
      }
    } catch (e) {
      if (wrap.dataset.signature !== 'error') {
        wrap.dataset.signature = 'error';
        wrap.innerHTML = '<div style="grid-column:1/-1;padding:14px;color:#8a2d21;background:#fff1ee;border-radius:12px">Pengaturan VVIP belum siap. Admin perlu menjalankan SQL VVIP terbaru di Supabase.</div>';
      }
      console.warn('[VVIP] refresh failed', e);
    }
  }
  function closeAdminOverlay() {
    var old = document.getElementById('carrVvipAdminOverlay');
    if (old) old.remove();
  }
  async function loadAdminData() {
    var user = await currentUser();
    var role = await supa.from('profiles').select('role').eq('id', user.id).maybeSingle();
    if (role.error || String(role.data && role.data.role || '').toLowerCase() !== 'admin') {
      throw new Error('Pengaturan ini hanya bisa dibuka oleh admin.');
    }
    var results = await Promise.all([
      supa.from('profiles').select('id,username,full_name').order('username').limit(1000),
      supa.from('vvip_feature_settings').select('feature_key,title,url,is_enabled').in('feature_key', FEATURE_KEYS)
    ]);
    if (results[0].error) throw results[0].error;
    if (results[1].error) throw new Error('Jalankan SQL VVIP terbaru di Supabase terlebih dahulu.');
    return {users: results[0].data || [], settings: results[1].data || []};
  }
  async function openAdminSettings() {
    try {
      var data = await loadAdminData();
      closeAdminOverlay();
      var overlay = document.createElement('div');
      overlay.id = 'carrVvipAdminOverlay';
      overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000b;display:flex;align-items:center;justify-content:center;padding:12px;box-sizing:border-box';
      var settings = {};
      data.settings.forEach(function (x) { settings[x.feature_key] = x; });
      var userOptions = data.users.map(function (u) {
        return '<option value="' + esc(u.id) + '">' + esc(u.full_name || u.username || u.email || u.id) + '</option>';
      }).join('');
      overlay.innerHTML = '<section style="width:100%;max-width:620px;max-height:94vh;overflow:auto;background:#fff;color:#171717;border-radius:18px;padding:17px;box-sizing:border-box;font-family:Arial,sans-serif">' +
        '<header style="display:flex;justify-content:space-between;align-items:center;gap:10px"><div style="font-size:20px;font-weight:900">👑 Pengaturan VVIP</div><button id="carrVvipClose" type="button" style="border:0;border-radius:9px;padding:9px 12px">TUTUP</button></header>' +
        '<p style="font-size:12px;color:#666;line-height:1.5">Atur nama, URL HTTPS, dan status global setiap fitur. Kemudian pilih user untuk memberikan atau mencabut akses secara terpisah.</p>' +
        FEATURE_KEYS.map(function (key, i) {
          var x = settings[key] || {};
          return '<div style="border:1px solid #ddd;border-radius:13px;padding:12px;margin:12px 0">' +
            '<b>Fitur ' + (i + 1) + '</b>' +
            '<label style="display:block;font-size:12px;margin-top:9px">Nama fitur<input id="carrTitle_' + key + '" value="' + esc(x.title || ('VVIP ' + (i + 1))) + '" style="display:block;width:100%;box-sizing:border-box;padding:10px;margin-top:4px;border:1px solid #ccc;border-radius:8px"></label>' +
            '<label style="display:block;font-size:12px;margin-top:9px">URL HTTPS<input id="carrUrl_' + key + '" type="url" value="' + esc(x.url || '') + '" placeholder="https://contoh.com" style="display:block;width:100%;box-sizing:border-box;padding:10px;margin-top:4px;border:1px solid #ccc;border-radius:8px"></label>' +
            '<label style="display:flex;gap:8px;align-items:center;margin-top:10px;font-size:13px"><input id="carrEnabled_' + key + '" type="checkbox" ' + (x.is_enabled ? 'checked' : '') + '> Aktifkan fitur secara global</label></div>';
        }).join('') +
        '<button id="carrVvipSaveSettings" type="button" style="width:100%;border:0;border-radius:10px;padding:12px;background:#a56b00;color:#fff;font-weight:900">SIMPAN NAMA, URL & STATUS</button>' +
        '<hr style="border:0;border-top:1px solid #ddd;margin:18px 0">' +
        '<b style="font-size:16px">Hak akses per pengguna</b>' +
        '<label style="display:block;font-size:12px;margin-top:10px">Pilih pengguna<select id="carrVvipUser" style="display:block;width:100%;padding:11px;margin-top:5px;border:1px solid #ccc;border-radius:8px">' + userOptions + '</select></label>' +
        '<div id="carrVvipUserChecks" style="padding:12px;background:#f7f7f7;border-radius:10px;margin-top:10px">Memuat akses pengguna…</div>' +
        '<button id="carrVvipSaveAccess" type="button" style="width:100%;border:0;border-radius:10px;padding:12px;margin-top:10px;background:#175b37;color:#fff;font-weight:900">SIMPAN HAK AKSES USER</button>' +
        '<div id="carrVvipAdminStatus" style="font-size:12px;color:#555;margin-top:10px"></div></section>';
      document.body.appendChild(overlay);
      var status = overlay.querySelector('#carrVvipAdminStatus');
      overlay.querySelector('#carrVvipClose').onclick = closeAdminOverlay;
      overlay.addEventListener('click', function (e) { if (e.target === overlay) closeAdminOverlay(); });
      async function loadUserAccess() {
        var uid = overlay.querySelector('#carrVvipUser').value;
        var r = await supa.from('vvip_user_access').select('feature_key,is_enabled').eq('user_id', uid);
        if (r.error) { status.textContent = 'Gagal membaca akses: ' + r.error.message; return; }
        var map = {};
        (r.data || []).forEach(function (x) { map[x.feature_key] = !!x.is_enabled; });
        overlay.querySelector('#carrVvipUserChecks').innerHTML = FEATURE_KEYS.map(function (key, i) {
          return '<label style="display:flex;align-items:center;gap:9px;padding:9px 0;font-size:14px"><input type="checkbox" data-vvip-access="' + key + '" ' + (map[key] ? 'checked' : '') + '> Izinkan VVIP ' + (i + 1) + '</label>';
        }).join('');
      }
      overlay.querySelector('#carrVvipUser').addEventListener('change', loadUserAccess);
      overlay.querySelector('#carrVvipSaveSettings').onclick = async function () {
        var button = this; button.disabled = true; button.textContent = 'MENYIMPAN…'; status.textContent = '';
        try {
          var admin = await currentUser();
          for (var i = 0; i < FEATURE_KEYS.length; i++) {
            var key = FEATURE_KEYS[i];
            var title = overlay.querySelector('#carrTitle_' + key).value.trim() || ('VVIP ' + (i + 1));
            var url = overlay.querySelector('#carrUrl_' + key).value.trim();
            var enabled = overlay.querySelector('#carrEnabled_' + key).checked;
            if (url) {
              var parsed;
              try { parsed = new URL(url); } catch (e) { throw new Error('URL VVIP ' + (i + 1) + ' tidak valid.'); }
              if (parsed.protocol !== 'https:') throw new Error('URL VVIP ' + (i + 1) + ' wajib HTTPS.');
            }
            var saved = await supa.from('vvip_feature_settings').upsert({
              feature_key: key, title: title, url: url || null, is_enabled: enabled, updated_by: admin.id
            }, {onConflict:'feature_key'});
            if (saved.error) throw saved.error;
          }
          status.textContent = 'Pengaturan nama, URL, dan status VVIP berhasil disimpan.';
          await refreshUserTiles();
        } catch (e) { status.textContent = 'Gagal menyimpan: ' + (e.message || e); }
        finally { button.disabled = false; button.textContent = 'SIMPAN NAMA, URL & STATUS'; }
      };
      overlay.querySelector('#carrVvipSaveAccess').onclick = async function () {
        var button = this; button.disabled = true; button.textContent = 'MENYIMPAN…'; status.textContent = '';
        try {
          var admin = await currentUser();
          var uid = overlay.querySelector('#carrVvipUser').value;
          for (var i = 0; i < FEATURE_KEYS.length; i++) {
            var key = FEATURE_KEYS[i];
            var enabled = !!overlay.querySelector('[data-vvip-access="' + key + '"]').checked;
            var saved = await supa.from('vvip_user_access').upsert({
              user_id: uid, feature_key: key, is_enabled: enabled, updated_by: admin.id
            }, {onConflict:'user_id,feature_key'});
            if (saved.error) throw saved.error;
          }
          status.textContent = 'Hak akses pengguna berhasil diperbarui.';
          await loadUserAccess();
          await refreshUserTiles();
        } catch (e) { status.textContent = 'Gagal menyimpan akses: ' + (e.message || e); }
        finally { button.disabled = false; button.textContent = 'SIMPAN HAK AKSES USER'; }
      };
      if (data.users.length) await loadUserAccess();
      else overlay.querySelector('#carrVvipUserChecks').textContent = 'Belum ada pengguna.';
    } catch (e) {
      alert(e && e.message ? e.message : 'Panel VVIP gagal dibuka.');
    }
  }
  function cleanLegacyAdminCards(page) {
    var wrap = page.querySelector('.admin-wrap');
    if (!wrap) return;
    Array.prototype.forEach.call(wrap.querySelectorAll(':scope > .admin-card'), function (card) {
      var keep = !!(
        card.querySelector('#adminWho') ||
        card.querySelector('#adminTotal') ||
        card.querySelector('#newEmail') ||
        card.querySelector('#adminUsersBody') ||
        card.hasAttribute('data-device-approval-card') ||
        card.hasAttribute('data-carr-admin-vvip-settings')
      );
      if (!keep) card.style.display = 'none';
    });
  }
  async function refreshAdminTile() {
    if (!nativeApp() || typeof supa === 'undefined' || !supa.auth) return;
    var page = document.getElementById('adminPage');
    if (!page) return;
    cleanLegacyAdminCards(page);
    try {
      var user = await currentUser();
      var p = await supa.from('profiles').select('role').eq('id', user.id).maybeSingle();
      if (p.error) throw p.error;
      var admin = String(p.data && p.data.role || '').toLowerCase() === 'admin';
      var old = page.querySelector('[data-carr-admin-vvip-settings]');
      if (!admin) { if (old) old.remove(); return; }
      if (old) return;
      var card = document.createElement('section');
      card.className = 'card';
      card.dataset.carrAdminVvipSettings = 'true';
      card.innerHTML = '<div style="font-size:19px;font-weight:900;margin-bottom:7px">👑 Manajemen VVIP</div>' +
        '<div class="muted" style="margin-bottom:12px">Kelola dua URL VVIP dan akses setiap pengguna.</div>' +
        '<button type="button" class="btn" data-carr-open-vvip>ATUR VVIP 1 & VVIP 2</button>';
      page.appendChild(card);
      card.querySelector('[data-carr-open-vvip]').addEventListener('click', openAdminSettings);
    } catch (e) { console.warn('[VVIP] admin tile failed', e); }
  }
  async function refresh() {
    if (busy) return;
    busy = true;
    try { await refreshUserTiles(); await refreshAdminTile(); }
    finally { busy = false; }
  }
  function start() {
    if (typeof supa === 'undefined' || !supa.auth) { setTimeout(start, 700); return; }
    styleOnce();
    refresh();
    supa.auth.onAuthStateChange(function (event) {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'TOKEN_REFRESHED') setTimeout(refresh, 0);
    });
    var observer = new MutationObserver(function () { refresh(); });
    observer.observe(document.documentElement, {childList:true,subtree:true,attributes:true,attributeFilter:['class','style']});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
