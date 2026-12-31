# The push server

A small Cloudflare Worker between your computer and Apple. When something in worfy waits for you, the computer seals the text and sends it here; this server signs the request with your key of Apple and passes it on, and
the phone opens the text. It has no database and stores nothing. It is here so that the key of Apple lies on no computer where agents work. The app is not here and this folder is not in the app: a commit that changes only
`push-server/` is not a new Update.

What Apple and Cloudflare see is under "Who sees what".

## Does it work at all: before you pay Apple

Apple takes a push over HTTP/2 only, and Cloudflare does not say whether a Worker speaks it. On 2026-12-30 one did: `npm run try-apns` ended with exit code 0 and Apple's own answer, `403 MissingProviderToken`. One command finds out whether that still holds; it needs no account at Apple. A first server was deployed by the steps below on 2026-12-31, for Sandbox.

You need Node.js 24.2 or newer and an account at Cloudflare (the plan Free is enough). Commands go into Terminal, in the folder `push-server/`.

1. Run `npm install --global cf`, then `npm ci`. You see twice: `added … packages`. Warnings about `allow-scripts` change nothing.
2. Run `cf auth login`. You see: a page of Cloudflare in the browser. Compare its code with the one in Terminal and approve. The account needs a `workers.dev` subdomain: another Worker of yours has made one, or Workers & Pages in the dashboard asks for its name.
3. Run `npm run try-apns`. It puts a small Worker into your account, asks Apple through it once without a key, and deletes it, also when something fails or you press Ctrl+C. It takes up to five minutes.
   If it cannot delete it, it prints the command that does. After closing the window in the middle run that yourself: `cf workers delete worfy-push-try`.
4. You see: `Yes: Apple answered 403 MissingProviderToken`. Apple itself has refused a request without a key, so requests arrive. Go on below.
   `No: …` instead: run it once more. If it stays so, this server is of no use, and the computer has to send the push itself.

`cf dev` cannot answer this: it runs the Worker on your computer, where another program makes the connection.

## Set it up, once

You need a paid membership in the Apple Developer Program, as the Account Holder or an Admin. Never send a key to anybody, not in a chat either.

**The key of Apple**

1. Open https://developer.apple.com/account/resources/authkeys/list and press **+**. You see: a form with **Key Name**.
2. Enter a name, tick **Apple Push Notification service**, press **Configure** beside it. You see: a choice of the environment and of the type of the key.
3. Choose **Sandbox** for an app you put on the phone from Xcode, **Production** for one from TestFlight. Choose **Topic Specific** and your app; **Team Scoped** works too, and opens all your apps to whoever has the key.
4. Confirm, then press **Download**. You see: a file `AuthKey_<Key ID>.p8` in Downloads. Apple gives it once. Put it into your password manager.
5. Note the **Key ID**, 10 letters and digits, on the page of the key, and the **Team ID**, 10 as well, at https://developer.apple.com/account under Membership details.

**The key of your computer**

6. Run `openssl rand -hex 32`. You see: 64 letters and digits. That is the key worfy sends with. Put it into your password manager.
7. Run `read -rs SENDER_KEY`, paste the key, press Enter. You see: nothing, so that it stays on no screen and in no history.
8. Run `printf %s "$SENDER_KEY" | shasum -a 256 | cut -c 1-64`. You see: 64 others. That is the hash: the server gets it and not the key, so nobody can read the key from the server.

**The first deploy**

9. Run `grep -v PRIVATE ~/Downloads/AuthKey_<Key ID>.p8 | tr -d '\n' | pbcopy`. You see: nothing; the key of Apple is on the clipboard, as one line.
10. In the folder `push-server/` run `touch .dev.vars && chmod 600 .dev.vars && open -e .dev.vars`. You see: an empty file in TextEdit, which only you can read. (`open -e` is of macOS: on another system open the file in any text editor.)
    Write these six lines into it and save. Git leaves this file out. The values stand here and not in a command, which Terminal would remember, and not in the code, which is public.

    ```
    APNS_KEY=<paste: one long line>
    APNS_KEY_ID=<the Key ID>
    APNS_TEAM_ID=<the Team ID>
    APNS_TOPIC=<the bundle id of the app, com.example.app say>
    APNS_ENVIRONMENT=<sandbox or production, as in step 3>
    SENDER_KEY_HASH=<the hash of step 8>
    ```

11. Run `npm run check`. You see: no line with `error`.
12. Run `npm run deploy -- --secrets-file .dev.vars`. You see at the end: the address, `https://worfy-push.<name>.workers.dev`. Do not commit it to the repository. (`cf` prefers a value of your Terminal to the one in the file: none of the six names may be set there.)
13. Run `rm .dev.vars ~/Downloads/AuthKey_<Key ID>.p8`. The server has the six values now, and nobody can read them back, you neither.

**Check it, without a phone**

14. Run this in the same Terminal, with your address:

    ```sh
    curl --silent --show-error --include --user-agent worfy/by-hand --header "Authorization: Bearer $SENDER_KEY" \
      --data '{"device":"0000000000000000000000000000000000000000000000000000000000000000","text":"dGVzdA==","kind":"normal"}' \
      https://worfy-push.<name>.workers.dev/v1/push
    ```

    You see: `{"result":"gone"}`. Apple knows no such phone, and has taken your key to say so. For any other answer see "When it does not work".
15. Run `unset SENDER_KEY`. With the app on a phone, `npm run push-check` in the folder `mobile/` sends it a real push ([mobile/README.md](../mobile/README.md), "Pushes").
16. In Workers & Pages → `worfy-push` → **Observability** look at a record, once there is one: the Worker writes one only when something went wrong. You see: no headers of a request (`cf-connecting-ip`, `authorization`).
    If it has them, set `logs: { enabled: false }` in `cloudflare.config.ts` and deploy again.

A later deploy is `npm run check`, then `npm run deploy`. Without `--secrets-file` it leaves the six values as they are.

## Change a value

`cf workers secrets update <NAME> --worker worfy-push --type secret_text`, and paste the value when it asks. You see: `Updated`.

- **From Sandbox to Production**, when the app comes from TestFlight: a key for Production (steps 1 to 5 and 9), then the three values `APNS_KEY`, `APNS_KEY_ID`, `APNS_ENVIRONMENT`. In between the server answers `refused` or `gone`, and the
  phone gives its device token anew when it next connects.
- **The computer's key is lost or somebody else has it**: steps 6 to 8, then `SENDER_KEY_HASH`. The old key ends with that.
- **The key of Apple is in the wrong hands**: make a new one, set `APNS_KEY` and `APNS_KEY_ID`, then revoke the old one on the page of step 1.

## Take it away

1. Run `cf workers delete worfy-push`. You see: a question; answer yes. The address answers no more, and the six values are gone with it.
2. On the page of step 1 above open the key and press **Revoke**. You see: it is not in the list. Nobody can send with it now, whoever has the file.

Nothing else is left: there is no database.

## When it does not work

| You see | It means |
|---|---|
| `401` | the key is wrong, or `SENDER_KEY_HASH` holds something else than its hash, the key itself for example |
| `{"result":"refused"}` | something is wrong here. The log says what: `APNS_… is missing or wrong`, `Apple refuses the key`, `… it belongs to the other environment`, `Apple refuses the topic` |
| `{"result":"gone"}` for a real phone | the app was removed or has a new device token; or `APNS_ENVIRONMENT` is not that of the app: a token of the sandbox is unknown to production |
| `{"result":"later"}` | Apple has no time or did not answer, or this phone had 60 pushes in a minute. `retry-after` says for how many seconds to wait |
| `sent`, and nothing on the phone | Apple took it and promises no more. Look at the settings of notifications on the phone |
| a page with `error code: 1010` | Cloudflare refuses some default `User-Agent` headers before the Worker runs. A client names itself: `worfy/<version>` |

The log is in Workers & Pages → `worfy-push` → **Observability**.

## Requests

`POST /v1/push`, with `Authorization: Bearer <the key of the computer>`:

| Field | What |
|---|---|
| `device` | the device token, 64 to 200 hex digits |
| `text` | the sealed text in base64, at most 3072 characters. The standard alphabet (`+` and `/`) with `=` at the end, not base64url: with `-`, `_` or a missing `=` the answer is `400 {"field":"text"}` |
| `kind` | `normal`; or `urgent`, which may come through a Focus when the app has the right to Time Sensitive Notifications |
| `collapse` | may be missing. At most 64 letters, digits, `-` and `_`. A push with the same mark takes the place of the one before it. Apple sees it: a hash with a key, never a name |

| Answer | What the computer does |
|---|---|
| `200 {"result":"sent"}` | nothing: Apple has taken it |
| `200 {"result":"gone"}` | forgets this device token |
| `200 {"result":"later"}`, with `retry-after` in seconds | sends it again after that time, if it still matters. With the same `collapse`: without an answer of Apple the first one may have arrived |
| `200 {"result":"refused"}` | does not send it again: the server has to be put right |
| `400 {"field":"text"}` | the name of the field that is wrong, never its value; `body` for a body that is no JSON or has a field too many |
| `401`, `404`, `413`, `500` without a body | not the right key; another path or method; over 4 KB; a failure here |
| `408` without a body | sends it again: the body did not arrive whole in 10 seconds, and Apple was not asked |

- The order of the checks: path, key, size, fields, limit, Apple. Nothing of a body is read before the key is right.
- An account with the plan Free has 100,000 requests a day for all its Workers together, `worfy-insights` among them, and a refused one counts too. Whoever knows the address of one of them can guess the other, because only the first word differs. So the
  address is no secret and protects nothing: the key of the sender does. A stranger can use up the day's requests, and then neither server answers until the next day; they can neither send nor read a push.
- The limit is 60 pushes a minute for one device token. Cloudflare counts it without a database, for each of its locations apart and not exactly.
- `retry-after` is 900 when Apple has a fault of its own (it asks for 15 minutes), 1200 when it has seen too many new signatures, and 60 otherwise: too many pushes, no answer, or a refusal that passes by itself (an expired signature, a connection that was idle or belongs to another key).
- The signature for Apple is made once in 50 minutes and kept in the memory of the Worker. Cloudflare may run several at a time, each with a signature of its own.
- Without an expiration of ours Apple keeps a push for a phone that is off for 30 days at most, and only one for the app, usually the last.
- Who may send is decided in one place, `src/sender.ts`: one computer owner with one key today.

## Who sees what

| Who | Sees | Does not see |
|---|---|---|
| this server | the device token, the kind and the mark, the IP address of the computer, the time, the size | the text, the Project, the command |
| its log | that a push failed, when, and why in a few words of its own | the device token, the IP address, the size, the key, the words of Apple |
| Cloudflare | what passes through its network, as with every site it serves; for the limit a hash of the device token | the text |
| Apple | the device token, the app, the kind and the mark, the time, the size, the line `worfy: something waits for you`; and that the request comes from a Worker of yours | the text, the IP address of the computer |
| the locked phone | the opened text, unless iOS is told to show no previews | |

`invocationLogs: false` in `cloudflare.config.ts` stops Cloudflare from logging the headers of requests, which it does by default. Leave that line in. It is about what is kept. Whoever is signed in to your account
at Cloudflare can still watch requests live, with `cf observability tail` or `wrangler tail`: with their headers, so with the IP address of the computer; the value of `Authorization` is shown as `REDACTED`. The server cannot tell a sealed text from an open one: to seal it is the computer's part.

## Work on it

No account is needed.

```sh
npm ci
npm run check       # types
npm run dry-run     # builds, sends nothing
```

The tests run with those of the app, from the root of the repository, and need nothing from this folder's `node_modules`: `pnpm test test/contract/push-server.test.ts`. They call the Worker over `test/apple.ts`, a small Apple in the
same process that checks the signature as the real one does. `npm run dev` runs the Worker on this computer, but with the values of a `.dev.vars` it asks the real Apple.
