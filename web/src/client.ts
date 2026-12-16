import type { PageFeedbackTarget } from './PageFeedbackMarkers.js'

type Status = 'open' | 'closed' | 'archived'
export type PageContext = { page: string; title: string }
export type Submission = PageContext & { id: string; element: PageFeedbackTarget | null; text: string }
export type Thread = Submission & {
  status: Status
  created: string
  read_through: number
  replies: { id: number; actor: 'user' | 'agent'; text: string; created: string }[]
  /** App targets provide their own markers and can link back to the selected object. */
  target?: { name: string; label: string; detail?: string; href?: string }
}
type ThreadUpdate = { status?: Status; read_through?: number }

export type FeedbackClient = {
  list: () => Promise<Thread[]>
  create: (submission: Submission) => Promise<unknown>
  update: (id: string, update: ThreadUpdate) => Promise<unknown>
  reply: (id: string, text: string) => Promise<unknown>
}

type ClientOptions<Record> = {
  endpoint?: string
  listPath?: string
  mapThread: (record: Record) => Thread
  threadPath?: (id: string) => string
}

export function createFeedbackClient<Record = Thread>({
  endpoint = '/api/site-feedback',
  listPath = '',
  mapThread,
  threadPath = id => '/' + encodeURIComponent(id),
}: ClientOptions<Record>): FeedbackClient {
  async function request<T>(path: string, method = 'GET', body?: object): Promise<T> {
    const response = await fetch(endpoint + path, {
      method,
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    if (!response.ok) throw new Error('Could not reach or update the feedback inbox. Please retry.')
    return response.json()
  }

  return {
    list: async () => (await request<Record[]>(listPath)).map(mapThread),
    create: submission => request('', 'POST', submission),
    update: (id, update) => request(threadPath(id), 'PATCH', update),
    reply: (id, text) => request(threadPath(id) + '/replies', 'POST', { text }),
  }
}
