import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AGREEMENTS_MIGRATION,
  AGREEMENT_PDF_MAX_BYTES,
  agreementPdfError,
  agreementPdfFileError,
  agreementPdfFilename,
  agreementPdfPath,
  agreementSetupMessage,
  agreementUploadError,
  agreementWriteError,
} from './agreements.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

function fakeFile({ name, type, size, bytes }) {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes || [])
  return {
    name,
    type,
    size: size ?? data.byteLength,
    slice(start, end) {
      return new Blob([data.slice(start, end)])
    },
  }
}

const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34])

test('a PDF name and type under 20 MB is accepted', () => {
  assert.equal(agreementPdfError({ name: 'Terms.PDF', type: 'application/pdf', size: 1200 }), '')
  assert.equal(agreementPdfError({ name: 'terms.pdf', type: '', size: 1200 }), '')
})

test('the wrong type, a huge file, and an empty file each get a plain error', () => {
  assert.match(agreementPdfError({ name: 'notes.png', type: 'image/png', size: 100 }), /PDF/)
  assert.match(agreementPdfError({ name: 'notes.pdf', type: 'image/png', size: 100 }), /PDF/)
  assert.match(
    agreementPdfError({ name: 'terms.pdf', type: 'application/pdf', size: AGREEMENT_PDF_MAX_BYTES + 1 }),
    /20 MB/,
  )
  assert.match(agreementPdfError({ name: 'terms.pdf', type: 'application/pdf', size: 0 }), /empty/)
})

test('the file has to start with the PDF marker', async () => {
  assert.equal(await agreementPdfFileError(fakeFile({
    name: 'terms.pdf',
    type: 'application/pdf',
    bytes: pdfBytes,
  })), '')
  assert.match(await agreementPdfFileError(fakeFile({
    name: 'terms.pdf',
    type: '',
    bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
  })), /not a PDF/)
})

test('storage paths stay inside the agreement folder and keep the original name', () => {
  assert.equal(agreementPdfPath('abc', 'file-1'), 'abc/file-1.pdf')
  assert.equal(agreementPdfFilename('C:\\docs\\Our terms (final).pdf'), 'Our terms (final).pdf')
  assert.equal(agreementPdfFilename('no-extension'), 'no-extension.pdf')
})

test('a missing column or bucket tells Zac which file to run', () => {
  const message = agreementWriteError({ code: 'PGRST204', message: 'Could not find the pdf_path column' })
  assert.equal(message, agreementSetupMessage())
  assert.match(message, new RegExp(AGREEMENTS_MIGRATION.replaceAll('.', '\\.')))
  assert.equal(
    agreementUploadError({ message: 'Bucket not found', statusCode: 404 }),
    agreementSetupMessage(),
  )
  assert.match(agreementUploadError({ message: 'The object exceeded the maximum allowed size' }), /20 MB/)
  assert.match(agreementUploadError({ message: 'mime type image/png is not supported' }), /PDF/)
  assert.equal(agreementUploadError({ message: 'Failed to fetch' }), 'The PDF did not upload. Please try again.')
  assert.equal(agreementWriteError({ message: 'new row violates row-level security policy' }), 'That agreement could not be saved. Please try again.')
  assert.match(agreementWriteError({ message: 'agreement author cannot decide their own proposal' }), /cannot approve/)
})

test('agreement pdf migration adds columns and storage without deleting agreements', () => {
  const sql = fs.readFileSync(path.join(root, AGREEMENTS_MIGRATION), 'utf8').toLowerCase()
  assert.match(sql, /add column if not exists pdf_path text/)
  assert.match(sql, /add column if not exists pdf_filename text/)
  assert.match(sql, /insert into storage\.buckets/)
  assert.match(sql, /'agreements'/)
  assert.match(sql, /file_size_limit/)
  assert.match(sql, /application\/pdf/)
  assert.match(sql, /household can read agreement pdfs/)
  assert.match(sql, /household can upload agreement pdfs/)
  assert.match(sql, /household can replace agreement pdfs/)
  assert.match(sql, /household can delete agreement pdfs/)
  assert.match(sql, /authors can edit their agreement terms/)
  assert.doesNotMatch(sql, /drop table/)
  assert.doesNotMatch(sql, /delete from public\.agreements/)
  assert.doesNotMatch(sql, /truncate/)

  const schema = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8').toLowerCase()
  assert.match(schema, /pdf_path text/)
  assert.match(schema, /pdf_filename text/)
  assert.match(schema, /authors can edit their agreement terms/)
  assert.match(schema, /household can read agreement pdfs/)
})
