const AR = 'ar-EG-u-nu-latn'

export function formatDate(value) {
  try {
    const d = value ? new Date(value) : new Date()
    return new Intl.DateTimeFormat(AR, { day: 'numeric', month: 'long', year: 'numeric' }).format(d)
  } catch (e) {
    return ''
  }
}

export function formatShortDate(value) {
  try {
    const d = value ? new Date(value) : new Date()
    return new Intl.DateTimeFormat(AR, { day: 'numeric', month: 'short' }).format(d)
  } catch (e) {
    return ''
  }
}

export function formatTime(value) {
  try {
    const d = value ? new Date(value) : new Date()
    return new Intl.DateTimeFormat(AR, { hour: '2-digit', minute: '2-digit' }).format(d)
  } catch (e) {
    return ''
  }
}

export function pagesLabel(n) {
  if (n === 1) return 'صفحة واحدة'
  if (n === 2) return 'صفحتان'
  if (n >= 3 && n <= 10) return `${n} صفحات`
  return `${n} صفحة`
}

export function defaultTitle() {
  try {
    const d = new Date()
    const date = new Intl.DateTimeFormat(AR, { day: 'numeric', month: 'long' }).format(d)
    return `مستند ${date}`
  } catch (e) {
    return 'مستند جديد'
  }
}
