import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  Camera,
  ChevronLeft,
  CreditCard,
  FileText,
  Image as ImageIcon,
  LibraryBig,
  Loader2,
  AlertCircle,
} from 'lucide-react'
import { scanSession, useScanSession } from '../hooks/scanSession'
import { detectCorners, imageToCanvas, canvasToDataUrl, loadImageFile, MAX_RAW } from '../hooks/scan'
import { useLive } from '../lib/useLive'
import { pagesLabel } from '../hooks/format'

function MenuSheet({ open, onClose, title, items }) {
  return (
    <div className={`fixed inset-0 z-50 transition-opacity duration-200 ${open ? 'opacity-100' : 'pointer-events-none opacity-0'}`}>
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        className={`absolute inset-x-0 bottom-0 mx-auto w-full max-w-md rounded-t-[28px] border border-white/10 bg-[#141210] p-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] shadow-[0_-20px_60px_-20px_rgba(0,0,0,.9)] transition-transform duration-200 ${
          open ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/15" />
        {title && <p className="mb-2 text-center text-[12px] text-[#EDE7DC]/50">{title}</p>}
        <div className="space-y-1.5">
          {items.map((it, i) => (
            <button
              key={i}
              onClick={() => {
                onClose()
                if (it.onClick) it.onClick()
              }}
              className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3 text-right transition hover:bg-white/[0.07] active:scale-[.99]"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
                {it.icon}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[14px] font-medium text-[#EDE7DC]">{it.label}</span>
                {it.sub && <span className="mt-0.5 block text-[11px] text-[#EDE7DC]/45">{it.sub}</span>}
              </span>
            </button>
          ))}
        </div>
        <button onClick={onClose} className="mt-3 w-full rounded-2xl border border-white/10 py-2.5 text-[13px] text-[#EDE7DC]/60">
          إلغاء
        </button>
      </div>
    </div>
  )
}

export default function Home() {
  const navigate = useNavigate()
  const { mode } = useScanSession()
  const [menu, setMenu] = useState(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const galleryRef = useRef(null)
  const { data: docs } = useLive('documents', { order: '-createdAt' })
  const recents = (Array.isArray(docs) ? docs : []).slice(0, 3)

  async function onPickFile(e) {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    setNotice('')
    try {
      const img = await loadImageFile(file)
      const canvas = imageToCanvas(img, MAX_RAW)
      const corners = detectCorners(canvas)
      scanSession.setRaw({ canvas, previewUrl: canvasToDataUrl(canvas, 1200), corners })
      navigate('/edit')
    } catch (err) {
      setNotice('تعذّر فتح الصورة، جرّبي صورة تانية.')
    } finally {
      setBusy(false)
    }
  }

  const actions = [
    {
      key: 'scan',
      icon: <FileText size={22} />,
      title: 'مسح مستند',
      sub: 'صفحة أو صفحات كتير، بالكاميرا أو من الصور',
      menuTitle: 'مسح مستند',
      items: [
        {
          icon: <Camera size={17} />,
          label: 'تصوير بالكاميرا',
          sub: 'الكاميرا مبتفتحش غير لما تضغط الشطر',
          onClick: () => {
            scanSession.setMode('pages')
            navigate('/capture')
          },
        },
        {
          icon: <ImageIcon size={17} />,
          label: 'من الصور',
          sub: 'اختار صورة من جهازك ويدخل على التحرير',
          onClick: () => galleryRef.current && galleryRef.current.click(),
        },
      ],
    },
    {
      key: 'card',
      icon: <CreditCard size={22} />,
      title: 'بطاقة (وش وضهر)',
      sub: 'بطاقة البنك أو الهوية: وجه ورا بنفس المقاس',
      menuTitle: 'بطاقة (وش وضهر)',
      items: [
        {
          icon: <Camera size={17} />,
          label: 'تصوير بالكاميرا',
          sub: 'الوش الأول وبعده الضهر',
          onClick: () => {
            scanSession.setMode('card')
            navigate('/capture')
          },
        },
        {
          icon: <ImageIcon size={17} />,
          label: 'من الصور',
          sub: 'اختار صورة الوش وبعدين الضهر',
          onClick: () => {
            scanSession.setMode('card')
            galleryRef.current && galleryRef.current.click()
          },
        },
      ],
    },
    {
      key: 'library',
      icon: <LibraryBig size={22} />,
      title: 'المكتبة',
      sub: 'كل مستنداتك المحفوظة والتنزيلات',
      menuTitle: 'المكتبة',
      items: [
        {
          icon: <LibraryBig size={17} />,
          label: 'فتح المكتبة',
          sub: 'كل المستندات مع البحث',
          onClick: () => navigate('/library'),
        },
        ...recents.map((d) => ({
          icon: <FileText size={17} />,
          label: d.title || 'مستند',
          sub: pagesLabel(Number(d.pageCount) || (Array.isArray(d.pages) ? d.pages.length : 0) || 0),
          onClick: () => navigate(`/doc/${d.id}`),
        })),
      ],
    },
  ]

  const current = actions.find((a) => a.key === menu)

  return (
    <div className="h-full overflow-y-auto pb-28 md:pb-10">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-8 pt-6">
        <div className="reveal">
          <p className="text-[11px] font-medium tracking-[0.25em] text-primary/70">ورقة صافية</p>
          <h1 className="u-display mt-1 text-2xl md:text-3xl font-semibold">كل حاجة من هنا</h1>
          <p className="mt-1 text-sm text-[#EDE7DC]/50">
            اختار الزرار وبتفتحلك قايمة فيها كل خطواته — والكاميرا مبتشتغلش غير لما تحتاجها.
          </p>
        </div>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {actions.map((a, i) => (
            <button
              key={a.key}
              onClick={() => setMenu(a.key)}
              className="reveal group flex min-h-[136px] flex-col items-start gap-2.5 rounded-[26px] border border-white/10 bg-white/[0.03] p-5 text-right transition hover:border-primary/30 hover:bg-white/[0.06]"
              style={{ animationDelay: `${60 * i}ms` }}
            >
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                {a.icon}
              </span>
              <span className="u-display text-[17px] font-semibold text-[#EDE7DC]">{a.title}</span>
              <span className="text-[12px] leading-relaxed text-[#EDE7DC]/45">{a.sub}</span>
              <span className="mt-auto flex items-center gap-1 pt-1 text-[11px] font-medium text-primary/80">
                فتح القايمة <ChevronLeft size={13} className="transition-transform group-hover:-translate-x-0.5" />
              </span>
            </button>
          ))}
        </div>

        {notice && (
          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[12px] text-amber-200">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            {notice}
          </div>
        )}

        {busy && (
          <div className="mt-4 flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 text-[12px] text-[#EDE7DC]/60">
            <Loader2 size={15} className="animate-spin text-primary" /> بجهّز الصورة…
          </div>
        )}

        <MenuSheet open={menu !== null} onClose={() => setMenu(null)} title={current && current.menuTitle} items={(current && current.items) || []} />

        <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={onPickFile} />
      </div>
    </div>
  )
}
