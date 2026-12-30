import type { PlayerProgress, QuestionBank } from '../types'

const DB_NAME = 'brain-quest'
const DB_VERSION = 4

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains('banks')) db.createObjectStore('banks', { keyPath: 'bankId' })
      if (!db.objectStoreNames.contains('history')) db.createObjectStore('history', { keyPath: 'id' })
      const historyStore = request.transaction!.objectStore('history')
      if (!historyStore.indexNames.contains('sessionQuestion')) historyStore.createIndex('sessionQuestion', ['sessionId', 'questionId'], { unique: true })
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' })
      if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress')
      if (!db.objectStoreNames.contains('quest_progress')) db.createObjectStore('quest_progress', { keyPath: 'nodeId' })
      if (!db.objectStoreNames.contains('reward_events')) db.createObjectStore('reward_events', { keyPath: 'source' })
      if (!db.objectStoreNames.contains('bank_deletions')) db.createObjectStore('bank_deletions', { keyPath: 'bankId' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function tx<T>(storeName: string, mode: IDBTransactionMode, operation: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(storeName, mode)
    const request = operation(transaction.objectStore(storeName))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function saveBank(bank: QuestionBank): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['banks', 'bank_deletions'], 'readwrite')
    transaction.objectStore('banks').put({ ...bank, importedAt: new Date().toISOString(), cloudSynced: false })
    transaction.objectStore('bank_deletions').delete(bank.bankId)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function listBanks(): Promise<QuestionBank[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('banks', 'readonly').objectStore('banks').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function updateBankSyncStatus(bankId: string, cloudSynced: boolean): Promise<void> {
  const banks = await listBanks()
  const bank = banks.find(item => item.bankId === bankId)
  if (bank) await tx('banks', 'readwrite', store => store.put({ ...bank, cloudSynced }))
}
export async function cacheCloudBank(bank: QuestionBank, cloudVersion: number): Promise<void> {
  await tx('banks', 'readwrite', store => store.put({ ...bank, cloudSynced: true, cloudVersion }))
}
export async function deleteBank(bankId: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['banks', 'bank_deletions'], 'readwrite')
    transaction.objectStore('banks').delete(bankId)
    transaction.objectStore('bank_deletions').put({ bankId, deletedAt: new Date().toISOString() })
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function listPendingBankDeletions(): Promise<string[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('bank_deletions', 'readonly').objectStore('bank_deletions').getAllKeys()
    request.onsuccess = () => resolve(request.result.map(String))
    request.onerror = () => reject(request.error)
  })
}
export async function acknowledgeBankDeletion(bankId: string): Promise<void> {
  await tx('bank_deletions', 'readwrite', store => store.delete(bankId))
}
export async function saveHistory(entry: { id: string; [key: string]: unknown }): Promise<boolean> {
  try {
    await tx('history', 'readwrite', store => store.add(entry))
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'ConstraintError') return false
    throw error
  }
}

  export async function saveAttemptWithReward(
      entry: { id: string; sessionId: string; questionId: string; [key: string]: unknown },
    rewardSource: string | undefined,
    rewardXp: number
  ): Promise<{ inserted: boolean; xpEarned: number; rewardEventId?: string }> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['history', 'reward_events'], 'readwrite')
      const historyStore = transaction.objectStore('history')
      const rewardStore = transaction.objectStore('reward_events')
      let inserted = false
      let xpEarned = 0
      let rewardEventId: string | undefined
      const existingAttempt = historyStore.index('sessionQuestion').get([entry.sessionId, entry.questionId])
      existingAttempt.onsuccess = () => {
        if (existingAttempt.result) return
        const storeEntry = (xp: number, rewardId?: string) => {
          historyStore.add({ ...entry, xpEarned: xp, rewardEventId: rewardId })
          inserted = true
          xpEarned = xp
          rewardEventId = rewardId
        }
        if (!rewardSource || rewardXp <= 0) {
          storeEntry(0)
          return
        }
        const existingReward = rewardStore.get(rewardSource)
        existingReward.onsuccess = () => {
          if (existingReward.result) storeEntry(0, existingReward.result.eventId)
          else {
            const eventId = crypto.randomUUID()
            rewardStore.add({ source: rewardSource, xp: rewardXp, eventId, createdAt: new Date().toISOString(), cloudSynced: false })
            storeEntry(rewardXp, eventId)
          }
        }
        existingReward.onerror = () => transaction.abort()
      }
      existingAttempt.onerror = () => transaction.abort()
      transaction.oncomplete = () => resolve({ inserted, xpEarned, rewardEventId })
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error ?? new Error('Could not save the answer and reward atomically.'))
    })
  }
export async function getHistory(): Promise<unknown[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('history', 'readonly').objectStore('history').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function markHistorySynced(id: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('history', 'readwrite')
    const store = transaction.objectStore('history')
    const request = store.get(id)
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, cloudSynced: true })
    }
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function cacheCloudHistory(entry: Record<string, unknown>): Promise<void> {
  await tx('history', 'readwrite', store => store.put({ ...entry, cloudSynced: true }))
}
export async function saveProgress(progress: PlayerProgress): Promise<void> { await tx('progress', 'readwrite', store => store.put(progress, 'player')) }
export async function getProgress(): Promise<PlayerProgress | undefined> {
  return tx('progress', 'readonly', store => store.get('player'))
}
export async function claimReward(source: string, xp: number): Promise<boolean> {
  try {
    await tx('reward_events', 'readwrite', store => store.add({ source, xp, eventId: crypto.randomUUID(), createdAt: new Date().toISOString(), cloudSynced: false }))
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'ConstraintError') return false
    throw error
  }
}

  export async function listPendingRewards(): Promise<{ source: string; xp: number; eventId: string }[]> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const request = db.transaction('reward_events', 'readonly').objectStore('reward_events').getAll()
      request.onsuccess = () => resolve(request.result.filter(item => !item.cloudSynced))
      request.onerror = () => reject(request.error)
    })
  }
  export async function markRewardSynced(source: string): Promise<void> {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('reward_events', 'readwrite')
      const store = transaction.objectStore('reward_events')
      const request = store.get(source)
      request.onsuccess = () => { if (request.result) store.put({ ...request.result, cloudSynced: true }) }
      request.onerror = () => reject(request.error)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
  }
export async function saveQuestProgress(nodeId: string, status: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('quest_progress', 'readwrite')
    const store = transaction.objectStore('quest_progress')
    const request = store.get(nodeId)
    request.onsuccess = () => {
      const previous = request.result
      store.put({
        ...previous,
        nodeId,
        status,
        completedAt: ['completed', 'mastered'].includes(status) ? previous?.completedAt ?? new Date().toISOString() : previous?.completedAt,
        masteredAt: status === 'mastered' ? previous?.masteredAt ?? new Date().toISOString() : previous?.masteredAt
      })
    }
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function saveSessionResult(session: {
  id: string
  questType: string
  category?: string
  startedAt: string
  completedAt: string
  attempted: number
  correct: number
  xpEarned: number
}): Promise<void> {
  await tx('sessions', 'readwrite', store => store.put(session))
}
export async function cacheCloudSession(session: Record<string, unknown>): Promise<void> {
  await tx('sessions', 'readwrite', store => store.put(session))
}
export async function listSessionResults(): Promise<Record<string, unknown>[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions', 'readonly').objectStore('sessions').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function listQuestProgress(): Promise<{ nodeId: string; status: string; completedAt?: string }[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('quest_progress', 'readonly').objectStore('quest_progress').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function cacheCloudQuestProgress(progress: { nodeId: string; status: string; completedAt?: string }): Promise<void> {
  await tx('quest_progress', 'readwrite', store => store.put(progress))
}

export async function exportLocalBackup(): Promise<{
  schemaVersion: '1.0'
  exportedAt: string
  banks: QuestionBank[]
  history: unknown[]
  sessions: Record<string, unknown>[]
  questProgress: { nodeId: string; status: string; completedAt?: string }[]
  progress?: PlayerProgress
  rewards: Record<string, unknown>[]
  bankDeletions: string[]
}> {
  return {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    banks: await listBanks(),
    history: await getHistory(),
    sessions: await listSessionResults(),
    questProgress: await listQuestProgress(),
    progress: await getProgress(),
    rewards: await listRewards(),
    bankDeletions: await listPendingBankDeletions()
  }
}

async function listRewards(): Promise<Record<string, unknown>[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('reward_events', 'readonly').objectStore('reward_events').getAll()
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function restoreLocalBackup(backup: {
  banks: QuestionBank[]
  history: unknown[]
  sessions: Record<string, unknown>[]
  questProgress: Record<string, unknown>[]
  progress?: PlayerProgress
  rewards: Record<string, unknown>[]
  bankDeletions: string[]
}): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['banks', 'history', 'sessions', 'progress', 'quest_progress', 'reward_events', 'bank_deletions'], 'readwrite')
    const stores = ['banks', 'history', 'sessions', 'progress', 'quest_progress', 'reward_events', 'bank_deletions']
    stores.forEach(name => transaction.objectStore(name).clear())
    const banksStore = transaction.objectStore('banks')
    backup.banks.forEach(bank => banksStore.put(bank))
    const historyStore = transaction.objectStore('history')
    backup.history.forEach(entry => historyStore.put(entry))
    const sessionsStore = transaction.objectStore('sessions')
    backup.sessions.forEach(entry => sessionsStore.put(entry))
    const questStore = transaction.objectStore('quest_progress')
    backup.questProgress.forEach(entry => questStore.put(entry))
    if (backup.progress) transaction.objectStore('progress').put(backup.progress, 'player')
    const rewardsStore = transaction.objectStore('reward_events')
    backup.rewards.forEach(entry => rewardsStore.put(entry))
    const deletionStore = transaction.objectStore('bank_deletions')
    backup.bankDeletions.forEach(bankId => deletionStore.put({ bankId, deletedAt: new Date().toISOString() }))
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('Backup restore was cancelled.'))
  })
}
