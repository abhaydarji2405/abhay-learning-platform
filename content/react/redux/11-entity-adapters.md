# Entity Adapters and Normalized Data

:::goals
- Understand the `{ ids, entities }` normalized shape and why RTK standardizes it
- Create an adapter with `createEntityAdapter`, custom ids and a `sortComparer`
- Use every CRUD helper: add, set, upsert, update and remove (one, many, all)
- Know the exact difference between `addOne`, `setOne`, `upsertOne` and `updateOne`
- Generate selectors with `getSelectors` and combine them with `createSelector`
- Build a complete posts feature with an adapter, async loading and extra state
:::

## The shape: ids plus entities

:::eli10 A class register and a box of student cards
The teacher keeps a **register**: a list of student numbers in seat order. Next to it is a
**card box** where each student's card is filed under their number. To read the class in
order, go down the register. To find student 42 quickly, go straight to card 42 in the box.
An entity adapter keeps exactly these two things for you, and gives you tools to add, change
and remove cards without ever messing up the register.
:::

In the State Shape chapter you normalized data by hand into `byId` and `allIds`. Redux
Toolkit standardizes this as:

```ts
{
  ids: ['p1', 'p2'],                 // ordered list of ids
  entities: {                        // lookup table: id → item
    p1: { id: 'p1', title: 'Hello' },
    p2: { id: 'p2', title: 'World' },
  },
}
```

`createEntityAdapter` gives you:

1. A function to make this initial state (plus any extra fields).
2. Prebuilt, Immer-friendly **CRUD reducers** that keep `ids` and `entities` in sync.
3. Prebuilt **memoized selectors**: all items, by id, total count.

## Creating an adapter

```ts
// features/books/booksSlice.ts
import { createEntityAdapter, createSlice, type PayloadAction } from '@reduxjs/toolkit';

export interface Book { bookId: string; title: string; author: string; rating: number }

const booksAdapter = createEntityAdapter({
  // Tell the adapter how to find the id (default: entity.id)
  selectId: (book: Book) => book.bookId,
  // Keep ids sorted (optional; default: insertion order)
  sortComparer: (a, b) => a.title.localeCompare(b.title),
});

const initialState = booksAdapter.getInitialState({
  status: 'idle' as 'idle' | 'loading' | 'succeeded' | 'failed',
  error: null as string | null,
});
// → { ids: [], entities: {}, status: 'idle', error: null }
```

:::note TypeScript with the default id field
If your entity has an `id` field, you can skip `selectId` and just pass the type:
`createEntityAdapter<Post>()`. In RTK 2 the id type is inferred (`string` or `number`), and
the entities object is typed as a record of that id type.
:::

## The CRUD methods

Every method works in two ways:

- **As a case reducer** directly: `bookAdded: booksAdapter.addOne`.
- **As a helper inside your own reducer**: `booksAdapter.addOne(state, book)`. It
  mutates the Immer draft (or returns a new state if called on a plain object).

| Method | Argument | What it does |
|--------|----------|--------------|
| `addOne` | entity | Add if the id is **not** present; otherwise do nothing |
| `addMany` | entities[] or record | Same, for many |
| `setOne` | entity | Add or **replace completely** |
| `setMany` | entities[] or record | Same, for many |
| `setAll` | entities[] or record | Replace **everything** with these |
| `upsertOne` | entity | Add, or **shallow merge** into the existing one |
| `upsertMany` | entities[] or record | Same, for many |
| `updateOne` | `{ id, changes }` | Shallow merge `changes` into an existing entity; ignore if missing |
| `updateMany` | `{ id, changes }[]` | Same, for many |
| `removeOne` | id | Remove that entity |
| `removeMany` | ids[] | Remove those |
| `removeAll` | none | Empty both `ids` and `entities` |

```ts
const booksSlice = createSlice({
  name: 'books',
  initialState,
  reducers: {
    // Use adapter methods directly as case reducers
    bookAdded: booksAdapter.addOne,
    booksReceived: booksAdapter.setAll,
    bookRemoved: booksAdapter.removeOne,
    bookUpdated: booksAdapter.updateOne,

    // Or call them inside your own logic
    bookRated(state, action: PayloadAction<{ bookId: string; rating: number }>) {
      const { bookId, rating } = action.payload;
      if (rating < 1 || rating > 5) return;
      booksAdapter.updateOne(state, { id: bookId, changes: { rating } });
    },
    allCleared(state) {
      booksAdapter.removeAll(state);
      state.status = 'idle';
    },
  },
});

export const {
  bookAdded, booksReceived, bookRemoved, bookUpdated, bookRated, allCleared,
} = booksSlice.actions;
export default booksSlice.reducer;
```

```ts
dispatch(bookAdded({ bookId: 'b1', title: 'Dune', author: 'Herbert', rating: 5 }));
dispatch(bookUpdated({ id: 'b1', changes: { rating: 4 } }));
dispatch(bookRemoved('b1'));
```

### add vs set vs upsert vs update

This is the detail that trips people up. Start with this state:

```ts
entities: { b1: { bookId: 'b1', title: 'Dune', author: 'Herbert', rating: 5 } }
```

| Call | Result for `b1` |
|------|-----------------|
| `addOne({ bookId: 'b1', title: 'X', author: 'Y', rating: 1 })` | unchanged (already exists) |
| `setOne({ bookId: 'b1', title: 'X', author: 'Y', rating: 1 })` | fully replaced with the new object |
| `upsertOne({ bookId: 'b1', rating: 3 } as Book)` | merged: title and author kept, rating 3 |
| `updateOne({ id: 'b1', changes: { rating: 3 } })` | merged: rating 3 |
| `updateOne({ id: 'b9', changes: { rating: 3 } })` | nothing (b9 does not exist) |
| `upsertOne({ bookId: 'b9', ... })` | b9 added |

:::eli10 Four ways to handle a new student card
- **add:** "Only file this card if there is no card with that number yet."
- **set:** "Throw away any old card with this number and file this one."
- **upsert:** "If there is a card, copy the new details onto it; if not, file this one."
- **update:** "Change these details on an existing card. No card? Do nothing."
:::

:::warning Merges are shallow
`updateOne` and `upsertOne` use a shallow merge (like `Object.assign`). If an entity has a
nested object `address: { city, zip }` and you pass `changes: { address: { city: 'Pune' } }`,
`zip` is lost. Pass the full nested object, or update it inside a custom reducer with Immer.
:::

:::concept updateOne can change an id
If `changes` contains a different id value (for example after the server assigns a real id
to a temporary one), `updateOne` moves the entity to the new key and fixes `ids`. This is
handy for optimistic "create" flows: add with `tempId`, then on success
`updateOne({ id: tempId, changes: { id: realId, ...serverFields } })`.
:::

## Sorting with sortComparer

With a `sortComparer`, the adapter keeps `ids` sorted every time entities are added or
updated. Without it, `ids` stay in insertion order.

```ts
const postsAdapter = createEntityAdapter<Post>({
  sortComparer: (a, b) => b.date.localeCompare(a.date), // newest first
});
```

:::tip Sort in the adapter, not in the component
If every view wants the same order, let the adapter maintain it so `selectAll` returns a
ready, stable, sorted array. If different views need different orders, keep insertion order
and sort in memoized selectors with `toSorted`.
:::

## Selectors with getSelectors

```ts
// "Global" selectors: pass a function that finds the slice in RootState
export const {
  selectAll: selectAllBooks,       // (state) => Book[] in ids order (memoized)
  selectById: selectBookById,      // (state, id) => Book | undefined
  selectIds: selectBookIds,        // (state) => ids array
  selectEntities: selectBookEntities, // (state) => entities record
  selectTotal: selectBookCount,    // (state) => number
} = booksAdapter.getSelectors((state: RootState) => state.books);
```

```tsx
function BookList() {
  const ids = useAppSelector(selectBookIds);
  return <ul>{ids.map(id => <BookRow key={id} id={id} />)}</ul>;
}

const BookRow = memo(function BookRow({ id }: { id: string }) {
  const book = useAppSelector(state => selectBookById(state, id));
  if (!book) return null;
  return <li>{book.title} by {book.author} ({book.rating}/5)</li>;
});
```

Without an argument, `getSelectors()` returns **local** selectors that take the entity state
itself: useful inside reducers or tests.

```ts
const local = booksAdapter.getSelectors();
local.selectTotal(booksState); // pass the slice state, not RootState
```

### Building on adapter selectors

```ts
export const selectTopRated = createAppSelector(
  [selectAllBooks],
  books => books.filter(b => b.rating >= 4),
);

export const selectBooksByAuthor = createAppSelector(
  [selectAllBooks, (_s: RootState, author: string) => author],
  (books, author) => books.filter(b => b.author === author),
);
```

:::concept Why the ids array helps performance
`updateOne` replaces only the one entity object and the `entities` record; the `ids` array
keeps its reference (unless sorting order changed or ids were added/removed). So a list
component that selects `selectIds` does **not** re-render when a single book is edited. Only
the row selecting that book re-renders.
:::

## A complete feature: posts with reactions

```ts
// features/posts/postsSlice.ts
import {
  createAsyncThunk, createEntityAdapter, createSlice, type PayloadAction,
} from '@reduxjs/toolkit';
import type { RootState } from '../../app/store';
import { createAppSelector } from '../../app/createAppSelector';

export type Reaction = 'like' | 'love' | 'wow';
export interface Post {
  id: string;
  title: string;
  body: string;
  userId: string;
  date: string;
  reactions: Record<Reaction, number>;
}

const postsAdapter = createEntityAdapter<Post>({
  sortComparer: (a, b) => b.date.localeCompare(a.date),
});

type Status = 'idle' | 'loading' | 'succeeded' | 'failed';
const initialState = postsAdapter.getInitialState({
  status: 'idle' as Status,
  error: null as string | null,
});

export const fetchPosts = createAsyncThunk('posts/fetchAll', async () => {
  const res = await fetch('/api/posts');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as Post[];
});

export const addNewPost = createAsyncThunk(
  'posts/addNew',
  async (draft: Pick<Post, 'title' | 'body' | 'userId'>) => {
    const res = await fetch('/api/posts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(draft),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as Post;
  },
);

const postsSlice = createSlice({
  name: 'posts',
  initialState,
  reducers: {
    postUpdated(
      state,
      action: PayloadAction<{ id: string; title: string; body: string }>,
    ) {
      const { id, ...changes } = action.payload;
      postsAdapter.updateOne(state, { id, changes });
    },
    reactionAdded(state, action: PayloadAction<{ postId: string; reaction: Reaction }>) {
      const post = state.entities[action.payload.postId];
      if (post) post.reactions[action.payload.reaction] += 1; // nested: Immer draft
    },
    postDeleted: postsAdapter.removeOne,
  },
  extraReducers: builder => {
    builder
      .addCase(fetchPosts.pending, state => { state.status = 'loading'; })
      .addCase(fetchPosts.fulfilled, (state, action) => {
        state.status = 'succeeded';
        postsAdapter.upsertMany(state, action.payload); // keep local edits' extra fields
      })
      .addCase(fetchPosts.rejected, (state, action) => {
        state.status = 'failed';
        state.error = action.error.message ?? 'Failed to load posts';
      })
      .addCase(addNewPost.fulfilled, postsAdapter.addOne);
  },
});

export const { postUpdated, reactionAdded, postDeleted } = postsSlice.actions;
export default postsSlice.reducer;

export const {
  selectAll: selectAllPosts,
  selectById: selectPostById,
  selectIds: selectPostIds,
} = postsAdapter.getSelectors((state: RootState) => state.posts);

export const selectPostsByUser = createAppSelector(
  [selectAllPosts, (_s: RootState, userId: string) => userId],
  (posts, userId) => posts.filter(p => p.userId === userId),
);

export const selectPostsStatus = (state: RootState) => state.posts.status;
```

```tsx
// features/posts/PostsList.tsx
import { memo, useEffect } from 'react';
import { useAppDispatch, useAppSelector } from '../../app/hooks';
import {
  fetchPosts, reactionAdded, selectPostById, selectPostIds, selectPostsStatus,
  type Reaction,
} from './postsSlice';

const emoji: Record<Reaction, string> = { like: 'Like', love: 'Love', wow: 'Wow' };

const PostExcerpt = memo(function PostExcerpt({ id }: { id: string }) {
  const post = useAppSelector(state => selectPostById(state, id));
  const dispatch = useAppDispatch();
  if (!post) return null;

  return (
    <article>
      <h3>{post.title}</h3>
      <p>{post.body.slice(0, 100)}</p>
      {(Object.keys(emoji) as Reaction[]).map(r => (
        <button
          key={r}
          onClick={() => dispatch(reactionAdded({ postId: id, reaction: r }))}
        >
          {emoji[r]} {post.reactions[r]}
        </button>
      ))}
    </article>
  );
});

export function PostsList() {
  const dispatch = useAppDispatch();
  const status = useAppSelector(selectPostsStatus);
  const ids = useAppSelector(selectPostIds);

  useEffect(() => {
    if (status === 'idle') dispatch(fetchPosts());
  }, [status, dispatch]);

  if (status === 'loading') return <p>Loading...</p>;
  return <section>{ids.map(id => <PostExcerpt key={id} id={id} />)}</section>;
}
```

Clicking a reaction updates one post object. `ids` keeps its reference, so `PostsList`
does not re-render; only the one `PostExcerpt` does.

:::warning Mutating entities by hand
Writing `state.entities[id] = newPost` directly works for **replacing** an existing entity
(the id is already in `ids`), but if the id is new you also must push it into `ids` and
keep sort order. Use the adapter methods for adds and removes so `ids` and `entities` never
disagree. Editing fields of an existing entity through the draft (as in `reactionAdded`) is
fine.
:::

:::tip Entity adapters and RTK Query together
RTK Query caches responses per endpoint, not normalized. When you need a normalized view of
cached data (for `selectById` lookups across a big list), use `transformResponse` to run
`adapter.setAll(adapter.getInitialState(), response)` and the adapter's selectors on the
cached result. See the RTK Query chapter.
:::

## Several adapters working together

Real apps have related entities. Give each its own adapter and slice, and let slices react
to each other's actions.

```ts
// features/comments/commentsSlice.ts
interface Comment { id: string; postId: string; text: string }

const commentsAdapter = createEntityAdapter<Comment>();

const commentsSlice = createSlice({
  name: 'comments',
  initialState: commentsAdapter.getInitialState(),
  reducers: {
    commentAdded: commentsAdapter.addOne,
  },
  extraReducers: builder => {
    builder
      // A nested API response fills two tables from one action
      .addCase(fetchPostsWithComments.fulfilled, (state, action) => {
        commentsAdapter.upsertMany(state, action.payload.comments);
      })
      // Cascade delete: removing a post removes its comments
      .addCase(postDeleted, (state, action) => {
        const orphanIds = Object.values(state.entities)
          .filter(c => c.postId === action.payload)
          .map(c => c.id);
        commentsAdapter.removeMany(state, orphanIds);
      });
  },
});
```

```ts
// The thunk that loads the nested API and splits it for both slices
export const fetchPostsWithComments = createAsyncThunk(
  'posts/fetchWithComments',
  async () => {
    const res = await fetch('/api/posts?include=comments');
    const posts: (Post & { comments: Comment[] })[] = await res.json();
    return {
      posts: posts.map(({ comments, ...post }) => post),
      comments: posts.flatMap(p => p.comments),
    };
  },
);

// In postsSlice extraReducers:
// .addCase(fetchPostsWithComments.fulfilled,
//   (s, a) => postsAdapter.upsertMany(s, a.payload.posts))
```

```ts
// A memoized selector joining the two tables
export const selectCommentsByPost = createAppSelector(
  [selectAllComments, (_s: RootState, postId: string) => postId],
  (comments, postId) => comments.filter(c => c.postId === postId),
);
```

## Sorted or unsorted?

| | Unsorted (no `sortComparer`) | Sorted |
|---|---|---|
| `ids` order | Insertion order | Always sorted |
| Cost of add/update | Very cheap | Re-sorts when needed |
| `selectAll` | Insertion order | Sorted, ready to render |
| Best for | Large, frequently updated collections | Lists shown in one fixed order |

:::tip Extra state next to the entities
`getInitialState({ status, error, selectedId, filter })` keeps loading flags and UI choices
for the collection in the same slice. Keep **per-entity** UI state (like "is this row
expanded") out of the entities themselves; store it in a separate map such as
`expandedById` so server updates (`setAll`, `upsertMany`) do not wipe it.
:::

## Practice

:::question Q1. What shape does createEntityAdapter manage, and why two fields?
**Answer:** `{ ids: Id[], entities: Record<Id, T> }`. `ids` keeps the order (and can stay the
same reference when only an entity's fields change); `entities` gives O(1) lookup by id and
stores each item once.
:::

:::question Q2. What is the difference between addOne, setOne and upsertOne?
**Answer:** `addOne` adds only if the id does not exist (otherwise no change). `setOne` adds
or completely replaces the existing entity. `upsertOne` adds, or shallow-merges the new fields
into the existing entity, keeping fields not included.
:::

:::question Q3. What happens with updateOne for an id that does not exist?
**Answer:** Nothing. `updateOne` only modifies existing entities. Use `upsertOne` if you want
"update or insert".
:::

:::question Q4. What does this produce?
```ts
const a = createEntityAdapter<{ id: number; name: string; tags: string[] }>();
let s = a.getInitialState();
s = a.addOne(s, { id: 1, name: 'A', tags: ['x'] });
s = a.upsertOne(s, { id: 1, name: 'B' } as any);
s = a.addOne(s, { id: 1, name: 'C', tags: [] });
console.log(s.entities[1]);
```
**Answer:** `{ id: 1, name: 'B', tags: ['x'] }`. `upsertOne` merged `name: 'B'` and kept
`tags`; the second `addOne` did nothing because id 1 already exists.
:::

:::question Q5. What is the difference between getSelectors() and getSelectors(selectSlice)?
**Answer:** Without an argument, the selectors take the entity state itself (local
selectors, handy in reducers and tests). With a slice selector, they take the root state and
locate the entity state with that function (global selectors for `useSelector`).
:::

:::question Q6. Why does an entity adapter help list performance?
**Answer:** Updating one entity creates a new object for that entity and a new `entities`
record, but `ids` keeps its reference when no ids were added, removed or re-sorted. A list
that selects `ids` therefore does not re-render; only the memoized row for the changed entity
re-renders.
:::

:::question Q7. Is updateOne a deep merge?
**Answer:** No, it is shallow. Nested objects in `changes` replace the existing nested object
entirely. For nested updates, mutate the draft in a custom reducer or pass the full nested
object.
:::

:::exercise Todo slice with an adapter
Build a `todos` slice with an entity adapter: `todoAdded(text)` with a `prepare` callback,
`todoToggled(id)`, `todoDeleted(id)`, `completedCleared()`. Export `selectAllTodos` and a
memoized `selectRemainingCount`.

**Solution**

```ts
interface Todo { id: string; text: string; done: boolean }

const todosAdapter = createEntityAdapter<Todo>();

const todosSlice = createSlice({
  name: 'todos',
  initialState: todosAdapter.getInitialState(),
  reducers: {
    todoAdded: {
      reducer: todosAdapter.addOne,
      prepare: (text: string) => ({ payload: { id: nanoid(), text, done: false } }),
    },
    todoToggled(state, action: PayloadAction<string>) {
      const todo = state.entities[action.payload];
      if (todo) todo.done = !todo.done;
    },
    todoDeleted: todosAdapter.removeOne,
    completedCleared(state) {
      const doneIds = Object.values(state.entities).filter(t => t.done).map(t => t.id);
      todosAdapter.removeMany(state, doneIds);
    },
  },
});

export const { todoAdded, todoToggled, todoDeleted, completedCleared } =
  todosSlice.actions;
export default todosSlice.reducer;

export const { selectAll: selectAllTodos } =
  todosAdapter.getSelectors((s: RootState) => s.todos);

export const selectRemainingCount = createAppSelector(
  [selectAllTodos],
  todos => todos.filter(t => !t.done).length,
);
```

Why it works: the adapter handles `ids`/`entities` bookkeeping; `prepare` keeps the reducer
pure; toggling mutates one entity through the Immer draft.
:::

:::exercise Optimistic create with a temporary id
Add a post immediately with a temporary id, then swap in the server's real id on success, or
remove it on failure. Use `createAsyncThunk` and the adapter.

**Solution**

```ts
export const createPost = createAsyncThunk(
  'posts/create',
  async (draft: { title: string; body: string; tempId: string }) => {
    const res = await fetch('/api/posts', {
      method: 'POST',
      body: JSON.stringify({ title: draft.title, body: draft.body }),
    });
    if (!res.ok) throw new Error('Failed');
    return (await res.json()) as Post;
  },
);

// in extraReducers
builder
  .addCase(createPost.pending, (state, action) => {
    const { tempId, title, body } = action.meta.arg;
    postsAdapter.addOne(state, {
      id: tempId, title, body, userId: 'me', date: new Date().toISOString(),
      reactions: { like: 0, love: 0, wow: 0 },
    });
  })
  .addCase(createPost.fulfilled, (state, action) => {
    postsAdapter.updateOne(state, {
      id: action.meta.arg.tempId,
      changes: action.payload, // includes the real id → entity is re-keyed
    });
  })
  .addCase(createPost.rejected, (state, action) => {
    postsAdapter.removeOne(state, action.meta.arg.tempId);
  });

// dispatch(createPost({ title, body, tempId: nanoid() }))
```

Why it works: `action.meta.arg` is available on all three lifecycle actions, so each step
knows the temp id. `updateOne` re-keys the entity when `changes` contains a new id. (Creating
a date inside a reducer is impure; for strict purity pass `date` in the argument too.)
:::

:::exercise Group entities with a selector
Using `selectAllBooks`, write a memoized `selectBooksGroupedByAuthor` returning
`Record<string, Book[]>`, and a component that renders authors with their book counts.

**Solution**

```ts
export const selectBooksGroupedByAuthor = createAppSelector([selectAllBooks], books =>
  Object.groupBy(books, b => b.author) as Record<string, Book[]>,
);

function AuthorsSummary() {
  const groups = useAppSelector(selectBooksGroupedByAuthor);
  return (
    <ul>
      {Object.entries(groups).map(([author, list]) => (
        <li key={author}>{author}: {list.length} books</li>
      ))}
    </ul>
  );
}
```

Why it works: `Object.groupBy` (ES2024) builds the groups; `createSelector` ensures the new
object is only built when the books array changes, so the component does not re-render on
unrelated actions.
:::

:::remember
- Entity adapters manage the normalized `{ ids, entities }` shape for you.
- Configure `selectId` for custom id fields and `sortComparer` to keep `ids` sorted.
- `add` ignores existing ids, `set` replaces, `upsert` merges or inserts, `update` merges
  into existing only.
- Merges are shallow; handle nested updates through the Immer draft.
- Adapter methods work as case reducers or as helpers inside your own reducers.
- `getSelectors(selectSlice)` gives memoized `selectAll`, `selectById`, `selectIds`,
  `selectEntities`, `selectTotal`.
- Lists select ids; rows select entities by id; edits re-render only one row.
- `getInitialState(extra)` adds fields like `status` and `error` next to the entities.
:::
