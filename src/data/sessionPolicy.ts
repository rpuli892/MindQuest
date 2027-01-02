export type SignedInRole = 'parent' | 'admin' | 'child'

export const SESSION_ACTIVITY_KEY = 'brain-quest-last-activity'

export function idleTimeoutMs(role: SignedInRole): number {
  return (role === 'child' ? 30 : 60) * 60 * 1000
}

export function hasSessionExpired(lastActivityAt: number, now: number, timeoutMs: number): boolean {
  return Number.isFinite(lastActivityAt) && now - lastActivityAt >= timeoutMs
}
