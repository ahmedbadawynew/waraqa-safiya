/**
 * Image engine for the scanner: edge detection, perspective correction (warp)
 * and scan filters. Everything runs in the browser on a canvas.
 */

export const MAX_RAW = 2200
export const MAX_OUT = 1600

function clamp(v, a, b) {
  return v < a ? a : v > b ? b : v
}

export function createCanvas(w, h) {
  const c = document.createElement('canvas')
  c.width = Math.max(1, Math.round(w))
  c.height = Math.max(1, Math.round(h))
  return c
}

/** Draw an image / video / canvas into a canvas capped at maxDim on the long side. */
export function imageToCanvas(source, maxDim = MAX_RAW) {
  const w = source.naturalWidth || source.videoWidth || source.width
  const h = source.naturalHeight || source.videoHeight || source.height
  if (!w || !h) throw new Error('empty source')
  const s = Math.min(1, maxDim / Math.max(w, h))
  const c = createCanvas(w * s, h * s)
  const ctx = c.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, c.width, c.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, c.width, c.height)
  return c
}

export function loadImageUrl(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('image load failed'))
    img.src = src
  })
}

export function loadImageFile(file) {
  const url = URL.createObjectURL(file)
  return loadImageUrl(url).then((img) => {
    setTimeout(() => URL.revokeObjectURL(url), 2000)
    return img
  })
}

export function canvasToDataUrl(canvas, maxW, quality = 0.82) {
  const s = Math.min(1, maxW / canvas.width)
  const out = createCanvas(canvas.width * s, canvas.height * s)
  const ctx = out.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, out.width, out.height)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(canvas, 0, 0, out.width, out.height)
  return out.toDataURL('image/jpeg', quality)
}

export function canvasToBlob(canvas, quality = 0.9) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('encode failed'))),
      'image/jpeg',
      quality,
    )
  })
}

/* ────────────────────────────── corner detection ───────────────────────────── */

function fallbackCorners(w, h) {
  const dx = w * 0.035
  const dy = h * 0.035
  return [
    { x: dx, y: dy },
    { x: w - dx, y: dy },
    { x: w - dx, y: h - dy },
    { x: dx, y: h - dy },
  ]
}

function polyArea(p) {
  let a = 0
  for (let i = 0; i < p.length; i++) {
    const j = (i + 1) % p.length
    a += p[i].x * p[j].y - p[j].x * p[i].y
  }
  return Math.abs(a) / 2
}

function isConvex(p) {
  let sign = 0
  for (let i = 0; i < p.length; i++) {
    const a = p[i]
    const b = p[(i + 1) % p.length]
    const c = p[(i + 2) % p.length]
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)
    if (Math.abs(cross) < 1e-6) continue
    const s = cross > 0 ? 1 : -1
    if (sign === 0) sign = s
    else if (s !== sign) return false
  }
  return sign !== 0
}

/**
 * Approximate the document's four corners. Returns
 * [{x,y},{x,y},{x,y},{x,y}] — top-left, top-right, bottom-right, bottom-left.
 */
export function detectCorners(canvas) {
  try {
    const W = 320
    const scale = W / canvas.width
    const H = Math.max(4, Math.round(canvas.height * scale))
    const small = createCanvas(W, H)
    const sctx = small.getContext('2d', { willReadFrequently: true })
    sctx.drawImage(canvas, 0, 0, W, H)
    const data = sctx.getImageData(0, 0, W, H).data
    const n = W * H

    const gray = new Float32Array(n)
    for (let i = 0; i < n; i++) {
      gray[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]
    }

    const mag = new Float32Array(n)
    let maxMag = 0
    for (let y = 1; y < H - 1; y++) {
      const row = y * W
      for (let x = 1; x < W - 1; x++) {
        const i = row + x
        const gx =
          -gray[i - W - 1] - 2 * gray[i - 1] - gray[i + W - 1] +
          gray[i - W + 1] + 2 * gray[i + 1] + gray[i + W + 1]
        const gy =
          -gray[i - W - 1] - 2 * gray[i - W] - gray[i - W + 1] +
          gray[i + W - 1] + 2 * gray[i + W] + gray[i + W + 1]
        const m = Math.abs(gx) + Math.abs(gy)
        mag[i] = m
        if (m > maxMag) maxMag = m
      }
    }

    if (maxMag < 30) return fallbackCorners(canvas.width, canvas.height)

    const hist = new Uint32Array(256)
    for (let i = 0; i < n; i++) hist[Math.min(255, (mag[i] / maxMag) * 255) | 0]++
    const target = n * 0.04
    let acc = 0
    let thr = maxMag * 0.2
    for (let b = 255; b >= 0; b--) {
      acc += hist[b]
      if (acc >= target) {
        thr = (b / 255) * maxMag
        break
      }
    }
    thr = Math.max(thr, maxMag * 0.12)

    let tl = null
    let tr = null
    let br = null
    let bl = null
    let tlV = Infinity
    let trV = -Infinity
    let brV = -Infinity
    let blV = Infinity
    let count = 0

    for (let y = 1; y < H - 1; y++) {
      const row = y * W
      for (let x = 1; x < W - 1; x++) {
        const i = row + x
        if (mag[i] < thr) continue
        let support = 0
        if (mag[i - 1] >= thr) support++
        if (mag[i + 1] >= thr) support++
        if (mag[i - W] >= thr) support++
        if (mag[i + W] >= thr) support++
        if (support < 2) continue
        count++
        if (x + y < tlV) {
          tlV = x + y
          tl = { x, y }
        }
        if (x - y > trV) {
          trV = x - y
          tr = { x, y }
        }
        if (x + y > brV) {
          brV = x + y
          br = { x, y }
        }
        if (x - y < blV) {
          blV = x - y
          bl = { x, y }
        }
      }
    }

    if (!tl || !tr || !br || !bl || count < 40) return fallbackCorners(canvas.width, canvas.height)

    const sx = canvas.width / W
    const sy = canvas.height / H
    const pts = [tl, tr, br, bl].map((p) => ({ x: p.x * sx, y: p.y * sy }))
    const area = polyArea(pts)
    if (area < canvas.width * canvas.height * 0.12) return fallbackCorners(canvas.width, canvas.height)
    if (!isConvex(pts)) return fallbackCorners(canvas.width, canvas.height)
    return pts
  } catch (e) {
    return fallbackCorners(canvas.width, canvas.height)
  }
}

/* ───────────────────────────── perspective warp ───────────────────────────── */

function solve(A, b) {
  const n = b.length
  for (let i = 0; i < n; i++) {
    let p = i
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r
    if (Math.abs(A[p][i]) < 1e-12) return null
    if (p !== i) {
      const t = A[p]
      A[p] = A[i]
      A[i] = t
      const tb = b[p]
      b[p] = b[i]
      b[i] = tb
    }
    const piv = A[i][i]
    for (let r = 0; r < n; r++) {
      if (r === i) continue
      const f = A[r][i] / piv
      if (!f) continue
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c]
      b[r] -= f * b[i]
    }
  }
  const x = new Array(n)
  for (let i = 0; i < n; i++) x[i] = b[i] / A[i][i]
  return x
}

/** Homography mapping src[i] → dst[i] (i = 0..3). Returns [a,b,c,d,e,f,g,h] or null. */
function homography(src, dst) {
  const A = []
  const b = []
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i]
    const X = dst[i].x
    const Y = dst[i].y
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X])
    b.push(X)
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y])
    b.push(Y)
  }
  return solve(A, b)
}

/** Affine matrix mapping the triangle s[0..2] onto d[0..2] — [a,b,c,d,e,f]. */
function affineFromTriangles(s, d) {
  const denom =
    s[0][0] * (s[1][1] - s[2][1]) + s[1][0] * (s[2][1] - s[0][1]) + s[2][0] * (s[0][1] - s[1][1])
  if (Math.abs(denom) < 1e-9) return null
  const a = (d[0][0] * (s[1][1] - s[2][1]) + d[1][0] * (s[2][1] - s[0][1]) + d[2][0] * (s[0][1] - s[1][1])) / denom
  const c = (d[0][0] * (s[2][0] - s[1][0]) + d[1][0] * (s[0][0] - s[2][0]) + d[2][0] * (s[1][0] - s[0][0])) / denom
  const e =
    (d[0][0] * (s[1][0] * s[2][1] - s[2][0] * s[1][1]) +
      d[1][0] * (s[2][0] * s[0][1] - s[0][0] * s[2][1]) +
      d[2][0] * (s[0][0] * s[1][1] - s[1][0] * s[0][1])) /
    denom
  const bb = (d[0][1] * (s[1][1] - s[2][1]) + d[1][1] * (s[2][1] - s[0][1]) + d[2][1] * (s[0][1] - s[1][1])) / denom
  const dd = (d[0][1] * (s[2][0] - s[1][0]) + d[1][1] * (s[0][0] - s[2][0]) + d[2][1] * (s[1][0] - s[0][0])) / denom
  const f =
    (d[0][1] * (s[1][0] * s[2][1] - s[2][0] * s[1][1]) +
      d[1][1] * (s[2][0] * s[0][1] - s[0][0] * s[2][1]) +
      d[2][1] * (s[0][0] * s[1][1] - s[1][0] * s[0][1])) /
    denom
  return [a, bb, c, dd, e, f]
}

/** Straighten the quad defined by `corners` into a rectangle. */
export function warpCanvas(src, corners) {
  const [tl, tr, br, bl] = corners
  const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y)
  let wOut = Math.max(dist(tl, tr), dist(bl, br))
  let hOut = Math.max(dist(tl, bl), dist(tr, br))
  const s = Math.min(1, MAX_OUT / Math.max(wOut, hOut))
  wOut = Math.max(8, Math.round(wOut * s))
  hOut = Math.max(8, Math.round(hOut * s))

  const out = createCanvas(wOut, hOut)
  const ctx = out.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, wOut, hOut)

  const H = homography(
    [
      { x: 0, y: 0 },
      { x: wOut, y: 0 },
      { x: wOut, y: hOut },
      { x: 0, y: hOut },
    ],
    [tl, tr, br, bl],
  )
  if (!H) return out

  const N = 14
  const grid = []
  for (let j = 0; j <= N; j++) {
    const row = []
    for (let i = 0; i <= N; i++) {
      const u = (wOut * i) / N
      const v = (hOut * j) / N
      const den = H[6] * u + H[7] * v + 1 || 1e-9
      row.push({
        du: u,
        dv: v,
        su: (H[0] * u + H[1] * v + H[2]) / den,
        sv: (H[3] * u + H[4] * v + H[5]) / den,
      })
    }
    grid.push(row)
  }

  const expand = (pts) => {
    const cx = (pts[0].du + pts[1].du + pts[2].du) / 3
    const cy = (pts[0].dv + pts[1].dv + pts[2].dv) / 3
    return pts.map((p) => {
      const dx = p.du - cx
      const dy = p.dv - cy
      const len = Math.hypot(dx, dy) || 1
      const k = (len + 0.8) / len
      return { ...p, du: cx + dx * k, dv: cy + dy * k }
    })
  }

  const tri = (a0, b0, c0) => {
    const [a, b, c] = expand([a0, b0, c0])
    const M = affineFromTriangles(
      [
        [a.su, a.sv],
        [b.su, b.sv],
        [c.su, c.sv],
      ],
      [
        [a.du, a.dv],
        [b.du, b.dv],
        [c.du, c.dv],
      ],
    )
    if (!M) return
    ctx.save()
    ctx.beginPath()
    ctx.moveTo(a.du, a.dv)
    ctx.lineTo(b.du, b.dv)
    ctx.lineTo(c.du, c.dv)
    ctx.closePath()
    ctx.clip()
    ctx.setTransform(M[0], M[1], M[2], M[3], M[4], M[5])
    ctx.drawImage(src, 0, 0)
    ctx.restore()
  }

  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const p00 = grid[j][i]
      const p10 = grid[j][i + 1]
      const p11 = grid[j + 1][i + 1]
      const p01 = grid[j + 1][i]
      tri(p00, p10, p11)
      tri(p00, p11, p01)
    }
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  return out
}

/* ───────────────────────────────── filters ───────────────────────────────── */

function boxBlurGray(src, W, H, r) {
  const tmp = new Float32Array(W * H)
  const out = new Float32Array(W * H)
  const win = 2 * r + 1
  for (let y = 0; y < H; y++) {
    const row = y * W
    let sum = 0
    for (let i = -r; i <= r; i++) sum += src[row + clamp(i, 0, W - 1)]
    for (let x = 0; x < W; x++) {
      tmp[row + x] = sum / win
      sum += src[row + clamp(x + r + 1, 0, W - 1)] - src[row + clamp(x - r, 0, W - 1)]
    }
  }
  for (let x = 0; x < W; x++) {
    let sum = 0
    for (let i = -r; i <= r; i++) sum += tmp[clamp(i, 0, H - 1) * W + x]
    for (let y = 0; y < H; y++) {
      out[y * W + x] = sum / win
      sum += tmp[clamp(y + r + 1, 0, H - 1) * W + x] - tmp[clamp(y - r, 0, H - 1) * W + x]
    }
  }
  return out
}

function levelsLut(gray, n) {
  const hist = new Uint32Array(256)
  for (let i = 0; i < n; i++) hist[clamp(gray[i] | 0, 0, 255)]++
  let lo = 0
  let hi = 255
  let acc = 0
  const lowTarget = n * 0.01
  for (let b = 0; b < 256; b++) {
    acc += hist[b]
    if (acc >= lowTarget) {
      lo = b
      break
    }
  }
  acc = 0
  const highTarget = n * 0.97
  for (let b = 0; b < 256; b++) {
    acc += hist[b]
    if (acc >= highTarget) {
      hi = b
      break
    }
  }
  if (hi - lo < 24) {
    lo = clamp(hi - 40, 0, 255)
    hi = clamp(lo + 80, 1, 255)
  }
  const lut = new Uint8ClampedArray(256)
  const span = hi - lo
  for (let v = 0; v < 256; v++) lut[v] = clamp(Math.round(((v - lo) * 255) / span), 0, 255)
  return lut
}

function sharpenRGB(data, W, H, amount) {
  const copy = new Uint8ClampedArray(data)
  const stride = W * 4
  for (let y = 1; y < H - 1; y++) {
    const row = y * W
    for (let x = 1; x < W - 1; x++) {
      const i = (row + x) * 4
      for (let c = 0; c < 3; c++) {
        const p = copy[i + c]
        const avg = (copy[i - 4 + c] + copy[i + 4 + c] + copy[i - stride + c] + copy[i + stride + c]) / 4
        data[i + c] = p + amount * (p - avg)
      }
    }
  }
}

/**
 * mode: 'original' | 'auto' | 'gray' | 'bw'
 * Always returns a NEW canvas (the source is left untouched).
 */
export function filterCanvas(source, mode) {
  const W = source.width
  const H = source.height
  const out = createCanvas(W, H)
  const ctx = out.getContext('2d', { willReadFrequently: true })
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  ctx.drawImage(source, 0, 0)
  if (!mode || mode === 'original') return out

  const img = ctx.getImageData(0, 0, W, H)
  const d = img.data
  const n = W * H
  const gray = new Float32Array(n)
  for (let i = 0; i < n; i++) gray[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]

  const lut = levelsLut(gray, n)

  if (mode === 'bw') {
    const r = Math.max(2, Math.round(Math.min(W, H) / 26))
    const blurred = boxBlurGray(gray, W, H, r)
    for (let i = 0; i < n; i++) {
      const t = blurred[i] * 0.9
      const v = gray[i] < t ? 0 : 255
      d[i * 4] = v
      d[i * 4 + 1] = v
      d[i * 4 + 2] = v
      d[i * 4 + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    return out
  }

  if (mode === 'gray') {
    for (let i = 0; i < n; i++) {
      const v = lut[clamp(gray[i] | 0, 0, 255)]
      d[i * 4] = v
      d[i * 4 + 1] = v
      d[i * 4 + 2] = v
      d[i * 4 + 3] = 255
    }
    ctx.putImageData(img, 0, 0)
    return out
  }

  // auto — keep colour, stretch levels, sharpen
  for (let i = 0; i < n; i++) {
    d[i * 4] = lut[d[i * 4]]
    d[i * 4 + 1] = lut[d[i * 4 + 1]]
    d[i * 4 + 2] = lut[d[i * 4 + 2]]
  }
  sharpenRGB(d, W, H, 0.55)
  ctx.putImageData(img, 0, 0)
  return out
}

export const FILTERS = [
  { id: 'auto', label: 'تلقائي', hint: 'تبييض وتوضيح' },
  { id: 'bw', label: 'أبيض وأسود', hint: 'نص واضح' },
  { id: 'gray', label: 'رمادي', hint: 'فاتح وهادئ' },
  { id: 'original', label: 'الأصلي', hint: 'بدون تعديل' },
]
