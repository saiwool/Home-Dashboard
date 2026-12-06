export const AGREEMENT_HISTORY_MIGRATION = 'supabase/migrations/20261206_agreement_terms_history.sql'
export const AGREEMENT_HISTORY_TZ = 'America/Chicago'

const CHANGE_ACTIONS = new Set(['edited', 'pdf_added', 'pdf_replaced', 'pdf_removed'])

export function agreementHistorySetupMessage() {
  return `Change history is not set up yet. In the Supabase SQL Editor, run ${AGREEMENT_HISTORY_MIGRATION}, then refresh. Agreements already saved still open.`
}

export function formatFileSize(bytes) {
  const size = Number(bytes)
  if (!Number.isFinite(size) || size <= 0) return ''
  if (size < 1024) return `${Math.round(size)} B`
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`
  const mb = size / (1024 * 1024)
  const rounded = mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10
  return `${rounded} MB`
}

export function formatHistoryWhen(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    timeZone: AGREEMENT_HISTORY_TZ,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date)
}

export function relativeChanged(value, now = Date.now()) {
  const then = new Date(value).getTime()
  if (!Number.isFinite(then)) return ''
  const seconds = Math.round((now - then) / 1000)
  if (seconds < 45) return 'just now'
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return minutes === 1 ? '1 minute ago' : `${minutes} minutes ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return hours === 1 ? '1 hour ago' : `${hours} hours ago`
  const days = Math.round(hours / 24)
  if (days === 1) return 'yesterday'
  if (days < 14) return `${days} days ago`
  return formatHistoryWhen(value)
}

function byTime(rows) {
  return [...(rows || [])].sort((a, b) => String(a.changed_at).localeCompare(String(b.changed_at)))
}

export function latestChange(rows) {
  const sorted = byTime(rows)
  return sorted.length ? sorted[sorted.length - 1] : null
}

export function agreementChangeBadges(rows) {
  const sorted = byTime(rows)
  let approvedAt = -1
  sorted.forEach((row, index) => {
    if (row.action === 'approved') approvedAt = index
  })
  const since = approvedAt === -1
    ? sorted.filter((row) => row.action !== 'created')
    : sorted.slice(approvedAt + 1)
  const badges = []
  if (since.some((row) => row.action === 'edited')) badges.push('Edited')
  if (since.some((row) => CHANGE_ACTIONS.has(row.action) && row.action !== 'edited')) badges.push('PDF replaced')
  return badges
}

export function needsApprovalAgain(agreement, rows) {
  if (agreement?.status !== 'pending') return false
  const latestAt = latestChange(rows)?.changed_at
  if (!latestAt) return false
  return (rows || []).some((row) => (
    row.changed_at === latestAt
    && CHANGE_ACTIONS.has(row.action)
    && row.details?.before?.status === 'approved'
  ))
}

function fileLine(side) {
  if (!side?.pdf_filename && !side?.pdf_bytes) return ''
  const size = formatFileSize(side.pdf_bytes)
  if (side.pdf_filename && size) return `${side.pdf_filename} (${size})`
  return side.pdf_filename || size
}

export function historyChangeLines(row) {
  const before = row?.details?.before || {}
  const after = row?.details?.after || {}
  const lines = []

  if (row?.action === 'created' && row.details?.pdf_filename) {
    lines.push({ label: 'PDF', after: fileLine(row.details) })
  }
  if (row?.action === 'edited') {
    if (before.title !== after.title) lines.push({ label: 'Title', before: before.title || '', after: after.title || '' })
    if (before.content !== after.content) {
      lines.push({ label: 'Description', before: before.content || '', after: after.content || '' })
    }
  }
  if (row?.action === 'pdf_added') lines.push({ label: 'PDF', after: fileLine(after) })
  if (row?.action === 'pdf_replaced') lines.push({ label: 'PDF', before: fileLine(before), after: fileLine(after) })
  if (row?.action === 'pdf_removed') lines.push({ label: 'PDF', before: fileLine(before) })
  if (
    CHANGE_ACTIONS.has(row?.action)
    && before.status
    && after.status
    && before.status !== after.status
  ) {
    lines.push({ label: 'Status', before: before.status, after: after.status })
  }
  return lines
}

export function historyActionLabel(action) {
  switch (action) {
    case 'created': return 'Created this agreement'
    case 'edited': return 'Edited the terms'
    case 'pdf_added': return 'Added a PDF'
    case 'pdf_replaced': return 'Replaced the PDF'
    case 'pdf_removed': return 'Removed the PDF'
    case 'approved': return 'Approved'
    case 'denied': return 'Denied'
    case 'deleted': return 'Deleted this agreement'
    default: return 'Changed this agreement'
  }
}
