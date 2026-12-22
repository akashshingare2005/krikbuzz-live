import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { AccountPage } from './auth/AccountPage'
import { AuthPage } from './auth/AuthPage'
import { AuthProvider } from './auth/AuthProvider'
import { RequireAuth } from './auth/RequireAuth'
import { LiveDashboard } from './live/LiveDashboard'
import './App.css'

function ArrowIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-4">
      <path
        d="M4.167 10h11.666M10 4.167 15.833 10 10 15.833"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <span />
      <span />
    </span>
  )
}

function LandingPage() {
  return (
    <div className="min-h-screen overflow-hidden bg-ink-950 text-white">
      <header className="relative z-10 mx-auto flex w-full max-w-7xl items-center justify-between px-6 py-6 sm:px-10 lg:px-12">
        <a href="#home" className="flex items-center gap-3" aria-label="Krikbuzz Live home">
          <BrandMark />
          <span className="text-[15px] font-bold tracking-[0.12em]">
            KRIKBUZZ <span className="text-lime-300">LIVE</span>
          </span>
        </a>
        <nav className="hidden items-center gap-9 text-sm text-white/60 md:flex">
          <a className="transition hover:text-white" href="#experience">Experience</a>
          <a className="transition hover:text-white" href="#features">Features</a>
          <a className="transition hover:text-white" href="#about">Our game</a>
        </nav>
        <Link
          to="/live"
          className="inline-flex items-center gap-2 rounded-full border border-white/15 px-4 py-2.5 text-xs font-semibold tracking-wide text-white transition hover:border-lime-300/60 hover:text-lime-200 sm:px-5 sm:text-sm"
        >
          Enter the game <ArrowIcon />
        </Link>
      </header>

      <main id="home">
        <section className="relative isolate mx-auto grid min-h-[650px] max-w-7xl items-center gap-10 px-6 pb-24 pt-12 sm:px-10 lg:min-h-[690px] lg:grid-cols-[1.05fr_0.95fr] lg:px-12 lg:pb-28 lg:pt-4">
          <div className="relative z-[1] max-w-2xl">
            <div className="mb-7 inline-flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.035] px-3.5 py-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/60 sm:text-xs">
              <span className="size-1.5 rounded-full bg-lime-300 shadow-[0_0_12px_2px_rgba(201,255,91,0.5)]" />
              Made for the love of cricket
            </div>
            <h1 className="font-display text-[clamp(3.7rem,8vw,7.4rem)] font-semibold leading-[0.91] tracking-[-0.075em]">
              Feel every
              <br />
              <span className="text-lime-300">moment.</span>
            </h1>
            <p className="mt-7 max-w-lg text-base leading-7 text-white/55 sm:text-lg sm:leading-8">
              The game is more than a score. It&apos;s the edge of your seat, the roar of the crowd,
              and the next ball that changes everything.
            </p>
            <div className="mt-9 flex flex-wrap items-center gap-4">
              <Link
                to="/live"
                className="inline-flex items-center gap-3 rounded-full bg-lime-300 px-6 py-3.5 text-sm font-bold text-ink-950 transition hover:bg-lime-200"
              >
                Discover Krikbuzz <ArrowIcon />
              </Link>
              <a
                href="#features"
                className="px-3 py-3 text-sm font-medium text-white/60 transition hover:text-white"
              >
                Explore the experience
              </a>
            </div>
            <div className="mt-14 flex items-center gap-4 border-t border-white/10 pt-5 text-xs text-white/45">
              <span className="flex -space-x-2">
                <span className="size-7 rounded-full border-2 border-ink-950 bg-gradient-to-br from-lime-200 to-lime-500" />
                <span className="size-7 rounded-full border-2 border-ink-950 bg-gradient-to-br from-orange-200 to-rose-500" />
                <span className="size-7 rounded-full border-2 border-ink-950 bg-gradient-to-br from-sky-200 to-indigo-500" />
              </span>
              <span>A new home for cricket, built for fans everywhere.</span>
            </div>
          </div>

          <div className="hero-art relative mx-auto flex aspect-square w-full max-w-[540px] items-center justify-center lg:translate-x-5">
            <div className="hero-orbit absolute inset-[5%] rounded-full border border-white/[0.08]" />
            <div className="hero-orbit hero-orbit-delayed absolute inset-[16%] rounded-full border border-lime-200/[0.12]" />
            <div className="absolute inset-[26%] rounded-full bg-lime-300/[0.06] blur-3xl" />
            <div className="stadium absolute inset-[8%] overflow-hidden rounded-full border border-white/[0.08]">
              <div className="stadium-glow absolute inset-0" />
              <div className="stadium-roof absolute inset-x-[10%] top-[12%] h-[27%] rounded-[50%] border border-white/10" />
              <div className="stadium-lights absolute inset-x-[17%] top-[21%] flex justify-between">
                <span />
                <span />
                <span />
                <span />
                <span />
              </div>
              <div className="field absolute left-1/2 top-[54%] h-[52%] w-[38%] -translate-x-1/2 -translate-y-1/2 rounded-[50%] border border-lime-100/20">
                <div className="absolute inset-[15%] rounded-[50%] border border-lime-100/15" />
                <div className="absolute left-1/2 top-1/2 h-[24%] w-[12%] -translate-x-1/2 -translate-y-1/2 border-x border-white/25" />
              </div>
              <div className="absolute inset-x-0 bottom-0 h-[35%] bg-gradient-to-t from-ink-950 via-ink-950/60 to-transparent" />
            </div>
            <div className="cricket-ball relative z-[1] flex size-[36%] items-center justify-center rounded-full shadow-[0_25px_100px_rgba(0,0,0,0.55),0_0_70px_rgba(219,70,44,0.2)]">
              <span className="ball-seam" />
              <span className="ball-seam ball-seam-inner" />
            </div>
            <div className="absolute bottom-[13%] left-[5%] flex items-center gap-3 rounded-2xl border border-white/10 bg-ink-900/80 px-4 py-3 shadow-2xl backdrop-blur-md">
              <span className="flex size-9 items-center justify-center rounded-xl bg-lime-300/10 text-lime-300">
                <svg aria-hidden="true" viewBox="0 0 20 20" fill="none" className="size-5">
                  <path d="M3 10h3l2-5 4 10 2-5h3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span>
                <span className="block text-xs font-semibold">Every ball matters</span>
                <span className="mt-0.5 block text-[10px] text-white/45">Stay close to the game</span>
              </span>
            </div>
            <div className="absolute right-[3%] top-[20%] size-2 rounded-full bg-lime-200 shadow-[0_0_20px_5px_rgba(201,255,91,0.45)]" />
            <div className="absolute right-[15%] bottom-[21%] size-1.5 rounded-full bg-orange-300 shadow-[0_0_15px_4px_rgba(255,176,112,0.4)]" />
          </div>

          <div className="pointer-events-none absolute -right-52 top-[10%] -z-[1] size-[620px] rounded-full border border-white/[0.035]" />
          <div className="pointer-events-none absolute -right-36 top-[15%] -z-[1] size-[500px] rounded-full border border-white/[0.035]" />
        </section>

        <section id="experience" className="border-y border-white/[0.08] bg-white/[0.02]">
          <div className="mx-auto grid max-w-7xl gap-12 px-6 py-16 sm:px-10 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20 lg:px-12 lg:py-24">
            <div>
              <p className="section-label">The feeling of the game</p>
              <h2 className="mt-5 max-w-md font-display text-4xl font-medium leading-tight tracking-[-0.05em] sm:text-5xl">
                Closer to cricket.
                <br />
                <span className="text-white/40">Closer to each other.</span>
              </h2>
            </div>
            <div className="grid gap-8 sm:grid-cols-2 sm:gap-x-12">
              <Feature
                number="01"
                title="Stay in the moment"
                description="A focused match-day experience that keeps the action, context, and conversation together."
              />
              <Feature
                number="02"
                title="See the bigger picture"
                description="Follow the details that make every innings, spell, and turning point worth talking about."
              />
              <Feature
                number="03"
                title="Find your people"
                description="Share the highs, the heartbreak, and the rituals that make cricket a game for everyone."
              />
              <Feature
                number="04"
                title="Built for every format"
                description="From a long afternoon at the ground to a last-over finish, make room for every kind of cricket."
              />
            </div>
          </div>
        </section>

        <section id="features" className="mx-auto max-w-7xl px-6 py-20 sm:px-10 lg:px-12 lg:py-28">
          <div className="grid items-end gap-8 md:grid-cols-[1fr_auto]">
            <div>
              <p className="section-label">One game, every angle</p>
              <h2 className="mt-5 max-w-2xl font-display text-4xl font-medium leading-tight tracking-[-0.055em] sm:text-6xl">
                All the detail.
                <span className="text-lime-300"> None of the noise.</span>
              </h2>
            </div>
            <p className="max-w-sm text-sm leading-6 text-white/50">
              A considered space for the parts of cricket fans care about most — designed to grow
              with the game and its community.
            </p>
          </div>
          <div className="mt-12 grid gap-4 md:grid-cols-3">
            <ExperienceCard
              className="feature-card-tall"
              label="Follow the flow"
              title="Every phase has a story."
              text="Get closer to the rhythm and momentum behind the match."
              icon="flow"
            />
            <ExperienceCard
              label="Know the players"
              title="The people behind the play."
              text="Discover the craft, character, and competition."
              icon="player"
            />
            <ExperienceCard
              label="Feel at home"
              title="Cricket is better together."
              text="Bring your perspective to a worldwide community."
              icon="community"
            />
          </div>
        </section>

        <section id="about" className="px-6 pb-20 sm:px-10 lg:px-12 lg:pb-28">
          <div className="relative mx-auto max-w-7xl overflow-hidden rounded-[2rem] border border-white/10 bg-gradient-to-br from-lime-300/[0.1] via-white/[0.035] to-transparent px-7 py-12 sm:px-12 sm:py-16 lg:px-16">
            <div className="absolute -right-12 -top-32 size-96 rounded-full border border-lime-200/10" />
            <div className="absolute -right-2 -top-20 size-72 rounded-full border border-lime-200/[0.08]" />
            <div className="relative max-w-2xl">
              <p className="section-label">The next ball is yours</p>
              <h2 className="mt-5 font-display text-4xl font-medium leading-tight tracking-[-0.06em] sm:text-6xl">
                Cricket never stands still.
                <span className="text-lime-300"> Neither should we.</span>
              </h2>
              <p className="mt-5 max-w-xl text-sm leading-6 text-white/55 sm:text-base sm:leading-7">
                Krikbuzz Live is being built around the energy, intelligence, and community that
                make cricket unlike any other game.
              </p>
              <a href="#home" className="mt-8 inline-flex items-center gap-3 text-sm font-semibold text-lime-300 hover:text-lime-200">
                Back to the top <ArrowIcon />
              </a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.08]">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 px-6 py-7 text-xs text-white/40 sm:flex-row sm:items-center sm:justify-between sm:px-10 lg:px-12">
          <a href="#home" className="flex items-center gap-2.5 font-semibold tracking-[0.12em] text-white/70">
            <BrandMark /> KRIKBUZZ <span className="text-lime-300">LIVE</span>
          </a>
          <p>Made for the love of cricket.</p>
          <p>© {new Date().getFullYear()} Krikbuzz Live</p>
        </div>
      </footer>
    </div>
  )
}

function Feature({
  number,
  title,
  description,
}: {
  number: string
  title: string
  description: string
}) {
  return (
    <article>
      <span className="text-xs font-semibold tracking-widest text-lime-300/75">{number}</span>
      <h3 className="mt-3 text-base font-semibold">{title}</h3>
      <p className="mt-2 text-sm leading-6 text-white/45">{description}</p>
    </article>
  )
}

function ExperienceCard({
  className = '',
  label,
  title,
  text,
  icon,
}: {
  className?: string
  label: string
  title: string
  text: string
  icon: 'flow' | 'player' | 'community'
}) {
  return (
    <article className={`experience-card group relative min-h-[260px] overflow-hidden rounded-3xl border border-white/[0.08] bg-white/[0.025] p-6 transition hover:border-lime-200/25 ${className}`}>
      <div className="relative z-[1]">
        <span className="flex size-11 items-center justify-center rounded-2xl border border-lime-200/15 bg-lime-300/[0.07] text-lime-300">
          {icon === 'flow' ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5">
              <path d="M3 13h4l3-8 4 14 3-8h4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          ) : icon === 'player' ? (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5">
              <circle cx="12" cy="8" r="3.25" stroke="currentColor" strokeWidth="1.5" />
              <path d="M5.5 20c.7-3.4 3-5.1 6.5-5.1s5.8 1.7 6.5 5.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          ) : (
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className="size-5">
              <circle cx="9" cy="8" r="2.5" stroke="currentColor" strokeWidth="1.5" />
              <circle cx="17" cy="10" r="2" stroke="currentColor" strokeWidth="1.5" />
              <path d="M3.5 19c.5-3 2.3-4.5 5.5-4.5s5 1.5 5.5 4.5m.5-4c2.6-.4 4.4.8 5 3.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            </svg>
          )}
        </span>
        <p className="mt-8 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40">{label}</p>
        <h3 className="mt-2 max-w-[17rem] font-display text-2xl font-medium tracking-[-0.04em]">{title}</h3>
        <p className="mt-2 max-w-[20rem] text-sm leading-6 text-white/45">{text}</p>
      </div>
      <span className="card-glow absolute -bottom-28 -right-20 size-64 rounded-full bg-lime-300/[0.06] blur-3xl transition group-hover:bg-lime-300/[0.1]" />
    </article>
  )
}

function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="/live" element={<LiveDashboard />} />
          <Route element={<RequireAuth />}>
            <Route path="/account" element={<AccountPage />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  )
}

export default App
