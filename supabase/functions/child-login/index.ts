import { createClient } from 'npm:@supabase/supabase-js@2'
import { corsHeaders, jsonResponse } from '../_shared/cors.ts'

const encoder = new TextEncoder()
const pinIterations = 210_000

interface ChildAccount {
  auth_user_id: string
  pin_hash: string
  pin_salt: string
  is_active: boolean
}

function decodeBase64(value: string): Uint8Array {
  return Uint8Array.from(atob(value), character => character.charCodeAt(0))
}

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

function constantTimeEqual(left: string, right: string): boolean {
  const leftBytes = encoder.encode(left)
  const rightBytes = encoder.encode(right)
  let difference = leftBytes.length ^ rightBytes.length
  const length = Math.max(leftBytes.length, rightBytes.length)
  for (let index = 0; index < length; index += 1) {
    difference |= (leftBytes[index] ?? 0) ^ (rightBytes[index] ?? 0)
  }
  return difference === 0
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : 'Child sign-in failed.'
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return jsonResponse({ error: 'Use POST to sign in.' }, 405)

  try {
    const url = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!url || !anonKey || !serviceKey) throw new Error('Child sign-in is not configured.')

    const body = await request.json() as { username?: unknown; pin?: unknown }
    const username = typeof body.username === 'string' ? body.username.trim().toLowerCase() : ''
    const pin = typeof body.pin === 'string' ? body.pin : ''
    if (!/^[a-z0-9][a-z0-9._-]{2,23}$/.test(username) || !/^\d{6,10}$/.test(pin)) {
      return jsonResponse({ error: 'Username or PIN is incorrect.' }, 401)
    }
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

    const { data: allowed, error: limiterError } = await admin.rpc('begin_child_login', { p_username: username })
    if (limiterError) throw limiterError
    if (allowed !== true) {
      return jsonResponse({ error: 'Too many sign-in attempts. Try again in 15 minutes.' }, 429)
    }

    const { data: account, error: accountError } = await admin.from('child_accounts')
      .select('auth_user_id,pin_hash,pin_salt,is_active').eq('username', username).maybeSingle()
    if (accountError) throw accountError
    const candidate = account as ChildAccount | null
    const salt = candidate ? decodeBase64(candidate.pin_salt) : crypto.getRandomValues(new Uint8Array(16))
    const checkedHash = await hashPin(pin, salt)
    const valid = Boolean(candidate?.is_active && constantTimeEqual(checkedHash, candidate.pin_hash))

    if (!valid) {
      return jsonResponse({ error: 'Username or PIN is incorrect.' }, 401)
    }

    const { error: clearError } = await admin.from('child_login_rate_limits').delete().eq('username', username)
    if (clearError) throw clearError
    const { data: userResult, error: userError } = await admin.auth.admin.getUserById(candidate!.auth_user_id)
    if (userError) throw userError
    if (!userResult.user.email) throw new Error('The child account is missing its sign-in identity.')
    const { data: link, error: linkError } = await admin.auth.admin.generateLink({
      type: 'magiclink',
      email: userResult.user.email,
    })
    if (linkError) throw linkError
    const tokenHash = link.properties.hashed_token
    if (!tokenHash) throw new Error('Supabase did not return a child sign-in token.')
    const publicClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: session, error: verifyError } = await publicClient.auth.verifyOtp({
      token_hash: tokenHash,
      type: 'magiclink',
    })
    if (verifyError) throw verifyError
    if (!session.session) throw new Error('Supabase did not establish a child session.')
    return jsonResponse({
      access_token: session.session.access_token,
      refresh_token: session.session.refresh_token,
      expires_in: session.session.expires_in,
      token_type: session.session.token_type,
    })
  } catch (error) {
    return jsonResponse({ error: message(error) }, 400)
  }
})
