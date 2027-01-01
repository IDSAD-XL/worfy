# worfy on an iPhone

A remote control for the worfy of a computer: React Native and Expo, written in TypeScript with a small Swift module for the connection. The app
talks to computers over worfy Link, as a second computer does, and keeps nothing but the keys of those links. Why it is built this way:
`docs/adr/0135-react-native-and-the-shared-code.md`.

This folder has its own `package.json` and `package-lock.json` and is no part of the desktop app: a commit that changes only `mobile/` is not a
new Update and starts none of the jobs that test the window.

## What stands where

| Folder | What it holds |
|---|---|
| `src/screens/` | one file for each page; `src/App.tsx` puts them together |
| `src/kit/` | colours and sizes (`theme.ts`), text, row, card, button, field, page, sheet, and `Problem`: an error that VoiceOver reads aloud. `List` is a page of many rows, of which only those near the screen are made; `Sign` the signs of a state; `Search` the field over a list; `Code` a command with every letter of it, `Long` words that may be of any length, `Option` one of several answers. For a chat: `KeyboardPage` and `Composer` a field that goes with the keyboard, `EndList` a list that stays at its end, `markdown/` the text of an agent, `StepIcon` the icons of its steps. A screen takes its parts from here |
| `src/link/` | the link, without React Native: `computers.ts` holds the linked computers, finds each and keeps its connection; `transport.ts` calls a channel of worfy and checks both sides of it; `words.ts` says how a computer is; `pairing.ts`, `connection.ts` and `sockets.ts` are what the two sides say to each other. `wire.ts` is all they need from the phone, and `use-computers.ts` gives them to a screen |
| `src/data/` | what the phone knows of its computers, without React Native: `home.ts` the Projects of all of them, `autopilot.ts` what a press on Autopilot did, `earlier.ts` the history of a Project, `projects.ts` which row goes where, `needs.ts` an answer to a permission or a question and `need-words.ts` what its page says; `use-home.ts` and `use-needs.ts` give them to a screen. `chats.ts` the open chats, `drafts.ts` what the person writes, `chat-lines.ts` and `chat-page.ts` what stands on the page; `use-chat.ts` gives them to it. And `seen.ts`: when a computer was last there |
| `src/demo/` | made-up computers inside the app, for the UI tests and the pictures |
| `modules/worfy-link/` | the Swift module behind `wire.ts`: the encrypted connection and its certificate check, the keys in the Keychain, Bonjour, scrypt; `Tests/` are its own tests |
| `hermes/` | runs the shared code in the engine of the app and compares its answers with those of Node |
| `scripts/` | `install.mjs` builds and installs, `bundle.mjs` bundles |
| `test/` | tests in Node, without a Mac |
| `uitests/` | tests in a Simulator, by XCUITest |
| `ios/`, `build/` | written by the scripts, not in git |

## The code it shares with worfy

A module of `src/shared/` is imported by its path, with no alias:

```ts
import { linkPing } from '../../../src/shared/ipc/link'
```

From `src/main/`, `src/renderer/`, `src/preload/` and Electron or Node nothing is imported: ESLint and `test/shared.test.ts` refuse it. The packages such a
module needs (`zod`, `unified`) come from `mobile/node_modules`, and their versions are those of the root: `test/shared.test.ts` compares them.
So a new package of the shared code is added here too, in the same version.

The engine is Hermes, not V8, and it reads some regular expressions in another way or not at all. `node scripts/hermes-check.mjs` in the root names
each such expression and what to write instead; `npm run hermes` compares the answers.

## How a screen reads a computer

`useLinks()` gives every linked computer with its state, `useComputer(id)` one of them, `wordsFor(computer)` the words for it. `transport` asks:

```ts
const projects = await transport.call(id, projectsList, undefined)
const stop = transport.on(id, linkState, (state) => show(state))
```

- **`epoch` of a computer** grows when what was subscribed there is gone: after a drop of more than ten seconds, and when the computer changed the access. A
  screen that names it in its effect (`[id, epoch]`) reads and subscribes again then, and only then.
- A call made while the phone is connecting waits. One to a computer that is away ends at once with `NotConnected`: it was not sent.
- A call that only reads is asked again after each drop while `epoch` is as it was, ten times at most: so a screen gets its answer also when it
  has no reason to read again. When `epoch` has grown, the call fails, and the screen reads anew itself. A call that changes something ends with
  `MaybeDone`: nobody knows whether it was done.
- A listener that throws takes nothing from the others: the log of the app names its channel and the kind of the error, and no word of what came.
- A call without an answer ends alone after 30 seconds. The connection ends only when the computer gives no sign of life at all.

## How a page reads the Projects

`home.ts` holds one subscription to `home.watch` for each computer that is there, joins the changes to what it has and asks for the list whole when one
does not fit. A page only looks:

```ts
const homes = useHomes()                                  // by the id of the computer: { projects, fresh, at, problem }
const { view, home, project } = useProject(route.params)  // the computer of a page, its list, and the Project
```

- **The words of a state** come from `src/shared/home/words.ts` and `state.ts`, where each has a test. A page makes none up.
- **The last list stays** when the computer is not there, and also when it is there and could not read a newer one. `isOld(view, home)` says whether
  a page shows such a list: then its rows are pale. `<OldList />` says why, and of when the list is; its words, `oldWords(view, home)`, are empty in the
  moment in which a new connection has not answered yet, so nothing flickers.
- **A Project that is gone**, or whose computer took the access away, is `undefined` from one moment to the next: `useGone` takes the person back to the first page.
- **A button that changes something** is there only with `view.access === 'all'`, and it can be pressed only with `view.state === 'on'` and a list that
  is not old. What it did is shown when the list of the computer shows it, never before.

The pages and what each is opened with are `Pages` in `src/App.tsx`. A new one is a line there, a `Stack.Screen` below it, and
`navigation.navigate('Need', { computer, project, ask })` where it is opened. `Chat` takes `{ computer, project, node, session, title }`: `node` of a chat worfy runs now,
`session` the id its history is read by.

## How a chat is read and written to

`useChat({ computer, project, node, session })` opens a chat while its page is there and gives its lines, its draft and what can be done with it.

- **It is read from its end:** the last 512 KB of the file at the computer, and "Load earlier" as much again. What is said meanwhile comes live. The two
  are joined by `src/shared/chat/followed-chat.ts`, where nothing goes missing and nothing stands twice. After a drop, and when a turn ends, the file is read on from where the phone had it,
  1 MB after the other. When more than 8 MB came meanwhile, or the file is another one, the chat begins anew with its end, and what was heard live above that goes too.
  The phone keeps 5,000 events of a chat. With more, the beginning of the chat goes, never its middle, and the page says that what was before is on the computer.
- **A page is drawn at most 20 times in a second, and never for more than a third of the time** (`changed` in `chats.ts`): the time counts until React has drawn. Of a text that
  still grows only its last part is read again (`growingBlocksOf`).
- **`agent.follow` names every open chat,** so the computer sends the words of those alone. With no chat open it names none: then no event of any agent
  comes, only what waits for the person, of every chat.
- **A message goes once.** `drafts.ts` writes into its file that one is on its way before it calls `agent.send`. What the computer refuses comes back into the field with
  the reason. A message without an answer is `unknown`: no other goes until the chat shows it, or until the person says "It arrived" or "Put it back".
- **What can be done now** says `footOf` in `chat-page.ts`: a field, "Continue" of a closed chat, or neither with Read only.
- **The list holds its end** while something comes, until a finger moves it up; from then on nothing moves it (`src/kit/end-list.tsx`).
- **A text of an agent** is read by `src/shared/chat/` and `src/kit/markdown/blocks.ts`. Links open http, https and mailto alone; a picture is its words.
  Lists and quotes in each other move to the side six times at most; forty deep, the text stands there as it was written. A line that cannot be drawn does too (`src/kit/plain.ts`).
- **A code block or a message of thousands of lines** shows its first 10,000 characters and "Show the other N characters". What the person opened is remembered by the key of its line (`src/kit/opened.ts`),
  for the list draws one line into the place of another.
- **A poll** is one line that leads to the computer. What waits for the person is a row that leads to the page `Need`.

## How an answer is sent

`needs.ts` sends the answers to a permission and a question. A page gives it the answer and draws what became of it:

```ts
needs.answer({ computer, session, request }, { kind: 'option', id }, 'Allow')  // held for four seconds
const reply = useReply(place)                                                  // undefined: nothing was answered here
```

| `reply.state` | What happened |
|---|---|
| `held` | It is on the phone only: `needs.undo(place)` takes it back. |
| `sending` | `agent.requests` is read again, then the answer goes. Nothing can take it back. |
| `sent`, `already` | It counted, or somebody else was first: then the page says `ALREADY_ANSWERED`, not an error. |
| `failed` | It did not count, `problem` says why, and the request can be answered again. |
| `unknown` | The connection was lost in the middle. A press does nothing, and the phone sends nothing again. Each new connection asks the computer once what the Session waits for, also with the page closed. Then it is `failed` when the request is still there; else `problem` says that only the chat shows whose answer counted. |

- **Leaving the app** (`background`, not `inactive`) sends what is held at once. `wire.awake` asks iOS for time with each new answer and gives it back
  once none is under way. One that could not go within 15 seconds, because iOS stopped the app, is not sent later: the person has gone on since.
- **Nobody allows what is hidden.** `Code` and `Long` draw a long text in pieces and show five of them, 10,000 characters at most; a button opens the
  rest. `hidesPart` of `need-words.ts` looks at every text of a permission, and until all are open only a refusal can be pressed (`canPress`), with a line
  that says why. A text you add to the page of a permission goes into `permissionShown`, else the rule does not know of it.
- **A Session that ended** answers with its id, which no person knows: `readRequest` turns that into `closed`, and the page says "This chat is closed".
- **What is of a computer goes with its link:** after Forget, or when the computer removes the phone, its answers, also a held one, and what was typed are gone.
- **What a request shows** is read out of it by `src/shared/agent/permission-view.ts` and `questions.ts`, for the window of worfy and for the phone.
- A request of a kind this app does not know is `request: null`: the page leads to the computer and takes none of the others along.
- **Undo comes into sight by itself:** `InSight` (`src/kit/page.tsx`) scrolls the page down to it. With large text it would be under the edge of the screen.
- The four seconds are longer in the scene `held`: a UI test of Undo, or of leaving the app, is then no race.

## What stays on the phone

| Where | What | When the app is deleted |
|---|---|---|
| Keychain, only on this phone and only while it is unlocked | the phone's own key and id; of each computer its token, certificate, name and addresses | **stays**: iOS keeps it |
| `seen.json` of the app, encrypted, in no backup | when each computer was last there, which ones removed this phone and what was left after "Forget" until the person has read it, when the app was last put away | goes |
| `home.json` of the app, encrypted, readable only while the phone is unlocked, in no backup | the last list of the Projects of each computer and until when it was the newest: names, states, the words of what waits. No line of a chat. Forget, Remove at the computer and the access Off delete what is of that computer | goes |
| `drafts.json` of the app, kept as `home.json` | what the person wrote to a chat and did not send, and a message on its way until its answer. No line of a chat. Forget and Remove at the computer delete what is of that computer, the access Off does not: it is nothing the computer showed | goes |

The app writes `home.json` 15 seconds after a change at most and when it leaves the front, so what changed right before iOS ended it may be missing. The
history of a Project and everything else is in memory only, also an answer that is held and what is typed into a question.

So an app that finds links and no `seen.json` was deleted and is back. It names the computers and connects to none until the person says "Go on with
them" or "Delete them and link anew". The phone's own key stays in both cases: linked again, it is the same phone to the computer and not a second one.

## Work on it

Once: `pnpm install` in the root, then `npm ci` here. The iPhone part needs a Mac with Xcode 27 and CocoaPods.

| Command, in this folder | What it does |
|---|---|
| `npm run check` | the types of the app |
| `npm test` | the tests in Node, those of `links.test.ts` against the real link service of worfy; `npm test -- mobile/test/transport.test.ts` runs one file |
| `npm run bundle` | bundles the app and lets Hermes compile it |
| `npm run hermes` | the shared code in Hermes against Node; the first run downloads the engine, 25 MB |
| `npm run swift` | the tests of the Swift module |
| `npm run simulator` | builds the app and starts it in the Simulator "iPhone 17"; `npm run simulator -- "iPhone Air"` in another one |
| `npm run uitest` | the UI tests on the app that is in the Simulator. `SIMULATOR` names it, `SHOTS=<folder>` keeps pictures |
| in the root: `npx playwright test --config mobile/uitests/window.config.ts` | the phone beside a real window of worfy (`window.spec.ts`); first `pnpm build` in the root and `npm run simulator` here |
| `npm run phone` | builds the app, signs it and puts it on the iPhone connected to this Mac |

`ios/` is written anew by each build: change `app.config.ts`, never `ios/`.

**A phone of your own.** Write `mobile/local.json`, which git ignores:

```json
{ "bundleId": "com.example.me.worfy", "teamId": "<your Team ID>" }
```

Xcode has to know your Apple account (Xcode, Settings, Accounts). Neither value belongs into the repository.

**A new screen.** Add its answers to `src/demo/home.ts`, or to `computer.ts` beside it when they belong to no Project, a test of it to `uitests/Tests/`, and look at it in both themes and with large text:

```sh
xcrun simctl ui "iPhone 17" appearance dark
xcrun simctl ui "iPhone 17" content_size accessibility-extra-large
```

With those letters two texts have no room beside each other: `useStacked` of `src/kit/theme.ts` says when the second goes under the first.

The app opens with a made-up computer when `WORFY_DEMO=1` stands in its environment; its pairing code is 123456. Other values show other states: `off`, `read`,
`away`, `two`, `found`, `stopped`, `cut`, `many` (20 Projects and 200 earlier chats), `long` (a chat of 1 MB), `lines` (a message and a file of 5,000 lines each), `talks` (an agent that does not stop), `asks` (each kind of request, `src/demo/needs.ts`), `closed` (a chat ends while its page is open) and the rest of `SCENES` in `src/demo/computer.ts`.

With `WORFY_MEASURE=1`, also on a phone with a real computer, the head of a chat says how soon its text was there: "Text after 73 ms: 510 KB came after 25 ms, were
read in 22 ms and drawn in 27 ms". The time runs from the beginning of the page. An app on a phone gets it so:

```sh
xcrun devicectl device process launch --terminate-existing --device "<name of the phone>" \
  --environment-variables '{"WORFY_MEASURE":"1"}' <bundle id>
```

With `WORFY_HITCH=1` beside `WORFY_DEMO` the app stands still for half a second after the first letter in a field, as a slow phone does: a UI test types into
it so. React Native 0.88.2 loses letters there by itself; `modules/worfy-link/ios/TypedText.swift` mends it for every field of the app. A new version
of React Native needs a look at that file.

## What it does not do yet

- It shows the Projects and their chats, reads and writes a chat, answers permissions and questions, and stops and starts Autopilot. A poll, and whatever
  else waits, is answered on the computer: their pages come with their own tickets.
- A chat goes without files and pictures: they are named, not shown, and none can be sent.
- An answer that main refuses because the Masking settings cannot be read has no "Send as is" here: that is allowed on the computer only.
- "Start again" starts the one Epic the run was on. The phone does not see the rest of a queue, and offers no "Start anyway" when the Epic runs elsewhere.
- The history of a Project comes whole, with its title and time only shown for the newest 200: worfy has no channel for a part of it.
- On the road it does not learn a new port of worfy, which worfy takes only when its own was taken at its start: the person types the address once.
- It was never signed or put on a phone from this folder: only a Simulator ran it.
