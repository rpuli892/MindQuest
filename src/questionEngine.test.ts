import { describe, expect, it } from 'vitest'
import { calculateXp, nextDifficulty, selectQuestions, validateAnswer } from './data/questionEngine'
import type { Question } from './types'
import { validateQuestionBank } from './data/questionBankValidation'
import 'fake-indexeddb/auto'
import { deleteBank, exportLocalBackup, listBanks, listSessionResults, restoreLocalBackup, saveAttemptWithReward, saveBank, saveSessionResult } from './data/indexedDb'
import type { QuestionBank } from './types'
import { getLevel, masteryForSkill, unlockAchievements } from './data/progression'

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
    expect(nextDifficulty('Challenger', [
      { questionId: 'a', correct: true, elapsedSeconds: 20 },
      { questionId: 'b', correct: true, elapsedSeconds: 20 },
      { questionId: 'c', correct: true, elapsedSeconds: 20 }
    ])).toBe('Master')
  })
  it('avoids previously attempted questions first', () => {
    const second = { ...question, id: 'test-2' }
    expect(selectQuestions([question, second], {}, [{ questionId: 'test-1', correct: true, elapsedSeconds: 20 }], 1)[0].id).toBe('test-2')
  })
})

describe('question bank validation', () => {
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
  it('saves an attempt and its reward idempotently across retries and replayed sessions', async () => {
    const questionId = `reward-${crypto.randomUUID()}`
    const firstSession = crypto.randomUUID()
    const payload = {
      id: crypto.randomUUID(), sessionId: firstSession, questionId, category: 'Math', subcategory: 'Arithmetic',
      difficulty: 'Challenger', correct: true, elapsedSeconds: 20, at: new Date().toISOString()
    }
    const first = await saveAttemptWithReward(payload, `answer:${questionId}`, 15)
    const retry = await saveAttemptWithReward({ ...payload, id: crypto.randomUUID() }, `answer:${questionId}`, 15)
    const replay = await saveAttemptWithReward({ ...payload, id: crypto.randomUUID(), sessionId: crypto.randomUUID() }, `answer:${questionId}`, 15)
    expect(first).toMatchObject({ inserted: true, xpEarned: 15 })
    expect(retry.inserted).toBe(false)
    expect(replay).toMatchObject({ inserted: true, xpEarned: 0 })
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
})

describe('progression rules', () => {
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
