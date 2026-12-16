// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { SiteFeedback } from './SiteFeedback.js'
import type { Thread } from './client.js'

let host: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CSS', { escape: (value: string) => value })
  sessionStorage.clear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  window.getSelection()?.removeAllRanges()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})

async function click(selector: string) {
  await act(async () => host.querySelector<HTMLButtonElement>(selector)!.click())
}

async function send(text: string) {
  const editor = host.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, text)
    editor.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await click('.site-feedback-primary')
}

test('a plain page can submit feedback about the page, an element, or selected text', async () => {
  const create = vi.fn(async () => {})
  const client = { list: async () => [], create, update: async () => {}, reply: async () => {} }
  await act(async () => root.render(<>
    <main>
      <h1>Reports</h1>
      <button id="refresh" type="button">Refresh</button>
      <p id="report-summary">The report is ready.</p>
    </main>
    <SiteFeedback client={client} />
  </>))
  await click('.site-feedback-launcher')
  await send('Page comment')
  await click('nav button:first-child')
  await click('.site-feedback-target button')
  await click('#refresh')
  await send('Element comment')

  const range = document.createRange()
  const text = host.querySelector('#report-summary')!.firstChild!
  range.setStart(text, 4)
  range.setEnd(text, 10)
  const rect = new DOMRect(100, 100, 60, 15)
  range.getClientRects = () => Object.assign([rect], { item: (index: number) => index === 0 ? rect : null })
  await act(async () => {
    window.getSelection()!.removeAllRanges()
    window.getSelection()!.addRange(range)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await click('.site-feedback-selection')
  await send('Text comment')

  expect(create.mock.calls).toEqual([
    [expect.objectContaining({ title: 'Reports', element: null, text: 'Page comment' })],
    [expect.objectContaining({ element: { selector: '#refresh', name: 'Refresh' }, text: 'Element comment' })],
    [expect.objectContaining({
      element: { selector: '#report-summary', name: 'report', quote: 'report' }, text: 'Text comment',
    })],
  ])
})

test('a host can open and update a custom thread without a page marker', async () => {
  const thread: Thread = {
    id: 'report:12', page: '/', title: 'Reports', text: 'Please check this total.',
    element: null, status: 'open', created: '2026-12-16T00:00:00Z', read_through: 0, replies: [],
    target: { name: 'Revenue', label: 'Report section', detail: 'Quarterly total', href: '/reports#revenue' },
  }
  const update = vi.fn(async () => { thread.status = 'closed' })
  const client = { list: async () => [thread], create: async () => {}, update, reply: async () => {} }
  await act(async () => root.render(<>
    <button id="open-revenue" type="button">Open revenue feedback</button>
    <SiteFeedback client={client} subscribeToThread={open => {
      const button = host.querySelector('#open-revenue')!
      const onClick = () => open(thread.id)
      button.addEventListener('click', onClick)
      return () => button.removeEventListener('click', onClick)
    }} />
  </>))
  await click('#open-revenue')
  expect(host.querySelector('.site-feedback-thread')?.textContent).toContain('Report section — Revenue')
  expect(host.querySelector('.site-feedback-thread')?.textContent).toContain('Quarterly total')
  expect(host.querySelector<HTMLAnchorElement>('.site-feedback-thread a')?.hash).toBe('#revenue')
  expect(host.querySelector('.site-page-feedback-pin')).toBeNull()
  await click('.site-feedback-actions button:last-child')
  expect(update).toHaveBeenCalledWith('report:12', { status: 'closed' })
})
