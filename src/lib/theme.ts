// Light is the default. The choice is kept on this device and applied as a `dark` class
// on <html>. 'system' follows the phone or computer's own setting.
export const THEME_STORAGE_KEY = 'gm-theme'

export type ThemeChoice = 'light' | 'dark' | 'system'

const DARK_QUERY = '(prefers-color-scheme: dark)'

// Runs in <head> before the page paints, so there is no flash of the wrong theme.
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t==='dark'||(t==='system'&&matchMedia('${DARK_QUERY}').matches))document.documentElement.classList.add('dark')}catch(e){}})()`

const listeners = new Set<() => void>()
// Used when storage is blocked, so the choice still works for this visit
let unsavedChoice: ThemeChoice | null = null

export function getThemeChoice(): ThemeChoice {
  if (unsavedChoice) return unsavedChoice
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY)
    return saved === 'dark' || saved === 'system' ? saved : 'light'
  } catch {
    return 'light'
  }
}

export const isDarkNow = () => document.documentElement.classList.contains('dark')

function apply() {
  const choice = getThemeChoice()
  const dark = choice === 'dark' || (choice === 'system' && window.matchMedia(DARK_QUERY).matches)
  document.documentElement.classList.toggle('dark', dark)
  listeners.forEach((l) => l())
}

export function setThemeChoice(choice: ThemeChoice) {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, choice)
    unsavedChoice = null
  } catch {
    unsavedChoice = choice
  }
  apply()
}

// For useSyncExternalStore. While anything is listening, also follow the device's own
// setting and changes made in another tab.
export function subscribeToTheme(cb: () => void) {
  if (listeners.size === 0) {
    window.matchMedia(DARK_QUERY).addEventListener('change', apply)
    window.addEventListener('storage', apply)
  }
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
    if (listeners.size === 0) {
      window.matchMedia(DARK_QUERY).removeEventListener('change', apply)
      window.removeEventListener('storage', apply)
    }
  }
}
