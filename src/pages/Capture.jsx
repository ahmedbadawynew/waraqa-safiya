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
  Wand2,
  FileDown,
  Pencil,
  Maximize2,
} from 'lucide-react'
import CornerEditor from '../components/CornerEditor'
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
  FILTERS,
} from '../hooks/scan'
import { defaultTitle, pagesLabel } from '../hooks/format'
import { download } from '../lib/download'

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
  const [pendingCard, setPendingCard] = useState(null) // card shot waiting on its enhance sheet
  const [cardFilter, setCardFilter] = useState('auto')
  const [finishOpen, setFinishOpen] = useState(false) // document finish: filter + save choice
  const [finishFilter, setFinishFilter] = useState('auto')
  const [applying, setApplying] = useState(false)
  const [saveProgress, setSaveProgress] = useState('')
  const [manualEdit, setManualEdit] = useState(null) // { target: 'card' | pageIndex, canvas, src, corners }
  const cardPreviewRef = useRef(null)
  const finishPreviewRef = useRef(null)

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

  // Live preview for the card enhance sheet.
  useEffect(() => {
    if (!pendingCard) return
    const t = setTimeout(() => {
      try {
        const filtered = filterCanvas(pendingCard.warped, cardFilter)
        const c = cardPreviewRef.current
        if (c) {
          c.width = filtered.width
          c.height = filtered.height
          const ctx = c.getContext('2d')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, c.width, c.height)
          ctx.drawImage(filtered, 0, 0)
        }
      } catch (e) {
        /* keep the last preview */
      }
    }, 40)
    return () => clearTimeout(t)
  }, [pendingCard, cardFilter])

  // Live preview for the finish sheet (first page, filter applies to all).
  useEffect(() => {
    if (!finishOpen) return
    const src = pages[0] && pages[0].rawCanvas
    if (!src) return
    const t = setTimeout(() => {
      try {
        const filtered = filterCanvas(src, finishFilter)
        const c = finishPreviewRef.current
        if (c) {
          c.width = filtered.width
          c.height = filtered.height
          const ctx = c.getContext('2d')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, c.width, c.height)
          ctx.drawImage(filtered, 0, 0)
        }
      } catch (e) {
        /* keep the last preview */
      }
    }, 40)
    return () => clearTimeout(t)
  }, [finishOpen, finishFilter, pages])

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

  function fallbackCorners(scaled) {
    const dx = scaled.width * 0.02
    const dy = scaled.height * 0.02
    return [
      { x: dx, y: dy },
      { x: scaled.width - dx, y: dy },
      { x: scaled.width - dx, y: scaled.height - dy },
      { x: dx, y: scaled.height - dy },
    ]
  }

  function cardShotCanvas(srcCanvas) {
    // Card shots are landscape by design: crop the middle of the frame to the
    // card's 85.6 x 54 ratio and straighten. The filter comes later — the user
    // picks it on the enhance sheet before the shot files into a side.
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
    if (!corners) corners = fallbackCorners(scaled)
    let warped = scaled
    try {
      warped = warpCanvas(scaled, corners)
    } catch (e) {
      /* keep the plain crop if straightening fails */
    }
    return warped
  }

  async function autoPageCanvas(srcCanvas) {
    // Document shots run the same automatic pipeline the card got: detect the
    // edges and straighten, no detour through the corner editor. Returns the
    // straightened, still-unfiltered canvas.
    const scaled = imageToCanvas(srcCanvas, MAX_RAW)
    let corners = detectCorners(scaled)
    if (!corners) corners = fallbackCorners(scaled)
    let warped = scaled
    try {
      warped = warpCanvas(scaled, corners)
    } catch (e) {
      /* keep the plain capture if straightening fails */
    }
    return warped
  }

  async function pageFromCanvas(warped, filter) {
    const filtered = filterCanvas(warped, filter)
    const blob = await canvasToBlob(filtered, 0.9)
    const thumbUrl = canvasToDataUrl(filtered, 320, 0.72)
    return {
      id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      blob,
      url: URL.createObjectURL(blob),
      thumbUrl,
      rawCanvas: warped,
      filter,
    }
  }

  async function cardTrueSizeBlob(page) {
    // "الحجم الطبيعي": the card's real dimensions (85.6 x 54 mm) at print
    // resolution — 300 DPI gives 1011 x 638 px.
    try {
      const bmp = await createImageBitmap(page.blob)
      const c = createCanvas(1011, 638)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 1011, 638)
      ctx.drawImage(bmp, 0, 0, 1011, 638)
      if (bmp.close) bmp.close()
      return await canvasToBlob(c, 0.92)
    } catch (e) {
      return page.blob
    }
  }

  async function cardCombinedImageBlob() {
    // "زي الـ PDF بس صورة": both sides in ONE image, stacked like the card PDF,
    // each at the card's real size (85.6 x 54 mm at 300 DPI = 1011 x 638 px)
    // with a 5 mm gap between them.
    const W = 1011
    const GAP = 59
    const H = 638 * 2 + GAP
    try {
      const front = await createImageBitmap(card.front.blob)
      const back = await createImageBitmap(card.back.blob)
      const c = createCanvas(W, H)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, W, H)
      ctx.drawImage(front, 0, 0, W, 638)
      ctx.drawImage(back, 0, 638 + GAP, W, 638)
      if (front.close) front.close()
      if (back.close) back.close()
      return await canvasToBlob(c, 0.92)
    } catch (e) {
      return null
    }
  }

  async function confirmCardShot() {
    if (!pendingCard) return
    try {
      const page = await pageFromCanvas(pendingCard.warped, cardFilter)
      const went = scanSession.addPage(page)
      setPendingCard(null)
      setNotice(went === 'back' ? 'تمام! الاتنين جاهزين — اضغط حفظ البطاقة.' : 'اتضاح الوش ✅ دلوقتي صوّري الضهر.')
    } catch (e) {
      setNotice('تعذّر تجهيز الصورة، جرّبي تاني.')
    }
  }

  async function confirmFinish() {
    if (!pages.length || applying) return
    setApplying(true)
    try {
      const rebuilt = []
      for (const p of pages) {
        rebuilt.push(p.rawCanvas ? await pageFromCanvas(p.rawCanvas, finishFilter) : p)
      }
      scanSession.setPages(rebuilt)
      setFinishOpen(false)
      openSave()
    } catch (e) {
      setNotice('تعذّر تحسين الصفحات، جرّبي تاني.')
    } finally {
      setApplying(false)
    }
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
        // The shot goes straight to its enhance sheet: the user picks the
        // filter, then it files into the next free side.
        setCardFilter('auto')
        setPendingCard({ warped: cardShotCanvas(frame) })
      } else {
        const warped = await autoPageCanvas(frame)
        const page = await pageFromCanvas(warped, 'auto')
        scanSession.addPage(page)
        setNotice(`تمام! المستند بقى ${pagesLabel(pages.length + 1)} — صوّر الصفحة اللي بعدها أو اضغط إنهاء.`)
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
        setCardFilter('auto')
        setPendingCard({ warped: cardShotCanvas(img) })
      } else {
        openEditor(imageToCanvas(img, MAX_RAW))
      }
    } catch (err) {
      setNotice('تعذّر فتح الصورة، جرّبي صورة تانية.')
    } finally {
      setBusy(false)
    }
  }

  async function saveDocumentImages() {
    if (saving || !pages.length) return
    setSaving(true)
    setSaveError('')
    setSaveProgress('')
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
      // "حفظ صور": EVERY page of this document lands on the device as its own
      // image file. Downloads run one at a time with a small gap — browsers
      // drop rapid-fire downloads, and one failure must not skip the rest.
      const name = (title.trim() || defaultTitle()).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'مستند'
      let saved = 0
      for (let i = 0; i < urls.length; i++) {
        setSaveProgress(`بنحفظ الصور ${i + 1} من ${urls.length}…`)
        try {
          await download.saveImage(urls[i], `${name}-${i + 1}.jpg`)
          saved++
        } catch (e) {
          /* one image failing must not stop the rest */
        }
        await new Promise((r) => setTimeout(r, 500))
      }
      setSaveProgress('')
      setModalOpen(false)
      if (saved === urls.length) {
        navigate(`/doc/${id}`, { replace: true })
      } else {
        setNotice(`اتحفظت ${saved} من ${urls.length} صور — الباقي تنزّله من صفحة المستند بزرار «حفظ الصور».`)
      }
    } catch (err) {
      setSaveError(err && err.say ? err.say : 'تعذّر حفظ الصور، جرّبي تاني.')
      setSaveProgress('')
    } finally {
      setSaving(false)
    }
  }

  // ── manual edges ────────────────────────────────────────────────────────
  // Auto detection runs on every shot, but the corners stay adjustable: the
  // user can drag them by hand on any shot before it is filed.
  function openCardManual() {
    if (!pendingCard) return
    const c = pendingCard.warped
    setManualEdit({ target: 'card', canvas: c, src: canvasToDataUrl(c, 1200), corners: fallbackCorners(c) })
  }

  function openPageManual(i) {
    const p = pages[i]
    if (!p || !p.rawCanvas) return
    setManualEdit({ target: i, canvas: p.rawCanvas, src: canvasToDataUrl(p.rawCanvas, 1200), corners: fallbackCorners(p.rawCanvas) })
  }

  async function confirmManualEdit() {
    const m = manualEdit
    if (!m || applying) return
    setApplying(true)
    try {
      const warped = warpCanvas(m.canvas, m.corners)
      if (m.target === 'card') {
        setPendingCard({ warped })
      } else {
        const p = pages[m.target]
        const rebuilt = await pageFromCanvas(warped, (p && p.filter) || 'auto')
        const arr = pages.slice()
        arr[m.target] = rebuilt
        scanSession.setPages(arr)
      }
      setManualEdit(null)
    } catch (e) {
      setNotice('تعذّر تطبيق الحدود، جرّبي تاني.')
    } finally {
      setApplying(false)
    }
  }

  function openSave() {  function openSave() {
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
      // "حفظ PDF" delivers a real PDF file: generate it now from the same
      // uploaded pages and store it on the document.
      try {
        const safeName = (title.trim() || defaultTitle()).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'مستند'
        const pdf = await docs.pdf(
          {
            title: title.trim() || defaultTitle(),
            dir: 'rtl',
            pages: urls.map((u) => ({ sections: [{ type: 'image', url: u }] })),
          },
          { filename: `${safeName}.pdf` },
        )
        await db.update('documents', id, { pdf })
      } catch (e) {
        /* the document itself is saved; its PDF can still be generated later */
      }
      scanSession.reset()
      setModalOpen(false)
      navigate(`/doc/${id}`, { replace: true })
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
        // Stored at the card's natural size (85.6 x 54 mm at 300 DPI) so the
        // saved images come out true size, same as the PDF.
        const blob = await cardTrueSizeBlob(card[side])
        const { url } = await storage.upload(blob, `card-${side}-${Date.now()}.jpg`, { private: true })
        urls.push(url)
      }
      // The card PDF is generated on the server from the SAME images, placed at
      // the card's true size (85.6 x 54 mm) so a 100% print comes out real size.
      const safeName = (title.trim() || defaultTitle()).replace(/[\\/:*?"<>|]+/g, '-').trim().slice(0, 60) || 'card'
      const file = await docs.cardPdf({ front: urls[0], back: urls[1], filename: `${safeName}.pdf` })
      // Same layout as the PDF but as a single image: front and back in one
      // picture at the card's natural size.
      let cardImage = null
      try {
        const imgBlob = await cardCombinedImageBlob()
        if (imgBlob) {
          const { url } = await storage.upload(imgBlob, `card-image-${Date.now()}.jpg`, { private: true })
          cardImage = url
        }
      } catch (e) {
        /* the PDF still saves without it */
      }
      const id = crypto.randomUUID()
      await db.insert(
        'documents',
        {
          title: title.trim() || defaultTitle(),
          pages: urls,
          pageCount: urls.length,
          thumb: urls[0] || '',
          cardPdf: file,
          cardImage,
        },
        id,
      )
      scanSession.reset()
      setModalOpen(false)
      navigate(`/doc/${id}`, { replace: true })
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
          <h1 className="u-display mt-1 text-2xl md:text-3xl font-semibold">
            {mode === 'card' ? 'امسحي بطاقتك' : 'امسحي ورقتك'}
          </h1>
          <p className="mt-1 text-sm text-[#EDE7DC]/50">
            {mode === 'card'
              ? 'صوّري الوش وبعده الضهر — وبعد كل صورة تختارين نمط التحسين.'
              : 'صوّري الورقة، التطبيق يكشف الحواف ويصحّح الميل ويطلع المستند زي السكانر.'}
          </p>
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
                  صوّري وش البطاقة وبعدين ضهرها — بعد كل صورة تختارين نمط التحسين، والحفظ بيطلع صورة واحدة فيها الوش والضهر بحجم البطاقة الطبيعي (85.6 × 54 مم). الصورة الجاية هتتحط في: <span className="text-primary/90">{nextSide}</span>.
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
                    <Check size={17} /> حفظ البطاقة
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
                        <button
                          onClick={() => openPageManual(i)}
                          className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white/80"
                          aria-label="تعديل حدود الصفحة"
                        >
                          <Pencil size={12} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex gap-2">
                    <button
                      onClick={startCamera}
                      className="btn-ghost flex-1 !text-[13px]"
                    >
                      <Camera size={16} /> إضافة ورقة
                    </button>
                    <button
                      onClick={() => {
                        setFinishFilter('auto')
                        setFinishOpen(true)
                      }}
                      className="btn-primary flex-1 !text-[13px]"
                    >
                      <Check size={16} /> إنهاء
                    </button>
                  </div>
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
                <li>• بعد كل صورة تضيفي صفحة تانية، ولما تخلصي اضغطي «إنهاء» لاختيار التحسين والحفظ.</li>
              </ul>
            </div>
            )}
          </div>
        </div>
      </div>

      {(mode === 'card' ? cardReady : pages.length > 0) && !modalOpen && (
        <div className="fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+4.25rem)] z-20 px-4 md:hidden">
          <button
            onClick={() => {
              if (mode === 'card') {
                openSave()
              } else {
                setFinishFilter('auto')
                setFinishOpen(true)
              }
            }}
            className="btn-primary w-full shadow-[0_12px_30px_-12px_rgba(0,0,0,.9)]"
          >
            <Check size={17} /> {mode === 'card' ? 'حفظ البطاقة' : 'إنهاء'}
          </button>
        </div>
      )}

      {pendingCard &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 backdrop-blur-sm md:items-center"
            style={{ height: 'var(--visual-height, 100dvh)' }}
          >
            <div
              className="w-full max-w-md overflow-y-auto rounded-t-[28px] border border-white/10 bg-[#16130F] p-5 md:rounded-[28px]"
              style={{ maxHeight: 'calc(var(--visual-height, 100dvh) - 2rem)' }}
            >
              <h3 className="u-display text-lg font-semibold">تحسين صورة البطاقة</h3>
              <p className="mt-1 text-[12px] text-[#EDE7DC]/45">
                اختار النمط اللي يناسب الصورة، وبعدها تتحط في <span className="text-primary/90">{nextSide}</span>.
              </p>
              <div className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-black">
                <canvas ref={cardPreviewRef} className="block h-auto w-full" />
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setCardFilter(f.id)}
                    className={`rounded-2xl border px-3 py-2.5 text-right transition active:scale-[0.98] ${
                      cardFilter === f.id
                        ? 'border-primary/60 bg-primary/15 text-primary'
                        : 'border-white/10 text-[#EDE7DC]/70 hover:bg-white/5'
                    }`}
                  >
                    <span className="block text-[13px] font-semibold">{f.label}</span>
                    <span className="block text-[10px] opacity-60">{f.hint}</span>
                  </button>
                ))}
              </div>
              <button
                onClick={openCardManual}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-2xl border border-white/10 py-2.5 text-center text-[12px] text-[#EDE7DC]/60 hover:bg-white/5"
              >
                <Pencil size={14} /> تعديل الحدود يدوي
              </button>
              <button onClick={confirmCardShot} className="btn-primary mt-4 w-full">
                <Check size={17} /> تمام — إضافة لجهة البطاقة
              </button>
              <button onClick={() => setPendingCard(null)} className="mt-2 w-full py-2 text-center text-[12px] text-[#EDE7DC]/50">
                إعادة التصوير
              </button>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
        )}

      {finishOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 backdrop-blur-sm md:items-center"
            style={{ height: 'var(--visual-height, 100dvh)' }}
          >
            <div
              className="w-full max-w-md overflow-y-auto rounded-t-[28px] border border-white/10 bg-[#16130F] p-5 md:rounded-[28px]"
              style={{ maxHeight: 'calc(var(--visual-height, 100dvh) - 2rem)' }}
            >
              <h3 className="u-display text-lg font-semibold">تحسين الصفحات</h3>
              <p className="mt-1 text-[12px] text-[#EDE7DC]/45">
                النمط بيتطبق على كل صفحات المستند ({pagesLabel(pages.length)}). المعاينة دي أول صفحة.
              </p>
              <div className="mt-3 overflow-hidden rounded-2xl border border-white/10 bg-black">
                {pages[0] && pages[0].rawCanvas ? (
                  <canvas ref={finishPreviewRef} className="block h-auto w-full" />
                ) : (
                  pages[0] && <img src={pages[0].thumbUrl} alt="" className="block h-auto w-full" />
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {FILTERS.map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setFinishFilter(f.id)}
                    className={`rounded-2xl border px-3 py-2.5 text-right transition active:scale-[0.98] ${
                      finishFilter === f.id
                        ? 'border-primary/60 bg-primary/15 text-primary'
                        : 'border-white/10 text-[#EDE7DC]/70 hover:bg-white/5'
                    }`}
                  >
                    <span className="block text-[13px] font-semibold">{f.label}</span>
                    <span className="block text-[10px] opacity-60">{f.hint}</span>
                  </button>
                ))}
              </div>
              <button onClick={confirmFinish} disabled={applying} className="btn-primary mt-4 w-full">
                {applying ? (
                  <>
                    <Loader2 size={17} className="animate-spin" /> بنجهّز الصفحات…
                  </>
                ) : (
                  <>
                    <Wand2 size={17} /> تمام — اختيار الحفظ
                  </>
                )}
              </button>
              <button onClick={() => setFinishOpen(false)} className="mt-2 w-full py-2 text-center text-[12px] text-[#EDE7DC]/50">
                رجوع للمسح
              </button>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
        )}

      {manualEdit &&
        createPortal(
          <div className="fixed inset-0 z-[70] flex flex-col bg-black/90" style={{ height: 'var(--visual-height, 100dvh)' }}>
            <div className="shrink-0 px-4 pb-2 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)]">
              <div className="mx-auto flex w-full max-w-3xl items-center justify-between">
                <h3 className="u-display text-[15px] font-semibold">حدّد حدود الصورة</h3>
                <button onClick={() => setManualEdit(null)} className="text-[#EDE7DC]/50" aria-label="إغلاق">
                  <X size={20} />
                </button>
              </div>
              <p className="mx-auto mt-1 w-full max-w-3xl text-[11px] text-[#EDE7DC]/45">
                اسحب الدواير الأربعة على زوايا الصورة.
              </p>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-2">
              <div className="mx-auto w-full max-w-3xl overflow-hidden rounded-2xl border border-white/10 bg-black">
                <CornerEditor
                  src={manualEdit.src}
                  width={manualEdit.canvas.width}
                  height={manualEdit.canvas.height}
                  corners={manualEdit.corners}
                  onChange={(c) => setManualEdit({ ...manualEdit, corners: c })}
                />
              </div>
              <div className="mx-auto mt-2 flex w-full max-w-3xl gap-2">
                <button
                  onClick={() => setManualEdit({ ...manualEdit, corners: detectCorners(manualEdit.canvas) || manualEdit.corners })}
                  className="btn-ghost flex-1 !text-[12px]"
                >
                  <Wand2 size={15} /> كشف تلقائي
                </button>
                <button
                  onClick={() => setManualEdit({ ...manualEdit, corners: fallbackCorners(manualEdit.canvas) })}
                  className="btn-ghost flex-1 !text-[12px]"
                >
                  <Maximize2 size={15} /> الإطار كله
                </button>
              </div>
            </div>
            <div className="shrink-0 border-t border-white/10 bg-[#0C0B09]/95 px-4 py-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)]">
              <div className="mx-auto w-full max-w-3xl">
                <button onClick={confirmManualEdit} disabled={applying} className="btn-primary w-full">
                  {applying ? (
                    <>
                      <Loader2 size={17} className="animate-spin" /> بتطبيق الحدود…
                    </>
                  ) : (
                    <>
                      <Check size={17} /> تمّ
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>,
          document.getElementById('app-shell') || document.body,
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

              {mode === 'card' ? (
                <button onClick={saveCardDocument} disabled={saving} className="btn-primary mt-5 w-full">
                  {saving ? (
                    <>
                      <Loader2 size={17} className="animate-spin" /> بنحفظ…
                    </>
                  ) : (
                    <>
                      <Check size={17} /> حفظ البطاقة
                    </>
                  )}
                </button>
              ) : (
                <div className="mt-5 flex gap-2">
                  <button onClick={saveDocument} disabled={saving} className="btn-primary flex-1">
                    {saving ? <Loader2 size={17} className="animate-spin" /> : <FileDown size={16} />}
                    حفظ PDF
                  </button>
                  <button onClick={saveDocumentImages} disabled={saving} className="btn-ghost flex-1">
                    {saving ? <Loader2 size={17} className="animate-spin" /> : <ImageIcon size={16} />}
                    حفظ صور
                  </button>
                </div>
              )}
              {saving && saveProgress && (
                <p className="mt-2 text-center text-[12px] text-[#EDE7DC]/60">{saveProgress}</p>
              )}
              <p className="mt-2 text-center text-[11px] text-[#EDE7DC]/35">
                {mode === 'card'
                  ? 'بتتحفظ صورة واحدة فيها الوش والضهر بحجم البطاقة الطبيعي، ومعاها ملف PDF جاهز للطباعة.'
                  : 'حفظ PDF يطلع ملف واحد، وحفظ صور ينزّل كل صفحة كصورة مستقلة.'}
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
