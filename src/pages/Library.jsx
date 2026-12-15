import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { FileText, Search, Loader2, ScanLine, ImageOff, Sparkles, UserRound } from 'lucide-react'
import { db } from '../lib/db'
import { useLive } from '../lib/useLive'
import { formatDate, pagesLabel } from '../hooks/format'
import { auth } from '../lib/auth'

export default function Library() {
  const { data: docs, loading } = useLive('documents', { order: '-createdAt' })
  const [query, setQuery] = useState('')
  const [signedIn, setSignedIn] = useState(auth.isAuthenticated())
  const navigate = useNavigate()

  useEffect(() => auth.onAuthChange((u) => setSignedIn(!!u)), [])

  const list = useMemo(() => {
    const arr = Array.isArray(docs) ? docs : []
    const q = query.trim()
    if (!q) return arr
    return arr.filter((d) => (d.title || '').toLowerCase().includes(q.toLowerCase()))
  }, [docs, query])

  return (
    <div className="h-full overflow-y-auto pb-28 md:pb-10">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-8 pt-6">
        <div className="flex flex-wrap items-end justify-between gap-3 reveal">
          <div>
            <p className="text-[11px] font-medium tracking-[0.25em] text-primary/70">المكتبة</p>
            <h1 className="u-display mt-1 text-2xl md:text-3xl font-semibold">مستنداتك</h1>
            <p className="mt-1 text-sm text-[#EDE7DC]/50">
              {Array.isArray(docs) && docs.length ? `${pagesLabelTotal(docs)} محفوظة` : 'كل مسحة بتتحفظ هنا'}
            </p>
          </div>
          <button onClick={() => navigate('/')} className="btn-primary !px-4 !py-2.5 !text-[13px]">
            <ScanLine size={16} /> مسحة جديدة
          </button>
        </div>

        {!signedIn && (
          <div className="mt-4 flex items-start gap-3 rounded-2xl border border-primary/25 bg-primary/[0.06] px-3.5 py-3 reveal">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
              <UserRound size={16} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold text-primary/90">مستنداتك على الجهاز ده بس</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-[#EDE7DC]/50">
                سجّلي الدخول عشان تلاقي كل مسحاتك على أي جهاز.
              </p>
            </div>
            <button
              onClick={() => auth.signIn()}
              className="shrink-0 rounded-full bg-primary px-3 py-1.5 text-[11px] font-bold text-[#1B1405]"
            >
              دخول
            </button>
          </div>
        )}

        <div className="relative mt-5 reveal" style={{ animationDelay: '60ms' }}>
          <Search size={17} className="absolute right-4 top-1/2 -translate-y-1/2 text-[#EDE7DC]/30" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="دوّري باسم المستند…"
            className="w-full rounded-2xl border border-white/10 bg-[#14120E] py-3 pr-11 pl-4 text-sm text-[#EDE7DC] outline-none placeholder:text-[#EDE7DC]/25 focus:border-primary/50"
          />
        </div>

        {loading ? (
          <div className="mt-16 flex flex-col items-center gap-3 text-[#EDE7DC]/40">
            <Loader2 className="animate-spin" size={22} />
            <p className="text-[13px]">بنحمّل مكتبتك…</p>
          </div>
        ) : list.length === 0 ? (
          <EmptyState hasQuery={!!query.trim()} hasAny={Array.isArray(docs) && docs.length > 0} />
        ) : (
          <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 md:gap-4 lg:grid-cols-4">
            {list.map((doc, i) => (
              <Link
                key={doc.id}
                to={`/doc/${doc.id}`}
                className="group reveal overflow-hidden rounded-3xl border border-white/10 bg-[#14120E] transition hover:border-primary/40 hover:bg-[#191610]"
                style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
              >
                <div className="relative aspect-[3/4] overflow-hidden bg-[#1B1712]">
                  <Thumb doc={doc} />
                  <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] text-white/85 backdrop-blur">
                    {doc.pageCount || (Array.isArray(doc.pages) ? doc.pages.length : 1)}
                  </span>
                </div>
                <div className="p-3">
                  <p className="truncate text-[13px] font-semibold text-[#EDE7DC]/90">{doc.title || 'بدون اسم'}</p>
                  <p className="mt-0.5 text-[11px] text-[#EDE7DC]/35">{formatDate(doc.createdAt)}</p>
                </div>
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

function pagesLabelTotal(docs) {
  const total = docs.reduce((sum, d) => sum + (Number(d.pageCount) || (Array.isArray(d.pages) ? d.pages.length : 0)), 0)
  const count = docs.length
  const docsWord = count === 1 ? 'مستند واحد' : count === 2 ? 'مستندان' : count <= 10 ? `${count} مستندات` : `${count} مستند`
  return `${docsWord} · ${pagesLabel(total)}`
}

function Thumb({ doc }) {
  const src = doc.thumb || (Array.isArray(doc.pages) ? doc.pages[0] : '')
  const [failed, setFailed] = useState(false)
  if (!src || failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-[#241E16] to-[#14110C] text-[#EDE7DC]/25">
        <FileText size={26} />
        <span className="text-[10px]">مستند</span>
      </div>
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.03]"
    />
  )
}

function EmptyState({ hasQuery, hasAny }) {
  const navigate = useNavigate()
  return (
    <div className="mt-8 overflow-hidden rounded-[28px] border border-white/10 bg-gradient-to-b from-[#171410] to-[#100E0B] px-6 py-12 text-center reveal">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 text-primary">
        {hasQuery ? <ImageOff size={26} /> : <Sparkles size={26} />}
      </div>
      <h2 className="u-display mt-4 text-lg font-semibold">
        {hasQuery ? 'مفيش نتيجة للبحث ده' : 'لسه مفيش مستندات'}
      </h2>
      <p className="mx-auto mt-2 max-w-sm text-[13px] leading-relaxed text-[#EDE7DC]/45">
        {hasQuery
          ? 'جرّبي كلمة تانية من اسم المستند.'
          : 'ابدئي أول مسحة: صوّري الورقة، ظبّطي الزوايا، واختاري التحسين — وبعدها هتلاقيها هنا.'}
      </p>
      {!hasAny && !hasQuery && (
        <button onClick={() => navigate('/')} className="btn-primary mx-auto mt-5">
          <ScanLine size={17} /> ابدأي المسح
        </button>
      )}
    </div>
  )
}
