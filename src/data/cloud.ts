import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Category, PlayerProgress, QuestionBank } from '../types'
import type { PlayerProfile } from '../types'
import { isCategory, localDateKey, summarizeLearningAttempts, type LearningAttempt } from './progression'
import { serializeQuestionBank, validateQuestionBank } from './questionBankValidation'
import { validateLearningSettings, type LearningSettings } from './learningSettings'
import { getActivePlayerId } from './playerProfiles'
import {
  acknowledgeBankDeletion, acknowledgePlayerReset, cacheCloudBank, cacheCloudHistory, cacheCloudQuestProgress, cacheCloudSession, removeCachedCloudBank,
  getHistory, getProgress, listBanks, listPendingBankDeletions, listPendingPlayerResets, listPendingRewards, listQuestProgress, listSessionResults,
  markHistorySynced, markQuestProgressSynced, markRewardSynced, markSessionSynced, repairLegacyAttemptBankIds,
  repairLegacyAttemptCloudEventIds, saveProgress, updateBankSyncStatus
} from './indexedDb'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigured = Boolean(url && anonKey)
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, anonKey!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null
const LEGACY_SAMPLE_BANK_ID = 'brain-quest-core'

export interface SyncState {
  status: 'unconfigured' | 'offline' | 'signed-out' | 'synced' | 'error'
  message: string
}

export interface ManagedQuestionBank {
  id: string
  ownerId: string
  bankId: string
  title: string
  description: string
  category: Category
  difficulty: QuestionBank['difficulty']
  version: number
  storagePath: string
  createdAt: string
  isActive: boolean
  isShared: boolean
}

export type AccountRole = 'parent' | 'admin' | 'child' | 'none' | 'signed-out' | 'local'

export interface AppAccountContext {
  role: AccountRole
  playerId?: string
  playerName?: string
  playerKind?: PlayerProfile['kind']
  parentId?: string
}

export interface ManagedParentAccount {
  id: string
  email: string
  name: string
  isActive: boolean
  isAdmin: boolean
}

export interface ManagedChildAccount {
  id: string
  parentId: string
  name: string
  kind: PlayerProfile['kind']
  username: string | null
  loginActive: boolean
  hasLogin: boolean
}

export interface ManagedAccounts {
  parents: ManagedParentAccount[]
  children: ManagedChildAccount[]
}

export interface FamilyPlayerSummary {
  id: string
  name: string
  kind: PlayerProfile['kind']
  attempted: number
  correct: number
  lifetimeXp: number
  streak: number
}

export async function getFamilyOverview(): Promise<FamilyPlayerSummary[]> {
  if (!supabase) return []
  const account = await getCurrentAccountContext()
  if (account.role !== 'parent' || !account.parentId) {
    throw new Error('Only a parent can view their family overview.')
  }
  const { data: profiles, error: profileError } = await supabase.from('player_profiles')
    .select('id,name,kind')
    .eq('parent_id', account.parentId)
    .neq('kind', 'test')
    .order('created_at', { ascending: true })
  if (profileError) throw profileError
  return Promise.all((profiles ?? []).map(async profile => {
    const [attempts, correct, progress] = await Promise.all([
      supabase!.from('question_attempts').select('id', { count: 'exact', head: true }).eq('user_id', profile.id),
      supabase!.from('question_attempts').select('id', { count: 'exact', head: true }).eq('user_id', profile.id).eq('is_correct', true),
      supabase!.from('player_progress').select('lifetime_xp,current_streak').eq('user_id', profile.id).maybeSingle()
    ])
    for (const result of [attempts, correct, progress]) if (result.error) throw result.error
    return {
      id: profile.id,
      name: profile.name,
      kind: profile.kind,
      attempted: attempts.count ?? 0,
      correct: correct.count ?? 0,
      lifetimeXp: Number(progress.data?.lifetime_xp ?? 0),
      streak: progress.data?.current_streak ?? 0
    }
  }))
}

async function pullCloudData(parentId: string, playerId: string): Promise<void> {
  if (!supabase) return
  const [bankResult, attempts, rewardResult, sessionResult, questResult, achievementResult, progressResult] = await Promise.all([
    supabase.from('question_banks').select('id,owner_id,bank_id,version,storage_path,created_at,is_active,is_shared')
      .or(`owner_id.eq.${parentId},is_shared.eq.true`).order('version', { ascending: false }),
    fetchQuestionAttempts(playerId),
    supabase.from('reward_events').select('source,xp').eq('user_id', playerId),
    supabase.from('quest_sessions').select('id,quest_type,category,started_at,completed_at,local_activity_date,questions_attempted,correct_answers,xp_earned').eq('user_id', playerId).limit(2000),
    supabase.from('player_quest_progress').select('node_id,status,completed_at').eq('user_id', playerId),
    supabase.from('player_achievements').select('achievement_id,unlocked_at').eq('user_id', playerId),
    supabase.from('player_progress').select('lifetime_xp,seasonal_xp,total_attempted,total_correct,category_stats,current_streak,last_activity_date').eq('user_id', playerId).maybeSingle()
  ])
  const errors = [bankResult.error, rewardResult.error, sessionResult.error, questResult.error, achievementResult.error, progressResult.error]
  const failure = errors.find(Boolean)
  if (failure) throw failure

  const localBanks = await listBanks(parentId)
  const latestBankRows = new Map<string, NonNullable<typeof bankResult.data>[number]>()
  const orderedBankRows = [...(bankResult.data ?? [])].sort((left, right) =>
    Number(right.owner_id === parentId) - Number(left.owner_id === parentId) || right.version - left.version
  )
  for (const row of orderedBankRows) {
    if (row.bank_id !== LEGACY_SAMPLE_BANK_ID && !latestBankRows.has(row.bank_id)) latestBankRows.set(row.bank_id, row)
  }
  const latestBanks = new Map([...latestBankRows].filter(([, row]) => row.is_active))
  for (const [bankId, row] of latestBanks) {
    if (localBanks.some(bank => bank.bankId === bankId && bank.cloudSynced && (bank.cloudVersion ?? 0) >= row.version)) continue
    const { data: file, error } = await supabase.storage.from('question-banks').download(row.storage_path)
    if (error) throw error
    const sourceJson = await file.text()
    let raw: unknown
    try { raw = JSON.parse(sourceJson) } catch { throw new Error(`Cloud question bank ${bankId} contains invalid JSON.`) }
    const validated = validateQuestionBank(raw)
    if (!validated.valid) throw new Error(`Cloud question bank ${bankId} failed validation: ${validated.errors.join('; ')}`)
    await cacheCloudBank({
      ...validated.bank!,
      sourceJson,
      sourceFileName: `${bankId}.json`,
      importedAt: row.created_at,
      isShared: row.is_shared
    }, row.version, row.is_shared ? 'shared' : parentId)
  }
  for (const bank of localBanks) {
    if (bank.cloudSynced && !latestBanks.has(bank.bankId)) await removeCachedCloudBank(bank.bankId, bank.localOwnerId ?? parentId)
  }

  const rewardXp = new Map((rewardResult.data ?? []).map(row => [row.source, row.xp]))
  for (const row of attempts) {
    await cacheCloudHistory({
      id: row.id,
      cloudEventId: row.id,
      sessionId: row.session_id,
      bankId: row.question_bank_id,
      questionId: row.question_id,
      category: isCategory(row.category) ? row.category : undefined,
      subcategory: row.subcategory,
      difficulty: row.difficulty,
      answer: row.submitted_answer,
      questionText: row.question_text ?? undefined,
      explanation: row.question_explanation ?? undefined,
      correct: row.is_correct,
      elapsedSeconds: row.elapsed_seconds,
      xpEarned: rewardXp.get(`answer:${row.question_bank_id}:${row.question_id}`) ?? 0,
      at: row.created_at,
      cloudSynced: true
    }, playerId)
  }
  for (const row of sessionResult.data ?? []) {
    await cacheCloudSession({
      id: row.id,
      questType: row.quest_type,
      category: row.category,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      localActivityDate: row.local_activity_date ?? undefined,
      attempted: row.questions_attempted,
      correct: row.correct_answers,
      xpEarned: row.xp_earned
    }, playerId)
  }
  for (const row of questResult.data ?? []) {
    await cacheCloudQuestProgress({ nodeId: row.node_id, status: row.status, completedAt: row.completed_at ?? undefined }, playerId)
  }

  const previous = await getProgress(playerId)
  const history = await getHistory(playerId) as LearningAttempt[]
  const summary = summarizeLearningAttempts(history)
  if (progressResult.data) {
    const remote = progressResult.data
    const categoryStats = remote.category_stats as Record<string, { attempted?: number; correct?: number }> | null
    const categories: Category[] = ['Math', 'Logic', 'Visual', 'Puzzle', 'Memory']
    const localCategoryCorrect = previous?.categoryCorrect ?? { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 }
    const localCategoryAttempted = previous?.categoryAttempted ?? { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 }
    const remoteDate = remote.last_activity_date ?? undefined
    const localDate = previous?.lastActivityDate
    const localIsLater = Boolean(localDate && (!remoteDate || localDate >= remoteDate))
    const merged: PlayerProgress = {
      xp: Math.max(previous?.xp ?? 0, Number(remote.lifetime_xp) || 0),
      lifetimeXp: Math.max(previous?.lifetimeXp ?? 0, Number(remote.lifetime_xp) || 0),
      seasonalXp: Math.max(previous?.seasonalXp ?? 0, Number(remote.seasonal_xp) || 0),
      level: previous?.level ?? 'Explorer',
      stars: previous?.stars ?? 0,
      streak: localDate === remoteDate
        ? Math.max(previous?.streak ?? 0, remote.current_streak ?? 0)
        : localIsLater ? previous?.streak ?? 0 : remote.current_streak ?? 0,
      lastActivityDate: localIsLater ? localDate : remoteDate,
      dailyCompleted: previous?.dailyCompleted ?? 0,
      weeklyCompleted: previous?.weeklyCompleted ?? 0,
      attempted: summary.attempted || Math.max(previous?.attempted ?? 0, Number(remote.total_attempted) || 0),
      correct: summary.attempted ? summary.correct : Math.min(
        Math.max(previous?.correct ?? 0, Number(remote.total_correct) || 0),
        Math.max(previous?.attempted ?? 0, Number(remote.total_attempted) || 0)
      ),
      categoryCorrect: Object.fromEntries(categories.map(category => [
        category,
        summary.categories[category].attempted
          ? summary.categories[category].correct
          : Math.min(
            Math.max(localCategoryCorrect[category], categoryStats?.[category]?.correct ?? 0),
            Math.max(localCategoryAttempted[category], categoryStats?.[category]?.attempted ?? 0)
          )
      ])) as PlayerProgress['categoryCorrect'],
      categoryAttempted: Object.fromEntries(categories.map(category => [
        category,
        summary.categories[category].attempted
          ? summary.categories[category].attempted
          : Math.max(localCategoryAttempted[category], categoryStats?.[category]?.attempted ?? 0)
      ])) as PlayerProgress['categoryAttempted'],
      masteredSkills: previous?.masteredSkills ?? [],
      unlockedAchievements: [
        ...(previous?.unlockedAchievements ?? []),
        ...(achievementResult.data ?? []).map(row => ({ id: row.achievement_id, unlockedAt: row.unlocked_at }))
      ].filter((item, index, all) => all.findIndex(other => other.id === item.id) === index),
      recentAnswers: previous?.recentAnswers ?? []
    }
    await saveProgress(merged, playerId)
    localStorage.setItem(`brain-quest-progress:${playerId}`, JSON.stringify(merged))
    window.dispatchEvent(new Event('brain-quest-progress-hydrated'))
  }
  window.dispatchEvent(new Event('brain-quest-banks'))
  window.dispatchEvent(new Event('brain-quest-history'))
}

async function fetchQuestionAttempts(playerId: string) {
  if (!supabase) return []
  const pageSize = 1000
  const rows: {
    id: string
    session_id: string
    question_bank_id: string
    question_id: string
    category: string
    subcategory: string
    difficulty: string
    submitted_answer: unknown
    question_text: string | null
    question_explanation: string | null
    is_correct: boolean
    elapsed_seconds: number
    created_at: string
  }[] = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase
      .from('question_attempts')
      .select('id,session_id,question_bank_id,question_id,category,subcategory,difficulty,submitted_answer,question_text,question_explanation,is_correct,elapsed_seconds,created_at')
      .eq('user_id', playerId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) return rows
  }
}

async function requirePlatformAdmin(): Promise<{ id: string }> {
  if (!supabase) throw new Error('Platform administration requires Supabase.')
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!auth.user) throw new Error('Sign in with a platform-admin account.')
  const { data, error } = await supabase.rpc('is_platform_admin')
  if (error) throw error
  if (data !== true) throw new Error('This account does not have platform-admin access.')
  return auth.user
}

export async function isPlatformAdmin(): Promise<boolean> {
  if (!supabase) return false
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!auth.user) return false
  const { data, error } = await supabase.rpc('is_platform_admin')
  if (error) throw error
  return data === true
}

export async function listManagedQuestionBanks(): Promise<ManagedQuestionBank[]> {
  await requirePlatformAdmin()
  if (!supabase) return []
  const pageSize = 1000
  const rows: {
    id: string
    owner_id: string
    bank_id: string
    title: string
    description: string
    category: Category
    difficulty: QuestionBank['difficulty']
    version: number
    storage_path: string
    created_at: string
    is_active: boolean
    is_shared: boolean
  }[] = []
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.from('question_banks')
      .select('id,owner_id,bank_id,title,description,category,difficulty,version,storage_path,created_at,is_active,is_shared')
      .order('created_at', { ascending: false })
      .range(offset, offset + pageSize - 1)
    if (error) throw error
    rows.push(...(data ?? []))
    if (!data || data.length < pageSize) break
  }
  return rows.map(row => ({
    id: row.id,
    ownerId: row.owner_id,
    bankId: row.bank_id,
    title: row.title,
    description: row.description,
    category: row.category,
    difficulty: row.difficulty,
    version: row.version,
    storagePath: row.storage_path,
    createdAt: row.created_at,
    isActive: row.is_active,
    isShared: row.is_shared
  }))
}

export async function downloadManagedQuestionBank(storagePath: string): Promise<string> {
  await requirePlatformAdmin()
  if (!supabase) throw new Error('Platform administration requires Supabase.')
  const { data, error } = await supabase.storage.from('question-banks').download(storagePath)
  if (error) throw error
  return data.text()
}

async function insertManagedBankVersion(
  ownerId: string,
  bank: QuestionBank,
  version: number,
  isShared: boolean,
  isActive = true
): Promise<string> {
  if (!supabase) throw new Error('Platform administration requires Supabase.')
  const checked = validateQuestionBank(bank.sourceJson ? JSON.parse(bank.sourceJson) : serializeQuestionBank(bank))
  if (!checked.valid) throw new Error(`Question bank validation failed: ${checked.errors.join('; ')}`)
  if (checked.bank!.bankId !== bank.bankId) throw new Error('Question bank ID does not match its uploaded JSON.')
  const storagePath = `${ownerId}/${encodeURIComponent(bank.bankId)}/${version}.json`
  const sourceJson = bank.sourceJson ?? JSON.stringify(serializeQuestionBank(bank), null, 2)
  const { error: storageError } = await supabase.storage.from('question-banks').upload(
    storagePath, new Blob([sourceJson], { type: 'application/json' }), { contentType: 'application/json', upsert: false }
  )
  if (storageError) throw storageError
  const { data: storedBank, error: bankError } = await supabase.from('question_banks').insert({
    owner_id: ownerId,
    bank_id: bank.bankId,
    title: checked.bank!.title,
    description: checked.bank!.description,
    category: checked.bank!.category,
    difficulty: checked.bank!.difficulty,
    version,
    storage_path: storagePath,
    is_shared: isShared,
    is_active: isActive
  }).select('id').single()
  if (bankError) {
    const { error: cleanupError } = await supabase.storage.from('question-banks').remove([storagePath])
    if (cleanupError) throw new Error(`${bankError.message}. Uploaded file cleanup also failed: ${cleanupError.message}`)
    throw bankError
  }
  const questionRows = checked.bank!.questions.map(question => ({
    bank_id: storedBank.id,
    question_id: question.id,
    category: question.category,
    difficulty: question.difficulty,
    skill: question.skill,
    question_type: question.type,
    question_data: question
  }))
  const { error: questionError } = await supabase.from('questions').insert(questionRows)
  if (questionError) {
    const { error: rowCleanupError } = await supabase.from('question_banks').delete().eq('id', storedBank.id)
    const { error: fileCleanupError } = await supabase.storage.from('question-banks').remove([storagePath])
    if (rowCleanupError || fileCleanupError) {
      throw new Error(`${questionError.message}. Cleanup failures: ${rowCleanupError?.message ?? ''} ${fileCleanupError?.message ?? ''}`.trim())
    }
    throw questionError
  }
  return storedBank.id
}

export async function replaceManagedQuestionBank(
  target: ManagedQuestionBank,
  bank: QuestionBank
): Promise<void> {
  await requirePlatformAdmin()
  if (!supabase) throw new Error('Platform administration requires Supabase.')
  if (bank.bankId !== target.bankId) throw new Error('The replacement bank ID must match the selected bank.')
  const { data: versions, error: lookupError } = await supabase.from('question_banks')
    .select('version')
    .eq('owner_id', target.ownerId)
    .eq('bank_id', target.bankId)
    .order('version', { ascending: false })
    .limit(1)
  if (lookupError) throw lookupError
  if (!versions?.length) throw new Error('The selected question bank no longer exists.')
  const { data: oldActiveRows, error: oldActiveError } = await supabase.from('question_banks')
    .select('id')
    .eq('owner_id', target.ownerId)
    .eq('bank_id', target.bankId)
    .eq('is_active', true)
  if (oldActiveError) throw oldActiveError
  const version = versions[0].version + 1
  const checked = validateQuestionBank(bank.sourceJson ? JSON.parse(bank.sourceJson) : serializeQuestionBank(bank))
  if (!checked.valid) throw new Error(`Question bank validation failed: ${checked.errors.join('; ')}`)
  if (checked.bank!.bankId !== target.bankId) throw new Error('Replacement JSON must use the selected bank ID.')
  const storedBankId = await insertManagedBankVersion(target.ownerId, bank, version, target.isShared, !target.isShared)
  const { error: deactivateError } = await supabase.from('question_banks').update({
    is_active: false,
    deactivated_at: new Date().toISOString()
  })
    .neq('id', storedBankId)
    .eq('owner_id', target.ownerId)
    .eq('bank_id', target.bankId)
  if (deactivateError) throw deactivateError
  if (target.isShared) {
    const { error: activateError } = await supabase.from('question_banks').update({ is_active: true }).eq('id', storedBankId)
    if (activateError) {
      if (oldActiveRows?.length) {
        const { error: restoreError } = await supabase.from('question_banks').update({
          is_active: true,
          deactivated_at: null
        }).in('id', oldActiveRows.map(row => row.id))
        if (restoreError) throw new Error(`${activateError.message}. Previous shared bank restore also failed: ${restoreError.message}`)
      }
      throw activateError
    }
  }
}

export async function createManagedQuestionBank(bank: QuestionBank): Promise<void> {
  const admin = await requirePlatformAdmin()
  if (!supabase) throw new Error('Platform administration requires Supabase.')
  const { data: shared, error: sharedError } = await supabase.from('question_banks').select('id')
    .eq('bank_id', bank.bankId).eq('is_shared', true).eq('is_active', true).limit(1)
  if (sharedError) throw sharedError
  if (shared?.length) throw new Error('That ID is already used by an active shared bank. Select it to replace the existing version.')
  const { data: versions, error } = await supabase.from('question_banks').select('version')
    .eq('owner_id', admin.id).eq('bank_id', bank.bankId).order('version', { ascending: false }).limit(1)
  if (error) throw error
  const version = (versions?.[0]?.version ?? 0) + 1
  await insertManagedBankVersion(admin.id, bank, version, true)
}

export async function setManagedQuestionBankActive(
  target: ManagedQuestionBank,
  active: boolean
): Promise<void> {
  await requirePlatformAdmin()
  if (!supabase) throw new Error('Platform administration requires Supabase.')
  const { data: rows, error: lookupError } = await supabase.from('question_banks')
    .select('id')
    .eq('owner_id', target.ownerId)
    .eq('bank_id', target.bankId)
    .order('version', { ascending: false })
  if (lookupError) throw lookupError
  if (!rows?.length) throw new Error('The selected question bank no longer exists.')
  const { error: deactivateError } = await supabase.from('question_banks').update({
    is_active: false,
    deactivated_at: new Date().toISOString()
  })
    .eq('owner_id', target.ownerId)
    .eq('bank_id', target.bankId)
  if (deactivateError) throw deactivateError
  if (active) {
    const { error: activateError } = await supabase.from('question_banks').update({
      is_active: true,
      deactivated_at: null
    }).eq('id', rows[0].id)
    if (activateError) throw activateError
  }
}

async function uploadBank(bank: QuestionBank): Promise<void> {
  if (!supabase) return
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) throw new Error('Sign in as a parent before syncing question banks.')
  const { data: versions, error: lookupError } = await supabase
    .from('question_banks').select('version').eq('owner_id', auth.user.id).eq('bank_id', bank.bankId).order('version', { ascending: false }).limit(1)
  if (lookupError) throw lookupError
  const version = (versions?.[0]?.version ?? 0) + 1
  const storagePath = `${auth.user.id}/${encodeURIComponent(bank.bankId)}/${version}.json`
  const fileContent = bank.sourceJson ?? JSON.stringify(serializeQuestionBank(bank), null, 2)
  const { error: storageError } = await supabase.storage.from('question-banks').upload(
    storagePath, new Blob([fileContent], { type: 'application/json' }), { contentType: 'application/json', upsert: false }
  )
  if (storageError) throw storageError
  const { data: storedBank, error: bankError } = await supabase.from('question_banks').insert({
    owner_id: auth.user.id,
    bank_id: bank.bankId,
    title: bank.title,
    description: bank.description,
    category: bank.category,
    difficulty: bank.difficulty,
    version,
    storage_path: storagePath,
    is_shared: false
  }).select('id').single()
  if (bankError) {
    const { error: cleanupError } = await supabase.storage.from('question-banks').remove([storagePath])
    if (cleanupError) throw new Error(`${bankError.message}. Uploaded file cleanup also failed: ${cleanupError.message}`)
    throw bankError
  }
  const rows = bank.questions.map(question => ({
    bank_id: storedBank.id,
    question_id: question.id,
    category: question.category,
    difficulty: question.difficulty,
    skill: question.skill,
    question_type: question.type,
    question_data: question
  }))
  const { error: questionError } = await supabase.from('questions').insert(rows)
  if (questionError) {
    const { error: rowCleanupError } = await supabase.from('question_banks').delete().eq('id', storedBank.id)
    const { error: fileCleanupError } = await supabase.storage.from('question-banks').remove([storagePath])
    if (rowCleanupError || fileCleanupError) {
      throw new Error(`${questionError.message}. Cleanup failures: ${rowCleanupError?.message ?? ''} ${fileCleanupError?.message ?? ''}`.trim())
    }
    throw questionError
  }
}

async function deleteBankFromCloud(bankId: string): Promise<void> {
  if (!supabase) return
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) throw new Error('Sign in as a parent before syncing bank deletions.')
  const { data: rows, error: lookupError } = await supabase
    .from('question_banks').select('id,storage_path').eq('owner_id', auth.user.id).eq('bank_id', bankId)
  if (lookupError) throw lookupError
  if (!rows?.length) return
  const { error: storageError } = await supabase.storage.from('question-banks').remove(rows.map(row => row.storage_path))
  if (storageError) throw storageError
  const { error: deleteError } = await supabase.from('question_banks').delete().eq('owner_id', auth.user.id).eq('bank_id', bankId)
  if (deleteError) throw deleteError
}

export async function syncPendingData(): Promise<SyncState> {
  if (!supabase) return { status: 'unconfigured', message: 'Cloud sync not configured. Data is saved on this device.' }
  if (!navigator.onLine) return { status: 'offline', message: 'Offline. Local progress is safe and will sync when connected.' }
  try {
    const { data: auth, error: authError } = await supabase.auth.getSession()
    if (authError) throw authError
    if (!auth.session) return { status: 'signed-out', message: 'Sign in as a parent to sync private family data.' }
    const account = await getCurrentAccountContext()
    if (account.role !== 'parent' && account.role !== 'admin' && account.role !== 'child') {
      return { status: 'signed-out', message: 'Sign in with an active Brain Quest account to sync.' }
    }
    const parentId = account.role === 'child' ? account.parentId : auth.session.user.id
    const playerId = account.role === 'child' ? account.playerId : getActivePlayerId()
    if (!parentId || !playerId) throw new Error('The signed-in account has no linked player profile.')
    let playerQuery = supabase.from('player_profiles').select('id').eq('id', playerId)
    if (account.role !== 'child') playerQuery = playerQuery.eq('parent_id', parentId)
    const { data: player, error: playerError } = await playerQuery.maybeSingle()
    if (playerError) throw playerError
    if (!player) throw new Error('The selected child profile is not available to this account.')

    if (account.role === 'admin' && (await listPendingPlayerResets()).includes(playerId)) {
      await resetCloudPlayerProgress(playerId)
      await acknowledgePlayerReset(playerId)
    }
    if (account.role !== 'child') {
      await repairLegacyAttemptBankIds(playerId, parentId)
      for (const bankId of await listPendingBankDeletions(parentId)) {
        await deleteBankFromCloud(bankId)
        await acknowledgeBankDeletion(bankId, parentId)
      }
      const pendingBanks = (await listBanks(parentId)).filter(bank => bank.localOwnerId === parentId && !bank.cloudSynced)
      for (const bank of pendingBanks) {
        await uploadBank(bank)
        await updateBankSyncStatus(bank.bankId, true, parentId)
      }
    }
    await repairLegacyAttemptCloudEventIds(playerId)
    const history = (await getHistory(playerId) as Record<string, unknown>[])
      .sort((left, right) => String(left.at ?? '').localeCompare(String(right.at ?? '')))
    for (const entry of history) {
      if (entry.cloudSynced || typeof entry.sessionId !== 'string') continue
      const cloudEventId = typeof entry.cloudEventId === 'string' ? entry.cloudEventId : entry.id
      if (typeof cloudEventId !== 'string') {
        throw new Error('A pending answer is missing its sync ID. Its local data has been preserved.')
      }
      const { error: attemptError } = await supabase.rpc('record_question_attempt', {
        p_player_id: playerId,
        p_id: cloudEventId,
        p_session_id: entry.sessionId,
        p_bank_id: entry.bankId,
        p_question_id: entry.questionId,
        p_answer: entry.answer,
        p_category: entry.category,
        p_subcategory: entry.subcategory,
        p_difficulty: entry.difficulty,
        p_is_correct: entry.correct,
        p_elapsed_seconds: entry.elapsedSeconds,
        p_attempted_at: entry.at
      })
      if (attemptError) throw attemptError
      await markHistorySynced(entry.id as string)
    }
    const sessions = (await listSessionResults(playerId)).sort((left, right) =>
      String(left.localActivityDate ?? left.completedAt ?? left.startedAt)
        .localeCompare(String(right.localActivityDate ?? right.completedAt ?? right.startedAt))
    )
    for (const session of sessions) {
      if (session.cloudSynced) continue
      const activityDate = typeof session.localActivityDate === 'string'
        ? session.localActivityDate
        : localDateKey(new Date(String(session.completedAt ?? session.startedAt)))
      const { error: sessionError } = await supabase.rpc('complete_quest_session', {
        p_player_id: playerId,
        p_session_id: session.id,
        p_quest_type: session.questType,
        p_category: session.category ?? null,
        p_started_at: session.startedAt,
        p_local_activity_date: activityDate
      })
      if (sessionError) {
        const { count: cloudAttemptCount, error: countError } = await supabase
          .from('question_attempts')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', playerId)
          .eq('session_id', session.id)
        const localAttemptCount = history.filter(entry => entry.sessionId === session.id).length
        const cloudCount = countError ? `unavailable (${countError.message})` : String(cloudAttemptCount ?? 0)
        throw new Error(
          `Could not sync ${session.questType} session: ${localAttemptCount} local answers, ` +
          `${cloudCount} cloud answers, local session summary ${String(session.attempted)}. ${sessionError.message}`
        )
      }
      await markSessionSynced(String(session.id))
    }
    const questProgress = await listQuestProgress(playerId)
    for (const item of questProgress) {
      if ((item as typeof item & { cloudSynced?: boolean }).cloudSynced) continue
      const { error } = await supabase.rpc('save_player_quest_progress', {
        p_player_id: playerId,
        p_node_id: item.nodeId,
        p_status: item.status
      })
      if (error) throw error
      await markQuestProgressSynced(item.nodeId, playerId)
    }
    const currentProgress = await getProgress(playerId)
    const achievements = currentProgress?.unlockedAchievements ?? []
    for (const item of achievements) {
      const { error } = await supabase.rpc('unlock_player_achievement', { p_player_id: playerId, p_achievement_id: item.id })
      if (error) throw error
    }
    for (const reward of await listPendingRewards(playerId)) {
      const { error: rewardError } = await supabase.rpc('award_xp', {
        p_player_id: playerId,
        p_event_id: reward.eventId,
        p_source: reward.source,
        p_xp: reward.xp
      })
      if (rewardError) throw rewardError
      await markRewardSynced(reward.source, playerId)
    }
    await pullCloudData(parentId, playerId)
    return { status: 'synced', message: 'All local changes are synced.' }
  } catch (error) {
    const message = error instanceof Error
      ? error.message
      : error && typeof error === 'object' && 'message' in error &&
        typeof error.message === 'string' && error.message.trim()
        ? error.message
        : 'Cloud sync failed. Local data is preserved.'
    return { status: 'error', message }
  }
}

export async function getParentSession() {
  if (!supabase) return null
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  return data.session
}

export async function signInParent(email: string, password: string) {
  if (!supabase) throw new Error('Cloud parent authentication is not configured.')
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw error
  return data.session
}

export async function signOutParent() {
  if (!supabase) return
  const { error } = await supabase.auth.signOut()
  if (error) throw error
}

export async function getCurrentAccountContext(): Promise<AppAccountContext> {
  if (!supabase) return { role: 'local' }
  const { data: auth, error: authError } = await supabase.auth.getSession()
  if (authError) throw authError
  if (!auth.session) return { role: 'signed-out' }
  const { data, error } = await supabase.rpc('current_app_account')
  if (error) throw error
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('The signed-in account has no valid Brain Quest role.')
  }
  const value = data as Record<string, unknown>
  const role = value.role
  if (role !== 'parent' && role !== 'admin' && role !== 'child' && role !== 'none') {
    throw new Error('The signed-in account has an unknown Brain Quest role.')
  }
  if (role === 'child') {
    if (typeof value.playerId !== 'string' || typeof value.parentId !== 'string' || typeof value.playerName !== 'string') {
      throw new Error('The child login is not linked to a complete child profile.')
    }
    const kind = value.playerKind === 'primary' || value.playerKind === 'child' || value.playerKind === 'test'
      ? value.playerKind
      : undefined
    return { role, playerId: value.playerId, parentId: value.parentId, playerName: value.playerName, playerKind: kind }
  }
  return { role, parentId: auth.session.user.id }
}

export async function getFamilyLearningSettings(parentId: string): Promise<LearningSettings | null> {
  if (!supabase) return null
  const account = await getCurrentAccountContext()
  if (!account.parentId || account.parentId !== parentId ||
      !['parent', 'admin', 'child'].includes(account.role)) {
    throw new Error('This account cannot read those family learning settings.')
  }
  const { data, error } = await supabase.from('parent_learning_settings')
    .select('settings').eq('parent_id', parentId).maybeSingle()
  if (error) throw error
  return data ? validateLearningSettings(data.settings) : null
}

export async function saveFamilyLearningSettings(parentId: string, settings: LearningSettings): Promise<void> {
  if (!supabase) throw new Error('Family learning settings are not configured in cloud mode.')
  const account = await getCurrentAccountContext()
  if (!['parent', 'admin'].includes(account.role) || account.parentId !== parentId) {
    throw new Error('Only the owning parent can change family learning settings.')
  }
  const validated = validateLearningSettings(settings)
  const { error } = await supabase.from('parent_learning_settings').upsert({
    parent_id: parentId,
    settings: validated,
    updated_at: new Date().toISOString()
  }, { onConflict: 'parent_id' })
  if (error) throw error
}

export async function signInAsChild(username: string, pin: string) {
  if (!supabase) throw new Error('Child sign-in is not configured.')
  const { data, error } = await supabase.functions.invoke<{
    access_token: string
    refresh_token: string
    expires_in: number
    token_type: string
    error?: string
  }>('child-login', { body: { username, pin } })
  if (error) throw new Error(`Child sign-in failed: ${error.message}`)
  if (!data || data.error) throw new Error(data?.error ?? 'Child sign-in returned no session.')
  const { data: session, error: sessionError } = await supabase.auth.setSession({
    access_token: data.access_token,
    refresh_token: data.refresh_token,
  })
  if (sessionError) throw sessionError
  return session.session
}

export async function requestParentPasswordReset(email: string): Promise<void> {
  if (!supabase) throw new Error('Password recovery requires Supabase.')
  const redirectTo = `${window.location.origin}${import.meta.env.BASE_URL}reset-password`
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo })
  if (error) throw error
}

export async function updateParentPassword(password: string): Promise<void> {
  if (!supabase) throw new Error('Password updates require Supabase.')
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!auth.user) throw new Error('Open the password-reset link from your email first.')
  const { error } = await supabase.auth.updateUser({ password })
  if (error) throw error
}

async function invokeAdminAccounts<T>(body: Record<string, unknown>): Promise<T> {
  await requirePlatformAdmin()
  if (!supabase) throw new Error('Account management requires Supabase.')
  const { data, error } = await supabase.functions.invoke<T & { error?: string }>('manage-accounts', { body })
  if (error) throw new Error(`Account management failed: ${error.message}`)
  if (!data) throw new Error('Account management returned no result.')
  if (data.error) throw new Error(data.error)
  return data
}

export async function listAdminAccounts(): Promise<ManagedAccounts> {
  return invokeAdminAccounts<ManagedAccounts>({ action: 'list' })
}

export async function manageAdminAccounts(body: Record<string, unknown>): Promise<Record<string, unknown>> {
  return invokeAdminAccounts<Record<string, unknown>>(body)
}

export async function createAdminTestProfile(name: string): Promise<PlayerProfile> {
  const result = await invokeAdminAccounts<PlayerProfile>({ action: 'create_test_profile', name })
  return result
}

export async function listParentPlayerProfiles(): Promise<PlayerProfile[]> {
  if (!supabase) return []
  const account = await getCurrentAccountContext()
  if (account.role === 'child') {
    if (!account.playerId || !account.playerName) throw new Error('The child login is not linked to a player profile.')
    return [{ id: account.playerId, name: account.playerName, kind: account.playerKind ?? 'child' }]
  }
  if (account.role !== 'parent' && account.role !== 'admin') return []
  const { data: auth, error: authError } = await supabase.auth.getUser()
  if (authError) throw authError
  if (!auth.user) return []
  let query = supabase.from('player_profiles')
    .select('id,name,kind')
    .eq('parent_id', auth.user.id)
    .order('created_at', { ascending: true })
  if (account.role === 'parent') query = query.neq('kind', 'test')
  const { data, error } = await query
  if (error) throw error
  return (data ?? []).map(profile => ({
    id: profile.id,
    name: profile.name,
    kind: profile.kind === 'test' ? 'test' : profile.kind === 'child' ? 'child' : 'primary'
  }))
}

export async function resetCloudPlayerProgress(playerId: string): Promise<void> {
  if (!supabase) throw new Error('Cloud progress reset requires Supabase.')
  if (!(await isPlatformAdmin())) throw new Error('Only platform admins can reset test-player progress.')
  const { error } = await supabase.rpc('reset_player_progress', {
    p_player_id: playerId,
    p_confirmation: 'RESET PLAYER PROGRESS'
  })
  if (error) throw error
}

export async function getCloudProgress(playerId = getActivePlayerId()): Promise<Pick<PlayerProgress, 'lifetimeXp' | 'seasonalXp'> | null> {
  if (!supabase) return null
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return null
  const { data, error } = await supabase.from('player_progress').select('lifetime_xp,seasonal_xp').eq('user_id', playerId).maybeSingle()
  if (error) throw error
  return data ? { lifetimeXp: Number(data.lifetime_xp), seasonalXp: Number(data.seasonal_xp) } : null
}
