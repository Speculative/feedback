# Use the app's Python feedback store

Find the `FeedbackStore` instance passed to `create_router` in the app. Its
connection factory supplies the SQLite path. The README example defines both
`store` and `database_path` in `main.py` and uses `data/feedback.sqlite3`
relative to the server's working directory. In other apps, look for the path
in the store setup or the deployment setting it reads.

Run `uv run python` in the app's Python environment, with the same working
directory, configuration, and storage access as the server whose queue you
want to work on. In the Python session, import the app's existing store. For
the README example, run the following code. Adjust the imports and check the
configured path for your app before reading the queue. Opening a missing
SQLite path can create an empty database.

```python
from pprint import pprint
from uuid import UUID

from main import database_path, store
from site_feedback import Reply, ThreadUpdate

if not database_path.is_file():
    raise FileNotFoundError(database_path.resolve())
print(database_path.resolve())
```

## List open threads

`store.threads()` returns thread records with their replies. Reading them
through the store leaves the inbox's read state as it was.

```python
pprint([thread for thread in store.threads() if thread["status"] == "open"])
```

## Reply as the agent

Use the thread ID from the list and replace the example reply with what you
actually verified. `add_reply` returns `False` if the thread is missing or is
no longer open. If it does, list the threads again and report the current state.

```python
thread_id = UUID("00000000-0000-0000-0000-000000000000")
reply = Reply(text="I fixed the total and verified it against the report data.")
if not store.add_reply(thread_id, reply, "agent"):
    raise RuntimeError("The feedback thread is missing or no longer open.")
```

## Close a resolved thread

After posting any reply and checking for new activity, close the same thread
when the task calls for it. If the thread has been removed, the update raises
a 404 error.

```python
store.update_thread(thread_id, ThreadUpdate(status="closed"))
```
