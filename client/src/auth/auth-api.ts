export interface AuthUser {
  id: string
  name: string
  email: string
  role: 'fan' | 'admin'
}

interface AuthResponse {
  token: string
  user: AuthUser
}

interface ApiErrorResponse {
  error?: string
}

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

const TOKEN_KEY = 'krikbuzz.accessToken'
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? ''

export function readAccessToken(): string | null {
  return window.localStorage.getItem(TOKEN_KEY)
}

export function saveAccessToken(token: string): void {
  window.localStorage.setItem(TOKEN_KEY, token)
}

export function clearAccessToken(): void {
  window.localStorage.removeItem(TOKEN_KEY)
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = readAccessToken()
  const response = await fetch(`${API_BASE_URL}/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init.headers,
    },
  })

  const body = (await response.json().catch(() => null)) as
    | (ApiErrorResponse & T)
    | null

  if (!response.ok) {
    throw new ApiError(
      body && typeof body.error === 'string' ? body.error : 'Request failed',
      response.status,
    )
  }

  if (!body) {
    throw new ApiError('The server returned an invalid response', response.status)
  }

  return body
}

export const authApi = {
  async signup(name: string, email: string, password: string): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/signup', {
      method: 'POST',
      body: JSON.stringify({ name, email, password }),
    })
  },

  async login(email: string, password: string): Promise<AuthResponse> {
    return request<AuthResponse>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    })
  },

  async me(): Promise<{ user: AuthUser }> {
    return request<{ user: AuthUser }>('/auth/me')
  },
}
