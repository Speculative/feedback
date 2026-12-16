export function createFeedbackDraftStorage(prefix: string) {
  return {
    read<T>(key: string, fallback: T): T {
      try {
        const saved = sessionStorage.getItem(prefix + key)
        return saved === null ? fallback : JSON.parse(saved) as T
      } catch {
        return fallback
      }
    },
    write<T>(key: string, draft: T | null) {
      try {
        if (draft === null) sessionStorage.removeItem(prefix + key)
        else sessionStorage.setItem(prefix + key, JSON.stringify(draft))
      } catch {
        // The editor still works when browser storage is unavailable.
      }
    },
  }
}
