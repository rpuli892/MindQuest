import type { PlayerProgress, QuestionBank } from '../types'
import { getActivePlayerId, LOCAL_PRIMARY_PLAYER_ID } from './playerProfiles'

const DB_NAME = 'brain-quest'
const DB_VERSION = 8

export type ActivityKind = 'sign-in' | 'sign-out' | 'session-expired' | 'sync-failed' | 'quest-completed' | 'app-error' | 'password-reset'
export type ActivityRole = 'parent' | 'admin' | 'child' | 'local' | 'system'

export interface ActivityEntry {
  id: string
  occurredAt: string
  kind: ActivityKind
  role: ActivityRole
  appVersion: string
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let blocked = false
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = event => {
      const db = request.result
      if (!db.objectStoreNames.contains('banks')) db.createObjectStore('banks', { keyPath: 'bankId' })
      if (!db.objectStoreNames.contains('scoped_banks')) {
        const store = db.createObjectStore('scoped_banks', { keyPath: ['localOwnerId', 'bankId'] })
        store.createIndex('localOwnerId', 'localOwnerId')
      }
      if (!db.objectStoreNames.contains('history')) db.createObjectStore('history', { keyPath: 'id' })
      const historyStore = request.transaction!.objectStore('history')
      if (!historyStore.indexNames.contains('sessionQuestion')) historyStore.createIndex('sessionQuestion', ['sessionId', 'questionId'], { unique: true })
      if (!historyStore.indexNames.contains('playerId')) historyStore.createIndex('playerId', 'playerId')
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' })
      const sessionStore = request.transaction!.objectStore('sessions')
      if (!sessionStore.indexNames.contains('playerId')) sessionStore.createIndex('playerId', 'playerId')
      if (!db.objectStoreNames.contains('progress')) db.createObjectStore('progress')
      if (!db.objectStoreNames.contains('quest_progress')) db.createObjectStore('quest_progress', { keyPath: 'nodeId' })
      if (!db.objectStoreNames.contains('reward_events')) db.createObjectStore('reward_events', { keyPath: 'source' })
      if (!db.objectStoreNames.contains('quest_progress_by_player')) {
        const store = db.createObjectStore('quest_progress_by_player', { keyPath: ['playerId', 'nodeId'] })
        store.createIndex('playerId', 'playerId')
      }
      if (!db.objectStoreNames.contains('reward_events_by_player')) {
        const store = db.createObjectStore('reward_events_by_player', { keyPath: ['playerId', 'source'] })
        store.createIndex('playerId', 'playerId')
      }
      if (!db.objectStoreNames.contains('pending_player_resets')) db.createObjectStore('pending_player_resets', { keyPath: 'playerId' })
      if (!db.objectStoreNames.contains('bank_deletions')) db.createObjectStore('bank_deletions', { keyPath: 'bankId' })
      if (!db.objectStoreNames.contains('scoped_bank_deletions')) {
        const store = db.createObjectStore('scoped_bank_deletions', { keyPath: ['localOwnerId', 'bankId'] })
        store.createIndex('localOwnerId', 'localOwnerId')
      }
      if (!db.objectStoreNames.contains('activity_log')) {
        const store = db.createObjectStore('activity_log', { keyPath: 'id' })
        store.createIndex('occurredAt', 'occurredAt')
      }
      if ((event as IDBVersionChangeEvent).oldVersion < 5) {
        const transaction = request.transaction!
        const migratePlayerRecords = (storeName: string, destinationName?: string) => {
          const source = transaction.objectStore(storeName)
          const destination = destinationName ? transaction.objectStore(destinationName) : undefined
          const cursorRequest = source.openCursor()
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result
            if (!cursor) return
            const record = { ...cursor.value, playerId: cursor.value.playerId ?? LOCAL_PRIMARY_PLAYER_ID }
            if (destination) destination.put(record)
            else cursor.update(record)
            cursor.continue()
          }
        }
        migratePlayerRecords('history')
        migratePlayerRecords('sessions')
        migratePlayerRecords('quest_progress', 'quest_progress_by_player')
        migratePlayerRecords('reward_events', 'reward_events_by_player')
        const progressStore = transaction.objectStore('progress')
        const legacyProgress = progressStore.get('player')
        legacyProgress.onsuccess = () => {
          if (legacyProgress.result) progressStore.put(legacyProgress.result, LOCAL_PRIMARY_PLAYER_ID)
        }
      }
      if ((event as IDBVersionChangeEvent).oldVersion < 8) {
        const transaction = request.transaction!
        const migrateScopedRecords = (storeName: string, ownerId = 'local') => {
          const cursorRequest = transaction.objectStore(storeName).openCursor()
          cursorRequest.onsuccess = () => {
            const cursor = cursorRequest.result
            if (!cursor) return
            transaction.objectStore(storeName === 'banks' ? 'scoped_banks' : 'scoped_bank_deletions')
              .put({ ...cursor.value, localOwnerId: ownerId })
            cursor.continue()
          }
        }
        migrateScopedRecords('banks')
        migrateScopedRecords('bank_deletions')
      }
    }
    request.onblocked = () => {
      blocked = true
      reject(new Error('Close other Brain Quest tabs, then reload to update local data.'))
    }
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = () => db.close()
      if (blocked) db.close()
      else resolve(db)
    }
    request.onerror = () => reject(request.error)
  })
}

export async function recordActivity(
  kind: ActivityKind,
  role: ActivityRole,
  appVersion: string
): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('activity_log', 'readwrite')
    const store = transaction.objectStore('activity_log')
    store.put({
      id: crypto.randomUUID(),
      occurredAt: new Date().toISOString(),
      kind,
      role,
      appVersion,
    } satisfies ActivityEntry)
    const entries = store.getAll()
    entries.onsuccess = () => {
      const ordered = (entries.result as ActivityEntry[])
        .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))
      for (const entry of ordered.slice(300)) store.delete(entry.id)
    }
    entries.onerror = () => transaction.abort()
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('Activity log could not be saved.'))
  })
}

export async function listActivityLog(): Promise<ActivityEntry[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('activity_log', 'readonly').objectStore('activity_log').getAll()
    request.onsuccess = () => resolve((request.result as ActivityEntry[])
      .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt)))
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

export async function saveBank(bank: QuestionBank, localOwnerId = 'local'): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['scoped_banks', 'scoped_bank_deletions'], 'readwrite')
    let blockedReason: Error | undefined
    const store = transaction.objectStore('scoped_banks')
    const existingShared = store.get(['shared', bank.bankId])
    existingShared.onsuccess = () => {
      if (existingShared.result?.isShared) {
        blockedReason = new Error('Shared question banks cannot be replaced by a parent account.')
        transaction.abort()
        return
      }
      const existing = store.get([localOwnerId, bank.bankId])
      existing.onsuccess = () => {
        if (existing.result?.isShared) {
          blockedReason = new Error('Shared question banks cannot be replaced by a parent account.')
          transaction.abort()
          return
        }
        store.put({ ...bank, localOwnerId, importedAt: new Date().toISOString(), cloudSynced: false })
        transaction.objectStore('scoped_bank_deletions').delete([localOwnerId, bank.bankId])
      }
      existing.onerror = () => {
        blockedReason = new Error('Could not check whether this question bank is shared.')
        transaction.abort()
      }
    }
    existingShared.onerror = () => {
      blockedReason = new Error('Could not check whether this question bank is shared.')
      transaction.abort()
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(blockedReason ?? transaction.error)
    transaction.onabort = () => reject(blockedReason ?? transaction.error ?? new Error('Question bank save was aborted.'))
  })
}
export async function listBanks(localOwnerId?: string): Promise<QuestionBank[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const store = db.transaction('scoped_banks', 'readonly').objectStore('scoped_banks')
    if (!localOwnerId) {
      const request = store.getAll()
      request.onsuccess = () => resolve(request.result as QuestionBank[])
      request.onerror = () => reject(request.error)
      return
    }
    const ownerRequest = store.index('localOwnerId').getAll(IDBKeyRange.only(localOwnerId))
    const sharedRequest = store.index('localOwnerId').getAll(IDBKeyRange.only('shared'))
    let ownerBanks: QuestionBank[] | undefined
    let sharedBanks: QuestionBank[] | undefined
    const complete = () => {
      if (!ownerBanks || !sharedBanks) return
      const byBankId = new Map<string, QuestionBank>()
      for (const bank of [...sharedBanks, ...ownerBanks]) byBankId.set(bank.bankId, bank)
      resolve([...byBankId.values()])
    }
    ownerRequest.onsuccess = () => { ownerBanks = ownerRequest.result as QuestionBank[]; complete() }
    sharedRequest.onsuccess = () => { sharedBanks = sharedRequest.result as QuestionBank[]; complete() }
    ownerRequest.onerror = () => reject(ownerRequest.error)
    sharedRequest.onerror = () => reject(sharedRequest.error)
  })
}
export async function claimLocalBanks(localOwnerId: string): Promise<void> {
  const claimKey = 'brain-quest-local-banks-claimed-by'
  const claimedBy = localStorage.getItem(claimKey)
  if (claimedBy && claimedBy !== localOwnerId) return
  const localBanks = await listBanks('local')
  const localDeletions = await listPendingBankDeletions('local')
  if (!claimedBy) localStorage.setItem(claimKey, localOwnerId)
  for (const bank of localBanks) {
    if (bank.localOwnerId !== 'local') continue
    const targetOwnerId = bank.isShared ? 'shared' : localOwnerId
    const familyBanks = await listBanks(targetOwnerId)
    if (familyBanks.some(existing => existing.bankId === bank.bankId)) continue
    await tx('scoped_banks', 'readwrite', store => store.put({ ...bank, localOwnerId: targetOwnerId }))
    await tx('scoped_banks', 'readwrite', store => store.delete(['local', bank.bankId]))
  }
  for (const bankId of localDeletions) {
    await tx('scoped_bank_deletions', 'readwrite', store =>
      store.put({ localOwnerId, bankId, deletedAt: new Date().toISOString() }))
    await tx('scoped_bank_deletions', 'readwrite', store => store.delete(['local', bankId]))
  }
}
export async function updateBankSyncStatus(bankId: string, cloudSynced: boolean, localOwnerId = 'local'): Promise<void> {
  const banks = await listBanks(localOwnerId)
  const bank = banks.find(item => item.bankId === bankId && item.localOwnerId === localOwnerId)
  if (bank) await tx('scoped_banks', 'readwrite', store => store.put({ ...bank, cloudSynced }))
}
export async function cacheCloudBank(bank: QuestionBank, cloudVersion: number, localOwnerId = 'shared'): Promise<void> {
  await tx('scoped_banks', 'readwrite', store => store.put({ ...bank, localOwnerId, cloudSynced: true, cloudVersion }))
}
export async function removeCachedCloudBank(bankId: string, localOwnerId = 'shared'): Promise<void> {
  await tx('scoped_banks', 'readwrite', store => store.delete([localOwnerId, bankId]))
}
export async function deleteBank(bankId: string, localOwnerId = 'local'): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['scoped_banks', 'scoped_bank_deletions'], 'readwrite')
    let blockedReason: Error | undefined
    const bankStore = transaction.objectStore('scoped_banks')
    const existingShared = bankStore.get(['shared', bankId])
    existingShared.onsuccess = () => {
      const existing = bankStore.get([localOwnerId, bankId])
      existing.onsuccess = () => {
        if (existingShared.result?.isShared || existing.result?.isShared) {
          blockedReason = new Error('Shared question banks cannot be deleted by a parent account.')
          transaction.abort()
          return
        }
        bankStore.delete([localOwnerId, bankId])
        transaction.objectStore('scoped_bank_deletions').put({
          localOwnerId, bankId, deletedAt: new Date().toISOString()
        })
      }
      existing.onerror = () => {
        blockedReason = new Error('Could not check whether this question bank is shared.')
        transaction.abort()
      }
    }
    existingShared.onerror = () => {
      blockedReason = new Error('Could not check whether this question bank is shared.')
      transaction.abort()
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(blockedReason ?? transaction.error)
    transaction.onabort = () => reject(blockedReason ?? transaction.error ?? new Error('Question bank deletion was aborted.'))
  })
}
export async function listPendingBankDeletions(localOwnerId?: string): Promise<string[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const store = db.transaction('scoped_bank_deletions', 'readonly').objectStore('scoped_bank_deletions')
    const request = localOwnerId
      ? store.index('localOwnerId').getAll(IDBKeyRange.only(localOwnerId))
      : store.getAll()
    request.onsuccess = () => resolve((request.result as { bankId: string }[]).map(item => item.bankId))
    request.onerror = () => reject(request.error)
  })
}
export async function acknowledgeBankDeletion(bankId: string, localOwnerId = 'local'): Promise<void> {
  await tx('scoped_bank_deletions', 'readwrite', store => store.delete([localOwnerId, bankId]))
}
export async function saveHistory(entry: { id: string; [key: string]: unknown }): Promise<boolean> {
  try {
    await tx('history', 'readwrite', store => store.add({ ...entry, playerId: entry.playerId ?? getActivePlayerId() }))
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'ConstraintError') return false
    throw error
  }
}

  export async function saveAttemptWithReward(
      entry: { id: string; sessionId: string; questionId: string; [key: string]: unknown },
    rewardSource: string | undefined,
    rewardXp: number,
    playerId = getActivePlayerId()
  ): Promise<{ inserted: boolean; xpEarned: number; rewardEventId?: string }> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(['history', 'reward_events_by_player'], 'readwrite')
      const historyStore = transaction.objectStore('history')
      const rewardStore = transaction.objectStore('reward_events_by_player')
      let inserted = false
      let xpEarned = 0
      let rewardEventId: string | undefined
      const existingAttempt = historyStore.index('sessionQuestion').get([entry.sessionId, entry.questionId])
      existingAttempt.onsuccess = () => {
        if (existingAttempt.result) return
        const storeEntry = (xp: number, rewardId?: string) => {
          historyStore.add({ ...entry, playerId, xpEarned: xp, rewardEventId: rewardId })
          inserted = true
          xpEarned = xp
          rewardEventId = rewardId
        }
        if (!rewardSource || rewardXp <= 0) {
          storeEntry(0)
          return
        }
        const existingReward = rewardStore.get([playerId, rewardSource])
        existingReward.onsuccess = () => {
          if (existingReward.result) storeEntry(0, existingReward.result.eventId)
          else {
            const eventId = crypto.randomUUID()
            rewardStore.add({ playerId, source: rewardSource, xp: rewardXp, eventId, createdAt: new Date().toISOString(), cloudSynced: false })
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
export async function getHistory(playerId = getActivePlayerId()): Promise<unknown[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('history', 'readonly').objectStore('history').getAll()
    request.onsuccess = () => resolve((request.result as Record<string, unknown>[])
      .filter(item => (item.playerId ?? LOCAL_PRIMARY_PLAYER_ID) === playerId)
      .sort((left, right) =>
      String(left.at ?? '').localeCompare(String(right.at ?? ''))
    ))
    request.onerror = () => reject(request.error)
  })
}
export async function repairLegacyAttemptBankIds(playerId = getActivePlayerId(), localOwnerId?: string): Promise<number> {
  const [banks, historyResult] = await Promise.all([listBanks(localOwnerId), getHistory(playerId)])
  const history = historyResult as Record<string, unknown>[]
  const bankMatches = new Map<string, Set<string>>()
  for (const bank of banks) {
    for (const question of bank.questions) {
      const matches = bankMatches.get(question.id) ?? new Set<string>()
      matches.add(bank.bankId)
      bankMatches.set(question.id, matches)
    }
  }
  let repaired = 0
  for (const entry of history) {
    if (entry.bankId !== 'brain-quest-core' || entry.cloudSynced || typeof entry.questionId !== 'string') continue
    const matches = bankMatches.get(entry.questionId)
    if (matches?.size !== 1) continue
    await tx('history', 'readwrite', store => store.put({ ...entry, bankId: [...matches][0] }))
    repaired += 1
  }
  return repaired
}
export async function repairLegacyAttemptCloudEventIds(playerId = getActivePlayerId()): Promise<number> {
  const history = await getHistory(playerId) as Record<string, unknown>[]
  let repaired = 0
  for (const entry of history) {
    if (entry.cloudSynced || typeof entry.sessionId !== 'string') continue
    const cloudEventId = typeof entry.cloudEventId === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(entry.cloudEventId)
      ? entry.cloudEventId
      : entry.id
    if (typeof cloudEventId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cloudEventId)) {
      throw new Error('A pending answer has no valid sync ID. Its local data has been preserved.')
    }
    if (entry.cloudEventId === cloudEventId) continue
    await tx('history', 'readwrite', store => store.put({ ...entry, cloudEventId }))
    repaired += 1
  }
  return repaired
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
export async function markSessionSynced(id: string): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('sessions', 'readwrite')
    const store = transaction.objectStore('sessions')
    const request = store.get(id)
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, cloudSynced: true })
    }
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function cacheCloudHistory(entry: Record<string, unknown>, playerId = getActivePlayerId()): Promise<void> {
  const id = entry.id
  if (typeof id !== 'string') throw new Error('Cloud history record is missing its ID.')
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('history', 'readwrite')
    const store = transaction.objectStore('history')
    const request = store.get(id)
    request.onsuccess = () => store.put({
      ...request.result,
      ...entry,
      playerId,
      cloudSynced: true,
      reviewedAt: request.result?.reviewedAt
    })
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function markAttemptReviewed(id: string, reviewed: boolean): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('history', 'readwrite')
    const store = transaction.objectStore('history')
    const request = store.get(id)
    request.onsuccess = () => {
      if (!request.result) return
      const { reviewedAt: _reviewedAt, ...entry } = request.result
      store.put(reviewed ? { ...entry, reviewedAt: new Date().toISOString() } : entry)
    }
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}
export async function saveProgress(progress: PlayerProgress, playerId = getActivePlayerId()): Promise<void> {
  await tx('progress', 'readwrite', store => store.put(progress, playerId))
}
export async function getProgress(playerId = getActivePlayerId()): Promise<PlayerProgress | undefined> {
  return tx('progress', 'readonly', store => store.get(playerId))
}
export async function claimReward(source: string, xp: number, playerId = getActivePlayerId()): Promise<boolean> {
  try {
    await tx('reward_events_by_player', 'readwrite', store =>
      store.add({ playerId, source, xp, eventId: crypto.randomUUID(), createdAt: new Date().toISOString(), cloudSynced: false }))
    return true
  } catch (error) {
    if (error instanceof DOMException && error.name === 'ConstraintError') return false
    throw error
  }
}

  export async function listPendingRewards(playerId = getActivePlayerId()): Promise<{ source: string; xp: number; eventId: string }[]> {
    const db = await openDb()
    return new Promise((resolve, reject) => {
      const request = db.transaction('reward_events_by_player', 'readonly').objectStore('reward_events_by_player').index('playerId').getAll(IDBKeyRange.only(playerId))
      request.onsuccess = () => resolve(request.result.filter(item => !item.cloudSynced))
      request.onerror = () => reject(request.error)
    })
  }
  export async function markRewardSynced(source: string, playerId = getActivePlayerId()): Promise<void> {
    const db = await openDb()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('reward_events_by_player', 'readwrite')
      const store = transaction.objectStore('reward_events_by_player')
      const request = store.get([playerId, source])
      request.onsuccess = () => { if (request.result) store.put({ ...request.result, cloudSynced: true }) }
      request.onerror = () => reject(request.error)
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
    })
  }
export async function saveQuestProgress(nodeId: string, status: string, playerId = getActivePlayerId()): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('quest_progress_by_player', 'readwrite')
    const store = transaction.objectStore('quest_progress_by_player')
    const request = store.get([playerId, nodeId])
    request.onsuccess = () => {
      const previous = request.result
      store.put({
        ...previous,
        playerId,
        nodeId,
        status,
        cloudSynced: false,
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
  localActivityDate?: string
  attempted: number
  correct: number
  xpEarned: number
}, playerId = getActivePlayerId()): Promise<void> {
  await tx('sessions', 'readwrite', store => store.put({ ...session, playerId, cloudSynced: false }))
}
export async function cacheCloudSession(session: Record<string, unknown>, playerId = getActivePlayerId()): Promise<void> {
  await tx('sessions', 'readwrite', store => store.put({ ...session, playerId, cloudSynced: true }))
}
export async function listSessionResults(playerId = getActivePlayerId()): Promise<Record<string, unknown>[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('sessions', 'readonly').objectStore('sessions').index('playerId').getAll(IDBKeyRange.only(playerId))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function listQuestProgress(playerId = getActivePlayerId()): Promise<{ nodeId: string; status: string; completedAt?: string }[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('quest_progress_by_player', 'readonly').objectStore('quest_progress_by_player').index('playerId').getAll(IDBKeyRange.only(playerId))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
export async function cacheCloudQuestProgress(progress: { nodeId: string; status: string; completedAt?: string }, playerId = getActivePlayerId()): Promise<void> {
  await tx('quest_progress_by_player', 'readwrite', store => store.put({ ...progress, playerId, cloudSynced: true }))
}
export async function markQuestProgressSynced(nodeId: string, playerId = getActivePlayerId()): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('quest_progress_by_player', 'readwrite')
    const store = transaction.objectStore('quest_progress_by_player')
    const request = store.get([playerId, nodeId])
    request.onsuccess = () => {
      if (request.result) store.put({ ...request.result, cloudSynced: true })
    }
    request.onerror = () => reject(request.error)
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
  })
}

function deletePlayerEntries(store: IDBObjectStore, playerId: string): void {
  const cursorRequest = store.index('playerId').openCursor(IDBKeyRange.only(playerId))
  cursorRequest.onsuccess = () => {
    const cursor = cursorRequest.result
    if (!cursor) return
    cursor.delete()
    cursor.continue()
  }
}

export async function resetLocalPlayerData(playerId = getActivePlayerId(), syncRequired = false): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['history', 'sessions', 'progress', 'quest_progress_by_player', 'reward_events_by_player', 'pending_player_resets'], 'readwrite')
    deletePlayerEntries(transaction.objectStore('history'), playerId)
    deletePlayerEntries(transaction.objectStore('sessions'), playerId)
    transaction.objectStore('progress').delete(playerId)
    deletePlayerEntries(transaction.objectStore('quest_progress_by_player'), playerId)
    deletePlayerEntries(transaction.objectStore('reward_events_by_player'), playerId)
    if (syncRequired) transaction.objectStore('pending_player_resets').put({ playerId, requestedAt: new Date().toISOString() })
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('Player progress reset was cancelled.'))
  })
  if (typeof localStorage !== 'undefined') {
    localStorage.removeItem(`brain-quest-progress:${playerId}`)
    localStorage.removeItem('brain-quest-progress')
  }
}

export async function listPendingPlayerResets(): Promise<string[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('pending_player_resets', 'readonly').objectStore('pending_player_resets').getAllKeys()
    request.onsuccess = () => resolve(request.result.map(String))
    request.onerror = () => reject(request.error)
  })
}

export async function getPendingSyncCount(localOwnerId: string, playerId: string): Promise<number> {
  const [history, sessions, questProgress, rewards, banks, deletions, resets] = await Promise.all([
    getHistory(playerId) as Promise<Record<string, unknown>[]>,
    listSessionResults(playerId),
    listQuestProgress(playerId) as Promise<(Record<string, unknown> & { nodeId: string })[]>,
    listPendingRewards(playerId),
    listBanks(localOwnerId),
    listPendingBankDeletions(localOwnerId),
    listPendingPlayerResets()
  ])
  return history.filter(entry => !entry.cloudSynced).length
    + sessions.filter(entry => !entry.cloudSynced).length
    + questProgress.filter(entry => !entry.cloudSynced).length
    + rewards.length
    + banks.filter(bank => bank.localOwnerId === localOwnerId && !bank.cloudSynced).length
    + deletions.length
    + Number(resets.includes(playerId))
}

export async function acknowledgePlayerReset(playerId: string): Promise<void> {
  await tx('pending_player_resets', 'readwrite', store => store.delete(playerId))
}

export async function moveLocalPlayerData(fromPlayerId: string, toPlayerId: string): Promise<void> {
  if (fromPlayerId === toPlayerId) return
  const [history, sessions, questProgress, rewards] = await Promise.all([
    getHistory(fromPlayerId),
    listSessionResults(fromPlayerId),
    listQuestProgress(fromPlayerId),
    listRewards(fromPlayerId)
  ])
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['history', 'sessions', 'progress', 'quest_progress_by_player', 'reward_events_by_player'], 'readwrite')
    const moveEntries = (
      storeName: string,
      records: Record<string, unknown>[],
      sourceKey: (record: Record<string, unknown>) => IDBValidKey,
      targetKey: (record: Record<string, unknown>) => IDBValidKey,
      sameKey = false,
      merge?: (source: Record<string, unknown>, target: Record<string, unknown> | undefined) => Record<string, unknown>
    ) => {
      const store = transaction.objectStore(storeName)
      records.forEach(source => {
        if (sameKey) {
          store.put({ ...source, playerId: toPlayerId })
          return
        }
        const targetRequest = store.get(targetKey(source))
        targetRequest.onsuccess = () => {
          const target = targetRequest.result as Record<string, unknown> | undefined
          if (!target) store.put(merge ? merge(source, target) : { ...source, playerId: toPlayerId })
          else if (merge) store.put(merge(source, target))
          store.delete(sourceKey(source))
        }
      })
    }
    moveEntries('history', history as Record<string, unknown>[], record => String(record.id), record => String(record.id), true)
    moveEntries('sessions', sessions, record => String(record.id), record => String(record.id), true)
    moveEntries('quest_progress_by_player', questProgress as Record<string, unknown>[],
      record => [fromPlayerId, String(record.nodeId)], record => [toPlayerId, String(record.nodeId)], false, (source, target) => {
      const order = ['locked', 'available', 'in_progress', 'completed', 'mastered']
      return {
        ...(target ?? source),
        playerId: toPlayerId,
        status: order.indexOf(String(source.status)) > order.indexOf(String(target?.status)) ? source.status : target?.status ?? source.status,
        completedAt: target?.completedAt ?? source.completedAt,
        masteredAt: target?.masteredAt ?? source.masteredAt
      }
    })
    moveEntries('reward_events_by_player', rewards, record => [fromPlayerId, String(record.source)], record => [toPlayerId, String(record.source)])
    const progressStore = transaction.objectStore('progress')
    const oldProgress = progressStore.get(fromPlayerId)
    oldProgress.onsuccess = () => {
      const targetProgress = progressStore.get(toPlayerId)
      targetProgress.onsuccess = () => {
        if (oldProgress.result && !targetProgress.result) progressStore.put(oldProgress.result, toPlayerId)
        progressStore.delete(fromPlayerId)
      }
    }
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('Local player data could not be migrated.'))
  })
}

export async function exportLocalBackup(localOwnerId = 'local'): Promise<{
  schemaVersion: '1.0'
  exportedAt: string
  playerId: string
  banks: QuestionBank[]
  history: unknown[]
  sessions: Record<string, unknown>[]
  questProgress: { nodeId: string; status: string; completedAt?: string }[]
  progress?: PlayerProgress
  rewards: Record<string, unknown>[]
  bankDeletions: string[]
}> {
  const playerId = getActivePlayerId()
  return {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    playerId,
    banks: await listBanks(localOwnerId),
    history: await getHistory(playerId),
    sessions: await listSessionResults(playerId),
    questProgress: await listQuestProgress(playerId),
    progress: await getProgress(playerId),
    rewards: await listRewards(playerId),
    bankDeletions: await listPendingBankDeletions(localOwnerId)
  }
}

async function listRewards(playerId = getActivePlayerId()): Promise<Record<string, unknown>[]> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const request = db.transaction('reward_events_by_player', 'readonly').objectStore('reward_events_by_player').index('playerId').getAll(IDBKeyRange.only(playerId))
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
}, playerId = getActivePlayerId(), localOwnerId = 'local'): Promise<void> {
  const db = await openDb()
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction(['scoped_banks', 'history', 'sessions', 'progress', 'quest_progress_by_player', 'reward_events_by_player', 'scoped_bank_deletions', 'pending_player_resets'], 'readwrite')
    const banksStore = transaction.objectStore('scoped_banks')
    const banksCursor = banksStore.index('localOwnerId').openCursor(IDBKeyRange.only(localOwnerId))
    banksCursor.onsuccess = () => {
      const cursor = banksCursor.result
      if (cursor) { cursor.delete(); cursor.continue() }
    }
    deletePlayerEntries(transaction.objectStore('history'), playerId)
    deletePlayerEntries(transaction.objectStore('sessions'), playerId)
    transaction.objectStore('progress').delete(playerId)
    deletePlayerEntries(transaction.objectStore('quest_progress_by_player'), playerId)
    deletePlayerEntries(transaction.objectStore('reward_events_by_player'), playerId)
    transaction.objectStore('pending_player_resets').delete(playerId)
    const deletionsStore = transaction.objectStore('scoped_bank_deletions')
    const deletionsCursor = deletionsStore.index('localOwnerId').openCursor(IDBKeyRange.only(localOwnerId))
    deletionsCursor.onsuccess = () => {
      const cursor = deletionsCursor.result
      if (cursor) { cursor.delete(); cursor.continue() }
    }
    backup.banks.filter(bank => !bank.isShared).forEach(bank => banksStore.put({ ...bank, localOwnerId }))
    const historyStore = transaction.objectStore('history')
    backup.history.forEach(entry => historyStore.put({ ...(entry as Record<string, unknown>), playerId }))
    const sessionsStore = transaction.objectStore('sessions')
    backup.sessions.forEach(entry => sessionsStore.put({ ...entry, playerId }))
    const questStore = transaction.objectStore('quest_progress_by_player')
    backup.questProgress.forEach(entry => questStore.put({ ...entry, playerId }))
    if (backup.progress) transaction.objectStore('progress').put(backup.progress, playerId)
    const rewardsStore = transaction.objectStore('reward_events_by_player')
    backup.rewards.forEach(entry => rewardsStore.put({ ...entry, playerId }))
    backup.bankDeletions.forEach(bankId => deletionsStore.put({ localOwnerId, bankId, deletedAt: new Date().toISOString() }))
    transaction.oncomplete = () => resolve()
    transaction.onerror = () => reject(transaction.error)
    transaction.onabort = () => reject(transaction.error ?? new Error('Backup restore was cancelled.'))
  })
}
