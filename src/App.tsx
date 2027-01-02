import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { AnimatePresence, MotionConfig, motion } from 'framer-motion'
import { ArrowLeft, BarChart3, Brain, ChevronRight, Flame, Gift, Lightbulb, LockKeyhole, RefreshCw, ShieldCheck, Sparkles, Star, Trophy, Users, UserPlus, Zap } from 'lucide-react'
import { Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { categoryMeta } from './data/questions'
import type { Category, Difficulty, PlayerProgress, Question } from './types'
import { nextDifficulty, selectQuestions, validateAnswer, type Attempt } from './data/questionEngine'
import { deleteBank, getProgress, listBanks, saveBank, saveProgress } from './data/indexedDb'
import { serializeQuestionBank, validateQuestionBank } from './data/questionBankValidation'
import type { QuestionBank } from './types'
import { ACHIEVEMENTS, accuracyPercent, appreciationFor, getLevel, isCategory, localDateKey, masteryByCategory, masteryBySubcategory, PROGRESSION_CONFIG, recordCompletedLearningDay, summarizeLearningAttempts, unlockAchievements, xpForCorrectAnswer } from './data/progression'
import type { LearningAttempt } from './data/progression'
import { QUEST_WORLDS, type QuestNodeDefinition, type QuestWorldDefinition, worldPathCompleted } from './data/worlds'
import { acknowledgePlayerReset, claimReward, exportLocalBackup, getHistory, getPendingSyncCount, listQuestProgress, listSessionResults, markAttemptReviewed, resetLocalPlayerData, saveAttemptWithReward, saveQuestProgress, saveSessionResult } from './data/indexedDb'
import {
  createManagedQuestionBank, downloadManagedQuestionBank, getCurrentAccountContext, getFamilyLearningSettings, getFamilyOverview, getParentSession, isPlatformAdmin,
  listAdminAccounts, listManagedQuestionBanks, manageAdminAccounts, replaceManagedQuestionBank,
  requestParentPasswordReset, saveFamilyLearningSettings, setManagedQuestionBankActive, signInAsChild, signInParent, signOutParent,
  supabase, supabaseConfigured, syncPendingData, updateParentPassword,
  type FamilyPlayerSummary, type ManagedAccounts, type ManagedChildAccount, type ManagedQuestionBank, type SyncState
} from './data/cloud'
import { restoreLocalBackup } from './data/indexedDb'
import { PlayerProvider, usePlayer } from './data/PlayerProvider'
import { resetCloudPlayerProgress } from './data/cloud'
import { APP_VERSION } from './data/appVersion'
import { listActivityLog, recordActivity } from './data/indexedDb'
import { hasSessionExpired, idleTimeoutMs, SESSION_ACTIVITY_KEY } from './data/sessionPolicy'
import { DEFAULT_LEARNING_SETTINGS, cacheLearningSettings, chooseWeeklyInterest, hasPendingLearningSettings, levelsForSettings, loadLearningSettings, markLearningSettingsSynced, readWeeklyInterest, saveLearningSettings, selectRewardMessage, validateLearningSettings, type LearningSettings } from './data/learningSettings'

function readableError(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) return error.message
  if (error && typeof error === 'object' && 'message' in error &&
      typeof error.message === 'string' && error.message.trim()) return error.message
  return fallback
}

const defaultProgress: PlayerProgress = {
  xp: 0, lifetimeXp: 0, seasonalXp: 0, level: 'Explorer', stars: 0, streak: 0, dailyCompleted: 0, weeklyCompleted: 0,
  attempted: 0, correct: 0,
  categoryCorrect: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
  categoryAttempted: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
  masteredSkills: [], unlockedAchievements: [],
  recentAnswers: []
}

function normalizeProgress(value?: unknown): PlayerProgress {
  const progress = typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Partial<PlayerProgress>
    : undefined
  return {
    ...defaultProgress,
    ...progress,
    categoryCorrect: {
      Math: progress?.categoryCorrect?.Math ?? 0,
      Logic: progress?.categoryCorrect?.Logic ?? 0,
      Visual: progress?.categoryCorrect?.Visual ?? 0,
      Puzzle: progress?.categoryCorrect?.Puzzle ?? 0,
      Memory: progress?.categoryCorrect?.Memory ?? 0
    },
    categoryAttempted: {
      Math: progress?.categoryAttempted?.Math ?? 0,
      Logic: progress?.categoryAttempted?.Logic ?? 0,
      Visual: progress?.categoryAttempted?.Visual ?? 0,
      Puzzle: progress?.categoryAttempted?.Puzzle ?? 0,
      Memory: progress?.categoryAttempted?.Memory ?? 0
    },
    masteredSkills: Array.isArray(progress?.masteredSkills) ? progress.masteredSkills : [],
    unlockedAchievements: Array.isArray(progress?.unlockedAchievements) ? progress.unlockedAchievements : [],
    recentAnswers: Array.isArray(progress?.recentAnswers) ? progress.recentAnswers : []
  }
}

interface ProgressContextValue {
  progress: PlayerProgress
  setProgress: React.Dispatch<React.SetStateAction<PlayerProgress>>
  storageError: string
}

const ProgressContext = createContext<ProgressContextValue | null>(null)

function ProgressProvider({ children }: { children: React.ReactNode }) {
  const { activePlayerId } = usePlayer()
  const [progress, setProgress] = useState<PlayerProgress>(defaultProgress)
  const [storageError, setStorageError] = useState('')
  const [loadedPlayerId, setLoadedPlayerId] = useState('')
  useEffect(() => {
    let active = true
    let fromStorage: PlayerProgress | undefined
    try {
      const saved = localStorage.getItem(`brain-quest-progress:${activePlayerId}`)
      fromStorage = saved ? normalizeProgress(JSON.parse(saved) as PlayerProgress) : undefined
    } catch (error) {
      setStorageError(error instanceof Error ? error.message : 'Stored player progress is invalid.')
    }
    if (fromStorage) {
      setProgress(fromStorage)
      setLoadedPlayerId(activePlayerId)
      return () => { active = false }
    }
    getProgress(activePlayerId).then(value => {
      if (!active) return
      setProgress(normalizeProgress(value))
      setLoadedPlayerId(activePlayerId)
    }).catch(error => {
      if (!active) return
      setStorageError(error instanceof Error ? error.message : 'Could not restore progress from local storage.')
    })
    return () => { active = false }
  }, [activePlayerId])
  useEffect(() => {
    if (loadedPlayerId !== activePlayerId) return
    localStorage.setItem(`brain-quest-progress:${activePlayerId}`, JSON.stringify(progress))
    saveProgress(progress, activePlayerId).then(() => setStorageError('')).catch(error => {
      setStorageError(error instanceof Error ? error.message : 'Local progress could not be saved.')
    })
  }, [progress, activePlayerId, loadedPlayerId])
  useEffect(() => {
    const hydrate = () => {
      try {
        const saved = localStorage.getItem(`brain-quest-progress:${activePlayerId}`)
        if (saved) setProgress(normalizeProgress(JSON.parse(saved) as PlayerProgress))
      } catch (error) {
        setStorageError(error instanceof Error ? error.message : 'Synced progress could not be loaded.')
      }
    }
    window.addEventListener('brain-quest-progress-hydrated', hydrate)
    return () => window.removeEventListener('brain-quest-progress-hydrated', hydrate)
  }, [activePlayerId])
  return <ProgressContext.Provider value={{ progress, setProgress, storageError }}>{children}</ProgressContext.Provider>
}

function useProgress() {
  const context = useContext(ProgressContext)
  if (!context) throw new Error('useProgress must be used inside ProgressProvider')
  return [context.progress, context.setProgress] as const
}

function useLearningSettings(familyId: string) {
  const [settings, setSettings] = useState(DEFAULT_LEARNING_SETTINGS)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    const reload = async () => {
      let localSettings = DEFAULT_LEARNING_SETTINGS
      try {
        localSettings = loadLearningSettings(familyId)
        if (active) setError('')
      } catch (cause) {
        if (active) setError(cause instanceof Error ? cause.message : 'Learning settings could not be loaded.')
      }
      if (active) setSettings(localSettings)
      if (!supabaseConfigured) return
      try {
        const account = await getCurrentAccountContext()
        if (!active || account.parentId !== familyId) return
        if (hasPendingLearningSettings(familyId) && (account.role === 'parent' || account.role === 'admin')) {
          await saveFamilyLearningSettings(familyId, localSettings)
          markLearningSettingsSynced(familyId)
          if (active) setError('')
          return
        }
        const remote = await getFamilyLearningSettings(familyId)
        if (!active) return
        if (remote) {
          cacheLearningSettings(familyId, remote)
          setSettings(remote)
        }
        setError('')
      } catch (cause) {
        if (active) setError(readableError(cause, 'Family learning settings could not be synced.'))
      }
    }
    void reload()
    window.addEventListener('brain-quest-learning-settings', reload)
    window.addEventListener('online', reload)
    return () => {
      active = false
      window.removeEventListener('brain-quest-learning-settings', reload)
      window.removeEventListener('online', reload)
    }
  }, [familyId])
  return { settings, error }
}

function Brand() {
  return (
    <Link className="brand" to="/" aria-label="Brain Quest home">
      <span className="brand-mark"><Brain size={22} /></span>
      <span>Brain<span>Quest</span></span>
    </Link>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  const [progress] = useProgress()
  const { activeProfile, activePlayerId, familyId, role } = usePlayer()
  const [syncState, setSyncState] = useState<SyncState>(() => supabaseConfigured
    ? { status: 'signed-out', message: 'Waiting for account sync status.' }
    : { status: 'unconfigured', message: 'Local-only mode. Changes are saved on this device.' })
  const [pendingChanges, setPendingChanges] = useState(0)
  const [lastSuccessfulSync, setLastSuccessfulSync] = useState('')
  const [lastSyncError, setLastSyncError] = useState('')
  const context = useContext(ProgressContext)
  const location = useLocation()
  const [isAdmin, setIsAdmin] = useState(false)
  const [adminAccessError, setAdminAccessError] = useState('')
  const [syncing, setSyncing] = useState(false)
  const [diagnosticError, setDiagnosticError] = useState('')
  const syncingRef = useRef(false)
  const lastLoggedSyncError = useRef('')
  const syncRef = useRef<() => Promise<void>>(async () => {})
  syncRef.current = async () => {
    if (syncingRef.current) return
    syncingRef.current = true
    setSyncing(true)
    try {
      if (supabaseConfigured && (role === 'parent' || role === 'admin') && hasPendingLearningSettings(familyId)) {
        await saveFamilyLearningSettings(familyId, loadLearningSettings(familyId))
        markLearningSettingsSynced(familyId)
      }
      const state = await syncPendingData()
      setSyncState(state)
      if (state.status === 'synced') {
        const syncedAt = new Date().toISOString()
        localStorage.setItem(`brain-quest-last-sync:${familyId}:${activePlayerId}`, syncedAt)
        localStorage.removeItem(`brain-quest-last-sync-error:${familyId}:${activePlayerId}`)
        setLastSuccessfulSync(syncedAt)
        setLastSyncError('')
      } else if (state.status === 'error') {
        localStorage.setItem(`brain-quest-last-sync-error:${familyId}:${activePlayerId}`, state.message)
        setLastSyncError(state.message)
      }
      const count = await getPendingSyncCount(familyId, activePlayerId)
      setPendingChanges(count + Number(hasPendingLearningSettings(familyId)))
    } catch (error) {
      const message = readableError(error, 'Sync status could not be refreshed.')
      setSyncState({ status: 'error', message })
      setLastSyncError(message)
      localStorage.setItem(`brain-quest-last-sync-error:${familyId}:${activePlayerId}`, message)
    } finally {
      syncingRef.current = false
      setSyncing(false)
    }
  }
  useEffect(() => {
    const key = `brain-quest-last-sync:${familyId}:${activePlayerId}`
    setLastSuccessfulSync(localStorage.getItem(key) ?? '')
    setLastSyncError(localStorage.getItem(`brain-quest-last-sync-error:${familyId}:${activePlayerId}`) ?? '')
    getPendingSyncCount(familyId, activePlayerId).then(count => {
      setPendingChanges(count + Number(hasPendingLearningSettings(familyId)))
    }).catch(error => {
      setDiagnosticError(readableError(error, 'Pending local changes could not be counted.'))
    })
  }, [familyId, activePlayerId])
  useEffect(() => {
    let active = true
    const sync = () => { void syncRef.current() }
    sync()
    window.addEventListener('online', sync)
    window.addEventListener('offline', sync)
    window.addEventListener('brain-quest-data', sync)
    window.addEventListener('brain-quest-player-changed', sync)
    const subscription = supabase?.auth.onAuthStateChange((_event, session) => {
      setIsAdmin(false)
      if (session) {
        window.setTimeout(() => {
          void isPlatformAdmin().then(value => {
            if (!active) return
            setIsAdmin(value)
            setAdminAccessError('')
          }).catch(error => {
            if (!active) return
            setAdminAccessError(error instanceof Error ? error.message : 'Admin access could not be checked.')
          })
        }, 0)
      }
      window.setTimeout(sync, 0)
    }).data.subscription
    return () => {
      active = false
      window.removeEventListener('online', sync)
      window.removeEventListener('offline', sync)
      window.removeEventListener('brain-quest-data', sync)
      window.removeEventListener('brain-quest-player-changed', sync)
      subscription?.unsubscribe()
    }
  }, [])
  useEffect(() => {
    if (role !== 'parent' && role !== 'admin' && role !== 'child') return
    const timeoutMs = idleTimeoutMs(role)
    const activityKey = SESSION_ACTIVITY_KEY
    const savedActivity = Number(localStorage.getItem(activityKey))
    if (!savedActivity) localStorage.setItem(activityKey, String(Date.now()))
    let lastWrite = 0
    let expired = false
    const activity = () => {
      const now = Date.now()
      if (now - lastWrite < 5_000) return
      lastWrite = now
      localStorage.setItem(activityKey, String(now))
    }
    const checkIdle = () => {
      if (expired) return
      const last = Number(localStorage.getItem(activityKey)) || Date.now()
      if (!hasSessionExpired(last, Date.now(), timeoutMs)) return
      expired = true
      void recordActivity('session-expired', role, APP_VERSION).catch(error => {
        setDiagnosticError(error instanceof Error ? error.message : 'The session-expiry event could not be recorded.')
      })
      void signOutParent().catch(error => {
        setDiagnosticError(error instanceof Error ? error.message : 'Automatic sign-out failed.')
      })
    }
    const onAuthChange = supabase?.auth.onAuthStateChange(event => {
      if (event === 'SIGNED_IN') localStorage.setItem(activityKey, String(Date.now()))
    }).data.subscription
    const interval = window.setInterval(checkIdle, 15_000)
    const onVisible = () => { if (document.visibilityState === 'visible') checkIdle() }
    const onStorage = (event: StorageEvent) => { if (event.key === activityKey) checkIdle() }
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'touchstart', 'scroll']
    for (const event of events) window.addEventListener(event, activity, { passive: true })
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('storage', onStorage)
    checkIdle()
    return () => {
      window.clearInterval(interval)
      onAuthChange?.unsubscribe()
      for (const event of events) window.removeEventListener(event, activity)
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('storage', onStorage)
    }
  }, [role])
  useEffect(() => {
    if (role === 'loading') return
    const activityRole = role === 'parent' || role === 'admin' || role === 'child' || role === 'local' ? role : 'system'
    const logError = () => {
      void recordActivity('app-error', activityRole, APP_VERSION).catch(error => {
        setDiagnosticError(error instanceof Error ? error.message : 'The app error could not be recorded.')
      })
    }
    window.addEventListener('error', logError)
    window.addEventListener('unhandledrejection', logError)
    return () => {
      window.removeEventListener('error', logError)
      window.removeEventListener('unhandledrejection', logError)
    }
  }, [role])
  useEffect(() => {
    if (syncState.status !== 'error' || lastLoggedSyncError.current === syncState.message) return
    lastLoggedSyncError.current = syncState.message
    const activityRole = role === 'parent' || role === 'admin' || role === 'child' || role === 'local' ? role : 'system'
    void recordActivity('sync-failed', activityRole, APP_VERSION).catch(error => {
      setDiagnosticError(error instanceof Error ? error.message : 'The sync failure could not be recorded.')
    })
  }, [syncState, role])
  const signOutCurrentAccount = async () => {
    const activityRole = role === 'parent' || role === 'admin' || role === 'child' ? role : 'system'
    try {
      await recordActivity('sign-out', activityRole, APP_VERSION)
    } catch (error) {
      setDiagnosticError(error instanceof Error ? error.message : 'The sign-out event could not be recorded.')
    }
    try {
      await signOutParent()
    } catch (error) {
      setDiagnosticError(error instanceof Error ? error.message : 'Sign-out failed.')
    }
  }
  if (location.pathname === '/login' || location.pathname === '/reset-password') {
    return <>{children}</>
  }
  return (
    <div className="app-shell">
      <header className="topbar">
        <Brand />
        <nav className="top-nav" aria-label="Main navigation">
          {role === 'parent' ? <>
            <NavLink to="/parent" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Family Overview</NavLink>
            <NavLink to="/question-banks" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Question Banks</NavLink>
          </> : role === 'admin' ? <>
            <NavLink to="/admin" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Admin</NavLink>
            <NavLink to="/parent" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Test Profiles</NavLink>
            <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Test Player</NavLink>
          </> : <>
            <NavLink to="/" end className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>Home</NavLink>
            <NavLink to="/progress" className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>My Progress</NavLink>
          </>}
        </nav>
        <div className="profile-cluster">
          <span className={`sync-indicator sync-${syncState.status}`} title={syncState.message}>{syncing ? 'Syncing' : syncState.status === 'synced' ? 'Synced' : syncState.status === 'error' ? 'Sync issue' : syncState.status === 'offline' ? 'Offline' : syncState.status === 'signed-out' ? 'Sign in to sync' : 'On this device'}</span>
          {supabaseConfigured && <button className="sync-action" onClick={() => { void syncRef.current() }} disabled={syncing || !navigator.onLine} title={syncState.message}>
            <RefreshCw size={14} /> {syncState.status === 'error' ? 'Retry sync' : 'Sync now'}
          </button>}
          {supabaseConfigured && <details className="sync-details">
            <summary aria-label="Cloud sync details" title="Cloud sync details"><RefreshCw size={14} /></summary>
            <div className="sync-details-panel">
              <strong>Cloud sync status</strong>
              <span>{pendingChanges === 0 && syncState.status === 'synced' ? 'Cloud-saved' : `${pendingChanges} pending change${pendingChanges === 1 ? '' : 's'} · device data is preserved`}</span>
              <small>Last successful sync: {lastSuccessfulSync ? new Date(lastSuccessfulSync).toLocaleString() : 'Not yet synced on this device'}</small>
              {(lastSyncError || syncState.status === 'error') && <small className="sync-error-text">Last error: {lastSyncError || syncState.message}</small>}
              <div>
                <button className="outline-btn" onClick={() => { void syncRef.current() }} disabled={syncing || !navigator.onLine}>
                  {syncState.status === 'error' ? 'Retry sync' : 'Refresh cloud status'}
                </button>
              </div>
            </div>
          </details>}
          {isAdmin && <NavLink to="/admin" className="admin-mobile-shortcut">Admin</NavLink>}
          <div className="compact-stat"><Flame size={17} /> <b>{progress.streak}</b></div>
          <div className="compact-stat"><Star size={17} fill="#f4b83f" /> <b>{progress.stars}</b></div>
          {(role === 'parent' || role === 'admin' || role === 'local') && <NavLink to="/parent" className={({ isActive }) => `avatar${isActive || location.pathname === '/question-banks' ? ' active' : ''}`} aria-label={`Open parent dashboard for ${activeProfile.name}`}>{activeProfile.name.slice(0, 1).toUpperCase()}</NavLink>}
          {supabaseConfigured && (role === 'parent' || role === 'admin' || role === 'child') && <button className="sign-out-action" onClick={() => { void signOutCurrentAccount() }}>Sign out</button>}
          <span className="app-version" title="Application version">v{APP_VERSION}</span>
        </div>
      </header>
      <main>{children}</main>
      {context?.storageError && <div className="storage-alert" role="status">Local save issue: {context.storageError}</div>}
      {adminAccessError && <div className="storage-alert" role="status">Platform-admin access check unavailable: {adminAccessError}</div>}
      {diagnosticError && <div className="storage-alert" role="status">Diagnostics: {diagnosticError}</div>}
    </div>
  )
}

function Dashboard() {
  const [progress] = useProgress()
  const { activeProfile, activePlayerId, familyId } = usePlayer()
  const { settings } = useLearningSettings(familyId)
  const navigate = useNavigate()
  const levels = levelsForSettings(settings)
  const level = getLevel(progress.lifetimeXp ?? progress.xp, levels)
  const currentLevel = levels.find(item => item.name === level)!
  const nextLevel = levels[levels.indexOf(currentLevel) + 1]
  const levelProgress = nextLevel
    ? ((progress.lifetimeXp ?? progress.xp) - currentLevel.minimumXp) / (nextLevel.minimumXp - currentLevel.minimumXp) * 100
    : 100
  const [history, setHistory] = useState<LearningAttempt[]>([])
  const [savedNodes, setSavedNodes] = useState<{ nodeId: string; status: string; completedAt?: string }[]>([])
  const [selectedWorldId, setSelectedWorldId] = useState(QUEST_WORLDS[0].id)
  const [selectedNode, setSelectedNode] = useState<(QuestNodeDefinition & { status: string }) | null>(null)
  const [appreciation, setAppreciation] = useState(() => localStorage.getItem('brain-quest-appreciation') ?? '')
  const [weeklyInterest, setWeeklyInterest] = useState(() => readWeeklyInterest(activePlayerId))

  useEffect(() => {
    setSelectedWorldId(QUEST_WORLDS[0].id)
    setSelectedNode(null)
  }, [activePlayerId])
  useEffect(() => {
    const reload = () => setWeeklyInterest(readWeeklyInterest(activePlayerId))
    reload()
    window.addEventListener('brain-quest-weekly-interest', reload)
    return () => window.removeEventListener('brain-quest-weekly-interest', reload)
  }, [activePlayerId])

  const refreshMap = () => Promise.all([getHistory(activePlayerId), listQuestProgress(activePlayerId)]).then(([attempts, nodes]) => {
    setHistory(attempts as LearningAttempt[])
    setSavedNodes(nodes)
  })
  useEffect(() => {
    const refresh = () => {
      refreshMap().catch(error => setAppreciation(`Progress could not be loaded: ${error instanceof Error ? error.message : 'storage error'}`))
    }
    refresh()
    window.addEventListener('brain-quest-history', refresh)
    window.addEventListener('brain-quest-progress-hydrated', refreshMap)
    return () => {
      window.removeEventListener('brain-quest-history', refresh)
      window.removeEventListener('brain-quest-progress-hydrated', refreshMap)
    }
  }, [activePlayerId])
  const mastery = masteryByCategory(history)
  const currentWeek = getWeekKey(new Date())
  const weeklyProgress = progress.weeklyProgressKey === currentWeek
    ? Math.min(progress.weeklyCompleted, settings.weeklyQuestionCount)
    : 0
  const currentWeeklyInterest = weeklyProgress > 0
    ? progress.weeklyInterestCategory ?? weeklyInterest
    : weeklyInterest
  const weeklyInterestLocked = weeklyProgress > 0
  const currentDay = localDateKey(new Date())
  const dailyProgress = progress.dailyProgressDate === currentDay
    ? Math.min(progress.dailyCompleted, 5)
    : 0
  const unlockedWorlds = QUEST_WORLDS.map((world, index) => ({
    ...world,
    unlocked: index === 0 || (
      mastery[QUEST_WORLDS[index - 1].category].mastered &&
      worldPathCompleted(QUEST_WORLDS[index - 1], savedNodes)
    ),
    mastered: mastery[world.category].mastered
  }))
  const selectedWorld = unlockedWorlds.find(world => world.id === selectedWorldId && world.unlocked) ?? unlockedWorlds[0]!
  const nodeStates = selectedWorld.nodes.map((node, index) => {
    const saved = savedNodes.find(item => item.nodeId === node.id)
    const previousCompleted = index === 0 || savedNodes.some(item => item.nodeId === selectedWorld.nodes[index - 1].id && ['completed', 'mastered'].includes(item.status))
    const status = !selectedWorld.unlocked ? 'locked' :
      saved?.status === 'mastered' || saved?.status === 'completed' && selectedWorld.mastered ? 'mastered' :
        saved?.status === 'completed' ? 'completed' :
          saved?.status === 'in_progress' ? 'in-progress' :
            previousCompleted ? 'available' : 'locked'
    return { ...node, status }
  })
  useEffect(() => {
    const masteryUpdates = unlockedWorlds.flatMap(world => world.mastered
      ? world.nodes.filter(node => savedNodes.some(item => item.nodeId === node.id && item.status === 'completed')).map(node => node.id)
      : [])
    if (masteryUpdates.length) {
      Promise.all(masteryUpdates.map(nodeId => saveQuestProgress(nodeId, 'mastered', activePlayerId)))
        .then(refreshMap)
        .catch(error => setAppreciation(`Mastery progress could not be saved: ${error instanceof Error ? error.message : 'storage error'}`))
    }
  }, [history, savedNodes, activePlayerId, settings])
  const continueNode = nodeStates.find(node => node.status === 'available' || node.status === 'in-progress')
  const unlockedBadges = (progress.unlockedAchievements ?? []).map(item => ACHIEVEMENTS.find(achievement => achievement.id === item.id)).filter(Boolean)

  return (
    <div className="dashboard">
      <section className="hero-card">
        <div className="hero-copy">
          <div className="eyebrow"><Sparkles size={15} /> Today's adventure</div>
          <h1>Welcome back, {activeProfile.name}!</h1>
          <p>Ready to stretch your brain? Your next quest is waiting.</p>
          <div className="hero-actions">
            <button className="primary-btn" onClick={() => startQuest(navigate, 'daily')}>
              <Zap size={18} fill="currentColor" /> Start Daily Quest
            </button>
            <div className="xp-pill"><Trophy size={17} /> {progress.lifetimeXp ?? progress.xp} XP</div>
          </div>
        </div>
        <div className="mascot" aria-label="Brain explorer mascot">
          <div className="planet planet-a" /><div className="planet planet-b" />
          <div className="rocket">🧠</div>
          <div className="rocket-trail" />
        </div>
      </section>

      <section className="progress-strip">
        <div className="level-ring">
          <div className="level-avatar">{activeProfile.name.slice(0, 1).toUpperCase()}</div>
          <div><span>Current level</span><strong>{level}</strong></div>
        </div>
        <div className="strip-divider" />
        <ChallengeProgress label="Progress to next level" value={Math.round(levelProgress)} total={100} />
        <ChallengeProgress label="Daily Quest" value={dailyProgress} total={5} />
        <ChallengeProgress label="Weekly Challenge" value={weeklyProgress} total={settings.weeklyQuestionCount} />
        <div className="streak-card"><Flame size={22} fill="#ff9b50" /><div><strong>{progress.streak} days</strong><span>Learning streak</span></div></div>
      </section>

      <section>
        <div className="section-heading">
          <div><span className="kicker">Your learning adventure</span><h2>Adventure Map</h2></div>
          <button className="text-btn" onClick={() => navigate('/progress')}>View progress <ChevronRight size={17} /></button>
        </div>
        <AdventureMap worlds={unlockedWorlds} selectedWorld={selectedWorld} selectedWorldId={selectedWorldId}
          selectWorld={setSelectedWorldId} nodes={nodeStates} selectedNode={selectedNode} selectNode={setSelectedNode}
          continueNode={continueNode} mastery={mastery[selectedWorld.category]}           onContinue={(target) => {
            const node = target ?? continueNode
            if (node) {
              startQuest(navigate, selectedWorld.category.toLowerCase(), node.id)
              if (!['completed', 'mastered'].includes(node.status)) saveQuestProgress(node.id, 'in_progress', activePlayerId).then(refreshMap)
            }
          }} />
      </section>

      <section className="challenge-row">
        <div className="challenge-card weekly">
          <div className="challenge-art">🏆</div>
          <div><span className="kicker">Weekly challenge</span><h3>{currentWeeklyInterest} Explorer</h3><p>{weeklyProgress}/{settings.weeklyQuestionCount} questions • {weeklyProgress >= settings.weeklyQuestionCount ? 'Complete!' : 'Practice what you enjoy'}</p>
            <label className="weekly-interest-select">Choose an interest
              <select value={currentWeeklyInterest} disabled={weeklyInterestLocked} onChange={event => {
                const value = event.target.value
                if (isCategory(value)) {
                  chooseWeeklyInterest(activePlayerId, value)
                  setWeeklyInterest(value)
                }
              }}>
                {(Object.keys(categoryMeta) as Category[]).map(category => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
          </div>
          <button onClick={() => startQuest(navigate, 'weekly', undefined, currentWeeklyInterest)}><ChevronRight /></button>
        </div>
        <div className="challenge-card reward">
          <div className="challenge-art">🏅</div>
          <div className="recent-achievements"><span className="kicker">Recent achievements</span><h3>{unlockedBadges[0]?.title ?? 'Your first badge awaits'}</h3><p>{unlockedBadges[0]?.description ?? 'Keep exploring to unlock a reward.'}</p></div>
          {unlockedBadges[0] && <span className="achievement-emoji">{unlockedBadges[0].icon}</span>}
        </div>
      </section>
      {appreciation && <div className="appreciation-banner"><Sparkles size={18} />{appreciation}<button aria-label="Dismiss message" onClick={() => { setAppreciation(''); localStorage.removeItem('brain-quest-appreciation') }}>×</button></div>}
    </div>
  )
}

function startQuest(navigate: ReturnType<typeof useNavigate>, mode: string, nodeId?: string, category?: Category) {
  const sessionId = crypto.randomUUID()
  sessionStorage.setItem('activeQuestSession', sessionId)
  sessionStorage.setItem('activeQuestStartedAt', new Date().toISOString())
  if (nodeId) sessionStorage.setItem('activeQuestNode', nodeId)
  else sessionStorage.removeItem('activeQuestNode')
  navigate(`/quest/${mode}${category ? `?category=${encodeURIComponent(category)}` : ''}`)
}

function ChallengeProgress({ label, value, total }: { label: string; value: number; total: number }) {
  return (
    <div className="challenge-progress">
      <div className="challenge-label"><span>{label}</span><strong>{value}/{total}</strong></div>
      <div className="progress-track"><motion.span initial={{ width: 0 }} animate={{ width: `${(value / total) * 100}%` }} /></div>
    </div>
  )
}

function getWeekKey(date: Date): string {
  const utc = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()))
  const day = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - day)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const week = Math.ceil((((utc.getTime() - yearStart.getTime()) / 86400000) + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(week).padStart(2, '0')}`
}

function publishAppreciation(message: string) {
  localStorage.setItem('brain-quest-appreciation', message)
  window.dispatchEvent(new Event('brain-quest-appreciation'))
}

function AdventureMap({
  worlds, selectedWorld, selectedWorldId, selectWorld, nodes, selectedNode, selectNode, continueNode, mastery, onContinue
}: {
  worlds: (QuestWorldDefinition & { unlocked: boolean; mastered: boolean })[]
  selectedWorld: QuestWorldDefinition & { unlocked: boolean; mastered: boolean }
  selectedWorldId: string
  selectWorld: (id: string) => void
  nodes: (QuestNodeDefinition & { status: string })[]
  selectedNode: (QuestNodeDefinition & { status: string }) | null
  selectNode: (node: (QuestNodeDefinition & { status: string }) | null) => void
  continueNode?: QuestNodeDefinition & { status: string }
  mastery: ReturnType<typeof masteryByCategory>[Category]
  onContinue: (node?: QuestNodeDefinition & { status: string }) => void
}) {
  const completedCheckpointCount = nodes.filter(node => ['completed', 'mastered'].includes(node.status)).length
  const coordinates = [[7, 71], [23, 52], [39, 69], [57, 39], [75, 55], [91, 28]]
  return (
    <div className="adventure-shell">
      <div className="world-tabs" role="tablist" aria-label="Adventure worlds">
        {worlds.map(world => (
          <button key={world.id} role="tab" aria-selected={selectedWorldId === world.id}
            className={`world-tab ${selectedWorldId === world.id ? 'selected' : ''} ${!world.unlocked ? 'locked' : ''}`}
            onClick={() => { if (world.unlocked) { selectWorld(world.id); selectNode(null) } }}
            disabled={!world.unlocked}>
            <span>{world.icon}</span><b>{world.title}</b>{!world.unlocked && <LockKeyhole size={13} />}
          </button>
        ))}
      </div>
      <div className={`adventure-map ${selectedWorld.color}`}>
        <div className="map-world-title"><span>{selectedWorld.icon}</span><div><strong>{selectedWorld.title}</strong><small>{selectedWorld.description}</small></div></div>
        <div className="map-landmark landmark-one">{selectedWorld.icon}</div>
        <div className="map-landmark landmark-two">✨</div>
        <svg className="map-path" viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
          <path d="M55 215 C120 215 130 150 230 155 S320 230 390 205 S500 110 570 115 S700 190 750 160 S860 85 940 80" />
          <path className="map-path-dashes" d="M55 215 C120 215 130 150 230 155 S320 230 390 205 S500 110 570 115 S700 190 750 160 S860 85 940 80" />
        </svg>
        {nodes.map((node, index) => (
          <button key={node.id} className={`map-node node-${node.status} ${selectedNode?.id === node.id ? 'node-selected' : ''}`}
            style={{ left: `${coordinates[index][0]}%`, top: `${coordinates[index][1]}%` }}
            onClick={() => node.status !== 'locked' && selectNode(node)}
            disabled={node.status === 'locked'} aria-label={`${node.title}: ${node.status}`}>
            <span>{node.status === 'locked' ? <LockKeyhole size={15} /> : node.status === 'completed' || node.status === 'mastered' ? '★' : node.boss ? '👑' : index + 1}</span>
            <small>{node.title}</small>
          </button>
        ))}
        <div className="map-player-marker" style={{ left: `${coordinates[nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') >= 0 ? nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') : 0][0]}%`, top: `${coordinates[nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') >= 0 ? nodes.findIndex(node => node.status === 'in-progress' || node.status === 'available') : 0][1] - 15}%` }}>🧑‍🚀</div>
      </div>
      <div className="map-footer">
        <div className="mastery-summary">
          <div className="mastery-copy"><b>{selectedWorld.mastered ? 'World skills mastered!' : 'World skill mastery'}</b><span>{mastery.attempts} attempts · {mastery.sessions} sessions · {Math.round(mastery.accuracy * 100)}% accuracy</span></div>
          <div className="mastery-track"><span style={{ width: `${Math.min(100, Math.round(mastery.accuracy * 100))}%` }} /></div>
          <small>{mastery.mastered ? 'Mastery proven across multiple sessions.' : 'Mastery needs 5 attempts, 2 sessions, 80% accuracy, and a challenging question.'} {selectedWorld.id !== QUEST_WORLDS.at(-1)?.id && `Complete all ${selectedWorld.nodes.length} checkpoints, including the boss, to unlock the next world (${completedCheckpointCount}/${selectedWorld.nodes.length}).`}</small>
        </div>
        <button className="primary-btn continue-quest" onClick={() => onContinue()} disabled={!continueNode}>
          <Zap size={17} /> {continueNode ? 'Continue Quest' : selectedWorld.mastered ? 'World mastered' : 'Complete the next quest'}
        </button>
      </div>
      {selectedNode && (
        <div className="checkpoint-detail">
          <div className="checkpoint-badge">{selectedNode.boss ? '👑' : '⭐'}</div>
          <div><span className="kicker">{selectedNode.difficulty} checkpoint · +{selectedNode.xpReward} XP</span><h3>{selectedNode.title}</h3><p>{selectedNode.description}</p></div>
          {selectedNode.status === 'locked'
            ? <button className="outline-btn" disabled>Locked</button>
            : <button className="primary-btn" onClick={() => onContinue(selectedNode)}>{selectedNode.status === 'completed' || selectedNode.status === 'mastered' ? 'Practice again' : 'Start checkpoint'} <ChevronRight size={17} /></button>}
          <button className="close-detail" onClick={() => selectNode(null)} aria-label="Close checkpoint details">×</button>
        </div>
      )}
    </div>
  )
}

function QuestionRenderer({
  question,
  value,
  onChange,
  disabled
}: {
  question: Question
  value: string | string[]
  onChange: (answer: string | string[]) => void
  disabled: boolean
}) {
  const [mazePosition, setMazePosition] = useState(question.maze?.start ?? { row: 0, column: 0 })
  const [matchingAnswers, setMatchingAnswers] = useState<string[]>([])
  const selectedOrder = Array.isArray(value) ? value : []

  const reorder = (from: number, to: number) => {
    const items = [...selectedOrder]
    if (to < 0 || to >= items.length) return
    const [item] = items.splice(from, 1)
    items.splice(to, 0, item!)
    onChange(items)
  }

  if (question.type === 'multiple-choice' || question.type === 'true-false' || question.type === 'visual-choice') {
    const expected = question.correctAnswer ?? question.answer
    return (
      <>
        {question.type === 'visual-choice' && question.asset && <img className="question-asset" src={question.asset} alt={question.text} />}
        <div className="options-grid">
          {question.options?.map(option => (
            <button
              key={option}
              className={`option-btn ${value === option ? 'selected' : ''} ${disabled && option === expected ? 'correct' : ''} ${disabled && value === option && option !== expected ? 'wrong' : ''}`}
              onClick={() => !disabled && onChange(option)}
              disabled={disabled}
            >{option}</button>
          ))}
        </div>
      </>
    )
  }

  if (question.type === 'sequence' || question.type === 'drag-drop') {
    const items = question.type === 'sequence' ? question.sequence ?? [] : question.items ?? []
    return (
      <div className="ordered-question">
        <div className="options-grid">
          {items.filter(item => !selectedOrder.includes(item)).map(item => (
            <button key={item} className="option-btn" disabled={disabled} onClick={() => onChange([...selectedOrder, item])}>{item}</button>
          ))}
        </div>
        <ol className="ordered-answer">
          {selectedOrder.map((item, index) => (
            <li key={`${item}-${index}`} draggable={!disabled && question.type === 'drag-drop'}
              onDragStart={event => event.dataTransfer.setData('text/plain', String(index))}
              onDragOver={event => event.preventDefault()}
              onDrop={event => { event.preventDefault(); reorder(Number(event.dataTransfer.getData('text/plain')), index) }}>
              <span>{item}</span>
              <button type="button" aria-label={`Move ${item} up`} disabled={disabled || index === 0} onClick={() => reorder(index, index - 1)}>Up</button>
              <button type="button" aria-label={`Move ${item} down`} disabled={disabled || index === selectedOrder.length - 1} onClick={() => reorder(index, index + 1)}>Down</button>
              <button type="button" aria-label={`Remove ${item}`} disabled={disabled} onClick={() => onChange(selectedOrder.filter((_, selectedIndex) => selectedIndex !== index))}>Remove</button>
            </li>
          ))}
        </ol>
      </div>
    )
  }

  if (question.type === 'matching') {
    const pairs = question.pairs ?? []
    const rightValues = pairs.map(pair => pair.right)
    return (
      <div className="matching-question">
        {pairs.map((pair, index) => (
          <label key={`${pair.left}-${index}`}>
            <span>{pair.left}</span>
            <select value={matchingAnswers[index] ?? ''} disabled={disabled} onChange={event => {
              const next = pairs.map((_, pairIndex) => matchingAnswers[pairIndex] ?? '')
              next[index] = event.target.value
              setMatchingAnswers(next)
              onChange(next.every(Boolean) ? next : '')
            }}>
              <option value="">Choose a match</option>
              {rightValues.map(value => <option key={value} value={value}>{value}</option>)}
            </select>
          </label>
        ))}
      </div>
    )
  }

  if (question.type === 'maze' && question.maze) {
    const { grid, start, goal } = question.maze
    const move = (rowDelta: number, columnDelta: number) => {
      const next = { row: mazePosition.row + rowDelta, column: mazePosition.column + columnDelta }
      if (next.row < 0 || next.row >= grid.length || next.column < 0 || next.column >= grid[next.row]!.length || grid[next.row]![next.column] === '#') return
      setMazePosition(next)
      onChange(next.row === goal.row && next.column === goal.column ? `${next.row},${next.column}` : '')
    }
    return (
      <div className="maze-question">
        <div className="maze-grid" role="grid" style={{ gridTemplateColumns: `repeat(${grid[0]?.length ?? 1}, 2rem)` }}>
          {grid.flatMap((row, rowIndex) => [...row].map((cell, columnIndex) => {
            const isPlayer = mazePosition.row === rowIndex && mazePosition.column === columnIndex
            const isGoal = goal.row === rowIndex && goal.column === columnIndex
            return <span role="gridcell" className={`maze-cell ${cell === '#' ? 'wall' : ''}`} key={`${rowIndex}-${columnIndex}`}>{isPlayer ? 'P' : isGoal ? 'G' : ''}</span>
          }))}
        </div>
        <div className="maze-controls" aria-label="Move through the maze">
          <button type="button" disabled={disabled} onClick={() => move(-1, 0)}>Up</button>
          <button type="button" disabled={disabled} onClick={() => move(0, -1)}>Left</button>
          <button type="button" disabled={disabled} onClick={() => move(1, 0)}>Down</button>
          <button type="button" disabled={disabled} onClick={() => move(0, 1)}>Right</button>
        </div>
        <span className="visually-hidden">Start at {start.row + 1}, {start.column + 1}</span>
      </div>
    )
  }

  return (
    <input
      className="answer-input"
      type={question.type === 'numeric' ? 'number' : 'text'}
      value={typeof value === 'string' ? value : ''}
      onChange={event => onChange(event.target.value)}
      placeholder={question.type === 'numeric' ? 'Enter a number' : 'Type your answer…'}
      disabled={disabled}
    />
  )
}

function QuestPage() {
  const { mode = 'daily' } = useParams()
  const [searchParams] = useSearchParams()
  const [progress, setProgress] = useProgress()
  const { activePlayerId, familyId } = usePlayer()
  const { settings, error: settingsError } = useLearningSettings(familyId)
  const [index, setIndex] = useState(0)
  const [answer, setAnswer] = useState<string | string[]>('')
  const [submitted, setSubmitted] = useState(false)
  const [hintVisible, setHintVisible] = useState(false)
  const [feedbackError, setFeedbackError] = useState('')
  const [questionLoadError, setQuestionLoadError] = useState('')
  const [importedBanks, setImportedBanks] = useState<QuestionBank[]>([])
  const [priorAttempts, setPriorAttempts] = useState<Attempt[]>([])
  const [banksLoaded, setBanksLoaded] = useState(false)
  const [sessionId] = useState(() => sessionStorage.getItem('activeQuestSession') ?? crypto.randomUUID())
  const [startedAt] = useState(() => sessionStorage.getItem('activeQuestStartedAt') ?? new Date().toISOString())
  const questionStartedAt = useRef(Date.now())
  const navigate = useNavigate()
  useEffect(() => {
    let active = true
    const refreshQuestionData = () => {
      Promise.all([listBanks(familyId), getHistory(activePlayerId)]).then(([banks, history]) => {
        if (!active) return
        setImportedBanks(banks)
        setPriorAttempts(history as Attempt[])
        setQuestionLoadError('')
        setBanksLoaded(true)
      }).catch(error => {
        if (!active) return
        setQuestionLoadError(error instanceof Error ? error.message : 'Local question data could not be loaded.')
        setBanksLoaded(true)
      })
    }
    refreshQuestionData()
    window.addEventListener('brain-quest-history', refreshQuestionData)
    return () => {
      active = false
      window.removeEventListener('brain-quest-history', refreshQuestionData)
    }
  }, [activePlayerId, familyId])
  useEffect(() => { sessionStorage.setItem('activeQuestSession', sessionId) }, [sessionId])

  const routeCategory = ['math', 'logic', 'visual', 'puzzle', 'memory'].includes(mode)
    ? `${mode[0].toUpperCase()}${mode.slice(1)}` as Category
    : undefined
  const requestedCategory = searchParams.get('category')
  const interestCategory = mode === 'weekly'
    ? isCategory(requestedCategory) ? requestedCategory : readWeeklyInterest(activePlayerId)
    : undefined
  const category = routeCategory ?? interestCategory
  const importedQuestions = importedBanks.flatMap(bank => bank.questions.map(question => ({ ...question, bankId: bank.bankId })))
  const pool = category ? importedQuestions.filter(q => q.category === category) : importedQuestions
  const targetDifficulty = nextDifficulty('Challenger', [], priorAttempts, settings.difficultyProgression)
  const adaptiveQuestions = selectQuestions(pool, { category, difficulty: targetDifficulty }, priorAttempts, pool.length)
  const dailyQuestions = selectQuestions(pool, {}, priorAttempts, 5)
  const weeklyQuestions = selectQuestions(pool, {}, priorAttempts, settings.weeklyQuestionCount)
  const availableCount = selectQuestions(pool, {}, priorAttempts, pool.length).length
  const questQuestions = mode === 'daily'
    ? dailyQuestions.length === 5 ? dailyQuestions : []
    : mode === 'weekly'
      ? weeklyQuestions.length === settings.weeklyQuestionCount ? weeklyQuestions : []
      : adaptiveQuestions.length ? adaptiveQuestions : selectQuestions(pool, { category }, priorAttempts, pool.length)
  const question = questQuestions[index]
  useEffect(() => { setAnswer(''); setSubmitted(false); setHintVisible(false); setFeedbackError(''); questionStartedAt.current = Date.now() }, [index, question?.id])

  if (!banksLoaded) return <div className="empty-quest"><p>Loading your available questions…</p></div>
  if (questionLoadError) {
    return (
      <div className="empty-quest">
        <span className="kicker">Question library</span>
        <h1>Your questions could not be loaded.</h1>
        <p role="alert">{questionLoadError}</p>
        <Link className="primary-btn" to="/">Return to adventure map</Link>
      </div>
    )
  }
  if (!question) {
    return (
      <div className="empty-quest">
        <span className="kicker">Ready for a new challenge?</span>
        <h1>{pool.length
          ? availableCount ? 'This challenge needs more unused questions.' : 'You have explored all the new questions for this quest.'
          : importedBanks.length ? 'There are no new questions for this world yet.' : 'No question bank is ready yet.'}</h1>
        <p>{pool.length
          ? `There ${availableCount === 1 ? 'is' : 'are'} ${availableCount} unused question${availableCount === 1 ? '' : 's'} available; this challenge needs more. Ask a parent to add questions.`
          : 'Ask a parent to import a question bank. Previously attempted questions will not be recycled in normal play.'}</p>
        <Link className="primary-btn" to="/">Return to adventure map</Link>
      </div>
    )
  }

  const submit = () => {
    if ((!answer || Array.isArray(answer) && answer.length === 0) || submitted) return
    setSubmitted(true)
    void next()
  }

  const next = async () => {
    const correct = validateAnswer(question, answer)
    const at = new Date().toISOString()
    const today = localDateKey(new Date(at))
    const currentWeekKey = getWeekKey(new Date(at))
    const attemptId = crypto.randomUUID()
    try {
      const attempt = await saveAttemptWithReward({
        id: attemptId,
        cloudEventId: attemptId,
        sessionId,
        bankId: question.bankId ?? 'brain-quest-core',
        questionId: question.id,
        questionText: question.text,
        explanation: question.explanation,
        answer,
        category: question.category,
        subcategory: question.subcategory,
        difficulty: question.difficulty,
        correct,
        elapsedSeconds: Math.max(0, Math.round((Date.now() - questionStartedAt.current) / 1000)),
        at
      }, correct ? `answer:${question.bankId ?? 'brain-quest-core'}:${question.id}` : undefined, correct ? xpForCorrectAnswer(question) : 0, activePlayerId)
      const xp = attempt.xpEarned
      if (!attempt.inserted) {
        setFeedbackError('This answer is already saved for this quest session.')
      } else {
        const allHistory = await getHistory(activePlayerId) as LearningAttempt[]
        const sessionHistory = allHistory.filter(attempt => attempt.sessionId === sessionId)
        const finishing = index === questQuestions.length - 1
        let bonusXp = 0
        const bonusSources: string[] = []
        if (finishing && mode === 'daily' && questQuestions.length === 5 && await claimReward(`daily:${today}`, PROGRESSION_CONFIG.dailyCompletionXp, activePlayerId)) {
          bonusXp += PROGRESSION_CONFIG.dailyCompletionXp
          bonusSources.push('daily-completion')
        }
        if (finishing && mode === 'weekly' && questQuestions.length === settings.weeklyQuestionCount) {
          if (await claimReward(`weekly:${currentWeekKey}`, PROGRESSION_CONFIG.weeklyCompletionXp, activePlayerId)) {
            bonusXp += PROGRESSION_CONFIG.weeklyCompletionXp
            bonusSources.push('weekly-completion')
          }
        }
        const activeNodeId = sessionStorage.getItem('activeQuestNode')
        if (finishing && activeNodeId) {
          const node = QUEST_WORLDS.flatMap(world => world.nodes).find(item => item.id === activeNodeId)
          if (node && await claimReward(`node-complete:${activeNodeId}`, node.xpReward, activePlayerId)) bonusXp += node.xpReward
          await saveQuestProgress(activeNodeId, 'completed', activePlayerId)
        }
        if (finishing && category && mode === category.toLowerCase()) {
          if (await claimReward(`category-first:${category}`, PROGRESSION_CONFIG.firstCategoryCompletionXp, activePlayerId)) {
            bonusXp += PROGRESSION_CONFIG.firstCategoryCompletionXp
            bonusSources.push('category-first')
          }
        }
        const priorProgress = progress
        const levels = levelsForSettings(settings)
        const priorLevel = getLevel(priorProgress.lifetimeXp ?? priorProgress.xp, levels)
        const completedSessions = await listSessionResults(activePlayerId)
        const allWithCompletion = finishing ? completedSessions.length + 1 : completedSessions.length
        const lastFour = allHistory.slice(-4)
        const persistedAfterMistakes = lastFour.length === 4 && lastFour.slice(0, 3).every(attempt => !attempt.correct) && lastFour[3].correct ? 1 : 0
        const newAchievements = unlockAchievements(
          { ...priorProgress, recentAnswers: allHistory.map(item => ({ questionId: item.questionId, correct: item.correct, at: item.at })) },
          allHistory,
          allWithCompletion,
          persistedAfterMistakes
        )
        for (const achievement of newAchievements) {
          if (achievement.xpBonus > 0 && await claimReward(`achievement:${achievement.id}`, achievement.xpBonus, activePlayerId)) bonusXp += achievement.xpBonus
        }
        const totalXp = xp + bonusXp
        const streakState = finishing
          ? recordCompletedLearningDay(priorProgress.streak, priorProgress.lastActivityDate, today)
          : { streak: priorProgress.streak, lastActivityDate: priorProgress.lastActivityDate }
        const categoryAttempted = {
          Math: priorProgress.categoryAttempted?.Math ?? 0,
          Logic: priorProgress.categoryAttempted?.Logic ?? 0,
          Visual: priorProgress.categoryAttempted?.Visual ?? 0,
          Puzzle: priorProgress.categoryAttempted?.Puzzle ?? 0,
          Memory: priorProgress.categoryAttempted?.Memory ?? 0
        }
        const categoryCorrect = { ...defaultProgress.categoryCorrect, ...priorProgress.categoryCorrect }
        categoryAttempted[question.category] += 1
        const nextProgress: PlayerProgress = {
          ...priorProgress,
          xp: priorProgress.xp + totalXp,
          lifetimeXp: (priorProgress.lifetimeXp ?? priorProgress.xp) + totalXp,
          seasonalXp: (priorProgress.seasonalXp ?? 0) + totalXp,
          level: getLevel((priorProgress.lifetimeXp ?? priorProgress.xp) + totalXp, levels),
          attempted: priorProgress.attempted + 1,
          correct: priorProgress.correct + (correct ? 1 : 0),
          stars: priorProgress.stars + (correct ? 1 : 0),
          streak: streakState.streak,
          lastActivityDate: streakState.lastActivityDate,
          dailyCompleted: mode === 'daily'
            ? Math.min((priorProgress.dailyProgressDate === today ? priorProgress.dailyCompleted : 0) + 1, 5)
            : priorProgress.dailyProgressDate === today ? priorProgress.dailyCompleted : 0,
          dailyProgressDate: today,
          weeklyCompleted: mode === 'weekly'
            ? Math.min((priorProgress.weeklyProgressKey === currentWeekKey ? priorProgress.weeklyCompleted : 0) + 1, settings.weeklyQuestionCount)
            : priorProgress.weeklyProgressKey === currentWeekKey ? priorProgress.weeklyCompleted : 0,
          weeklyProgressKey: currentWeekKey,
          weeklyInterestCategory: mode === 'weekly'
            ? priorProgress.weeklyProgressKey === currentWeekKey ? priorProgress.weeklyInterestCategory ?? category : category
            : priorProgress.weeklyProgressKey === currentWeekKey ? priorProgress.weeklyInterestCategory : undefined,
          categoryCorrect: { ...categoryCorrect, [question.category]: categoryCorrect[question.category] + (correct ? 1 : 0) },
          categoryAttempted,
          unlockedAchievements: [...(priorProgress.unlockedAchievements ?? []), ...newAchievements.map(item => ({ id: item.id, unlockedAt: at }))],
          recentAnswers: [{ questionId: question.id, correct, at }, ...priorProgress.recentAnswers].slice(0, 100)
        }
        setProgress(nextProgress)
        if (finishing) {
          await saveSessionResult({
            id: sessionId, questType: mode, category, startedAt, completedAt: at, localActivityDate: today,
            attempted: sessionHistory.length, correct: sessionHistory.filter(item => item.correct).length,
            xpEarned: sessionHistory.reduce((sum, item) => sum + (Number((item as LearningAttempt & { xpEarned?: number }).xpEarned) || 0), 0) + bonusXp
          }, activePlayerId)
          sessionStorage.removeItem('activeQuestSession')
          sessionStorage.removeItem('activeQuestStartedAt')
          sessionStorage.removeItem('activeQuestNode')
        }
        const previousAttempts = allHistory.slice(0, -1)
        const previousCorrect = previousAttempts.filter(item => item.correct).length
        const previousAccuracy = previousAttempts.length ? previousCorrect / previousAttempts.length : 0
        const currentAccuracy = allHistory.length ? allHistory.filter(item => item.correct).length / allHistory.length : 0
        const earnedLevel = getLevel((priorProgress.lifetimeXp ?? priorProgress.xp) + totalXp, levels)
        const baseMessage = newAchievements[0]
          ? appreciationFor('achievement', newAchievements[0].title)
          : earnedLevel !== priorLevel
            ? appreciationFor('level', earnedLevel)
            : bonusSources.includes('weekly-completion')
              ? appreciationFor('weekly')
              : bonusSources.includes('category-first')
                ? appreciationFor('first-completion', `${category} Quest`)
                : finishing && mode === 'daily' && bonusSources.includes('daily-completion')
                  ? appreciationFor('first-completion', 'Daily Brain Quest')
                  : correct && ['Master', 'Genius'].includes(question.difficulty)
                    ? appreciationFor('hard-quest')
                    : previousAttempts.length > 0 && currentAccuracy > previousAccuracy
                      ? appreciationFor('improvement')
                      : correct && allHistory.filter(item => item.correct).length === 1
                        ? appreciationFor('first-correct')
                        : ''
        const completedChallenge = finishing && (
          mode === 'daily' && questQuestions.length === 5 ||
          mode === 'weekly' && questQuestions.length === settings.weeklyQuestionCount ||
          Boolean(activeNodeId)
        )
        const rewardMessage = completedChallenge ? selectRewardMessage(settings) : undefined
        const message = [baseMessage, rewardMessage ? `Bonus brain treat: ${rewardMessage}` : ''].filter(Boolean).join(' ')
        if (message) publishAppreciation(message)
        window.dispatchEvent(new Event('brain-quest-data'))
      }
    } catch (error) {
      setFeedbackError(error instanceof Error ? error.message : 'The answer could not be saved. Please try again.')
    }
  }

  const correct = submitted && validateAnswer(question, answer)
  const questionCategory = isCategory(question.category) ? question.category : 'Other'
  const questionColor = isCategory(question.category) ? categoryMeta[question.category].color : 'blue'
  const skillLabel = typeof question.skill === 'string' && question.skill.trim()
    ? question.skill.trim()
    : typeof question.subcategory === 'string' && question.subcategory.trim()
      ? question.subcategory.trim()
      : 'General practice'

  return (
    <div className="quest-page">
      <div className="quest-toolbar">
        <button className="back-btn" onClick={() => navigate(-1)}><ArrowLeft size={18} /> Quest map</button>
        <div className="quest-progress"><span style={{ width: `${((index + (submitted ? 1 : 0)) / questQuestions.length) * 100}%` }} /></div>
        <div className="question-count"><b>{index + 1}</b> / {questQuestions.length}</div>
      </div>
      {settingsError && <p className="inline-error" role="alert">Settings could not be synced; the saved device settings are being used: {settingsError}</p>}

      <AnimatePresence mode="wait">
        <motion.article className="question-card" key={question.id} initial={{ opacity: 0, x: 30 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -30 }}>
          <div className="question-meta">
            <span className={`category-tag ${questionColor}`}>{questionCategory}</span>
            <span>{question.difficulty}</span>
            <span>{skillLabel}</span>
          </div>
          <h1>{question.text}</h1>

          <QuestionRenderer key={`${question.bankId ?? 'brain-quest-core'}:${question.id}`} question={question} value={answer} onChange={setAnswer} disabled={submitted} />

          {hintVisible && <div className="hint-box"><Lightbulb size={18} /><span>{question.hint}</span></div>}

          {submitted && (
            <motion.div className={`feedback ${correct ? 'success' : 'retry'}`} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
              <strong>{correct ? 'Fantastic thinking!' : 'Almost there — great try!'}</strong>
              <p>{question.explanation}</p>
            </motion.div>
          )}
          {feedbackError && <p className="inline-error" role="alert">{feedbackError}</p>}

          <div className="question-actions">
            {!submitted ? (
              <>
                <button className="hint-btn" onClick={() => setHintVisible(v => !v)}><Lightbulb size={17} /> Hint</button>
                <button className="primary-btn" onClick={submit} disabled={!answer || Array.isArray(answer) && answer.length === 0}>Submit answer</button>
              </>
            ) : (
              feedbackError && !feedbackError.startsWith('This answer is already saved')
                ? <button className="primary-btn" onClick={() => { setFeedbackError(''); void next() }}>Retry saving</button>
                : <button className="primary-btn" onClick={() => index === questQuestions.length - 1 ? navigate('/complete') : setIndex(i => i + 1)}>
                  {index === questQuestions.length - 1 ? 'Finish quest' : 'Next challenge'} <ChevronRight size={18} />
                </button>
            )}
          </div>
        </motion.article>
      </AnimatePresence>
    </div>
  )
}

function ProgressPage() {
  const [progress] = useProgress()
  const { activePlayerId } = usePlayer()
  const [history, setHistory] = useState<LearningAttempt[]>([])
  const [historyError, setHistoryError] = useState('')
  useEffect(() => {
    const refresh = () => {
      getHistory(activePlayerId).then(items => {
        setHistory(items as LearningAttempt[])
        setHistoryError('')
      }).catch(error => setHistoryError(error instanceof Error ? error.message : 'Learning history could not be loaded.'))
    }
    refresh()
    window.addEventListener('brain-quest-history', refresh)
    return () => window.removeEventListener('brain-quest-history', refresh)
  }, [activePlayerId])
  const summary = summarizeLearningAttempts(history)
  const accuracy = accuracyPercent(summary.accuracy)
  const skillMastery = masteryBySubcategory(history)
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setDate(date.getDate() - (6 - index))
    const key = localDateKey(date)
    return { label: date.toLocaleDateString(undefined, { weekday: 'short' }), count: history.filter(item => item.at && localDateKey(new Date(item.at)) === key).length }
  })
  const maxActivity = Math.max(1, ...days.map(day => day.count))
  return (
    <div className="inner-page">
      <div className="page-heading"><div><span className="kicker">Brain report</span><h1>My Progress</h1></div></div>
      {historyError && <p className="inline-error" role="alert">Learning history could not be loaded: {historyError}</p>}
      <div className="stat-grid">
        <div className="stat-card"><span className="stat-icon mint"><Zap /></span><div><strong>{progress.lifetimeXp ?? progress.xp}</strong><p>Lifetime XP</p></div></div>
        <div className="stat-card"><span className="stat-icon purple"><Trophy /></span><div><strong>{accuracy}%</strong><p>Accuracy · {summary.attempted} attempts</p></div></div>
        <div className="stat-card"><span className="stat-icon orange"><Flame /></span><div><strong>{progress.streak}</strong><p>Day streak</p></div></div>
        <div className="stat-card"><span className="stat-icon pink"><Star /></span><div><strong>{progress.stars}</strong><p>Stars earned</p></div></div>
      </div>
      <div className="report-grid">
        <section className="report-card">
          <h2>Category accuracy</h2>
          {(Object.keys(categoryMeta) as Category[]).map(category => (
            <div className="strength-row" key={category}>
              <span>{category}</span>
              <div className="progress-track"><motion.span initial={{ width: 0 }} animate={{ width: `${accuracyPercent(summary.categories[category].accuracy)}%` }} /></div>
              <strong>{accuracyPercent(summary.categories[category].accuracy)}% · {summary.categories[category].attempted} tries</strong>
            </div>
          ))}
        </section>
        <section className="report-card activity-card">
          <h2>Recent activity</h2>
          <div className="activity-bars">
            {days.map(day => (
              <div key={day.label}><motion.span initial={{ height: 0 }} animate={{ height: `${Math.max(6, day.count / maxActivity * 100)}%` }} /><small>{day.label}</small></div>
            ))}
          </div>
        </section>
      </div>
      <section className="report-card skill-mastery-card">
        <h2>Skill performance</h2>
        {Object.keys(skillMastery).length === 0 ? <div className="empty-state">Answer questions across multiple sessions to build mastery evidence.</div> :
          Object.entries(skillMastery).map(([skill, result]) => (
            <div className="strength-row" key={skill}>
              <span>{skill}</span><div className="progress-track"><motion.span initial={{ width: 0 }} animate={{ width: `${accuracyPercent(result.accuracy)}%` }} /></div>
              <strong>{result.mastered ? 'Mastered · ' : ''}{accuracyPercent(result.accuracy)}% · {result.attempts} tries</strong>
            </div>
          ))}
      </section>
    </div>
  )
}

function CompletePage() {
  const [progress] = useProgress()
  const { activeProfile } = usePlayer()
  const message = localStorage.getItem('brain-quest-appreciation')
  return (
    <div className="complete-page">
      <motion.div className="celebration" initial={{ scale: 0.7, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
        <div className="trophy-burst"><Trophy size={52} /></div>
        <span className="kicker">Quest complete</span>
        <h1>Brilliant work, {activeProfile.name}!</h1>
        <p>{message ?? 'You kept exploring and stretched your thinking.'}</p>
        <div className="earned-row">
          <div><Star fill="#f4b83f" /><strong>{progress.stars}</strong><span>Total stars</span></div>
          <div><Zap fill="#6c63ff" /><strong>{progress.lifetimeXp ?? progress.xp}</strong><span>Lifetime XP</span></div>
          <div><Flame fill="#ff9b50" /><strong>{progress.streak}</strong><span>Streak</span></div>
        </div>
        <Link className="primary-btn" to="/">Return to dashboard</Link>
      </motion.div>
    </div>
  )
}

function LoginPage() {
  const navigate = useNavigate()
  const { refreshProfiles, error: profileError } = usePlayer()
  const [accountType, setAccountType] = useState<'parent' | 'admin' | 'child'>('parent')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [forgotPassword, setForgotPassword] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (accountType === 'child') {
        await signInAsChild(username, pin)
      } else {
        await signInParent(email, password)
      }
      localStorage.setItem(SESSION_ACTIVITY_KEY, String(Date.now()))
      const account = await getCurrentAccountContext()
      if (account.role !== accountType) {
        await signOutParent()
        throw new Error(`This login is not a ${accountType} account. Choose the account type assigned to this login.`)
      }
      const profileLoadError = await refreshProfiles()
      if (profileLoadError) {
        throw new Error(`Authentication succeeded, but the account profile could not be loaded: ${profileLoadError}`)
      }
      try {
        await recordActivity('sign-in', account.role, APP_VERSION)
      } catch (logError) {
        setNotice(logError instanceof Error ? `Signed in. Activity log unavailable: ${logError.message}` : 'Signed in. Activity log unavailable.')
      }
      navigate(account.role === 'admin' ? '/admin' : '/', { replace: true })
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  const sendReset = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await requestParentPasswordReset(email)
      await recordActivity('password-reset', 'system', APP_VERSION)
      setNotice('If that email is registered, Supabase has sent a password reset link.')
      setForgotPassword(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password recovery could not be started.')
    } finally {
      setBusy(false)
    }
  }

  if (!supabaseConfigured) {
    return <div className="gate-page"><div className="gate-card">
      <span className="gate-icon"><Brain /></span><h1>Welcome to Brain Quest</h1>
      <p>Cloud sign-in is not configured on this build. Continue in local-only mode to open the parent dashboard.</p>
      <Link className="primary-btn" to="/parent">Continue locally</Link>
    </div></div>
  }

  return (
    <div className="gate-page">
      <form className="gate-card" onSubmit={event => { void submit(event) }}>
        <span className="gate-icon"><LockKeyhole /></span>
        <h1>{forgotPassword ? 'Reset parent password' : 'Sign in to Brain Quest'}</h1>
        {!forgotPassword && <div className="account-type-options" role="group" aria-label="Sign-in type">
          {(['parent', 'admin', 'child'] as const).map(type => <button
            key={type}
            type="button"
            className={`outline-btn${accountType === type ? ' active' : ''}`}
            onClick={() => { setAccountType(type); setError('') }}
          >{type === 'child' ? 'Child' : type === 'admin' ? 'Admin' : 'Parent'}</button>)}
        </div>}
        {forgotPassword ? <>
          <p>Enter the parent email address. A reset link will be sent if the account exists.</p>
          <input type="email" autoComplete="email" required value={email} onChange={event => setEmail(event.target.value)} placeholder="Parent email" />
          <button className="primary-btn" type="button" onClick={() => { void sendReset() }} disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
          <button className="outline-btn" type="button" onClick={() => setForgotPassword(false)}>Back to sign in</button>
        </> : accountType === 'child' ? <>
          <p>Use the username and PIN provided by your parent or admin.</p>
          <input autoComplete="username" required maxLength={24} value={username} onChange={event => setUsername(event.target.value)} placeholder="Child username" />
          <input type="password" inputMode="numeric" autoComplete="current-password" required minLength={6} maxLength={10} value={pin} onChange={event => setPin(event.target.value)} placeholder="6–10 digit PIN" />
          <button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Signing in…' : 'Sign in as child'}</button>
        </> : <>
          <p>{accountType === 'admin' ? 'Sign in with your platform-admin account.' : 'Sign in to manage your family’s learning.'}</p>
          <input type="email" autoComplete="username" required value={email} onChange={event => setEmail(event.target.value)} placeholder="Email" />
          <input type="password" autoComplete="current-password" required value={password} onChange={event => setPassword(event.target.value)} placeholder="Password" />
          <button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Signing in…' : `Sign in as ${accountType}`}</button>
          <button className="text-button" type="button" onClick={() => setForgotPassword(true)}>Forgot password?</button>
        </>}
        {notice && <p role="status" className="inline-success">{notice}</p>}
        {error && <p className="inline-error" role="alert">{error}</p>}
        {!error && profileError && <p className="inline-error" role="alert">Account setup could not be loaded: {profileError}</p>}
      </form>
    </div>
  )
}

function PasswordResetPage() {
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [hasRecoverySession, setHasRecoverySession] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    const check = () => {
      getParentSession().then(session => { if (active) setHasRecoverySession(Boolean(session)) })
        .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not verify the reset link.') })
    }
    check()
    const subscription = supabase?.auth.onAuthStateChange((_event, session) => setHasRecoverySession(Boolean(session))).data.subscription
    return () => { active = false; subscription?.unsubscribe() }
  }, [])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (password.length < 8) {
      setError('Use a password with at least 8 characters.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await updateParentPassword(password)
      setNotice('Password updated. Sign in with your new password.')
      await signOutParent()
      window.setTimeout(() => navigate('/login', { replace: true }), 1200)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Password could not be updated.')
    } finally {
      setBusy(false)
    }
  }

  return <div className="gate-page"><form className="gate-card" onSubmit={event => { void submit(event) }}>
    <span className="gate-icon"><LockKeyhole /></span><h1>Choose a new password</h1>
    {hasRecoverySession ? <>
      <input type="password" required minLength={8} autoComplete="new-password" value={password} onChange={event => setPassword(event.target.value)} placeholder="New password (8+ characters)" />
      <button className="primary-btn" type="submit" disabled={busy}>{busy ? 'Updating…' : 'Update password'}</button>
    </> : <p>Open the password-reset link from your email in this browser to continue.</p>}
    {notice && <p role="status" className="inline-success">{notice}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <Link className="outline-btn" to="/login">Back to sign in</Link>
  </form></div>
}

function LearningSettingsPanel({ familyId }: { familyId: string }) {
  const { settings, error: loadError } = useLearningSettings(familyId)
  const [draft, setDraft] = useState<LearningSettings>(settings)
  const [saveError, setSaveError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => setDraft(settings), [settings])
  const setNumber = (key: 'weeklyQuestionCount', value: number) => {
    setDraft(current => ({ ...current, [key]: value }))
  }
  const setRewardContent = (kind: 'facts' | 'jokes' | 'riddles', value: string) => {
    setDraft(current => ({
      ...current,
      rewards: {
        ...current.rewards,
        content: { ...current.rewards.content, [kind]: value.split('\n').map(item => item.trim()).filter(Boolean) }
      }
    }))
  }
  const save = async () => {
    try {
      saveLearningSettings(familyId, draft)
      if (supabaseConfigured) {
        await saveFamilyLearningSettings(familyId, draft)
        markLearningSettingsSynced(familyId)
      }
      setSaveError('')
      setNotice(supabaseConfigured
        ? 'Learning settings saved for this family and will apply on its child accounts.'
        : 'Learning settings saved on this browser for this family.')
    } catch (cause) {
      setSaveError(`Settings were kept on this browser, but cloud sync failed: ${readableError(cause, 'unknown error')}`)
    } finally {
      window.dispatchEvent(new Event('brain-quest-learning-settings'))
    }
  }
  const numericField = (label: string, value: number, key: 'weeklyQuestionCount', min: number, max: number) => (
    <label>{label}<input type="number" min={min} max={max} value={value}
      onChange={event => setNumber(key, Number(event.target.value))} /></label>
  )
  const toggleReward = (kind: 'facts' | 'jokes' | 'riddles', checked: boolean) => {
    setDraft(current => ({ ...current, rewards: { ...current.rewards, [kind]: checked } }))
  }
  return <section className="report-card learning-settings">
    <h2>Learning progression and rewards</h2>
    <p>Adjust level thresholds, weekly challenge length, adaptive difficulty, and completion treats for this family.</p>
    {loadError && <p className="inline-error" role="alert">{loadError}</p>}
    {saveError && <p className="inline-error" role="alert">{saveError}</p>}
    {notice && <p className="inline-success" role="status">{notice}</p>}
    <div className="settings-grid">
      {(['Challenger', 'Master', 'Genius'] as const).map(level => (
        <label key={level}>{level} level starts at XP
          <input type="number" min="1" max="100000" value={draft.levelThresholds[level]}
            onChange={event => setDraft(current => ({ ...current, levelThresholds: { ...current.levelThresholds, [level]: Number(event.target.value) } }))} />
        </label>
      ))}
      {numericField('Weekly challenge questions', draft.weeklyQuestionCount, 'weeklyQuestionCount', 5, 50)}
      <label>Correct answers to advance difficulty<input type="number" min="1" max="10" value={draft.difficultyProgression.correctStreakToAdvance}
        onChange={event => setDraft(current => ({ ...current, difficultyProgression: { ...current.difficultyProgression, correctStreakToAdvance: Number(event.target.value) } }))} /></label>
      <label>Recent incorrect answers to lower difficulty<input type="number" min="1" max="10" value={draft.difficultyProgression.incorrectAnswersToDecrease}
        onChange={event => setDraft(current => ({ ...current, difficultyProgression: { ...current.difficultyProgression, incorrectAnswersToDecrease: Number(event.target.value) } }))} /></label>
      <label>Recent answers reviewed for lowering<input type="number" min="1" max="10" value={draft.difficultyProgression.incorrectWindowSize}
        onChange={event => setDraft(current => ({ ...current, difficultyProgression: { ...current.difficultyProgression, incorrectWindowSize: Number(event.target.value) } }))} /></label>
    </div>
    <div className="settings-rewards">
      {(['facts', 'jokes', 'riddles'] as const).map(kind => (
        <label key={kind}>
          <span className="checkbox-setting"><input type="checkbox" checked={draft.rewards[kind]} onChange={event => toggleReward(kind, event.target.checked)} />
            Show {kind} as completion treats</span>
          <textarea rows={3} value={draft.rewards.content[kind].join('\n')} onChange={event => setRewardContent(kind, event.target.value)}
            aria-label={`${kind} reward messages`} placeholder={`One ${kind.slice(0, -1)} per line`} />
        </label>
      ))}
    </div>
    <button className="primary-btn" onClick={() => { void save() }}>Save learning settings</button>
  </section>
}

function ParentPage() {
  const [progress, setProgress] = useProgress()
  const navigate = useNavigate()
  const { profiles, activePlayerId, activeProfile, familyId, role, switchProfile, createTestProfile, refreshProfiles, error: profileError } = usePlayer()
  const { settings: learningSettings } = useLearningSettings(familyId)
  const [history, setHistory] = useState<LearningAttempt[]>([])
  const [reviewFilter, setReviewFilter] = useState<'all' | 'correct' | 'incorrect' | 'unreviewed'>('all')
  const [reviewCategory, setReviewCategory] = useState<Category | 'all'>('all')
  const [reviewDifficulty, setReviewDifficulty] = useState<Difficulty | 'all'>('all')
  const [reviewSkill, setReviewSkill] = useState('all')
  const [reviewSearch, setReviewSearch] = useState('')
  const [reviewSort, setReviewSort] = useState<'newest' | 'oldest'>('newest')
  const [reviewFrom, setReviewFrom] = useState('')
  const [reviewTo, setReviewTo] = useState('')
  const [reviewPage, setReviewPage] = useState(0)
  const [reviewPageSize, setReviewPageSize] = useState(20)
  const [familyOverview, setFamilyOverview] = useState<FamilyPlayerSummary[]>([])
  const [familyOverviewError, setFamilyOverviewError] = useState('')
  const [reviewBanks, setReviewBanks] = useState<QuestionBank[]>([])
  const [historyError, setHistoryError] = useState('')
  const [gate, setGate] = useState(false)
  const [pin, setPin] = useState('')
  const [authError, setAuthError] = useState('')
  const [platformAdmin, setPlatformAdmin] = useState<boolean | null>(supabaseConfigured ? null : false)
  const [testProfileName, setTestProfileName] = useState('Test Player')
  const [profileNotice, setProfileNotice] = useState('')
  const summary = summarizeLearningAttempts(history)
  const accuracy = accuracyPercent(summary.accuracy)
  const categoriesByAccuracy = (Object.keys(categoryMeta) as Category[]).map(category => ({
    category,
    ...summary.categories[category]
  })).sort((a, b) => b.accuracy - a.accuracy)
  const questionAttemptCounts = new Map<string, number>()
  for (const attempt of history) {
    const key = `${attempt.bankId ?? ''}:${attempt.questionId}`
    questionAttemptCounts.set(key, (questionAttemptCounts.get(key) ?? 0) + 1)
  }
  const reviewSkills = [...new Set(history.map(attempt => attempt.subcategory).filter(
    (skill): skill is string => typeof skill === 'string' && skill.trim().length > 0 && skill.toLowerCase() !== 'undefined'
  ))].sort((left, right) => left.localeCompare(right))
  const filteredReview = history.filter(attempt => {
    if (reviewFilter === 'correct' && !attempt.correct) return false
    if (reviewFilter === 'incorrect' && attempt.correct) return false
    if (reviewFilter === 'unreviewed' && attempt.reviewedAt) return false
    if (reviewCategory !== 'all' && attempt.category !== reviewCategory) return false
    if (reviewDifficulty !== 'all' && attempt.difficulty !== reviewDifficulty) return false
    if (reviewSkill !== 'all' && attempt.subcategory !== reviewSkill) return false
    const attemptDate = typeof attempt.at === 'string' ? attempt.at.slice(0, 10) : ''
    if (reviewFrom && attemptDate < reviewFrom) return false
    if (reviewTo && attemptDate > reviewTo) return false
    const search = reviewSearch.trim().toLowerCase()
    if (search && !`${attempt.questionText ?? ''} ${String(attempt.answer ?? '')} ${attempt.subcategory ?? ''}`.toLowerCase().includes(search)) return false
    return true
  })
  const sortedReview = [...filteredReview].sort((left, right) =>
    reviewSort === 'newest'
      ? String(right.at).localeCompare(String(left.at))
      : String(left.at).localeCompare(String(right.at))
  )
  const reviewPageCount = Math.max(1, Math.ceil(sortedReview.length / reviewPageSize))
  const visibleReview = sortedReview.slice(reviewPage * reviewPageSize, (reviewPage + 1) * reviewPageSize)
  const uniqueQuestionsReviewed = new Set(history.map(attempt => `${attempt.bankId ?? ''}:${attempt.questionId}`)).size

  useEffect(() => {
    if (!supabaseConfigured || role !== 'parent') {
      setFamilyOverview([])
      return
    }
    let active = true
    getFamilyOverview().then(rows => {
      if (!active) return
      setFamilyOverview(rows)
      setFamilyOverviewError('')
    }).catch(error => {
      if (active) setFamilyOverviewError(readableError(error, 'Family overview could not be loaded.'))
    })
    return () => { active = false }
  }, [role])

  useEffect(() => {
    const refreshHistory = () => {
      getHistory(activePlayerId).then(items => {
        setHistory(items as LearningAttempt[])
        setHistoryError('')
      }).catch(error => {
        setHistoryError(error instanceof Error ? error.message : 'Learning history could not be loaded.')
      })
      listBanks(familyId).then(setReviewBanks).catch(error => {
        setHistoryError(error instanceof Error ? error.message : 'Question details could not be loaded.')
      })
    }
    refreshHistory()
    window.addEventListener('brain-quest-history', refreshHistory)
    window.addEventListener('brain-quest-banks', refreshHistory)
    if (!supabase) return () => {
      window.removeEventListener('brain-quest-history', refreshHistory)
      window.removeEventListener('brain-quest-banks', refreshHistory)
    }
    supabase.auth.getSession().then(({ data, error }) => {
      if (error) setAuthError(error.message)
      else {
        setGate(Boolean(data.session))
        if (data.session) {
          isPlatformAdmin().then(value => {
            setPlatformAdmin(value)
            setAuthError('')
          }).catch(roleError => {
            setPlatformAdmin(null)
            setAuthError(roleError instanceof Error ? roleError.message : 'Account permissions could not be checked.')
          })
        } else setPlatformAdmin(false)
      }
    })
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      setGate(Boolean(session))
      if (!session) setPlatformAdmin(false)
      else {
        setPlatformAdmin(null)
        window.setTimeout(() => {
          void isPlatformAdmin().then(value => {
            setPlatformAdmin(value)
            setAuthError('')
          }).catch(roleError => {
            setPlatformAdmin(null)
            setAuthError(roleError instanceof Error ? roleError.message : 'Account permissions could not be checked.')
          })
        }, 0)
      }
      void refreshProfiles()
    })
    return () => {
      window.removeEventListener('brain-quest-history', refreshHistory)
      window.removeEventListener('brain-quest-banks', refreshHistory)
      data.subscription.unsubscribe()
    }
  }, [activePlayerId, familyId, refreshProfiles])

  const openParent = async () => {
    setAuthError('')
    if (pin.length === 4 && pin === (import.meta.env.VITE_LOCAL_PARENT_PIN || '1234')) {
      sessionStorage.setItem('brain-quest-parent-auth', 'true')
      setGate(true)
    } else {
      setAuthError('That parent PIN did not match.')
    }
  }

  const addTestProfile = async () => {
    if (platformAdmin !== true) {
      setProfileNotice('Only a platform admin can create a test profile.')
      return
    }
    try {
      await createTestProfile(testProfileName)
      setProfileNotice(`Created and selected the separate test profile "${testProfileName.trim()}".`)
      setTestProfileName('Test Player')
      navigate('/')
    } catch (error) {
      setProfileNotice(error instanceof Error ? error.message : 'The test profile could not be created.')
    }
  }

  const resetSelectedProgress = async () => {
    if (platformAdmin !== true || activeProfile.kind !== 'test') {
      setProfileNotice('Only platform admins can reset their own test-player progress.')
      return
    }
    const description = `This permanently deletes all question history, sessions, XP, streaks, achievements, and map progress for "${activeProfile.name}". It keeps this child profile and all question banks.`
    if (!window.confirm(`${description}\n\nThis cannot be undone. Continue?`)) return
    if (window.prompt(`Type RESET to confirm clearing ${activeProfile.name}'s progress.`) !== 'RESET') {
      setProfileNotice('Reset cancelled. No progress was deleted.')
      return
    }
    try {
      if (supabaseConfigured) {
        const session = await getParentSession()
        if (!session) throw new Error('Sign in before resetting cloud progress.')
      }
      await resetLocalPlayerData(activePlayerId, supabaseConfigured)
      setProgress(defaultProgress)
      setHistory([])
      if (supabaseConfigured) {
        try {
          await resetCloudPlayerProgress(activePlayerId)
          await acknowledgePlayerReset(activePlayerId)
          setProfileNotice(`Progress for "${activeProfile.name}" has been reset. Question banks were kept.`)
        } catch (error) {
          setProfileNotice(`Local progress reset. Cloud reset is queued for sync: ${error instanceof Error ? error.message : 'sync error'}`)
        }
      } else {
        setProfileNotice(`Progress for "${activeProfile.name}" has been reset. Question banks were kept.`)
      }
      window.dispatchEvent(new Event('brain-quest-history'))
      window.dispatchEvent(new Event('brain-quest-progress-hydrated'))
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setProfileNotice(error instanceof Error ? error.message : 'Progress could not be reset.')
    }
  }

  const setAttemptReviewed = async (attempt: LearningAttempt, reviewed: boolean) => {
    if (!attempt.id) {
      setHistoryError('This older answer has no local record ID and cannot be marked reviewed on this device.')
      return
    }
    try {
      await markAttemptReviewed(attempt.id, reviewed)
      const reviewedAt = reviewed ? new Date().toISOString() : undefined
      setHistory(current => current.map(item => item.id === attempt.id ? { ...item, reviewedAt } as LearningAttempt : item))
    } catch (error) {
      setHistoryError(readableError(error, 'Review status could not be saved on this device.'))
    }
  }

  if (!gate) {
    if (supabaseConfigured) return <div className="inner-page"><div className="empty-state">Opening your parent dashboard…</div></div>
    return (
      <div className="gate-page">
        <div className="gate-card">
          <span className="gate-icon"><LockKeyhole /></span>
          <h1>Parent access</h1>
          <p>Enter the four-digit parent PIN for this local-only browser.</p>
          <input type="password" inputMode="numeric" maxLength={4} value={pin} onChange={e => setPin(e.target.value)} placeholder="••••" />
          <button className="primary-btn" onClick={() => { void openParent() }}>Open dashboard</button>
          <small>Local-only starter PIN: 1234. Configure Supabase for account security.</small>
          {authError && <p className="inline-error" role="alert">{authError}</p>}
        </div>
      </div>
    )
  }

  return (
    <div className="inner-page">
      <div className="page-heading"><div><span className="kicker">Parent dashboard</span><h1>Learning overview</h1></div><div className="page-actions"><Link className="outline-btn" to="/question-banks">Question banks</Link><button className="outline-btn" onClick={() => window.print()}>Print report</button></div></div>
      {profileError && <p className="inline-error" role="alert">Player profiles: {profileError}</p>}
      {authError && <p className="inline-error" role="alert">Account permissions: {authError}</p>}
      <section className="report-card player-profile-manager">
        <div>
          <span className="kicker">{platformAdmin ? 'Admin test profiles' : 'Family profiles'}</span>
          <h2>Active profile: {activeProfile.name} {activeProfile.kind === 'test' && <small>(test profile)</small>}</h2>
          {profiles.length > 1 && <label>
            Select profile
            <select value={platformAdmin && activeProfile.kind !== 'test' ? '' : activePlayerId} onChange={event => {
              switchProfile(event.target.value)
              setProfileNotice('')
              navigate('/')
            }}>
            {platformAdmin && activeProfile.kind !== 'test' && <option value="" disabled>Select an admin-owned test profile</option>}
            {profiles.filter(profile => !platformAdmin || profile.kind === 'test').map(profile => <option key={profile.id} value={profile.id}>{profile.name}{profile.kind === 'test' ? ' (test)' : ''}</option>)}
            </select>
          </label>}
        </div>
        {platformAdmin && <div className="profile-actions">
          <label>New test profile<input value={testProfileName} onChange={event => setTestProfileName(event.target.value)} maxLength={40} /></label>
          <button className="outline-btn" onClick={() => { void addTestProfile() }}>Create test profile</button>
          {activeProfile.kind === 'test'
            ? <button className="danger-btn" onClick={() => { void resetSelectedProgress() }}>Reset test profile progress</button>
            : <p className="admin-reset-note">Reset is available only after selecting an admin-owned test profile.</p>}
        </div>}
      </section>
      {role === 'parent' && supabaseConfigured && <section className="report-card family-overview">
        <div className="section-heading">
          <div><span className="kicker">Family overview</span><h2>Children and progress</h2></div>
          <span>{familyOverview.length} profile{familyOverview.length === 1 ? '' : 's'}</span>
        </div>
        {familyOverviewError && <p className="inline-error" role="alert">{familyOverviewError}</p>}
        {!familyOverviewError && familyOverview.length === 0
          ? <div className="empty-state">No child profiles are linked to this parent account yet.</div>
          : <div className="family-profile-grid">{familyOverview.map(child => (
            <article className={`family-profile-card${child.id === activePlayerId ? ' selected' : ''}`} key={child.id}>
              <div><strong>{child.name}</strong><small>{child.kind === 'primary' ? 'Primary child profile' : 'Child profile'}</small></div>
              <dl>
                <div><dt>Questions</dt><dd>{child.attempted}</dd></div>
                <div><dt>Accuracy</dt><dd>{accuracyPercent(child.attempted ? child.correct / child.attempted : 0)}%</dd></div>
                <div><dt>Lifetime XP</dt><dd>{child.lifetimeXp}</dd></div>
                <div><dt>Streak</dt><dd>{child.streak} days</dd></div>
              </dl>
              <button className="outline-btn" onClick={() => {
                switchProfile(child.id)
                navigate('/parent')
              }}>{child.id === activePlayerId ? 'Viewing details' : 'View learning details'}</button>
            </article>
          ))}</div>}
        <p className="family-overview-note">Each profile’s history and map remain visible only to this family. Select a profile to review its answers and learning details below.</p>
      </section>}
      {profileNotice && <div className="appreciation-banner" role="status">{profileNotice}<button onClick={() => setProfileNotice('')} aria-label="Dismiss">×</button></div>}
      {historyError && <p className="inline-error" role="alert">Learning history could not be loaded: {historyError}</p>}
      <div className="stat-grid">
        <div className="stat-card"><span className="stat-icon mint"><BarChart3 /></span><div><strong>{summary.attempted}</strong><p>Questions attempted</p></div></div>
        <div className="stat-card"><span className="stat-icon purple"><Trophy /></span><div><strong>{summary.correct}</strong><p>Correct answers</p></div></div>
        <div className="stat-card"><span className="stat-icon orange"><Zap /></span><div><strong>{accuracy}%</strong><p>Accuracy</p></div></div>
        <div className="stat-card"><span className="stat-icon pink"><Gift /></span><div><strong>{progress.unlockedAchievements?.length ?? 0}</strong><p>Badges earned</p></div></div>
      </div>
      <div className="report-grid">
        <section className="report-card"><h2>Category performance</h2>{categoriesByAccuracy.map(({ category, accuracy: categoryAccuracy, attempted }) => <div className="strength-row" key={category}><span>{category}</span><div className="progress-track"><span style={{ width: `${accuracyPercent(categoryAccuracy)}%` }} /></div><strong>{accuracyPercent(categoryAccuracy)}% · {attempted} tries</strong></div>)}</section>
        <section className="report-card"><h2>Learning insights</h2><p className="recommendation"><b>Strength:</b> {categoriesByAccuracy[0]?.accuracy ? `${categoriesByAccuracy[0].category} (${Math.round(categoriesByAccuracy[0].accuracy * 100)}% accuracy)` : 'Keep exploring to collect learning evidence.'}</p><p className="recommendation"><b>Practice:</b> {categoriesByAccuracy.filter(item => (progress.categoryAttempted?.[item.category] ?? 0) > 0).at(-1)?.category ?? 'Try a new category when you are ready.'}</p></section>
      </div>
      <section className="report-card answer-review">
        <div className="section-heading">
          <div><h2>Learning history · {activeProfile.name}</h2><p>{uniqueQuestionsReviewed} unique questions · {history.length} recorded attempts</p></div>
        </div>
        {history.length === 0 ? <div className="empty-state">Completed answers will appear here for this player.</div> :
          <>
            <div className="review-filters">
              <label>Search<input type="search" value={reviewSearch} onChange={event => { setReviewSearch(event.target.value); setReviewPage(0) }} placeholder="Question, answer, skill" /></label>
              <label>Result<select value={reviewFilter} onChange={event => { setReviewFilter(event.target.value as typeof reviewFilter); setReviewPage(0) }}>
                <option value="all">All answers</option><option value="incorrect">Incorrect</option><option value="correct">Correct</option><option value="unreviewed">Not yet reviewed</option><option value="skipped" disabled>Skipped (not recorded)</option>
              </select></label>
              <label>Category<select value={reviewCategory} onChange={event => { setReviewCategory(event.target.value as Category | 'all'); setReviewPage(0) }}>
                <option value="all">All categories</option>{(Object.keys(categoryMeta) as Category[]).map(category => <option key={category} value={category}>{category}</option>)}
              </select></label>
              <label>Skill<select value={reviewSkill} onChange={event => { setReviewSkill(event.target.value); setReviewPage(0) }}>
                <option value="all">All skills</option>{reviewSkills.map(skill => <option key={skill} value={skill}>{skill}</option>)}
              </select></label>
              <label>Difficulty<select value={reviewDifficulty} onChange={event => { setReviewDifficulty(event.target.value as Difficulty | 'all'); setReviewPage(0) }}>
                <option value="all">All difficulties</option>{(['Explorer', 'Challenger', 'Master', 'Genius'] as const).map(difficulty => <option key={difficulty} value={difficulty}>{difficulty}</option>)}
              </select></label>
              <label>From<input type="date" value={reviewFrom} onChange={event => { setReviewFrom(event.target.value); setReviewPage(0) }} /></label>
              <label>To<input type="date" value={reviewTo} onChange={event => { setReviewTo(event.target.value); setReviewPage(0) }} /></label>
              <label>Sort<select value={reviewSort} onChange={event => { setReviewSort(event.target.value as typeof reviewSort); setReviewPage(0) }}>
                <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
              </select></label>
              <label>Rows<select value={reviewPageSize} onChange={event => { setReviewPageSize(Number(event.target.value)); setReviewPage(0) }}>
                {[10, 20, 50].map(size => <option key={size} value={size}>{size}</option>)}
              </select></label>
            </div>
            <p className="review-device-note">Review markers are saved on this device. Skipped questions are not recorded by the current quest flow.</p>
            {filteredReview.length === 0 ? <div className="empty-state">No attempts match these filters.</div> : visibleReview.map((attempt, index) => {
            const bank = reviewBanks.find(item => item.bankId === attempt.bankId)
            const question = bank?.questions.find(item => item.id === attempt.questionId)
            const answer = attempt.answer
            const correctAnswer = question?.correctAnswer ?? question?.answer
            const reviewable = attempt
            const attemptCount = questionAttemptCounts.get(`${attempt.bankId ?? ''}:${attempt.questionId}`) ?? 1
            return <article className="answer-review-row" key={`${attempt.sessionId}:${attempt.questionId}:${attempt.id ?? index}`}>
              <div className="answer-review-heading">
                <strong>{attempt.questionText ?? question?.text ?? `Question ${attempt.questionId}`}</strong>
                <span className={attempt.correct ? 'answer-correct' : 'answer-incorrect'}>{attempt.correct ? 'Correct' : 'Try again'}</span>
              </div>
              <p><b>Submitted:</b> {answer == null ? 'Not available for older synced attempts' : typeof answer === 'string' ? answer : JSON.stringify(answer)}</p>
              {correctAnswer !== undefined && <p><b>Correct answer:</b> {typeof correctAnswer === 'string' ? correctAnswer : JSON.stringify(correctAnswer)}</p>}
              {(attempt.explanation ?? question?.explanation) && <p><b>Explanation:</b> {attempt.explanation ?? question?.explanation}</p>}
              <small>{attempt.category} · {attempt.subcategory || 'General practice'} · {attempt.difficulty} · {new Date(attempt.at).toLocaleString()} · {attemptCount} total attempt{attemptCount === 1 ? '' : 's'} for this question</small>
              <button className="outline-btn review-mark" onClick={() => { void setAttemptReviewed(reviewable, !reviewable.reviewedAt) }}>
                {reviewable.reviewedAt ? 'Mark not reviewed' : 'Mark reviewed'}
              </button>
            </article>
            })}
            <div className="review-pagination">
              <span>{filteredReview.length ? `Showing ${reviewPage * reviewPageSize + 1}–${Math.min((reviewPage + 1) * reviewPageSize, filteredReview.length)} of ${filteredReview.length}` : 'No results'}</span>
              <div><button className="outline-btn" disabled={reviewPage === 0} onClick={() => setReviewPage(page => Math.max(0, page - 1))}>Previous</button>
                <span>Page {reviewPage + 1} of {reviewPageCount}</span>
                <button className="outline-btn" disabled={reviewPage + 1 >= reviewPageCount} onClick={() => setReviewPage(page => Math.min(reviewPageCount - 1, page + 1))}>Next</button></div>
            </div>
          </>}
      </section>
      <section className="report-card">
        <h2>Achievement catalogue</h2>
        <div className="achievement-catalogue">
          {ACHIEVEMENTS.map(achievement => {
            const unlocked = progress.unlockedAchievements?.some(item => item.id === achievement.id)
            return <article className={`catalogue-item${unlocked ? ' unlocked' : ''}`} key={achievement.id}>
              <span aria-hidden="true">{achievement.icon}</span><div><strong>{achievement.title}</strong><p>{achievement.description}</p><small>{unlocked ? 'Unlocked' : 'Keep learning'} · {achievement.xpBonus} bonus XP</small></div>
            </article>
          })}
        </div>
      </section>
      <LearningSettingsPanel familyId={familyId} />
      <section className="report-card learning-rules">
        <h2>How learning and rewards work</h2>
        <p>Correct Explorer / Challenger / Master / Genius answers award {PROGRESSION_CONFIG.xpByDifficulty.Explorer} / {PROGRESSION_CONFIG.xpByDifficulty.Challenger} / {PROGRESSION_CONFIG.xpByDifficulty.Master} / {PROGRESSION_CONFIG.xpByDifficulty.Genius} XP. Incorrect answers never subtract XP, and speed does not earn a bonus.</p>
        <p>Levels use lifetime XP: Explorer 0–{learningSettings.levelThresholds.Challenger - 1}, Challenger {learningSettings.levelThresholds.Challenger}–{learningSettings.levelThresholds.Master - 1}, Master {learningSettings.levelThresholds.Master}–{learningSettings.levelThresholds.Genius - 1}, and Genius {learningSettings.levelThresholds.Genius}+. Adaptive difficulty advances after {learningSettings.difficultyProgression.correctStreakToAdvance} consecutive correct answers and lowers after {learningSettings.difficultyProgression.incorrectAnswersToDecrease} incorrect answers within the most recent {learningSettings.difficultyProgression.incorrectWindowSize}. Mastery is server-enforced: five attempts across two sessions, at least 80% accuracy, and a Challenger-or-higher question.</p>
        <p>Daily quests contain five questions and award {PROGRESSION_CONFIG.dailyCompletionXp} bonus XP; weekly challenges contain {learningSettings.weeklyQuestionCount} interest-based questions and award {PROGRESSION_CONFIG.weeklyCompletionXp}; the first completed quest in a category gives {PROGRESSION_CONFIG.firstCategoryCompletionXp}. Rewards are recorded once and are not duplicated on refresh or retry.</p>
      </section>
    </div>
  )
}

function AdminAccountManager() {
  const [accounts, setAccounts] = useState<ManagedAccounts>({ parents: [], children: [] })
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [email, setEmail] = useState('')
  const [inviteLink, setInviteLink] = useState('')
  const [parentId, setParentId] = useState('')
  const [profileId, setProfileId] = useState('')
  const [childName, setChildName] = useState('')
  const [username, setUsername] = useState('')
  const [pin, setPin] = useState('')
  const [childEdits, setChildEdits] = useState<Record<string, { username: string; pin: string }>>({})
  const [parentAssignments, setParentAssignments] = useState<Record<string, string>>({})
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const refresh = async () => {
    setLoading(true)
    try {
      const result = await listAdminAccounts()
      setAccounts(result)
      setParentId(current => result.parents.some(parent => parent.id === current) ? current : result.parents[0]?.id ?? '')
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Account data could not be loaded.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void refresh() }, [])

  const inviteParent = async () => {
    setBusy(true)
    setError('')
    setInviteLink('')
    setNotice('')
    try {
      const result = await manageAdminAccounts({
        action: 'invite_parent',
        email,
        redirectTo: `${window.location.origin}${import.meta.env.BASE_URL}reset-password`,
      })
      if (typeof result.actionLink !== 'string') throw new Error('Supabase did not return the parent invitation link.')
      setInviteLink(result.actionLink)
      setNotice('Invitation link created. Share it with the parent using a secure channel.')
      setEmail('')
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Parent invitation failed.')
    } finally {
      setBusy(false)
    }
  }

  const createChild = async () => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await manageAdminAccounts({
        action: 'create_child',
        parentId,
        name: childName,
        username,
        pin,
        ...(profileId ? { playerId: profileId } : {}),
      })
      setNotice(profileId
        ? `A child login was linked to the existing profile "${accounts.children.find(child => child.id === profileId)?.name ?? ''}". Its progress was not changed.`
        : `Child profile "${childName.trim()}" and login were created.`)
      setChildName('')
      setUsername('')
      setPin('')
      setProfileId('')
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Child login could not be created.')
    } finally {
      setBusy(false)
    }
  }

  const updateChildCredentials = async (child: ManagedChildAccount) => {
    const edit = childEdits[child.id]
    if (!edit) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await manageAdminAccounts({ action: 'set_child_credentials', playerId: child.id, ...edit })
      setNotice(`Child login updated for ${child.name}.`)
      setChildEdits(current => ({ ...current, [child.id]: { username: edit.username, pin: '' } }))
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Child login could not be updated.')
    } finally {
      setBusy(false)
    }
  }

  const setChildActive = async (child: ManagedChildAccount, active: boolean) => {
    if (!window.confirm(`${active ? 'Enable' : 'Disable'} the child login for ${child.name}?`)) return
    setBusy(true)
    setError('')
    try {
      await manageAdminAccounts({ action: 'set_child_active', playerId: child.id, active })
      setNotice(`${child.name}'s login was ${active ? 'enabled' : 'disabled'}. Progress remains with the profile.`)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Child access could not be changed.')
    } finally {
      setBusy(false)
    }
  }

  const reassignChild = async (child: ManagedChildAccount) => {
    const nextParentId = parentAssignments[child.id]
    if (!nextParentId || nextParentId === child.parentId) return
    const nextParent = accounts.parents.find(parent => parent.id === nextParentId)
    if (!window.confirm(`Move ${child.name} and its existing learning history to ${nextParent?.email ?? 'the selected parent'}? The previous parent will lose access.`)) return
    setBusy(true)
    setError('')
    try {
      await manageAdminAccounts({ action: 'assign_child', playerId: child.id, parentId: nextParentId })
      setNotice(`${child.name}'s profile and history were assigned to the selected parent.`)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The child profile could not be reassigned.')
    } finally {
      setBusy(false)
    }
  }

  const setParentActive = async (parentId: string, active: boolean, emailAddress: string) => {
    if (!window.confirm(`${active ? 'Restore' : 'Disable'} sign-in for ${emailAddress}? Their profile and learning records will be preserved.`)) return
    setBusy(true)
    setError('')
    try {
      await manageAdminAccounts({ action: 'set_parent_active', parentId, active })
      setNotice(`${emailAddress} sign-in was ${active ? 'restored' : 'disabled'}.`)
      await refresh()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Parent access could not be changed.')
    } finally {
      setBusy(false)
    }
  }

  const availableProfiles = accounts.children.filter(child =>
    !child.hasLogin && child.parentId === parentId
  )

  return <section className="report-card admin-account-manager">
    <div className="section-heading"><div><span className="kicker">Access management</span><h2><Users size={22} /> Parent and child accounts</h2></div>
      <button className="outline-btn" onClick={() => { void refresh() }} disabled={loading}>Refresh accounts</button></div>
    <p>Create parent invitations, link child logins to existing profiles without changing their progress, manage PIN access, and configure each child’s single parent relationship.</p>
    {notice && <p className="inline-success" role="status">{notice}</p>}
    {error && <p className="inline-error" role="alert">{error}</p>}
    <div className="admin-account-invite">
      <h3><UserPlus size={18} /> Invite a parent</h3>
      <label>Parent email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="parent@example.com" /></label>
      <button className="primary-btn" onClick={() => { void inviteParent() }} disabled={busy || !email.trim()}>{busy ? 'Working…' : 'Create invitation link'}</button>
      {inviteLink && <p className="invitation-link"><a href={inviteLink} target="_blank" rel="noreferrer">Open one-time parent invitation</a><small>Share this private link directly. It is not emailed by this app.</small></p>}
    </div>
    <div className="admin-account-lists">
      <section>
        <h3>Parent sign-in access</h3>
        {loading && <p>Loading accounts…</p>}
        {accounts.parents.map(parent => <div className="account-row" key={parent.id}>
          <div><strong>{parent.email || parent.name || parent.id.slice(0, 8)}</strong><span>{parent.isAdmin ? 'Platform admin' : 'Parent'} · {parent.isActive ? 'Active' : 'Disabled'}</span></div>
          {!parent.isAdmin && <button className={parent.isActive ? 'danger-btn' : 'outline-btn'} onClick={() => { void setParentActive(parent.id, !parent.isActive, parent.email) }} disabled={busy}>{parent.isActive ? 'Disable login' : 'Enable login'}</button>}
        </div>)}
      </section>
      <section>
        <h3>Child profiles and logins</h3>
        {accounts.children.filter(child => child.hasLogin).map(child => <article className="managed-child-row" key={child.id}>
          <div className="account-row">
            <div><strong>{child.name}</strong><span>Parent: {accounts.parents.find(parent => parent.id === child.parentId)?.email ?? child.parentId.slice(0, 8)} · {child.username} · {child.loginActive ? 'Login active' : 'Login disabled'}</span></div>
            <button className={child.loginActive ? 'danger-btn' : 'outline-btn'} onClick={() => { void setChildActive(child, !child.loginActive) }} disabled={busy}>{child.loginActive ? 'Disable login' : 'Enable login'}</button>
          </div>
          <div className="child-login-edit">
            <label>Username<input value={childEdits[child.id]?.username ?? child.username ?? ''} onChange={event => setChildEdits(current => ({ ...current, [child.id]: { username: event.target.value, pin: current[child.id]?.pin ?? '' } }))} /></label>
            <label>New PIN<input type="password" inputMode="numeric" maxLength={10} placeholder="6–10 digits" value={childEdits[child.id]?.pin ?? ''} onChange={event => setChildEdits(current => ({ ...current, [child.id]: { username: current[child.id]?.username ?? child.username ?? '', pin: event.target.value } }))} /></label>
            <button className="outline-btn" onClick={() => { void updateChildCredentials(child) }} disabled={busy || !(childEdits[child.id]?.pin ?? '').length}>Update login</button>
          </div>
          <div className="child-reassignment">
            <label>Assign to parent<select value={parentAssignments[child.id] ?? child.parentId} onChange={event => setParentAssignments(current => ({ ...current, [child.id]: event.target.value }))}>
              {accounts.parents.filter(parent => !parent.isAdmin).map(parent => <option key={parent.id} value={parent.id}>{parent.email}</option>)}
            </select></label>
            <button className="outline-btn" onClick={() => { void reassignChild(child) }} disabled={busy || !parentAssignments[child.id] || parentAssignments[child.id] === child.parentId}>Change relationship</button>
          </div>
        </article>)}
        {accounts.children.filter(child => !child.hasLogin).map(child => <div className="account-row" key={child.id}>
          <div><strong>{child.name}</strong><span>Existing profile · no child login · {accounts.parents.find(parent => parent.id === child.parentId)?.email ?? child.parentId.slice(0, 8)}</span></div>
        </div>)}
      </section>
    </div>
    <div className="admin-create-child">
      <h3>Link a child login or add a child profile</h3>
      <label>Parent account<select value={parentId} onChange={event => { setParentId(event.target.value); setProfileId('') }}>
        {accounts.parents.filter(parent => !parent.isAdmin).map(parent => <option key={parent.id} value={parent.id}>{parent.email}</option>)}
      </select></label>
      <label>Existing profile (optional)<select value={profileId} onChange={event => setProfileId(event.target.value)}>
        <option value="">Create a new child profile</option>
        {availableProfiles.map(child => <option key={child.id} value={child.id}>{child.name} · preserve existing progress</option>)}
      </select></label>
      {!profileId && <label>Child display name<input value={childName} onChange={event => setChildName(event.target.value)} maxLength={40} /></label>}
      <label>Child username<input value={username} onChange={event => setUsername(event.target.value)} maxLength={24} autoComplete="off" /></label>
      <label>Child PIN<input type="password" value={pin} onChange={event => setPin(event.target.value)} inputMode="numeric" minLength={6} maxLength={10} autoComplete="new-password" /></label>
      <button className="primary-btn" onClick={() => { void createChild() }} disabled={busy || !parentId || !username.trim() || !/^\d{6,10}$/.test(pin) || (!profileId && !childName.trim())}>
        {busy ? 'Working…' : profileId ? 'Link existing profile' : 'Create child login'}
      </button>
      <small>Child PINs are stored as salted PBKDF2 hashes. Share credentials directly; they are never included in activity logs.</small>
    </div>
  </section>
}

function AdminPage() {
  const [authorized, setAuthorized] = useState<boolean | null>(null)
  const [banks, setBanks] = useState<ManagedQuestionBank[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [selectedBankIds, setSelectedBankIds] = useState<Set<string>>(new Set())
  const [preview, setPreview] = useState<QuestionBank | null>(null)
  const [fileName, setFileName] = useState('')
  const [errors, setErrors] = useState<string[]>([])
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [activity, setActivity] = useState<Awaited<ReturnType<typeof listActivityLog>>>([])

  const refresh = async () => {
    setLoading(true)
    try {
      const isAdmin = await isPlatformAdmin()
      setAuthorized(isAdmin)
      if (!isAdmin) {
        setBanks([])
        return
      }
      const rows = await listManagedQuestionBanks()
      setBanks(rows)
      const newestByOwnerAndBank = new Map<string, ManagedQuestionBank>()
      for (const row of rows) {
        const key = `${row.ownerId}:${row.bankId}`
        const current = newestByOwnerAndBank.get(key)
        if (!current || row.version > current.version) newestByOwnerAndBank.set(key, row)
      }
      const latest = [...newestByOwnerAndBank.values()]
      setSelectedId(current => latest.some(row => row.id === current) ? current : '')
    } catch (error) {
      setAuthorized(false)
      setErrors([error instanceof Error ? error.message : 'Platform content could not be loaded.'])
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void refresh()
    listActivityLog().then(setActivity).catch(error => setErrors([error instanceof Error ? error.message : 'Local diagnostics could not be loaded.']))
  }, [])

  const exportActivity = async () => {
    try {
      const entries = await listActivityLog()
      const url = URL.createObjectURL(new Blob([JSON.stringify({
        exportedAt: new Date().toISOString(),
        appVersion: APP_VERSION,
        events: entries,
      }, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `brain-quest-diagnostics-v${APP_VERSION}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch (cause) {
      setErrors([cause instanceof Error ? cause.message : 'Diagnostics could not be exported.'])
    }
  }

  const exportActivityText = async () => {
    try {
      const entries = await listActivityLog()
      const lines = [
        `Brain Quest diagnostics · v${APP_VERSION}`,
        `Exported: ${new Date().toISOString()}`,
        'Events include timestamp, role, app version, and event type only.',
        '',
        ...entries.map(entry =>
          `${new Date(entry.occurredAt).toISOString()} | ${entry.kind} | ${entry.role} | v${entry.appVersion}`
        )
      ]
      const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `brain-quest-diagnostics-v${APP_VERSION}.txt`
      link.click()
      URL.revokeObjectURL(url)
    } catch (cause) {
      setErrors([readableError(cause, 'Diagnostics could not be exported.')])
    }
  }

  const latestBanks = [...banks.reduce((map, row) => {
    const key = `${row.ownerId}:${row.bankId}`
    const current = map.get(key)
    if (!current || row.version > current.version) map.set(key, row)
    return map
  }, new Map<string, ManagedQuestionBank>()).values()].sort((left, right) => left.title.localeCompare(right.title))
  const target = latestBanks.find(bank => bank.id === selectedId)
  const selectedBanks = latestBanks.filter(bank => selectedBankIds.has(bank.id))

  const bulkSetActive = async (active: boolean) => {
    if (!selectedBanks.length) return
    const action = active ? 'reactivate' : 'archive'
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Reactivate'} ${selectedBanks.length} selected question banks?`)) return
    setBusy(true)
    setErrors([])
    setNotice('')
    let updated = 0
    const failures: string[] = []
    for (const bank of selectedBanks) {
      try {
        await setManagedQuestionBankActive(bank, active)
        updated += 1
      } catch (cause) {
        failures.push(`${bank.title}: ${cause instanceof Error ? cause.message : 'update failed'}`)
      }
    }
    await refresh()
    setSelectedBankIds(new Set())
    setNotice(`${updated} of ${selectedBanks.length} selected banks ${active ? 'reactivated' : 'archived'}.`)
    if (failures.length) setErrors(failures)
    setBusy(false)
    window.dispatchEvent(new Event('brain-quest-data'))
  }

  const upload = async (file?: File) => {
    if (!file) return
    setErrors([])
    setNotice('')
    setFileName(file.name)
    setPreview(null)
    try {
      const sourceJson = await file.text()
      let parsed: unknown
      try { parsed = JSON.parse(sourceJson) } catch { throw new Error('The file is not valid JSON.') }
      const result = validateQuestionBank(parsed)
      if (!result.valid) {
        setErrors(result.errors)
        return
      }
      setPreview({ ...result.bank!, sourceFileName: file.name, sourceJson })
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'The question bank could not be read.'])
    }
  }

  const save = async () => {
    if (!preview) return
    if (target && preview.bankId !== target.bankId) {
      setErrors(['To replace a family bank, the uploaded bank ID must match the selected bank.'])
      return
    }
    const action = target
      ? `Replace "${target.title}" for the selected family with a new version? Existing question history will be preserved.`
      : `Publish "${preview.title}" to the shared catalog so all families can use it?`
    if (!window.confirm(action)) return
    setBusy(true)
    setErrors([])
    try {
      if (target) await replaceManagedQuestionBank(target, preview)
      else await createManagedQuestionBank(preview)
      setNotice(target ? `Published a new version of "${preview.title}".` : `"${preview.title}" is now in the shared question bank catalog.`)
      setPreview(null)
      setFileName('')
      await refresh()
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'The question bank could not be saved.'])
    } finally {
      setBusy(false)
    }
  }

  const downloadBank = async (bank: ManagedQuestionBank) => {
    try {
      const json = await downloadManagedQuestionBank(bank.storagePath)
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url
      link.download = `${bank.bankId}-v${bank.version}.json`
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'The question bank could not be exported.'])
    }
  }

  const toggleBank = async (bank: ManagedQuestionBank) => {
    const action = bank.isActive ? 'archive' : 'reactivate'
    if (!window.confirm(`${action === 'archive' ? 'Archive' : 'Reactivate'} "${bank.title}"? Archiving hides it from players but preserves its history.`)) return
    setBusy(true)
    try {
      await setManagedQuestionBankActive(bank, !bank.isActive)
      setNotice(`"${bank.title}" was ${action === 'archive' ? 'archived' : 'reactivated'}.`)
      await refresh()
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setErrors([error instanceof Error ? error.message : `The bank could not be ${action}d.`])
    } finally {
      setBusy(false)
    }
  }

  if (authorized === null && loading) return <div className="inner-page"><div className="empty-state">Checking platform-admin access…</div></div>
  if (!authorized) {
    return <div className="inner-page"><div className="validation-errors"><strong>Platform-admin access required</strong>
      {errors.map((error, index) => <p key={index}>{error}</p>)}
      <Link className="outline-btn" to="/parent">Open Parent Dashboard</Link>
    </div></div>
  }

  return (
    <div className="inner-page">
      <div className="page-heading">
        <div><span className="kicker">Platform tools</span><h1><ShieldCheck size={25} /> Question Bank Administration</h1></div>
        <div className="page-actions">
          <Link className="outline-btn" to="/parent">My test profiles &amp; resets</Link>
          <button className="outline-btn" onClick={() => { void exportActivity() }}>Export diagnostics</button>
          <button className="outline-btn" onClick={() => { void refresh() }} disabled={loading}>Refresh banks</button>
        </div>
      </div>
      <p className="admin-boundary-note">Platform admins can manage question-bank content across families. Child profiles, answers, progress, and parent settings remain private. The Parent Dashboard link only manages profiles owned by this signed-in account.</p>
      {notice && <div className="appreciation-banner" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
      {errors.length > 0 && <div className="validation-errors"><strong>Action could not be completed</strong>{errors.map((error, index) => <p key={index}>{error}</p>)}</div>}
      <AdminAccountManager />
      <section className="report-card diagnostics-panel">
        <div className="section-heading"><div><span className="kicker">This device only · latest 300 events</span><h2>Activity and troubleshooting log</h2></div><div className="page-actions"><button className="outline-btn" onClick={() => { void exportActivityText() }}>Download TXT</button><button className="outline-btn" onClick={() => { void exportActivity() }}>Download JSON</button></div></div>
        <p>Logs contain timestamps, app version, role, and event type only. Passwords, PINs, answers, and question text are not recorded.</p>
        {activity.length === 0 ? <div className="empty-state">No activity has been recorded yet.</div> : activity.slice(0, 20).map(entry => <div className="account-row" key={entry.id}>
          <div><strong>{entry.kind.replaceAll('-', ' ')}</strong><span>{entry.role} · v{entry.appVersion} · {new Date(entry.occurredAt).toLocaleString()}</span></div>
        </div>)}
      </section>
      <section className="import-panel admin-import">
        <h2>Publish or update a question bank</h2>
        <label className="admin-bank-target">Target bank
          <select value={selectedId} onChange={event => setSelectedId(event.target.value)}>
            <option value="">Create a new shared bank</option>
            {latestBanks.map(bank => <option key={bank.id} value={bank.id}>
              {bank.title} · {bank.bankId} · {bank.isShared ? 'Shared' : `Family ${bank.ownerId.slice(0, 8)}`} · v{bank.version}
            </option>)}
          </select>
        </label>
        <label className="upload-zone">
          <Gift size={28} />
          <b>Upload a validated JSON bank</b>
          <span>{fileName || 'Choose a .json file'}</span>
          <input type="file" accept=".json,application/json" onChange={event => { void upload(event.target.files?.[0]) }} />
        </label>
        {preview && <div className="bank-preview">
          <div><span className="kicker">Preview</span><h2>{preview.title}</h2><p>{preview.description}</p></div>
          <div className="preview-stats"><div><strong>{preview.questions.length}</strong><span>Questions</span></div><div><strong>{new Set(preview.questions.map(question => question.category)).size}</strong><span>Categories</span></div></div>
          <p>Bank ID: <b>{preview.bankId}</b>{target && ` · New version of ${target.bankId}`}</p>
          <button className="primary-btn" onClick={() => { void save() }} disabled={busy}>{busy ? 'Saving…' : target ? 'Confirm new version' : 'Publish shared bank'}</button>
        </div>}
      </section>
      <section className="bank-list admin-bank-list">
        <div className="admin-bank-list-heading"><h2>Question banks across families</h2><span>{latestBanks.length} current bank versions</span></div>
        <div className="bulk-bank-actions">
          <label><input type="checkbox" checked={latestBanks.length > 0 && selectedBanks.length === latestBanks.length}
            onChange={event => setSelectedBankIds(event.target.checked ? new Set(latestBanks.map(bank => bank.id)) : new Set())} />
            Select all current banks</label>
          <button className="outline-btn" onClick={() => { void bulkSetActive(false) }} disabled={busy || !selectedBanks.length}>Archive selected</button>
          <button className="outline-btn" onClick={() => { void bulkSetActive(true) }} disabled={busy || !selectedBanks.length}>Reactivate selected</button>
        </div>
        {loading && <p>Refreshing banks…</p>}
        {!loading && latestBanks.length === 0 ? <div className="empty-state">No cloud question banks are available yet.</div> : latestBanks.map(bank => (
          <div className="bank-row admin-bank-row" key={bank.id}>
            <label className="bank-select"><input type="checkbox" checked={selectedBankIds.has(bank.id)} aria-label={`Select ${bank.title}`}
              onChange={event => setSelectedBankIds(current => {
                const next = new Set(current)
                if (event.target.checked) next.add(bank.id)
                else next.delete(bank.id)
                return next
              })} /></label>
            <div>
              <strong>{bank.title} <small>{bank.isShared ? 'Shared' : 'Family bank'}</small></strong>
              <span>{bank.bankId} · {bank.category} · {bank.difficulty} · v{bank.version} · owner {bank.ownerId.slice(0, 8)} · {bank.isActive ? 'Active' : 'Archived'}</span>
            </div>
            <button onClick={() => { void downloadBank(bank) }}>Export</button>
            <button onClick={() => setSelectedId(bank.id)}>Select</button>
            <button className={bank.isActive ? 'danger-btn' : 'outline-btn'} onClick={() => { void toggleBank(bank) }} disabled={busy}>{bank.isActive ? 'Archive' : 'Reactivate'}</button>
          </div>
        ))}
      </section>
    </div>
  )
}

function QuestionBankManager() {
  const [, setPlayerProgress] = useProgress()
  const { activePlayerId, familyId } = usePlayer()
  const [banks, setBanks] = useState<QuestionBank[]>([])
  const [preview, setPreview] = useState<QuestionBank | null>(null)
  const [errors, setErrors] = useState<string[]>([])
  const [fileName, setFileName] = useState('')
  const [authorized, setAuthorized] = useState(false)
  const [checkingAccess, setCheckingAccess] = useState(true)
  const [notice, setNotice] = useState('')

  const refresh = () => listBanks(familyId).then(setBanks).catch(error => {
    setErrors([error instanceof Error ? error.message : 'Could not load local banks.'])
  })
  useEffect(() => {
    void refresh()
    const reload = () => { void refresh() }
    window.addEventListener('brain-quest-banks', reload)
    return () => window.removeEventListener('brain-quest-banks', reload)
  }, [familyId])
  useEffect(() => {
    if (!supabaseConfigured) {
      setAuthorized(sessionStorage.getItem('brain-quest-parent-auth') === 'true')
      setCheckingAccess(false)
      return
    }
    getParentSession().then(session => setAuthorized(Boolean(session))).catch(error => {
      setErrors([error instanceof Error ? error.message : 'Could not verify parent access.'])
    }).finally(() => setCheckingAccess(false))
  }, [])

  const upload = async (file?: File) => {
    if (!file) return
    setFileName(file.name)
    setErrors([])
    setPreview(null)
    try {
      const text = await file.text()
      const result = validateQuestionBank(JSON.parse(text))
      if (!result.valid) setErrors(result.errors)
      else setPreview({ ...result.bank!, sourceFileName: file.name, sourceJson: text })
    } catch {
      setErrors(['The file is not valid JSON.'])
    }
  }

  const importBank = async () => {
    if (!preview) return
    if (banks.some(bank => bank.bankId === preview.bankId && bank.isShared)) {
      setErrors(['This ID belongs to an official shared bank. Choose a different bank ID; shared banks are managed by platform admins.'])
      return
    }
    if (banks.some(bank => bank.bankId === preview.bankId) && !window.confirm(`Replace the existing "${preview.title}" bank?`)) return
    try {
      await saveBank(preview, familyId)
      setPreview(null)
      setFileName('')
      await refresh()
      const sync = await syncPendingData()
      if (sync.status === 'error') setNotice(`Saved on this device. Cloud sync will retry: ${sync.message}`)
      else setNotice(sync.message)
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'The bank could not be saved locally.'])
    }
  }

  const exportBank = (bank: QuestionBank) => {
    const blob = new Blob([JSON.stringify(serializeQuestionBank(bank), null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `${bank.bankId}.json`
    link.click()
    URL.revokeObjectURL(url)
  }

  const exportBackup = async () => {
    try {
      const backup = await exportLocalBackup(familyId)
      const blob = new Blob([JSON.stringify({
        ...backup,
        learningSettings: loadLearningSettings(familyId),
        weeklyInterestCategory: readWeeklyInterest(activePlayerId)
      }, null, 2)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'brain-quest-backup.json'
      link.click()
      URL.revokeObjectURL(url)
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Backup export failed.'])
    }
  }

  const restoreBackup = async (file?: File) => {
    if (!file) return
    try {
      const parsed = JSON.parse(await file.text()) as Record<string, unknown>
      if (parsed.schemaVersion !== '1.0' || !Array.isArray(parsed.banks) || !Array.isArray(parsed.history) ||
          !Array.isArray(parsed.sessions) || !Array.isArray(parsed.questProgress) || !Array.isArray(parsed.rewards) || !Array.isArray(parsed.bankDeletions)) {
        throw new Error('Backup version or required data collections are missing.')
      }
      const restoredLearningSettings = parsed.learningSettings === undefined
        ? undefined
        : validateLearningSettings(parsed.learningSettings)
      if (parsed.weeklyInterestCategory !== undefined && !isCategory(parsed.weeklyInterestCategory)) {
        throw new Error('Backup has an invalid weekly interest category.')
      }
      const restoredBanks: QuestionBank[] = []
      for (const rawBank of parsed.banks) {
        const bank = rawBank as QuestionBank
        const raw = bank.sourceJson ? JSON.parse(bank.sourceJson) : serializeQuestionBank(bank)
        const result = validateQuestionBank(raw)
        if (!result.valid) throw new Error(`Invalid bank "${bank.title}": ${result.errors.join('; ')}`)
        restoredBanks.push({
          ...result.bank!,
          importedAt: bank.importedAt,
          sourceFileName: bank.sourceFileName,
          sourceJson: bank.sourceJson,
          cloudSynced: bank.isShared ? true : false,
          cloudVersion: bank.cloudVersion,
          isShared: bank.isShared
        })
      }
      if (!window.confirm('Restore this backup? Existing local banks and progress will be replaced.')) return
      await restoreLocalBackup({
        banks: restoredBanks,
        history: parsed.history as Record<string, unknown>[],
        sessions: parsed.sessions as Record<string, unknown>[],
        questProgress: parsed.questProgress as Record<string, unknown>[],
        progress: parsed.progress as PlayerProgress | undefined,
        rewards: parsed.rewards as Record<string, unknown>[],
        bankDeletions: parsed.bankDeletions as string[]
      }, activePlayerId, familyId)
      if (restoredLearningSettings) saveLearningSettings(familyId, restoredLearningSettings)
      if (isCategory(parsed.weeklyInterestCategory)) chooseWeeklyInterest(activePlayerId, parsed.weeklyInterestCategory)
      window.dispatchEvent(new Event('brain-quest-learning-settings'))
      setPlayerProgress(normalizeProgress(parsed.progress))
      await refresh()
      setNotice('Backup restored on this device. Cloud sync will reconcile it after sign-in.')
      window.dispatchEvent(new Event('brain-quest-data'))
    } catch (error) {
      setErrors([error instanceof Error ? error.message : 'Backup restore failed.'])
    }
  }

  const categories = preview ? [...new Set(preview.questions.map(q => q.category))] : []
  const difficultyCounts = preview ? preview.questions.reduce<Record<string, number>>((counts, q) => {
    counts[q.difficulty] = (counts[q.difficulty] ?? 0) + 1
    return counts
  }, {}) : {}

  if (checkingAccess) return <div className="inner-page"><div className="empty-state">Checking parent access…</div></div>
  if (!authorized) return <Navigate to="/parent" replace />

  return (
    <div className="inner-page">
      <div className="page-heading"><div><span className="kicker">Parent tools</span><h1>Question Bank Manager</h1></div><div className="page-actions"><button className="outline-btn" onClick={() => { void exportBackup() }}>Export backup</button><label className="outline-btn restore-label">Restore backup<input type="file" accept=".json,application/json" onChange={event => restoreBackup(event.target.files?.[0])} /></label></div></div>
      {notice && <div className="appreciation-banner" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss">×</button></div>}
      <section className="import-panel">
        <label className="upload-zone">
          <Gift size={28} />
          <b>Upload a JSON question bank</b>
          <span>{fileName || 'Choose a .json file'}</span>
          <input type="file" accept=".json,application/json" onChange={e => upload(e.target.files?.[0])} />
        </label>
        {errors.length > 0 && (
          <div className="validation-errors"><strong>Import rejected</strong>{errors.map((error, i) => <p key={i}>{error}</p>)}</div>
        )}
        {preview && (
          <div className="bank-preview">
            <div><span className="kicker">Preview</span><h2>{preview.title}</h2><p>{preview.description}</p></div>
            <div className="preview-stats">
              <div><strong>{preview.questions.length}</strong><span>Questions</span></div>
              <div><strong>{categories.join(', ')}</strong><span>Categories</span></div>
            </div>
            <div className="difficulty-preview">{Object.entries(difficultyCounts).map(([level, count]) => <span key={level}>{level}: <b>{count}</b></span>)}</div>
            {banks.some(bank => bank.bankId === preview.bankId) && <p className="replace-warning">An existing bank has this ID. Importing will replace it.</p>}
            <button className="primary-btn" onClick={() => { void importBank() }}>Confirm import</button>
          </div>
        )}
      </section>
      <section className="bank-list">
        <h2>Imported banks</h2>
        {banks.length === 0 ? <div className="empty-state">No imported banks yet.</div> : banks.map(bank => (
          <div className="bank-row" key={bank.bankId}>
            <div><strong>{bank.title} {bank.isShared && <small>Official shared bank</small>}</strong><span>{bank.questions.length} questions • {bank.category} • Imported {bank.importedAt ? new Date(bank.importedAt).toLocaleDateString() : 'recently'}</span></div>
            <button onClick={() => exportBank(bank)}>Export</button>
            {!bank.isShared && <button className="danger-btn" onClick={() => {
              if (window.confirm(`Delete "${bank.title}" from this device?`)) {
                deleteBank(bank.bankId, familyId).then(async () => {
                  await refresh()
                  const sync = await syncPendingData()
                  if (sync.status === 'error') setNotice(`Deleted locally. Cloud deletion will retry: ${sync.message}`)
                  else setNotice(sync.message)
                  window.dispatchEvent(new Event('brain-quest-data'))
                }).catch(error => setErrors([error instanceof Error ? error.message : 'Could not delete the bank.']))
              }
            }}>Delete</button>}
          </div>
        ))}
      </section>
    </div>
  )
}

function AuthenticatedRoutes({ children }: { children: React.ReactNode }) {
  const { ready, role } = usePlayer()
  const location = useLocation()
  const publicPath = location.pathname === '/login' || location.pathname === '/reset-password'
  if (supabaseConfigured && !ready) return <div className="empty-state">Checking your sign-in…</div>
  if (supabaseConfigured && (role === 'signed-out' || role === 'none')) {
    return publicPath ? <>{children}</> : <Navigate to="/login" replace />
  }
  if (publicPath && role !== 'signed-out' && role !== 'none' && role !== 'loading') {
    return location.pathname === '/reset-password' ? <>{children}</> : <Navigate to="/" replace />
  }
  if (role === 'parent' && (location.pathname === '/' || location.pathname === '/progress')) {
    return <Navigate to="/parent" replace />
  }
  if (role === 'child' && ['/parent', '/question-banks', '/admin'].includes(location.pathname)) {
    return <Navigate to="/" replace />
  }
  return <>{children}</>
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <PlayerProvider>
        <ProgressProvider>
          <Shell>
            <AuthenticatedRoutes>
              <Routes>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/reset-password" element={<PasswordResetPage />} />
                <Route path="/" element={<Dashboard />} />
                <Route path="/quest/:mode" element={<QuestPage />} />
                <Route path="/progress" element={<ProgressPage />} />
                <Route path="/parent" element={<ParentPage />} />
                <Route path="/question-banks" element={<QuestionBankManager />} />
                <Route path="/admin" element={<AdminPage />} />
                <Route path="/complete" element={<CompletePage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </AuthenticatedRoutes>
          </Shell>
        </ProgressProvider>
      </PlayerProvider>
    </MotionConfig>
  )
}
