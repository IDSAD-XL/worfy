# Link

Two Features. **Machine** is this worfy as the link knows it: an id, a name, a key and a certificate, all tied to one
data folder. **Linked machine** is another Machine connected to this one by a 6-digit code, whose Projects can be
opened from here when it allows that. Terms are explained in [Concepts](concepts.md).

## Machine

### Behaviour

A Machine is one worfy data folder, not one computer. A dev build and the Stable copy on one Mac have different
folders, so they are two Machines and can be linked to each other.

**Identity.** The first start over a data folder creates the Machine: an id, a name, a private key and a certificate.
The folder keeps them. The name is the computer's name without its domain, for example `someones-mac`. An
unpacked build adds ` (dev)`, because otherwise the two Machines on one Mac would show the same name. A narrow row
cuts the name itself and keeps `(dev)` visible. The interface has no action that renames a Machine, and a later rename
of the computer does not change the stored name.

**Projects.** A Project lives on exactly one Machine: its folder, Sessions, worktrees and Gate are there. One folder
that is connected on two Machines is two Projects, each with its own Canvas and Layout. Moving a Node in one does not
move a Node in the other.

**Listening.** A Machine with no Linked machine has no open port. The link server listens only while it has a reason:

| Reason | How long |
|---|---|
| At least one Linked machine | Until the last one is removed |
| "Link a machine" is open in a window of this Machine | Until the last such window closes it, or too many attempts fail |
| This Machine is linking itself to another one | For the length of that attempt, so the other side learns a port that answers |
| A Machine was removed here and has not answered that | Under two minutes (`REFUSE_REMOVED_MS`), the longest time between two dials of the other side. The server only refuses: nobody can link or connect, and Bonjour does not announce it |

**The port.** The operating system picks a port on the first listen. worfy keeps it and asks for it again on the next
start, so a Linked machine finds this one where it was. If that port is taken, the system picks a new one, and the new
one is kept from then on. The server listens on every interface. A port that cannot be taken or a key that cannot be
read never stops worfy. The other parts of the app work, and "Link a machine" shows the reason.

**The Machines section.** "Machines" stands at the foot of the sidebar's rail; its icon has the dot of the Linked
machines. It lists the Linked machines, with "Link a machine…" under the list. The switches of the link are in
Settings → Machines. Both are described under [Linked machine](#linked-machine).

### How it works

- **A Machine belongs to a data folder.** The first check of the link had to work with a dev build and the Stable copy
  on one Mac, so a Machine cannot be recognised by its computer's name, and two worfy cannot share a port
  ([ADR-0052](../adr/0052-machines-and-linking.md), [ADR-0023](../adr/0023-separate-data-roots-packaged-and-dev.md)).
  The roles host and client belong to one connection. Any computer plays both; an iPhone is only a client.
- **Self-signed certificate, no certificate authority.** The certificate is ECDSA P-256, valid for 20 years, and
  starts a day in the past. Trust rests on the fingerprint remembered at linking, so no root certificate is installed
  anywhere.
- **A lost key makes a new certificate under the same id.** A key that is missing or does not fit the certificate is
  replaced at the start, with a warning in the log. The Linked machines then see "Certificate changed" and have to
  link again.
- **The secrets are a plain file.** The private key and the tokens this Machine presents to others are needed as they
  are, so they cannot be hashes. `link/secrets.json` in the data folder is written with mode 0600 in a folder with
  mode 0700, the way ssh keeps its keys. Electron's safeStorage is not used: on macOS it keeps its key in the Keychain
  under the app's code signature, and worfy's ad-hoc signature changes with every build. Windows uses the same file,
  not DPAPI.

### Implementation

| What | Where |
|---|---|
| Id, name, certificate; `link/machine.json` | `src/main/link/identity.ts` |
| The secret store; `link/secrets.json` | `src/main/link/secrets.ts` |
| The Linked machine row of Health check | `src/main/link/health.ts` (tests: `test/contract/link-reconnect.test.ts`) |
| The service: reasons to listen, the port, the app's link and its stop on quit | `src/main/link/service.ts` |
| Start and quit in the app | `src/main/index.ts` |
| The data folder | `src/main/storage/paths.ts` |

The files of a Machine are in `<data folder>/link`: `machine.json`, `secrets.json`, `linked.json`, `settings.json` and
the journal `link.log`. `src/main/link/service.ts` also reads three environment variables for tests: `WORFY_LINK_HOST`
(the one address to listen on), `WORFY_LINK_BONJOUR=0` (Bonjour off) and `WORFY_LINK_INTERFACES` (the machine's
interfaces, in an unpacked build only).

Tests: `test/contract/link-server.test.ts` (when the server listens, the certificate over real TLS),
`test/unit/link-secrets-write.test.ts`. `test/contract/link-bench.ts` runs several services over temporary data
folders in one process.

## Linked machine

### Behaviour

#### Linking

1. Open "Link a machine…" on both worfy. Each shows its own six-digit code and its addresses.
2. On either one, pick the other worfy from the list, or type its address as `host:port` and press Next.
3. Type the code the other worfy shows, then Link.

Both windows then say `Linked with <name>`, and each Machine lists the other under Machines. The link works both ways,
so the second side does not link again. The window lists a Machine that is already linked as "Already linked", with no
way to link it, and says which switch to turn on over there. A new link starts with access Off on both sides.
Collapsing the sidebar (⌘B) leaves the window open with the address and the code typed in it.

**The addresses.** The window shows this Machine's local-network addresses and its Tailscale ones, which have a mark.
While "Link through Tailscale" is off the server takes nobody over those: they come last, and the tooltip of the mark
says to turn the setting on. A public address, IPv6 or IPv4, is not shown: the server drops a peer that comes over it.
After a change of network an open window shows the new addresses, 5 to 10 seconds later (see
[Reconnect](#reconnect-change-address-remove)). A change of IPv6 addresses alone shows with the next code.
A name typed instead of an address may resolve to several. worfy dials the local ones, and the Tailscale ones while the
setting is on, one after another, until one answers. A name with no such address is dialled at all it has.

**The list.** Bonjour searches while the window is open and shows the worfy it finds on the local network, without
this Machine; the Machines already linked get their own "Already linked" rows. It keeps at most 64 announcements. An
announcement is a claim and not a proof. "Two addresses" marks two announcements that claim one Machine id at
different addresses, one of which is not that Machine. "Other version" marks a worfy of another link protocol, which
linking will refuse until both run the same version.

**The code.**

| Rule | Value |
|---|---|
| Length | 6 digits |
| Life of a code | 2 minutes, then a new one appears by itself |
| A code is burnt | By the first exchange message of any attempt, also a failed one; a new code then appears |
| Attempts at one time | One; a second gets "another Machine is linking right now; try again in a moment" |
| Wait for each step of the exchange | 15 seconds |

A wrong code gives "the code did not match, or the connection to the other Machine was intercepted; nothing was
linked".

**Too many failures.** Each attempt is one guess at one code, and an attempt that ends before its first message counts
too. 10 failures in a row close linking for that opening. 10 failures within a sliding hour, counted across every
opening and every address, close linking and pause it until the oldest of the ten is an hour old. During the pause:

- The window says `Linking is paused until <time> after repeated failed attempts. Restart worfy to link sooner.`
- The Machine shows one notification with the count and the addresses the attempts came from.
- A worfy that tries to link during the pause learns that linking is paused, and not until when, if this Machine still
  listens, as it does while it has a Linked machine, is linking to another one itself, or for up to two minutes after
  "Remove". Otherwise the port is closed, and it gets "could not reach".
- When the pause ends, an open window opens linking again by itself.

The count is kept in memory, so a restart lifts the pause. Machines already linked are not affected.

**Other refusals.** These store nothing either: the address of this Machine itself; a Machine id already linked here
with another certificate, with a text that asks to remove it first; a worfy of another link protocol, with a text that
names both versions.

**Closing the window.** Close, Esc or a click outside closes the window. Linking stays open while any window of this
Machine has it open. When the last one closes, an attempt in flight is cut off and stores nothing, on the side that
shows the code and on the side that types it, also while the address is still dialled. When the side with the code has
stored the link by then and the typing side has not, the first one drops it again. If the two were linked before, that
earlier link then ends on both sides too, because the new one had replaced it. A link both sides have stored stays.

#### An iPhone

An iPhone with the worfy app can be a Linked machine. It has the same code, the same certificate check, the same access
levels, Off at first, and the same Remove as a computer. It is a screen without Projects of its own: it connects by itself while
worfy is open on it, and leaves when that is closed.

- **It is linked from the iPhone.** Open "Link a machine" here. In its own network the iPhone lists this computer by name;
  elsewhere type the address shown here. Then type the code. The iPhone
  shows no code and needs no port. The window then says `Linked with <name>. Choose what this iPhone may do in Settings →
  Machines.`
- **worfy does not call it.** No dial, no Bonjour search, no question about its Autopilot runs or about what waits on
  it, no wait for it at the start, and it is not offered as the second computer of the Assistant. Projects
  in the sidebar has no group for it, "Add project" does not list it, and the Command palette has only "Remove
  machine…" for it.
- **Its row in Machines** says `iPhone`, and while it is away `iPhone, last connected 5 min ago`, counted from its
  last answer. Offline is its usual state and not a fault. It has Remove, without Reconnect and Change address….
- **It learns the addresses of this computer.** Once connected it gets the local-network addresses and the Tailscale
  ones, and gets them again when they change, so an iPhone linked at home finds the computer on the road too. No other
  Linked machine gets that list, and no log has it. "Link through Tailscale" has to be on here for a connection over
  Tailscale; the iPhone has no such setting. When the port of worfy was taken at its start and the system
  picked another, the iPhone finds the new one by itself in the network of this computer. Known limit: on the road it does not.
  It stays Offline until it is back in this network, or until the new address is typed on it ("Change address"): worfy does not call it.
- **A drop of less than ten seconds goes unnoticed**, as between two computers: the iPhone goes on where it was. After a longer one it reads
  again. While worfy is in front on it, it keeps trying, and it says which it is: not reachable and when it was last there, asleep, access off, read
  only, or one of the two needs an Update.
- **Forgetting works from both sides.** Remove here deletes the key on the iPhone the next time it connects. "Forget this computer" on the
  iPhone asks first and takes it off the list here. When this computer cannot be reached then, the iPhone says that it stays in the list here until it
  is removed. Linked again, it is the same iPhone, not a second one.
- **An app that was deleted** leaves its links on the iPhone, for iOS keeps them. Installed again, the app names the computers and asks: go on with
  them, or delete them and link anew.

- **It shows the Projects of all its computers in one list**, from Read only on: first those where something waits for you,
  then those that work, then the quiet ones. Each row says what goes on, how many things wait and when something last moved.
  A search finds a Project or an open chat by its name. A Project opens with its Autopilot, its Orchestrator and its chats: what
  needs you, what works, what is earlier (the newest 200). A Project that is kept on this Machine only is not in the list.
- **It stops and starts Autopilot**, with Full access: Stop, Stop now, Start again, Resume and Discard, each after a second question.
  A press waits until this computer has answered, and what did not work is said in words: that the Epic runs on another
  Machine, why a run could not be discarded, or that the connection was lost and nobody knows whether the press arrived.
  "Start again" starts the Epic the run was on, not the rest of a queue: all that is left of it, in the default run mode set on
  this computer. With Read only the iPhone has no such buttons.
- **Without a connection it shows the last list**, pale, with the time the computer was last there. When this computer is there
  and cannot read a newer one, the page of a Project says why and of when the list is, and Autopilot cannot be told anything
  until there is a new list. Earlier chats that could not be read are read anew by "Try again". The list is in a file that iOS
  encrypts and opens only while the iPhone is unlocked. It holds the names and states and the words of what waits, masked as
  everything for a Linked machine, and no line of a chat. Off, Remove here and "Forget this computer" delete it, the first two as
  soon as the iPhone hears of them. An iPhone that never connects again keeps it.
- **A chat is read there from its end**, from Read only on, and goes on live: what was said with its lists, tables and code, the
  steps of the agent as one line that opens, its subagents, and under its last line what it asks: a permission and a question with their
  answers, anything else as a row "Waits for you". "Load
  earlier" reads what came before. After a lost connection
  the chat is as here again: nothing is missing and nothing stands twice.
- **A poll is answered in its chat**, with Full access: every question with its options, the advice at the one it names, a
  field for your own words, "Yes to all advice" and one button that sends it all as one message, as in worfy. What is filled in stays
  with its chat as an unsent text does, also when the app ends. Before the answer goes the iPhone reads the chat once more: a
  poll that was answered here or replaced meanwhile says "Already answered" and gets nothing, and what was filled in stays in
  sight. It sends only to the poll this computer names among what waits; a copy of a poll gets no answer. "Open the chat" of a
  poll in Overview leads straight to it. When it begins further up, the chat reads on by itself, 4 MB at most, and says so when it
  did not find it. With Read only the questions are there, and no button and no field.
- **It writes to a chat**, with Full access: to a Session and to the Orchestrator. "Continue" starts a closed one again. A text
  that is not sent stays with its chat, also when the app ends. What this computer refuses comes back into the field with the
  reason. When the connection is lost before the answer, the iPhone sends nothing a second time by itself: it says "May have
  been sent: check the chat", and the message is settled when the chat shows it, or when you say "It arrived" or "Put it back".
  These texts lie in a file of their own that iOS encrypts; Remove here and "Forget this computer" delete them, access Off does not. No
  line of a chat is written down on the iPhone; the answer to a poll names its questions while it is on its way.
- **It begins a chat**, with Full access: "New Session" on the page of a Project takes the first message, the model and the effort.
  The Session works in the folder of the Project, in the permission mode set on this computer. The models are those a running Session of the
  same account lists here, or listed last since worfy started; before that only the default one is offered, for worfy starts no agent to ask. What
  is written stays when the page is left or the app ends. When something is refused, the page says what, and the next press goes on with the chat
  that is already there, unless somebody wrote in it meanwhile: then it makes a new one. When the connection was lost before the answer, nobody knows whether there is a chat: the page says so, leads to the Project, and
  makes a new one only when you say that there is none. An older worfy does not say its models: then the chat starts on the default one.
- **The menu of a chat**, three dots at its top, changes the model and the effort from the next message on, opens its Project, and has Interrupt
  while a turn runs. Interrupt asks first when something works in the background: it names it and says how much there is, as the window does, and ends no
  more than that. The agents of a Codex turn count too, and when nobody can say what works, it asks as well. Without any it stops the turn at once. A Product Session keeps its model. With Read only the menu only opens the Project.
- **A permission and a question are answered on their own page or in the chat**, with Full access: the same card in both places. A permission shows
  the command and what else it asks for, as the card in worfy does, and under it the buttons of the request in its order. A very
  long text shows its beginning and opens the rest by a button; until all of it is open, it can only be refused, and the page
  says why. "Always allow" says for how long: "for the rest of this Session", or, for a folder a Product Session wants to write
  in, "from now on". A question is answered by a tap on an option or in your own words; several questions, or one that takes
  several answers, are sent together. For four seconds Undo takes an answer back. Then the iPhone asks this computer whether the
  request still waits, and only then sends the answer, once. Leaving the app sends it at once. When somebody was faster, the page
  says "Already answered", and when the chat has ended meanwhile, "This chat is closed". When the connection was lost in the
  middle, it says that nobody knows whether the answer arrived, sends nothing again by itself and asks this computer with each new
  connection whether the request still waits, also when the page is closed; if it does, it can be answered again. With Read only
  the request is there, and no button.
- **It opens with what waits for you**, the tab Overview: the open Asks of all its computers in one list, the one that waits longest
  first. The tab shows their number, as worfy counts it. A tap opens one, "2 of 4" says how many still wait, and Next goes on to
  the following; the page never changes by itself. When nothing is left to answer but something waits on the computer, Overview says
  that. A Ticket is answered by an option, in your own words or with Done: the message goes
  to the Orchestrator, as from Needs you in worfy, and the Ticket counts as answered. Without a running Orchestrator nothing is sent.
  When the message arrived and this computer could not keep that it did, the page says so and sends nothing twice. What stands still
  goes on by one press: a run that was cut off or failed, a chat that ended in an error or that a restart cut off, a Ticket with calls
  nobody knows the end of. "Done" stands there only once the list of this computer has it no more; until then the page says that the
  computer took it. A thing that is missing in a list counts as over only when the list had read everything that waits: else the page
  says "Not in the list now", keeps what was typed and sent, and sends nothing again. For a computer with an older worfy, which
  does not say so, it stays that way. These too have the four seconds of
  Undo and need Full access. A paused Schedule, what is to review and to accept, and the pull requests and checks are listed or
  counted, and dealt with on the computer.
- **It asks for notifications only when you press "Allow notifications"** on its page Computers, which says why first. iOS asks
  once; after a no the same page opens the settings of iOS. worfy does not send notifications to an iPhone yet: the iPhone can
  already open a sealed one, and a press on it leads to Overview and to the thing it is about.

- **It can show the Assistant of this computer**, with Full access alone
  ([The Assistant on an iPhone](assistant.md#the-assistant-on-an-iphone)).

A Machine says of itself that it is an iPhone. One right depends on it, the screen of the Assistant, and it adds nothing to
Full access: a Machine with that level can start a Terminal here, and read by it what the Assistant reads. With one Assistant
for two machines this screen also shows and does things of the other one, whatever access the iPhone has there.

#### States of a Linked machine

| State in the Machines section | Meaning |
|---|---|
| Online | A connection is open, opened by either side |
| Sleeping | It said it was going to sleep, has not said it woke, and no connection has opened since. This wins over a connection that has not dropped yet |
| Offline | No connection, without such a message. worfy keeps trying. When the Machine answers but speaks another link protocol, a hint in the row says to update worfy on both computers |
| Certificate changed | The last dial met a certificate other than the remembered one. The tooltip asks to remove it and link again |

A dot on the "Machines" tab of the sidebar's rail shows while another section is in the panel. It is amber when any
Machine has "Certificate changed". Otherwise it is green when at least one is online, with the number in the tab's tooltip.
With nobody online there is no dot.

Under each row are the access lines. "Can work with your Projects" or "Can't see your Projects" describes this
direction. "Shares its Projects with you" or "Doesn't share its Projects" describes the other direction, and appears
only while the Machine is connected and has said so.

#### Reconnect, Change address, Remove

A row without a connection has the buttons Reconnect, Change address… and Remove. The context menu of any row has the
same actions, without Reconnect on an online Machine. The Command palette has "Reconnect machine…" for each Machine
without a connection and "Remove machine…" for each one.

**Reconnecting is automatic.** The pause between dials doubles from 1 second to 30 seconds, and an open connection
resets it. worfy dials at once, without the pause, in three cases: on wake-up, when the addresses of this machine
change, and on Reconnect. The addresses are read every 5 seconds. Only the IPv4 addresses that may carry the link count:
local-network and Tailscale ones, not 169.254/16 and not IPv6. A new set counts once two reads in a row see it, so a
change is acted on 5 to 10 seconds after it happens, and the journal line names the addresses that came and went. While
a dial runs, Reconnect shows "Connecting…" and is inactive.

One dial tries, in this order and with a limit of 10 seconds per step: the remembered address; the Machine's `.local`
name, when known; its MagicDNS name, when known and while "Link through Tailscale" is on; the address where Bonjour
sees it now, when that is somewhere else. A Machine that answers "not linked" ends the dial at once. Another protocol
at the remembered address skips the names, but the address where Bonjour sees it is still tried. Another protocol at a
name skips nothing: an old copy of the data folder may answer there, and the next name may lead to the Machine itself.

Bonjour searches while a Linked machine is unavailable, and its announcement gets one dial there at once. Each address
other than the remembered one counts only when the remembered certificate answers there. The new address is then kept.

A connection is checked by a ping every 15 seconds, and one without a pong by the next ping is cut. On wake-up or a
change of network each open connection is checked at once and is cut when no pong comes within 3 seconds.

The journal line of a lost connection names its reason: `no answer to a ping for 15.0 s` with the time it was waited
for, `closed by the other side, code <n>` (1006 stands for no close frame), `socket error <code>`, or that this Machine
closed or cut it. It carries no address.

**Change address…** takes an address or name with its port. worfy keeps it only if the certificate the Machine was
linked with answers there, and that dial then becomes the connection: every other connection between the two Machines,
whichever side dialled it, is closed, so the pair keeps only the new one. The Machine stays connected throughout, with
no "disconnected", and the journal on each side notes which connection was replaced by which. Another certificate or
no answer is shown in the window as a refusal, and the address and the open connections stay as they were.

**Remove** always asks first, and the focus starts on Cancel. It forgets the Machine here at once, including its
access level and tokens. When the disk refuses to write the list, Remove says so and the Machine stays in it, with its
access off; Remove again takes it out. When it refuses the settings of the link as well (`settings.json`), the access
stays as it was too. The other side loses the link at once when connected, otherwise on its next connection, when
it gets a refusal and forgets this Machine too. After the last Linked machine is removed the server stays open for under
two minutes, only to give that refusal; quitting worfy does not wait for it. A Machine that is off or away for longer
shows this computer as Offline until it removes it too or "Link a machine" opens here. Linking again takes a new code.

"Certificate changed" clears when the remembered certificate answers again, for example when another worfy had taken
the address. It is enough that the Machine connects by itself, since a connection is taken only with that certificate
and the key to it, or that it refuses this link protocol, which it does after showing the certificate. A Machine that
really has a new certificate has to be removed, on the side that remembers the old one, and linked again.

**In Health check.** The group Linked machines has one "Linked machine" row, failed and non-critical, while a Linked
machine is "Certificate changed" or while the secrets file was set aside as unreadable. The row names the Machine, or
the file it was set aside as (`secrets.json.unreadable-<time>`), and never a token. Its step is to link again by code,
and "Link a machine…" opens that dialog over Health check. After a lost secrets file this Machine has a new certificate,
so the step starts on the other one: remove this Machine there, under Machines. Until then it refuses to link with the
text for a wrong code, and each try counts as a failed attempt. A connection to or from the Machine, linking it again
or removing it takes its part off the row. The part about the secrets file goes once a Machine is linked again or this
one connects to a Machine with its token. The row never opens First run by itself. Settings → Health is of this
Machine in a window on a Linked machine too, so where that Machine's GitHub sign-in was refused the window names the Machine to check in place of
**Open Health check** ([Gate and GitHub](gate-and-github.md#pr-and-ci-badges)). Under a notice of a Session there it does the
same: "Harness did not load" ([Harness](harness.md)) and a Codex Session without a GitHub token ([Vendors](vendors.md)).

#### Access to the Projects of this Machine

For access, Settings → Machines has one switch and a level per Linked machine.

"Linked machines can work with my Projects" is off by default. Off means Off for everyone, whatever each level says:
the level rows are inactive and show Off, and the kept levels show again when the switch is on.

| Level | What the Linked machine gets |
|---|---|
| Off | Cannot see or change the Projects. Every call except the link's own ping is refused with "access is off". |
| Read only | Sees the Projects, Sessions, notifications and [Limits](transcripts-and-usage.md). Terminal output does not leave this Machine, and any change is refused. A Session transcript can show a secret, so this still means trust. |
| Full access | Works with the Projects as the user here does: Sessions, Terminal, Autopilot. |

A change takes effect at once and the connection stays. The Linked machine's subscriptions end, and a call already
running finishes. Between Read only and Full access its windows on this Machine load again. At Off they keep their
Canvas under a line, described below.

**Off closes the way in, not the work.** Sessions and Autopilot runs started from a Linked machine keep running, after
Remove too. The person at this Machine stops them with the usual actions. A Terminal is the exception: a shell ends
when its last screen leaves, so one opened only from that Linked machine ends with its access.

**What no level opens:**

- Anything outside the Projects of this Machine. A path is judged by its real path, so `..`, a symbolic link out of a
  Project or another spelling of a folder does not pass. On Windows a UNC or device path (`\\host\share\…`) outside
  the Projects is refused by its text, before the file system is asked: asking would make Windows hand that host the
  user's credentials. A Project that is itself on a share or a mapped drive stays reachable.
- Actions that need this desktop: a native dialog or the OS shell.
- The state of this screen: the active Project, the menu, the link settings and the pairing code.
- A Project local to this Machine (the Demo project). A Linked machine does not see it, and a call that names it is
  refused.

#### Keep awake

"Keep this computer awake while linked machines are connected" is on by default. The system does not sleep and the
display may go dark, while all of these hold: the switch is on, access is on, and at least one connected Linked
machine has Read only or Full access. It is released the moment any of them stops holding, and on quit. With access
off the switch is inactive and shows off, and the kept value shows again once access is on.

"Keep this computer awake for my iPhone" stands under it while [an iPhone](#an-iphone) is linked. An iPhone is away most of
the time and cannot wake the computer, so this one does not wait for a connection. It is on by default. The system does not
sleep and the display may go dark, while all of these hold: the switch is on, at least one linked iPhone has Full access,
and the computer is plugged in. One without a battery counts as plugged in. It is released the moment any of them stops
holding, comes back with it, and ends on quit. The line under the switch says what holds now:

| Line | When |
|---|---|
| "Awake while plugged in", and "A laptop with its lid closed may sleep all the same" | worfy keeps the computer awake |
| "On battery: the computer may sleep, and the phone will not reach it" | It runs on battery |
| "Works for an iPhone with Full access" | No linked iPhone has it, or access is off. The switch is inactive and shows off; the kept value shows again later |
| "The computer may sleep, and the phone will not reach it" | The switch is off |

The two switches, an Autopilot run and a scheduled run each keep the computer awake on their own; the end of one leaves
the others. So a connected iPhone with Read only or Full access also counts for the first switch, on battery too.

**A closed lid.** worfy only holds off the sleep that comes when nobody uses the computer. Closing the lid is a different
one:

- A Mac laptop goes to sleep, plugged in or not. It stays awake with an external display, power, and an external keyboard
  and mouse.
- A Windows laptop does what the power settings of Windows say ("Choose what closing the lid does"), often sleep. To keep
  it reachable, choose "Do nothing" there for plugged in.

#### Link through Tailscale

By default the server takes peers on the local network and loopback only: 127/8, 10/8, 172.16/12, 192.168/16 and
169.254/16, and in IPv6 ::1, fc00::/7 and fe80::/10. There is no port forwarding, tunnel or relay. "Link through
Tailscale" adds the user's tailnet, with these rules:

- It is off by default and does not depend on access. It decides who may reach the server at all, linking included.
- It has to be on on both computers; for [an iPhone](#an-iphone), on this one. A dial to a Tailscale address with the setting off is refused with a text that
  says where to turn it on.
- A peer in a Tailscale range (100.64.0.0/10, fd7a:115c:a1e0::/48) passes only when the connection arrived on a
  Tailscale address of this machine. 100.64.0.0/10 is also carrier-grade NAT, so a neighbour at the same provider
  arrives on the home address and is refused.
- Turning it off closes the connections and the linking attempts over Tailscale, in both directions.

While it is on, "Link a machine" lists this Machine's Tailscale addresses first, with a "Tailscale" mark, and the
address field also takes a MagicDNS name with the port, like `pc:52000`.

**The tailnet list.** While the setting is on, "In your tailnet" comes from `tailscale status --json`, online machines
first, without this Machine and without Linked machines known by a Tailscale address or MagicDNS name. Picking an
online machine puts its address in the field, and the port is still typed: it is under the code on the other worfy. An
offline machine is grey and cannot be picked. No CLI means no list. A CLI that fails, or does not answer within 3
seconds, also gives no list, with one warning in the log and no error in the window.

**This machine's MagicDNS name.** While the setting is on, the server takes `Host` names under `ts.net` only when they
are this machine's own MagicDNS name. worfy reads that name, `Self.DNSName`, from `tailscale status --json` on the
first linking request after the network changes, and keeps it until the next change. A request waits for the CLI for
at most 3 seconds. The full name and its first label pass; every other name under `ts.net` is refused. When the CLI is
missing or fails, worfy guesses the name from the computer's name: its first label, in any tailnet. Then a machine
renamed in the Tailscale admin console is refused by its new name. With the CLI, a rename is seen after the next change
of network or a restart of worfy. The Tailscale address works in both cases.

#### On a Linked machine

This is what a window on this Machine does with a Project of another one.

**Opening.** With at least one linked computer, the Projects section groups Projects by Machine: this one first, then
the others by name. Each Linked machine has its state: Online or Unavailable, and "Read only" beside Online when it
shares that way. A Machine with access off shows the line `<name> doesn't share its Projects`. A click on a Project of
another Machine loads the window again on that Machine. A window shows the Projects of one Machine, and the toolbar
names it.

**Everything runs on the Project's Machine.** Sessions, Terminals, Autopilot, Gate and Browsers run there. The screen
shows them and sends commands. Opening a Project there keeps its Orchestrator and documents open, as for its own
active Project, and its active Project does not change.

- **Shared by every screen:** the Layout, Cards, Sessions, Terminal and Autopilot state. Layout changes apply in the
  order they arrive, and the last one wins. The text of a Note is the exception: it does not replace a text its writer
  has not seen ([Canvas](canvas.md)).
- **Own to each screen:** selection, Edge highlight, Find and open panels. ⌘Z (Ctrl+Z on Windows)
  undoes only that screen's own changes. The live camera is the window's own, and one saved camera per Project is kept
  on the screen's Machine.

**When the Projects cannot be reached.** The window keeps its Canvas under one line, and its Session view under the
same line. After a connection lost for less
than 10 seconds it goes on where it was, without loading again; otherwise it loads again by itself once they can be
reached. The lines are: `<name> is unreachable` (no connection), `<name> stopped sharing its Projects` (access went off
over there) or `<name> is no longer linked to this Machine` (the link was removed).

**When the answer to a message is lost.** The link can break off, or 30 seconds can pass, after a message left and before
its answer came. worfy cannot tell then whether the Session took it. A text typed in a field stays there, under the line
"May have been sent: check the transcript before sending again". This holds for the Session view, the field of a Session
on the Canvas, the answers in Needs you, the comments in the Changes view, "Ask the Session to rewrite" of a drafted
reply to a review, and Pass and Fail in [Acceptance](acceptance.md#on-a-linked-machine). In the first two the line is kept with the draft and is there again after the window loads again. It
goes with the next send, or once none of the words of that message is left in the field. When another text was typed
there before the answer was lost, the line starts with "Previous message:" and goes when the field is emptied or the
window loads again. In the other places it goes when the window loads again. worfy never takes the text out by itself:
the transcript does not name the send a prompt came from, so an equal prompt there may be another one. Acceptance alone
does: there the Sent mark of the item says that the decision has gone. The line also
shows for a message sent while the Machine was already known to be unreachable, which did not go. A refusal of the
Session reads as its own reason.

**Add project.** With a linked computer, "Add project" first asks for the Machine. On this Machine it opens the system
folder picker. On a Linked machine the folders are browsed inside worfy, up to 2000 per folder, and the Project is
added over there without changing its active Project. On a Windows machine Up from `C:\` leads to "This PC", the list of
its drives; a drive that does not answer within 2 seconds is not in it. A draft of the Profile, or a write of it, longer than the 30 seconds
the link waits is shown as running until it ends, and Stop ends the draft. A connection lost meanwhile is told, and
"Try again" or Connect first asks how the same one ended. A window of the Linked machine itself loads again when the link
is away for more than 10 seconds, and "Add project" is back in it at the step it was at: it waits for the same draft, the
edits of the form are there, and a write under way is asked for its end before anything is written again
([Projects](projects.md), "On a Linked machine"). A Machine that cannot be chosen says why: its certificate
changed, it is asleep, it is not online, it does not let Linked machines work with its Projects, or it gives read-only
access.

**Actions that belong to the desktop.**

- "+" on a Session opens the file dialog of the screen's Machine, and the Project's Machine keeps the copy.
- A link opens on the Machine where it was clicked.
- "Open in editor" shows the toast `File is on <name>`, because the editor would open on a screen nobody here sees.

**Notifications.** The Project's Machine decides what to notify about and sends a Session's note to every connected
Linked machine with Read only or Full access. Each Machine shows a note by its own rules: the focus of its own window,
its own limit of one per Session in 10 seconds, and its own OS. A Machine that is not connected misses the note, and
nothing is kept for later. A click opens the Session.

**Autopilot.** One run per Epic and origin holds across linked Machines. Before a start, Autopilot asks every Linked
machine for its runs, whether or not access is on. A Machine that is not connected or does not answer within 3 seconds
does not block the start, and the start names it.

**A read-only screen.** The Canvas can be looked at, panned and zoomed. A notice at the top says `<name> gives this
Machine read-only access`. Write actions stay on screen, inactive, with that tooltip, and main refuses such a call
anyway. The tooltip shows under the pointer and when the keyboard focuses the action; Esc hides it, and a screen
reader hears it as the action's description. Nodes do not move and do not resize. A Terminal Node shows a stand-in, its shell does not start, and its
output is not sent.

**Acceptance.** The Acceptance view of a window on a Linked machine shows the queue of that Machine's Projects, as Pull
requests shows its pull requests ([Acceptance](acceptance.md)). With Read only, Pass and Fail are inactive with the
read-only tooltip, and that Machine refuses the decision anyway. With Full access, a decision goes to the Orchestrator
of the Project on its Machine. "Checked in" starts at the platform of the window's Machine, and the decision names the
commit of the build that Machine runs. An item whose `needs:` line names another platform than this Machine's shows
the build of the Linked machine of that platform: `PC build: <build> (<name>)` on a Mac while the PC is connected, `PC
not connected` otherwise, also while a connection is open but its `hello` has not come yet. Such a decision names that
build's commit too when its platform is chosen. A worfy over there without the Acceptance view makes the view say
`Update worfy on <name>`; so does the window's Machine when its `hello` names its build but no platform. Another
Linked machine without a platform may as well be a Mac, and is not counted. An unknown platform value in a `hello` is
dropped and the rest of it kept.
Screenshots and clips are not sent over the link, as on [Evidence](evidence.md).

**Schedules.** The Schedules view of a window on a Linked machine shows that Machine's Schedules of the Projects it
sees, with their histories, under "Schedules run only on <name> while worfy is open there and that machine is awake."
([Schedules](schedules.md)). A Schedule is made, edited, accepted, run now, resumed and deleted only on its own Machine:
the window has no New schedule, Edit, Run now, Resume or Delete, and those channels are local. With Read only it only
looks. With Full access a card has Pause, and the Schedule then reads "Paused from <name>", the name its own Machine
knows the pausing one by; it is resumed only on its own Machine. A scheduled run's notification that has a Session
goes to the Linked machines as that Session's note.

**Results.** Results and Library of a window on a Linked machine show the pictures of that Machine: a Card's and a
prototype's picture, a screenshot, a clip's first frame ([Results and Library](results.md)). The window takes
no picture itself. Its Machine asks the Machine of the Project with `results.file`, which names a Result and the part
it wants, never a path; the Machine of the Project sends only the file that Result names, at Read only access too, and
refuses a Project that is not its own. A prototype opens in the viewer: its file comes the same way into a copy in the
data folder of the window's Machine, removed when the viewer closes and at the next start. Pin stays refused at any
access. A Machine whose worfy does not know `results.file` yet leaves "Preview on the other Machine" on its tiles.

#### Windows

The row of a Machine without a connection gets a hint while Bonjour searches and the Machine has not answered the
search within the last 30 seconds. The hint says the Machine may be off, asleep or on another network, and if it is on
and nearby, to check that Windows firewall lets this program receive connections: UDP 5353 for finding machines and
the TCP port of the link. It names the program by its path, which in a dev build is `electron.exe`.

The Tailscale CLI is looked for on the Path, then in the Tailscale folder under Program Files.

### How it works

- **The same contract, over a network.** A call from a Linked machine runs the same IPC handlers as a call from a
  window, registered on an adapter instead of on Electron's `ipcMain`, and inputs and answers pass the same schemas
  ([ADR-0052](../adr/0052-machines-and-linking.md)). The renderer never talks to another Machine. It calls its own
  main, and main passes the call on. What comes back is parsed with this side's schema of that channel, so a Linked
  machine cannot hand a window anything else.
- **Each channel has an access mark.** The same mark decides what a Linked machine may call and where a window sends
  the call:

  | Mark | Meaning | In a window on a Linked machine |
  |---|---|---|
  | `link` | Service channel (`link.ping`); open always | Stays on this Machine |
  | `project` | Work with the Projects, also marked `read` or `write` | Goes to that Machine |
  | `desktop` | Needs the desktop; never open to a Linked machine | Goes to that Machine, which refuses |
  | `local` | The screen's own state; never open to a Linked machine | Stays on this Machine |

  A name the adapter does not know is closed. Read-only access is a level of the same check
  ([ADR-0066](../adr/0066-read-only-access-for-a-linked-machine.md)). `terminal.output` is a `write` event, so
  Terminal output stays out of it.
- **The channel.** HTTPS with TLS 1.3 and a WebSocket over it. Each side presents its certificate, and the fingerprint
  is compared with the one remembered at linking. The client checks the server's fingerprint before the request is
  written, so a token never reaches a server with another certificate. The server refuses in this order, before the
  WebSocket handshake: a peer outside the allowed networks (dropped on TCP, before TLS), any `Origin` header, a `Host`
  that does not name this machine and port (against DNS rebinding), another protocol version, an unknown path, then
  the endpoint's own check. Each refusal before the endpoint's check writes `[link] refused a connection from <peer>:
  <reason> (Host <host>)` to the log, without the query string of the path.
- **Pairing proves the two certificates, not only the code.** The exchange is SPAKE2 (RFC 9382, P-256) with the code
  as the password. The identities in the transcript are the two certificate fingerprints each side saw, so a machine
  in the middle makes the transcripts differ, and the key confirmation fails on both sides. A captured exchange cannot
  be checked against other codes offline. Each side introduces itself only after the other's confirmation held. The
  side that shows the code stores the link once the typing side has accepted it, and the typing side stores it after
  that, so it never dials with a token the other does not know. Then the typing side closes the socket. The side with
  the code waits for that close, 15 seconds at most, before it says "Linked with" and dials. A close with code 4001 or
  4002 says that the typing side kept nothing, and the link is dropped.
- **Tokens.** Each side issues the other 32 random bytes. It keeps only the SHA-256 hash of the token it issued, and
  the token it presents goes to the secrets file. Entering needs both the token and the certificate of one Linked
  machine. A 401 from a Machine whose certificate checked out means it has forgotten this one, so this side forgets it
  too. The one exception is a link just stored whose socket broke, or stayed open past the 15 seconds: after its first
  401 worfy dials once more a second later, and the second 401 counts. Another dial that gets a 401 meanwhile, such as
  Change address…, waits for that one and then tries again. A 401 to the token of an earlier link does not
  touch the link made since.
- **An address is only a hint.** A Bonjour announcement or an address typed by hand proves nothing until the
  remembered certificate answers there. An incoming connection that passed the checks updates the remembered address
  too. The `.local` name is learnt only from an announcement at the address of an open connection. When the disk refuses
  the write (it is full, or an antivirus holds the file), the connection is taken all the same: the address counts in
  memory, the log says why, and the next connection writes it. Any other error while a connection is taken closes it, so
  a Machine is never shown online with nothing to answer its calls.
- **Linking again is all or nothing.** The earlier link, its token and its open connection stay as they were when the
  disk refuses the new one; only its access may be off by then.
- **One connection per Machine carries the calls.** Both sides dial, so two connections may be open, and a Machine is
  online while any is; Change address… closes all but its own. Calls go over one, and only its events are passed on.
  A service message, such as a change of access or a note, goes over the newest open connection: an older one may
  still look open while the network under it is gone, until a ping without a pong cuts it. When a Machine is reached again, or sharing comes back, or the level changes between Read only and Full access, a
  counter called the epoch changes: what the old connection subscribed to is gone, and a window on that Machine loads
  again.
- **A short drop keeps the epoch.** When a connection breaks off, each side keeps the other's clients for 10 seconds,
  and with them what its windows subscribed to. Events are numbered, and the last 4 MiB of them are kept. Over the next
  connection, also one that was open all along, the side with the windows asks to go on after the last event it got
  (`link.continue`). It gets the events it missed, in order, and the epoch stays. The answer is no, and the epoch
  changes, when the 10 seconds are over, when the missed events are no longer all kept, when the other worfy started
  again, or when the access level changed. Meanwhile calls wait for the next connection and run in the order they were
  made; a call of a window that has closed or loaded another page does not run, unless it lets go of something. A read that the drop left without an
  answer is asked again, once; only `assistantHome.tell`, which shows a system notification, is not: the Assistant itself asks it once more. Both sides need a build that names its stream of events in `hello`; with an older build
  on either side every drop changes the epoch.
- **A drop that left a write without an answer changes the epoch.** The write may have run or not, and what the window
  does next may hang on it: the keys of a Terminal go one call each. The write is not repeated. It answers
  `<name> is unreachable`, and so does every call made in that drop, without waiting. For a message the window says that
  it may have been sent (`mayHaveBeenSent` in `src/shared/ipc/linked.ts`). Two writes do not count:
  `browser.screen` (what the window shows) and `browser.frames.watch`. A window says each again every 20 seconds by
  itself, so one may be on its way in any drop.
- **Service messages are not IPC channels.** `hello`, `revoked`, `sleeping`, `awake`, `projects-access`, `note`,
  `ticket-note`, `autopilot-runs-ask`, `autopilot-runs` and `assistant-home` are the link's own, each parsed with a schema on arrival.
  Each `hello` lists what that build accepts, and a message added later, such as `ticket-note`, goes only to a Machine
  that named it, so an older build keeps working
  ([ADR-0079](../adr/0079-link-machines-announce-accepted-messages.md)). `assistant-home` says on which of two Machines
  their one Assistant works, or that the sender shares none with the other
  ([ADR-0129](../adr/0129-one-assistant-for-a-pair-of-machines.md)). The pair itself is made, moved and ended over IPC
  channels, `assistantHome.*` ([Assistant](assistant.md#one-assistant-for-two-machines)): what changes the other Machine
  needs Full access there, what moves with the Assistant and what it asks of the Projects there are read with Read only too, and only the Machine of the pair gets it. The screen of the Assistant goes to a phone with Full access too ([The Assistant on an iPhone](assistant.md#the-assistant-on-an-iphone)). `assistantHome.tell`, which asks the other Machine to show the Assistant's one
  notification, goes with Read only too. `hello` also carries the build version and,
  since worfy-acceptance ticket 07, the platform (`mac`, `windows` or `linux`; `ios` for a phone, since worfy-mobile
  ticket 02). Main keeps both for the connection the calls use while it is open, and windows get them with
  `linked.state`. An older build sends no platform, and its receiver drops the field. The platform is also kept in
  `linked.json`, so a phone is known without a connection; a Machine without one there is a computer.
- **`linkedComputers()` beside `linkedMachines()`.** What dials, waits for or offers a Machine asks for the computers;
  what looks a Machine up, hides its name or tells it something asks for all
  ([ADR-0133](../adr/0133-a-phone-as-a-linked-machine.md)). A phone without a port is kept with port 9, because an older
  build would refuse a record without one.
- **The Subagents of a Session go as changes.** A window that shows the Subagents of a Session on a Linked machine
  gets the whole answer once, then only the Subagents that changed, the others by their place in the answer before, as
  a window of the Machine that runs the Session does. This needs `hello` of the showing Machine to name
  `claudeHome.watchSubagents` in its `patches` list (worfy-polish ticket 248). A build before sends no such list and
  is sent the whole answer each time, so the protocol version stays 3. A change too large for the connection goes as
  the whole answer, cut to fit. Either way the text is masked first.
- **A Linked machine may ask to hear some Sessions only.** Every event of every live Session goes to each of them on
  `agent.event`. A phone shows one chat: with `agent.follow { sessions, brief }` it hears the Sessions it names, 20 at most,
  until the connection ends or its access level changes. Permission requests, questions and what became of them still come
  from every Session, whole. No window of worfy asks for this, and a client that does not hears everything (worfy-mobile
  ticket 18). A text still being written comes from its beginning after each such call and over each new connection. While a
  Linked machine is connected, the events it does not hear are masked too, so a password an agent read in another chat is
  hidden in the request that names it. What an agent reads while none is connected is not looked through.
  `brief`, there and in `claudeHome.transcript` and `claudeHome.subagentTranscript`, cuts a tool's output, and the texts of
  its input together, to 2,000 characters. The cut comes after Masking. A cut event carries `cut`, the number of characters
  it lacks, and the reader gets the rest by the same read without `brief`, from the place of that event's line.
- **A phone reads all Projects at once.** `home.watch` answers what the first pages of the phone show of every Project in
  one message: the Asks it can answer here, how many things wait at the computer, the run of Autopilot, the chats that live
  and what each does, the Tickets done last, the newest Results and the runs of Schedules within 24 hours (worfy-mobile
  ticket 17). Then it sends `home.pushed`, at most once a second, with only the Projects that changed; a Project whose
  chats merely take their next step goes at most once in 5 seconds. For 20 Projects of a usual computer the answer is
  about 55 KB. A phone with Read only gets it too; a computer and a window are refused, they have the channels of each
  Project. Each field stands in the schema by name, each list has a longest length, and texts are masked. A Project kept on
  this Machine only is not in the answer, and nothing counts it. While no phone is subscribed, main reads, follows and times
  nothing for it. Results are not followed even then: they are read at the subscription and every 5 minutes, one Project
  after another, so a new one comes up to 5 minutes late. An answer waits for its sources for 2 seconds in all. What one that
  takes longer, or cannot be read, told last stands until it answers; its fields are empty only while it never did. `asksRead`
  says whether the Asks of a Project are all there and read for this answer: only then is an Ask that is missing over. An answer
  of a chat, or the input of a call, over 100,000 characters is not shown: it is too long to be masked whole each time. A
  Project that does not fit the schema goes by its name alone, and the log says so once.
- **An answer of a newer shape fails on an older build.** The calling side checks a call's answer against the
  channel's output schema (`src/main/link/remote-calls.ts`). When a newer build widens an answer, a window of an older
  build gets "answered outside the contract" for that call; the call itself has run. The protocol version stays: the
  rest of the link works. Example: `agent.send` answers what became of an Autopilot command typed in a chat
  (worfy-flight-recorder ticket 22). From a window of an older build such a command still starts the run on the
  Project's Machine, but that window shows the error instead of the toast. Any other message answers nothing, as before.
- **Why Tailscale and no other way out of the local network:**
  [ADR-0070](../adr/0070-worfy-link-outside-the-lan-through-an-overlay-network.md). The pause after failed attempts is
  there too, with its known limit: anyone on the network can keep linking paused by guessing wrong.
- **Why several screens work this way:** [ADR-0053](../adr/0053-several-screens-on-one-project.md). Why access off
  does not stop work: [ADR-0060](../adr/0060-access-off-keeps-started-work.md).

**Limits on a connection.** The link protocol is version 3. One message on an established connection is at most 16
MiB, and a call or an answer over that gets an error of its own and leaves the connection up. A pairing message is at
most 64 KiB. A call waits 30 seconds for its answer. A Card file, a stored image or a file of a Result goes in pieces of at most 4 MB; a file of a Result is
at most 8 MB.
Quitting waits at most 1.5 seconds for Bonjour's goodbye, which lets other worfy drop this one from their list at
once.

**Logs.** No pairing code or token reaches the console or an error text, and the code goes only to this Machine's
windows. Every `[link]` line also goes to `link/link.log`, which rotates at 1 MiB and keeps 3 older files, 4 MiB in
all. It replaces anything that looks like a secret before writing. A failed dial is written once per reason, not once
per retry.

### Implementation

| What | Where |
|---|---|
| The service: pairing from both sides, connections, revoke, frames | `src/main/link/service.ts` |
| The server and its checks | `src/main/link/server.ts`, `src/main/link/checks.ts` |
| The client: dial, fingerprint before the token | `src/main/link/client.ts` |
| SPAKE2, the code, failure counts | `src/main/link/pairing.ts` |
| One connection: frames, calls, heartbeat | `src/main/link/connection.ts` |
| Events kept over a short drop | `src/main/link/event-stream.ts` (tests: `test/contract/link-short-drop.test.ts`) |
| Dials and their pauses, the watch on the network | `src/main/link/connections.ts` |
| Bonjour; Tailscale CLI | `src/main/link/discovery.ts`, `src/main/link/tailscale.ts` |
| Frames, protocol version, service messages | `src/main/link/messages.ts` |
| The list of Linked machines; switches and levels | `src/main/link/store.ts`, `src/main/link/settings.ts` |
| Calls from a Linked machine, its two clients | `src/main/link/ipc-adapter.ts` |
| Which Sessions a Linked machine hears; the cut texts of tools | `src/main/agent/follow.ts`, `src/main/agent/brief.ts` (tests: `test/contract/agent-follow.test.ts`) |
| All Projects for a phone: the contract, the state and the line of a Project, the reading of a newer answer; the sources in main | `src/shared/ipc/home.ts`, `src/shared/home/`, `src/main/ipc/home.ts`, `src/main/home/` (tests: `test/contract/link-home.test.ts`, `test/contract/home-app.test.ts`, `test/unit/home-read.test.ts`, `test/unit/home-limits.test.ts`, `test/unit/home-shared.test.ts`) |
| Calls to a Linked machine, the epoch, the level it gave | `src/main/link/remote-calls.ts` |
| Paths inside Projects; Projects local to this Machine | `src/main/link/caller.ts` |
| Keep awake; sleep messages; the journal | `src/main/link/keep-awake.ts`, `src/main/link/sleep-notice.ts`, `src/main/link/log-file.ts` |
| Notes; the Autopilot question; files in pieces | `src/main/link/notes.ts`, `src/main/link/autopilot-runs.ts`, `src/main/link/file-chunks.ts` |
| Holding a Project for a screen; browsing folders; the saved camera | `src/main/projects/holds.ts`, `src/main/projects/browse.ts`, `src/main/layout/viewports.ts` |
| Handlers and contract of the link state | `src/main/ipc/link.ts`, `src/shared/ipc/link.ts` |
| Handlers and contract for a window on a Linked machine | `src/main/ipc/linked.ts`, `src/shared/ipc/linked.ts` |
| The build of a Linked machine for an Acceptance item; "Update worfy on" | `src/shared/acceptance/linked-build.ts`, `src/renderer/acceptance/AcceptanceView.tsx` |
| Schedules over the link: which Schedules it sees, the pause with the Machine's name, the card without its local buttons | `src/main/ipc/schedules.ts`, `src/shared/ipc/schedules.ts`, `src/renderer/schedules/ScheduleCard.tsx` |
| Access marks; routing a channel from a window | `src/shared/ipc/channels.ts`, `src/renderer/ipc.ts` |
| Groups in the sidebar, reload on a new epoch, read-only level | `src/renderer/projects/useProjects.ts`, `src/renderer/projects/read-only.ts` |
| The link state in the renderer; access lines | `src/renderer/machines/useMachines.ts` |
| "Link a machine" | `src/renderer/machines/LinkMachineDialog.tsx`, which the shell draws through `src/renderer/machines/MachineDialogs.tsx` |
| Remove and Change address | `src/renderer/machines/MachineDialogs.tsx`, `src/renderer/machines/ChangeAddressDialog.tsx`, `src/renderer/machines/machine-dialogs.ts` |
| The dot; the toast about a file | `src/renderer/machines/machines-dot.ts`, `src/renderer/machines/useFileElsewhere.ts` |
| Machines section; Projects groups; Settings → Machines; palette commands | `src/renderer/shell/sidebar/MachinesSection.tsx`, `src/renderer/shell/sidebar/ProjectsSection.tsx`, `src/renderer/settings/MachinesSection.tsx`, `src/renderer/palette/commands.ts` |
| Read-only Canvas and Terminal | `src/renderer/canvas/overlays/ReadOnlyCanvas.tsx`, `src/renderer/canvas/read-only-nodes.ts`, `src/renderer/canvas/ReadOnlyTerminal.tsx` |

**Data flow of a call.** A window on Linked machine M calls a channel. `src/renderer/ipc.ts` reads its mark and sends
a `project` or `desktop` channel as `linked.invoke` to this Machine's main. `src/main/link/remote-calls.ts` sends it
over M's current connection. On M, `src/main/link/service.ts` passes the frame to `src/main/link/ipc-adapter.ts`,
which checks the mark and the level and runs the same handler a window would, with a sender whose id is a string. That
is how `src/main/link/caller.ts` tells a remote call from a window. The answer comes back, is parsed with this side's
schema, and reaches the window. M's broadcasts reach its `project` client as event frames and arrive as
`linked.event`. Windows subscribed to one root on M are counted in `src/main/ipc/linked.ts`, because M sees one client
for all of them: the close goes to M only when the last window lets go. A window that closes or loads another page lets go
of everything it subscribed to there with a call that has a closing one, such as Results, Runs, the Work track, an Epic overview and the Ticket paths.

**Tests.**

- Contract: `test/contract/link-pairing.test.ts` (RFC 9382 vectors, pairing), `test/contract/link-pairing-end.test.ts`
  (a late last message, a link not confirmed, the window closed on the typing side), `test/contract/link-by-name.test.ts`
  (names, also with several addresses), `test/contract/link-server.test.ts` (the
  certificate, the checks before the handshake, revoke, the heartbeat, size limits),
  `test/contract/link-refused-write.test.ts` (`linked.json` that cannot be written while a Machine connects, is given an
  address, is linked again or is removed), `test/contract/link-remove-unaware.test.ts` (Remove of a Machine that is not connected),
  `test/contract/link-connections.test.ts` (keeping the connection, the switches, Bonjour, retry timing, quit),
  `test/contract/link-access.test.ts` (levels and refusals), `test/contract/link-reconnect.test.ts` (dials, names, the
  Windows firewall hint, "Certificate changed" and Health check), `test/contract/link-window-state.test.ts` (new
  addresses in an open window, the hint of another link protocol), `test/contract/link-phone.test.ts` and
  `test/contract/link-phone-app.test.ts` (an iPhone: linked without a port, never dialled, its addresses, older builds),
  `test/contract/assistant-home-phone.test.ts` (an iPhone as a screen of the Assistant),
  `test/contract/linked-ipc.test.ts`,
  `test/contract/acceptance-linked.test.ts` (the queue and the decision over the link, the build from `hello`),
  `test/contract/schedules-linked.test.ts` (what a Linked machine sees of the Schedules, the pause at each level).
- Unit: `test/unit/link-checks.test.ts` (address ranges, `Host`), `test/unit/link-discovery.test.ts`,
  `test/unit/link-caller.test.ts`, `test/unit/link-tailscale.test.ts`, `test/unit/linked-read-only.test.tsx`,
  `test/unit/link-power.test.ts` (both keep-awakes and the sleep messages),
  `test/unit/acceptance-linked-build.test.ts`.
- e2e: `test/e2e/linked-machines.spec.ts` (linking, revoke, Settings, opening a Project),
  `test/e2e/linked-reconnect.spec.ts`, `test/e2e/linked-read-only.spec.ts`, `test/e2e/linked-sleep.spec.ts`,
  `test/e2e/linked-system-actions.spec.ts`, `test/e2e/linked-acceptance.spec.ts`, `test/e2e/schedules-linked.spec.ts`.
