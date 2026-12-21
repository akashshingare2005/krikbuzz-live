import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  ApiError,
  authApi,
  clearAccessToken,
  readAccessToken,
  saveAccessToken,
} from './auth-api'
import { AuthContext, type AuthContextValue } from './auth-context'

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthContextValue['user']>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let active = true

    async function restoreSession() {
      const token = readAccessToken()
      if (!token) {
        if (active) setIsLoading(false)
        return
      }

      try {
        const result = await authApi.me()
        if (active) setUser(result.user)
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          clearAccessToken()
        }
      } finally {
        if (active) setIsLoading(false)
      }
    }

    void restoreSession()
    return () => {
      active = false
    }
  }, [])

  const login = useCallback(async (email: string, password: string) => {
    const result = await authApi.login(email, password)
    saveAccessToken(result.token)
    setUser(result.user)
  }, [])

  const signup = useCallback(async (name: string, email: string, password: string) => {
    const result = await authApi.signup(name, email, password)
    saveAccessToken(result.token)
    setUser(result.user)
  }, [])

  const logout = useCallback(() => {
    clearAccessToken()
    setUser(null)
  }, [])

  const value = useMemo(
    () => ({ user, isLoading, login, signup, logout }),
    [user, isLoading, login, signup, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
