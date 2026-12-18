import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, Loader2, Check, RotateCcw, Maximize2, Wand2 } from 'lucide-react'
import CornerEditor from '../components/CornerEditor'
import { scanSession, useScanSession } from '../hooks/scanSession'
import {
  canvasToBlob,
  canvasToDataUrl,
  detectCorners,
  filterCanvas,
  warpCanvas,
  FILTERS,
} from '../hooks/scan'

export default function Edit() {
  const { raw } = useScanSession()
  const navigate = useNavigate()
  const [stage, setStage] = useState('crop')
  const [corners, setCorners] = useState(raw ? raw.corners : null)
  const [filter, setFilter] = useState('auto')
  const [busy, setBusy] = useState(false)
  const [rendering, setRendering] = useState(false)
  const [error, setError] = useState('')
  const warpedRef = useRef(null)
  const previewRef = useRef(null)

  useEffect(() => {
    if (!raw) navigate('/', { replace: true })
  }, [raw, navigate])

  useEffect(() => {
    if (stage !== 'enhance' || !warpedRef.current) return
    let alive = true
    setRendering(true)
    const t = setTimeout(() => {
      if (!alive) return
      try {
        const filtered = filterCanvas(warpedRef.current, filter)
        const c = previewRef.current
        if (c) {
          c.width = filtered.width
          c.height = filtered.height
          const ctx = c.getContext('2d')
          ctx.fillStyle = '#fff'
          ctx.fillRect(0, 0, c.width, c.height)
          ctx.drawImage(filtered, 0, 0)
        }
      } catch (e) {
        setError('تعذّر تحسين الصورة، جرّبي فلتر تاني.')
      }
      if (alive) setRendering(false)
    }, 40)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [stage, filter])

  if (!raw || !corners) return null

  async function goNext() {
    if (busy) return
    setBusy(true)
    setError('')
    await new Promise((r) => setTimeout(r, 40))
    try {
      warpedRef.current = warpCanvas(raw.canvas, corners)
      setStage('enhance')
    } catch (e) {
      setError('تعذّر تصحيح الصورة، جرّبي تعديل الزوايا.')
    } finally {
      setBusy(false)
    }
  }

  async function addPage() {
    if (busy || !warpedRef.current) return
    setBusy(true)
    setError('')
    await new Promise((r) => setTimeout(r, 40))
    try {
      const filtered = filterCanvas(warpedRef.current, filter)
      const blob = await canvasToBlob(filtered, 0.9)
      const thumbUrl = canvasToDataUrl(filtered, 320, 0.72)
      const url = URL.createObjectURL(blob)
      const page = {
        id: `p_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        blob,
        url,
        thumbUrl,
        // The straightened, unfiltered canvas: the finish step can re-apply a
        // different enhancement to every page of the document.
        rawCanvas: warpedRef.current,
      }
      const went = scanSession.addPage(page)
      if (went === null) {
        // Card mode with both sides already filled: keep nothing, tell the user.
        URL.revokeObjectURL(page.url)
        setError('جهتا البطاقة كاملتين. ارجعي لصفحة المسح وامسحي جهة لو عايزة تعيدي تصويرها.')
        return
      }
      scanSession.setRaw(null)
      // Back to the scanner with the camera already opening for the next
      // page. replace: the editor entry leaves the history, so the device
      // back button follows the way the user came in and out, not every
      // page the flow opened.
      navigate('/', { state: { autoCam: true }, replace: true })
    } catch (e) {
      setError('تعذّر تجهيز الصفحة، جرّبي تاني.')
    } finally {
      setBusy(false)
    }
  }

  function redetect() {
    setCorners(detectCorners(raw.canvas))
  }

  function fillFrame() {
    const w = raw.canvas.width
    const h = raw.canvas.height
    const dx = w * 0.02
    const dy = h * 0.02
    setCorners([
      { x: dx, y: dy },
      { x: w - dx, y: dy },
      { x: w - dx, y: h - dy },
      { x: dx, y: h - dy },
    ])
  }

  return (
    <div className="flex h-full flex-col">
      {/* top bar */}
      <div className="shrink-0 border-b border-white/10 px-4 pb-3 pt-[calc(env(safe-area-inset-top,0px)+0.75rem)] md:px-8">
        <div className="mx-auto flex w-full max-w-4xl items-center gap-3">
          <button
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/', { replace: true }))}
            className="flex h-10 w-10 items-center justify-center rounded-full border border-white/10 text-[#EDE7DC]/70"
            aria-label="رجوع"
          >
            <ArrowRight size={18} />
          </button>
          <div className="flex-1">
            <p className="text-[11px] text-[#EDE7DC]/40">
              {stage === 'crop' ? 'الخطوة ١ من ٢' : 'الخطوة ٢ من ٢'}
            </p>
            <h1 className="u-display text-[15px] font-semibold">
              {stage === 'crop' ? 'حدّدي حواف الورقة' : 'حسّني النتيجة'}
            </h1>
          </div>
          {stage === 'enhance' && (
            <button
              onClick={() => setStage('crop')}
              className="rounded-full border border-white/10 px-3 py-2 text-[12px] text-[#EDE7DC]/70"
            >
              الزوايا
            </button>
          )}
        </div>
      </div>

      {/* body */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-8">
        <div className="mx-auto w-full max-w-3xl">
          {stage === 'crop' ? (
            <>
              <p className="mb-3 text-center text-[12px] text-[#EDE7DC]/45">
                اسحبي الدواير على الأربع زوايا — لو الكشف التلقائي ظبطها سيبيها زي ما هي.
              </p>
              <div className="overflow-hidden rounded-2xl border border-white/10 bg-black">
                <CornerEditor
                  src={raw.previewUrl}
                  width={raw.canvas.width}
                  height={raw.canvas.height}
                  corners={corners}
                  onChange={setCorners}
                />
              </div>
              <div className="mt-3 flex gap-2">
                <button onClick={redetect} className="btn-ghost flex-1 !text-[12px]">
                  <Wand2 size={15} /> كشف تلقائي
                </button>
                <button onClick={fillFrame} className="btn-ghost flex-1 !text-[12px]">
                  <Maximize2 size={15} /> استخدام الإطار كله
                </button>
              </div>
            </>
          ) : (
            <>
              <div className="relative overflow-hidden rounded-2xl border border-white/10 bg-[#1a1712]">
                <canvas ref={previewRef} className="block h-auto w-full" />
                {rendering && (
                  <div className="absolute inset-0 flex items-center justify-center bg-black/50">
                    <div className="flex items-center gap-2 rounded-full bg-black/70 px-3 py-1.5 text-[12px] text-white">
                      <Loader2 size={14} className="animate-spin" /> بمعالج…
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4">
                <p className="mb-2 text-[12px] font-medium text-[#EDE7DC]/55">نمط التحسين</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {FILTERS.map((f) => (
                    <button
                      key={f.id}
                      onClick={() => setFilter(f.id)}
                      className={`rounded-2xl border px-3 py-2.5 text-right transition active:scale-[0.98] ${
                        filter === f.id
                          ? 'border-primary/60 bg-primary/15 text-primary'
                          : 'border-white/10 text-[#EDE7DC]/70 hover:bg-white/5'
                      }`}
                    >
                      <span className="block text-[13px] font-semibold">{f.label}</span>
                      <span className="block text-[10px] opacity-60">{f.hint}</span>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}

          {error && (
            <p className="mt-3 rounded-2xl border border-red-400/30 bg-red-500/10 px-3 py-2 text-[12px] text-red-200">
              {error}
            </p>
          )}
        </div>
      </div>

      {/* action bar */}
      <div className="shrink-0 border-t border-white/10 bg-[#0C0B09]/95 px-4 py-3 pb-[calc(env(safe-area-inset-bottom,0px)+0.75rem)] backdrop-blur md:px-8">
        <div className="mx-auto w-full max-w-3xl">
          {stage === 'crop' ? (
            <button onClick={goNext} disabled={busy} className="btn-primary w-full">
              {busy ? (
                <>
                  <Loader2 size={17} className="animate-spin" /> بصحّح المنظور…
                </>
              ) : (
                <>
                  <Check size={17} /> التالي
                </>
              )}
            </button>
          ) : (
            <div className="flex gap-2">
              <button onClick={() => setStage('crop')} className="btn-ghost !px-4">
                <RotateCcw size={16} />
              </button>
              <button onClick={addPage} disabled={busy} className="btn-primary flex-1">
                {busy ? (
                  <>
                    <Loader2 size={17} className="animate-spin" /> بجهّز الصفحة…
                  </>
                ) : (
                  <>
                    <Check size={17} /> إضافة الصفحة
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
