import { beforeAll, describe, expect, it } from 'vitest'
import { calculateXp, nextDifficulty, selectQuestions, validateAnswer } from './data/questionEngine'
import type { Question } from './types'
import { validateQuestionBank } from './data/questionBankValidation'
import sampleBank from './data/fixtures/sample-brain-boost.json'
import 'fake-indexeddb/auto'
import { acknowledgePlayerReset, cacheCloudBank, cacheCloudHistory, claimReward, deleteBank, exportLocalBackup, getHistory, getPendingSyncCount, getProgress, listActivityLog, listBanks, listPendingBankDeletions, listPendingPlayerResets, listQuestProgress, listSessionResults, markAttemptReviewed, markHistorySynced, markQuestProgressSynced, markSessionSynced, moveLocalPlayerData, recordActivity, removeCachedCloudBank, repairLegacyAttemptBankIds, repairLegacyAttemptCloudEventIds, resetLocalPlayerData, restoreLocalBackup, saveAttemptWithReward, saveBank, saveProgress, saveQuestProgress, saveSessionResult, updateBankSyncStatus } from './data/indexedDb'
import type { QuestionBank } from './types'
import { accuracyPercent, getLevel, masteryBySubcategory, masteryForSkill, recordCompletedLearningDay, summarizeLearningAttempts, unlockAchievements, xpForCorrectAnswer } from './data/progression'
import { QUEST_WORLDS, worldPathCompleted } from './data/worlds'
import { hasSessionExpired, idleTimeoutMs } from './data/sessionPolicy'
import { DEFAULT_LEARNING_SETTINGS, levelsForSettings, selectRewardMessage, validateLearningSettings } from './data/learningSettings'

beforeAll(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('brain-quest', 5)
    request.onupgradeneeded = () => {
      const db = request.result
      const banks = db.createObjectStore('banks', { keyPath: 'bankId' })
      banks.put({
        schemaVersion: '1.0', bankId: 'legacy-local-bank', title: 'Legacy', description: 'Migrated bank',
        category: 'Math', difficulty: 'Explorer', questions: []
      })
      const history = db.createObjectStore('history', { keyPath: 'id' })
      history.createIndex('sessionQuestion', ['sessionId', 'questionId'], { unique: true })
      history.createIndex('playerId', 'playerId')
      const sessions = db.createObjectStore('sessions', { keyPath: 'id' })
      sessions.createIndex('playerId', 'playerId')
      db.createObjectStore('progress')
      db.createObjectStore('quest_progress', { keyPath: 'nodeId' })
      db.createObjectStore('reward_events', { keyPath: 'source' })
      const playerQuestProgress = db.createObjectStore('quest_progress_by_player', { keyPath: ['playerId', 'nodeId'] })
      playerQuestProgress.createIndex('playerId', 'playerId')
      const playerRewards = db.createObjectStore('reward_events_by_player', { keyPath: ['playerId', 'source'] })
      playerRewards.createIndex('playerId', 'playerId')
      const deletions = db.createObjectStore('bank_deletions', { keyPath: 'bankId' })
      deletions.put({ bankId: 'legacy-deleted-bank', deletedAt: '2026-01-01T00:00:00.000Z' })
    }
    request.onsuccess = () => {
      request.result.close()
      resolve()
    }
    request.onerror = () => reject(request.error)
  })
})

const question: Question = {
  id: 'test-1', category: 'Math', subcategory: 'Patterns', difficulty: 'Challenger',
  estimatedSeconds: 60, skill: 'Patterns', text: 'What is 6 × 7?', type: 'numeric',
  answer: '42', explanation: 'Six groups of seven equal 42.', hint: 'Use repeated addition.'
}

describe('question engine', () => {
  it('validates answers without case sensitivity', () => {
    expect(validateAnswer(question, ' 42 ')).toBe(true)
    expect(validateAnswer(question, '41')).toBe(false)
  })
  it('awards fixed difficulty XP without speed bonuses or incorrect-answer penalties', () => {
    expect(calculateXp(question, true, 30)).toBe(15)
    expect(calculateXp(question, false, 1)).toBe(0)
  })
  it('progresses after three consecutive correct answers', () => {
    const correct = [
      { questionId: 'a', correct: true, elapsedSeconds: 20 },
      { questionId: 'b', correct: true, elapsedSeconds: 20 },
      { questionId: 'c', correct: true, elapsedSeconds: 20 }
    ]
    expect(nextDifficulty('Challenger', correct)).toBe('Master')
    expect(nextDifficulty('Challenger', correct.slice(0, 2), [], { correctStreakToAdvance: 2, incorrectAnswersToDecrease: 1, incorrectWindowSize: 2 })).toBe('Master')
  })
  it('never selects previously attempted questions when the unused pool is exhausted', () => {
    const second = { ...question, id: 'test-2' }
    expect(selectQuestions([question, second], {}, [{ questionId: 'test-1', correct: true, elapsedSeconds: 20 }], 1)[0].id).toBe('test-2')
    expect(selectQuestions([question], {}, [{ questionId: 'test-1', correct: false, elapsedSeconds: 20 }], 1)).toEqual([])
  })
  it('deduplicates repeated IDs in a question pool', () => {
    expect(selectQuestions([question, { ...question, text: 'Duplicate ID' }], {}, [], 5)).toEqual([question])
  })
  it('applies configured level thresholds and completion rewards while preserving mastery rules', () => {
    const settings = validateLearningSettings({
      ...DEFAULT_LEARNING_SETTINGS,
      levelThresholds: { Challenger: 50, Master: 150, Genius: 300 }
    })
    expect(xpForCorrectAnswer(question)).toBe(15)
    expect(getLevel(50, levelsForSettings(settings))).toBe('Challenger')
    const attempts = Array.from({ length: 5 }, (_, index) => ({
      questionId: `mastery-${index}`, category: 'Math' as const, subcategory: 'Patterns',
      difficulty: 'Challenger' as const, correct: true, sessionId: `session-${index % 2}`, at: '2026-01-01T00:00:00.000Z'
    }))
    expect(masteryForSkill(attempts).mastered).toBe(true)
    expect(selectRewardMessage(settings, 0)).toBe(settings.rewards.content.facts[0])
  })
  it('rejects invalid configured level order', () => {
    expect(() => validateLearningSettings({
      ...DEFAULT_LEARNING_SETTINGS,
      levelThresholds: { Challenger: 300, Master: 200, Genius: 700 }
    })).toThrow('Level XP thresholds must increase')
  })
  it('requires weekly challenges to contain at least five questions', () => {
    expect(() => validateLearningSettings({
      ...DEFAULT_LEARNING_SETTINGS,
      weeklyQuestionCount: 4
    })).toThrow('between 5 and 50')
  })
})

describe('session policy and diagnostics', () => {
  it('uses 30-minute child and 60-minute parent/admin idle windows', () => {
    expect(idleTimeoutMs('child')).toBe(30 * 60 * 1000)
    expect(idleTimeoutMs('parent')).toBe(60 * 60 * 1000)
    expect(idleTimeoutMs('admin')).toBe(60 * 60 * 1000)
  })
  it('expires at the configured idle boundary and persists minimal activity records', async () => {
    expect(hasSessionExpired(0, 30 * 60 * 1000, idleTimeoutMs('child'))).toBe(true)
    expect(hasSessionExpired(1, 30 * 60 * 1000, idleTimeoutMs('child'))).toBe(false)
    await recordActivity('sign-in', 'child', '2.0.0')
    expect((await listActivityLog())[0]).toMatchObject({ kind: 'sign-in', role: 'child', appVersion: '2.0.0' })
  })
})

describe('question bank validation', () => {
  it('keeps the development bank fixture valid without using it in gameplay', () => {
    expect(validateQuestionBank(sampleBank).valid).toBe(true)
  })
  it('rejects invalid JSON structure', () => {
    expect(validateQuestionBank({}).valid).toBe(false)
  })
  it('rejects duplicate question IDs', () => {
    const bank = {
      schemaVersion: '1.0', bankId: 'duplicate-test', title: 'Test', description: 'Test bank',
      category: 'Math', difficulty: 'Explorer',
      questions: [
        { id: 'same', type: 'numeric', category: 'Math', subcategory: 'Arithmetic', difficulty: 'Explorer', skill: 'Math', estimatedTimeSeconds: 30, question: '2+2', correctAnswer: '4', hint: 'Add', explanation: '2+2=4', xp: 10 },
        { id: 'same', type: 'numeric', category: 'Math', subcategory: 'Arithmetic', difficulty: 'Explorer', skill: 'Math', estimatedTimeSeconds: 30, question: '3+3', correctAnswer: '6', hint: 'Add', explanation: '3+3=6', xp: 10 }
      ]
    }
    expect(validateQuestionBank(bank).errors.join(' ')).toContain('duplicate question ID')
  })
  it('validates type-specific sequence data and answer completeness', () => {
    const bank = {
      schemaVersion: '1.0', bankId: 'sequence-test', title: 'Sequence', description: 'Sequence test',
      category: 'Logic', difficulty: 'Explorer',
      questions: [{
        id: 'sequence-1', type: 'sequence', category: 'Logic', subcategory: 'Order', difficulty: 'Explorer',
        skill: 'Ordering', estimatedTimeSeconds: 30, question: 'Put these in order.',
        sequence: ['1', '2', '3'], correctAnswer: ['1', '2', '3'], hint: 'Start at one.',
        explanation: 'Count upward.', xp: 10
      }]
    }
    expect(validateQuestionBank(bank).valid).toBe(true)
    const malformed = structuredClone(bank)
    malformed.questions[0].correctAnswer = ['1', '3']
    expect(validateQuestionBank(malformed).errors.join(' ')).toContain('sequence answer must use every sequence item')
  })
})

describe('IndexedDB bank persistence', () => {
  it('upgrades a previous database version with the pending-reset store', async () => {
    const playerId = `upgrade-${crypto.randomUUID()}`
    await resetLocalPlayerData(playerId, true)
    expect(await listPendingPlayerResets()).toContain(playerId)
    expect(await listBanks('local')).toContainEqual(expect.objectContaining({ bankId: 'legacy-local-bank', localOwnerId: 'local' }))
    expect(await listPendingBankDeletions('local')).toContain('legacy-deleted-bank')
    await acknowledgePlayerReset(playerId)
  })

  it('replaces an existing bank and lists it once', async () => {
    const bank: QuestionBank = {
      schemaVersion: '1.0',
      bankId: 'indexed-test',
      title: 'Original',
      description: 'Persistence test',
      category: 'Math',
      difficulty: 'Explorer',
      questions: [{ ...question, bankId: 'indexed-test', text: 'What is 6 × 7?', answer: '42' }]
    }
    await deleteBank(bank.bankId)
    await saveBank(bank)
    await saveBank({ ...bank, title: 'Replaced' })
    const banks = await listBanks()
    expect(banks.filter(item => item.bankId === bank.bankId)).toHaveLength(1)
    expect(banks.find(item => item.bankId === bank.bankId)?.title).toBe('Replaced')
  })
  it('prevents parent-local replacement or deletion of a shared bank', async () => {
    const bankId = `shared-${crypto.randomUUID()}`
    const bank: QuestionBank = {
      schemaVersion: '1.0',
      bankId,
      title: 'Official shared bank',
      description: 'Platform-managed content.',
      category: 'Math',
      difficulty: 'Explorer',
      questions: [{ ...question, bankId }],
      isShared: true,
      cloudSynced: true,
      cloudVersion: 1
    }
    await cacheCloudBank(bank, 1)
    await expect(saveBank({ ...bank, title: 'Unauthorized replacement' })).rejects.toThrow('Shared question banks')
    await expect(deleteBank(bank.bankId)).rejects.toThrow('Shared question banks')
    expect(await listBanks()).toContainEqual(expect.objectContaining({ bankId: bank.bankId, title: bank.title }))
    await removeCachedCloudBank(bank.bankId)
  })
  it('isolates banks and deletion queues between family accounts', async () => {
    const bankId = `family-bank-${crypto.randomUUID()}`
    const bank: QuestionBank = {
      schemaVersion: '1.0', bankId, title: 'Family A bank', description: 'A',
      category: 'Math', difficulty: 'Explorer', questions: []
    }
    await saveBank(bank, 'family-a')
    await saveBank({ ...bank, title: 'Family B bank' }, 'family-b')
    expect(await listBanks('family-a')).toContainEqual(expect.objectContaining({ bankId, title: 'Family A bank' }))
    expect(await listBanks('family-a')).not.toContainEqual(expect.objectContaining({ bankId, title: 'Family B bank' }))
    expect(await listBanks('family-b')).toContainEqual(expect.objectContaining({ bankId, title: 'Family B bank' }))
    await deleteBank(bankId, 'family-a')
    expect(await listPendingBankDeletions('family-a')).toContain(bankId)
    expect(await listPendingBankDeletions('family-b')).not.toContain(bankId)
    expect(await listBanks('family-b')).toContainEqual(expect.objectContaining({ bankId, title: 'Family B bank' }))
  })
  it('exports and restores only the requested family bank scope', async () => {
    const bankId = `backup-family-${crypto.randomUUID()}`
    const bank: QuestionBank = {
      schemaVersion: '1.0', bankId, title: 'Family A backup', description: 'A',
      category: 'Math', difficulty: 'Explorer', questions: []
    }
    await saveBank(bank, 'backup-family-a')
    await saveBank({ ...bank, title: 'Family B retained' }, 'backup-family-b')
    const backup = await exportLocalBackup('backup-family-a')
    expect(backup.banks).toContainEqual(expect.objectContaining({ title: 'Family A backup' }))
    expect(backup.banks).not.toContainEqual(expect.objectContaining({ title: 'Family B retained' }))
    await restoreLocalBackup({ ...backup, banks: [] }, 'backup-player', 'backup-family-a')
    expect(await listBanks('backup-family-a')).not.toContainEqual(expect.objectContaining({ bankId }))
    expect(await listBanks('backup-family-b')).toContainEqual(expect.objectContaining({ bankId, title: 'Family B retained' }))
  })
  it('saves an attempt and its reward idempotently across retries and replayed sessions', async () => {
    const questionId = `reward-${crypto.randomUUID()}`
    const firstSession = crypto.randomUUID()
    const payload = {
      id: crypto.randomUUID(), sessionId: firstSession, questionId, category: 'Math', subcategory: 'Arithmetic',
      difficulty: 'Challenger', answer: '42', questionText: 'What is 6 × 7?',
      explanation: 'Six groups of seven equal 42.', correct: true, elapsedSeconds: 20, at: new Date().toISOString()
    }
    const first = await saveAttemptWithReward(payload, `answer:${questionId}`, 15)
    const retry = await saveAttemptWithReward({ ...payload, id: crypto.randomUUID() }, `answer:${questionId}`, 15)
    const replay = await saveAttemptWithReward({ ...payload, id: crypto.randomUUID(), sessionId: crypto.randomUUID() }, `answer:${questionId}`, 15)
    expect(first).toMatchObject({ inserted: true, xpEarned: 15 })
    expect(retry.inserted).toBe(false)
    expect(replay).toMatchObject({ inserted: true, xpEarned: 0 })
    expect(await getHistory()).toContainEqual(expect.objectContaining({
      questionId, answer: '42', questionText: 'What is 6 × 7?', explanation: 'Six groups of seven equal 42.'
    }))
  })
  it('returns persisted attempts in event-time order, not random-ID order', async () => {
    const olderId = crypto.randomUUID()
    const newerId = crypto.randomUUID()
    for (const [id, at] of [[newerId, '2026-01-02T10:00:00.000Z'], [olderId, '2026-01-01T10:00:00.000Z']]) {
      await saveAttemptWithReward({
        id,
        sessionId: crypto.randomUUID(),
        questionId: id,
        at,
        correct: false
      }, undefined, 0)
    }
    const history = await getHistory() as { id: string; at: string }[]
    const targetIds: string[] = [olderId, newerId]
    expect(history.filter(item => targetIds.includes(item.id)).map(item => item.id)).toEqual(targetIds)
  })
  it('preserves local review markers when refreshing synced history', async () => {
    const playerId = `review-player-${crypto.randomUUID()}`
    const id = crypto.randomUUID()
    const attempt = {
      id, sessionId: crypto.randomUUID(), questionId: 'review-question', category: 'Math',
      subcategory: 'Arithmetic', difficulty: 'Explorer', correct: false, at: new Date().toISOString()
    }
    await saveAttemptWithReward(attempt, undefined, 0, playerId)
    await markAttemptReviewed(id, true)
    await cacheCloudHistory({ ...attempt, cloudSynced: true }, playerId)
    expect(await getHistory(playerId)).toContainEqual(expect.objectContaining({ id, reviewedAt: expect.any(String) }))
    await markAttemptReviewed(id, false)
    expect(await getHistory(playerId)).not.toContainEqual(expect.objectContaining({ id, reviewedAt: expect.any(String) }))
  })
  it('repairs an unsynced legacy attempt when exactly one imported bank contains its question', async () => {
    const bankId = `repair-${crypto.randomUUID()}`
    const questionId = `repair-question-${crypto.randomUUID()}`
    await saveBank({
      schemaVersion: '1.0',
      bankId,
      title: 'Repair test',
      description: 'Legacy attempt mapping',
      category: 'Math',
      difficulty: 'Explorer',
      questions: [{ ...question, id: questionId, bankId }]
    })
    const attemptId = crypto.randomUUID()
    await saveAttemptWithReward({
      id: attemptId,
      sessionId: crypto.randomUUID(),
      bankId: 'brain-quest-core',
      questionId,
      at: '2026-01-01T10:00:00.000Z',
      correct: false
    }, undefined, 0)

    expect(await repairLegacyAttemptBankIds()).toBe(1)
    const repaired = (await getHistory() as { id: string; bankId: string }[]).find(item => item.id === attemptId)
    expect(repaired?.bankId).toBe(bankId)
  })
  it('repairs legacy pending attempts with their stable record ID for cloud sync', async () => {
    const playerId = `player-${crypto.randomUUID()}`
    const id = crypto.randomUUID()
    await saveAttemptWithReward({
      id, sessionId: crypto.randomUUID(), questionId: crypto.randomUUID(), correct: false, at: new Date().toISOString()
    }, undefined, 0, playerId)

    expect(await repairLegacyAttemptCloudEventIds(playerId)).toBe(1)
    expect((await getHistory(playerId) as { id: string; cloudEventId?: string }[]).find(item => item.id === id)?.cloudEventId).toBe(id)
  })
  it('preserves completed sessions through JSON backup and restore', async () => {
    const id = crypto.randomUUID()
    await saveSessionResult({
      id, questType: 'daily', category: 'Math', startedAt: '2026-01-01T10:00:00.000Z',
      completedAt: '2026-01-01T10:05:00.000Z', attempted: 5, correct: 4, xpEarned: 60
    })
    const backup = await exportLocalBackup()
    await restoreLocalBackup({ ...backup, sessions: [] })
    expect((await listSessionResults()).some(session => session.id === id)).toBe(false)
    await restoreLocalBackup(backup)
    expect((await listSessionResults()).find(session => session.id === id)).toMatchObject({ attempted: 5, correct: 4 })
  })
  it('counts queued local records and clears each count only after sync acknowledgement', async () => {
    const familyId = `family-${crypto.randomUUID()}`
    const playerId = `player-${crypto.randomUUID()}`
    const bankId = `sync-bank-${crypto.randomUUID()}`
    const sessionId = crypto.randomUUID()
    const attemptId = crypto.randomUUID()
    await saveBank({
      schemaVersion: '1.0', bankId, title: 'Sync pending test', description: 'Pending sync count',
      category: 'Math', difficulty: 'Explorer', questions: [{ ...question, id: crypto.randomUUID(), bankId }]
    }, familyId)
    await saveAttemptWithReward({
      id: attemptId, sessionId, questionId: crypto.randomUUID(), correct: false, at: new Date().toISOString()
    }, undefined, 0, playerId)
    await saveSessionResult({
      id: sessionId, questType: 'math', category: 'Math', startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(), attempted: 1, correct: 0, xpEarned: 0
    }, playerId)
    await saveQuestProgress('sync-node', 'completed', playerId)

    expect(await getPendingSyncCount(familyId, playerId)).toBe(4)
    await markHistorySynced(attemptId)
    await markSessionSynced(sessionId)
    await markQuestProgressSynced('sync-node', playerId)
    await updateBankSyncStatus(bankId, true, familyId)
    expect(await getPendingSyncCount(familyId, playerId)).toBe(0)
  })
})

describe('player profile isolation', () => {
  it('moves legacy local progress into the authenticated primary profile without losing attempts', async () => {
    const oldPlayer = `legacy-${crypto.randomUUID()}`
    const newPlayer = `cloud-${crypto.randomUUID()}`
    const id = crypto.randomUUID()
    await saveAttemptWithReward({
      id, sessionId: crypto.randomUUID(), questionId: id, correct: true, at: new Date().toISOString()
    }, undefined, 0, oldPlayer)
    await saveProgress({
      xp: 15, lifetimeXp: 15, seasonalXp: 15, level: 'Challenger', stars: 1, streak: 1,
      dailyCompleted: 0, weeklyCompleted: 0, attempted: 1, correct: 1,
      categoryCorrect: { Math: 1, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
      categoryAttempted: { Math: 1, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
      masteredSkills: [], unlockedAchievements: [], recentAnswers: []
    }, oldPlayer)
    await saveQuestProgress('forest-of-numbers-01', 'completed', oldPlayer)

    await moveLocalPlayerData(oldPlayer, newPlayer)

    expect(await getHistory(oldPlayer)).toHaveLength(0)
    expect(await getHistory(newPlayer)).toMatchObject([{ id }])
    expect(await getProgress(newPlayer)).toMatchObject({ lifetimeXp: 15 })
    expect(await listQuestProgress(newPlayer)).toMatchObject([{ nodeId: 'forest-of-numbers-01', status: 'completed' }])
  })

  it('keeps attempts, rewards, progress, and checkpoints separate and resets only the selected profile', async () => {
    const adhwithId = `primary-${crypto.randomUUID()}`
    const testId = `test-${crypto.randomUUID()}`
    const retainedBankId = `parent-bank-${crypto.randomUUID()}`
    await saveBank({
      schemaVersion: '1.0', bankId: retainedBankId, title: 'Parent-owned bank',
      description: 'A bank shared by child profiles.', category: 'Math', difficulty: 'Explorer',
      questions: [{ ...question, bankId: retainedBankId }]
    })
    const saveAttempt = (id: string, playerId: string) => saveAttemptWithReward({
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), questionId: id, correct: true, at: new Date().toISOString()
    }, `answer:bank:${id}`, 10, playerId)
    const blankProgress = {
      xp: 0, lifetimeXp: 0, seasonalXp: 0, level: 'Explorer' as const, stars: 0, streak: 0, dailyCompleted: 0,
      weeklyCompleted: 0, attempted: 0, correct: 0,
      categoryCorrect: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 },
      categoryAttempted: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 }, masteredSkills: [],
      unlockedAchievements: [], recentAnswers: []
    }

    await saveAttempt('one', adhwithId)
    await saveAttempt('one', testId)
    expect(await claimReward('daily:2026-12-31', 25, adhwithId)).toBe(true)
    expect(await claimReward('daily:2026-12-31', 25, testId)).toBe(true)
    await saveQuestProgress('forest-of-numbers-01', 'completed', adhwithId)
    await saveProgress({ ...blankProgress, lifetimeXp: 25 }, adhwithId)
    await saveProgress({ ...blankProgress, lifetimeXp: 50 }, testId)

    expect(await getHistory(adhwithId)).toHaveLength(1)
    expect(await getHistory(testId)).toHaveLength(1)
    expect(await getProgress(adhwithId)).toMatchObject({ lifetimeXp: 25 })
    expect(await getProgress(testId)).toMatchObject({ lifetimeXp: 50 })
    expect(await listQuestProgress(adhwithId)).toHaveLength(1)
    expect(await listQuestProgress(testId)).toHaveLength(0)

    await resetLocalPlayerData(adhwithId)
    expect(await getHistory(adhwithId)).toHaveLength(0)
    expect(await getHistory(testId)).toHaveLength(1)
    expect(await getProgress(adhwithId)).toBeUndefined()
    expect(await getProgress(testId)).toMatchObject({ lifetimeXp: 50 })
    expect(await listQuestProgress(adhwithId)).toHaveLength(0)
    expect((await listBanks()).some(bank => bank.bankId === retainedBankId)).toBe(true)
  })
})

describe('progression rules', () => {
  it('includes the original worlds and two additional adventure worlds', () => {
    expect(QUEST_WORLDS.map(world => world.id)).toContain('orbit-of-numbers')
    expect(QUEST_WORLDS.map(world => world.id)).toContain('clockwork-lab')
  })
  it('keeps the next world locked until all checkpoints including the boss are complete', () => {
    const forest = QUEST_WORLDS[0]!
    const path = forest.nodes.map(node => ({ nodeId: node.id, status: 'completed' }))
    expect(worldPathCompleted(forest, path)).toBe(true)
    expect(worldPathCompleted(forest, path.slice(0, -1))).toBe(false)
    expect(worldPathCompleted(forest, path.map((node, index) =>
      index === 2 ? { ...node, status: 'in_progress' } : node
    ))).toBe(false)
  })

  it('uses the configured level thresholds', () => {
    expect(getLevel(99)).toBe('Explorer')
    expect(getLevel(100)).toBe('Challenger')
    expect(getLevel(300)).toBe('Master')
    expect(getLevel(700)).toBe('Genius')
  })
  it('requires repeated, accurate, challenging evidence for mastery', () => {
    const attempts = [
      { questionId: '1', category: 'Math' as const, subcategory: 'Patterns', difficulty: 'Explorer' as const, correct: true, sessionId: 'a', at: '2026-01-01' },
      { questionId: '2', category: 'Math' as const, subcategory: 'Patterns', difficulty: 'Challenger' as const, correct: true, sessionId: 'a', at: '2026-01-01' },
      { questionId: '3', category: 'Math' as const, subcategory: 'Patterns', difficulty: 'Challenger' as const, correct: true, sessionId: 'b', at: '2026-01-02' },
      { questionId: '4', category: 'Math' as const, subcategory: 'Patterns', difficulty: 'Master' as const, correct: true, sessionId: 'b', at: '2026-01-02' },
      { questionId: '5', category: 'Math' as const, subcategory: 'Patterns', difficulty: 'Master' as const, correct: false, sessionId: 'b', at: '2026-01-02' }
    ]
    expect(masteryForSkill(attempts).mastered).toBe(true)
    expect(masteryForSkill(attempts.slice(0, 4)).mastered).toBe(false)
  })
  it('derives accuracy from valid attempts and labels incomplete skill data safely', () => {
    const attempts = [
      { questionId: 'a', category: 'Math' as const, subcategory: 'undefined', difficulty: 'Explorer' as const, correct: true, sessionId: 'one', at: '2026-01-01' },
      { questionId: 'b', category: 'Math' as const, subcategory: '', difficulty: 'Explorer' as const, correct: false, sessionId: 'one', at: '2026-01-01' }
    ]
    const summary = summarizeLearningAttempts(attempts)
    expect(summary).toMatchObject({ attempted: 2, correct: 1, accuracy: 0.5 })
    expect(summary.categories.Math).toMatchObject({ attempted: 2, correct: 1, accuracy: 0.5 })
    expect(masteryBySubcategory(attempts)).toHaveProperty('Math · General practice')
    expect(accuracyPercent(4)).toBe(100)
    expect(accuracyPercent(Number.NaN)).toBe(0)
  })
  it('counts a learning streak once per completed local-calendar day', () => {
    expect(recordCompletedLearningDay(4, '2026-12-29', '2026-12-30')).toEqual({ streak: 5, lastActivityDate: '2026-12-30' })
    expect(recordCompletedLearningDay(5, '2026-12-30', '2026-12-30')).toEqual({ streak: 5, lastActivityDate: '2026-12-30' })
    expect(recordCompletedLearningDay(5, '2026-12-28', '2026-12-30')).toEqual({ streak: 1, lastActivityDate: '2026-12-30' })
    expect(recordCompletedLearningDay(5, '2026-12-31', '2026-12-30')).toEqual({ streak: 5, lastActivityDate: '2026-12-31' })
  })
  it('unlocks actual accomplishments only once', () => {
    const attempts = [{
      questionId: 'first', category: 'Math' as const, subcategory: 'Patterns', difficulty: 'Explorer' as const,
      correct: true, sessionId: 'one', at: '2026-01-01'
    }]
    const progress = { xp: 0, stars: 0, streak: 0, attempted: 0, correct: 0, dailyCompleted: 0, weeklyCompleted: 0,
      categoryCorrect: { Math: 0, Logic: 0, Visual: 0, Puzzle: 0, Memory: 0 }, recentAnswers: [] }
    expect(unlockAchievements(progress, attempts, 0, 0).map(item => item.id)).toContain('first-star')
    expect(unlockAchievements({ ...progress, unlockedAchievements: [{ id: 'first-star', unlockedAt: 'today' }] }, attempts, 0, 0)).toHaveLength(0)
  })
})
