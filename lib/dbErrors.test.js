import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { INBOX_MIGRATION, noteWriteError } from './dbErrors.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

test('a missing notes table names the inbox migration', () => {
  const message = noteWriteError({ code: 'PGRST205', message: 'Could not find the table public.inbox_messages in the schema cache' })
  assert.match(message, /not set up yet/)
  assert.match(message, new RegExp(INBOX_MIGRATION.replaceAll('.', '\\.')))
})

test('any other send failure is one plain sentence', () => {
  assert.equal(
    noteWriteError({ code: '42501', message: 'new row violates row-level security policy' }),
    'That note could not be sent. Please try again.',
  )
  assert.equal(noteWriteError(null), 'That note could not be sent. Please try again.')
  assert.equal(noteWriteError({ message: 'Failed to fetch' }, 'archived'), 'That note could not be archived. Please try again.')
})

test('inbox migration creates the table without deleting notes', () => {
  const sql = fs.readFileSync(path.join(root, INBOX_MIGRATION), 'utf8').toLowerCase()
  assert.match(sql, /create table if not exists public\.inbox_messages/)
  assert.match(sql, /drop policy if exists "users can view their own messages"/)
  assert.match(sql, /drop policy if exists "users can send messages"/)
  assert.match(sql, /drop policy if exists "recipients can archive messages"/)
  assert.match(sql, /drop policy if exists "senders can delete their messages"/)
  assert.doesNotMatch(sql, /drop table/)
  assert.doesNotMatch(sql, /delete from/)
  assert.doesNotMatch(sql, /truncate/)
})
