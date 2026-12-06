'use client'

import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { isMissingColumn, isMissingRelation } from '@/lib/dbErrors'
import { LoadingSpinner, MissingTableNotice, QueryError } from '@/app/components/QueryState'
import {
  AGREEMENTS_BUCKET,
  AGREEMENT_PDF_URL_SECONDS,
  agreementDeleteError,
  agreementPdfFileError,
  agreementPdfFilename,
  agreementPdfPath,
  agreementSetupMessage,
  agreementUploadError,
  agreementWriteError,
} from '@/lib/agreements'
import {
  agreementChangeBadges,
  agreementHistorySetupMessage,
  formatHistoryWhen,
  historyActionLabel,
  historyChangeLines,
  latestChange,
  needsApprovalAgain,
  relativeChanged,
} from '@/lib/agreementHistory'

const supabase = createClient()

const STATUS = {
  pending: { label: 'Pending', bg: 'bg-[#FFF4E5]', text: 'text-[#E6860A]' },
  approved: { label: 'Approved', bg: 'bg-[#E8F8ED]', text: 'text-[#1A7A36]' },
  denied: { label: 'Denied', bg: 'bg-[#FFF0EF]', text: 'text-[#FF3B30]' },
}

const inputClass = 'w-full px-3.5 py-2.5 bg-[#F9F9FB] rounded-xl border border-[#E5E5EA] text-[14px] text-[#1C1C1E] placeholder-[#AEAEB2] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/20 focus:border-[#007AFF] transition-all'
const linkClass = 'inline-flex items-center px-3.5 py-2 bg-[#EBF5FF] hover:bg-[#D6EBFF] text-[#007AFF] text-[13px] font-semibold rounded-xl transition-colors'

const emptyForm = { title: '', content: '' }

function formatWhen(value) {
  return new Date(value).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

function PdfPreview({ path, filename }) {
  const [previewUrl, setPreviewUrl] = useState('')
  const [downloadUrl, setDownloadUrl] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      setError('')
      const [preview, download] = await Promise.all([
        supabase.storage.from(AGREEMENTS_BUCKET).createSignedUrl(path, AGREEMENT_PDF_URL_SECONDS),
        supabase.storage.from(AGREEMENTS_BUCKET).createSignedUrl(path, AGREEMENT_PDF_URL_SECONDS, {
          download: filename || 'terms.pdf',
        }),
      ])
      if (!active) return
      const inlineUrl = preview.data?.signedUrl || ''
      const fileUrl = download.data?.signedUrl || ''
      if (!inlineUrl) {
        setPreviewUrl('')
        const mapped = preview.error ? agreementUploadError(preview.error) : ''
        setError(mapped && mapped !== 'The PDF did not upload. Please try again.'
          ? mapped
          : 'The PDF preview could not be opened.')
      } else {
        setPreviewUrl(inlineUrl)
      }
      setDownloadUrl(fileUrl || inlineUrl)
      setLoading(false)
    }
    load()
    return () => { active = false }
  }, [path, filename, attempt])

  return (
    <div className="mt-5">
      <p className="text-[12px] font-semibold text-[#6C6C70] uppercase tracking-wider mb-2">Full terms</p>
      <div className="flex flex-wrap gap-2 mb-3">
        {previewUrl && (
          <a href={previewUrl} target="_blank" rel="noopener noreferrer" className={linkClass}>
            Open full screen
          </a>
        )}
        {downloadUrl && (
          <a href={downloadUrl} className={linkClass}>
            Download
          </a>
        )}
      </div>
      {loading ? (
        <LoadingSpinner />
      ) : previewUrl ? (
        <iframe
          title={filename ? `Full terms, ${filename}` : 'Full terms'}
          src={previewUrl}
          className="w-full h-[min(70vh,720px)] rounded-xl border border-[#E5E5EA] bg-[#F9F9FB]"
        />
      ) : (
        <div className="rounded-xl border border-[#E5E5EA] bg-[#F9F9FB] px-4 py-6">
          <p className="text-[14px] text-[#1C1C1E]">{error || 'The PDF preview could not be opened.'}</p>
          <button
            type="button"
            onClick={() => setAttempt((value) => value + 1)}
            className="mt-3 text-[13px] font-semibold text-[#007AFF]"
          >
            Try again
          </button>
        </div>
      )}
      <p className="text-[12px] text-[#AEAEB2] mt-2">
        If the preview is blank, use Open full screen or Download. That works on iPhone.
      </p>
    </div>
  )
}

export default function AgreementsPage() {
  const [agreements, setAgreements] = useState([])
  const [profiles, setProfiles] = useState({})
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [pdfReady, setPdfReady] = useState(true)
  const [bytesReady, setBytesReady] = useState(false)
  const [history, setHistory] = useState([])
  const [historyReady, setHistoryReady] = useState(true)
  const [user, setUser] = useState(null)
  const [showForm, setShowForm] = useState(false)
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState(emptyForm)
  const [file, setFile] = useState(null)
  const [removePdf, setRemovePdf] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [actionError, setActionError] = useState('')
  const [filter, setFilter] = useState('all')
  const [openId, setOpenId] = useState(null)
  const [reloadToken, setReloadToken] = useState(0)
  const fileRef = useRef(null)

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUser(data.user))
  }, [])

  useEffect(() => {
    let active = true
    async function load() {
      setLoading(true)
      const [{ data, error }, { data: profileData }, columnProbe, bytesProbe, historyResult] = await Promise.all([
        supabase.from('agreements').select('*').order('created_at', { ascending: false }),
        supabase.from('profiles').select('id, display_name'),
        supabase.from('agreements').select('pdf_path').limit(1),
        supabase.from('agreements').select('pdf_bytes').limit(1),
        supabase.from('agreement_history').select('*').order('changed_at', { ascending: true }),
      ])
      if (!active) return
      if (error) {
        setAgreements([])
        setLoadError(error)
      } else {
        setAgreements(data || [])
        setLoadError(null)
      }
      setProfiles(Object.fromEntries((profileData || []).map((profile) => [profile.id, profile.display_name])))
      setPdfReady(!isMissingColumn(columnProbe.error))
      setBytesReady(!isMissingColumn(bytesProbe.error))
      if (isMissingRelation(historyResult.error)) {
        setHistoryReady(false)
        setHistory([])
      } else if (!historyResult.error) {
        setHistoryReady(true)
        setHistory(historyResult.data || [])
      }
      setLoading(false)
    }
    load()
    return () => { active = false }
  }, [reloadToken])

  function resetFileInput() {
    setFile(null)
    setRemovePdf(false)
    if (fileRef.current) fileRef.current.value = ''
  }

  function closeForm() {
    setShowForm(false)
    setEditing(null)
    setForm(emptyForm)
    setFormError('')
    resetFileInput()
  }

  function openCreate() {
    setEditing(null)
    setForm(emptyForm)
    setFormError('')
    resetFileInput()
    setShowForm(true)
    setOpenId(null)
  }

  function openEdit(agreement) {
    setEditing(agreement)
    setForm({ title: agreement.title || '', content: agreement.content || '' })
    setFormError('')
    resetFileInput()
    setShowForm(true)
    setOpenId(agreement.id)
  }

  async function onPickFile(event) {
    const picked = event.target.files?.[0]
    setFormError('')
    if (!picked) {
      setFile(null)
      return
    }
    const message = await agreementPdfFileError(picked)
    if (message) {
      setFile(null)
      if (fileRef.current) fileRef.current.value = ''
      setFormError(message)
      return
    }
    setFile(picked)
    setRemovePdf(false)
  }

  async function uploadPdf(agreementId, picked) {
    const pdfPath = agreementPdfPath(agreementId)
    const { error } = await supabase.storage.from(AGREEMENTS_BUCKET).upload(pdfPath, picked, {
      contentType: 'application/pdf',
      upsert: false,
    })
    if (error) return { error }
    return { pdfPath, pdfFilename: agreementPdfFilename(picked.name) }
  }

  async function removeStoredPdf(pdfPath) {
    if (!pdfPath) return
    await supabase.storage.from(AGREEMENTS_BUCKET).remove([pdfPath])
  }

  async function finishSave(row) {
    setAgreements((prev) => {
      const index = prev.findIndex((item) => item.id === row.id)
      if (index === -1) return [row, ...prev]
      const next = prev.slice()
      next[index] = row
      return next
    })
    closeForm()
    await refreshHistory()
  }

  async function refreshHistory() {
    const { data, error } = await supabase
      .from('agreement_history')
      .select('*')
      .order('changed_at', { ascending: true })
    if (isMissingRelation(error)) {
      setHistoryReady(false)
      setHistory([])
      return
    }
    if (!error) {
      setHistoryReady(true)
      setHistory(data || [])
    }
  }

  async function saveCreate(title, content) {
    const id = crypto.randomUUID()
    let uploadedPath = null
    const payload = {
      id,
      created_by: user.id,
      title,
      content,
    }

    if (file) {
      const uploaded = await uploadPdf(id, file)
      if (uploaded.error) {
        setFormError(agreementUploadError(uploaded.error))
        return
      }
      uploadedPath = uploaded.pdfPath
      payload.pdf_path = uploaded.pdfPath
      payload.pdf_filename = uploaded.pdfFilename
      if (bytesReady) payload.pdf_bytes = file.size
    }

    const { data, error } = await supabase.from('agreements').insert(payload).select().single()
    if (error || !data) {
      await removeStoredPdf(uploadedPath)
      setFormError(agreementWriteError(error))
      return
    }
    finishSave(data)
  }

  async function saveEdit(title, content) {
    const previousPath = editing.pdf_path || null
    let nextPath = removePdf ? null : previousPath
    let nextName = removePdf ? null : (editing.pdf_filename || null)
    let uploadedPath = null

    if (file) {
      const uploaded = await uploadPdf(editing.id, file)
      if (uploaded.error) {
        setFormError(agreementUploadError(uploaded.error))
        return
      }
      uploadedPath = uploaded.pdfPath
      nextPath = uploaded.pdfPath
      nextName = uploaded.pdfFilename
    }

    const changes = {
      title,
      content,
      pdf_path: nextPath,
      pdf_filename: nextName,
      updated_at: new Date().toISOString(),
    }
    // A new file replaces the current one. The previous file is deleted after
    // the row saves. History records the old and new names, not a second copy.
    if (bytesReady && file) changes.pdf_bytes = file.size
    if (bytesReady && !file && !nextPath) changes.pdf_bytes = null

    const { data, error } = await supabase
      .from('agreements')
      .update(changes)
      .eq('id', editing.id)
      .select()

    const row = data?.[0]
    if (error || !row) {
      await removeStoredPdf(uploadedPath)
      setFormError(agreementWriteError(error))
      return
    }

    if (previousPath && previousPath !== row.pdf_path) {
      await removeStoredPdf(previousPath)
    }
    finishSave(row)
  }

  async function handleSave(event) {
    event.preventDefault()
    if (!user) {
      setFormError('Sign in again, then try saving.')
      return
    }
    const title = form.title.trim()
    const content = form.content.trim()
    if (!title || !content) {
      setFormError('Add a title and a short description.')
      return
    }
    if (file) {
      const message = await agreementPdfFileError(file)
      if (message) {
        setFormError(message)
        return
      }
    }

    setSaving(true)
    setFormError('')
    try {
      if (editing) await saveEdit(title, content)
      else await saveCreate(title, content)
    } catch {
      setFormError('That agreement could not be saved. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  async function handleRespond(id, status) {
    if (!user) return
    setActionError('')
    const { data, error } = await supabase
      .from('agreements')
      .update({ status, responded_by: user.id, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single()
    if (error || !data) {
      setActionError(agreementWriteError(error))
      return
    }
    setAgreements((prev) => prev.map((item) => (item.id === id ? data : item)))
    await refreshHistory()
  }

  async function handleDelete(agreement) {
    setActionError('')
    const { data, error } = await supabase
      .from('agreements')
      .delete()
      .eq('id', agreement.id)
      .select('id')
    if (error || !data?.length) {
      setActionError(agreementDeleteError())
      return
    }
    await removeStoredPdf(agreement.pdf_path)
    setAgreements((prev) => prev.filter((item) => item.id !== agreement.id))
    if (openId === agreement.id) setOpenId(null)
    if (editing?.id === agreement.id) closeForm()
    await refreshHistory()
  }

  const counts = {
    all: agreements.length,
    pending: agreements.filter((item) => item.status === 'pending').length,
    approved: agreements.filter((item) => item.status === 'approved').length,
    denied: agreements.filter((item) => item.status === 'denied').length,
  }
  const filtered = filter === 'all' ? agreements : agreements.filter((item) => item.status === filter)
  const openAgreement = agreements.find((item) => item.id === openId) || null
  const missing = isMissingRelation(loadError)

  return (
    <div>
      <div className="flex items-start justify-between gap-4 mb-6">
        <div>
          <h2 className="text-[22px] font-bold text-[#1C1C1E] tracking-[-0.01em]">Agreements</h2>
          <p className="text-[14px] text-[#AEAEB2] mt-0.5">Title, a short description, and the full terms in a PDF</p>
        </div>
        {!missing && (
          <button
            type="button"
            onClick={() => (showForm && !editing ? closeForm() : openCreate())}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#007AFF] hover:bg-[#0066DD] text-white text-[13.5px] font-semibold rounded-xl transition-colors shrink-0"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
              <path d="M10 4v12M4 10h12" strokeLinecap="round" />
            </svg>
            New agreement
          </button>
        )}
      </div>

      {showForm && !missing && (
        <div className="bg-white rounded-2xl p-6 card mb-6">
          <h3 className="text-[15px] font-semibold text-[#1C1C1E] mb-5">{editing ? 'Edit agreement' : 'New agreement'}</h3>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label htmlFor="agreement-title" className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Title *</label>
              <input
                id="agreement-title"
                type="text"
                value={form.title}
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                required
                placeholder="e.g. Kitchen remodel, new car fund…"
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="agreement-description" className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Short description *</label>
              <textarea
                id="agreement-description"
                value={form.content}
                onChange={(event) => setForm({ ...form, content: event.target.value })}
                required
                rows={3}
                placeholder="A sentence or two about what you are agreeing to…"
                className={`${inputClass} resize-none`}
              />
            </div>
            <div>
              <label htmlFor="agreement-pdf" className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Full terms (PDF)</label>
              <input
                id="agreement-pdf"
                ref={fileRef}
                type="file"
                accept="application/pdf,.pdf"
                onChange={onPickFile}
                className="block w-full text-[13px] text-[#6C6C70] file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:bg-[#EBF5FF] file:text-[#007AFF] file:text-[13px] file:font-semibold"
              />
              <p className="text-[12px] text-[#AEAEB2] mt-1.5">Optional. PDF only, up to 20 MB. Replacing a file removes the previous one. The name and size stay in the history.</p>
              {file && (
                <p className="text-[13px] text-[#1C1C1E] mt-2">Selected: {file.name}</p>
              )}
              {editing?.pdf_path && !file && (
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <p className="text-[13px] text-[#6C6C70]">
                    Current file: <span className="text-[#1C1C1E]">{editing.pdf_filename || 'terms.pdf'}</span>
                  </p>
                  <button
                    type="button"
                    onClick={() => setRemovePdf((value) => !value)}
                    className="text-[13px] font-semibold text-[#FF3B30]"
                  >
                    {removePdf ? 'Keep the current PDF' : 'Remove PDF'}
                  </button>
                </div>
              )}
              {removePdf && !file && (
                <p className="text-[13px] text-[#E6860A] mt-2">The PDF will be removed when you save.</p>
              )}
            </div>
            {formError && (
              <p role="alert" className="text-[13px] text-[#FF3B30] bg-[#FFF0EF] px-3 py-2 rounded-lg">{formError}</p>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={closeForm} className="px-4 py-2 text-[14px] font-medium text-[#6C6C70] hover:bg-[#F2F2F7] rounded-xl transition-colors">
                Cancel
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 bg-[#007AFF] hover:bg-[#0066DD] disabled:opacity-50 text-white text-[14px] font-semibold rounded-xl transition-colors">
                {saving ? 'Saving…' : editing ? 'Save changes' : 'Save agreement'}
              </button>
            </div>
          </form>
        </div>
      )}

      {actionError && (
        <p role="alert" className="text-[13px] text-[#FF3B30] bg-[#FFF0EF] px-3 py-2 rounded-lg mb-4">{actionError}</p>
      )}

      {!loading && !missing && !pdfReady && (
        <p className="text-[14px] text-[#1C1C1E] bg-[#FFF4E5] px-4 py-3 rounded-xl mb-5">
          {agreementSetupMessage()} Agreements already saved still open.
        </p>
      )}

      {!loading && !missing && !historyReady && (
        <p className="text-[14px] text-[#1C1C1E] bg-[#FFF4E5] px-4 py-3 rounded-xl mb-5">
          {agreementHistorySetupMessage()}
        </p>
      )}

      {loading ? (
        <LoadingSpinner />
      ) : missing ? (
        <MissingTableNotice feature="Agreements" />
      ) : loadError ? (
        <QueryError message="Agreements could not be loaded." onRetry={() => setReloadToken((value) => value + 1)} />
      ) : openAgreement ? (
        <AgreementDetail
          agreement={openAgreement}
          history={history.filter((row) => row.agreement_id === openAgreement.id)}
          user={user}
          profiles={profiles}
          onBack={() => setOpenId(null)}
          onEdit={() => openEdit(openAgreement)}
          onDelete={() => handleDelete(openAgreement)}
          onRespond={handleRespond}
        />
      ) : (
        <>
          <div className="flex gap-2 flex-wrap mb-5">
            {['all', 'pending', 'approved', 'denied'].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                className={`px-3.5 py-1.5 rounded-full text-[13px] font-medium transition-all duration-150 capitalize ${
                  filter === value
                    ? 'bg-[#1C1C1E] text-white'
                    : 'bg-white text-[#6C6C70] border border-[#E5E5EA] hover:border-[#1C1C1E] hover:text-[#1C1C1E]'
                }`}
              >
                {value === 'all' ? 'All' : STATUS[value].label}
                {counts[value] > 0 && <span className="ml-1.5 opacity-60">{counts[value]}</span>}
              </button>
            ))}
          </div>

          {filtered.length === 0 ? (
            <div className="bg-white rounded-2xl p-12 card text-center">
              <p className="text-[15px] font-semibold text-[#1C1C1E] mb-1">No agreements yet</p>
              <p className="text-[14px] text-[#AEAEB2]">Add a title, a short description, and a PDF of the full terms.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((agreement) => (
                <AgreementCard
                  key={agreement.id}
                  agreement={agreement}
                  history={history.filter((row) => row.agreement_id === agreement.id)}
                  user={user}
                  profiles={profiles}
                  onOpen={() => setOpenId(agreement.id)}
                  onDelete={() => handleDelete(agreement)}
                  onRespond={handleRespond}
                />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  )
}

function personName(id, user, profiles) {
  if (!id) return 'partner'
  if (id === user?.id) return 'you'
  return profiles[id] || 'partner'
}

function AgreementCard({ agreement, history: rows, user, profiles, onOpen, onDelete, onRespond }) {
  const isOwn = user?.id === agreement.created_by
  const isPending = agreement.status === 'pending'
  const status = STATUS[agreement.status] ?? STATUS.pending
  const badges = agreementChangeBadges(rows)
  const latest = latestChange(rows)
  const reopened = needsApprovalAgain(agreement, rows)

  return (
    <div className="bg-white rounded-2xl p-6 card">
      <div className="flex items-start justify-between gap-4">
        <button type="button" onClick={onOpen} className="flex-1 min-w-0 text-left">
          <div className="flex items-center gap-2.5 flex-wrap mb-2">
            <h3 className="text-[15px] font-semibold text-[#1C1C1E]">{agreement.title}</h3>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${status.bg} ${status.text}`}>
              {status.label}
            </span>
            {agreement.pdf_path && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EBF5FF] text-[#007AFF]">PDF</span>
            )}
            {badges.map((badge) => (
              <span key={badge} className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FFF4E5] text-[#E6860A]">{badge}</span>
            ))}
          </div>
          <p className="text-[14px] text-[#6C6C70] leading-relaxed whitespace-pre-wrap">{agreement.content}</p>
          {latest && (
            <p className="mt-2 text-[13px] text-[#6C6C70]">
              Last changed {relativeChanged(latest.changed_at)} by {personName(latest.changed_by, user, profiles)}
            </p>
          )}
          {reopened && (
            <p className="mt-2 text-[13px] text-[#1C1C1E]">Changed after it was approved, so it needs approval again.</p>
          )}
          <div className="mt-3 flex items-center gap-3 flex-wrap text-[12px] text-[#AEAEB2]">
            <span>by {personName(agreement.created_by, user, profiles)}</span>
            <span>·</span>
            <span>{formatWhen(agreement.created_at)}</span>
            {agreement.responded_by && (
              <>
                <span>·</span>
                <span>
                  {agreement.status === 'approved' ? 'approved' : 'denied'} by {personName(agreement.responded_by, user, profiles)}
                </span>
              </>
            )}
            <span>·</span>
            <span className="text-[#007AFF] font-medium">View</span>
          </div>
        </button>
        {isOwn && (
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${agreement.title}`}
            className="text-[#C7C7CC] hover:text-[#FF3B30] hover:bg-[#FFF0EF] p-1.5 rounded-lg transition-all duration-150 shrink-0"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="w-3.5 h-3.5">
              <path d="M5 15L15 5M5 5l10 10" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
      <DecisionRow agreement={agreement} isOwn={isOwn} isPending={isPending} onRespond={onRespond} />
    </div>
  )
}

function AgreementDetail({ agreement, history: rows, user, profiles, onBack, onEdit, onDelete, onRespond }) {
  const isOwn = user?.id === agreement.created_by
  const isPending = agreement.status === 'pending'
  const status = STATUS[agreement.status] ?? STATUS.pending
  const badges = agreementChangeBadges(rows)
  const latest = latestChange(rows)
  const reopened = needsApprovalAgain(agreement, rows)

  return (
    <div className="bg-white rounded-2xl p-6 card">
      <button type="button" onClick={onBack} className="text-[13px] font-medium text-[#007AFF] mb-4">
        Back to agreements
      </button>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2.5 flex-wrap mb-2">
            <h3 className="text-[18px] font-semibold text-[#1C1C1E]">{agreement.title}</h3>
            <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${status.bg} ${status.text}`}>
              {status.label}
            </span>
            {agreement.pdf_path && (
              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EBF5FF] text-[#007AFF]">PDF</span>
            )}
            {badges.map((badge) => (
              <span key={badge} className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#FFF4E5] text-[#E6860A]">{badge}</span>
            ))}
          </div>
          <p className="text-[14px] text-[#6C6C70] leading-relaxed whitespace-pre-wrap">{agreement.content}</p>
          {latest && (
            <p className="mt-2 text-[13px] text-[#6C6C70]">
              Last changed {relativeChanged(latest.changed_at)} by {personName(latest.changed_by, user, profiles)}
            </p>
          )}
          {reopened && (
            <p className="mt-3 text-[13px] text-[#1C1C1E] bg-[#FFF4E5] px-3 py-2 rounded-xl">
              Changed after it was approved, so it needs approval again.
            </p>
          )}
          <div className="mt-3 flex items-center gap-3 flex-wrap text-[12px] text-[#AEAEB2]">
            <span>by {personName(agreement.created_by, user, profiles)}</span>
            <span>·</span>
            <span>{formatWhen(agreement.created_at)}</span>
            {agreement.responded_by && (
              <>
                <span>·</span>
                <span>
                  {agreement.status === 'approved' ? 'approved' : 'denied'} by {personName(agreement.responded_by, user, profiles)}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onEdit}
            className="px-3.5 py-2 text-[13px] font-semibold text-[#007AFF] hover:bg-[#EBF5FF] rounded-xl transition-colors"
          >
            Edit
          </button>
          {isOwn && (
            <button
              type="button"
              onClick={onDelete}
              className="px-3.5 py-2 text-[13px] font-semibold text-[#FF3B30] hover:bg-[#FFF0EF] rounded-xl transition-colors"
            >
              Delete
            </button>
          )}
        </div>
      </div>

      {agreement.pdf_path ? (
        <PdfPreview key={agreement.pdf_path} path={agreement.pdf_path} filename={agreement.pdf_filename} />
      ) : (
        <p className="mt-5 text-[14px] text-[#6C6C70] bg-[#F9F9FB] rounded-xl px-4 py-3">
          No PDF is attached. The description above is the full text of this agreement.
        </p>
      )}

      <HistoryTimeline rows={rows} user={user} profiles={profiles} />

      <DecisionRow agreement={agreement} isOwn={isOwn} isPending={isPending} onRespond={onRespond} />
    </div>
  )
}

function HistoryTimeline({ rows, user, profiles }) {
  const ordered = [...rows].sort((a, b) => String(b.changed_at).localeCompare(String(a.changed_at)))

  return (
    <div className="mt-5 pt-5 border-t border-[#F2F2F7]">
      <p className="text-[12px] font-semibold text-[#6C6C70] uppercase tracking-wider mb-3">History</p>
      {ordered.length === 0 ? (
        <p className="text-[14px] text-[#AEAEB2]">No changes recorded yet.</p>
      ) : (
        <ol className="space-y-4">
          {ordered.map((row) => (
            <li key={row.id}>
              <p className="text-[14px] font-semibold text-[#1C1C1E]">{historyActionLabel(row.action)}</p>
              <p className="text-[12px] text-[#AEAEB2] mt-0.5">
                {formatHistoryWhen(row.changed_at)} · {personName(row.changed_by, user, profiles)}
              </p>
              {historyChangeLines(row).map((line) => (
                <div key={`${row.id}-${line.label}`} className="mt-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#AEAEB2]">{line.label}</p>
                  {line.before ? (
                    <p className="text-[13px] text-[#6C6C70] whitespace-pre-wrap">Before: {line.before}</p>
                  ) : null}
                  {line.after ? (
                    <p className="text-[13px] text-[#1C1C1E] whitespace-pre-wrap">After: {line.after}</p>
                  ) : null}
                </div>
              ))}
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

function DecisionRow({ agreement, isOwn, isPending, onRespond }) {
  if (!isOwn && isPending) {
    return (
      <div className="mt-4 pt-4 border-t border-[#F2F2F7] flex gap-2">
        <button
          type="button"
          onClick={() => onRespond(agreement.id, 'approved')}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-[#E8F8ED] hover:bg-[#D3F4DC] text-[#1A7A36] text-[13px] font-semibold rounded-xl transition-colors"
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5">
            <path d="M4 10l4.5 4.5 7.5-9" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          Approve
        </button>
        <button
          type="button"
          onClick={() => onRespond(agreement.id, 'denied')}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-[#FFF0EF] hover:bg-[#FFE4E2] text-[#FF3B30] text-[13px] font-semibold rounded-xl transition-colors"
        >
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="w-3.5 h-3.5">
            <path d="M5 15L15 5M5 5l10 10" strokeLinecap="round" />
          </svg>
          Deny
        </button>
      </div>
    )
  }

  if (isOwn && isPending) {
    return (
      <div className="mt-4 pt-4 border-t border-[#F2F2F7]">
        <p className="text-[12px] text-[#AEAEB2] italic">Waiting for your partner to respond…</p>
      </div>
    )
  }

  return null
}
