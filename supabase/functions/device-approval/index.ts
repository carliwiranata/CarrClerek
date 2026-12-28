import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (req.method !== 'POST') return json({ ok: false, error: 'Metode tidak diizinkan.' }, 405)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')!
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim()
    if (!token) return json({ ok: false, error: 'Sesi login tidak ditemukan.' }, 401)

    const authClient = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: { user: caller }, error: authError } = await authClient.auth.getUser(token)
    if (authError || !caller) return json({ ok: false, error: 'Sesi login tidak valid.' }, 401)

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: profile, error: profileError } = await admin
      .from('profiles')
      .select('id, role, is_active, expires_at, username, full_name, store_id')
      .eq('id', caller.id)
      .maybeSingle()
    if (profileError) throw new Error(profileError.message)
    if (!profile || profile.is_active === false) {
      return json({ ok: false, error: 'Akun tidak aktif.' }, 403)
    }
    const body = await req.json()
    const action = String(body.action || '').trim().toLowerCase()
    // Expired users may still verify an approved device so the existing renewal
    // screen remains reachable. Admin management still requires an active subscription.
    if (action !== 'check' && profile.expires_at && new Date(profile.expires_at).getTime() <= Date.now()) {
      return json({ ok: false, error: 'Masa aktif akun admin sudah habis.' }, 403)
    }
    const isAdmin = String(profile.role || '').trim().toLowerCase() === 'admin'

    if (action === 'check') {
      if (isAdmin) return json({ ok: true, status: 'approved', admin: true })
      const deviceId = String(body.device_id || '').trim().toLowerCase()
      const deviceName = String(body.device_name || 'Android').trim().slice(0, 100) || 'Android'
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(deviceId)) {
        return json({ ok: false, error: 'Identitas perangkat tidak valid.' }, 400)
      }

      const { data: existing, error: findError } = await admin
        .from('user_devices')
        .select('id, status')
        .eq('user_id', caller.id)
        .eq('device_id', deviceId)
        .maybeSingle()
      if (findError) throw new Error(findError.message)

      if (!existing) {
        const { error: insertError } = await admin.from('user_devices').insert({
          user_id: caller.id,
          device_id: deviceId,
          device_name: deviceName,
          status: 'pending',
        })
        if (insertError) throw new Error(insertError.message)
        return json({ ok: true, status: 'pending', message: 'Perangkat baru menunggu persetujuan admin.' })
      }

      const { error: seenError } = await admin.from('user_devices')
        .update({ last_seen_at: new Date().toISOString(), device_name: deviceName })
        .eq('id', existing.id)
      if (seenError) throw new Error(seenError.message)
      return json({
        ok: true,
        status: existing.status,
        message: existing.status === 'approved'
          ? 'Perangkat telah disetujui.'
          : existing.status === 'pending'
            ? 'Perangkat masih menunggu persetujuan admin.'
            : 'Perangkat ini tidak diizinkan menggunakan CarrClerek.',
      })
    }

    if (!isAdmin) return json({ ok: false, error: 'Hanya admin yang boleh mengelola perangkat.' }, 403)

    if (action === 'list') {
      const { data: devices, error } = await admin.from('user_devices')
        .select('id,user_id,device_id,device_name,status,registered_at,last_seen_at,approved_at,approved_by')
        .order('registered_at', { ascending: false })
        .limit(500)
      if (error) throw new Error(error.message)
      const userIds = [...new Set((devices || []).map((d) => d.user_id))]
      let profiles: Record<string, unknown>[] = []
      if (userIds.length) {
        const { data, error: usersError } = await admin.from('profiles')
          .select('id,username,full_name,store_id')
          .in('id', userIds)
        if (usersError) throw new Error(usersError.message)
        profiles = data || []
      }
      const byId = Object.fromEntries(profiles.map((p) => [String(p.id), p]))
      return json({ ok: true, devices: (devices || []).map((d) => ({ ...d, profile: byId[d.user_id] || null })) })
    }

    if (action === 'set_status') {
      const id = String(body.id || '').trim()
      const status = String(body.status || '').trim().toLowerCase()
      if (!id) throw new Error('ID perangkat tidak ditemukan.')
      if (!['approved', 'rejected', 'blocked'].includes(status)) {
        throw new Error('Status perangkat tidak valid.')
      }
      const { data, error } = await admin.from('user_devices')
        .update({
          status,
          approved_at: status === 'approved' ? new Date().toISOString() : null,
          approved_by: status === 'approved' ? caller.id : null,
        })
        .eq('id', id)
        .select('id,status')
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) throw new Error('Perangkat tidak ditemukan.')
      return json({ ok: true, device: data, message: 'Status perangkat berhasil diperbarui.' })
    }

    if (action === 'remove') {
      const id = String(body.id || '').trim()
      if (!id) throw new Error('ID perangkat tidak ditemukan.')
      const { error } = await admin.from('user_devices').delete().eq('id', id)
      if (error) throw new Error(error.message)
      return json({ ok: true, message: 'Perangkat dihapus. Jika digunakan kembali, perangkat harus mendaftar ulang.' })
    }

    throw new Error('Aksi tidak dikenal.')
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : String(error) }, 400)
  }
})
