import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'

type AccountAction =
  | { action: 'list' }
  | { action: 'invite_parent'; email: string; redirectTo?: string }
  | { action: 'set_parent_active'; parentId: string; active: boolean }
  | { action: 'create_test_profile'; name: string }
  | { action: 'create_child'; parentId: string; name: string; username: string; pin: string; playerId?: string }
  | { action: 'set_child_credentials'; playerId: string; username: string; pin: string }
  | { action: 'set_child_active'; playerId: string; active: boolean }
  | { action: 'assign_child'; playerId: string; parentId: string }

const encoder = new TextEncoder()
const pinIterations = 210_000

function encodeBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

async function hashPin(pin: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: pinIterations, hash: 'SHA-256' },
    key,
    256,
  )
  return encodeBase64(new Uint8Array(bits))
}

function validUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'The account request failed.'
}

async function requireAdmin(request: Request): Promise<{ userId: string; admin: SupabaseClient }> {
  const url = Deno.env.get('SUPABASE_URL')
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
  const authorization = request.headers.get('Authorization')
  if (!url || !anonKey || !serviceKey || !authorization?.startsWith('Bearer ')) {
    throw new Error('Account management is not configured or the caller is not signed in.')
  }
  const caller = createClient(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authorization } },
  })
  const { data: auth, error: authError } = await caller.auth.getUser()
  if (authError) throw authError
  if (!auth.user) throw new Error('Sign in with a platform-admin account.')
  const { data: allowed, error: roleError } = await caller.rpc('is_platform_admin')
  if (roleError) throw roleError
  if (allowed !== true) throw new Error('Platform-admin access is required.')
  return {
    userId: auth.user.id,
    admin: createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  }
}

async function listAccounts(admin: SupabaseClient) {
  const [profiles, players, childAccounts, adminRows] = await Promise.all([
    admin.from('profiles').select('id,display_name'),
    admin.from('player_profiles').select('id,parent_id,name,kind'),
    admin.from('child_accounts').select('player_profile_id,username,is_active'),
    admin.from('platform_admins').select('user_id'),
  ])
  for (const result of [profiles, players, childAccounts, adminRows]) {
    if (result.error) throw result.error
  }

  const authUsers = []
  for (let page = 1; ; page += 1) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 1000 })
    if (error) throw error
    authUsers.push(...data.users)
    if (data.users.length < 1000) break
  }
  const usersById = new Map(authUsers.map(user => [user.id, user]))
  const adminIds = new Set((adminRows.data ?? []).map(row => row.user_id))
  const parentRows = (profiles.data ?? []).map(profile => {
    const user = usersById.get(profile.id)
    return {
      id: profile.id,
      email: user?.email ?? '',
      name: profile.display_name ?? '',
      isActive: !user?.banned_until || new Date(user.banned_until).getTime() <= Date.now(),
      isAdmin: adminIds.has(profile.id),
    }
  })
  const parentIds = new Set(parentRows.map(parent => parent.id))
  const childByPlayer = new Map((childAccounts.data ?? []).map(child => [child.player_profile_id, child]))
  const childRows = (players.data ?? [])
    .filter(player =>
      player.kind !== 'test' &&
      parentIds.has(player.parent_id) &&
      !(adminIds.has(player.parent_id) && player.kind === 'primary')
    )
    .map(player => {
      const account = childByPlayer.get(player.id)
      return {
        id: player.id,
        parentId: player.parent_id,
        name: player.name,
        kind: player.kind,
        username: account?.username ?? null,
        loginActive: account?.is_active ?? false,
        hasLogin: Boolean(account),
      }
    })
  return { parents: parentRows, children: childRows }
}

async function createChildAccount(
  admin: SupabaseClient,
  action: Extract<AccountAction, { action: 'create_child' }>,
) {
  const username = action.username.trim().toLowerCase()
  const name = action.name.trim()
  if (!validUuid(action.parentId) || (action.playerId && !validUuid(action.playerId))) {
    throw new Error('Choose a valid parent and child profile.')
  }
  if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) {
    throw new Error('Username must be 3–24 letters, numbers, dots, underscores, or hyphens.')
  }
  if (!/^\d{6,10}$/.test(action.pin)) throw new Error('Child PIN must contain 6–10 digits.')
  if (!name || name.length > 40) throw new Error('Child name must contain 1–40 characters.')

  const { data: parent, error: parentError } = await admin.from('profiles').select('id').eq('id', action.parentId).maybeSingle()
  if (parentError) throw parentError
  if (!parent) throw new Error('The selected parent account does not exist.')

  let playerId = action.playerId
  let createdPlayer = false
  if (playerId) {
    const { data: existing, error } = await admin.from('player_profiles')
      .select('id,parent_id,kind').eq('id', playerId).maybeSingle()
    if (error) throw error
    if (!existing || existing.parent_id !== action.parentId || existing.kind === 'test') {
      throw new Error('The selected profile is not an eligible child profile owned by that parent.')
    }
    const { data: linked, error: linkError } = await admin.from('child_accounts')
      .select('player_profile_id').eq('player_profile_id', playerId).maybeSingle()
    if (linkError) throw linkError
    if (linked) throw new Error('That child profile already has a login.')
  } else {
    playerId = crypto.randomUUID()
    const { error } = await admin.from('player_profiles').insert({
      id: playerId,
      parent_id: action.parentId,
      name,
      kind: 'child',
    })
    if (error) throw error
    createdPlayer = true
  }

  let authUserId: string | undefined
  try {
    const alias = `child-${crypto.randomUUID()}@child-login.invalid`
    const { data: created, error: authError } = await admin.auth.admin.createUser({
      email: alias,
      password: `${crypto.randomUUID()}${crypto.randomUUID()}`,
      email_confirm: true,
      user_metadata: { account_type: 'child' },
    })
    if (authError) throw authError
    authUserId = created.user.id

    const salt = crypto.getRandomValues(new Uint8Array(16))
    const { error: accountError } = await admin.from('child_accounts').insert({
      player_profile_id: playerId,
      auth_user_id: authUserId,
      username,
      pin_hash: await hashPin(action.pin, salt),
      pin_salt: encodeBase64(salt),
    })
    if (accountError) throw accountError
    const { error: progressError } = await admin.from('player_progress')
      .upsert({ user_id: playerId }, { onConflict: 'user_id', ignoreDuplicates: true })
    if (progressError) throw progressError
  } catch (error) {
    if (authUserId) {
      const { error: cleanupError } = await admin.auth.admin.deleteUser(authUserId)
      if (cleanupError) throw new Error(`${errorMessage(error)} Account cleanup failed: ${cleanupError.message}`)
    }
    if (createdPlayer) {
      const { error: cleanupError } = await admin.from('player_profiles').delete().eq('id', playerId)
      if (cleanupError) throw new Error(`${errorMessage(error)} Profile cleanup failed: ${cleanupError.message}`)
    }
    throw error
  }
  return { playerId, username }
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Use POST for account operations.' }, 405)

  try {
    const { userId, admin } = await requireAdmin(request)
    const action = await request.json() as AccountAction
    switch (action.action) {
      case 'list':
        return jsonResponse(await listAccounts(admin))
      case 'invite_parent': {
        const email = action.email.trim().toLowerCase()
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Enter a valid parent email address.')
        const { data, error } = await admin.auth.admin.generateLink({
          type: 'invite',
          email,
          options: action.redirectTo ? { redirectTo: action.redirectTo } : undefined,
        })
        if (error) throw error
        return jsonResponse({ actionLink: data.properties.action_link })
      }
      case 'set_parent_active': {
        if (!validUuid(action.parentId) || action.parentId === userId) {
          throw new Error('Choose another valid parent account. You cannot deactivate your own admin login.')
        }
        const { data: parent, error: lookupError } = await admin.from('profiles')
          .select('id').eq('id', action.parentId).maybeSingle()
        if (lookupError) throw lookupError
        if (!parent) throw new Error('Parent account not found.')
        const { data: targetAdmin, error: adminLookupError } = await admin.from('platform_admins')
          .select('user_id').eq('user_id', action.parentId).maybeSingle()
        if (adminLookupError) throw adminLookupError
        if (targetAdmin) throw new Error('Platform-admin accounts must be revoked by a trusted project owner.')
        const { error } = await admin.auth.admin.updateUserById(action.parentId, {
          ban_duration: action.active ? 'none' : '876000h',
        })
        if (error) throw error
        return jsonResponse({ success: true })
      }
      case 'create_test_profile': {
        const name = action.name.trim()
        if (!name || name.length > 40) throw new Error('Test profile name must contain 1–40 characters.')
        const id = crypto.randomUUID()
        const { error } = await admin.from('player_profiles').insert({
          id,
          parent_id: userId,
          name,
          kind: 'test',
        })
        if (error) throw error
        const { error: progressError } = await admin.from('player_progress')
          .upsert({ user_id: id }, { onConflict: 'user_id', ignoreDuplicates: true })
        if (progressError) {
          const { error: cleanupError } = await admin.from('player_profiles').delete().eq('id', id)
          if (cleanupError) throw new Error(`${progressError.message}. Profile cleanup failed: ${cleanupError.message}`)
          throw progressError
        }
        return jsonResponse({ id, name, kind: 'test' })
      }
      case 'create_child':
        return jsonResponse(await createChildAccount(admin, action))
      case 'set_child_credentials': {
        const username = action.username.trim().toLowerCase()
        if (!validUuid(action.playerId) || !/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username)) {
          throw new Error('Choose a valid child and username.')
        }
        if (!/^\d{6,10}$/.test(action.pin)) throw new Error('Child PIN must contain 6–10 digits.')
        const salt = crypto.getRandomValues(new Uint8Array(16))
        const { data, error } = await admin.from('child_accounts').update({
          username,
          pin_hash: await hashPin(action.pin, salt),
          pin_salt: encodeBase64(salt),
          updated_at: new Date().toISOString(),
        }).eq('player_profile_id', action.playerId).select('player_profile_id')
        if (error) throw error
        if (!data?.length) throw new Error('The selected child login no longer exists.')
        return jsonResponse({ success: true })
      }
      case 'set_child_active': {
        if (!validUuid(action.playerId)) throw new Error('Choose a valid child profile.')
        const { data, error } = await admin.from('child_accounts').update({
          is_active: action.active,
          updated_at: new Date().toISOString(),
        }).eq('player_profile_id', action.playerId).select('player_profile_id')
        if (error) throw error
        if (!data?.length) throw new Error('The selected child login no longer exists.')
        return jsonResponse({ success: true })
      }
      case 'assign_child': {
        if (!validUuid(action.playerId) || !validUuid(action.parentId)) {
          throw new Error('Choose a valid child profile and parent account.')
        }
        const { data: parent, error: parentError } = await admin.from('profiles')
          .select('id').eq('id', action.parentId).maybeSingle()
        if (parentError) throw parentError
        if (!parent) throw new Error('The selected parent account does not exist.')
        const { data, error } = await admin.from('player_profiles')
          .update({ parent_id: action.parentId, updated_at: new Date().toISOString() })
          .eq('id', action.playerId).eq('kind', 'child').select('id')
        if (error) throw error
        if (!data?.length) throw new Error('Only child-kind profiles can be reassigned; primary and test profiles cannot be moved.')
        return jsonResponse({ success: true })
      }
      default:
        return jsonResponse({ error: 'Unknown account operation.' }, 400)
    }
  } catch (error) {
    const message = errorMessage(error)
    const status = message.includes('required') || message.includes('Sign in') ? 403 : 400
    return jsonResponse({ error: message }, status)
  }
})
