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
| `src/kit/` | colours and sizes (`theme.ts`), text, row, card, button, field, page, sheet, and `Problem`: an error that VoiceOver reads aloud. `List` is a page of many rows, of which only those near the screen are made; `Sign` the signs of a state; `Search` the field over a list; `Code` a command with every letter of it, `Long` words that may be of any length, `Option` one of several answers. For a chat: `KeyboardPage` and `Composer` a field that goes with the keyboard, `EndList` a list that stays at its end or opens at one of its rows, `markdown/` the text of an agent, `StepIcon` the icons of its steps. A screen takes its parts from here |
| `src/link/` | the link, without React Native: `computers.ts` holds the linked computers, finds each and keeps its connection; `transport.ts` calls a channel of worfy and checks both sides of it; `words.ts` says how a computer is; `pairing.ts`, `connection.ts` and `sockets.ts` are what the two sides say to each other. `wire.ts` is all they need from the phone, and `use-computers.ts` gives them to a screen |
| `src/data/` | what the phone knows of its computers, without React Native: `home.ts` the Projects of all of them, `autopilot.ts` what a press on Autopilot did, `earlier.ts` the history of a Project, `projects.ts` which row goes where, `needs.ts` an answer to a permission or a question and `need-words.ts` what its page says, `queue.ts` all that waits in one order, `asks.ts` the answer to a Ticket and a press on what stands still; `use-home.ts`, `use-needs.ts` and `use-queue.ts` give them to a screen. `chats.ts` the open chats, `drafts.ts` what the person writes, `chat-lines.ts` and `chat-page.ts` what stands on the page of one; `use-chat.ts` gives them to it. And `seen.ts`: when a computer was last there |
| `src/push/` | what the app does with pushes: `push.ts`, without React Native, leads a pressed one to its page; `use-push.ts` gives that and the permission to a screen |
| `src/demo/` | made-up computers inside the app, for the UI tests and the pictures |
| `modules/worfy-link/` | the Swift module behind `wire.ts`: the encrypted connection and its certificate check, the keys in the Keychain, Bonjour, scrypt; and the pushes: permission, device token, the press. `ios/Push/` opens a sealed one and is built into the extension too; `Tests/` are its own tests |
| `targets/push/` | the extension of the app that iOS starts for a push: its class, `Info.plist` and entitlements |
| `plugins/` | `push-extension.ts` puts that extension into the Xcode project each time Expo writes `ios/` |
| `assets/` | the icon of the app: `icon.svg`, and `icon.png` made from it (the command is in the first) |
| `hermes/` | runs the shared code in the engine of the app and compares its answers with those of Node |
| `scripts/` | `install.mjs` builds and installs, `bundle.mjs` bundles, `push-check.mjs` sends a push to your phone, `seal-samples.mjs` writes the samples of the Swift tests |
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

The tabs are `TabsScreen` in `src/App.tsx`: each has pages of its own, its first one and that of a Project. Every other page stands over the tabs, and the
bar of the tabs is out of sight there. `OverviewScreen` is a list of `sections`: a new section is one more of them.

The pages and what each is opened with are `Pages` in the same file. A new one is a line there, a `Stack.Screen` below it, and
`navigation.navigate('Need', { computer, project, ask })` where it is opened. `Chat` takes `{ computer, project, node, session, title }`: `node` of a chat worfy runs now,
`session` the id its history is read by; with `poll` it opens at the round of questions that waits.

**The way back has no words** (`headerBackButtonDisplayMode` in `src/App.tsx`). iOS 27.3 draws a back button with a title twice: it changes with the
page that goes, then its words vanish and come once more. An app of UIKit alone does the same, so nothing in this app or in React Native can stop it;
the sign without words is drawn once, and is what iOS itself shows, for example in Settings. A long press on it still names the pages. With a new
iOS or `react-native-screens`, look at it again before giving a page `headerBackTitle`: `BackTest.swift` refuses one.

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
- **What waits for the person** stands under the last line (`src/screens/chat-waits.tsx`): a permission and a question by the card of their own page
  (`src/screens/needs/cards/request.tsx`), so an answer in one place is the answer in the other; anything else is a row that leads to the page `Need`.

## How a round of questions is answered

A round is a line of its chat with the kind `poll`; what is one, and what its answer says, is `src/shared/polls/`, the same as in the window of worfy. The card is
`src/screens/needs/cards/poll.tsx`.

- **What is filled in** is a part of the draft of the chat (`drafts.ts`, `polls`, by the anchor of the message): it outlives the page and the app, and goes with
  Forget, or once the chat shows the answer. The ten rounds touched last are kept.
- **What can be pressed** says `pollCan` in `polls.ts`, and what became of an answer `pollCard`.
- **The computer says which round is open.** The phone reads the end of a chat, so it cannot always tell a round from a copy of one that the agent read
  further up. `askedRound` is what the list of the computer names as waiting: no other round gets an answer.
- **The answer** (`chats.answer`) first reads the chat again, and holds it open until the answer went, also when its page is left. A round that was answered or replaced meanwhile, or that is not named any more, gets nothing. Then
  it goes once, as every message: see `unknown` above.
- **A round above what was read** is looked for by itself, one page of 512 KB after another, eight at most. `view.round` is `seeking` then, and `missing` when it was not found.
- **`Chat` with `poll: true`** opens at the round that waits (`toRow` of `src/kit/end-list.tsx`). A `Field` in that list keeps itself between the head of the page and the keyboard.

## How a chat is begun, set and interrupted

- **Three calls begin a chat** (`src/data/new-session.ts`): `sessions.new`, `agent.configure` and the `agent.send` of the chat itself. The text lies in `drafts.json` under
  `new:<Project>` with a `plan`: what was chosen, the Node of the chat once there is one, and `making` while the first call is on its way. So the next press goes on with that
  Node (`sessions.start`, which changes nothing when it runs), also after the app was ended, and the page says so. A Node in which something was said meanwhile (`sdkSessionId`, or a turn
  that runs) is left alone, and a new one is made. Without an answer to the first call nothing is made until the person says that there is no chat.
- **What it can run on** says `sessions.models`. An older worfy does not have that channel: then there is no choice of a model.
- **The menu of a chat** (`src/data/chat-menu.ts`) asks `agent.controls` what works in the background at each press on Interrupt and sends its number as `endTasks`, with the words of the
  window (`src/shared/agent/background-work.ts`). The agents of a turn of Codex are no background tasks:
  they come from `claudeHome.subagents`, and the person is asked too when that, or the Vendor, is not known. When more works by then, main refuses and the person is asked anew. Without an answer nothing is sent again.

## How an answer is sent

`needs.ts` sends every answer; this is a permission or a question, and the next section says what is different for the rest. A page gives it the answer and draws what became of it:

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

## What waits, one after another

`queue.ts` puts the Asks of all computers in one order: the one that waits longest first, those whose time nobody knows after them, and last the Tickets whose
answer is sent and not recorded yet. A computer that is away counts with its last list, and its rows say so.

- **"2 of 4"** says how many still wait, those among them whose answer did not go or nobody knows of. A person who is inside keeps their order (`roundOf`): what comes meanwhile goes to the end, and what was
  answered elsewhere leaves it, except the one on the page, which says "Already answered" and has the name of its
  Project for a title. Next goes round. The page never goes on by itself.
- **The number of the tab** is `counts.waits` of all Projects, as worfy counts it: with one for all pull requests, one for all checks, and the Asks past the
  first 20 of a Project. So it may be more than "of 4": those are the rows under "On the computer", which say so when worfy counts several as one.
- **Missing is not over.** A list may come before the Asks were read (a computer waits 2 seconds for its sources, and right after a start they are slow), or have only the
  first 20 of a Project. `standsOf` of `projects.ts` says what a list tells of a thing: `waits`, `gone`, or `unsure`. It is gone only by a list that is the newest, has
  `asksRead` and left nothing out. By any other nothing is over: no reply, no typed word and no mark goes, and nothing is offered anew. A worfy without that field counts as one that did not read.
- **Where each kind is answered** is the table `PAGES` in `needs.ts`. A new kind of `ASK_KINDS` does not compile without a line there, and `test/queue.test.ts`
  asks for its row. A kind of a newer worfy says "Open on the computer".

What is no request of a Session goes through `needs.act(askPlace(computer, project, ask), way, words)`: held, taken back, sent once and told as above. A `Way`
of `asks.ts` says whether the thing still waits and how to tell the computer. It asks the list the phone has, which the computer keeps up to date, and not the computer.

| Thing | What goes |
|---|---|
| A Ticket | `ticketAnswerMessage` or `ticketActionDoneMessage` of `src/shared/chat/` by `agent.send` to the Orchestrator, then `asks.answerSent`. When the second fails the reply is `sent` with a `note` that says so, and neither is sent again: the mark would come too late and take the next question of the Ticket off the list |
| A run | `autopilot.resume`, `discard` or `start`, or `asks.dismissRun` |
| A Session in an error | the message, by `agent.send` to it |
| A Session a restart cut off | `sessions.start` on its Node, found by `sessions.views`. Not `sessions.resume`, which leaves behind the message worfy kept over the restart |
| A Ticket with calls nobody knows of | `autopilot.include` |

- A press on what stands still is `sent` only when a list of after it says that the thing is gone. After 15 seconds without one it is `taken`: the page says that the
  computer took it, and it becomes `sent` by itself once the thing goes. What `failed` keeps its own words, also when the thing goes later.
- `unknown` and `taken` cannot be asked for: the page says where to look, and only `needs.again(place)`, a press of the person, lets them answer once more.
- The question of a Ticket is cut in the list, so its page reads the Ticket: `workflow.open` gives all Tickets of the Project, and `workflow.close` right
  after it ends the subscription, also when the first failed.
- worfy gives the next question of a Ticket the same id. `askPlace` has what it asks and since when in it, and `needs.listed` forgets an answer whose thing
  went and came back.

## Pushes

A computer seals the text, the phone opens it; the push server and Apple see one line, "worfy: something waits for you"
([ADR-0134](../docs/adr/0134-push-what-leaves-the-machine.md)). worfy does not send any yet: that is ticket 10. What is here is the phone's side.

- **The format** stands once, in `src/shared/phone-push.ts`: `sealPush(inside, key)` gives the text for the push server. `ios/Push/SealedPush.swift` opens it.
  `Tests/sealed-pushes.json` holds texts sealed by the first and read by the second, whole and broken ones; `test/sealed-pushes.test.ts` says when they are
  not of today's format, and `node scripts/seal-samples.mjs` writes new ones.
- **The extension** (`targets/push/`) reads the key from the Keychain and sets title, text, the number on the icon and the ids for a press. It opens no connection,
  writes nothing and logs nothing. Whatever goes wrong, the phone shows the one line.
- **A press** ends in `createPresses` of `src/push/push.ts`: it goes back to Overview (`toOverview`, a step for each navigator), then opens `Need` with `{ computer, project, ask }` as soon as the list of
  that computer has the thing. That the thing is not in the list (answered already, the Project gone) counts only once the computer has answered a `link.ping` sent
  after the press: right after the app is back it takes a dead connection for a living one, and an old list for the newest. When the person has gone on to another
  page, or 15 seconds have passed without a list, it opens nothing and says nothing.
- **What is typed stays.** While the person has something typed into a `Field` (`src/kit/typed.ts`), a press brings the app to the front and is dropped: they stay on
  that page, and the thing waits in the list. A field that is not `Field` or `Search` has to call `noteTyped` itself. `kept` says that the words outlive the page, as those of a question do: then a press leads away. `Search` needs none: the tab Projects stays as it is.
- **`nativePush.address()`** gives the device token and the key: what a computer needs to send. Both are secrets: over the link only, into no file and no log.
  Ask for it only once notifications are allowed: before that iOS says nothing, neither yes nor no. After 20 seconds the call fails and says so (`ios/DeviceToken.swift`). It asks iOS once the app is on the screen.

**Try it on your iPhone.** You need a push server with its address and the key of a sender ([push-server/README.md](../push-server/README.md)), and the app on the phone
(`npm run phone`, see "Work on it").

1. In the app: **Computers → Allow notifications**, and **Allow** in the question of iOS. You see: Notifications, "On".
2. On the Mac: `npm run push-check`. It asks for the address and the key of the sender and shows neither; `--address-file <file>` and `--sender-file <file>` read them from files.
   The app starts twice on the phone: keep it unlocked, with worfy on the screen, until the script says "This Mac can seal for the phone now". Ctrl+C is fine at any
   time: the script removes the file with the key from the phone first, and says so when it could not.
3. Close the app (swipe it away), lock the phone, press Enter on the Mac. You see on the phone: "worfy push check", "Push 1, sealed on this Mac at ...", and a 1 on the icon.
4. `b` and Enter sends one with a changed byte. You see: "worfy: something waits for you", and nothing else.

| You see | What it is |
|---|---|
| `the device token is missing: iOS gave no device token within 20 seconds` | step 1 is not done: iOS gives no token until notifications are allowed, and says nothing about it. When "On" stands there, the phone does not reach Apple's push service: try another network |
| `the key is missing` | the Keychain did not give it; the number after `status:` says why, `-34018` that the app is signed without its group |
| `the app wrote no file` | the phone was locked, or the app did not start. When it could not write, the log of the phone says why: Console on the Mac, `push-check` |
| `the file with the key is still on the phone` | the phone was locked when the script wanted to remove it: unlock it and open worfy once |
| only the general line for a good push | the extension did not start or had no key. After a restart: unlock the phone once |
| `200 gone` | Apple does not know the device token: `APNS_ENVIRONMENT` of the push server is not `sandbox` |
| `200 refused` | Apple did not take the push; the log of the push server says why. `Apple refuses the topic`: `APNS_TOPIC` there is not the bundle id of the app |
| `401` | the key of the sender is another one than the server knows |

A Simulator shows a push of `xcrun simctl push`, but does not start the extension for it (iOS 27.3, `mutable-content` set): it shows the general line.
So `uitests/` tries the permission and the press, the Swift tests the opening, and only a phone all of it.

## What stays on the phone

| Where | What | When the app is deleted |
|---|---|---|
| Keychain, only on this phone and only while it is unlocked | the phone's own key and id; of each computer its token, certificate, name and addresses | **stays**: iOS keeps it |
| Keychain, only on this phone, from the first unlock after a start | the key of the pushes. In a group of its own, `<bundle id>.push`, which the extension shares: it cannot reach the row above | **stays** |
| `seen.json` of the app, encrypted, in no backup | when each computer was last there, which ones removed this phone and what was left after "Forget" until the person has read it, when the app was last put away | goes |
| `home.json` of the app, encrypted, readable only while the phone is unlocked, in no backup | the last list of the Projects of each computer and until when it was the newest: names, states, the words of what waits. No line of a chat. Forget, Remove at the computer and the access Off delete what is of that computer | goes |
| `drafts.json` of the app, kept as `home.json` | what the person wrote to a chat and did not send, and a message on its way until its answer; the first message of a chat that is not begun yet, with its model and effort; what is filled in of a round of questions, and its answer on its way, which names the questions. No line of a chat. Forget and Remove at the computer delete what is of that computer, the access Off does not: it is nothing the computer showed | goes |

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
| `npm run push-check` | sends a made-up push to that iPhone, see "Pushes" |

`ios/` is written anew by each build: change `app.config.ts`, `plugins/` or `targets/`, never `ios/`.

**A phone of your own.** Write `mobile/local.json`, which git ignores:

```json
{ "bundleId": "com.example.me.worfy", "teamId": "<your Team ID>" }
```

Xcode has to know your Apple account (Xcode, Settings, Accounts). Neither value belongs into the repository. The account has to be a paid one: without it Apple
gives no right to receive pushes, and the app is not signed. Xcode registers a second id for the extension, `<your bundle id>.push`, by itself.

**A new screen.** Add its answers to `src/demo/home.ts`, or to `computer.ts` beside it when they belong to no Project, a test of it to `uitests/Tests/`, and look at it in both themes and with large text:

```sh
xcrun simctl ui "iPhone 17" appearance dark
xcrun simctl ui "iPhone 17" content_size accessibility-extra-large
```

With those letters two texts have no room beside each other: `useStacked` of `src/kit/theme.ts` says when the second goes under the first.

The app opens with a made-up computer when `WORFY_DEMO=1` stands in its environment; its pairing code is 123456. Other values show other states: `off`, `read`,
`away`, `two`, `found`, `stopped`, `cut`, `muted` (no notifications), `many` (20 Projects and 200 earlier chats), `long` (a chat of 1 MB), `lines` (a message and a file of 5,000 lines each), `talks` (an agent that does not stop), `asks` (each kind of request, `src/demo/needs.ts`), `closed` (a chat ends while its page is open), `queue` (Tickets of two computers, `src/demo/tickets.ts`), `still` (one of each thing that stands still), `late` (a list comes without its Asks), `there` (what waits is on the computer), `polls` and `polls-read` (rounds of questions, `src/demo/chats.ts`), `strange` (a kind this app does not know), `stumbles`, `maybe` and `plain` (a new chat is refused, stays without an answer, or has no models: `src/demo/new-session.ts`) and the rest of `SCENES` in `src/demo/computer.ts`.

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

- It shows the Projects and their chats, begins, reads and writes a chat, answers what waits, and stops and starts Autopilot. What is reviewed and accepted is
  answered on the computer: its pages come with their own tickets. A paused Schedule stays there: worfy lets no linked device resume one.
- A chat goes without files and pictures: they are named, not shown, and none can be sent.
- It does not show the section «What happens» of a Ticket that asks, nor opens the place a step names: both are on the computer.
- An answer that main refuses because the Masking settings cannot be read has no "Send as is" here: that is allowed on the computer only.
- "Start again" starts the one Epic the run was on. The phone does not see the rest of a queue, and offers no "Start anyway" when the Epic runs elsewhere.
- The history of a Project comes whole, with its title and time only shown for the newest 200: worfy has no channel for a part of it.
- On the road it does not learn a new port of worfy, which worfy takes only when its own was taken at its start: the person types the address once.
- worfy sends it no push yet, so after "Allow notifications" nothing comes but the pushes of `npm run push-check`. While the app is open a push shows nothing.
  The number on the icon stays as the last push set it: the app does not take it down yet.
- A pressed push whose computer cannot be reached leaves the person on the Projects without a word. The page that says so and offers "Try again" comes with tickets 08 and 10.
- No push has reached a phone yet. The app with the extension was signed and put on an iPhone on 2026-12-31, over the one before it, and its links stayed.
