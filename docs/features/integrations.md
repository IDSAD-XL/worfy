# Integrations

One Feature. An **Integration** is one account of one service — Jira and Confluence, Linear, Notion, Sentry, GitHub,
Figma or a custom MCP server — with a label such as «Jira — client A». worfy adds it, signs in to it and keeps the
sign-in on this Machine; a Project turns it on, and the Sessions of that Project get its tools as a server of worfy's,
without ever seeing the token. One service may have several Integrations, one per account, so two Jira sites of two
clients work side by side. This page covers the section Integrations of Project settings, Add integration with its
search and its rows from Claude plugins, Add to claude.ai for a service that is a claude.ai connector only, the two ways to sign in, the Tools filter and its price, Settings →
Integrations, Autopilot, Health check and a Linked machine. The chip «MCP n/m» that shows an Integration's row in a
running Session is on [MCP servers of a Session](mcp-servers.md); the MCP servers the user added to Claude Code are
there too. New to the terms: start with [Concepts](concepts.md).

## Integrations

### Behaviour

#### The catalogue

Add integration lists the services of the catalogue, each with the ways it signs in («Sign in», «API token»):

| Service | Signs in with | Note |
|---|---|---|
| Jira and Confluence | the Atlassian sign-in page; an API token (e-mail and token); a service account token | One site per sign-in: one Integration per site. The token works only when the organisation's admin turned token sign-in on (Admin → Rovo → Rovo MCP server → Authentication); the form says so and links the token page. |
| Linear | the sign-in page; a personal API key | |
| Notion | the sign-in page; a Notion MCP token | |
| Sentry | the sign-in page; a user auth token | |
| GitHub | a personal access token, or the token of the Project's `gh` account | Its sign-in page is closed to a client like worfy, so there is none. |
| Figma | the sign-in page only | Marked: Figma accepts only the clients of its own catalogue and may refuse worfy. |
| Custom server | the server's sign-in page, a token, a header of its own, or none | An `https://` address (`http://` only on this computer), or a command worfy starts on this Machine. |

Under worfy's own list, in a group «From Claude plugins», stand the remote MCP servers of the Claude Code plugin
marketplace `anthropics/claude-plugins-official`, read from a data file pinned to one of its commits. A row shows the
plugin's name and the description its authors wrote, unchanged, and under them the address of its server, as the
plugin wrote it, on one line (a long one ends in «…»); worfy's own rows show no address. The search does not look in
the address. A plugin of several servers has a row per server, named
«<plugin> (<server>)». Each such row is marked «from Claude plugins» in place
of its ways to sign in: when its form opens, worfy asks the server how it signs in: OAuth, a token, or no sign-in for a
public server (see «A row from Claude plugins» below). A row at a host worfy's list has shows only as worfy's row. The rows do not change
between releases of worfy: a new commit of the marketplace comes only with a new version.

A search field under the title («Search by name or description») finds a row by every word typed, in its name or its
description, without case, on this computer, never over the network; an Integration already on this Machine is found by
its label or its service. The window opens with the focus in it. The title, the search and Cancel stay in place, and
everything between them scrolls as one area; a new search starts it from the top, and «← Catalogue» comes back to the
same search. worfy's group stays above the group «From Claude plugins», with no mark. While a search is typed, a group
with no match has no heading; Custom server stays whatever the search. When nothing matches, a line says so and points
to Custom server, which takes any address.

Slack is not in the catalogue. A Slack server lets in only a Slack app registered with its own secret, and the
workspaces of the owner's clients do not allow such apps; Slack works through the claude.ai connector, one workspace
per claude.ai account, which shows under «From Claude Code» with its Allow. worfy never uses a browser's Slack cookie
tokens.

#### Add to claude.ai

Under worfy's list, a group «claude.ai only» holds the services that can only be a claude.ai connector; Slack is the
first and, for now, the only one. Its row has **Add to claude.ai** in place of a form: no Integration is added, and
worfy holds no sign-in for it. A line under the group names the Claude account of the Project the connector goes to —
its label, the e-mail and the organisation it was confirmed signed in as («Work · dev@example.com · Example Org»), or
«sign-in not confirmed in Settings → Vendors» — and holds the link **Browse Claude Marketplace**, which only opens
claude.com/marketplace in the browser: the Marketplace has no API, and worfy reads nothing from it. The search filters
this group like the others.

Add to claude.ai opens a step that names the account again and says what comes next. Its button runs Claude Code's
`claude mcp add --web <name> <server address>` with the folder of the Project's Claude account (`CLAUDE_CONFIG_DIR`;
none for the first account), with no terminal, then opens claude.ai in the browser, where the person clicks Connect and
signs in to the service under that account. A Claude Code that does not take `--web` yet
answers «--web isn't available yet» and exits with 1. On that refusal, or any other — no binary in the build, a
non-zero exit, no answer in 2 minutes — worfy opens the install link of a custom connector instead
(`claude.ai/customize/connectors?modal=add-custom-connector` with the name and the address filled in), and the step
says why. The install link only fills claude.ai's form in, in whichever account the browser is signed in to: the step
asks the person to check it is the Project's account before confirming. Claude Code's configuration does not change,
and worfy writes nothing.

A Project whose Vendor is Codex gets neither the group nor the link: a claude.ai connector never reaches a Codex
Session. Add to claude.ai is on the Project's machine only, like Add integration.

#### Adding an Integration

- **Project settings → Integrations** is a tab beside General. Its changes go to main at once: the tab has Close, not
  Save. A new Project shows «No Integrations in <Project> yet».
- **Add integration** opens the catalogue. An Integration of this Machine the Project does not use yet stands on top,
  under «Already on this Machine», with «Use in this Project»: it turns on here without a second sign-in.
- **The form of a service** takes a **Label**, unique on the Machine without regard to case («Jira — client A»), and the
  way to sign in. A token is the way picked when the form opens; the service's sign-in page is the second choice, and
  for Figma the only one. A row from Claude plugins asks its server first (below).
- **With a token** the form takes the token (for Atlassian's API token the e-mail too). For GitHub it also offers «The
  token of the gh account <account>», with the scopes `gh` reports for it; worfy keeps a copy, so after `gh auth
  refresh` or a logout the Integration keeps the old token until it is given a new one. While the Profile's account cannot
  be read there is no such offer: a line above the token field says why, a token can still be typed, and a sign-in
  with the gh account's token fails with the same reason. Saving checks the token with
  the service and then lists the tools: a refused token reads «Sign-in needed», any other answer is an error with the
  service's text, tokens hidden. A refusal from Atlassian is an error with the link to the admin's switch, since a right
  token the admin turned off cannot be told from a wrong one.
- **With the sign-in page** («Sign in with Atlassian», «Sign in with Linear»…) there is no token field: saving adds the
  Integration and opens the service's sign-in page in the user's default browser, where their logins, passwords and
  passkeys are. Meanwhile the form says where to finish it, with the buttons of
  [a sign-in that goes on](#a-sign-in-that-goes-on). When it failed, the last step says why and has **Use a worfy
  window**.
- **Closing the window** any way — Done, Cancel, Esc, a press outside it — reads the Project's list again, so an
  Integration added by then shows. Closing it does not end a sign-in or a check that is running: the Integration is
  already on the Machine, its row shows the sign-in that goes on or says `Sign-in needed`, and the list is read once
  more when the sign-in or the check ends. One that fails then says why in the row or under the list, with the
  Integration's label.
- **Something typed in the form** (a label, an address, a token, a variable) is not dropped by a slip: a press outside
  the window does nothing, and Cancel, Esc and «← Catalogue» ask «Close without saving your edits?» with Keep editing
  and Discard edits. Once the form is sent, Cancel and Esc close it without a question. Rename, Choose tools and the
  window of a token do the same; a token worfy has already kept is not asked about.
- **A custom server** takes an address and a way to sign in, or a command with its arguments and its environment
  variables. A variable marked Secret goes to worfy's secret store, not into the Integration's list.
- **Command takes the program alone**, and Arguments what stands after it, separated by spaces. An argument with spaces goes
  in quotes, which the program does not get: `"/srv/my files"`, `--dir="C:\My Files\"`. Quotes count at the beginning of an
  argument and after `=` or `:`; elsewhere they stay, as in `O'Brien` and `{"a":1}`. The `\` at the end of the lines of a
  pasted command goes. No shell reads them, so `$NAME` and `*` stay as they are. With a whole line in Command, such as
  `npx -y some-server`, the window says so, and **Move to Arguments** puts the rest of the line there, before what Arguments
  already has; nothing is added until the person presses Add. The window does not look at the disk: a path without
  quotes that has a space in it stays whole, and so does a line that begins with a variable (`LEVEL=info npx …`).

#### A row from Claude plugins

A row from Claude plugins does not say how it signs in, so its form asks the server. Until the answer comes, the form
reads «Asking the server how it signs in…» and Add is inactive. worfy sends the server's address an MCP `initialize`
without a token; asking registers no client and keeps nothing.

| The server answers | The form offers |
|---|---|
| 401, and its authorization server registers clients on the fly | «Sign in with <name>», picked, and a token as the second way. The sign-in is the same as for any service: the service's page in the default browser. |
| 401, and its authorization server has no registration of clients | Only the token field, with the reason: «The OAuth of this server lets in only the clients it knows, and worfy cannot register with it. Use a token, or add the server as a Custom server with a header of its own.» |
| 200 with an MCP answer to `initialize` (a JSON-RPC result naming the protocol version, in JSON or an event stream): a public server | Only «No sign-in»: no token field and no sign-in window. Add adds the Integration and lists its tools. |
| Anything else: a redirect (to a login page, say), a 200 that is not an MCP answer (an HTML page), a JSON-RPC error, a 401 without OAuth metadata | Only the token field. |
| Nothing: no answer within 15 seconds, or no connection | The error, naming the address, and the token field. |

Under the description, the form shows where worfy will connect: «Server: <address>», the full address, and «Plugin
page», which opens the plugin's page on GitHub, at the version the data file pins. Both stand there whatever the way
to sign in. The token field's hint says that the plugin page tells where to get a token; the token window of a later
sign-in has the same «Plugin page» button. A
sign-in through the service's page that the server refused adds: «The server may let in only the clients it knows:
Remove this Integration and add it again with a token, or as a Custom server.»

Once added, an Integration from Claude plugins keeps the way its server told (a sign-in page, a token or no sign-in) and is like any
other: a second one with another label for a second account, the same Project settings, and the same Sessions of Claude
Code and Codex. Its row in the section and in Settings → Integrations shows the server's name, not its key.

#### The section of a Project

Under «worfy integrations» each Integration of the Project has a row:

- **The label and where it is**: the site and the account the sign-in names, else the server's address (the host) or
  the stdio command. A sign-in through the service's page names no account and no site, so its row shows the address.
  A Basic token's e-mail is the account. «Also used in <Projects>» names the other Projects that have it on.
- **The status**: `Signed in`, `Sign-in needed` (with Sign in), `Error` with what the service answered, `Checking`.
  `Sign-in needed` adds that Sessions get «Sign-in needed» from its tools. While a sign-in goes on the row says
  `Signing in`. One that was cancelled or failed puts back what the row showed before Sign in was pressed, unless it
  cost the sign-in kept before: a code the service refused does, and the row says `Sign-in needed`.
- **The tools and their price**, «41 tools · ~9k tokens», or with a filter «12 of 41 tools · ~3k tokens». The price is
  counted after the Project's Tools filter, because that is what the Project's Sessions get in every request to the
  model.
- **The Tools filter**: All (the default), Read only — the tools the service marks read-only — and Choose… for a list
  of names. Read only is not offered for a service that marks no tool either way, and the menu says why. The first Start
  work of a Project in the Jira view turns All of its Integration Jira and Confluence to Read only, once, and the view says
  so; All set again by hand stays, and a list of names is never changed. An Integration removed and added again gets it
  once more, at the next Start work. A Project with epics In work from before gets the same at the next start of worfy.
- **Jira site**, a line under the rows: the one site the Project's Jira epics are read from, with **Change the site**, or
  **Choose the site** while two Integrations or a sign-in with several sites leave it open
  ([Which Jira site a Project works with](app-shell.md#which-jira-site-a-project-works-with)). Not there when there is nothing to choose.
- **Enabled** turns the Integration on or off in this Project only; off, the row says «Off in this Project».
  **Autopilot** («Available to Autopilot») is off for a new Integration.
- **On in**: «Projects that turn it on» (the default) or «All Projects». An Integration on in all Projects stands in
  every Project's section without being turned on there, marked «On in all Projects», tools All and Autopilot off; its
  tick is **Off here**, which turns it off in this Project only.
- **Accounts**: a line per Vendor, Claude Code and Codex, each All (the default) or the Vendor accounts ticked. A
  Vendor's line shows once it has two accounts or more on the Machine, or when the Integration is limited to some of its
  accounts already; with one account and All there is nothing to choose, and no line. Accounts
  is stronger than On in and than Enabled: an Integration not allowed for the Project's account of a Vendor is off for
  that Vendor's Sessions, and its row says why — «Off: not allowed for "Personal"» when it is off for both Vendors,
  «Off in Codex: not allowed for "Work"» when for one. Once a Vendor has two accounts or more on the Machine, one hint
  above the rows says that All lets a work Integration reach a personal account too. When All ticked takes a Vendor's
  line away, the focus goes to On in of the same row.
- **«…»**: Test (asks the service for the tools again; at `Sign-in needed` only while a token is kept, see below), Rename (the label changes on the whole Machine), Re-sign in
  and Sign in in a worfy window (only for an Integration that signs in through the service's page), New token… (only for one that signs in with a token, at any status), Sign out, Disable or Enable in this Project, and
  Remove from Machine…, which asks first when another Project has the Integration on, and then takes it out of every
  Project of the Machine.

**A token typed while the service was away** (no network, a 429, a 5xx) is kept, though nobody let it in yet. The first
time the service lists its tools with it in worfy's settings, the Integration is `Signed in`, after a restart of worfy
too. Restarted before that, the row says `Sign-in needed` with Test active in «…»: a success signs the Integration in
without typing the token again, a 401 leaves `Sign-in needed`. Test from a Linked machine shows the answer there and
records nothing here.

**Sign out** deletes the Integration's tokens; for one that signs in through the service's page it first asks the
service to revoke them, where the service has a revocation address, and clears the cookies of its sign-in window. It
erases the client worfy is registered as too, so it stays active at `Sign-in needed` while anything of the sign-in is
kept. Remove signs out first.

#### A sign-in that goes on

Sign in and Re-sign in open the service's page in the user's default browser. Until it is
over the row says «Finish signing in in your browser» and has three buttons:

- **Open again** opens the same page once more: a closed tab, another browser window.
- **Use a worfy window** ends the sign-in in the browser and opens one in a window of worfy's, titled «Sign in —
  <label>», which closes by itself once the service has given the sign-in. The window keeps cookies of its own for each
  Integration, so it is the way to a **second account of the same service**: the browser would sign in with the account
  it knows. It also helps when the service does not send the browser back to this computer. «…» has the same as **Sign
  in in a worfy window**.
- **Cancel** ends the sign-in. The row is as before it.

The browser's tab ends on a page of worfy's own that says whether the sign-in is finished, and worfy comes to the
front. A sign-in that failed says why in its row, with Use a worfy window beside the reason. The same lines stand in
Add integration, in Settings → Integrations and in the chip «MCP n/m». The section and Settings opened while a sign-in
goes on show it too; the chip shows only the ones started in it. One sign-in per Integration goes on at a time, on
whatever screen: when another screen chooses the other way, the one that started it follows the new one. The whole
sign-in has 10 minutes; one not over by then fails. A sign-in started while Sign out goes on begins once that is over;
until then its row says "Signing out first…" with Cancel alone, in the window where Sign out was chosen.

#### From Claude Code

Under the Integrations, «From Claude Code» lists the servers and claude.ai connectors of Claude Code with their
status, their source and Allowed or Not allowed, as Edit profile does; Allow writes the Profile's list `mcp.allowed` as
before. A Profile with no list shows the default one as allowed, as Sessions get it. The servers and their status come from
the newest Session of the Project on this Machine. Without one the group has only the Profile's list, with a line that says so. For a
Project on a Linked machine the group says that these servers show on the Project's machine.

- A server whose name is that of a service of the catalogue («claude.ai Atlassian», `linear`) has **Add as
  integration**: it opens Add integration on that service with the catalogue's address. So does the server of a Claude
  Code plugin the catalogue has a row from Claude plugins for, named `plugin:<plugin>:<server>` (or with `_` for `:`).
  The Profile's list does not change by itself.
- When such a server is allowed and an Integration of the same service is on in this Project, the row warns «Two <service>
  tool sets in this Project»: Sessions get both and may use the wrong account. It offers «Turn off <server> in this
  Project», which takes the name out of the Profile's list. While the server is not allowed, the row warns before Allow.

#### Settings → Integrations

Settings → Integrations lists every Integration of the Machine with its status, its service, Sign out and Remove, and
under them «Used in» (the Projects that use it), On in and Accounts; Remove asks first when any Project has it on. What
the service answered to an error stands on a line of its own. The status is the one a Project's section shows, as far as
worfy knows it without asking the service: a sign-in refused or an error met in a Session stands here too. An Integration that signs in through the service's page and
needs a sign-in or has an error has Sign in too, through the first Project that uses it, with the lines of
[a sign-in that goes on](#a-sign-in-that-goes-on). One that signs in with a token has New token… in the same two states. One no Project uses shows «Not used in any
Project»; one on in all Projects shows «All Projects» and names those that turned it off. On in and Accounts work as in
a Project's section, with the same hint once above the rows; an Integration none of the Machine's accounts is allowed for
says «Not available to any account: tick one under Accounts.» Entries a Project still keeps of an Integration the Machine no longer has (a Remove cut short) are named in
one line with Clean up. When the Machine's list could not be read (its file damaged or of another version, and set
aside), a line names the set-aside file and says Clean up waits: every entry would look removed.
The list is this Machine's in every window: in one that shows a Linked machine, Sign in, On in, Accounts and the other
buttons still work on this Machine, and the sign-in opens here.

#### In a Session

- A Session of the Project, its Orchestrator or a Session Node, on Claude Code or Codex, gets at its start the
  Integrations on in the Project — turned on there, or on in all Projects and not turned off there — that Accounts
  allows for the Project's account of the Session's Vendor, each as a server named after its label. A Session that worfy finds no Project for gets none. Terminal
  and Terminal AI run Claude Code with its own servers and get none.
- Each tool's description starts with the label («[Jira — client A] …»), so an agent with two accounts of one service
  tells them apart.
- A tool whose sign-in the service refused answers «Sign-in needed: <label>. Ask the user to sign in in worfy.», not
  silence. A refreshed access token needs no Restart of the Session.
- A tool of an Integration may take up to 10 minutes, in a Claude Code and a Codex Session alike; a service at an address
  that sends nothing at all for 5 minutes counts as a cut connection. When the connection to
  the service is cut before the answer, the agent hears of it at once: «<label>: the connection to the service was cut
  before its answer. The service may have run the call all the same: check before you repeat it.» The second sentence
  stands after every such failure, «No answer from <host>: <code>» too, but for a request that surely never went out —
  the host was not found, refused the connection or took too long to open it —, which says «Could not reach <host>: <code>».
  A certificate worfy does not accept says «The certificate of <host> was not accepted: <code>», and a TLS handshake that failed
  «No secure connection to <host>: <code>»: nothing went out there either.
- An error the service itself answers with reaches the agent in the service's words, the code -32000 too, which many services
  use for their own refusals: no word of a lost connection. After a -32000 the next call opens a new connection, for a service that
  lost the old one may answer so for ever.
- A refresh the service failed to answer — a 5xx, a cut connection, the 403 page of a proxy or a VPN, a page with no
  token — is not a refused sign-in; only an OAuth refusal is (`invalid_grant`, `invalid_client`, `unauthorized_client`): the tool answers «<label>: the sign-in could not be refreshed: … The sign-in is kept; try again
  later.», the row shows `Error`, and the next call that gets through puts it back to `Signed in`, with nobody signing in.
  A service may refuse in words of its own, which reads the same every time: the text says to sign in again if it goes
  on, with Re-sign in on the row or Sign in in Settings.
  The same text stands when the service refused a call (401) and the pages that tell where to sign in did not answer; with
  no refresh token kept there is nothing to try again, and the tool answers «Sign-in needed».
- Refreshed tokens the disk refuses to take — the secrets file held by an antivirus, a full disk — are used from memory:
  tools go on working, and worfy tries the write again a second later, then when it next reads them, at most once a second. Until a write goes
  through the file keeps the sign-in before the refresh whole, so quitting worfy before that may end in `Sign-in needed`.
  Sign out, Remove and a new sign-in take the tokens in memory away too.
- A new sign-in is kept whole or not at all: when the disk refuses it, or the service refuses its code, Sign in or Re-sign in ends with an error, and the
  sign-in before it, if there was one, goes on working.
- In the chip «MCP n/m» an Integration's row has its label and the source `worfy integration`; its Sign in is worfy's
  own, in the default browser, never Claude Code's or Codex's: the row then has the lines of [a sign-in that goes
  on](#a-sign-in-that-goes-on). An Integration the Project turned on after the Session started stands
  in the group «Enabled in this Project after this Session started.» with Restart Session, which restarts the Session
  with the same conversation and gives it the Integration. When other servers were not started either, they share the group:
  its heading is «Not started in this Session.» and each row says its own reason. That Restart is offered only to a Session a person is at.
  Details: [MCP servers of a Session](mcp-servers.md#integrations).

#### In Autopilot

An unattended Session gets only the Integrations «Available to Autopilot» of its Project; On in «All Projects» never
ticks it, and Accounts holds for Autopilot as for any Session. The set is read when the Session starts and is fixed for
the Wave: a change of the Project during the Wave does not reach it, and its rows offer no Restart. Autopilot never opens a
sign-in window: a refused sign-in answers the tool with «Sign-in needed», Health check gets a row, and the Run goes on by
its own rules for errors.

#### Health check

Health check has a non-critical row per enabled Integration of each Project whose sign-in the service refused or that
failed: «<label>: sign-in needed» or «<label>: <what failed>», tokens hidden. What failed is said by its true reason:

| What failed | The text | What the row says to do |
|---|---|---|
| The service refused the sign-in | «sign-in needed» | Sign in, for an Integration that signs in through the service's page; a new token otherwise |
| No answer: no network, a wrong address, a connection that was lost, a TLS handshake that failed | «Could not reach <host>: <code>», «No answer from <host>: <code>» or «No secure connection to <host>: <code>» | Check the network and the address, then Test; the sign-in is kept |
| The certificate of the service is not accepted: out of date, of an unknown issuer, of another host | «The certificate of <host> was not accepted: <code>» | Check the date of this computer and the address, and whether a proxy or a VPN stands between, then Test; the sign-in is kept |
| The command of a local server is not there | «the command "<name>" was not found»: the program alone, `npx` of a whole line typed as the command. When a whole line surely stands there, the message goes on: «the command is the program alone, and what stands after it goes in Arguments» | Install it, or add the Integration again with another command; for a whole line, add it again with the program alone in Command and the rest in Arguments |
| The token has a character a header does not take: a masked copy, a letter of another alphabet | «The token has a character that cannot be sent: copy it whole, not masked, and put it in again»; no request is sent | As for anything else: «New token…» |
| The service does not let the token in (HTTP 403) | The service's text | Another token, with «New token…» |
| Anything else | The service's text | Test again; then Sign in, or «New token…» if the service refuses the token |

No text carries a key of the Integration's address, nor its user and password. Turning the Integration off in a Project takes that Project's row away at once, and turning it on in another gives that one a
row. A sign-in that works again, or a Remove, takes the rows away.

#### On a Linked machine

- With read-only access the section shows the list and the status, and every control but Test in «…» is inactive (Test only reads the server's tools).
- With full access the ticks Enabled, Off here and Autopilot, the Tools filter, Rename, On in, Accounts and Sign in
  work. The sign-in opens on the Project's machine, in the default browser or the worfy window there, and the row names
  it: «Finish signing in in your browser on <Machine>».
- The link waits 30 seconds for an answer; a sign-in may take the person 10 minutes. The row goes on waiting for the
  same sign-in and never starts a second one; a sign-in refused or cancelled there says why here. A list of the tools
  that takes the service longer than the link waits comes too, up to the check's own limit of about two minutes.
- When the other Machine does not answer, the row says so by its name: that is not an answer of the service. When the
  Machine is back, the section reads the statuses again: a sign-in that still goes on there shows again, and one that
  was refused there meanwhile has its reason in the row.
- Add integration, a token, Sign out and Remove stay on the Project's machine: «On the Project's machine only: a token
  never crosses the link.»

### How it works

- **worfy stands between the Session and the service.** An Integration is an MCP server of worfy's whose tools are the
  service's. worfy main keeps the connection to the service — streamable HTTP, or the stdio of a process worfy starts
  itself — one per Integration and Machine, shared by every Session that uses it. A Claude Code Session gets the server
  inside worfy's process, like `worfy-canvas`; a Codex Session reaches it on worfy's endpoint on `127.0.0.1` with the
  Session's token. The service's token never reaches the agent's process: not its arguments, not its environment, not
  the files of Claude Code or Codex. A secret of the Integration that the service quotes back reads `[redacted]` in the
  answer's texts, the text of a resource, `structuredContent` and `_meta`, and in an error, a token refreshed on the open
  connection too. So does, in an error and in the answer of a tool that failed, a key that stands in the address, the
  arguments or the environment of a custom server: a password, the value of `api_key=…`, `--token …`, `x-api-key: …` or
  the like, what stands after `Bearer`, and a long mix of letters and digits, also one that ends with `=`; as the address
  has it (`%3D`) and decoded, inside a value in JSON, and inside an argument with spaces, such as `-c "npx some-server --api-key …"`. A word such as `true`, `none` or `local` is no key under any
  name. An
  argument of letters only, with no such name before it, is not known for a key. Two accounts on one address are two servers with two names, so the limit of one
  connector per service and account does not apply. While worfy is closed, the tools of the Integrations do not work.
- **A call that fails fails alone.** An HTTP error of the service — 403, 429, 500 — ends the call it answers, and the next
  call opens a new connection. The calls of other Sessions still running on the old one get their answers, and it closes
  after the last of them. worfy sends a call again only when the service answered that it forgot the session (404), so it
  did not run it: any other failed call may have run at the service, and whether to repeat it is the agent's to decide.
- **A cut answer ends its call.** A service may answer with a stream of events. When the stream is cut or closed before
  the answer, that call alone ends as failed, and so does a list of the tools. When the service marked its events with
  ids, worfy first asks it to go on from the last one; the call ends when the service does not resume streams or refuses
  the sign-in, after two failed tries in a row — an HTTP error, a redirect to another origin, no connection —, or when
  the resumed stream ends with nothing new.
- **Codex waits as long as worfy does.** Codex ends a tool call after 60 seconds unless told otherwise, so each
  Integration's server is given to it with a limit of 11 minutes, one more than worfy waits for the service. Codex's
  approvals of the calls stay as they are. A call the agent cancels while worfy still reads the list of the tools does
  not reach the service.
- **A server worfy started ends with its connection.** When an Integration is removed, when a new connection takes the
  place of an older one (after the last call on that one), and when the server did not get through `initialize`, worfy
  closes the server's input and gives it a few seconds to end. One still running then is killed with the processes found
  under it, and nothing else is; the servers of other Integrations go on. Quit and «Restart now» do the
  same to every server and wait for it, and for the ends that already go on. A process whose server had ended before that
  is not found and may stay; on Windows, one whose server ended by itself during the wait too.
- **The Machine owns it, the Project turns it on.** One sign-in serves every Project of the Machine that turns the
  Integration on. Which Integrations a Project uses, with their filter and the Autopilot tick, is worfy's own setting of
  the Project, not the Profile's.
- **One place decides what a Session gets.** An Integration reaches a Session of Project P under Vendor account A when
  it is on in P — P's own entry, or On in «All Projects» with no entry that turns it off — and Accounts allows A for the
  Session's Vendor; a Session without a person also needs «Available to Autopilot» in P. Accounts is a line per Vendor,
  since a list of Claude accounts says nothing about a Codex Session. The account is the one P names for the Vendor, as
  a Session goes on only under the account its Project uses. On in «All Projects» brings its tools into every Project's
  turns, the cost [ADR-0021](../adr/0021-mcp-servers-allowlist-in-profile.md) weighs; Off here and the Tools filter are
  the answer.
- **Secrets stay in worfy's data folder.** Tokens, the OAuth client and the secret variables of a stdio server are kept in
  a file only the user can read (0600, in a 0700 folder), as the secrets of the link are; the Keychain is not used, since
  the ad-hoc signature of each build would make it ask after every update. worfy writes nothing into the Profile, the
  repository, `~/.claude.json`, `.mcp.json` or Codex's `config.toml`, in Full mode and Silent mode alike.
- **The sign-in.** A token is checked with the service's `initialize`. A sign-in through the service's page is OAuth 2.1
  with PKCE, by the MCP SDK's client: it finds the service's sign-in server, registers worfy as a client once per
  Integration, and asks for the catalogue's scopes, or for those the server names when the catalogue has none. Each Integration's window has its own cookie partition, so a second
  account of one service does not pick up the first one's login; there the redirect to `127.0.0.1` is caught by
  the window, with no listening port. A sign-in in the browser comes back to a listener on `127.0.0.1` (RFC 8252) that
  takes one answer with this sign-in's own `state` and closes at once — on that answer, on Cancel, on another way chosen,
  on Sign out and at 10 minutes. An answer that comes later, or with another `state`, changes nothing. The page the tab
  ends on says how the sign-in ended in worfy's words, without the code, a token or a text of the service, and takes the
  code out of the address bar. The service names the address of its sign-in page, so worfy opens only `https://` (`http://` only on this computer). The listener's address is registered with its port, and later sign-ins listen on the same port again: a service may
  compare the address letter by letter. When another program has taken the port, or the client was registered by a worfy
  window, worfy registers another client. A service that refuses such an address at the registration is told as that,
  with the worfy window as the other way; one that shows an error on its own page is seen only by the person, so the row
  says what to do then. A service may forget the client worfy
  registered; its page then shows an error and never redirects back, at every sign-in. So a sign-in that ends without a
  redirect — cancelled, its window closed, or out of time — while no token of the Integration works throws that client away, and the
  next Sign in registers another. A client typed in by a person, not registered by worfy, goes only with Sign out. With
  tokens that still work, ending a Re-sign in changes nothing. The access token is refreshed inside the
  connection, one refresh at a time, because both services tried rotate the refresh token: a second refresh with the
  old one would lose the sign-in.
- **The catalogue is data in worfy's code.** worfy's own checked list is one file; the rows from Claude plugins are a
  data file a script writes from `.claude-plugin/marketplace.json` of `anthropics/claude-plugins-official` at one pinned
  commit, together with the files of each plugin that name its MCP servers. The app reads only that file and never asks
  the network for the catalogue, so a row cannot change its address on the user's computer by itself. A new commit is a
  run of the script and a pull request with review, like any change of the catalogue
  ([ADR-0111](../adr/0111-integrations-mcp-servers-worfy-runs.md#amendments), amendment of 2026-12-12). The script
  leaves out a server worfy cannot make an Integration of by itself: an address with a placeholder to fill in, a server
  over stdio or SSE only, an address that is not `https://` on the internet, a server with the OAuth client ID of
  another application, a second copy of an address already taken, and a server on a host of worfy's checked list,
  whose checked row stays. The repository is under Apache-2.0: its licence and a notice naming the repository and the
  commit go into the app's resources, in a folder `claude-plugins-official`.
- **A row from Claude plugins asks its server how it signs in.** Its catalogue row says the server decides, where worfy's
  rows list their ways. The question is the same discovery the OAuth sign-in runs itself: on a 401, the resource's
  metadata (from the `WWW-Authenticate` header or the well-known address) names the authorization server, and that
  server's metadata either has a registration endpoint (OAuth, as in point 4 of ADR-0111) or not (a server that lets in
  only the clients it knows, as Figma may refuse worfy). Metadata that cannot be read is no sign-in worfy can run, so
  the answer is a token. A server that answers `initialize` without a token needs no sign-in: the answer is a 2xx whose
  body is a JSON-RPC result naming the protocol version. A redirect is not followed, and a 200 that is a web page or a
  JSON-RPC error is no such answer, so a login page never passes for a public server. After Add the Integration keeps
  `oauth`, `bearer` or `none` as its way, so nothing further depends on where the row came from.
- **The filter cuts what the agent gets.** The proxy cuts `tools/list` by the Project's filter, and a call of a tool the
  filter left out is refused before the service. This is how the cost of tools in every turn, the reason of the
  Profile's list ([ADR-0021](../adr/0021-mcp-servers-allowlist-in-profile.md)), is kept for an Integration. The price is
  the length of the JSON of the tools' names, descriptions and schemas over 4, an estimate of the tokens. For the
  servers of Claude Code nothing on the screen promises that turning one off saves context: the warning about two tool
  sets is about the wrong account.
- **Names.** A server's name is the slug of the label: Latin letters, digits and `-`, at most 24 characters, so a tool's
  full name `mcp__<server>__<tool>` stays within the 128 characters Claude Code keeps. A conversation and «Always allow» know
  an account by the name of its tools, so among the Machine's Integrations a name leads to one account: the Machine gives
  an Integration its name once, when it is added, and keeps it in the list. Turning another Integration on or off, or
  removing it, changes nobody's name. A slug that another Integration of the Machine has or had, or one under worfy's own
  `worfy-…`, gets the first characters of the Integration's id: `jira-3f9a1c`. Rename gives a new free name when the
  label's slug changes. The name of an Integration removed or renamed goes to no other, so a new «Jira» after a removed
  one is not `jira`: «Always allow» given to the first does not reach it. A list from before names were kept gets them
  when worfy first reads it. The only owner of a slug keeps the slug. A slug of two or more goes to none of them:
  it went by the order of what a Project had on, so nobody can tell whose `jira` was. Each gets a part of its id, `jira`,
  `jira-2` and so on go to nobody, and worfy asks once more for what «Always allow» had let through. An Integration
  labelled «Jira 2» gets a part of its id next to a single «Jira» too: where Claude Code had a server `jira` of its own,
  that «Jira» was `jira-2`, and the list does not say where. So does each number that follows: of «Jira», «Jira 2» and
  «Jira 3» only the first keeps its slug. The number after a lone slug goes to nobody later either: a «Sentry 2» added
  next to a «Sentry» of such a list gets a part of its id. A rule of the user's settings for `mcp__jira-2__*` then has to
  be written for the new name. Not covered: a Claude Code that had servers `jira` and `jira-2` both, where «Jira» was
  `jira-3`; a «Jira 3» with no «Jira 2» in the list keeps that name. After a list set aside as damaged every new name has
  a part of the id, as the names it gave are not known; deleting the file set aside does not change that.
- **A server of Claude Code with the same name** keeps it: in a Session next to a `linear` of the user's Claude Code the
  Integration has a part of its id. At each start of a Claude Session worfy reads the names of those servers from Claude
  Code's files — the user's and the Project's in `.claude.json`, and each `.mcp.json` from the Session's folder up — and
  adds those the last MCP inventory found, so the first Session already starts so. The start waits two seconds at most for
  all the files; one that has not answered by then adds no names. A server turned off with `/mcp` holds its name too, as
  it may be turned on again. A `linear` added to Claude Code later, or known only to the inventory, takes the name at the
  next Restart, and a removed one gives it back once the inventory has run without it. Then the conversation's
  `mcp__linear__…` leads to another account: worfy remembers with «Always allow» whose server the name
  led to, so the first call that would have passed is asked about, everything allowed under that name is forgotten, and a
  line in the chat says where the name leads now. A rule for `mcp__linear__*` in the user's own Claude Code settings is
  not worfy's to change: Claude Code applies it to whichever server has the name. Two servers of Claude Code itself under
  one name are one to worfy: when a `linear` of `.mcp.json` comes later beside the one of `.claude.json` and Claude Code
  takes the other after a Restart, «Always allow» goes over to it.
- **Limits of a name.** A tool whose full name would still
  pass 128 characters is left out. A Codex server of the user's `config.toml` with the same name is replaced in that
  Session, and the chip's row says so.
- **Tools only.** The proxy passes tools — text, images and links to resources as the service gave them; the services
  tried declare no `resources` or `prompts`.
- **The Profile's list stays for the servers of Claude Code.** Integrations are not in `mcp.allowed`, the policy tier
  does not touch them, and no entry of the list becomes an Integration by itself
  ([ADR-0111](../adr/0111-integrations-mcp-servers-worfy-runs.md), the amendment of 2026-11-20 of
  [ADR-0021](../adr/0021-mcp-servers-allowlist-in-profile.md#amendments)).
- **A Linked machine never gets a secret.** Nor a key kept in the address or the command of a server: of an address it
  gets the scheme, the host and the port, of a command the program and the names of its environment variables, with
  `‹hidden›` in place of the arguments and the values. No change made there sends an address or a command, so the real
  ones stay as they are. The channels that read the list and the status are read channels; those
  that change the Project's use of an Integration are write channels; adding, a token and removing are local only.

### Implementation

#### Modules

| What | Where |
| ---- | ----- |
| The model and the catalogue | `src/shared/integrations/types.ts`, `src/shared/integrations/catalogue.ts`, `src/shared/integrations/plugin-catalogue.ts`, `src/shared/integrations/claude-plugins.json` |
| The import of the rows from Claude plugins; their licence and notice in the app | `scripts/import-claude-plugins.mjs`, `build/claude-plugins-official/LICENSE`, `build/claude-plugins-official/NOTICE`, `electron-builder.yml` |
| The catalogue row main adds from; the stand-in rows of the e2e (`WORFY_CLAUDE_PLUGINS_FILE`, a test override, not a setting) | `src/main/integrations/service-entry.ts` |
| The words of Arguments, and a whole line in Command | `src/shared/integrations/command-line.ts` |
| The Machine's list and secret store; the Project's field `integrations` | `src/main/integrations/store.ts`, `src/main/link/secrets.ts`, `src/main/projects/settings.ts` |
| Sign-in with a token, the `gh` account's token | `src/main/integrations/auth/tokens.ts` |
| Sign-in with OAuth, the listener and the page of the browser, its window, Sign out; how a row from Claude plugins signs in (`signInWayOf`) | `src/main/integrations/auth/oauth.ts`, `src/main/sign-in-windows.ts`, `src/main/window.ts` |
| The keys in an address, the arguments and the environment: hidden from a Linked machine and in errors | `src/main/integrations/private-parts.ts` |
| The proxy, the filter, the price | `src/main/integrations/proxy.ts` |
| The end of a request whose stream was cut before the answer | `src/main/integrations/cut-answers.ts` |
| The server names; the names Claude Code's files give its own servers; the answers of «Always allow» with their server | `src/main/integrations/server-name.ts`, `src/main/integrations/store.ts`; `src/main/vendors/claude/project-mcp.ts`; `src/main/agent/permissions.ts` |
| Which Integrations a Session gets: On in, Accounts, Autopilot | `src/main/integrations/session-set.ts` |
| A Claude Code Session's Integrations | `src/main/vendors/claude/query.ts`, `src/main/vendors/claude/mcp.ts`, `src/main/vendors/mcp.ts` |
| A Codex Session's Integrations and worfy's endpoint | `src/main/vendors/codex/mcp.ts`, `src/main/mcp/http-server.ts` |
| The chip's rows of an Integration | `src/main/integrations/rows.ts` |
| Health check rows | `src/main/integrations/health.ts` |
| Channels `integrations.*`; Add to claude.ai (`integrations.claudeAi`, `integrations.addToClaudeAi`) and its rows «claude.ai only» (`CLAUDE_AI_ONLY`) | `src/shared/ipc/integrations.ts`, `src/main/ipc/integrations.ts`, `src/shared/integrations/catalogue.ts` |
| The section, Add integration, From Claude Code, the price | `src/renderer/integrations/IntegrationsSection.tsx`, `src/renderer/integrations/AddIntegrationDialog.tsx`, `src/renderer/integrations/ClaudeServers.tsx`, `src/renderer/integrations/dialogs.tsx`, `src/renderer/integrations/model.ts`, `src/renderer/integrations/cost.ts` |
| The lines of a sign-in that goes on, shared by the section, Add integration, Settings and the chip | `src/renderer/integrations/sign-in.ts`, `src/renderer/integrations/SignInLines.tsx`, `src/renderer/session/McpChip.tsx` |
| The tab in Project settings; Settings → Integrations | `src/renderer/shell/ProjectSettings.tsx`, `src/renderer/settings/IntegrationsSection.tsx` |

**Data flow.** For a row from Claude plugins the form first calls `integrations.signInWay`, which main answers only
for a row whose server decides, by asking the row's own address. Add integration calls `integrations.add` and `integrations.setSecret` (which checks a token) or
`integrations.signIn` (which opens the browser, or the window with `via: 'window'`, and answers when the sign-in is over). `integrations.signInFollow`
answers how the one that goes on ends and starts none — for a screen that did not start it, and after a call the link cut
short; `integrations.signInOpenAgain` and `integrations.signInCancel` are its buttons, and `signingIn` in the lists of
statuses says that one goes on. The Machine's list goes to `<WORFY_DATA_DIR>/integrations/integrations.json`,
the secrets to `integrations/secrets.json` under `<id>:access`, `<id>:refresh`, `<id>:client` and `<id>:env:<NAME>`, and
the Project's entry `{ id, enabled, tools, autopilot }` to the `integrations` field of `<Project data folder>/settings.json`.
On in and Accounts are kept in the Machine's list (`onIn`, `accounts`; absent — «Projects that turn it on» and All) and
change through `integrations.setOnIn` and `integrations.setAccounts`. The server name is kept there too (`serverName`),
with the names that go to nobody any more (`retiredNames`). At a Session's start the query of the Vendor asks
`session-set.ts` for the Integrations on for the Project and its account of that Vendor, and asks the proxy for one
server per Integration. The proxy tells each change of status to the Health check rows and answers `integrations.status` and
`integrations.tools`.

#### Tests

| Test | Covers |
|---|---|
| `test/unit/integrations-catalogue.test.ts` | The services of the first version without Slack, GitHub on a token only, Figma marked, the Atlassian admin's condition; the rows from Claude plugins at a pinned commit under Apache-2.0, marked, asking the server, linked to the plugin. |
| `test/unit/import-claude-plugins.test.ts` | The import on a fixture marketplace: a row per remote server with a fixed https address, the rules that leave a server out, no host of the checked list twice, the data file's source and commit; the licence and notice in the build. |
| `test/contract/integrations-store.test.ts` | The list without a secret, the secrets 0600 in a 0700 folder, the unique label, Remove with its secrets, the secrets of an Integration replaced in one write or kept in memory, the Project's field, nothing written outside worfy's data folder; the server names: given once, kept over Rename and Remove of others, a list from before names, a damaged list and its file deleted. |
| `test/unit/integrations-auth-headers.test.ts` | The headers of Bearer, Basic and a header of its own, no token in an error. |
| `test/contract/integrations-token-auth.test.ts` | The token checked with `initialize`: right, refused, a 403 with the service's text, two Integrations on one address, the `gh` account's token; a row from Claude plugins on a server without OAuth: the token field, a server that does not answer, Add keeping the way told. |
| `test/contract/integrations-oauth.test.ts` | Discovery, one registration per Integration, PKCE and the resource, a refresh without a Restart and one refresh for ten calls, a refresh the service failed to answer, refreshed tokens and a new sign-in the disk refuses to keep, a client the service forgot, Sign out; how a row from Claude plugins signs in: OAuth with a registration of clients, a token without one, «No sign-in» for a server that answers `initialize` without a token (JSON or an event stream, its session ended), a token for a web page, a JSON-RPC error or a redirect. |
| `test/contract/integrations-browser-sign-in.test.ts` | Sign in in the default browser: a foreign `state`, a second answer and one after Cancel change nothing; Cancel, the other way, Sign out and the time limit close the listener; a refusal and an address the service does not take; the address registered with its port and used again; no code, state or token on the page or in the log. |
| `test/contract/integrations-over-link.test.tsx` | Two Machines over a real link that gives up before the person or the service is done: one sign-in followed to its end from the section and the chip, refused or cancelled there, a long list of the tools, a lost answer named by the Machine, the statuses and the reason of a refusal read again when the link is back. |
| `test/unit/integrations-oauth-redirect.test.ts` | The redirect of its own Integration and state, the window on the Integration's partition; the browser's listener, its one answer and its page. |
| `test/contract/web-policy.test.ts` | The sign-in window may go to the service's pages; new windows and permissions stay refused. |
| `test/unit/sign-in-windows.test.ts` | Every list of windows in main leaves the sign-in windows out. |
| `test/unit/integration-server-name.test.ts` | The slug of a label, a part of the id on a clash, the names a list from before names gives to nobody, «Jira 2» next to a single «Jira», a name of Claude Code's taken. |
| `test/contract/integrations-proxy.test.ts` | Two Integrations on one address each with its own data, one shared connection, a stdio server's secret in its environment, cancelled calls, an HTTP error to one call beside a call still running, a changed secret, a secret the service quotes back hidden. |
| `test/contract/integrations-cut-answer.test.ts` | A stream of the service that ends before the answer: cut or closed, the call ends at once and alone and is not sent again, an opening and a list of the tools too; a stream with event ids is resumed, and ends the call only when it cannot be; which failures say that the service may have run the call; a certificate or a handshake TLS refuses, and an error -32000 of the service itself. |
| `test/contract/mcp-http.test.ts` | worfy's endpoint for Codex: tokens, the edges of the transport, a cancel that comes while the tools are still listed, and one of an id used twice. |
| `test/contract/integrations-quit.test.ts` | The quit held until the stdio servers are gone: one that goes on after its stdin closed, with a process of its own, one still opening, one that ends by itself; no server started after the quit began. While worfy goes on: Remove of one Integration of two, also while its connection opens, a connection replaced after a failed call beside a running one, a server that failed `initialize`, a quit during a Remove; which processes are killed, a pid used again passed over. |
| `test/contract/integrations-claude-session.test.ts` | A Claude Code Session gets exactly its enabled Integrations next to `worfy-canvas`, the Profile's list untouched, Autopilot, Turn off for this Session, the row's source and label; two labels of one slug: the name after a Restart with one turned off, «Always allow» not reaching the other, the row with Restart; a server of Claude Code with an Integration's name, known before the start, after it, or added later: after a Restart its tools are asked about, with one line why. |
| `test/contract/integrations-codex.test.ts` | The Integrations of a Codex Session on the fake app-server, the filter on the endpoint, Codex's time limit of a tool, no token where Codex or a log sees it. |
| `test/unit/integrations-section.test.tsx` | The rows of each status, the Tools filter and its price, the ticks, the «…» menu, Remove's confirmation, Add integration closed with Esc, a press outside or Cancel, a failure after it, «two tool sets» and «Add as integration», a Linked machine; the lines of a sign-in that goes on with its three buttons, one closed or failed giving the row back, Test of a kept token; On in, Off here, «Off: not allowed for …»; Accounts hidden with one account and All, shown with two or when limited; the hint once; the focus on On in when All takes the line away; the tooltips of Off here and Autopilot. |
| `test/unit/add-integration-dialog.test.tsx` | The catalogue without Slack, «Use in this Project», the unique Label, the token fields, the reason when the gh account's token cannot be offered, a custom server over http and stdio; the search, in view while the one area under it scrolls, the two groups, the mark «from Claude plugins», no row at a host of worfy's list twice, the address on a row from Claude plugins and none on worfy's rows; the form of a row from Claude plugins asking main before Add, its full address with «Plugin page», its token field, the reason, «No sign-in» with no token field for a public server, a refused sign-in naming the other ways; the question over a typed form, here and in Rename, Choose tools and the token window; the group «claude.ai only» with the Project's account and Browse Claude Marketplace, none of it on a Codex Project, the step of Add to claude.ai and what opened. |
| `test/contract/integrations-claude-ai.test.ts` | Add to claude.ai against a stand-in of Claude Code: `claude mcp add --web` with the folder of the Project's account (none for the first account), the install link on a refusal or with no binary, the page Claude Code names when it takes `--web`, a run stopped at its limit (SIGTERM, then SIGKILL), a Codex Project, a Project whose account is gone and a service not «claude.ai only» refused, the account the hint names. |
| `test/unit/integrations-service-entry.test.ts` | The row main adds from: the data file's, or the stand-in file's of the e2e. |
| `test/contract/integrations-screen.test.ts` | The channels of the screen: the tools before the filter and the price after it, Sign out, the Machine's list with orphans and Clean up and the status the proxy knows, a token typed while the service was away and a restart, Remove from Settings, the `gh` account's token. |
| `test/unit/settings-integrations.test.tsx` | Settings → Integrations: the line of a set-aside list, Sign in through a Project that uses the Integration; On in and Accounts without a Project, «All Projects», an error on its own line; the hint once and the row no account is allowed for; in a window on a Linked machine every change goes to this Machine. |
| `test/contract/integrations-session-set.test.ts` | The table of what a Claude Code and a Codex Session get: On in, Accounts per Vendor, the Project's entry, Autopilot. |
| `test/contract/integrations-autopilot.test.ts` | Autopilot gets only the Integrations «Available to Autopilot», its set fixed for the Wave, no sign-in window. |
| `test/unit/integration-command-line.test.ts` | A line cut into words with quotes and `\`, also in a path of Windows; which line in Command is cut into the program and the rest, and which stays whole. |
| `test/contract/integrations-health.test.ts` | The Health check rows: non-critical, one per Project that has the Integration on, Sign in for OAuth, no token, back to OK. |
| `test/contract/integrations-linked-machine.test.ts` | Read only, full access with Sign in on the Project's machine, the channels never open to a Linked machine; no key of an address, an argument, a variable or a header in any answer there, the own window's records whole, the real key kept after a change made there; no other channel or event with an Integration's record. |
| `test/contract/integrations-key-in-address.test.ts`, `test/unit/integrations-private-parts.test.ts` | A key of the address or the arguments that a service quotes back: hidden in the errors of a call, the answer of a tool that failed, a token check and an OAuth sign-in; which parts are taken for a key. |
| `test/e2e/integrations.spec.ts` | Add integration on a stub server in the built app, two Projects on one address each with its own data, Sign in with OAuth in a stand-in of the default browser and in worfy's window, Restart giving a running Session the Integration, a refused refresh as «Sign-in needed» in the row and Settings → Health and «Sign in to use it here» in the chip; the search finding a row from Claude plugins, whose form asks a stand-in address on this computer; Add to claude.ai naming the Project's Claude account, and no such button in a Project on Codex. |
