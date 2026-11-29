'use client'

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { isMissingColumn, isMissingRelation } from '@/lib/dbErrors'
import {
  GROCERY_CATEGORIES,
  categorizeGrocery,
  groceryNameKey,
  groupByCategory,
  normalizeCategory,
  parseGroceryText,
  partitionNewGroceryItems,
} from '@/lib/groceryCategories'
import { LoadingSpinner, MissingTableNotice, QueryError } from '@/app/components/QueryState'

const supabase = createClient()

const inputClass = 'w-full px-3.5 py-2.5 bg-[#F9F9FB] rounded-xl border border-[#E5E5EA] text-[14px] text-[#1C1C1E] placeholder-[#AEAEB2] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/20 focus:border-[#007AFF] transition-all'
const selectClass = 'w-full px-2.5 py-2 bg-[#F9F9FB] rounded-xl border border-[#E5E5EA] text-[13px] text-[#1C1C1E] focus:outline-none focus:ring-2 focus:ring-[#007AFF]/20 focus:border-[#007AFF]'

const SUGGESTED_STORES = ['Grocery', 'Costco', 'Target', 'Pharmacy', 'Hardware']
const CATEGORY_NOTICE = 'Aisles are not set up yet. In the Supabase SQL Editor, run supabase/migrations/20261129_shopping_categories.sql, then refresh. You can still add items.'

function blankToNull(value) {
  const trimmed = (value || '').trim()
  return trimmed || null
}

function upsertItem(prev, row) {
  if (!row?.id) return prev
  const index = prev.findIndex((item) => item.id === row.id)
  if (index === -1) return [...prev, row]
  const next = prev.slice()
  next[index] = row
  return next
}

function rowsSupportCategory(rows) {
  return rows.some((row) => Object.prototype.hasOwnProperty.call(row, 'category'))
}

function groupShopping(items, byCategory) {
  const unchecked = items.filter((item) => !item.checked)
  const checked = items
    .filter((item) => item.checked)
    .sort((a, b) => (b.checked_at || b.created_at || '').localeCompare(a.checked_at || a.created_at || ''))

  if (byCategory) {
    const groups = groupByCategory(unchecked.map((item) => ({
      ...item,
      category: normalizeCategory(item.category),
    })))
    return {
      groups: groups.map((group) => ({
        label: group.category,
        items: group.items.slice().sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')),
      })),
      checked,
    }
  }

  const groups = new Map()
  for (const item of unchecked) {
    const key = (item.store || '').trim() || 'General'
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }

  const keys = [...groups.keys()].sort((a, b) => {
    if (a === 'General') return 1
    if (b === 'General') return -1
    return a.localeCompare(b)
  })

  return {
    groups: keys.map((label) => ({
      label,
      items: groups.get(label).sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '')),
    })),
    checked,
  }
}

function speechRecognitionSupported() {
  return Boolean(window.SpeechRecognition || window.webkitSpeechRecognition)
}

function subscribeSpeechSupport() {
  return () => {}
}

function speechRecognitionOnServer() {
  return false
}

function useSpeechDictation(onFinal) {
  const onFinalRef = useRef(onFinal)
  const supported = useSyncExternalStore(
    subscribeSpeechSupport,
    speechRecognitionSupported,
    speechRecognitionOnServer,
  )
  const [listening, setListening] = useState(false)
  const [error, setError] = useState('')
  const keepRef = useRef(false)
  const recRef = useRef(null)

  useEffect(() => {
    onFinalRef.current = onFinal
  }, [onFinal])

  useEffect(() => {
    return () => {
      keepRef.current = false
      try { recRef.current?.abort() } catch { /* already stopped */ }
    }
  }, [])

  function stop() {
    keepRef.current = false
    try { recRef.current?.stop() } catch { /* already stopped */ }
    setListening(false)
  }

  function start() {
    const Ctor = window.SpeechRecognition || window.webkitSpeechRecognition
    if (!Ctor) return
    setError('')
    const recognition = new Ctor()
    recognition.continuous = true
    recognition.interimResults = true
    recognition.lang = 'en-US'
    recognition.onresult = (event) => {
      let chunk = ''
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        if (event.results[index].isFinal) chunk += event.results[index][0].transcript
      }
      if (chunk.trim()) onFinalRef.current(chunk.trim())
    }
    recognition.onerror = (event) => {
      const code = event?.error || ''
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        keepRef.current = false
        setListening(false)
        setError('Allow the microphone in the browser to dictate, or type the list.')
        return
      }
      if (code !== 'no-speech' && code !== 'aborted') {
        keepRef.current = false
        setListening(false)
        setError('Dictation stopped. You can type the list instead.')
      }
    }
    recognition.onend = () => {
      if (!keepRef.current) {
        setListening(false)
        return
      }
      try {
        recognition.start()
      } catch {
        keepRef.current = false
        setListening(false)
      }
    }
    recRef.current = recognition
    keepRef.current = true
    try {
      recognition.start()
      setListening(true)
    } catch {
      keepRef.current = false
      setListening(false)
      setError('Dictation is not available in this browser. Type the list, or use the keyboard microphone.')
    }
  }

  function toggle() {
    if (listening) stop()
    else start()
  }

  return { supported, listening, error, toggle, stop }
}

function CategorySelect({ value, onChange, label, className = '' }) {
  return (
    <select
      aria-label={label}
      value={normalizeCategory(value)}
      onChange={(event) => onChange(event.target.value)}
      className={`${selectClass} ${className}`}
    >
      {GROCERY_CATEGORIES.map((category) => (
        <option key={category} value={category}>{category}</option>
      ))}
    </select>
  )
}

export default function ShoppingPage() {
  const nameRef = useRef(null)
  const [items, setItems] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(null)
  const [user, setUser] = useState(null)
  const [live, setLive] = useState(false)
  const [showForm, setShowForm] = useState(false)
  const [form, setForm] = useState({ name: '', quantity: '', store: '', category: 'Other' })
  const [categoryTouched, setCategoryTouched] = useState(false)
  const [saving, setSaving] = useState(false)
  const [formError, setFormError] = useState('')
  const [actionError, setActionError] = useState('')
  const [clearing, setClearing] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editForm, setEditForm] = useState({ name: '', quantity: '', store: '', category: 'Other' })
  const [categoriesReady, setCategoriesReady] = useState(true)
  const [categoryNotice, setCategoryNotice] = useState('')
  const [draft, setDraft] = useState('')
  const [preview, setPreview] = useState(null)
  const [batchError, setBatchError] = useState('')
  const [batchNotice, setBatchNotice] = useState('')
  const [addingBatch, setAddingBatch] = useState(false)

  function appendDictation(chunk) {
    setDraft((current) => {
      const spoken = chunk.trim()
      if (!spoken) return current
      if (!current.trim()) return spoken
      return `${current.replace(/\s+$/, '')} ${spoken}`
    })
  }

  const speech = useSpeechDictation(appendDictation)

  useEffect(() => {
    let active = true

    supabase.auth.getUser().then(({ data }) => {
      if (active) setUser(data.user)
    })

    async function load() {
      const { data, error } = await supabase
        .from('shopping_items')
        .select('*')
        .order('created_at', { ascending: true })
      if (!active) return
      if (error) {
        setItems([])
        setLoadError(error)
      } else {
        const rows = data || []
        setItems(rows)
        setLoadError(null)
        if (rows.length && !rowsSupportCategory(rows)) {
          setCategoriesReady(false)
          setCategoryNotice(CATEGORY_NOTICE)
        }
      }
      setLoading(false)
    }

    load()

    const channel = supabase
      .channel('shopping-items')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'shopping_items' }, (payload) => {
        const eventType = payload.eventType
        if (eventType === 'INSERT' || eventType === 'UPDATE') {
          setItems((prev) => upsertItem(prev, payload.new))
        } else if (eventType === 'DELETE') {
          const id = payload.old?.id
          if (!id) {
            load()
            return
          }
          setItems((prev) => prev.filter((item) => item.id !== id))
        }
      })
      .subscribe((status) => {
        if (active) setLive(status === 'SUBSCRIBED')
      })

    return () => {
      active = false
      supabase.removeChannel(channel)
    }
  }, [])

  useEffect(() => {
    if (showForm) nameRef.current?.focus()
  }, [showForm])

  const grouped = useMemo(() => groupShopping(items, categoriesReady), [items, categoriesReady])
  const remaining = items.filter((item) => !item.checked).length
  const checkedCount = items.length - remaining
  const storeOptions = useMemo(() => {
    const used = items.map((item) => (item.store || '').trim()).filter(Boolean)
    return [...new Set([...SUGGESTED_STORES, ...used])]
  }, [items])
  const suggestedCategory = categorizeGrocery(form.name)
  const singleCategory = categoryTouched ? form.category : (form.name.trim() ? suggestedCategory : 'Other')
  const previewGroups = useMemo(() => (preview ? groupByCategory(preview) : []), [preview])

  function markCategoryMissing() {
    setCategoriesReady(false)
    setCategoryNotice(CATEGORY_NOTICE)
  }

  async function insertRows(rows) {
    const payload = rows.map((row) => {
      const base = {
        created_by: user.id,
        name: row.name.trim(),
        quantity: blankToNull(row.quantity),
        store: blankToNull(row.store),
        checked: false,
      }
      if (!categoriesReady) return base
      return {
        ...base,
        category: normalizeCategory(row.category || categorizeGrocery(row.name)),
      }
    })

    let result = await supabase.from('shopping_items').insert(payload).select()
    if (result.error && isMissingColumn(result.error)) {
      markCategoryMissing()
      const legacy = payload.map((row) => {
        const copy = { ...row }
        delete copy.category
        return copy
      })
      result = await supabase.from('shopping_items').insert(legacy).select()
    }
    return result
  }

  async function handleAdd(event) {
    event.preventDefault()
    if (!user) return
    const name = form.name.trim()
    if (items.some((item) => !item.checked && groceryNameKey(item.name) === groceryNameKey(name))) {
      setFormError(`${name} is already on the list.`)
      return
    }
    setSaving(true)
    setFormError('')
    const { data, error } = await insertRows([{
      name,
      quantity: form.quantity,
      store: form.store,
      category: singleCategory,
    }])

    if (error) {
      if (isMissingRelation(error)) setLoadError(error)
      setFormError(error.message)
    } else if (data?.[0]) {
      setItems((prev) => upsertItem(prev, data[0]))
      setForm((current) => ({ ...current, name: '', quantity: '', category: 'Other' }))
      setCategoryTouched(false)
      nameRef.current?.focus()
    }
    setSaving(false)
  }

  function handleParse(event) {
    event.preventDefault()
    setBatchError('')
    setBatchNotice('')
    const parsed = parseGroceryText(draft).map((item) => ({
      ...item,
      key: groceryNameKey(item.name),
    }))
    if (!parsed.length) {
      setPreview(null)
      setBatchError('No items found. Put each item on its own line, or separate them with commas.')
      return
    }
    setPreview(parsed)
  }

  function updatePreview(key, patch) {
    setPreview((current) => {
      if (!current) return current
      return current.map((item) => (item.key === key ? { ...item, ...patch } : item))
    })
  }

  function removePreview(key) {
    setPreview((current) => {
      const next = (current || []).filter((item) => item.key !== key)
      return next.length ? next : null
    })
  }

  async function addAll() {
    if (!user || !preview?.length) return
    setAddingBatch(true)
    setBatchError('')
    setBatchNotice('')
    const { fresh, skipped } = partitionNewGroceryItems(preview, items)
    if (!fresh.length) {
      setBatchError('Those items are already on the list.')
      setAddingBatch(false)
      return
    }
    const { data, error } = await insertRows(fresh)
    if (error) {
      if (isMissingRelation(error)) setLoadError(error)
      setBatchError(error.message)
    } else if (!data?.length) {
      setBatchError('Nothing was saved. Try again.')
    } else {
      setItems((prev) => data.reduce((next, row) => upsertItem(next, row), prev))
      setDraft('')
      setPreview(null)
      speech.stop()
      if (skipped.length) {
        const label = skipped.length === 1 ? skipped[0].name : `${skipped.length} items`
        setBatchNotice(`Added the new ones. Skipped ${label}, already on the list.`)
      }
    }
    setAddingBatch(false)
  }

  async function toggleChecked(item) {
    const checked = !item.checked
    const patch = {
      checked,
      checked_at: checked ? new Date().toISOString() : null,
    }
    setItems((prev) => prev.map((row) => (row.id === item.id ? { ...row, ...patch } : row)))
    setActionError('')
    const { data, error } = await supabase
      .from('shopping_items')
      .update(patch)
      .eq('id', item.id)
      .select()
      .single()
    if (error) {
      setItems((prev) => prev.map((row) => (row.id === item.id ? item : row)))
      setActionError(error.message)
      return
    }
    if (data) setItems((prev) => upsertItem(prev, data))
  }

  async function handleDelete(id) {
    setActionError('')
    const previous = items
    setItems((prev) => prev.filter((item) => item.id !== id))
    const { error } = await supabase.from('shopping_items').delete().eq('id', id)
    if (error) {
      setItems(previous)
      setActionError(error.message)
    }
  }

  async function clearChecked() {
    const ids = items.filter((item) => item.checked).map((item) => item.id)
    if (!ids.length) return
    if (!window.confirm(`Remove ${ids.length} checked item${ids.length === 1 ? '' : 's'}?`)) return
    setClearing(true)
    setActionError('')
    const { error } = await supabase.from('shopping_items').delete().in('id', ids)
    if (error) {
      setActionError(error.message)
    } else {
      setItems((prev) => prev.filter((item) => !ids.includes(item.id)))
    }
    setClearing(false)
  }

  function startEdit(item) {
    setEditingId(item.id)
    setEditForm({
      name: item.name,
      quantity: item.quantity || '',
      store: item.store || '',
      category: normalizeCategory(item.category || categorizeGrocery(item.name)),
    })
  }

  async function saveEdit(item) {
    const name = editForm.name.trim()
    if (!name) return
    const patch = {
      name,
      quantity: blankToNull(editForm.quantity),
      store: blankToNull(editForm.store),
    }
    if (categoriesReady) patch.category = normalizeCategory(editForm.category)
    setActionError('')
    let result = await supabase
      .from('shopping_items')
      .update(patch)
      .eq('id', item.id)
      .select()
      .single()
    if (result.error && isMissingColumn(result.error)) {
      markCategoryMissing()
      const legacy = { ...patch }
      delete legacy.category
      result = await supabase
        .from('shopping_items')
        .update(legacy)
        .eq('id', item.id)
        .select()
        .single()
    }
    if (result.error) {
      setActionError(result.error.message)
      return
    }
    if (result.data) setItems((prev) => upsertItem(prev, result.data))
    setEditingId(null)
  }

  async function updateCategory(item, category) {
    const next = normalizeCategory(category)
    if (item.category === next) return
    setItems((prev) => prev.map((row) => (row.id === item.id ? { ...row, category: next } : row)))
    setActionError('')
    const { data, error } = await supabase
      .from('shopping_items')
      .update({ category: next })
      .eq('id', item.id)
      .select()
      .single()
    if (error) {
      setItems((prev) => prev.map((row) => (row.id === item.id ? item : row)))
      if (isMissingColumn(error)) {
        markCategoryMissing()
        return
      }
      setActionError(error.message)
      return
    }
    if (data) setItems((prev) => upsertItem(prev, data))
  }

  const missing = isMissingRelation(loadError)

  return (
    <div>
      <div className="flex flex-wrap items-start justify-between gap-4 mb-6">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-[22px] font-bold text-[#1C1C1E] tracking-[-0.01em]">Shopping List</h2>
            {live && !missing && (
              <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#28A745]">
                <span className="w-1.5 h-1.5 rounded-full bg-[#34C759]" />
                Live
              </span>
            )}
          </div>
          <p className="text-[14px] text-[#AEAEB2] mt-0.5">
            {items.length === 0
              ? 'Groceries and errands, shared live'
              : `${remaining} to buy${checkedCount ? ` · ${checkedCount} checked` : ''}`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {checkedCount > 0 && !missing && (
            <button
              type="button"
              onClick={clearChecked}
              disabled={clearing}
              className="px-3.5 py-2.5 text-[13.5px] font-semibold text-[#FF3B30] hover:bg-[#FFF0EF] rounded-xl transition-colors disabled:opacity-50"
            >
              {clearing ? 'Clearing…' : 'Clear checked'}
            </button>
          )}
          {!missing && (
            <button
              type="button"
              onClick={() => setShowForm((open) => !open)}
              className="flex items-center gap-2 px-4 py-2.5 bg-[#007AFF] hover:bg-[#0066DD] text-white text-[13.5px] font-semibold rounded-xl transition-colors"
            >
              <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="w-4 h-4">
                <path d="M10 4v12M4 10h12" strokeLinecap="round" />
              </svg>
              Add Item
            </button>
          )}
        </div>
      </div>

      {!missing && (
        <div className="bg-white rounded-2xl p-5 sm:p-6 card mb-6">
          <form onSubmit={handleParse}>
            <label htmlFor="batch-items" className="block text-[15px] font-semibold text-[#1C1C1E]">
              Add several at once
            </label>
            <p className="text-[13px] text-[#6C6C70] mt-1 mb-4">
              Type or dictate a list. Commas, new lines, and the word “and” separate items. On a phone, the keyboard microphone works in this box.
            </p>
            <div className="relative">
              <textarea
                id="batch-items"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                rows={6}
                placeholder={'milk, eggs, and bread\ntwo pounds of chicken\npeanut butter'}
                className={`${inputClass} min-h-40 resize-y text-base sm:text-[14px] ${speech.supported ? 'pr-14' : ''}`}
                autoComplete="off"
              />
              {speech.supported && (
                <button
                  type="button"
                  onClick={speech.toggle}
                  aria-pressed={speech.listening}
                  aria-label={speech.listening ? 'Stop dictation' : 'Dictate items'}
                  className={`absolute top-2 right-2 w-11 h-11 rounded-xl flex items-center justify-center transition-colors ${
                    speech.listening ? 'bg-[#FF3B30] text-white' : 'bg-[#F2F2F7] text-[#1C1C1E] hover:bg-[#E5E5EA]'
                  }`}
                >
                  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="w-5 h-5" aria-hidden="true">
                    <rect x="7.25" y="2.5" width="5.5" height="9" rx="2.75" />
                    <path d="M5 9.25a5 5 0 0 0 10 0M10 14.25V17.5M7.5 17.5h5" strokeLinecap="round" />
                  </svg>
                </button>
              )}
            </div>
            {speech.listening && (
              <p className="text-[13px] text-[#FF3B30] mt-2">Listening… tap the microphone to stop.</p>
            )}
            {speech.error && (
              <p className="text-[13px] text-[#FF3B30] bg-[#FFF0EF] px-3 py-2 rounded-lg mt-3">{speech.error}</p>
            )}
            {batchError && (
              <p className="text-[13px] text-[#FF3B30] bg-[#FFF0EF] px-3 py-2 rounded-lg mt-3">{batchError}</p>
            )}
            {batchNotice && (
              <p className="text-[13px] text-[#1C1C1E] bg-[#EBF5FF] px-3 py-2 rounded-lg mt-3">{batchNotice}</p>
            )}
            <div className="flex justify-end mt-4">
              <button
                type="submit"
                className="w-full sm:w-auto px-5 py-2.5 bg-[#007AFF] hover:bg-[#0066DD] text-white text-[14px] font-semibold rounded-xl transition-colors"
              >
                Preview items
              </button>
            </div>
          </form>

          {preview && (
            <div className="mt-5 pt-5 border-t border-[#E5E5EA] space-y-4">
              <p className="text-[13px] text-[#6C6C70]">
                {preview.length} item{preview.length === 1 ? '' : 's'}. Change an aisle or remove one, then add them.
              </p>
              {previewGroups.map((group) => (
                <div key={group.category}>
                  <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#AEAEB2] mb-2">{group.category}</p>
                  <div className="space-y-2">
                    {group.items.map((item) => (
                      <div key={item.key} className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <p className="flex-1 min-w-0 text-[14px] font-medium text-[#1C1C1E] break-words">{item.name}</p>
                        <div className="flex items-center gap-2">
                          <CategorySelect
                            value={item.category}
                            onChange={(category) => updatePreview(item.key, { category })}
                            label={`Aisle for ${item.name}`}
                            className="sm:w-52"
                          />
                          <button
                            type="button"
                            onClick={() => removePreview(item.key)}
                            className="shrink-0 px-3 py-2 text-[13px] font-medium text-[#FF3B30] hover:bg-[#FFF0EF] rounded-xl"
                          >
                            Remove
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
              <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  className="px-4 py-2.5 text-[14px] font-medium text-[#6C6C70] hover:bg-[#F2F2F7] rounded-xl transition-colors"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={addAll}
                  disabled={addingBatch}
                  className="px-5 py-2.5 bg-[#007AFF] hover:bg-[#0066DD] disabled:opacity-50 text-white text-[14px] font-semibold rounded-xl transition-colors"
                >
                  {addingBatch ? 'Adding…' : `Add all ${preview.length}`}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {showForm && !missing && (
        <div className="bg-white rounded-2xl p-6 card mb-6">
          <h3 className="text-[15px] font-semibold text-[#1C1C1E] mb-5">Add one item</h3>
          <form onSubmit={handleAdd} className="space-y-4">
            <div>
              <label className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Item *</label>
              <input
                ref={nameRef}
                type="text"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                required
                placeholder="Milk, paper towels, pick up the mail…"
                className={inputClass}
                autoComplete="off"
              />
            </div>
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Quantity</label>
                <input
                  type="text"
                  value={form.quantity}
                  onChange={(event) => setForm({ ...form, quantity: event.target.value })}
                  placeholder="1 gal, 2, a bunch"
                  className={inputClass}
                  autoComplete="off"
                />
              </div>
              <div>
                <label className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Store</label>
                <input
                  type="text"
                  value={form.store}
                  onChange={(event) => setForm({ ...form, store: event.target.value })}
                  placeholder="Grocery, Costco, pharmacy…"
                  list="shopping-stores"
                  className={inputClass}
                  autoComplete="off"
                />
                <datalist id="shopping-stores">
                  {storeOptions.map((store) => <option key={store} value={store} />)}
                </datalist>
              </div>
            </div>
            {categoriesReady && (
              <div>
                <label className="block text-[12px] font-semibold text-[#6C6C70] mb-1.5 uppercase tracking-wider">Aisle</label>
                <CategorySelect
                  value={singleCategory}
                  onChange={(category) => {
                    setCategoryTouched(true)
                    setForm((current) => ({ ...current, category }))
                  }}
                  label="Aisle"
                />
              </div>
            )}
            {formError && <p className="text-[13px] text-[#FF3B30] bg-[#FFF0EF] px-3 py-2 rounded-lg">{formError}</p>}
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 text-[14px] font-medium text-[#6C6C70] hover:bg-[#F2F2F7] rounded-xl transition-colors">
                Close
              </button>
              <button type="submit" disabled={saving} className="px-5 py-2 bg-[#007AFF] hover:bg-[#0066DD] disabled:opacity-50 text-white text-[14px] font-semibold rounded-xl transition-colors">
                {saving ? 'Adding…' : 'Add item'}
              </button>
            </div>
          </form>
        </div>
      )}

      {categoryNotice && (
        <p className="text-[13px] text-[#1C1C1E] bg-[#FFF4E5] px-3 py-2 rounded-lg mb-4">{categoryNotice}</p>
      )}

      {actionError && (
        <p className="text-[13px] text-[#FF3B30] bg-[#FFF0EF] px-3 py-2 rounded-lg mb-4">{actionError}</p>
      )}

      {loading ? (
        <LoadingSpinner />
      ) : missing ? (
        <MissingTableNotice feature="The shopping list" />
      ) : loadError ? (
        <QueryError message={loadError.message} onRetry={() => window.location.reload()} />
      ) : items.length === 0 ? (
        <div className="bg-white rounded-2xl p-12 card flex flex-col items-center text-center">
          <div className="w-14 h-14 bg-[#F2F2F7] rounded-2xl flex items-center justify-center mb-4">
            <svg viewBox="0 0 20 20" fill="none" stroke="#AEAEB2" strokeWidth="1.5" className="w-7 h-7">
              <path d="M5 7.5h10l-.833 8.333H5.833L5 7.5Z" strokeLinejoin="round" />
              <path d="M7.5 7.5V5.833a2.5 2.5 0 0 1 5 0V7.5" strokeLinecap="round" />
            </svg>
          </div>
          <p className="text-[16px] font-semibold text-[#1C1C1E] mb-1">The list is empty</p>
          <p className="text-[14px] text-[#AEAEB2]">Add something and it shows up for both of you.</p>
        </div>
      ) : (
        <div className="space-y-6">
          {grouped.groups.map((group) => (
            <section key={group.label}>
              <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#AEAEB2] mb-3">{group.label}</p>
              <div className="space-y-2.5">
                {group.items.map((item) => (
                  <ShoppingRow
                    key={item.id}
                    item={item}
                    editing={editingId === item.id}
                    editForm={editForm}
                    categoriesReady={categoriesReady}
                    showStore={categoriesReady}
                    onEditForm={setEditForm}
                    onToggle={() => toggleChecked(item)}
                    onDelete={() => handleDelete(item.id)}
                    onStartEdit={() => startEdit(item)}
                    onCancelEdit={() => setEditingId(null)}
                    onSaveEdit={() => saveEdit(item)}
                    onCategory={(category) => updateCategory(item, category)}
                  />
                ))}
              </div>
            </section>
          ))}

          {grouped.checked.length > 0 && (
            <section>
              <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[#AEAEB2] mb-3">Checked</p>
              <div className="space-y-2.5">
                {grouped.checked.map((item) => (
                  <ShoppingRow
                    key={item.id}
                    item={item}
                    editing={editingId === item.id}
                    editForm={editForm}
                    categoriesReady={categoriesReady}
                    showStore
                    onEditForm={setEditForm}
                    onToggle={() => toggleChecked(item)}
                    onDelete={() => handleDelete(item.id)}
                    onStartEdit={() => startEdit(item)}
                    onCancelEdit={() => setEditingId(null)}
                    onSaveEdit={() => saveEdit(item)}
                    onCategory={(category) => updateCategory(item, category)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}

function ShoppingRow({
  item,
  editing,
  editForm,
  categoriesReady,
  showStore,
  onEditForm,
  onToggle,
  onDelete,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onCategory,
}) {
  const detail = showStore && item.store ? item.store : ''

  return (
    <div className={`bg-white rounded-2xl p-4 card flex items-start gap-3 sm:gap-4 ${item.checked ? 'opacity-60' : ''}`}>
      <button
        type="button"
        onClick={onToggle}
        aria-label={item.checked ? `Uncheck ${item.name}` : `Check off ${item.name}`}
        className={`mt-0.5 shrink-0 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all ${
          item.checked ? 'bg-[#34C759] border-[#34C759]' : 'border-[#C7C7CC] hover:border-[#34C759]'
        }`}
      >
        {item.checked && (
          <svg viewBox="0 0 20 20" fill="none" stroke="white" strokeWidth="2.5" className="w-3 h-3">
            <path d="M4 10l4 4 8-8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </button>

      {editing ? (
        <form
          className="flex-1 min-w-0 space-y-2"
          onSubmit={(event) => {
            event.preventDefault()
            onSaveEdit()
          }}
        >
          <input
            value={editForm.name}
            onChange={(event) => onEditForm({ ...editForm, name: event.target.value })}
            required
            className={inputClass}
            aria-label="Item name"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              value={editForm.quantity}
              onChange={(event) => onEditForm({ ...editForm, quantity: event.target.value })}
              placeholder="Qty"
              className={inputClass}
              aria-label="Quantity"
            />
            <input
              value={editForm.store}
              onChange={(event) => onEditForm({ ...editForm, store: event.target.value })}
              placeholder="Store"
              className={inputClass}
              aria-label="Store"
            />
          </div>
          {categoriesReady && (
            <CategorySelect
              value={editForm.category}
              onChange={(category) => onEditForm({ ...editForm, category })}
              label="Aisle"
            />
          )}
          <div className="flex items-center gap-1">
            <button type="submit" className="px-3 py-2 text-[13px] font-semibold text-white bg-[#007AFF] rounded-xl">Save</button>
            <button type="button" onClick={onCancelEdit} className="px-3 py-2 text-[13px] font-medium text-[#6C6C70] rounded-xl hover:bg-[#F2F2F7]">Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex-1 min-w-0 flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex-1 min-w-0">
            <p className={`text-[14px] font-medium text-[#1C1C1E] break-words ${item.checked ? 'line-through' : ''}`}>
              {item.name}
              {item.quantity && <span className="text-[#6C6C70] font-normal"> · {item.quantity}</span>}
            </p>
            {detail && (
              <p className="text-[12px] text-[#AEAEB2] mt-0.5">{detail}</p>
            )}
          </div>
          {categoriesReady && (
            <CategorySelect
              value={item.category}
              onChange={onCategory}
              label={`Aisle for ${item.name}`}
              className="sm:w-48 sm:shrink-0"
            />
          )}
        </div>
      )}

      {!editing && (
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onStartEdit}
            aria-label={`Edit ${item.name}`}
            className="text-[#C7C7CC] hover:text-[#007AFF] hover:bg-[#EBF5FF] p-1.5 rounded-lg transition-all"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="w-3.5 h-3.5">
              <path d="M11.25 4.167 15.833 8.75M3.333 16.667l.834-3.334L13.333 4.167a1.768 1.768 0 0 1 2.5 2.5L6.667 15.833l-3.334.834Z" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            type="button"
            onClick={onDelete}
            aria-label={`Delete ${item.name}`}
            className="text-[#C7C7CC] hover:text-[#FF3B30] hover:bg-[#FFF0EF] p-1.5 rounded-lg transition-all"
          >
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.75" className="w-3.5 h-3.5">
              <path d="M5 15L15 5M5 5l10 10" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      )}
    </div>
  )
}
