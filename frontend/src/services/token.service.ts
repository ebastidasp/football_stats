import { readExpiry } from '../utils/jwt'

const storageKey = 'football-stats.access-token'
type Session = { id: string; expiry: number; expired: boolean }
let snapshot: { token: string; session: Session } | null = null
const listeners = new Set<() => void>()

function createSnapshot(token: string) {
  const expiry = readExpiry(token)
  return { token, session: { id: crypto.randomUUID(), expiry, expired: expiry <= Date.now() } }
}

function getSession() {
  const token = localStorage.getItem(storageKey)
  if (token !== (snapshot?.token ?? null)) snapshot = token === null ? null : createSnapshot(token)
  return snapshot?.session ?? null
}

function notify() {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

async function updateStorage<T>(update: () => T) {
  // Serialize writes across tabs where supported so compare-and-remove cannot race a sign-in.
  return navigator.locks ? navigator.locks.request(storageKey, update) : update()
}

export const tokenService = {
  getSession,
  subscribe,
  requireAccessToken(sessionId: string | undefined) {
    // Always compare with storage: a tab can replace the token before its storage event arrives.
    const session = getSession()
    if (session && session.id === sessionId && session.expiry > Date.now() && snapshot) return snapshot.token
    notify()
    throw new DOMException('The session is no longer active.', 'AbortError')
  },
  save(token: string, signal: AbortSignal, onSaved: (session: Session) => void) {
    return updateStorage(() => {
      signal.throwIfAborted()
      const next = createSnapshot(token)
      if (next.session.expired) return false
      localStorage.setItem(storageKey, token)
      snapshot = next
      onSaved(next.session)
      return true
    })
  },
  clear(sessionId: string) {
    return updateStorage(() => {
      if (getSession()?.id === sessionId) {
        localStorage.removeItem(storageKey)
        snapshot = null
      }
      notify()
    })
  },
}
