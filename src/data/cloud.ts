import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Category, PlayerProgress, QuestionBank } from '../types'
import { questions } from './questions'
import { serializeQuestionBank, validateQuestionBank } from './questionBankValidation'
import {
  acknowledgeBankDeletion, cacheCloudBank, cacheCloudHistory, cacheCloudQuestProgress, cacheCloudSession,
  getHistory, getProgress, listBanks, listPendingBankDeletions, listPendingRewards, listQuestProgress, listSessionResults,
  markHistorySynced, markRewardSynced, saveProgress, updateBankSyncStatus
} from './indexedDb'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const supabaseConfigured = Boolean(url && anonKey)
export const supabase: SupabaseClient | null = supabaseConfigured
  ? createClient(url!, anonKey!, { auth: { persistSession: true, autoRefreshToken: true } })
  : null
const CORE_BANK_ID = 'brain-quest-core'

function getCoreBank(): QuestionBank {
  return {
    schemaVersion: '1.0',
    bankId: CORE_BANK_ID,
    title: 'Brain Quest Core Questions',
    description: 'Built-in question set used to verify answers and record progress.',
    category: 'Math',
    difficulty: 'Explorer',
    questions: questions.map(question => ({ ...question, bankId: CORE_BANK_ID }))
  }
}

export interface SyncState {
  status: 'unconfigured' | 'offline' | 'signed-out' | 'synced' | 'error'
  message: string
}

async function pullCloudData(userId: string): Promise<void> {
  if (!supabase) return
  const [bankResult, attemptResult, rewardResult, sessionResult, questResult, achievementResult, progressResult] = await Promise.all([
    supabase.from('question_banks').select('id,bank_id,version,storage_path,created_at').eq('owner_id', userId).order('version', { ascending: false }),
    supabase.from('question_attempts').select('id,session_id,question_bank_id,question_id,category,subcategory,difficulty,is_correct,elapsed_seconds,created_at').eq('user_id', userId).limit(5000),
    supabase.from('reward_events').select('source,xp').eq('user_id', userId),
    supabase.from('quest_sessions').select('id,quest_type,category,started_at,completed_at,questions_attempted,correct_answers,xp_earned').eq('user_id', userId).limit(2000),
    supabase.from('player_quest_progress').select('node_id,status,completed_at').eq('user_id', userId),
    supabase.from('player_achievements').select('achievement_id,unlocked_at').eq('user_id', userId),
    supabase.from('player_progress').select('lifetime_xp,seasonal_xp,total_attempted,total_correct,category_stats,current_streak,last_activity_date').eq('user_id', userId).maybeSingle()
  ])
  const errors = [bankResult.error, attemptResult.error, rewardResult.error, sessionResult.error, questResult.error, achievementResult.error, progressResult.error]
  const failure = errors.find(Boolean)
  if (failure) throw failure

  const localBanks = await listBanks()
  const latestBanks = new Map<string, NonNullable<typeof bankResult.data>[number]>()
  for (const row of bankResult.data ?? []) if (!latestBanks.has(row.bank_id)) latestBanks.set(row.bank_id, row)
  for (const [bankId, row] of latestBanks) {
    if (bankId === CORE_BANK_ID) continue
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
      importedAt: row.created_at
    }, row.version)
  }

  const rewardXp = new Map((rewardResult.data ?? []).map(row => [row.source, row.xp]))
  for (const row of attemptResult.data ?? []) {
    await cacheCloudHistory({
      id: row.id,
      cloudEventId: row.id,
      sessionId: row.session_id,
      bankId: row.question_bank_id,
      questionId: row.question_id,
      category: row.category as Category,
      subcategory: row.subcategory,
      difficulty: row.difficulty,
      correct: row.is_correct,
      elapsedSeconds: row.elapsed_seconds,
      xpEarned: rewardXp.get(`answer:${row.question_bank_id}:${row.question_id}`) ?? 0,
      at: row.created_at,
      cloudSynced: true
    })
  }
  for (const row of sessionResult.data ?? []) {
    await cacheCloudSession({
      id: row.id,
      questType: row.quest_type,
      category: row.category,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      attempted: row.questions_attempted,
      correct: row.correct_answers,
      xpEarned: row.xp_earned
    })
  }
  for (const row of questResult.data ?? []) {
    await cacheCloudQuestProgress({ nodeId: row.node_id, status: row.status, completedAt: row.completed_at ?? undefined })
  }

  const previous = await getProgress()
  if (progressResult.data) {
    const remote = progressResult.data
    const categoryStats = remote.category_stats as Record<string, { attempted?: number; correct?: number }> | null
    const categories: Category[] = ['Math', 'Logic', 'Visual', 'Puzzle', 'Memory']
    const localCategoryCorrect = previous?.categoryCorrect ?? { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 }
    const localCategoryAttempted = previous?.categoryAttempted ?? { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 }
    const merged: PlayerProgress = {
      xp: Math.max(previous?.xp ?? 0, Number(remote.lifetime_xp) || 0),
      lifetimeXp: Math.max(previous?.lifetimeXp ?? 0, Number(remote.lifetime_xp) || 0),
      seasonalXp: Math.max(previous?.seasonalXp ?? 0, Number(remote.seasonal_xp) || 0),
      level: previous?.level ?? 'Explorer',
      stars: previous?.stars ?? 0,
      streak: Math.max(previous?.streak ?? 0, remote.current_streak ?? 0),
      lastActivityDate: previous?.lastActivityDate ?? remote.last_activity_date ?? undefined,
      dailyCompleted: previous?.dailyCompleted ?? 0,
      weeklyCompleted: previous?.weeklyCompleted ?? 0,
      attempted: Math.max(previous?.attempted ?? 0, Number(remote.total_attempted) || 0),
      correct: Math.max(previous?.correct ?? 0, Number(remote.total_correct) || 0),
      categoryCorrect: Object.fromEntries(categories.map(category => [category, Math.max(localCategoryCorrect[category], categoryStats?.[category]?.correct ?? 0)])) as PlayerProgress['categoryCorrect'],
      categoryAttempted: Object.fromEntries(categories.map(category => [category, Math.max(localCategoryAttempted[category], categoryStats?.[category]?.attempted ?? 0)])) as PlayerProgress['categoryAttempted'],
      masteredSkills: previous?.masteredSkills ?? [],
      unlockedAchievements: [
        ...(previous?.unlockedAchievements ?? []),
        ...(achievementResult.data ?? []).map(row => ({ id: row.achievement_id, unlockedAt: row.unlocked_at }))
      ].filter((item, index, all) => all.findIndex(other => other.id === item.id) === index),
      recentAnswers: previous?.recentAnswers ?? []
    }
    await saveProgress(merged)
    localStorage.setItem('brain-quest-progress', JSON.stringify(merged))
    window.dispatchEvent(new Event('brain-quest-progress-hydrated'))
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
    storage_path: storagePath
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
    const { data: auth, error: authError } = await supabase.auth.getUser()
    if (authError) throw authError
    if (!auth.user) return { status: 'signed-out', message: 'Sign in as a parent to sync private family data.' }

    for (const bankId of await listPendingBankDeletions()) {
      await deleteBankFromCloud(bankId)
      await acknowledgeBankDeletion(bankId)
    }
    const pendingBanks = (await listBanks()).filter(bank => !bank.cloudSynced)
    for (const bank of pendingBanks) {
      await uploadBank(bank)
      await updateBankSyncStatus(bank.bankId, true)
    }
    const { data: coreVersions, error: coreLookupError } = await supabase
      .from('question_banks').select('id').eq('owner_id', auth.user.id).eq('bank_id', CORE_BANK_ID).limit(1)
    if (coreLookupError) throw coreLookupError
    if (!coreVersions?.length) await uploadBank(getCoreBank())

    const history = (await getHistory() as Record<string, unknown>[])
      .sort((left, right) => String(left.at ?? '').localeCompare(String(right.at ?? '')))
    for (const entry of history) {
      if (entry.cloudSynced || typeof entry.sessionId !== 'string' || typeof entry.cloudEventId !== 'string') continue
      const { error: attemptError } = await supabase.rpc('record_question_attempt', {
        p_id: entry.cloudEventId,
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
    for (const session of await listSessionResults()) {
      const { error: sessionError } = await supabase.rpc('complete_quest_session', {
        p_session_id: session.id,
        p_quest_type: session.questType,
        p_category: session.category ?? null,
        p_started_at: session.startedAt
      })
      if (sessionError) throw sessionError
    }
    const questProgress = await listQuestProgress()
    for (const item of questProgress) {
      const { error } = await supabase.rpc('save_player_quest_progress', {
        p_node_id: item.nodeId,
        p_status: item.status
      })
      if (error) throw error
    }
    const currentProgress = await getProgress()
    const achievements = currentProgress?.unlockedAchievements ?? []
    for (const item of achievements) {
      const { error } = await supabase.rpc('unlock_player_achievement', { p_achievement_id: item.id })
      if (error) throw error
    }
    for (const reward of await listPendingRewards()) {
      const { error: rewardError } = await supabase.rpc('award_xp', {
        p_event_id: reward.eventId,
        p_source: reward.source,
        p_xp: reward.xp
      })
      if (rewardError) throw rewardError
      await markRewardSynced(reward.source)
    }
    await pullCloudData(auth.user.id)
    return { status: 'synced', message: 'All local changes are synced.' }
  } catch (error) {
    return { status: 'error', message: error instanceof Error ? error.message : 'Cloud sync failed. Local data is preserved.' }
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

export async function getCloudProgress(): Promise<Pick<PlayerProgress, 'lifetimeXp' | 'seasonalXp'> | null> {
  if (!supabase) return null
  const { data: auth } = await supabase.auth.getUser()
  if (!auth.user) return null
  const { data, error } = await supabase.from('player_progress').select('lifetime_xp,seasonal_xp').eq('user_id', auth.user.id).maybeSingle()
  if (error) throw error
  return data ? { lifetimeXp: Number(data.lifetime_xp), seasonalXp: Number(data.seasonal_xp) } : null
}
