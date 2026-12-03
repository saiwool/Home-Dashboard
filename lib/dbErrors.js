// PostgREST and Postgres signals that a table from the new-tabs migration
// has not been created yet. The UI uses this to show a setup message
// instead of throwing.

export function isMissingRelation(error) {
  if (!error) return false
  const code = String(error.code || '')
  const text = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`.toLowerCase()
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    text.includes('does not exist') ||
    text.includes('schema cache') ||
    text.includes('could not find the table')
  )
}

export function isMissingColumn(error) {
  if (!error) return false
  const code = String(error.code || '')
  const text = `${error.message || ''} ${error.details || ''} ${error.hint || ''}`.toLowerCase()
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    (text.includes('column') && (text.includes('does not exist') || text.includes('could not find')))
  )
}

export const INBOX_MIGRATION = 'supabase/migrations/20261203_inbox_messages.sql'

// Plain language for Zac and Sarah. A missing table names the SQL file.
// Any other failure stays a single sentence, without the database wording.
export function noteWriteError(error, action = 'sent') {
  if (isMissingRelation(error) || isMissingColumn(error)) {
    return `Notes are not set up yet. In the Supabase SQL Editor, run ${INBOX_MIGRATION}, then try again.`
  }
  if (action === 'archived') return 'That note could not be archived. Please try again.'
  if (action === 'cleared') return 'That note could not be cleared. Please try again.'
  return 'That note could not be sent. Please try again.'
}
