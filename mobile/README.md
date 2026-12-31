# worfy on an iPhone

A remote control for the worfy of a computer: React Native and Expo, written in TypeScript with a small Swift module for the connection. The app
talks to a computer over worfy Link, as a second computer does, and keeps nothing but the key of that link. Why it is built this way:
`docs/adr/0135-react-native-and-the-shared-code.md`.

This folder has its own `package.json` and `package-lock.json` and is no part of the desktop app: a commit that changes only `mobile/` is not a
new Update and starts none of the jobs that test the window.

## What stands where

| Folder | What it holds |
|---|---|
| `src/screens/` | one file for each page; `src/App.tsx` puts them together |
| `src/kit/` | colours and sizes (`theme.ts`), text, row, card, button, field, page, sheet. A screen takes its parts from here |
| `src/link/` | `transport.ts` calls a channel of worfy and checks both sides of it; `computer.ts` holds which computer is linked and whether it is there; `use-computer.ts` gives it to a screen |
| `src/demo/` | a made-up computer inside the app, for the UI tests and the pictures |
| `modules/worfy-link/` | the Swift module: pairing, the encrypted connection, the key in the Keychain; `Tests/` are its own tests |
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

## Work on it

Once: `pnpm install` in the root, then `npm ci` here. The iPhone part needs a Mac with Xcode 27 and CocoaPods.

| Command, in this folder | What it does |
|---|---|
| `npm run check` | the types of the app |
| `npm test` | the tests in Node, two of them against the real link service of worfy; `npm test -- mobile/test/transport.test.ts` runs one file |
| `npm run bundle` | bundles the app and lets Hermes compile it |
| `npm run hermes` | the shared code in Hermes against Node; the first run downloads the engine, 25 MB |
| `npm run swift` | the tests of the Swift module |
| `npm run simulator` | builds the app and starts it in the Simulator "iPhone 17"; `npm run simulator -- "iPhone Air"` in another one |
| `npm run uitest` | the UI tests on the app that is in the Simulator. `SIMULATOR` names it, `SHOTS=<folder>` keeps pictures |
| `npm run phone` | builds the app, signs it and puts it on the iPhone connected to this Mac |

`ios/` is written anew by each build: change `app.config.ts`, never `ios/`.

**A phone of your own.** Write `mobile/local.json`, which git ignores:

```json
{ "bundleId": "com.example.me.worfy", "teamId": "<your Team ID>" }
```

Xcode has to know your Apple account (Xcode, Settings, Accounts). Neither value belongs into the repository.

**A new screen.** Add its answers to `src/demo/computer.ts`, a test of it to `uitests/Tests/`, and look at it in both themes and with large text:

```sh
xcrun simctl ui "iPhone 17" appearance dark
xcrun simctl ui "iPhone 17" content_size accessibility-extra-large
```

The app opens with the made-up computer when `WORFY_DEMO=1` stands in its environment; its pairing code is 123456. With `WORFY_HITCH=1` too the
app stands still for half a second after the first letter in a field, as a slow phone does: a UI test types into it so.

React Native 0.88.2 loses letters there by itself; `modules/worfy-link/ios/TypedText.swift` mends it for every field of the app. A new version of
React Native needs a look at that file.

## What it does not do yet

- It is linked by an address and a code typed by hand, and shows the name of the computer. The other pages come with their own tickets.
- The mathematics of the pairing (`P256Math.swift`) does not run in constant time. worfy-mobile ticket 03 replaces it.
- A computer that falls silent is noticed within about 30 seconds (a ping every 20, 10 for its pong), and the person presses "Try again": the app does
  not connect again by itself while it is in front. "Forget this computer" is told to the phone alone, so the computer still lists it. Ticket 03 too.
- It was never signed or put on a phone from this folder: only a Simulator ran it.
