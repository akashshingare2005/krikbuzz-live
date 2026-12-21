import { useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom'
import { useAuth } from './useAuth'

type AuthMode = 'login' | 'signup'

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <span />
      <span />
    </span>
  )
}

function validateForm(
  mode: AuthMode,
  name: string,
  email: string,
  password: string,
): string | null {
  if (mode === 'signup' && name.trim().length < 2) {
    return 'Enter your name (at least 2 characters).'
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return 'Enter a valid email address.'
  }
  if (mode === 'signup') {
    if (password.length < 12 || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
      return 'Use at least 12 characters with uppercase, lowercase, and a number.'
    }
    if (new TextEncoder().encode(password).length > 72) {
      return 'Your password must be no more than 72 bytes.'
    }
  } else if (!password) {
    return 'Enter your password.'
  }
  return null
}

export function AuthPage({ mode }: { mode: AuthMode }) {
  const { user, isLoading, login, signup } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [passwordVisible, setPasswordVisible] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState('')
  const isSignup = mode === 'signup'
  const requestedReturn = (location.state as { from?: string } | null)?.from
  const returnTo =
    requestedReturn?.startsWith('/') && !requestedReturn.startsWith('//')
      ? requestedReturn
      : '/account'

  if (!isLoading && user) {
    return <Navigate to="/account" replace />
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const validationError = validateForm(mode, name, email, password)
    if (validationError) {
      setError(validationError)
      return
    }

    setIsSubmitting(true)
    try {
      if (isSignup) {
        await signup(name.trim(), email.trim(), password)
      } else {
        await login(email.trim(), password)
      }
      navigate(returnTo, { replace: true })
    } catch (submissionError) {
      setError(
        submissionError instanceof Error
          ? submissionError.message
          : 'Unable to authenticate. Please try again.',
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="auth-page min-h-screen bg-ink-950 text-white">
      <div className="mx-auto grid min-h-screen max-w-7xl lg:grid-cols-[1fr_0.9fr]">
        <section className="flex flex-col px-6 py-6 sm:px-10 lg:px-14">
          <Link to="/" className="inline-flex w-fit items-center gap-3" aria-label="Krikbuzz Live home">
            <BrandMark />
            <span className="text-sm font-bold tracking-[0.12em]">
              KRIKBUZZ <span className="text-lime-300">LIVE</span>
            </span>
          </Link>

          <div className="mx-auto my-auto w-full max-w-[420px] py-12">
            <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-lime-300/15 bg-lime-300/[0.06] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.17em] text-lime-200">
              <span className="size-1.5 rounded-full bg-lime-300" />
              Made for the love of cricket
            </div>
            <h1 className="font-display text-4xl font-semibold tracking-[-0.06em] sm:text-5xl">
              {isSignup ? 'Join the game.' : 'Welcome back.'}
            </h1>
            <p className="mt-3 text-sm leading-6 text-white/50">
              {isSignup
                ? 'Create your fan account and stay close to every moment.'
                : 'Sign in to get back to the cricket you love.'}
            </p>

            <form className="mt-9 space-y-5" onSubmit={handleSubmit} noValidate>
              {isSignup && (
                <label className="block text-sm font-medium text-white/80">
                  Your name
                  <input
                    autoComplete="name"
                    className="auth-input mt-2"
                    maxLength={80}
                    name="name"
                    onChange={(event) => setName(event.target.value)}
                    required
                    value={name}
                  />
                </label>
              )}
              <label className="block text-sm font-medium text-white/80">
                Email address
                <input
                  autoComplete="email"
                  className="auth-input mt-2"
                  maxLength={254}
                  name="email"
                  onChange={(event) => setEmail(event.target.value)}
                  required
                  type="email"
                  value={email}
                />
              </label>
              <label className="block text-sm font-medium text-white/80">
                Password
                <span className="relative mt-2 block">
                  <input
                    autoComplete={isSignup ? 'new-password' : 'current-password'}
                    className="auth-input pr-20"
                    maxLength={128}
                    name="password"
                    onChange={(event) => setPassword(event.target.value)}
                    required
                    type={passwordVisible ? 'text' : 'password'}
                    value={password}
                  />
                  <button
                    aria-label={passwordVisible ? 'Hide password' : 'Show password'}
                    className="absolute inset-y-0 right-0 rounded-r-xl px-4 text-xs font-semibold text-white/45 transition hover:text-lime-200 focus-visible:outline-offset-[-3px]"
                    onClick={() => setPasswordVisible((visible) => !visible)}
                    type="button"
                  >
                    {passwordVisible ? 'Hide' : 'Show'}
                  </button>
                </span>
                {isSignup && (
                  <span className="mt-2 block text-xs text-white/40">
                    At least 12 characters with uppercase, lowercase, and a number.
                  </span>
                )}
              </label>

              {error && (
                <p
                  aria-live="polite"
                  className="rounded-xl border border-red-400/20 bg-red-400/[0.08] px-4 py-3 text-sm text-red-200"
                  role="alert"
                >
                  {error}
                </p>
              )}

              <button
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3.5 text-sm font-bold text-ink-950 transition hover:bg-lime-200 disabled:cursor-not-allowed disabled:opacity-60"
                disabled={isSubmitting || isLoading}
                type="submit"
              >
                {isSubmitting
                  ? 'Please wait…'
                  : isSignup
                    ? 'Create fan account'
                    : 'Sign in'}
              </button>
            </form>

            <p className="mt-7 text-center text-sm text-white/50">
              {isSignup ? 'Already have an account?' : 'New to Krikbuzz Live?'}{' '}
              <Link
                className="font-semibold text-lime-300 transition hover:text-lime-200"
                to={isSignup ? '/login' : '/signup'}
              >
                {isSignup ? 'Sign in' : 'Create an account'}
              </Link>
            </p>
            <p className="mt-8 text-center text-xs leading-5 text-white/30">
              Your account is protected with encrypted password storage and signed sessions.
            </p>
          </div>

          <p className="text-xs text-white/30">© {new Date().getFullYear()} Krikbuzz Live</p>
        </section>

        <aside className="auth-aside relative hidden overflow-hidden border-l border-white/[0.07] p-12 lg:flex lg:flex-col lg:justify-end">
          <div className="auth-stadium absolute inset-0" />
          <div className="auth-ball absolute left-1/2 top-[38%] size-52 -translate-x-1/2 -translate-y-1/2 rounded-full">
            <span />
          </div>
          <div className="relative z-[1] mb-8 max-w-lg">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-lime-300">Every ball matters</p>
            <h2 className="mt-4 font-display text-5xl font-medium leading-[1.05] tracking-[-0.06em]">
              The game is better when you&apos;re in it.
            </h2>
            <p className="mt-4 max-w-md text-sm leading-6 text-white/50">
              Find your place in a community built around the moments, rivalries, and rituals that
              make cricket unforgettable.
            </p>
          </div>
        </aside>
      </div>
    </main>
  )
}
