import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { createPortal } from 'react-dom'
import {
  Camera,
  Image as ImageIcon,
  Loader2,
  ScanLine,
  X,
  Check,
  AlertCircle,
  Sparkles,
  FileText,
  Trash2,
  CreditCard,
  RotateCcw,
} from 'lucide-react'
import { db } from '../lib/db'
import { docs } from '../lib/docs'
import { storage } from '../lib/storage'
import { scanSession, useScanSession } from '../hooks/scanSession'
import {
  createCanvas,
  detectCorners,
  imageToCanvas,
  canvasToDataUrl,
  canvasToBlob,
  loadImageFile,
  warpCanvas,
  filterCanvas,
  MAX_RAW,
} from '../hooks/scan'
import { defaultTitle, pagesLabel } from '../hooks/format'

export default function Capture() {
  const { pages, mode, card } = useScanSession()
  const navigate = useNavigate()
  const location = useLocation()
  const videoRef = useRef(null)
  const streamRef = useRef(null)
  const camInputRef = useRef(null)
  const galleryRef = useRef(null)
  const camStartingRef = useRef(false)

  const [camState, setCamState] = useState('idle') // idle | starting | ready | denied
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  // After "إضافة صفحة" the editor sends the user back here to shoot the next
  // page of the same document: open the camera for them right away.
  const autoCamDoneRef = useRef(false)
  useEffect(() => {
    if (autoCamDoneRef.current) return
    if (location.state && location.state.autoCam && pages.length > 0) {
      autoCamDoneRef.current = true
      startCamera()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The camera stays off until it is needed: the page opens without touching
  // getUserMedia (no permission prompt, no camera light, no battery drain).
  // The stream starts only when the shutter or the card button fires, and it
  // stops again when the page unmounts.
  useEffect(() => {
    return () => {
      const s = streamRef.current
      if (s) s.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    }
  }, [])

  async function startCamera() {
    if (camStartingRef.current || streamRef.current) return
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCamState('denied')
      return
    }
    camStartingRef.current = true
    setCamState('starting')
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        try {
          await videoRef.current.play()
        } catch (e) {
          /* autoplay may need a tap */
        }
      }
      setCamState('ready')
    } catch (e) {
      setCamState('denied')
    } finally {
      camStartingRef.current = false
    }
  }

  async function processCardShot(srcCanvas) {
    // Card shots are landscape by design: crop the middle of the frame to the
    // card's 85.6 x 54 ratio, straighten and brighten automatically, then file
    // the shot into the next free side — no detour through the corner editor,
    // so the flow is: front -> back -> save.
    const target = 85.6 / 54
    const w = srcCanvas.width
    const h = srcCanvas.height
    let cw = w
    let ch = Math.round(w / target)
    if (ch > h) {
      ch = h
      cw = Math.round(h * target)
    }
    const cropped = createCanvas(cw, ch)
    cropped
      .getContext('2d')
      .drawImage(srcCanvas, Math.round((w - cw) / 2), Math.round((h - ch) / 2), cw, ch, 0, 0, cw, ch)
    const scaled = imageToCanvas(cropped, MAX_RAW)
    let corners = detectCorners(scaled)
    if (!corners) {
      const dx = scaled.width * 0.02
      const dy = scaled.height * 0.02
      corners = [
        { x: dx, y: dy },
        { x: scaled.width - dx, y: dy },
        { x: scaled.width - dx, y: scaled.height - dy },
        { x: dx, y: scaled.height - dy },
      ]
    }
    let warped = scaled
    try {
      warped = warpCanvas(scaled, corners)
    } catch (e) {
      /* keep the plain crop if straightening fails */
    }
    const filtered = filterCanvas(warped, 'auto')
    const blob = await canvasToBlob(filtered, 0.9)
    const thumbUrl = canvasToDataUrl(filtered, 320, 0.72)
    const page = {
      id: `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      blob,
      url: URL.createObjectURL(blob),
      thumbUrl,
    }
    return scanSession.addPage(page)
  }

  function openEditor(canvas) {
    const corners = detectCorners(canvas)
    scanSession.setRaw({ canvas, previewUrl: canvasToDataUrl(canvas, 1200), corners })
    navigate('/edit')
  }

  async function capture() {
    if (mode === 'card' && card.front && card.back) {
      setNotice('الوش والضهر جاهزين — اضغط حفظ في الأسفل، أو امسحي جهة عشان تعيدي تصويرها.')
      return
    }
    const v = videoRef.current
    if (!v || !v.videoWidth) {
      setNotice('الكاميرا لسه بتفتح… جرّبي تاني أو استخدمي زر الصور.')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      await new Promise((r) => setTimeout(r, 30))
      const frame = createCanvas(v.videoWidth, v.videoHeight)
      frame.getContext('2d').drawImage(v, 0, 0)
      if (mode === 'card') {
        const went = await processCardShot(frame)
        setNotice(went === 'back' ? 'تمام! الاتنين جاهزين — اضغط حفظ في الأسفل.' : 'اتصوّر الوش ✅ دلوك صوّر الضهر.')
      } else {
        openEditor(imageToCanvas(frame, MAX_RAW))
      }
    } catch (e) {
      setNotice('مش قادرين نلتقط الصورة، جرّبي تاني.')
    } finally {
      setBusy(false)
    }
  }

  async function onPickFile(e) {
    const file = e.target.files && e.target.files[0]
    e.target.value = ''
    if (!file) return

    if (mode === 'card' && card.front && card.back) {
      setNotice('الوش والضهر جاهزين — اعملي المستند، أو امسحي جهة عشان تعيدي تصويرها.')
      return
    }
    setBusy(true)
    setNotice('')
    try {
      const img = await loadImageFile(file)
      if (mode === 'card') {
        const went = await processCardShot(img)
        setNotice(went === 'back' ? 'تمام! الاتنين جاهزين — اضغط حفظ في الأسفل.' : 'اتصوّر الوش ✅ دلوك صوّر الضهر.')
      } else {
        openEditor(imageToCanvas(img, MAX_RAW))
      }
    } catch (err) {
      setNotice('تعذّر فتح الصورة، جرّبي صورة تانية.')
    } finally {
      setBusy(false)
    }
  }

  function openSave() {
    setTitle(defaultTitle())
    setSaveError('')
    setModalOpen(true)
  }

  async function saveDocument() {
    if (saving) return
    if (mode === 'card') return saveCardDocument()
    if (!pages.length) return
    setSaving(true)
    setSaveError('')
    try {
      const urls = []
      for (let i = 0; i < pages.length; i++) {
        const { url } = await storage.upload(pages[i].blob, `scan-${Date.now()}-${i + 1}.jpg`, { private: true })
        urls.push(url)
      }
      const id = crypto.randomUUID()
      await db.insert(
        'documents',
        { title: title.trim() || defaultTitle(), pages: urls, pageCount: urls.length, thumb: urls[0] || '' },
        id,
      )
      scanSession.reset()
      setModalOpen(false)
      navigate(`/doc/${id}`)
    } catch (err) {
      setSaveError(err && err.say ? err.say : 'تعذّر حفظ المستند، جرّبي تاني.')
    } finally {
      setSaving(false)
    }
  }


  async function saveCardDocument() {
    if (!card.front || !card.back) return
    setSaving(true)
    setSaveError('')
    try {
      const urls = []
      for (const side of ['front', 'back']) {
        const { url } = await storage.upload(card[side].blob, `card-${side}-${Date.now()}.jpg`, { private: true })
        urls.push(url)
      }
      // The card PDF is generated on the server from the SAME images, placed at
      // the card's true size (85.6 x 54 mm) so a 100% print comes out real size.
      const safeName = (title.trim() || defaultTitle()).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'card'
      const file = await docs.cardPdf({ front: urls[0], back: urls[1], filename: `${safeName}.pdf` })
      const id = crypto.randomUUID()
      await db.insert(
        'documents',
        {
          title: title.trim() || defaultTitle(),
          pages: urls,
          pageCount: urls.length,
          thumb: urls[0] || '',
          cardPdf: file,
        },
        id,
      )
      scanSession.reset()
      setModalOpen(false)
      navigate(`/doc/${id}`)
    } catch (err) {
      setSaveError(err && err.say ? err.say : 'تعذّر إنشاء البطاقة، جرّبي تاني.')
    } finally {
      setSaving(false)
    }
  }

  const cardReady = !!(card && card.front && card.back)
  const nextSide = mode === 'card' ? (card && !card.front ? 'وش البطاقة' : 'ضهر البطاقة') : ''

  const cameraReady = camState === 'ready'

  return (
    <div className="h-full overflow-y-auto pb-28 md:pb-10">
      <div className="mx-auto w-full max-w-6xl px-4 md:px-8 pt-6">
        <div className="reveal">
          <p className="text-[11px] font-medium tracking-[0.25em] text-primary/70">الماسح</p>
          <h1 className="u-display mt-1 text-2xl md:text-3xl font-semibold">امسحي ورقتك</h1>
          <p className="mt-1 text-sm text-[#EDE7DC]/50">
            صوّري الورقة، التطبيق يكشف الحواف ويصحّح الميل ويطلع المستند زي السكانر.
          </p>

          <div className="mt-4 inline-flex rounded-2xl border border-white/10 bg-black/30 p-1">
            <button
              onClick={() => scanSession.setMode('pages')}
              className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-medium transition ${mode !== 'card' ? 'bg-primary/15 text-primary' : 'text-[#EDE7DC]/50 hover:text-[#EDE7DC]/80'}`}
            >
              <FileText size={14} /> مستند عادي
            </button>
            <button
              onClick={() => scanSession.setMode('card')}
              className={`flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[12px] font-medium transition ${mode === 'card' ? 'bg-primary/15 text-primary' : 'text-[#EDE7DC]/50 hover:text-[#EDE7DC]/80'}`}
            >
              <CreditCard size={14} /> بطاقة (وش وضهر)
            </button>
          </div>
        </div>

        <div className="mt-5 grid gap-5 lg:grid-cols-[1fr_340px]">
          {/* camera card */}
          <div className="reveal" style={{ animationDelay: '60ms' }}>
            <div className="relative overflow-hidden rounded-[28px] border border-white/10 bg-black">
              <div className={`relative ${mode === 'card' ? 'aspect-[85.6/54]' : 'aspect-[3/4] sm:aspect-[4/3] lg:aspect-[4/3]'}`}>
                <video
                  ref={videoRef}
                  playsInline
                  muted
                  autoPlay
                  className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 ${
                    cameraReady ? 'opacity-100' : 'opacity-0'
                  }`}
                />

                {cameraReady && (
                  <>
                    <div className="pointer-events-none absolute inset-0">
                      <div className="absolute inset-x-[8%] inset-y-[7%]">
                        <Corner className="absolute -top-px -left-px" rotate={0} />
                        <Corner className="absolute -top-px -right-px" rotate={90} />
                        <Corner className="absolute -bottom-px -right-px" rotate={180} />
                        <Corner className="absolute -bottom-px -left-px" rotate={270} />
                        <div className="absolute inset-x-0 top-0 h-[2px] animate-scanline bg-gradient-to-r from-transparent via-primary to-transparent" />
                      </div>
                      <p className="absolute inset-x-0 bottom-3 text-center text-[11px] font-medium text-white/70">
                        {mode === 'card' ? 'حطّي البطاقة جوه الإطار بالعرض — الوش الأول وبعدين الضهر' : 'حطّي الورقة جوه الإطار وخلي الإضاءة متساوية'}
                      </p>
                    </div>
                  </>
                )}

                {!cameraReady && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 px-8 text-center">
                    {camState === 'starting' ? (
                      <>
                        <Loader2 className="animate-spin text-primary" size={26} />
                        <p className="text-sm text-[#EDE7DC]/60">بنشغّل الكاميرا…</p>
                      </>
                    ) : camState === 'denied' ? (
                      <>
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/5 text-primary">
                          <Camera size={24} />
                        </div>
                        <p className="text-sm font-medium text-[#EDE7DC]/80">الكاميرا الحيّة مش متاحة هنا</p>
                        <p className="max-w-xs text-[12px] leading-relaxed text-[#EDE7DC]/45">
                          استخدمي كاميرا جهازك أو اختاري صورة من المعرض — نفس النتيجة بالظبط.
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-white/5 text-primary">
                          <Camera size={24} />
                        </div>
                        <p className="text-sm font-medium text-[#EDE7DC]/80">الكاميرا مش شغّالة</p>
                        <p className="max-w-xs text-[12px] leading-relaxed text-[#EDE7DC]/45">
                          بتفتح لما تحتاجها بس. اضغط الشطر أو الزرار اللي تحت، أو اختار صورة من المعرض.
                        </p>
                        <button onClick={startCamera} className="btn-primary !px-5 !py-2.5 text-[13px]">
                          شغّل الكاميرا
                        </button>
                      </>
                    )}
                  </div>
                )}

                {busy && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/60 backdrop-blur-sm">
                    <div className="flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-sm text-white">
                      <Loader2 size={16} className="animate-spin" /> بجهّز الصورة…
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* controls */}
            <div className="mt-4 flex items-center justify-between gap-3">
              <button
                onClick={() => galleryRef.current && galleryRef.current.click()}
                className="btn-ghost flex-col !gap-1 !px-3 !py-2.5 flex-1 max-w-[110px]"
              >
                <ImageIcon size={19} />
                <span className="text-[11px]">من الصور</span>
              </button>

              <button
                onClick={
                  cameraReady
                    ? capture
                    : camState === 'denied'
                      ? () => camInputRef.current && camInputRef.current.click()
                      : startCamera
                }
                disabled={busy}
                className="shutter-ring relative flex h-[70px] w-[70px] shrink-0 items-center justify-center rounded-full border-[3px] border-primary/70 bg-primary text-[#1B1405] shadow-[0_10px_30px_-10px_rgba(236,178,78,.8)] transition active:scale-95 disabled:opacity-60"
                aria-label="التقاط صورة"
              >
                <ScanLine size={26} />
              </button>
            </div>

            {notice && (
              <div className="mt-3 flex items-start gap-2 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-[12px] text-amber-200">
                <AlertCircle size={15} className="mt-0.5 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <input
              ref={camInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={onPickFile}
            />
            <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={onPickFile} />
          </div>

          {/* tray + tips */}
          <div className="reveal space-y-4" style={{ animationDelay: '120ms' }}>
            {mode === 'card' ? (
              <div className="card p-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <CreditCard size={16} className="text-primary" />
                    <h2 className="text-sm font-semibold">جهات البطاقة</h2>
                  </div>
                  <span className="rounded-full bg-white/5 px-2.5 py-1 text-[11px] text-[#EDE7DC]/60">
                    {cardReady ? 'جاهزة' : `${(card.front ? 1 : 0) + (card.back ? 1 : 0)}/2`}
                  </span>
                </div>
                <p className="mt-2 text-[12px] leading-relaxed text-[#EDE7DC]/45">
                  صوّري وش البطاقة وبعدين ضهرها — هيتطلعوا فوق بعض في ملف PDF بحجم البطاقة الحقيقي (85.6 × 54 مم) وبجودة عالية. الصورة الجاية هتتحط في: <span className="text-primary/90">{nextSide}</span>.
                </p>
                <div className="mt-3 space-y-2">
                  {['front', 'back'].map((side) => {
                    const page = card[side]
                    const label = side === 'front' ? 'وش البطاقة' : 'ضهر البطاقة'
                    return (
                      <div key={side} className="flex items-center gap-3 rounded-2xl border border-white/10 bg-black/20 p-2">
                        {page ? (
                          <img src={page.thumbUrl} alt={label} className="w-[104px] shrink-0 rounded-lg bg-white object-cover" style={{ aspectRatio: '85.6 / 54' }} />
                        ) : (
                          <div className="flex w-[104px] shrink-0 items-center justify-center rounded-lg border border-dashed border-white/15 text-[10px] text-[#EDE7DC]/30" style={{ aspectRatio: '85.6 / 54' }}>
                            فاضية
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-medium">{label}</p>
                        </div>
                        {page && (
                          <button
                            onClick={() => scanSession.removeCardSlot(side)}
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[#EDE7DC]/40 hover:text-red-300"
                            aria-label={`إعادة تصوير ${label}`}
                          >
                            <RotateCcw size={14} />
                          </button>
                        )}
                      </div>
                    )
                  })}
                </div>
                {cardReady && (
                  <button onClick={openSave} className="btn-primary mt-3 w-full">
                    <Check size={17} /> إنشاء البطاقة
                  </button>
                )}
              </div>
            ) : (
            <div className="card p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <FileText size={16} className="text-primary" />
                  <h2 className="text-sm font-semibold">الصفحات</h2>
                </div>
                <span className="rounded-full bg-white/5 px-2.5 py-1 text-[11px] text-[#EDE7DC]/60">
                  {pages.length ? pagesLabel(pages.length) : 'فاضية'}
                </span>
              </div>

              {pages.length === 0 ? (
                <p className="mt-3 text-[12px] leading-relaxed text-[#EDE7DC]/40">
                  كل صورة بتضيفيها هتتحوّل لصفحة في نفس المستند — تقدرين تضيفي كذا صفحة ورا بعض.
                </p>
              ) : (
                <>
                  <div className="mt-3 grid grid-cols-3 gap-2">
                    {pages.map((p, i) => (
                      <div key={p.id} className="group relative overflow-hidden rounded-xl border border-white/10">
                        <img src={p.thumbUrl} alt="" className="aspect-[3/4] w-full object-cover" />
                        <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1.5 text-[10px] text-white/80">
                          {i + 1}
                        </span>
                        <button
                          onClick={() => scanSession.removePage(p.id)}
                          className="absolute left-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/80"
                          aria-label="حذف الصفحة"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button onClick={openSave} className="btn-primary mt-3 w-full">
                    <Check size={17} /> إنشاء المستند
                  </button>
                  <button
                    onClick={() => scanSession.clearPages()}
                    className="mt-2 w-full py-2 text-center text-[12px] text-[#EDE7DC]/40 hover:text-[#EDE7DC]/70"
                  >
                    مسح كل الصفحات
                  </button>
                </>
              )}
            </div>
            )}

                        {(mode === 'card' ? !cardReady : pages.length === 0) && (
            <div className="card p-4">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-primary" />
                <h2 className="text-sm font-semibold">نصايح لمسحة نضيفة</h2>
              </div>
              <ul className="mt-3 space-y-2 text-[12px] leading-relaxed text-[#EDE7DC]/50">
                <li>• حطّي الورقة على سطح غامق ولونها فاتح — الحواف تبان أحسن.</li>
                <li>• قرّبي الكاميرا لحد ما الورقة تاخد أغلب الإطار.</li>
                <li>• ابعدي عن الضل والانعكاس المباشر.</li>
                <li>• بعد التصوير تقدرين تسحبي الأربع زوايا بإيدك.</li>
              </ul>
            </div>
            )}
          </div>
        </div>
      </div>

      {(mode === 'card' ? cardReady : pages.length > 0) && !modalOpen && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+4.25rem)] z-20 px-4 md:hidden">
          <button onClick={openSave} className="btn-primary w-full shadow-[0_12px_30px_-12px_rgba(0,0,0,.9)]">
            <Check size={17} /> {mode === 'card' ? 'إنشاء البطاقة' : `إنشاء المستند (${pages.length})`}
          </button>
        </div>
      )}

      {modalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/70 backdrop-blur-sm md:items-center"
            style={{ height: 'var(--visual-height, 100dvh)' }}
            onClick={() => (saving ? null : setModalOpen(false))}
          >
            <div
              className="w-full max-w-md overflow-y-auto rounded-t-[28px] border border-white/10 bg-[#16130F] p-5 md:rounded-[28px]"
              style={{ maxHeight: 'calc(var(--visual-height, 100dvh) - 2rem)' }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="u-display text-lg font-semibold">حفظ المستند</h3>
                <button onClick={() => (saving ? null : setModalOpen(false))} className="text-[#EDE7DC]/40">
                  <X size={20} />
                </button>
              </div>
              <p className="mt-1 text-[12px] text-[#EDE7DC]/45">
                {mode === 'card'
                  ? 'وش البطاقة وضهرها جاهزين للحفظ'
                  : `${pagesLabel(pages.length)} جاهزة للحفظ`}
              </p>

              <label className="mt-4 block text-[12px] font-medium text-[#EDE7DC]/60">اسم المستند</label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="مثلاً: عقد الإيجار"
                className="mt-1.5 w-full rounded-2xl border border-white/10 bg-black/40 px-4 py-3 text-[15px] text-[#EDE7DC] outline-none placeholder:text-[#EDE7DC]/25 focus:border-primary/60"
              />

              {saveError && (
                <div className="mt-3 flex items-start gap-2 rounded-2xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
                  <AlertCircle size={15} className="mt-0.5 shrink-0" />
                  <span>{saveError}</span>
                </div>
              )}

              <button onClick={saveDocument} disabled={saving} className="btn-primary mt-5 w-full">
                {saving ? (
                  <>
                    <Loader2 size={17} className="animate-spin" /> بنحفظ…
                  </>
                ) : (
                  <>
                    <Check size={17} /> حفظ في المكتبة
                  </>
                )}
              </button>
              <p className="mt-2 text-center text-[11px] text-[#EDE7DC]/35">
                {mode === 'card'
                  ? 'هيتحفظ وش وضهر البطاقة كصور، ومعاهم ملف PDF بحجم البطاقة الحقيقي جاهز للطباعة.'
                  : 'الصفحات بتتحفظ كصور خاصة بحسابك، وتقدرين تنزّليها PDF في أي وقت.'}
              </p>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
        )}
    </div>
  )
}

function Corner({ className, rotate }) {
  return (
    <div className={className} style={{ transform: `rotate(${rotate}deg)`, width: 26, height: 26 }}>
      <div className="absolute left-0 top-0 h-full w-[2px] rounded bg-primary/90" />
      <div className="absolute left-0 top-0 h-[2px] w-full rounded bg-primary/90" />
    </div>
  )
}
