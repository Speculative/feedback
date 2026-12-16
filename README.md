# Site Feedback

Site Feedback lets people leave comments directly in a React app. They can
comment on a whole page, a specific element, or a passage of text, then return
to the feedback pane to read replies, respond, or close a thread. Apps can also
show comments about their own objects, such as a chart series, in the same
inbox.

The React package provides the feedback pane. You can connect it to your own
backend or use the companion Python package, which provides a FastAPI router
and stores feedback in SQLite.

## Add the source to your app

From your app's repository root, add Site Feedback as a Git submodule. Set
`SITE_FEEDBACK_REPO_URL` to the URL of your hosted copy of this repository.

```sh
git submodule add "$SITE_FEEDBACK_REPO_URL" vendor/site-feedback
```

Commit `.gitmodules` and `vendor/site-feedback` in your app to pin the
revision. After cloning the app, run `git submodule update --init` to check
out that revision. If an app needs to edit the pane or backend directly, you
can copy the relevant source into the app and maintain it there.

## Add the pane

1. Build an npm tarball from the submodule, then install it from your React
   app's directory. The commands below assume that directory is the repository
   root. Use React 19 and a bundler that handles CSS imports. The pane needs
   browser APIs, so mount it on the client.

   ```sh
   npm --prefix vendor/site-feedback/web ci
   npm pack ./vendor/site-feedback/web --pack-destination .
   npm install ./site-feedback-0.1.0.tgz
   ```

   Commit your app's `package.json` and lockfile. On a fresh checkout, rebuild
   the tarball at the same path before running `npm ci` in your app.

2. Mount it once in the shared app shell, outside the part that is replaced on
   navigation. The pane imports its stylesheet automatically.

   ```tsx
   import { SiteFeedback } from 'site-feedback'

   export function App() {
     return <>
       <main>
         <h1>Reports</h1>
         <p id="report-summary">The report is ready.</p>
         <button id="refresh-report" type="button">Refresh</button>
       </main>
       <SiteFeedback />
     </>
   }
   ```

3. Give commentable elements stable, unique HTML IDs. The pane uses the current
   URL path, query, and fragment as the page address. It looks for a visible
   heading or falls back to the document title. Use `data-feedback-page-title`
   on a heading or pass `preferredHeadingSelector`, `pageHeadingSelector`, and
   `pageMarkerSelector` to match your layout.
4. If the app changes routes without loading a new document, pass
   `subscribeToRoute`. Adapt your router so it calls the listener after
   navigation, including programmatic navigation, and returns an unsubscribe
   function. Keep that subscription function stable across renders.

## Connect a backend

The default client uses the same-origin endpoint `/api/site-feedback`. For the
same protocol at another path, pass a client created with
`createFeedbackClient({ endpoint, mapThread })` from `site-feedback`.
Use `mapThread: (thread: Thread) => thread` when the server already returns the
expected shape. For a different protocol or request setup, implement the four
methods of `FeedbackClient` and pass it as the `client` prop.

| Operation | Default request | Payload or response |
| --- | --- | --- |
| List | `GET /api/site-feedback` | Returns an array of `Thread` records |
| Create | `POST /api/site-feedback` | Sends a `Submission` with a client-generated ID, page, title, element or null, and text |
| Update | `PATCH /api/site-feedback/{id}` | Sends `status` or `read_through`, the last read reply ID |
| Reply | `POST /api/site-feedback/{id}/replies` | Sends `{ "text": "..." }` |

Return JSON on success for every request when using the default HTTP client.
Keep thread IDs stable and reply IDs increasing so the unread indicator works.
Use the client-generated ID to handle retries without creating duplicates.
The request and thread types are defined in [client.ts](web/src/client.ts).

### Use the optional Python backend

The Python package requires Python 3.12 or later. From your Python app's
directory, add the submodule as a local dependency. The command below assumes
the app is at the repository root.

```sh
uv add --no-workspace ./vendor/site-feedback
```

Mount the router in your FastAPI app. The example below goes in `main.py`.

```python
from pathlib import Path

from fastapi import FastAPI
from site_feedback import FeedbackStore, create_router, sqlite_connection

app = FastAPI()
database_path = Path("data/feedback.sqlite3")
store = FeedbackStore(lambda: sqlite_connection(database_path))
app.include_router(create_router(store))
```

The app chooses the SQLite path. In this example, the file is
`data/feedback.sqlite3` relative to the directory where the server starts.
For a deployment, set the path to a file on writable, persistent storage.

Serve or proxy `/api/site-feedback` on the web app's origin. The supplied
store uses one shared inbox with shared read and close state. Require
authentication and restrict access to the intended group before mounting the
router in a deployed app.
The router returns recently closed threads for two days after their last
activity. Older records remain in SQLite. Implement the client contract with your
own backend if you need private inboxes or per-user state.

## Add feedback about app-specific objects

Use your app's existing feedback controls if it already has them. Otherwise,
add a comment action where users interact with the object. The app captures and
saves those comments, records the object ID, and draws any markers for them.
The pane handles browsing and replying once the app exposes the threads.

1. Include app-specific threads alongside page threads in the client's
   `list()` response. Give them stable, unique IDs such as `report:12`, set
   `element: null`, and set `target` to identify the object.

   ```tsx
   import type { Thread } from 'site-feedback'

   export const revenueThread: Thread = {
     id: 'report:12',
     page: '/reports',
     title: 'Reports',
     element: null,
     text: 'Please check this total.',
     created: '2026-12-16T00:00:00Z',
     status: 'open',
     read_through: 0,
     replies: [],
     target: {
       label: 'Report section',
       name: 'Revenue',
       detail: 'Quarterly total',
       href: '/reports#revenue',
     },
   }
   ```

   `detail` and `href` are optional. Use a same-origin link that restores the
   right object when opened. When you omit it, the pane links to `page`.
2. Route `update` and `reply` to the store that owns each ID and include the
   saved changes in the next inbox response. Keep `create` for the pane's
   page, element, and text submissions. With the Python router, you can pass
   `list_threads` to serve a combined list, then add routes for app threads
   and set `threadPath` in `createFeedbackClient` to select the correct route.
   For example, return `/reports/12` for `report:12` and
   `'/' + encodeURIComponent(id)` for ordinary page IDs. The client appends
   `/replies` for replies.
3. Open the shared inbox from app controls by passing `subscribeToThread`
   and forwarding the same ID the client lists. For example, add these
   functions in a shared module and import them in the app shell and marker.

   ```tsx
   const threadEvents = new EventTarget()

   export function openFeedbackThread(id: string) {
     threadEvents.dispatchEvent(new CustomEvent('open', { detail: id }))
   }

   export function subscribeToThread(open: (id: string) => void) {
     const onOpen = (event: Event) => open((event as CustomEvent<string>).detail)
     threadEvents.addEventListener('open', onOpen)
     return () => threadEvents.removeEventListener('open', onOpen)
   }
   ```

   Mount `<SiteFeedback client={client} subscribeToThread={subscribeToThread} />`
   with your app's client. Call `openFeedbackThread(thread.id)` when a user
   clicks a marker or when a newly created app thread is available in the inbox.

## Verify the integration

- In a desktop browser, submit a page comment, an element comment, and a
  selected-text comment. Reload and confirm that the threads and markers are
  still available.
- Open an app-specific thread from its own control. Confirm the inbox opens
  that thread and the link returns to the right object. Reply, close the thread,
  and reload to confirm those changes persisted.
- Add an agent reply to an open thread. Check that the launcher shows it as
  unread and clears the indicator when you read it. If the app uses client-side
  routing, navigate with the composer open and check the whole-page target.

## Give an agent access to the feedback queue

The optional [Site Feedback queue skill](skills/site-feedback-queue/SKILL.md)
helps an agent check open threads, investigate reports, and reply in the app.
To add it to a Codex project, run these commands from the app's repository
root after initializing the submodule.

```sh
mkdir -p .agents/skills
cp -R vendor/site-feedback/skills/site-feedback-queue .agents/skills/
```

In your app's `AGENTS.md`, name the feedback environment and the commands to
list threads, post agent replies, and close threads. With the Python backend,
include the module that exports the configured `FeedbackStore`, the server's
working directory, and the SQLite file path or the setting that supplies it.
Use the [Python store examples](skills/site-feedback-queue/references/python-store.md)
to run those operations from the app's server environment. If the app combines
threads from multiple stores, list them together and route replies and status
updates to the store that owns each thread ID.

For example, ask `$site-feedback-queue What feedback needs attention?` for a
review, or ask it to fix a specific thread, verify the change, and reply in
the app.

## Develop and build

Run the existing React and Python tests and build both packages from the
repository root.

```sh
npm --prefix web ci
npm --prefix web test
npm pack ./web --pack-destination .
uv sync --locked
uv run pytest
uv build
```

See [RELEASING.md](RELEASING.md) for checks to run before updating an app's
submodule pin.
