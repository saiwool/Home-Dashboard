import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AGREEMENT_HISTORY_MIGRATION,
  agreementChangeBadges,
  agreementHistorySetupMessage,
  formatFileSize,
  formatHistoryWhen,
  historyActionLabel,
  historyChangeLines,
  needsApprovalAgain,
  relativeChanged,
} from './agreementHistory.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

const created = {
  action: 'created',
  changed_at: '2026-12-01T15:00:00.000Z',
  changed_by: 'sarah',
  details: { title: 'Kitchen', content: 'New cabinets', status: 'pending' },
}

test('a later edit and PDF swap show badges until someone approves again', () => {
  const edited = {
    action: 'edited',
    changed_at: '2026-12-02T15:00:00.000Z',
    details: { before: { status: 'pending' }, after: { status: 'pending' } },
  }
  const replaced = {
    action: 'pdf_replaced',
    changed_at: '2026-12-02T16:00:00.000Z',
    details: {
      before: { pdf_filename: 'old.pdf', pdf_bytes: 1000, status: 'pending' },
      after: { pdf_filename: 'new.pdf', pdf_bytes: 2000, status: 'pending' },
    },
  }
  const approved = { action: 'approved', changed_at: '2026-12-03T15:00:00.000Z', details: {} }
  assert.deepEqual(agreementChangeBadges([created, edited, replaced]), ['Edited', 'PDF replaced'])
  assert.deepEqual(agreementChangeBadges([created, edited, replaced, approved]), [])
  assert.deepEqual(
    agreementChangeBadges([created, approved, { ...edited, changed_at: '2026-12-04T15:00:00.000Z' }]),
    ['Edited'],
  )
})

test('an edit after approval is called out while the agreement is pending again', () => {
  const reopened = {
    action: 'pdf_replaced',
    changed_at: '2026-12-05T15:00:00.000Z',
    details: { before: { status: 'approved', pdf_filename: 'a.pdf' }, after: { status: 'pending', pdf_filename: 'b.pdf' } },
  }
  const rows = [created, { action: 'approved', changed_at: '2026-12-04T15:00:00.000Z' }, reopened]
  assert.equal(needsApprovalAgain({ status: 'pending' }, rows), true)
  assert.equal(needsApprovalAgain({ status: 'approved' }, rows), false)
  assert.deepEqual(agreementChangeBadges(rows), ['PDF replaced'])
})

test('history lines show the old and new text and file size, not a link', () => {
  const lines = historyChangeLines({
    action: 'edited',
    details: {
      before: { title: 'Old', content: 'Short', status: 'approved' },
      after: { title: 'New', content: 'Short', status: 'pending' },
    },
  })
  assert.deepEqual(lines, [
    { label: 'Title', before: 'Old', after: 'New' },
    { label: 'Status', before: 'approved', after: 'pending' },
  ])
  const pdf = historyChangeLines({
    action: 'pdf_replaced',
    details: {
      before: { pdf_filename: 'old terms.pdf', pdf_bytes: 2097152 },
      after: { pdf_filename: 'new terms.pdf', pdf_bytes: 1048576 },
    },
  })
  assert.equal(pdf[0].before, 'old terms.pdf (2 MB)')
  assert.equal(pdf[0].after, 'new terms.pdf (1 MB)')
  assert.equal(JSON.stringify(pdf).includes('http'), false)
})

test('times are relative, and the timeline uses Chicago time', () => {
  const now = Date.parse('2026-12-06T18:00:00.000Z')
  assert.equal(relativeChanged('2026-12-06T17:00:00.000Z', now), '1 hour ago')
  assert.equal(relativeChanged('2026-12-05T18:00:00.000Z', now), 'yesterday')
  assert.match(formatHistoryWhen('2026-12-06T18:39:00.000Z'), /Dec 6, 2026/)
  assert.match(formatHistoryWhen('2026-12-06T18:39:00.000Z'), /12:39/)
  assert.match(formatHistoryWhen('2026-12-06T18:39:00.000Z'), /CST|CDT/)
  assert.equal(formatFileSize(0), '')
  assert.equal(historyActionLabel('pdf_removed'), 'Removed the PDF')
  assert.match(agreementHistorySetupMessage(), new RegExp(AGREEMENT_HISTORY_MIGRATION.replaceAll('.', '\\.')))
})

test('history migration is append-only and keeps rows after an agreement is deleted', () => {
  const sql = fs.readFileSync(path.join(root, AGREEMENT_HISTORY_MIGRATION), 'utf8').toLowerCase()
  assert.match(sql, /create table if not exists public\.agreement_history/)
  assert.match(sql, /security definer/)
  assert.match(sql, /auth\.uid\(\)/)
  assert.match(sql, /grant select on table public\.agreement_history to authenticated/)
  assert.match(sql, /revoke all on table public\.agreement_history from anon, authenticated/)
  assert.match(sql, /action = 'created'/)
  assert.match(sql, /no foreign key/)
  assert.match(sql, /add column if not exists pdf_bytes bigint/)
  assert.match(sql, /old\.status = 'approved'/)
  assert.doesNotMatch(sql, /references public\.agreements/)
  assert.doesNotMatch(sql, /on delete cascade/)
  assert.doesNotMatch(sql, /for update/)
  assert.doesNotMatch(sql, /for delete/)
  assert.doesNotMatch(sql, /drop table/)
  assert.doesNotMatch(sql, /delete from public\.agreements/)
  assert.doesNotMatch(sql, /delete from public\.agreement_history/)

  const schema = fs.readFileSync(path.join(root, 'supabase/schema.sql'), 'utf8').toLowerCase()
  assert.match(schema, /create table if not exists public\.agreement_history/)
  assert.match(schema, /pdf_bytes bigint/)
  assert.match(schema, /security definer/)
})
