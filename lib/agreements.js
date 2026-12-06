import { isMissingColumn, isMissingRelation } from './dbErrors.js'

export const AGREEMENTS_BUCKET = 'agreements'
export const AGREEMENTS_MIGRATION = 'supabase/migrations/20261206_agreement_pdfs.sql'
export const AGREEMENT_PDF_MAX_BYTES = 20 * 1024 * 1024
export const AGREEMENT_PDF_URL_SECONDS = 60 * 60

const PDF_TYPES = new Set(['application/pdf', 'application/x-pdf'])

export function agreementSetupMessage() {
  return `Agreement PDFs are not set up yet. In the Supabase SQL Editor, run ${AGREEMENTS_MIGRATION}, then try again.`
}

export function agreementPdfFilename(name) {
  const base = String(name || 'terms.pdf').split(/[/\\]/).pop() || 'terms.pdf'
  const cleaned = base.replace(/[\u0000-\u001f]/g, '').trim()
  const withExt = cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`
  return (withExt || 'terms.pdf').slice(0, 180)
}

export function agreementPdfPath(agreementId, fileId) {
  const id = fileId || crypto.randomUUID()
  return `${agreementId}/${id}.pdf`
}

// Sync checks for type, name, and size. An empty browser type is allowed
// through so the caller can confirm the file starts with the PDF marker.
export function agreementPdfError(file) {
  if (!file) return ''
  const name = String(file.name || '')
  const type = String(file.type || '').toLowerCase()
  const isPdfName = name.toLowerCase().endsWith('.pdf')
  if (!isPdfName || (type && !PDF_TYPES.has(type))) {
    return 'Please choose a PDF. Other file types cannot be attached.'
  }
  const size = Number(file.size)
  if (!Number.isFinite(size) || size <= 0) {
    return 'That PDF is empty. Please choose a different file.'
  }
  if (size > AGREEMENT_PDF_MAX_BYTES) {
    return 'That PDF is larger than 20 MB. Choose a smaller file.'
  }
  return ''
}

export async function agreementPdfFileError(file) {
  const basic = agreementPdfError(file)
  if (basic) return basic
  if (!file || typeof file.slice !== 'function') {
    return 'Please choose a PDF. Other file types cannot be attached.'
  }
  const header = await file.slice(0, 8).arrayBuffer()
  const text = new TextDecoder('latin1').decode(header).replace(/^\s+/, '')
  if (!text.startsWith('%PDF-')) {
    return 'That file is not a PDF. Please choose a PDF of the full terms.'
  }
  return ''
}

export function agreementWriteError(error) {
  if (isMissingRelation(error) || isMissingColumn(error)) return agreementSetupMessage()
  const text = `${error?.message || ''} ${error?.details || ''}`.toLowerCase()
  if (text.includes('cannot decide')) {
    return 'You cannot approve or deny your own agreement.'
  }
  return 'That agreement could not be saved. Please try again.'
}

export function agreementUploadError(error) {
  const text = `${error?.message || ''} ${error?.error || ''} ${error?.statusCode || ''}`.toLowerCase()
  if (!text.trim()) return 'The PDF did not upload. Please try again.'
  if (text.includes('bucket') && (text.includes('not found') || text.includes('does not exist'))) {
    return agreementSetupMessage()
  }
  if (
    text.includes('maximum allowed size')
    || text.includes('too large')
    || text.includes('payload too large')
    || text.includes('413')
  ) {
    return 'That PDF is larger than 20 MB. Choose a smaller file.'
  }
  if (text.includes('mime') || text.includes('content type') || text.includes('invalid file type')) {
    return 'Please choose a PDF. Other file types cannot be attached.'
  }
  if (
    text.includes('row-level security')
    || text.includes('unauthorized')
    || text.includes('permission')
    || text.includes('403')
    || text.includes('401')
  ) {
    return agreementSetupMessage()
  }
  return 'The PDF did not upload. Please try again.'
}

export function agreementDeleteError() {
  return 'That agreement could not be deleted. Please try again.'
}
