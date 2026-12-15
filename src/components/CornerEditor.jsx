import { useRef } from 'react'

/**
 * Drag the four corners of the document over the captured photo.
 * corners: [{x,y} × 4] in source-image pixel coordinates.
 */
export default function CornerEditor({ src, width, height, corners, onChange }) {
  const wrapRef = useRef(null)
  const dragRef = useRef(-1)

  function move(index, clientX, clientY) {
    const el = wrapRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = Math.min(width, Math.max(0, ((clientX - rect.left) / rect.width) * width))
    const y = Math.min(height, Math.max(0, ((clientY - rect.top) / rect.height) * height))
    const next = corners.map((c, i) => (i === index ? { x, y } : c))
    onChange(next)
  }

  function onPointerDown(index) {
    return (e) => {
      e.preventDefault()
      dragRef.current = index
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch (err) {
        /* ignore */
      }
    }
  }

  function onPointerMove(e) {
    if (dragRef.current < 0) return
    move(dragRef.current, e.clientX, e.clientY)
  }

  function onPointerUp() {
    dragRef.current = -1
  }

  const poly = corners.map((c) => `${c.x},${c.y}`).join(' ')
  const outer = `M0 0 H${width} V${height} H0 Z`
  const inner = `M${corners.map((c) => `${c.x} ${c.y}`).join(' L')} Z`

  return (
    <div ref={wrapRef} className="relative w-full select-none touch-none">
      <img
        src={src}
        alt=""
        draggable={false}
        className="block w-full h-auto rounded-2xl"
        style={{ pointerEvents: 'none' }}
      />
      <svg
        className="absolute inset-0 h-full w-full"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        style={{ pointerEvents: 'none' }}
      >
        <path d={outer + ' ' + inner} fill="#000" fillOpacity="0.55" fillRule="evenodd" />
        <polygon
          points={poly}
          fill="none"
          stroke="#ECB24E"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
          strokeLinejoin="round"
        />
        <polygon
          points={poly}
          fill="none"
          stroke="#ECB24E"
          strokeOpacity="0.25"
          strokeWidth="10"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {corners.map((c, i) => (
        <div
          key={i}
          role="button"
          tabIndex={0}
          aria-label={`زاوية ${i + 1}`}
          onPointerDown={onPointerDown(i)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          className="absolute z-10 flex items-center justify-center rounded-full"
          style={{
            left: `${(c.x / width) * 100}%`,
            top: `${(c.y / height) * 100}%`,
            width: 44,
            height: 44,
            transform: 'translate(-50%, -50%)',
            touchAction: 'none',
            cursor: 'grab',
          }}
        >
          <span
            className="block rounded-full border-2 border-[#1B1405] bg-primary shadow-[0_2px_10px_rgba(0,0,0,.45)]"
            style={{ width: 20, height: 20 }}
          />
        </div>
      ))}
    </div>
  )
}
