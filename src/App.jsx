import { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom'
import { ScanLine, LibraryBig, UserRound, Sparkles } from 'lucide-react'
import { auth } from './lib/auth'
import Capture from './pages/Capture'
import Edit from './pages/Edit'
import Library from './pages/Library'
import DocumentView from './pages/DocumentView'

const NAV = [
  { to: '/', label: 'الماسح', icon: ScanLine, end: true },
  { to: '/library', label: 'المكتبة', icon: LibraryBig },
]

function AccountButton() {
  const [user, setUser] = useState(auth.getCurrentUser())
  useEffect(() => auth.onAuthChange((u) => setUser(u)), [])
  const label = user ? user.displayName || user.email || 'حسابي' : 'تسجيل الدخول'
  return (
    <button
      onClick={() => auth.signIn()}
      className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-2.5 py-2 text-[12px] font-medium text-[#EDE7DC]/75 transition hover:bg-white/[0.07] active:scale-95"
    >
      {user ? (
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-[#1B1405]">
          {(label || 'ح').slice(0, 1).toUpperCase()}
        </span>
      ) : (
        <UserRound size={16} />
      )}
      <span className="hidden sm:inline max-w-[110px] truncate">{label}</span>
    </button>
  )
}

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-[#1B1405] shadow-[0_6px_20px_-8px_rgba(236,178,78,.9)]">
        <ScanLine size={19} strokeWidth={2.4} />
      </div>
      <div className="leading-tight">
        <p className="u-display text-[15px] font-semibold text-[#EDE7DC]">ورقة صافية</p>
        <p className="text-[10px] text-[#EDE7DC]/35">ماسح مستندات</p>
      </div>
    </div>
  )
}

function Shell() {
  const location = useLocation()
  const chromeless = location.pathname.startsWith('/edit')

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [location.pathname])

  return (
    <div className="flex h-full flex-col bg-[#0C0B09] text-[#EDE7DC]">
      {!chromeless && (
        <header className="z-20 shrink-0 border-b border-white/10 bg-[#0C0B09]/90 pt-[env(safe-area-inset-top,0px)] backdrop-blur">
          <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 md:px-8">
            <Brand />
            <AccountButton />
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1">
        {!chromeless && (
          <aside className="hidden w-60 shrink-0 flex-col border-l border-white/10 p-4 md:flex">
            <nav className="space-y-1">
              {NAV.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-2xl px-3 py-2.5 text-[14px] font-medium transition ${
                      isActive
                        ? 'bg-primary/15 text-primary'
                        : 'text-[#EDE7DC]/60 hover:bg-white/5 hover:text-[#EDE7DC]/90'
                    }`
                  }
                >
                  <item.icon size={18} />
                  {item.label}
                </NavLink>
              ))}
            </nav>

            <div className="mt-auto rounded-2xl border border-white/10 bg-gradient-to-b from-[#17140F] to-[#12100C] p-3.5">
              <div className="flex items-center gap-1.5 text-primary">
                <Sparkles size={14} />
                <span className="text-[11px] font-semibold">نصيحة</span>
              </div>
              <p className="mt-1.5 text-[11px] leading-relaxed text-[#EDE7DC]/40">
                خلي الورقة على سطح غامق — الكشف التلقائي للحواف بيشتغل أدق.
              </p>
            </div>
          </aside>
        )}

        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <Routes>
            <Route path="/" element={<Capture />} />
            <Route path="/edit" element={<Edit />} />
            <Route path="/library" element={<Library />} />
            <Route path="/doc/:id" element={<DocumentView />} />
            <Route path="*" element={<Capture />} />
          </Routes>
        </main>
      </div>

      {!chromeless && (
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-[#0C0B09]/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur md:hidden">
          <div className="flex">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition ${
                    isActive ? 'text-primary' : 'text-[#EDE7DC]/40'
                  }`
                }
              >
                <item.icon size={20} />
                {item.label}
              </NavLink>
            ))}
          </div>
        </nav>
      )}
    </div>
  )
}

export default function App() {
  useEffect(() => {
    document.documentElement.lang = 'ar'
    document.documentElement.dir = 'rtl'
  }, [])

  return (
    <HashRouter>
      <Shell />
    </HashRouter>
  )
}
