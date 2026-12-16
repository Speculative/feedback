import { useLayoutEffect, useState } from 'react'
import { visiblePageHeading } from './pageHeading.js'

export type PageFeedbackTarget = { name: string; selector: string; quote?: string | null }
export type PageFeedbackThread = {
  id: string
  page: string
  element: PageFeedbackTarget | null
  status: 'open' | 'closed' | 'archived'
}

type Point = { x: number; y: number }
type Geometry = { boxes: DOMRect[]; quote: boolean }
type Marker<T> = Geometry & { thread: T; pin: Point; anchor: Point }

function pageKey(address: string) {
  const url = new URL(address, location.origin)
  url.searchParams.sort()
  return url.pathname + url.search
}

function targetRange(element: Element, quote: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  const parts: { node: Text; start: number }[] = []
  let text = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    parts.push({ node: node as Text, start: text.length })
    text += node.textContent ?? ''
  }
  const exact = text.indexOf(quote)
  const words = quote.split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const matches = exact >= 0 ? undefined : text.matchAll(new RegExp(words.join('\\s*'), 'g'))
  const match = matches?.next().value
  const first = exact >= 0 ? exact : match?.index
  if (first === undefined || (matches ? !matches.next().done : text.indexOf(quote, first + 1) >= 0)) return
  const end = first + (match?.[0].length ?? quote.length)
  const startPart = parts.findLast(part => part.start <= first)
  const endPart = parts.findLast(part => part.start < end)
  if (!startPart || !endPart) return
  const range = document.createRange()
  range.setStart(startPart.node, first - startPart.start)
  range.setEnd(endPart.node, end - endPart.start)
  return range
}

function targetGeometry(target: PageFeedbackTarget | null, headingSelector: string): Geometry | undefined {
  if (!target) {
    const heading = visiblePageHeading(headingSelector)
    return { boxes: heading ? [heading.getBoundingClientRect()] : [], quote: false }
  }
  let element: Element | null
  try {
    element = document.querySelector(target.selector)
  } catch {
    return
  }
  if (!element || element.closest('[hidden], [inert], #site-feedback-root') || element.checkVisibility?.() === false) return
  if (target.quote) {
    const range = targetRange(element, target.quote)
    return range ? { boxes: Array.from(range.getClientRects()), quote: true } : undefined
  }
  return { boxes: [element.getBoundingClientRect()], quote: false }
}

const pinRadius = 7
const margin = 10
const markerLimit = 8
const control = 'a, button, input, select, textarea, summary, [role="button"], [contenteditable], iframe, .site-feedback-panel'

function overlapsPin(rect: DOMRect, pin: Point) {
  return pin.x + pinRadius > rect.left && pin.x - pinRadius < rect.right &&
    pin.y + pinRadius > rect.top && pin.y - pinRadius < rect.bottom
}

function textAtPin(pin: Point) {
  return [-pinRadius, 0, pinRadius].some(dx => [-pinRadius, 0, pinRadius].some(dy => {
    const x = pin.x + dx, y = pin.y + dy
    const caret = document.caretPositionFromPoint?.(x, y)
    const fallback = caret ? undefined : document.caretRangeFromPoint?.(x, y)
    const node = caret?.offsetNode ?? fallback?.startContainer
    const offset = caret?.offset ?? fallback?.startOffset
    if (!(node instanceof Text) || offset === undefined) return false
    const start = Math.max(0, offset - 1), end = Math.min(node.length, offset + 1)
    if (!node.data.slice(start, end).trim()) return false
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, end)
    return Array.from(range.getClientRects()).some(rect => overlapsPin(rect, pin))
  }))
}

function clipBox(box: DOMRect) {
  const left = Math.max(0, box.left), top = Math.max(0, box.top)
  return new DOMRect(left, top, Math.min(document.documentElement.clientWidth, box.right) - left,
    Math.min(window.innerHeight, box.bottom) - top)
}

function placeMarkers<T extends PageFeedbackThread>(threads: readonly T[], headingSelector: string): Marker<T>[] {
  const page = pageKey(location.href)
  const width = document.documentElement.clientWidth, height = window.innerHeight
  const markers: Marker<T>[] = []
  const matched = threads.filter(thread => pageKey(thread.page) === page)
    .sort((a, b) => Number(a.status !== 'open') - Number(b.status !== 'open'))
  if (!matched.length) return markers
  const protectedControls = Array.from(document.querySelectorAll(control))
    .filter(element => !element.closest('.site-page-feedback'))
    .map(element => clipBox(element.getBoundingClientRect()))
    .filter(box => box.width > 0 && box.height > 0)
  for (const thread of matched) {
    if (markers.length === markerLimit) break
    const geometry = targetGeometry(thread.element, headingSelector)
    if (!geometry) continue
    const boxes = geometry.boxes.map(clipBox).filter(box => box.width > 0 && box.height > 0)
    const box = boxes[0]
    if (!box && thread.element) continue
    const y = box ? Math.min(box.bottom, box.top + box.height / 2) : 18
    const baseY = Math.max(margin, Math.min(height - 62, y))
    const left = box?.left ?? margin, right = box?.right ?? margin * 2
    const sides = [
      { x: left - 11, anchorX: left }, { x: right + 11, anchorX: right },
      { x: margin, anchorX: left }, { x: width - margin, anchorX: right },
    ]
    const candidates = sides.flatMap(({ x, anchorX }) => [0, -18, 18, -36, 36]
      .map(dy => ({ pin: { x, y: baseY + dy }, anchor: { x: anchorX, y } })))
    const placement = candidates.find(({ pin }) =>
      pin.x >= margin && pin.x <= width - margin && pin.y >= margin && pin.y <= height - 62 &&
      !boxes.some(rect => overlapsPin(rect, pin)) &&
      !protectedControls.some(rect => overlapsPin(rect, pin)) &&
      markers.every(marker => Math.hypot(marker.pin.x - pin.x, marker.pin.y - pin.y) >= 18) &&
      !textAtPin(pin),
    )
    if (placement) markers.push({ thread, boxes: thread.element ? boxes : [], quote: geometry.quote, ...placement })
  }
  return markers
}

export function PageFeedbackMarkers<T extends PageFeedbackThread>({ threads, open, headingSelector, subscribeToRoute }: {
  threads: readonly T[]
  open: (thread: T) => void
  headingSelector: string
  subscribeToRoute?: (listener: () => void) => () => void
}) {
  const [markers, setMarkers] = useState<Marker<T>[]>([])
  const [active, setActive] = useState<string | null>(null)

  useLayoutEffect(() => {
    if (!threads.length) { setMarkers([]); return }
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => setMarkers(placeMarkers(threads, headingSelector)))
    }
    const root = document.getElementById('root') ?? document.body
    const observer = new MutationObserver(records => {
      if (records.some(record => !(record.target instanceof Element && record.target.closest('.site-page-feedback')))) update()
    })
    observer.observe(root, { childList: true, characterData: true, subtree: true, attributes: true,
      attributeFilter: ['hidden', 'inert', 'open', 'class', 'style'] })
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update)
    resize?.observe(root)
    const unsubscribe = subscribeToRoute?.(update)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    if (!subscribeToRoute) window.addEventListener('popstate', update)
    window.addEventListener('hashchange', update)
    update()
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      resize?.disconnect()
      unsubscribe?.()
      window.removeEventListener('popstate', update)
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
      window.removeEventListener('hashchange', update)
    }
  }, [threads, headingSelector, subscribeToRoute])

  if (!markers.length) return null
  const highlighted = markers.find(marker => marker.thread.id === active)
  return <div className="site-page-feedback" aria-label="Page feedback indicators">
    <svg aria-hidden="true">
      {markers.map(({ thread, pin, anchor }) => {
        const length = Math.hypot(anchor.x - pin.x, anchor.y - pin.y)
        const fraction = thread.id === active || length === 0 ? 1 : Math.min(1, 12 / length)
        return <line key={thread.id} data-active={thread.id === active || undefined}
          x1={pin.x} y1={pin.y} x2={pin.x + (anchor.x - pin.x) * fraction} y2={pin.y + (anchor.y - pin.y) * fraction} />
      })}
      {highlighted?.boxes.map((box, index) => highlighted.quote
        ? <line key={index} data-active x1={box.left} y1={box.bottom} x2={box.right} y2={box.bottom} />
        : <rect key={index} x={box.x} y={box.y} width={box.width} height={box.height} />)}
    </svg>
    {markers.map(({ thread, pin }) => <button key={thread.id} type="button"
      className="site-page-feedback-pin" data-closed={thread.status !== 'open' || undefined}
      data-active={thread.id === active || undefined} style={{ left: pin.x, top: pin.y }}
      aria-label={`${thread.status !== 'open' ? 'Closed feedback' : 'Feedback'} on ${thread.element?.name || 'this page'}`}
      onMouseEnter={() => setActive(thread.id)} onMouseLeave={() => setActive(null)}
      onFocus={() => setActive(thread.id)} onBlur={() => setActive(null)}
      onKeyDown={event => { if (event.key === 'Escape') setActive(null) }}
      onClick={() => { setActive(null); open(thread) }} />)}
  </div>
}
