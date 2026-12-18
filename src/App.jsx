import { useEffect, useState } from 'react'
import { HashRouter, Routes, Route, NavLink, useLocation } from 'react-router-dom'
import { ScanLine, UserRound } from 'lucide-react'
import Home from './pages/Home'
import { auth } from './lib/auth'
import Capture from './pages/Capture'
import Edit from './pages/Edit'
import Library from './pages/Library'
import DocumentView from './pages/DocumentView'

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
        )}

        <main className="min-h-0 min-w-0 flex-1 overflow-hidden">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/capture" element={<Capture />} />
            <Route path="/edit" element={<Edit />} />
            <Route path="/library" element={<Library />} />
            <Route path="/doc/:id" element={<DocumentView />} />
            <Route path="*" element={<Home />} />
          </Routes>
        </main>
      </div>

      {!chromeless && (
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
