import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import type { PlayerProfile } from '../types'
import {
  createAdminTestProfile, getCurrentAccountContext, listParentPlayerProfiles, supabaseConfigured,
  supabase, type AccountRole
} from './cloud'
import { claimLocalBanks, moveLocalPlayerData } from './indexedDb'
import {
  getActivePlayerId, getLocalPlayerProfiles, LOCAL_PLAYERS_KEY, LOCAL_PRIMARY_PLAYER_ID,
  setStoredActivePlayerId
} from './playerProfiles'

interface PlayerContextValue {
  profiles: PlayerProfile[]
  activePlayerId: string
  activeProfile: PlayerProfile
  ready: boolean
  error: string
  role: AccountRole | 'loading'
  familyId: string
  refreshProfiles: () => Promise<string | null>
  switchProfile: (playerId: string) => void
  createTestProfile: (name: string) => Promise<void>
}

const PlayerContext = createContext<PlayerContextValue | null>(null)

function localProfiles(): PlayerProfile[] {
  return getLocalPlayerProfiles()
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [profiles, setProfiles] = useState<PlayerProfile[]>(localProfiles)
  const [activePlayerId, setActivePlayerId] = useState(getActivePlayerId)
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const [role, setRole] = useState<AccountRole | 'loading'>('loading')
  const [familyId, setFamilyId] = useState('local')

  const refreshProfiles = useCallback(async () => {
    setError('')
    try {
      const account = supabaseConfigured ? await getCurrentAccountContext() : { role: 'local' as const }
      setRole(account.role)
      const local = localProfiles().filter(profile => profile.kind !== 'test')
      if (account.role === 'signed-out' || account.role === 'none' || account.role === 'local') {
        setFamilyId('local')
        setProfiles(local)
        const selected = local.find(profile => profile.id === getActivePlayerId()) ?? local[0]!
        if (selected.id === LOCAL_PRIMARY_PLAYER_ID) {
          const oldSnapshot = localStorage.getItem('brain-quest-progress')
          if (oldSnapshot && !localStorage.getItem(`brain-quest-progress:${LOCAL_PRIMARY_PLAYER_ID}`)) {
            localStorage.setItem(`brain-quest-progress:${LOCAL_PRIMARY_PLAYER_ID}`, oldSnapshot)
          }
        }
        setActivePlayerId(selected.id)
        setStoredActivePlayerId(selected.id)
        window.dispatchEvent(new Event('brain-quest-player-changed'))
        return null
      }

      if (!account.parentId) throw new Error('This account is missing its family ownership context.')
      await claimLocalBanks(account.parentId)
      setFamilyId(account.parentId)
      let remote = await listParentPlayerProfiles()
      const primary = remote.find(profile => profile.kind === 'primary' || profile.kind === 'child')
      if (!primary) throw new Error('This account has no linked child profile.')
      if (account.role === 'child') {
        const oldSnapshot = localStorage.getItem('brain-quest-progress')
        if (getActivePlayerId() === LOCAL_PRIMARY_PLAYER_ID && oldSnapshot && !localStorage.getItem(`brain-quest-progress:${primary.id}`)) {
          localStorage.setItem(`brain-quest-progress:${primary.id}`, oldSnapshot)
        }
        await moveLocalPlayerData(LOCAL_PRIMARY_PLAYER_ID, primary.id)
        setProfiles([primary])
        setActivePlayerId(primary.id)
        setStoredActivePlayerId(primary.id)
        window.dispatchEvent(new Event('brain-quest-player-changed'))
        return null
      }
      const storedSelection = getActivePlayerId()
      if (storedSelection === LOCAL_PRIMARY_PLAYER_ID) {
        const oldSnapshot = localStorage.getItem('brain-quest-progress')
        if (oldSnapshot && !localStorage.getItem(`brain-quest-progress:${primary.id}`)) {
          localStorage.setItem(`brain-quest-progress:${primary.id}`, oldSnapshot)
        }
        await moveLocalPlayerData(LOCAL_PRIMARY_PLAYER_ID, primary.id)
        setStoredActivePlayerId(primary.id)
      }
      const selected = remote.find(profile => profile.id === getActivePlayerId()) ?? primary
      setProfiles(remote)
      setActivePlayerId(selected.id)
      setStoredActivePlayerId(selected.id)
      localStorage.setItem(LOCAL_PLAYERS_KEY, JSON.stringify(remote))
      window.dispatchEvent(new Event('brain-quest-player-changed'))
      return null
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Player profiles could not be loaded.'
      setError(message)
      setRole(supabaseConfigured ? 'signed-out' : 'local')
      setFamilyId('local')
      const local = localProfiles().filter(profile => profile.kind !== 'test')
      setProfiles(local)
      const selected = local.find(profile => profile.id === getActivePlayerId()) ?? local[0]!
      setActivePlayerId(selected.id)
      return message
    } finally {
      setReady(true)
    }
  }, [])

  useEffect(() => {
    void refreshProfiles()
  }, [refreshProfiles])
  useEffect(() => {
    const subscription = supabase?.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED' || event === 'PASSWORD_RECOVERY') {
        window.setTimeout(() => { void refreshProfiles() }, 0)
      }
    }).data.subscription
    return () => subscription?.unsubscribe()
  }, [refreshProfiles])

  const switchProfile = useCallback((playerId: string) => {
    if (!profiles.some(profile => profile.id === playerId)) throw new Error('That player profile is not available.')
    sessionStorage.removeItem('activeQuestSession')
    sessionStorage.removeItem('activeQuestStartedAt')
    sessionStorage.removeItem('activeQuestNode')
    setActivePlayerId(playerId)
    setStoredActivePlayerId(playerId)
    window.dispatchEvent(new Event('brain-quest-player-changed'))
  }, [profiles])

  const createTestProfile = useCallback(async (name: string) => {
    if (!supabaseConfigured || role !== 'admin') {
      throw new Error('Only a signed-in platform admin can create test profiles.')
    }
    const trimmedName = name.trim()
    if (!trimmedName) throw new Error('Enter a name for the test profile.')
    const profile = await createAdminTestProfile(trimmedName)
    const next = [...profiles, profile]
    setProfiles(next)
    sessionStorage.removeItem('activeQuestSession')
    sessionStorage.removeItem('activeQuestStartedAt')
    sessionStorage.removeItem('activeQuestNode')
    setActivePlayerId(profile.id)
    setStoredActivePlayerId(profile.id)
    window.dispatchEvent(new Event('brain-quest-player-changed'))
    setError('')
  }, [profiles, role])

  const activeProfile = profiles.find(profile => profile.id === activePlayerId) ?? profiles[0]!
  const value = useMemo(() => ({
    profiles, activePlayerId, activeProfile, ready, error, role, familyId, refreshProfiles, switchProfile, createTestProfile
  }), [profiles, activePlayerId, activeProfile, ready, error, role, familyId, refreshProfiles, switchProfile, createTestProfile])

  if (!ready) return <div className="empty-state">Loading player profiles…</div>
  return <PlayerContext.Provider value={value}><Fragment key={activePlayerId}>{children}</Fragment></PlayerContext.Provider>
}

export function usePlayer() {
  const context = useContext(PlayerContext)
  if (!context) throw new Error('usePlayer must be used inside PlayerProvider')
  return context
}
