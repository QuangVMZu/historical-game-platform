type PublicProfile = { profile: string; projectId: string; origin: string }
declare const __BROWSER_PROFILES__: PublicProfile[]
export type BrowserProfile = PublicProfile & { local: boolean }

// The proxy cannot choose the environment. Compare its answer with the build's
// public allowlist and the actual browser origin before displaying a login form.
export function validateBrowserProfile(
  data: { profile: string; projectId: string; browserOrigin: string },
  origin: string,
): BrowserProfile {
  const known = __BROWSER_PROFILES__.find((p) => p.origin === origin)
  if (
    !known ||
    known.profile !== data.profile ||
    known.projectId !== data.projectId ||
    data.browserOrigin !== origin
  )
    throw Error('Không đúng môi trường trò chơi. Hãy kiểm tra địa chỉ bằng pnpm.cmd v23:status.')
  return { ...known, local: known.projectId.startsWith('demo-') }
}
