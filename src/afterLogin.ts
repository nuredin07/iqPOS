// Where to go once someone signs in: set by tapping a QR alert on the locked screen.
const KEY = "after-login"

export const setAfterLogin = (to: string | null) => (to ? sessionStorage.setItem(KEY, to) : sessionStorage.removeItem(KEY))

export function takeAfterLogin() {
  const to = sessionStorage.getItem(KEY)
  sessionStorage.removeItem(KEY)
  return to
}
