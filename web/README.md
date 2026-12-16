# Site feedback for React

Mount `<SiteFeedback />` once in the app shell to let readers comment on a
page, an element, or selected text. Use React 19 and a browser bundler that
handles CSS imports.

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
