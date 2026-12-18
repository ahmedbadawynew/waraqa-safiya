import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { createPortal } from 'react-dom'
import {
  ArrowRight,
  Download,
  FileDown,
  ImageDown,
  Loader2,
  Pencil,
  Trash2,
  X,
  ChevronRight,
  ChevronLeft,
  FileText,
  AlertCircle,
  Check,
} from 'lucide-react'
import { db } from '../lib/db'
import { storage } from '../lib/storage'
import { docs } from '../lib/docs'
import { download } from '../lib/download'
import { formatDate, pagesLabel } from '../hooks/format'

function safeName(title) {
  return (title || 'مستند').replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'مستند'
}

export default function DocumentView() {
  const { id } = useParams()
  const navigate = useNavigate()
  const [doc, setDoc] = useState(null)
  const [loading, setLoading] = useState(true)
  const [missing, setMissing] = useState(false)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [viewer, setViewer] = useState(-1)
  const [renameOpen, setRenameOpen] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [deleteOpen, setDeleteOpen] = useState(false)

  useEffect(() => {
    let alive = true
    setLoading(true)
    db.get('documents', id)
      .then((row) => {
        if (!alive) return
        if (!row) setMissing(true)
        else setDoc(row)
      })
      .catch(() => alive && setMissing(true))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [id])

  const pages = Array.isArray(doc?.pages) ? doc.pages : []

  async function exportPdf() {
    if (!doc || busy) return
    setBusy('pdf')
    setError('')
    try {
      // A PDF generated at save time is already on file: download it instead
      // of rendering the same pages again.
      const file = doc.pdf
        ? doc.pdf
        : await docs.pdf(
            {
              title: doc.title || 'مستند',
              dir: 'rtl',
              pages: pages.map((url) => ({ sections: [{ type: 'image', url }] })),
            },
            { filename: `${safeName(doc.title)}.pdf` },
          )
      await download.saveFile(file, `${safeName(doc.title)}.pdf`)
    } catch (e) {
      setError(e && e.say ? e.say : 'تعذّر إنشاء ملف PDF، جرّبي تاني.')
    } finally {
      setBusy('')
    }
  }

  async function exportCardImage() {
    if (!doc || busy) return
    setBusy('img')
    setError('')
    try {
      if (doc.cardImage) {
        // The single image generated at save time: front and back together,
        // true size, like the PDF.
        await download.saveFile(doc.cardImage, `${safeName(doc.title)}-بطاقة.jpg`)
      } else if (pages.length >= 2) {
        // Cards saved before the combined image existed still save as ONE
        // image: build the same front-above-back composition from the two
        // stored sides, store it on the document, then the normal
        // single-image download takes over. Next time it is instant.
        const blob = await composeCardImage(pages[0], pages[1])
        let combinedUrl = ''
        try {
          const { url } = await storage.upload(blob, `card-${Date.now()}.jpg`, { private: true })
          combinedUrl = url
          await db.update('documents', id, { cardImage: url })
          setDoc((d) => ({ ...d, cardImage: url }))
        } catch (err) {
          /* storing failed; the composed image still downloads below */
        }
        if (combinedUrl) {
          await download.saveFile(combinedUrl, `${safeName(doc.title)}-بطاقة.jpg`)
        } else {
          const objUrl = URL.createObjectURL(blob)
          try {
            const a = document.createElement('a')
            a.href = objUrl
            a.download = `${safeName(doc.title)}-بطاقة.jpg`
            document.body.appendChild(a)
            a.click()
            a.remove()
          } finally {
            setTimeout(() => URL.revokeObjectURL(objUrl), 10000)
          }
        }
      } else {
        await download.saveImage(pages[0], `${safeName(doc.title)}-بطاقة.jpg`)
      }
    } catch (e) {
      if (!e.status && (e.code === 'TIMEOUT' || e.code === 'NETWORK')) {
        setError('الاتصال بطيء أو انقطع أثناء التنزيل. جرّبي تاني لما تثبت الشبكة.')
      } else {
        setError('تعذّر تنزيل الصورة، جرّبي تاني.')
      }
    } finally {
      setBusy('')
    }
  }

  // One card image at true print size: 85.6 × 54 mm at 300 DPI each side
  // (1011 × 638 px), front above back with a 5 mm gap — the exact layout of
  // the card PDF.
  async function composeCardImage(frontUrl, backUrl) {
    const load = async (u) => {
      const res = await fetch(u)
      if (!res.ok) throw new Error('side-load-failed')
      return createImageBitmap(await res.blob())
    }
    const [front, back] = await Promise.all([load(frontUrl), load(backUrl)])
    const W = 1011
    const H = 638
    const GAP = 59
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H * 2 + GAP
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#FFFFFF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(front, 0, 0, W, H)
    ctx.drawImage(back, 0, H + GAP, W, H)
    front.close()
    back.close()
    return await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('compose-failed'))), 'image/jpeg', 0.92),
    )
  }

  async function exportCard() {
    if (!doc || !doc.cardPdf || busy) return
    setBusy('card')
    setError('')
    try {
      await download.saveFile(doc.cardPdf, `${safeName(doc.title)}-بطاقة.pdf`)
    } catch (e) {
      // Same slow-network wording as the image download: a dead fetch is the
      // connection, not the app.
      if (!e.status && (e.code === 'TIMEOUT' || e.code === 'NETWORK')) {
        setError('الاتصال بطيء أو انقطع أثناء التنزيل. جرّبي تاني لما تثبت الشبكة.')
      } else {
        setError('تعذّر تنزيل ملف البطاقة، جرّبي تاني.')
      }
    } finally {
      setBusy('')
    }
  }

  async function exportImages() {
    if (!doc || busy) return
    setBusy('img')
    setError('')
    // One image at a time with a small gap — browsers drop rapid-fire
    // downloads, and a single failure must not skip the rest.
    let saved = 0
    for (let i = 0; i < pages.length; i++) {
      try {
        await download.saveImage(pages[i], `${safeName(doc.title)}-${i + 1}.jpg`)
        saved++
      } catch (e) {
        /* keep going; the count below reports the misses */
      }
      await new Promise((r) => setTimeout(r, 500))
    }
    setBusy('')
    if (saved < pages.length) {
      setError(`اتحفظت ${saved} من ${pages.length} صور — جرّبي تاني للباقي.`)
    }
  }

  async function saveRename() {
    const next = titleDraft.trim()
    if (!next || busy) return
    setBusy('rename')
    try {
      await db.update('documents', id, { title: next })
      setDoc((d) => ({ ...d, title: next }))
      setRenameOpen(false)
    } catch (e) {
      setError(e && e.say ? e.say : 'تعذّر تعديل الاسم.')
    } finally {
      setBusy('')
    }
  }

  async function confirmDelete() {
    if (busy) return
    setBusy('delete')
    try {
      await db.delete('documents', id)
      navigate('/library', { replace: true })
    } catch (e) {
      setError(e && e.say ? e.say : 'تعذّر حذف المستند.')
      setBusy('')
      setDeleteOpen(false)
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center">
        <Loader2 className="animate-spin text-primary" size={24} />
      </div>
    )
  }

  if (missing || !doc) {
    return (
      <div className="h-full overflow-y-auto px-6 py-16">
        <div className="mx-auto max-w-md text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-[#EDE7DC]/40">
            <FileText size={26} />
          </div>
          <h1 className="u-display mt-4 text-lg font-semibold">المستند مش موجود</h1>
          <p className="mt-2 text-[13px] text-[#EDE7DC]/45">يمكن اتحذف أو الرابط مش صح.</p>
          <button onClick={() => navigate('/library')} className="btn-primary mx-auto mt-5">
            رجوع للمكتبة
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="h-full overflow-y-auto pb-28 md:pb-10">
      <div className="mx-auto w-full max-w-4xl px-4 md:px-8 pt-5">
        <div className="flex items-start gap-3">
          <button
            onClick={() => navigate('/library')}
            className="mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/10 text-[#EDE7DC]/70"
            aria-label="رجوع"
          >
            <ArrowRight size={18} />
          </button>
          <div className="min-w-0 flex-1">
            <h1 className="u-display truncate text-xl font-semibold md:text-2xl">{doc.title || 'بدون اسم'}</h1>
            <p className="mt-0.5 text-[12px] text-[#EDE7DC]/40">
              {pagesLabel(pages.length)} · {formatDate(doc.createdAt)}
            </p>
          </div>
          <button
            onClick={() => {
              setTitleDraft(doc.title || '')
              setRenameOpen(true)
            }}
            className="mt-1 flex h-10 w-10 items-center justify-center rounded-full border border-white/10 text-[#EDE7DC]/60"
            aria-label="إعادة التسمية"
          >
            <Pencil size={16} />
          </button>
        </div>

        {doc.cardPdf && (
          <button onClick={exportCard} disabled={!!busy} className="btn-primary mt-4 w-full !text-[13px]">
            {busy === 'card' ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
            تنزيل البطاقة (حجمها الطبيعي)
          </button>
        )}
        {doc.cardPdf ? (
          // Card documents: no ordinary PDF here — the card PDF is the true-size
          // one above, and the save-image button lands ONE image holding the
          // front and back together, laid out like the PDF at natural size.
          <button onClick={exportCardImage} disabled={!!busy} className="btn-ghost mt-4 w-full !text-[13px]">
            {busy === 'img' ? <Loader2 size={16} className="animate-spin" /> : <ImageDown size={16} />}
            حفظ الصورة (حجمها الطبيعي)
          </button>
        ) : (
          <div className="mt-4 flex gap-2">
            <button onClick={exportPdf} disabled={!!busy} className="btn-primary flex-1 !text-[13px]">
              {busy === 'pdf' ? <Loader2 size={16} className="animate-spin" /> : <FileDown size={16} />}
              تنزيل PDF
            </button>
            <button onClick={exportImages} disabled={!!busy} className="btn-ghost flex-1 !text-[13px]">
              {busy === 'img' ? <Loader2 size={16} className="animate-spin" /> : <ImageDown size={16} />}
              حفظ الصور
            </button>
          </div>
        )}

        {error && (
          <div className="mt-3 flex items-start gap-2 rounded-2xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
            <AlertCircle size={15} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="mt-5 grid gap-3 sm:grid-cols-2 md:gap-4">
          {pages.map((url, i) => (
            <button
              key={i}
              onClick={() => setViewer(i)}
              className="group relative overflow-hidden rounded-2xl border border-white/10 bg-[#14120E] text-right transition hover:border-primary/40"
            >
              <PageImage src={url} index={i} />
              <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-[10px] text-white/85">
                صفحة {i + 1}
              </span>
            </button>
          ))}
        </div>

        <button
          onClick={() => setDeleteOpen(true)}
          className="mx-auto mt-6 flex items-center gap-2 rounded-full border border-red-400/25 px-4 py-2 text-[12px] text-red-300/80 transition hover:bg-red-500/10"
        >
          <Trash2 size={14} /> حذف المستند
        </button>
      </div>

      {/* fullscreen viewer */}
      {viewer >= 0 &&
        createPortal(
          <div className="fixed inset-0 z-[70] flex flex-col bg-black/95">
            <div className="flex shrink-0 items-center justify-between px-4 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
              <span className="text-[13px] text-white/70">
                صفحة {viewer + 1} من {pages.length}
              </span>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => download.saveImage(pages[viewer], `${safeName(doc.title)}-${viewer + 1}.jpg`)}
                  className="flex h-10 items-center gap-1.5 rounded-full border border-white/15 px-3 text-[12px] text-white/80"
                >
                  <Download size={14} /> حفظ
                </button>
                <button
                  onClick={() => setViewer(-1)}
                  className="flex h-10 w-10 items-center justify-center rounded-full border border-white/15 text-white/80"
                  aria-label="إغلاق"
                >
                  <X size={18} />
                </button>
              </div>
            </div>
            <div className="flex min-h-0 flex-1 items-center justify-center px-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)]">
              <img
                src={pages[viewer]}
                alt=""
                onClick={() => setViewer(-1)}
                className="max-h-full max-w-full rounded-lg object-contain [-webkit-touch-callout:default]"
              />
            </div>
            <div className="flex shrink-0 items-center justify-center gap-4 pb-[calc(env(safe-area-inset-bottom,0px)+1rem)]">
              <button
                onClick={() => setViewer((v) => Math.max(0, v - 1))}
                disabled={viewer === 0}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-white/80 disabled:opacity-30"
                aria-label="السابق"
              >
                <ChevronRight size={20} />
              </button>
              <button
                onClick={() => setViewer((v) => Math.min(pages.length - 1, v + 1))}
                disabled={viewer === pages.length - 1}
                className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-white/80 disabled:opacity-30"
                aria-label="التالي"
              >
                <ChevronLeft size={20} />
              </button>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
        )}

      {/* rename */}
      {renameOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-end justify-center bg-black/70 backdrop-blur-sm md:items-center"
            style={{ height: 'var(--visual-height, 100dvh)' }}
            onClick={() => (busy === 'rename' ? null : setRenameOpen(false))}
          >
            <div
              className="w-full max-w-md rounded-t-[28px] border border-white/10 bg-[#16130F] p-5 md:rounded-[28px]"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="u-display text-lg font-semibold">اسم المستند</h3>
              <input
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                className="mt-3 w-full rounded-2xl border border-white/10 bg-black/40 px-4 py-3 text-[15px] outline-none focus:border-primary/60"
              />
              <button onClick={saveRename} disabled={busy === 'rename'} className="btn-primary mt-4 w-full">
                {busy === 'rename' ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} حفظ
              </button>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
        )}

      {/* delete */}
      {deleteOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-6 backdrop-blur-sm"
            style={{ height: 'var(--visual-height, 100dvh)' }}
            onClick={() => (busy === 'delete' ? null : setDeleteOpen(false))}
          >
            <div
              className="w-full max-w-sm rounded-[28px] border border-white/10 bg-[#16130F] p-5 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-red-500/10 text-red-300">
                <Trash2 size={22} />
              </div>
              <h3 className="u-display mt-3 text-lg font-semibold">حذف المستند؟</h3>
              <p className="mt-1 text-[12px] leading-relaxed text-[#EDE7DC]/50">
                هيتم حذف المستند وصفحه من مكتبتك نهائيًا.
              </p>
              <div className="mt-4 flex gap-2">
                <button onClick={() => setDeleteOpen(false)} className="btn-ghost flex-1 !text-[13px]">
                  إلغاء
                </button>
                <button
                  onClick={confirmDelete}
                  disabled={busy === 'delete'}
                  className="flex-1 rounded-2xl bg-red-500/90 px-4 py-3 text-[13px] font-semibold text-white transition active:scale-[0.98]"
                >
                  {busy === 'delete' ? 'بنحذف…' : 'حذف'}
                </button>
              </div>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
        )}
    </div>
  )
}

function PageImage({ src, index }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <div className="flex aspect-[3/4] w-full items-center justify-center bg-[#1B1712] text-[11px] text-[#EDE7DC]/30">
        تعذّر تحميل الصفحة {index + 1}
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={`صفحة ${index + 1}`}
      loading="lazy"
      onError={() => setFailed(true)}
      className="block h-auto w-full bg-white"
    />
  )
}
