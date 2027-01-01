import type { PlayerProfile } from '../types'

export const LOCAL_PRIMARY_PLAYER_ID = 'local-primary'
export const ACTIVE_PLAYER_KEY = 'brain-quest-active-player'
export const LOCAL_PLAYERS_KEY = 'brain-quest-local-players'

export function getActivePlayerId(): string {
  if (typeof localStorage === 'undefined') return LOCAL_PRIMARY_PLAYER_ID
  return localStorage.getItem(ACTIVE_PLAYER_KEY) ?? LOCAL_PRIMARY_PLAYER_ID
}

export function setStoredActivePlayerId(playerId: string): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(ACTIVE_PLAYER_KEY, playerId)
}

export function getLocalPlayerProfiles(): PlayerProfile[] {
  if (typeof localStorage === 'undefined') return [{ id: LOCAL_PRIMARY_PLAYER_ID, name: 'Adhwith', kind: 'primary' }]
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LOCAL_PLAYERS_KEY) ?? '[]')
    if (Array.isArray(parsed)) {
      const profiles = parsed.filter((profile): profile is PlayerProfile =>
        typeof profile?.id === 'string' && typeof profile?.name === 'string' &&
        (profile.kind === 'primary' || profile.kind === 'child' || profile.kind === 'test')
      )
      if (profiles.some(profile => profile.id === LOCAL_PRIMARY_PLAYER_ID)) return profiles
      return [{ id: LOCAL_PRIMARY_PLAYER_ID, name: 'Adhwith', kind: 'primary' }, ...profiles]
    }
  } catch {
    return [{ id: LOCAL_PRIMARY_PLAYER_ID, name: 'Adhwith', kind: 'primary' }]
  }
  return [{ id: LOCAL_PRIMARY_PLAYER_ID, name: 'Adhwith', kind: 'primary' }]
}

export function saveLocalPlayerProfiles(profiles: PlayerProfile[]): void {
  if (typeof localStorage !== 'undefined') localStorage.setItem(LOCAL_PLAYERS_KEY, JSON.stringify(profiles))
}
