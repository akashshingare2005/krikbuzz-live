import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from './useAuth'

export function AccountPage() {
  const { user, logout } = useAuth()
  const navigate = useNavigate()

  function handleLogout() {
    logout()
    navigate('/', { replace: true })
  }

  if (!user) return null

  return (
    <main className="flex min-h-screen items-center justify-center bg-ink-950 px-6 text-white">
      <section className="w-full max-w-lg rounded-3xl border border-white/10 bg-white/[0.03] p-8 sm:p-10">
        <Link to="/" className="text-xs font-bold tracking-[0.16em] text-lime-300">
          KRIKBUZZ LIVE
        </Link>
        <p className="mt-10 text-xs font-semibold uppercase tracking-[0.18em] text-white/40">
          Your account
        </p>
        <h1 className="mt-3 font-display text-4xl font-semibold tracking-[-0.05em]">
          Welcome, {user.name}.
        </h1>
        <dl className="mt-8 space-y-4 border-y border-white/10 py-6 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-white/45">Email</dt>
            <dd className="text-right">{user.email}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-white/45">Role</dt>
            <dd className="capitalize">{user.role}</dd>
          </div>
        </dl>
        <button
          className="mt-7 rounded-full border border-white/15 px-5 py-2.5 text-sm font-semibold transition hover:border-lime-300/50 hover:text-lime-200"
          onClick={handleLogout}
          type="button"
        >
          Sign out
        </button>
      </section>
    </main>
  )
}
