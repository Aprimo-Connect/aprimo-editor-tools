"use client"

export interface ImportedProfile {
  id: string
  name: string
  environment: string
  clientId: string
  clientSecret: string
}

// The full list loaded from a spreadsheet lives in memory only: it is never
// written to localStorage or sessionStorage and is gone on page reload.
let list: ImportedProfile[] = []
const listeners = new Set<() => void>()

export function getImportedProfiles(): ImportedProfile[] {
  return list
}

export function setImportedProfiles(next: ImportedProfile[]) {
  list = next
  listeners.forEach((fn) => fn())
}

export function subscribeImportedProfiles(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

// Only the profile the user actually connects with is kept in sessionStorage
// (cleared when the tab closes), so it survives the OAuth redirect.
const SELECTED_KEY = "aprimo_selected_imported_profile"

export function getSelectedImportedProfile(): ImportedProfile | null {
  try {
    const raw = sessionStorage.getItem(SELECTED_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function setSelectedImportedProfile(profile: ImportedProfile | null) {
  if (profile) sessionStorage.setItem(SELECTED_KEY, JSON.stringify(profile))
  else sessionStorage.removeItem(SELECTED_KEY)
}

/** In-memory list plus the persisted selection, de-duplicated by id. */
export function getAllImportedProfiles(): ImportedProfile[] {
  const selected = getSelectedImportedProfile()
  if (!selected || list.some((p) => p.id === selected.id)) return list
  return [...list, selected]
}
