# Site feedback for React

Site Feedback lets people comment on a whole page, a specific element, or
selected text directly in a React app. They can return to the feedback pane to
read replies, respond, or close a thread.

Follow the repository README to add Site Feedback as a Git submodule and
install the React package from a locally built tarball. Use React 19 and a
browser bundler that handles CSS imports. Mount `<SiteFeedback />` once in the
app shell.

```tsx
import { SiteFeedback } from 'site-feedback'

export function App() {
  return <>
    <main><h1>Reports</h1></main>
    <SiteFeedback />
  </>
}
```

The default client uses a same-origin API at `/api/site-feedback`. You can use
the companion Python package or pass your own `FeedbackClient`. See the
repository README for the API contract and examples of connecting a router or
opening threads about objects in your app.
