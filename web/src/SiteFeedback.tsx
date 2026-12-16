import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { feedbackId } from './feedbackId.js'
import { createFeedbackClient, type FeedbackClient, type PageContext, type Thread } from './client.js'
import { createFeedbackDraftStorage } from './draftStorage.js'
import { PageFeedbackMarkers, type PageFeedbackTarget } from './PageFeedbackMarkers.js'
import { visiblePageHeading } from './pageHeading.js'

type ElementTarget = PageFeedbackTarget
type ThreadFilter = 'open' | 'closed'
type ComposeDraft = { text: string; context: PageContext; element: ElementTarget | null; id: string | null }
type InboxView = { mode: 'compose' | 'inbox' | null; filter: ThreadFilter; selected: string | null }

export type SiteFeedbackProps = {
  client?: FeedbackClient
  draftStorage?: ReturnType<typeof createFeedbackDraftStorage>
  subscribeToRoute?: (listener: () => void) => () => void
  subscribeToThread?: (listener: (id: string) => void) => () => void
  preferredHeadingSelector?: string
  pageHeadingSelector?: string
  pageMarkerSelector?: string
  excludeElementSelector?: string
  pickerInstructions?: string
  formatTitle?: (title: string, page: string) => string
  formatText?: (text: string) => string
  formatTime?: (time: string) => string
  agentLabel?: string
}

const defaultClient = createFeedbackClient({ mapThread: (thread: Thread) => thread })
const defaultDraftStorage = createFeedbackDraftStorage('site-feedback:')
const defaultTitle = (title: string, page: string) => title.trim() || page
const identity = (text: string) => text
const localTime = (time: string) => new Date(time).toLocaleString()
const defaultHeadingSelector = 'main h1, main h2, article > h1, article > h2'

function elementTarget(target: Element, quote?: string): ElementTarget {
  const element = quote ? target : target.closest('button, a, input, select, textarea, summary, [role="button"], label')
    ?? target.closest('svg') ?? target
  const path: string[] = []
  for (let part: Element | null = element; part && part !== document.body; part = part.parentElement) {
    if (part.id && document.querySelectorAll('#' + CSS.escape(part.id)).length === 1) {
      path.unshift('#' + CSS.escape(part.id))
      break
    }
    const tag = CSS.escape(part.localName)
    const siblings = Array.from(part.parentElement?.children ?? []).filter(sibling => sibling.localName === part?.localName)
    path.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${siblings.indexOf(part) + 1})` : tag)
  }
  const name = quote || element.getAttribute('aria-label') || element.getAttribute('title')
    || element.textContent || element.localName
  return {
    name: name.trim().replace(/\s+/g, ' ').slice(0, 240) || element.localName,
    selector: path.join(' > ').slice(-2000) || 'body',
    ...(quote && { quote }),
  }
}

function selectedTextTarget() {
  const selection = window.getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  if (!element || element.closest('#site-feedback-root, .site-feedback-panel, input, textarea')) return null
  const quote = selection.toString().trim().slice(0, 20000)
  if (!quote) return null
  const anchor = Array.from(range.getClientRects()).findLast(rect =>
    rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight &&
    rect.right > 0 && rect.left < window.innerWidth)
  if (!anchor) return null
  return {
    target: elementTarget(element, quote),
    left: Math.max(8, Math.min(window.innerWidth - 40, anchor.right + 6)),
    top: anchor.top >= 40 ? anchor.top - 36 : Math.min(window.innerHeight - 40, anchor.bottom + 4),
  }
}

function isUnread(thread: Thread) {
  return thread.status !== 'archived' &&
    thread.replies.some(reply => reply.actor === 'agent' && reply.id > thread.read_through)
}

function pageLink(thread: Thread) {
  try {
    const url = new URL(thread.target?.href ?? thread.page, location.origin)
    if (url.origin === location.origin) return url.href
  } catch {
    // The thread stays readable when its target link is unavailable.
  }
}

function FeedbackIcon() {
  return <svg className="site-feedback-icon" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M5 3h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"
      fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    <g fill="currentColor">
      <circle cx="8" cy="10" r="1" />
      <circle cx="12" cy="10" r="1" />
      <circle cx="16" cy="10" r="1" />
    </g>
  </svg>
}

export function SiteFeedback({
  client = defaultClient,
  draftStorage = defaultDraftStorage,
  subscribeToRoute,
  subscribeToThread,
  preferredHeadingSelector = '[data-feedback-page-title]',
  pageHeadingSelector = defaultHeadingSelector,
  pageMarkerSelector = pageHeadingSelector,
  excludeElementSelector,
  pickerInstructions = 'Select a page element.',
  formatTitle = defaultTitle,
  formatText = identity,
  formatTime = localTime,
  agentLabel = 'Agent',
}: SiteFeedbackProps) {
  const { read: readFeedbackDraft, write: writeFeedbackDraft } = draftStorage

  const pageContext = useCallback((): PageContext => {
    const page = location.pathname + location.search + location.hash
    const heading = visiblePageHeading(preferredHeadingSelector) ?? visiblePageHeading(pageHeadingSelector)
    const title = heading?.dataset.feedbackPageTitle || heading?.textContent || document.title
    return { page, title: formatTitle(title, page).slice(0, 500) }
  }, [preferredHeadingSelector, pageHeadingSelector, formatTitle])

  const [restored] = useState(() => readFeedbackDraft<ComposeDraft | null>('site:compose', null))
  const [initialView] = useState(() => {
    const saved = readFeedbackDraft<InboxView | null>('site:view', null)
    if (saved) return saved
    const selected = readFeedbackDraft<string | null>('site:reply', null)
    return { mode: restored ? 'compose' : selected ? 'inbox' : null, filter: 'open', selected } as const
  })
  const [mode, setMode] = useState<'compose' | 'inbox' | 'pick' | null>(
    initialView.mode,
  )
  const [context, setContext] = useState(restored?.context ?? pageContext)
  const [element, setElement] = useState<ElementTarget | null>(restored?.element ?? null)
  const [draft, setDraft] = useState(restored?.text ?? '')
  const [textTarget, setTextTarget] = useState<ReturnType<typeof selectedTextTarget>>(null)
  const [replyDraft, setReplyDraft] = useState(() =>
    initialView.selected ? readFeedbackDraft('site:reply:' + initialView.selected, '') : '',
  )
  const [threads, setThreads] = useState<Thread[]>([])
  const [loaded, setLoaded] = useState(false)
  const [filter, setFilter] = useState<ThreadFilter>(initialView.filter)
  const [selected, setSelected] = useState<string | null>(initialView.selected)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const launcher = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const draftId = useRef<string | null>(restored?.id ?? null)
  const requestVersion = useRef(0)
  const thread = threads.find(entry => entry.id === selected)
  const unread = threads.filter(isUnread).length
  const pageThreads = useMemo(() => threads.filter(entry => !entry.target), [threads])
  const visibleThreads = threads.filter(entry => (entry.status === 'open') === (filter === 'open'))
  const unreadIn = (view: ThreadFilter) =>
    threads.filter(entry => (entry.status === 'open') === (view === 'open') && isUnread(entry)).length

  useEffect(() => {
    writeFeedbackDraft<InboxView>('site:view', { mode: mode === 'pick' ? 'compose' : mode, filter, selected })
  }, [mode, filter, selected, writeFeedbackDraft])

  useEffect(() => {
    if (mode !== 'compose' || element || busy) return
    function followPage() {
      const next = pageContext()
      if (next.page === context.page && next.title === context.title) return
      if (next.page !== context.page) draftId.current = null
      setContext(next)
      writeFeedbackDraft<ComposeDraft | null>('site:compose', draft
        ? { text: draft, context: next, element: null, id: draftId.current } : null)
    }

    // The heading can change after the URL, when a lazy page mounts.
    const observer = new MutationObserver(followPage)
    observer.observe(document.getElementById('root') ?? document.body, {
      subtree: true, childList: true, characterData: true, attributes: true,
      attributeFilter: ['hidden', 'inert', 'aria-current', 'data-feedback-page-title'],
    })
    const unsubscribe = subscribeToRoute?.(followPage)
    if (!subscribeToRoute) window.addEventListener('popstate', followPage)
    window.addEventListener('hashchange', followPage)
    followPage()
    return () => {
      observer.disconnect()
      unsubscribe?.()
      window.removeEventListener('popstate', followPage)
      window.removeEventListener('hashchange', followPage)
    }
  }, [mode, element, busy, context, draft, subscribeToRoute, pageContext, writeFeedbackDraft])

  const refresh = useCallback(async () => {
    const version = ++requestVersion.current
    const records = await client.list()
    if (version === requestVersion.current) {
      setThreads(records)
      setLoaded(true)
    }
    return records
  }, [client])

  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => {})
    }
    poll()
    const timer = window.setInterval(poll, 15000)
    window.addEventListener('focus', poll)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', poll)
    }
  }, [refresh])

  useLayoutEffect(() => {
    const editor = panel.current
    const viewport = window.visualViewport
    if (!editor || !viewport) return
    const fitPanel = () => {
      const hiddenBottom = Math.max(0, window.innerHeight - viewport.offsetTop - viewport.height)
      editor.style.setProperty('--feedback-panel-height', `${viewport.height}px`)
      editor.style.setProperty('--feedback-keyboard-inset', `${hiddenBottom}px`)
      editor.dataset.keyboardOpen = hiddenBottom > 50 ? 'true' : 'false'
    }
    fitPanel()
    viewport.addEventListener('resize', fitPanel)
    viewport.addEventListener('scroll', fitPanel)
    window.addEventListener('resize', fitPanel)
    return () => {
      viewport.removeEventListener('resize', fitPanel)
      viewport.removeEventListener('scroll', fitPanel)
      window.removeEventListener('resize', fitPanel)
    }
  }, [mode])

  useEffect(() => {
    if (mode) panel.current?.focus({ preventScroll: true })
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !mode) return
      event.preventDefault()
      event.stopPropagation()
      setMode(mode === 'pick' ? 'compose' : null)
      if (mode !== 'pick') launcher.current?.focus()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [mode])

  const saveComposeDraft = useCallback((text: string, page = context, target = element) => {
    writeFeedbackDraft('site:compose', text ? { text, context: page, element: target, id: draftId.current } : null)
  }, [context, element, writeFeedbackDraft])

  useEffect(() => {
    if (mode !== 'pick') return
    let hovered: Element | undefined
    function clearHighlight() {
      hovered?.removeAttribute('data-site-feedback-highlight')
      hovered = undefined
    }
    function candidate(event: Event) {
      const target = event.target
      return target instanceof Element && !target.closest('#site-feedback-root') &&
        !(excludeElementSelector && target.closest(excludeElementSelector))
        ? target : undefined
    }
    function highlight(event: PointerEvent) {
      clearHighlight()
      hovered = candidate(event)
      hovered?.setAttribute('data-site-feedback-highlight', '')
    }
    function select(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest('#site-feedback-root')) return
      event.preventDefault()
      event.stopImmediatePropagation()
      const target = candidate(event)
      if (!target) return
      const next = elementTarget(target)
      const nextContext = pageContext()
      setElement(next)
      setContext(nextContext)
      saveComposeDraft(draft, nextContext, next)
      setMode('compose')
    }
    document.addEventListener('pointerover', highlight, true)
    document.addEventListener('click', select, true)
    return () => {
      clearHighlight()
      document.removeEventListener('pointerover', highlight, true)
      document.removeEventListener('click', select, true)
    }
  }, [mode, draft, excludeElementSelector, pageContext, saveComposeDraft])

  useEffect(() => {
    if (mode === 'pick') return
    const update = () => setTextTarget(selectedTextTarget())
    const dismiss = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTextTarget(null)
    }
    document.addEventListener('selectionchange', update)
    window.addEventListener('scroll', update, true)
    window.addEventListener('resize', update)
    window.addEventListener('keydown', dismiss, true)
    return () => {
      document.removeEventListener('selectionchange', update)
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('resize', update)
      window.removeEventListener('keydown', dismiss, true)
    }
  }, [mode])

  function commentOnText(target: ElementTarget) {
    if (busy) return
    const nextContext = pageContext()
    draftId.current = null
    setContext(nextContext)
    setElement(target)
    saveComposeDraft(draft, nextContext, target)
    setError('')
    setTextTarget(null)
    window.getSelection()?.removeAllRanges()
    setMode('compose')
    panel.current?.focus({ preventScroll: true })
  }

  function compose() {
    if (!draft.trim() && !element) setContext(pageContext())
    setError('')
    setMode('compose')
  }

  function inbox() {
    setSelected(null)
    setMode('inbox')
    setError('')
    void refresh().catch((failure: Error) => setError(failure.message))
  }

  async function act(operation: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await operation()
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Feedback could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !draft.trim()) return
    const submissionContext = element ? context : pageContext()
    if (submissionContext.page !== context.page) draftId.current = null
    draftId.current ??= feedbackId()
    saveComposeDraft(draft, submissionContext)
    const id = draftId.current
    void act(async () => {
      await client.create({ id, ...submissionContext, element, text: draft.trim() })
      draftId.current = null
      setDraft('')
      writeFeedbackDraft('site:compose', null)
      setElement(null)
      setSelected(id)
      setReplyDraft('')
      setFilter('open')
      setMode('inbox')
      await refresh()
    })
  }

  function openThread(entry: Thread) {
    setSelected(entry.id)
    setReplyDraft(readFeedbackDraft('site:reply:' + entry.id, ''))
    const lastReply = entry.replies.at(-1)
    if (!lastReply || !isUnread(entry)) return
    void act(async () => {
      await client.update(entry.id, { read_through: lastReply.id })
      await refresh()
    })
  }

  useEffect(() => {
    let latest = 0
    function openExternalThread(id: string) {
      const requested = ++latest
      setMode('inbox')
      panel.current?.focus({ preventScroll: true })
      setSelected(id)
      setReplyDraft(readFeedbackDraft('site:reply:' + id, ''))
      setError('')
      void refresh().then(records => {
        if (requested !== latest) return
        const entry = records.find(record => record.id === id)
        if (!entry) {
          setSelected(previous => previous === id ? null : previous)
          setError('This comment could not be found in the inbox.')
          return
        }
        setFilter(entry.status === 'open' ? 'open' : 'closed')
      }).catch((failure: Error) => {
        if (requested === latest) setError(failure.message)
      })
    }
    const unsubscribe = subscribeToThread?.(openExternalThread)
    return () => {
      latest++
      unsubscribe?.()
    }
  }, [subscribeToThread, refresh, readFeedbackDraft])

  function closeThread() {
    if (!thread) return
    void act(async () => {
      await client.update(thread.id, { status: 'closed' })
      setSelected(null)
      await refresh()
    })
  }

  function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!thread || busy || !replyDraft.trim()) return
    void act(async () => {
      await client.reply(thread.id, replyDraft.trim())
      setFilter('open')
      setReplyDraft('')
      writeFeedbackDraft('site:reply:' + thread.id, null)
      await refresh()
    })
  }

  function close() {
    setMode(null)
    launcher.current?.focus()
  }

  function togglePanel() {
    if (mode === 'pick') setMode('compose')
    else if (mode) close()
    else if (unread) {
      setFilter(unreadIn('open') ? 'open' : 'closed')
      inbox()
    } else compose()
  }

  const contextTitle = formatTitle(context.title, context.page)

  return <div id="site-feedback-root">
    {mode !== 'pick' && <PageFeedbackMarkers threads={pageThreads} headingSelector={pageMarkerSelector} subscribeToRoute={subscribeToRoute} open={entry => {
      setMode('inbox')
      setFilter(entry.status === 'open' ? 'open' : 'closed')
      setError('')
      openThread(entry)
    }} />}
    {textTarget && mode !== 'pick' && <button type="button" className="site-feedback-selection"
      style={{ left: textTarget.left, top: textTarget.top }} title="Comment on selected text"
      aria-label="Comment on selected text" disabled={busy}
      onPointerDown={event => event.preventDefault()} onClick={() => commentOnText(textTarget.target)}>
      <FeedbackIcon />
    </button>}
    {mode && <section ref={panel} tabIndex={-1} className="site-feedback-panel" aria-label="Site feedback" id="site-feedback-panel">
      {mode === 'pick' ? <div className="site-feedback-picker">
        <p role="status">{pickerInstructions}</p>
        <button type="button" onClick={compose}>Cancel selection</button>
      </div> : <>
        <header className="site-feedback-header">
          <h2>Site feedback</h2>
          <button type="button" aria-label="Close site feedback" onClick={close}>×</button>
        </header>
        <nav aria-label="Site feedback views">
          <button type="button" aria-pressed={mode === 'compose'} onClick={compose}>Give feedback</button>
          <button type="button" aria-pressed={mode === 'inbox'} onClick={inbox}>Inbox{unread > 0 && ` (${unread} unread)`}</button>
        </nav>
        {error && <p role="alert">{error}</p>}
        {mode === 'compose' ? <form aria-busy={busy} onSubmit={send}>
          <div className="site-feedback-target">
            <p>{element?.quote ? <>Selected text on {contextTitle}</> : element ? <><strong>{element.name}</strong> on {contextTitle}</> : <>Whole page — {contextTitle}</>}</p>
            {!element && contextTitle !== context.page && <p className="site-feedback-page-address">{context.page}</p>}
            {element?.quote && <blockquote className="site-feedback-quote">{element.quote}</blockquote>}
            <button type="button" onClick={() => { setTextTarget(null); setMode('pick') }}>{element ? 'Change element' : 'Select element'}</button>
            {element && <button type="button" onClick={() => {
              const next = pageContext()
              draftId.current = null
              setElement(null)
              setContext(next)
              saveComposeDraft(draft, next, null)
            }}>Use whole page</button>}
          </div>
          <label>Feedback<textarea data-feedback-draft required disabled={busy} maxLength={20000} value={draft} onChange={event => {
            const value = event.target.value
            if (value !== draft) draftId.current = null
            setDraft(value)
            saveComposeDraft(value)
          }} /></label>
          <button className="site-feedback-primary" disabled={busy || !draft.trim()}>Send feedback</button>
        </form> : thread ? <div className="site-feedback-thread">
          <h3><a href={pageLink(thread)}>{formatText(formatTitle(thread.title, thread.page))}</a></h3>
          <small>{thread.status === 'open' ? 'Open' : thread.status === 'closed' ? 'Closed' : 'Archived'}</small>
          {thread.element?.quote ? <blockquote className="site-feedback-quote">{thread.element.quote}</blockquote> : thread.element && <p>Element — {formatText(thread.element.name)}</p>}
          {thread.target && <p>{thread.target.label} — {formatText(thread.target.name)}</p>}
          {thread.target?.detail && <p>{thread.target.detail}</p>}
          <div className="site-feedback-message"><strong>You</strong> <time dateTime={thread.created}>{formatTime(thread.created)}</time><p>{thread.text}</p></div>
          {thread.replies.map(reply => <div className="site-feedback-message" key={reply.id}>
            <strong>{reply.actor === 'agent' ? agentLabel : 'You'}</strong> <time dateTime={reply.created}>{formatTime(reply.created)}</time><p>{reply.text}</p>
          </div>)}
          {isUnread(thread) && <button type="button" disabled={busy} onClick={() => openThread(thread)}>Mark replies as read</button>}
          <form aria-busy={busy} onSubmit={sendReply}>
            <label>Reply<textarea data-feedback-draft required disabled={busy} maxLength={20000} value={replyDraft} onChange={event => {
              const value = event.target.value
              setReplyDraft(value)
              writeFeedbackDraft('site:reply:' + thread.id, value || null)
            }} /></label>
            <div className="site-feedback-actions">
              <button className="site-feedback-primary" disabled={busy || !replyDraft.trim()}>Send reply</button>
              {thread.status === 'open' &&
                <button type="button" disabled={busy} onClick={closeThread}>Close thread</button>}
            </div>
          </form>
        </div> : <>
          <label className="site-feedback-filter">Threads
            <select value={filter} onChange={event => setFilter(event.target.value as ThreadFilter)}>
              <option value="open">Open{unreadIn('open') > 0 && ` (${unreadIn('open')} unread)`}</option>
              <option value="closed">Closed{unreadIn('closed') > 0 && ` (${unreadIn('closed')} unread)`}</option>
            </select>
          </label>
          {!loaded ? <p>{error ? 'Feedback is unavailable.' : 'Loading feedback…'}</p>
            : visibleThreads.length > 0
              ? <ul className="site-feedback-list">{visibleThreads.map(entry =>
                <li key={entry.id}><button type="button" disabled={busy} onClick={() => openThread(entry)}>
                  <strong>{formatText(entry.target?.name || entry.element?.name || formatTitle(entry.title, entry.page))}</strong>
                  <span>{entry.text}</span>
                  {isUnread(entry) && <small>New reply</small>}
                </button></li>,
              )}</ul>
              : <p>No {filter} threads.</p>}
        </>}
      </>}
    </section>}
    <button ref={launcher} type="button" className="site-feedback-launcher"
      aria-label={unread ? `Site feedback, ${unread} unread threads` : 'Site feedback'} aria-expanded={mode !== null}
      aria-controls={mode ? 'site-feedback-panel' : undefined} title="Site feedback"
      onClick={togglePanel}>
      <FeedbackIcon />
      {unread > 0 && <span className="site-feedback-badge" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
    </button>
  </div>
}
