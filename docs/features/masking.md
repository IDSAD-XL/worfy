# Masking

Masking replaces the confidential values of a text worfy gives an agent with placeholders such as `‹API_KEY_1›` or
`‹EMAIL_2›`: a type and a number. The model, Claude Code or Codex, sees the placeholder; the real value stays on this
Machine, and worfy's chat shows it to the person. A **Masked value** is a value hidden so. New to the terms: start with
[Concepts](concepts.md).

## Masking

### Behaviour

**What is hidden.** Masking looks for values by category. A level is a ready set of categories, and each category can
be turned on or off over the level.

| Category | What it finds |
|---|---|
| Secrets | Keys of known formats (GitHub, AWS, Stripe, Slack, GitLab, npm, Google and others), a secret after a name that says so (`API_TOKEN=…`, `DB_PASS=…`, `password: …` of YAML, `"password": "…"`, in JSON put into a string of other JSON too), `Bearer` and `Basic` credentials, JWTs, the password in a URL, of `curl -u` and `-U` (`--proxy-user`), of a mysql command, of `sshpass -p` and of `redis-cli -a` (`--pass`), the value of `--password`, private key blocks |
| Finance | Card numbers with a right Luhn sum and a card prefix, IBANs with right check digits |
| Contacts | Emails and phone numbers: with `+`, a country code in use and 10 to 15 digits in all (11 with the codes 1 and 7), written together or in groups with one space, dash or full stop between them, with `(0)` too; without `+` in the usual groups, and written together only as a Russian, Ukrainian or Belarusian number (`8 9…`, `380…`, `375…`) |
| Network | IPv4 addresses and hosts of internal domains |
| People | Addresses, document numbers, also with letters in them (`passport AB1234567`), and birth dates, also with the month as a word (`born on March 12, 1990`), after their keywords, in English and in Russian; names only in a name column of a table dump |
| Identifiers | UUIDs and long hex strings such as git SHAs |
| Own words | The Project's own word list: names of clients, companies, projects, each as a whole word in any case and in any Unicode form (`é` as one character or as `e` with an accent), also with characters written as in a URL (`%40`) or in JSON (`\u041a`); a word may be of any length |

| Level | Categories |
|---|---|
| Off | none |
| Secrets | Secrets, Finance, Own words |
| Secrets + contacts | the above, Contacts, Network |
| All personal | the above, People |

Identifiers are off on every level: in code and logs they are rarely secret and would bury the real finds. A name in
free text is never looked for: a person's name is masked only when it is on the own word list, or in a column such as
`name`, `full_name` or `customer` of a dump. A dump is a CSV or TSV with a header row, a psql or mysql table, an SQL
`INSERT` or a JSON array of objects; the name of a column gives each of its values a type, and the other columns (`id`,
amounts, dates of orders, `NULL`) stay as they are, so the model still sees the schema.

**The password in a URL** goes up to the last `@` before a `/`, `?`, `#`, a space or a quote, where Node ends it too: of
`postgres://app:Kq9x@7Wz2@db.example.com` the model sees the user and, at «Secrets», the host. Such a password is two
values of the table beside each other, the part before its first `@` and the rest from the `@` on. A later message that
repeats either without the URL around it is not masked: a message is searched for secrets by their form, not for the
values the table has. What a Linked machine reads is searched for both parts, except one shorter than four characters or
one that reads as a word (`horse`), and the rest is found only with its `@`: `@7Wz2` is hidden, `7Wz2` alone stays. A
password with a `/` or a `'` in it, which people paste though Node refuses it, is one value. A URL without a password, a
reference (`https://$USER:$TOKEN@host`) and `git@github.com:org/repo` stay. So does the address of a dev server with an
`@` in its path: behind a port (`localhost:8080/@scope/pkg`), a word or a reference in its place
(`localhost:PORT/@vite/client`, `localhost:$PORT/@scope`) and an IPv6 address (`http://[::1]:5173/@vite/client`). In
doubt the address stays readable, so these passwords, which Node refuses too, stay visible:
- one with a `/` where up to five digits (`12345/x`), letters of one case (`abc/K9`) or a word with `port` stand before it,
  or one that starts with a `/` or as a reference does (`$ab9/x`, `[ab9/x`);
- one with `//` in it, with a `/` as well as a `?` or `#` before its first `@`, or with a `'` before another mark (`ab',c`);
- one with a space.

**What is no phone number.** An added or removed line of a diff (`+1234567890`), a time, an offset of a time zone with
the number behind it (`05:30 +1200 1234567`), a version, an amount with its unit or currency, seconds since 1970, a number
with one full stop (`+3.1415926535`, and so `+1.4155550132`), a number whose first digits are no country code
(`+4294967295`), and digits written together with no country code of the table above. A list of phones, one a line, is no
diff and is hidden. A phone ends before a card number, an email or an IPv4 address behind it, which is hidden as what it
is, and an email whose name is a phone is one email. A card number behind other groups of four digits (`2024 4111 …`) is
found only right after such a phone: some groups in a row of any numbers have the sum of a card. A sum or an offset of 10 to
15 digits with a `+` that starts as a country code does (`+5512345678`) still reads as a phone.

**Where a value ends.** A command on an added or removed line of a diff (`+curl -u …`) is read like any other. A password
without quotes ends at the backtick that closes its inline code, and before a `|`, `}`, `>`, `/` or `…` right after it:
the mark stays in the text, and the table holds the password alone. A mark in the middle, inside quotes or inside the
inline code is a part of the password, and so is one at the end when the password has a `{` or `<` of its own.

**The next command stays in sight.** A value of a secret in a command line ends where a shell runs something else, so a
permission request shows it: `DB_PASSWORD=X;rm -rf .` goes as `DB_PASSWORD=‹PASSWORD_1›;rm -rf .`. Masking does not know
whether a shell reads the text, and an `.env` file has passwords with the same marks, so only a sure sign ends a value.
This is one rule for all forms of a secret (`src/shared/masking/value-end.ts`):

- Without quotes a value ends before `;`, `&` or `|`, in PowerShell and cmd too, when one of these stands behind the mark:
  the name of a known command (`rm`, `python3`, `Remove-Item`, `del`; the list is in
  `src/shared/masking/command-names.ts`), a path to a program or a script (`./run`, `/usr/bin/x`, `C:\x`, `bin/x`,
  `node_modules/.bin/x`, `tools/x.py`) or a variable (`$CMD`). A name that is a word of the language too (`find`, `date`,
  `go`) counts with a space and more of the line behind it. Before `<` and `>` a value ends when a path or a file with an
  extension follows (`>out.txt`).
- An option behind an unknown name is no sign: in `curl -u bob:X&rain -X POST` it is one of `curl`.
- The value ends at the mark the command stands behind: of `X;Kq8;rm -rf .` only `;rm -rf .` is shown.
- A substitution with such a command in it is shown and the value on both sides of it is hidden, in double quotes too:
  `"X$(rm -rf .)Y"`. The same holds for `` `…` `` and `<(…)`. The secrets inside a substitution are hidden as anywhere.
- In single quotes the value is hidden whole. In double quotes all but such a substitution is, whatever file the quotes
  stand in: `password = "X$(rm)Y"` of a TOML file shows `$(rm)`. A mark behind a backslash is a part of the password, but
  in `set NAME=…` of cmd, which has no such escape. A string of JSON, the value of a pair `name: value` and the password
  of a URL before its `@host` are never cut.
- A password the Session's table has whole, from a text with quotes for one, has no command in it for this rule.
- In doubt the value goes on: `X;7Wz2`, `X&rain&2024`, `X;DB_HOST=db` and `X&amp;Y` are hidden whole.
- Four forms read a password without quotes up to its first mark, whatever follows, and show the rest: `mysql -pX`,
  `$env:NAME=X`, `set NAME=X` and a `NAME=X` in the middle of a line (`docker run -e NAME=X`).

So a command in no list is hidden though it runs, with arguments too: `X;deploy`, `X;deploy --all`, `X;tools/deploy x`; the
arguments are shown. And a password without quotes shows its end when a piece of it reads as a command by chance
(`X&rm&Y`). A test holds the share: of random passwords with letters, digits and marks, 20 to 64 characters long, at most
2 of 1000 show six characters or more by this rule. It holds for an `.env` file, `curl -u`, `mysql -p`, `--password`,
`NAME=X` before a command and in `docker run -e`, and the password of a URL, also with an option, a path or a variable
behind the password. A password that has a path or a variable in it, `X;/ab/Y` or `X&$ABCD`, always shows its end. In
single quotes none does.

**A line `NAME=value`.** Where a secret name starts a line, as in an `.env` file, with no space around `=`, the value
goes up to a space, the next command or the end of the line, so `)`, `&`, `,`, `;`, `|` and `}` are a part of it at its
start and in the middle when no command stands behind them. At its end they stay in the text, as `]`, a quote, a backtick
and `…` do: `X;` and `X` get one placeholder, and a password that really ends with such a mark shows the mark.
`export`, spaces and the mark of a diff, a list, a comment or a quotation may stand before the name. A value with a mark
in the middle is two values of the table, each with its own placeholder: the part before the first mark, when it has 4
characters or more, and the rest from the mark on. So the history a Linked machine reads hides the first part alone
too: after `DB_PASSWORD=X;7Wz2` it hides `login with X`.
`A_TOKEN=1234;B=2` is hidden whole in the same way, and so is a value that starts inside it and goes on after a space,
such as `A_TOKEN=1234;CARD=4111 1111 …`. For a name in lower case, as in a form body, `password=…&user=bob` ends before
`&user=`; and as such a line may be code, the value is not hidden when it has letters only before the first mark
(`password=value,other)`) or a bracket that opens. A name with a dot, as in a `.properties` file, has the first of these
two rules only, unless it starts with `this.` or `self.`. References and code stay: `TOKEN=$X;export TOKEN`,
`API_KEY=os.environ["API_KEY"]`. A password may look like a path or a call of code too, so with a name in capitals a value
with a digit counts as code only when it starts as settings do (`config.auth.v2`, `process.env.OAUTH2_KEY`), or is an
index or a call with a quoted name (`getenv('OAUTH2_KEY')`) or a small index (`tokens[0]`): `Tr0u.Kq9` and `ab(c1)` are
hidden, in quotes too, and so is a call such as `make(x1)`; its last bracket stays as any mark at the end does. Without a
digit `horse.battery` stays visible. Anywhere else, but for the lines of the next paragraph, a value without quotes
after a name ends at the first of those marks.

**A pair `name: value`.** In YAML, in JSON (in a string of other JSON too) and in an object of code a value with a digit is
a password though it reads as a path or a call: `password: Tr0u.Kq9`, `"password": "Tr0u.Kq9"`, `{password: 'ab(c1)'}`.
What stays visible as code or text:

- a value without a digit: `password: string`, `token: user.token`, `"password": "config.password"`;
- what starts as settings do, and references: `secret: process.env.OAUTH2_SECRET`, `${DB_PASSWORD}`,
  `${{ secrets.NPM_TOKEN }}`;
- a path whose last word names the secret again, a variable or a key of an i18n file: `form2.password`,
  `"login.step2.password"`, and one that ends as such a key does (`"auth.step2.title"`);
- the name of a file (`deploy2.pem`);
- a value that reads as a path or a call under a name that says something about a secret: `passwordLabel: form2.title`,
  `passwordPattern: make(x1)`. One word with a digit is hidden there as after `password` (`passwordLabel: login2`), and so
  is every value with a digit of a line `NAME=value` (`POSTGRES_PASSWORD_FILE=db1.txt`);
- a type (`u8[32]`, `list[Token2]`) and a number (`12,345`) alone on a line;
- without quotes and beside other text, a path of words usual in code: `{ token: req.body.auth2 }`.

Without quotes on a line of its own, as YAML has it, such a value is read up to a space or the end of the line, its marks
included (`password: q7W)bZ4s`), as in a line `NAME=value`; a comment may follow it. The line is code, and only the list
above and the first marks decide, when it ends with `,` or `;`, when it is indented and the line before it ends so, when
a bracket or a class opens its block or a bracket closes it on the next line. A call with whole numbers alone
(`z.string().min(8)`, `varchar(64)`) stays too. The price: `password: make(x1)` and `token: user1.state` alone on a line are hidden, and so is a
type with a digit in the middle of a word (`privateKey: asn1js.OctetString`).

A value after an anchor or a type of YAML is found too (`password: &db Tr0u.Kq9`, `password: !!str "Tr0u.Kq9"`). The
anchor stays visible; the type is hidden along with the value. The numbers an agent's tool for reading a file puts before the lines change
nothing in either form of a line. A name in upper case with `=` is read as in an `.env` file wherever it stands:
`- "POSTGRES_PASSWORD=Tr0u.Kq9"` of docker-compose, `docker run -e DB_PASSWORD=Tr0u.Kq9`. Past the start of a line its
value still ends at the first mark, so `docker run -e DB_PASSWORD=ab(c1)x` stays visible, and so do the name of a file
and what stands under a name that says something about a secret (`docker run -e POSTGRES_PASSWORD_FILE=db1.txt`). The price: a path of code with a digit is hidden there
(`"SORT_KEY=user1.created_at"`, `if (TOKEN=user1.token)`).

Three more forms of a pair are read (`…` is the value):

- **A block of YAML**: `password: |` or `>` (`|-`, `>2` and the like, a comment after it too), and the value on the next
  line, indented more than the name. The name starts its line. The value is hidden as it would be after `password: `, when
  it is one word alone on its line. A text (`At least 8 characters`), a reference and another setting
  (`secrets: |` over `NODE_ENV=production1`) stay, and so does what stands on further lines of the block. A word of letters
  with a `*` at its end is a password there as on one line, but `string*` and `required*` stay: on one line, `password: string*`, they are hidden. A quote behind the value stays
  in the text.
- **A name in bold or as inline code in Markdown**: `**password**: …` and `` `password`: … ``. The value is hidden when it
  is one word with a digit, without quotes, that ends its line; a full stop, a bracket, a quote or a `*` at its end stays
  in the text, so the `**` that closes ``**`password`: …**`` does. An amount, a share, a date and a time (`` `max_token`: 4096 ``, `**token**: 45.2k`), a link, a path, the name of a file and
  what stands under `**pass**` stay. So do the usual names of a type, a hash or an encoding with a digit (`uint256`,
  `sha256`, `base64`, `OAuth2`): a closed list, so any other word with a digit is hidden (`jwt2`), and a password that is
  such a name is not.
- **YAML in a string of JSON or of code**, its double quotes written with a backslash: `"password: \"…\""`. A word of letters
  alone stays (`token: \"await\"`), and so does a path of words usual in code.

In a block and in Markdown a type and a call with whole numbers (`varchar(255)`, `list[Token2]`, `{8,64}`) stay, as they do
after `password: `.

A placeholder in a pair says nothing of the text around it: what stands beside it is hidden when it would be hidden
beside a common word, so a masked text masked again gives nothing new. Two forms keep the older rule, that what stands
beside a placeholder is hidden whatever it is: a line `NAME=value`, and a value in quotes after `:=` or a type.

**A private key.** A block with its end line is hidden whole. Without one, as in a cut paste, the header is hidden with
the lines after it that read as a key: base64 and the fields of an encrypted key. The key goes on to the next piece of
base64 of 40 characters or more, whatever stands before it (the `2-` of `grep -n`, the name of a container, a time,
`[...]`), as long as that piece starts within 500 characters of the header or of the piece before it, and before the next
`-----BEGIN`. The price: the text between them is hidden too, so a sentence that names the header and has such base64
close after it loses the words between the two. A git SHA is no such piece. The text after the key stays, and so does a
header with no key after it.

**A secret in code and in options.** Also hidden: a quoted value after `:=` (`password := "…"`) and after a type
(`password: string = "…"`), the value of PHP's `define('DB_PASSWORD', '…')`, and of `--client-secret`, `--db-password`,
`--access-token`, `--api-token` and `--auth-token`. A word of letters after one of these five options and a space is read
as text: `the --client-secret option`.

**Names of a secret in other languages and of two words.** After the words above and the names of code (`password`, `api_key`,
`clientSecret`) worfy knows these, in any letter case, with accents or without them (`contrasena`, `haslo`, `Passwoerter`):

| Language | Names |
|---|---|
| English | `API key`, `access key`, `secret key`, `client secret`, `access token`, `credentials`, `passphrase`, `passcode` and the like |
| Russian, Ukrainian | the words for a password, a token, a secret and credentials, and for a key of access, of an API, of encryption, of a licence, a private or a secret one, in their cases |
| German | `Passwort`, `Kennwort`, also at the end of a word (`Datenbankpasswort`), `Zugangsdaten`, `API-Schlüssel`, `Zugangsschlüssel`, `geheimer Schlüssel` |
| French | `mot de passe`, `mdp`, `jeton`, `clé API`, `clé d'accès`, `clé secrète`, `clé privée` |
| Spanish | `contraseña`, `credenciales`, `clave de acceso`, `clave API`, `clave secreta`, `secreto del cliente` |
| Polish | `hasło`, `klucz API`, `klucz dostępu`, `tajny klucz`, `token dostępu`, `dane logowania` |

A few words may follow the name: `API key for staging: …`, `Passwort (prod): …`, `hasło do bazy: …`, `contraseña temporal: …`.
The value is read in each form of a pair above, in a name in bold, and in a column of a table with such a name. These words
stand in ordinary texts far more often than `password` does, so the value is hidden only after `:` or `=`, and only when it
looks like a secret: with a digit, a mark inside a word or letters mixed as in no name of code (`qWeRtYui`). After the name of
a password so do four words joined by hyphens and digits alone: right after the name, or six of them and more
(`Passwort für den Server: …`). Behind a plural with more words they are a count and stay (`Mots de passe compromis : 1200000`).
Sixteen digits and more are hidden after any name. What stays visible:

- one ordinary word, also of two parts or with a capital inside: `API key: required`, `Passwort: Zwei-Faktor`,
  `Passwort: WhatsApp`, `const passphrase = userInput`;
- an amount, one with a unit or two of them (`8–64 Zeichen`, `200k→50k`), a date, a version, a class of characters (`[a-z0-9]{8,}`);
- an address, a path, a file, also with the number of a line (`login2.ts:42`), keys pressed together (`Access key: Alt+Shift+S`);
- the key of an issue, a type, a path of code, the name of a variable (`API key: OPENAI_API_KEY`) or of a well-known service
  (`Passwort: 1Password`);
- what a text says of a secret: `length of the API key: 32ab`, `Länge der API-Schlüssel: …`, `credentials_id: …`, and in a
  Slavic language the genitive after another noun;
- the cells of a CSV whose header stands below one more row of single words, as in a dictionary (`en,ru`). A title or a phrase
  above the header (`Export, 2026-12-27`) is no such row.

`access token` and `client secret` end with a word worfy looks for by itself, so after them a value with a digit is hidden
as after `token` and `secret`, without the exceptions of this list: `Access token: 200k`, `length of the access token: 32ab`.

The bare words for a key (`Schlüssel`, `clé`, `clave`, `klucz` and the Russian one) and `identifiants` are no names: they mean
much besides secrets. The price: a password of letters alone (`Passwort: sonnenschein`, `Passwort: SunShine`,
`API key: red-kestrel`) stays visible after a name of this list, and so does one on the line after the name, but for a block of
YAML. A name of a protocol with a digit after the word for a password is hidden.

**Words that are no secret.** Some words stand where a secret would and are none, in every form above, in any letter case:

- the words secrets are called by, and stand-ins for one: `access`, `refresh`, `client`, `secret`, `token`, `password`,
  `credentials`, `key`, `word`, `value`, `invalid`, `test`, `dummy`, `fake`, `example`, `placeholder`, `changeme`, their
  plurals, and the Russian words for a password, a token, a secret and a key. So `GH_TOKEN=invalid`, `API_KEY: 'secrets'`
  and `redis://:password@host` stay as they are. The whole value must be such a word: `password1`, `access-2024` and
  `DB_PASSWORD=test,Kq9` are hidden;
- a member of a type made of strings: a value in quotes with `|` and another string behind it, on the next line too
  (`type SecretPart = 'signing' | 'legacy'`). It holds letters, `_` and `-` only; with a digit or another mark in it the
  value is hidden. A line `NAME='…' | …` of a shell and a row of a Markdown table are no type. A row is a line that starts or
  ends with `|`, or has the name right after a `|`; and the next line when it starts with `|` no deeper than the value's own
  line. A line of code printed with its number (`12 | type SecretKind = 'signing' | 'legacy'`) is a type.

The price: a real password that is one of these words, such as `password`, is shown. «Mask» and the own word list hide it.

**The name `pass`.** `DB_PASS`, `smtp.pass` and `pass` name a password as `password` does. The word `pass` of a test report
or of code is none, and what stands beside it stays: a count, a share, a time or a date (`pass: 12 tests`, `pass=1024`), a
path of a file, a version (`pass: v2.1.0`), an outcome (`{ pass: 'passed', fail: 'failed' }`), a value without a digit
outside a line `NAME=value`, `PASS: test_login2`, `ok ? 'pass' : 'fail1'`, `--pass` and `if ok: pass`. In an object an
agent wrote, a number of up to five digits and a text with a space under `pass` stay too. The price: a password that looks
like a file name stays visible behind such a name in small letters (`pass=Kq9x7Wz2.sh`); «Mask» hides it.

**A value alone in an object an agent wrote**, such as the input of a tool, is whole, so two words joined by a full stop
(`{ password: 'horse.battery' }`) are a password there, unless they are a path of code (`config.password`), a file or a host
(`accounts.example.com`). Under the name of a token they stay: `{ token: 'keyword.control' }` is a scope. So do three words and
more under the name of another secret.

**The default.** Every Project, a new one and one connected before, goes by «Secrets» in Mask mode until the person
changes its Masking in Project settings. A choice saved there stays, Off included.

**Settings that cannot be read.** When the Project's settings file is damaged or cannot be opened, nothing says what to
hide, and no message goes to the agent as if there were nothing. The refusal starts with `Not sent: worfy could not read
the Masking settings of the Project` and gives the reason. A Project that never saved a choice is not this case: it goes
by its default. Nor is a file another program holds for a moment, as an antivirus on Windows does: worfy reads it again a
few times within 150 ms, and refuses only when that fails too. The file with the own words is read in the same way. It never goes by the settings it read last, which may hide
less than the ones on disk.

- **A message from the input field** comes back into the field, under the refusal and a «Send as is» button. The button
  sends that whole message without Masking; a placeholder in it stays closed unless the person had opened it. The next
  message is refused again. A message whose level, chosen on the shield before, needs no own words goes too, such as
  one at Off: the settings have nothing to add to it. The preview says the refusal, without the button.
- **An answer to a question** is refused the same way, and its card shows the reason with «Send as is», which sends that
  answer unmasked, in the chat and in Needs you alike.
- **An answer to a Ticket in Needs you, and a message to a Session in error there,** are refused too, and the line under
  them has «Send as is»: it sends the words of the field as they stand by then, or the option or the «Done» that did not
  go. A window on a Linked machine has no such button, in the input field, in the chat or in Needs you: nothing goes past
  Masking from there.
- **A queued message** was masked when it was queued, but does not go either: the queue is held, the chat says why, and
  "Send queued" tries again.
- **A turn worfy sends itself** does not go: nobody is there to press the button. The chat of the Session says why. An
  Autopilot run stops with the reason, the continuation after a Limits wait is not sent, and a run of a Schedule fails
  with the reason: it closes the Session it had started, and removes the worktree once the Session's process is gone.
- **A Linked machine** reads «Not shown here: worfy could not mask this text» in place of every text of a Session, and
  of its own refused message only the first words, without the reason, and that it can be sent as is in worfy on the Machine
  of the Project. Each event and open request still arrives: its
  fields and worfy's own words are as they were, and a key the agent or a person wrote (in the input of a tool, a question
  over its answer) is `Not shown 1`, `Not shown 2`, … in its object. The buttons of a permission request keep worfy's words:
  one whose label quotes the agent (`Always allow host …`) says Allow, Always allow or Deny alone. The windows of this Machine show the history as before.

worfy sets a damaged settings file aside as `settings.json.unreadable-<time>`, beside its place, and the choice in it is
lost until the person looks at Masking in Project settings and presses Save. Until then the messages of that Project do
not go, after a restart of worfy too. What worfy itself writes into the settings meanwhile is no such choice. A choice
counts as lost while the settings hold none and a file set aside is no JSON object, so nobody can say what stood there, or has a
`masking` field. One set aside for another reason, with no Masking in it, stops nothing.

A level, a category or a mode this version of worfy does not know, written by a later version or by hand, is a choice too,
and nobody can read it: the messages are refused in the same way, and Project settings show the default until a Save. The
file stays in its place with its other settings; when worfy writes one of them, it first keeps a copy with the unknown
choice as `settings.json.unreadable-<time>`.

The own words lie in another file, `masking/store.json`. When it is damaged, worfy sets it aside as
`store.json.unreadable-<time>`, and each Project of that time has lost its list, whether it had one or not. Only when the
file is whole JSON that still holds its entries where worfy keeps them does it show which Projects had a list; the others
go on. Until the person looks at Own
words in Project settings, empty then, and presses Save, an empty list included, the messages of the Project are refused
as above, with that reason. A Project whose Masking hides no own words is not held back: at Off, with Own words turned
off, or on Detect only. Neither is a Project added later. The review sheet of a long paste shows there what the other
categories find, without the own words, and masks by them; a line of it says that the own words were not looked for, and
why. A Linked machine is stricter on Detect only: it gets
placeholders whatever the model got, so it reads «Not shown here…» in place of the texts of such a Project until the Save,
while its messages go on this Machine. «Always mask» is refused until then too.

`masking/store.json` also holds the placeholders of each Session. While the system does not let worfy open it (`EACCES`,
or another program keeps it busy), nothing can be masked, own words or not. So the messages and answers of every Project
whose Masking is on are refused as above, on Detect only and with Own words turned off as well. The reason names the file
and the code of the system. A file worfy can read and not write refuses a message with
a new value in the same words; one whose values worfy knows goes. «Send as is» goes all the
same: a value the person had opened in that message, or in a side question, then stays a placeholder for the agent, and
the chat says so when the message goes; a queued one gets its value when the file opens before that. Only a Project at Off
goes on. A Session is not resumed meanwhile, whatever the level: `The Session was not resumed: worfy could not read its
Masking table`, with the reason. A Linked machine reads «Not shown here…» in place of each text then, at Off too, and
still gets each event, a permission request among them. Once the file opens, nothing needs a Save.

A Project that has left the list has no Project settings to save. The refusal of its live Session names what is left: send
the message as is, or add the Project again and save there.

**Mask and Detect only.** Mask replaces what it finds. Detect only shows what Masking would hide and sends the text as
it is.

**Where it masks.** Every text worfy gives an agent goes through one point: the message of a Session, typed or pasted
into the input field, sent by a Card, by Autopilot, by the Orchestrator or from a Linked machine, for Claude Code and
Codex alike. What the person types into "Other" of a question goes through it too, on the Machine of the Session and
from a Linked machine, by the Session's own rules; the options picked are the agent's own words and go back as they are.
An attached text file is masked into a copy, and the agent gets the copy's path; the file itself is never written. The
name of the copy is masked as its text is, and its extension stays: `Acme report.txt` goes as `‹WORD_1› report.txt`, and
the chat shows the person the real name. A file from outside the Project, a PDF or another file that is not text too,
gets such a copy also when only its name holds a value. A text file larger than 4 MB, or one whose copy cannot be
written, is left out of the message with a notice: its real values never go. A Session whose folder is in no Project is
not masked; a git worktree of a Project is in it, wherever the worktree lies, and stays in it for a Session that runs
there when the worktree is removed, until another repository is made in that folder.

**When the Project leaves the list.** A live Session goes on masking until it ends by the settings and own words its
Project had last, those saved after its last message included; a Restart of its process and a change of the model keep
that. They serve this Session only: a new Session in the folder is in no Project and is not masked. "Always mask" is
refused there, as there is no Project whose word list to add to. When the Project is listed again, its settings count
again. A listed Project around the former one, such as the one whose folder holds its repository, masks the Session too:
each category and own word of either counts, and the shield shows the stronger level. That holds when a git worktree the
Session runs in is removed, before or after its Project left the list, and when the Project around leaves the list as
well. Another repository made in the folder of a removed worktree gets nothing of the former Project.

**Resume in a folder of no Project.** After a restart of worfy a removed worktree is in no Project. A Session whose
folder is gone cannot be resumed ([Sessions](sessions.md)); one whose folder was left behind, or made again without git
files, can be. If values were masked in it before (it has a table), it is masked by the default of a new Project, with no
own words; if not, it is not masked. The same holds for a finished Session whose Project left the list, and for the
copy that Fork from here makes in such a folder: it has the table of its source.

**Fork from here.** The new Session gets the whole table of its source, also when it goes on from an earlier message:
the chat shows the real values of the history it took over, a value keeps its placeholder, and a new one gets a number
the source has not used. From then on each has a table of its own, and neither changes the other. The first message of
the copy that carries a placeholder ends with the line for the model (below), as the copy may lack the message that had
it. When the table cannot be read or saved, the fork is refused with
`The masked values of this Session could not be copied`, and there is no new Session, transcript or table.
A table file set aside as damaged (below, "A damaged table file") holds no table any more: the fork then goes on
without one, like its source.

**The next Session of a Node.** The draft of an input field, and a queue handed over, stay with the Node when another
Session comes to it: "New Orchestrator Session", the new Session of a later Wave, one that starts over because the saved
conversation is gone or is on another Vendor or account, and a Session that had no turn before worfy restarted. So the
new Session starts with the whole table of the last one there. A placeholder of the draft or the queue keeps its value,
in the field, in the chat and for «Send as is», and a new value gets a number of its own; the two tables then go apart.
worfy does this for every such Session, as the draft is known to the window only: after `‹EMAIL_1›` in the last Session
the first email of the new one is `‹EMAIL_2›`, draft or no draft. The model gets nothing of the table: only a placeholder
that stands in a message. When Autopilot gives the Orchestrator back to a conversation from before, that one takes over
what was masked meanwhile too; a number it has already keeps its own value. A new Node, a scheduled run and a Session of
another Project start with an empty table.

**What worfy keeps as it is.** The names worfy writes itself are not masked: the Session's folder, the slash command a
message starts with, Epic, Ticket and branch names and the Project's path. A value that only overlaps one of them is
masked whole, and a key or a card number in the name of the slash command is masked all the same.

**The line for the model.** The first message of a Session that carries a placeholder ends with one line: values written
as `‹TYPE_N›` were hidden on purpose, keep each as it is and never guess the real value. A slash command stays first.
The line goes to the model only: the chat shows the message without it — a slash command's arguments too —, live and
when the history of a Claude Code or Codex Session (a fork made with Fork from here too) is opened again; the name of a
Codex Session and the Flight Recorder's search for a Wave's prompt leave it out. The same sentence anywhere but at the
end of the message, or ending a message with no placeholder and no attached file, is the person's own and stays. An
answer to a question never carries the line.

`/clear` begins another conversation, whose model has not read the line: the next message with a placeholder has it again,
also when worfy restarted in between. A value keeps its placeholder there.

A resumed Session does not get the line again. It gets it when its table was filled before any message with a
placeholder went to the model: worfy restarted between a paste or «Mask» on a selection and the message, the table came
from the Node's last Session, or a Linked machine read the history of a Session that ran without Masking. Then its next message with a placeholder ends with the
line, once. The same when the agent stopped before it began the turn of the message with the line: that message is back
in the queue, and has the line when it is sent again. A queued message handed to the Node's next Session, or kept by a
restart, counts as one with a placeholder also when only its attached file was masked.
A message that Codex refused to start a turn for does not count either: the next one with a placeholder has the line.
A table saved by a version of worfy that did not note this counts as one whose line was given.

**In the input field.** A pasted text is masked before it reaches the field, so the field and its draft hold
placeholders. A shield on the Send button counts the masked values; its menu chooses the level, the categories and
Detect only for this message only, shows Preview for the model, and ends with two lines: «Masking does not cover what
the agent reads itself» and «Masking can miss things». A paste of 300 characters or more opens a review sheet: the
original with every find marked beside the text for the model, «Insert masked» and «Insert as is». A click on a
placeholder offers «Send as is» for that value in this message, in every spelling it has there, and «Always mask», which puts the value on the Project's
own word list; a selection offers «Mask». The details are in [Sessions](sessions.md), "Masking in the input field" and
"Review sheet of a long paste".

The choice made on the shield, and «Send as is», hold until their message is sent. They stay with the draft over another
view, another Project and a restart of worfy, and go with it. The level, the categories and Detect only belong to the
draft: when another Session takes the Node, its field has the text and the files under the level they were written
with. «Send as is» belongs to the Session it was made in, whose table knows the value: another Session keeps that
placeholder closed. A field with nothing in it starts by the Project's settings in a new Session, and another Node
never gets the choice. A side question (`/btw`) goes by them as a message does, without the line for the model. While
the field is open, the shield follows the Project's settings as they are saved.

A send takes the choice out of the field at once, so a level chosen while the message is on its way is the next
message's. A send that fails brings the choice back with what comes back, and never opens what stands in the field by
then:

- The field is empty: the level comes back with the text or the file as it was.
- A text or a file stands in it already, or the person chose a level there meanwhile: the message goes by a level that
  hides everything either of the two would hide, the one the field has, chosen or the Project's, and the one that comes
  back. So does a file still being attached to the draft, also when the view it was dropped in is gone. A refused text
  comes back before the typed one, and its «Send as is» does not come with it: the placeholders stay closed. A level the
  person chose for either of the two stays chosen even when the Project hides as much at that moment, so weaker settings
  saved later, with the field open or closed, do not weaken the message. Stricter settings saved later do not raise it
  either: the message goes by the level chosen, with the text joined to it, and the shield shows that level.
  Off and Detect only hide nothing: beside them the message goes by the Project's settings.
- A command was typed there, or the message is one: it waits beside the field with its level and its «Send as is», the
  field keeps its own, and «Put back» joins them by these rules.
- Nothing comes back, as with a message of comments alone: no level comes back.

**Boundary hints in the field.** While the message's Masking turns a category on, a line under the attachments says
what it does not check: «Images are not checked» for an image attached to the message, and «The agent reads @… itself, without
Masking» for each file the prompt names with `@` (a word after `@` with a `/` or a file extension in it). An email or a
bare `@name` gives no hint.

**In the chat.** The events of a Session carry the placeholders. The Transcript shows the real values in their place,
with a dashed underline and the placeholder in the tooltip; «As the model saw it» above the log shows the placeholders.
A question card shows them the same way: the question, its options and the answer, one typed into "Other" too, live and in
the chat of a Product Session after a restart. So do that card and the line of its question in Needs you of the Project
panel, and the toast of a question whose Session is not on screen, its buttons too. The values come back after a restart
of worfy. The details are in [Transcripts and usage](transcripts-and-usage.md),
"Masked values".

**On a Linked machine.** A window of a Linked machine shows the placeholders, never the values, and its input field has
no shield; a level or «Send as is» that came from there with a message or a side question is refused. What the agent itself read, such as a key in the output of a command, is masked on the way there too, in the
history and in the live events; an event that cannot be masked is not sent. When only the table of the placeholders cannot
be saved, the history and the events go masked all the same, and the log of worfy says so. A text the agent is still writing appears
there by whole lines, a line behind, and whole once it is written; `/clear` does not cut the text of a Subagent. A value
found only in what went to a Linked machine keeps its placeholder after `/clear` too. The list of what waits for the person in the Project
panel, a notification, and on the card of a Session or the Orchestrator the error it stopped with, the reason a restart
cut it off and the status block are masked too, whole and before they are cut to fit or put on one line. When such a
text cannot be masked, the line «Not shown here: worfy could not mask this text» stands in its place. The words of worfy on the
buttons of a permission request are never masked, an own word of the Project among them or not; only what a label quotes is.
Two keys of one object that read alike once masked, two questions over their answers among them, stay two: the second ends in ` (2)`. An option of a
question or an MCP server picked there by its masked name is found by the real one; when two look alike once masked, the
choice is refused and is made on the Machine of the Session. An answer typed there is masked like a message; in it, a
placeholder that hid a value of the question itself reaches the agent as that value, and any other stays a placeholder.
⌘Z there of the Remove of a Session's Node brings the Node back with its real name, unless worfy on the Machine of the
Project was restarted between the two. A Node that comes back after such a restart with a placeholder in its name, and a
new Node made there for a Session whose name holds one, keep no name of their own and show the one from the Session's
history.
The Project's own word list is edited only on the Machine of the Project. A message sent from there is masked all the
same, by the Project's settings.

Masked there too, each by the table of the Session it is about, else by the Project's categories and own words:

- the Assistant's items;
- the title of a Session in the list of what waits for the person, cut to fit only after that;
- why an Autopilot run stopped, its background tasks and its calls that brought no result;
- the name of a live Session of a terminal, in the Sessions of a Project and in the list of Projects of the sidebar;
- the name of a Session started outside worfy, which its Node on the Canvas keeps; when it was cut to fit, its last word
  is left out there;
- the name of a deleted Session in the Trash; when it was cut to fit, its last word is left out there;
- on the Work track the names of Sessions and of their Subagents, and why a source has no data;
- in the Start Autopilot window what the Orchestrator runs in the background;
- the prompt of a Schedule, and why a run of it failed, was skipped or waits;
- a run in the Flight Recorder: why a step ended, its note, the names of agents, checks and scripts;
- the reason in the notification of a Ticket;
- the error of a call made from there, such as a Session that did not start; when the call names a folder of no Project,
  by every Project in turn.

What the detectors find is hidden whole there, also around a value the table knows: with `Acme` on the own word list,
`DB_PASSWORD=Acme-2024-prod` goes as `DB_PASSWORD=‹PASSWORD_1›`, not with the rest of the password beside the name. A
value of a line `NAME=value` with a mark in the middle goes as two placeholders there too, as in a message, and a new
password beside one the table knows is hidden: `DB_PASSWORD=X;API_TOKEN=Y` shows neither when only `X` is known. When a
new password gets one placeholder together with what stands beside it, the table holds the password alone too, so a later
text that repeats it is masked, and so is a password found inside a value the table knows whole. The rest of such a line,
and of a pair `password: value`, is in the table to be put back in place of its placeholder. When it reads as a word or the
next setting (`|production`, `;restart`, `,enabled`, `;Uid=sa;Pwd=`, `;PORT=5432`), it is hidden only right behind the value it followed or behind
another secret, and `the job |production is up` stays as it is; a value of the table inside it is hidden all the same. Any
other may be the second half of a password and is hidden wherever it stands: with a digit in it, with capitals and small
letters mixed, 16 characters long without a mark, behind another mark (`)battery`), or with a value under the name of a
secret (`;Pwd=hunter`). In a table saved by an earlier version each rest is hidden everywhere. A Session masked by an earlier
version may hold a command as such a rest (`;reboot`): there it stays hidden right behind the same password. Two values
of the table that overlap in a text are hidden as one.
A value in the input of a tool, or in another object an agent wrote, is read with the key it stands under: the
`password` of an MCP call `{"user": "app", "password": "…"}` is hidden, with one placeholder whatever marks it has, in a
nested object or a list too, and a number under such a key. Under any other key, and in a list that is the whole input, a
whole number of seven digits or more is hidden when the same digits in a text would be: a card number, or a phone the Session's table knows. A line, a size and a
time stay numbers. A reference such as `$DB_PASSWORD` or `<your key>` stays, as
in a text.

In what goes there, a value of the Session's table is hidden in another spelling too, with Masking off as well: an email,
a host, a client's or a person's name in any letter case, a card, a phone or an IBAN with other separators. A spelling
that may be an ordinary word stays: a value of fewer than four letters and digits, a host's name of one word, or a
person's name of one word in lower case (`mark` for `Mark`) is hidden only as the table has it. Another spelling inside
the Project's path stays too. A secret is hidden only as the table has it: another letter case is another secret.

Characters written as in a URL (`%40` for `@`) or in JSON (`\u041a`, its backslash doubled in JSON put into other JSON)
are read as what they stand for, in both directions: a password known as `Kq9x@7Wz2` is hidden as `Kq9x%407Wz2`, and one
known as `Kq9x%407Wz2` is hidden with its `@`. The own words are found so in a message to the model as well. A word in
such a spelling has a placeholder of its own, so the chat and Copy give each text back as it was written. The detectors
read a text as it is written: a new email with `%40` in it, one that is neither an own word nor in the table, stays
readable.

A short value does not take ordinary text with it there. A value of eight characters or more is hidden wherever it
stands, inside a word too; a shorter one only as a whole word, with no letter, digit or `_` beside it: `ab12` is hidden,
`ab123` is not. A password, a key or a token from an example, such as the `b` of `curl -u a:b`, is not looked for in
the rest of the chat when it is shorter than four characters, or reads as a word: letters, hyphens and apostrophes only,
fewer than 16 characters, and no capital after the first unless all letters are capitals (`password`, `PASSWORD`). A
closing backtick, comma, full stop, bracket or similar mark behind such a value does not count. The detectors still hide it where it
stands as a secret. A value after `--secret` or `--api-key` or in `API_KEY=`, `JWT_SECRET=` and the like is not looked for
either when it is a plain word: letters only, fewer than 16, with no capital in the middle (`meadow`, `Welcome`), or a
name in code whose every word is one secrets are called by (`client_secret`, `accessToken`, `access-token`). Any other is looked for,
as a whole word when it is shorter than eight characters: one with a digit, a mark, mixed case or a hyphen, and a name with
another word in it (`summer_pass`, `HUNTER_KEY`, and so `GH_ENTERPRISE_TOKEN` too). The name of a secret in code counts as a
word only in a value of this kind: after `DB_PASSWORD=client_secret` it is looked for, and a password found as
one of this kind later is looked for still. A password that a mark cuts into a plain word and a rest (`sunshine;Kq9`) is hidden whole
where it is repeated whole.

What a person hid is looked for everywhere, whatever it is: a piece hidden with «Mask», a value put on the own word list
with «Always mask», and an own word that is a secret of the Session as well. The table notes it, so it holds after a
restart, in a fork and in the next Session of the Node. A table saved by a worfy before this rule does not say what a
person hid. There each plain word that was looked for is looked for still, but for the words secrets are called by
("Words that are no secret"): `access` comes back into the conversation at once. A placeholder that was given stays the
name of its value. An older worfy that opens the table again looks for every such word as it did; read after that by
this version, the table counts as an old one.

**Settings.** "Masking" in Project settings holds the level, the category switches, Detect only and the own word list
([Projects](projects.md)).

#### What Masking does not cover

- **A short or simple password on a Linked machine.** A password, a key, a token or a secret of letters only and shorter
  than 16 characters (`sunshine`, `Welcome`; not `qWeRtYui`), and any password, key or token shorter than four, is hidden
  there only where a detector finds it: in `--password …` or `API_KEY=…`,
  not in a sentence that repeats it, and nowhere with Masking off. The same holds for the text of a Jira epic that goes to
  a model. Hidden everywhere, each word of an example would vanish
  from the conversation. A value of four to seven characters glued to other
  letters or digits stays visible: `ab12` in `xab12`. «Always mask» and «Mask» hide such a word everywhere it stands whole.
- **Some passwords of a pair `name: value`.** One without a digit that reads as a path (`password: horse.battery` in a text), or
  that names the secret again (`password: admin1.password`). Without quotes beside other text a password ends at its first
  `,`, `;`, `&`, `|`, `)`, `]` or `}`, so the rest of `{password: q7Wx)bZ4s}` stays visible, and one with a bracket that opens is
  read as code. The same holds for a line that ends with `;` or `,` (`password: q7W)bZ4s;`) and for a list of variables on
  one line (`"Env":["DB_PASSWORD=ab(c1)x"]`). Not found either is a value on the line after its name without a `|` or `>`, in a list (`[…]`), and after
  `password =` with spaces and without quotes when it reads as a path. In Markdown a password without a digit, in inline
  code or quotes of its own, or with a text after it is not found, and in a block of YAML neither is one with a space in it.
- **The key `dbPass`.** Only `pass` by itself or after `_`, `-` or a full stop is read as the name of a password.
- **A secret in a tool's input that no key names.** An object tells a secret by the key right above it. Not found on a
  Linked machine are the pair of a name and a value in fields of their own (`{"name": "DB_PASSWORD", "value": "…"}`), a
  list of arguments (`["--password", "…"]`), and an object under such a key (`{"password": {"value": "…"}}`), unless the
  value has a known format or stands in the Session's table. Nor is the rest of a password that the agent itself wrote
  around a placeholder (`‹WORD_1›-2024-prod`), except in a line `NAME=value` that starts with a secret name.
- **What a Linked machine gets as it is.** The Project's files, its Tickets among them, and what worfy reads from them,
  from git and from GitHub, the path of a Ticket through its Stages included: the person opened the Project to that
  Machine, and Masking hides values of texts, not files. A Terminal of the Project opened there shows its output as it
  is. The name of a Schedule: the person wrote it to tell one from another. In a run of the Flight Recorder the ids, the
  links and the names worfy gives itself: the window finds the steps by them. The list of runs holds no other text. The
  Canvas with its notes and the titles of its Nodes and Cards, but not the name of a Session on its Node, and the
  Project's settings: the person put them there, and the Linked machine shows and edits the same Canvas. The draft of a
  Profile, which a one-shot request of worfy's wrote: no Session holds it. The file of a Code story in the Project, as its
  other files; a story made by the button and the answers about any story show placeholders there, and so does the title of a
  story made by the button in [Results and the Library](results.md), with the same placeholders. On the Work track the titles of
  runs, pull requests, gates and Tickets.
- **A text cut before it was saved.** The journal of a run keeps the first part of a long text, and an Assistant's item
  saved by an earlier version of worfy keeps one line. Half of a value at the cut is no longer known as that value.
- **A text of no Session.** What names no Session, such as a Ticket, the prompt of a Schedule or an item of the
  Assistant about the Project, is masked by the Project's categories and own words: a piece hidden by hand in a Session
  is not known there. When the Project's settings cannot be read, such a text is not shown there at all. The numbers in
  its placeholders start again in each answer: `‹EMAIL_1›` of one list need not be `‹EMAIL_1›` of the next. The title of
  a line goes as it is, and so does a Ticket that names no question, action or reason: its line shows its Epic, number
  and title.
- **The text of a Jira epic.** The [Triage](app-shell.md#triage-of-a-jira-epic) sends it to a model by requests of its own,
  no Session. It is masked by the Project's categories and own words, with a table of the epic that goes with Unlink. A
  field with the name of a secret, in each language above, is hidden whole when it holds a value and not prose. A
  password named in one text is hidden in a comment that repeats it bare, but a plain word (`sunshine`) is not: that comment
  goes to the model as it is. The code Triage reads is not masked.
  [Research](app-shell.md#research-of-a-jira-epic) sends the code it reads as it is too, and the titles of the last changes in git after Masking; made again, it also sends the questions with the person's answers after Masking. When the settings cannot be read, nothing is sent.
- **A Code story and a question about its lines** ([Code stories](code-stories.md)) go to the model by requests of their own,
  no Session. The diff, the changed files with their names, the title, the text and the verdicts of the pull request, the Ticket,
  the spec of an Epic, the story, the selected lines and the question are masked by the Project's categories and own words, and
  the model reads no file itself. The answer gets the values back, each in the spelling it had, before the person sees it. The
  table of placeholders lives in memory, for one request; beside a story worfy keeps only those hidden values that the story and
  its answers have, for a Linked machine. When the settings cannot be read, or there are more values than Masking takes, nothing is
  sent, and the reason is shown. A text too long to send is cut at the end of a line or a word: no half of a key is left, but the
  first words of a value with spaces may be, and Masking may not know them for one.
- **A damaged table file.** worfy sets a file it cannot parse aside and starts a new one: what a Session hid by hand
  before that is no longer known, and only the Project's categories and own words hide it on a Linked machine. The own
  words are lost with it as well, and the messages wait for a Save of them ("Settings that cannot be read").
- **The name of an image, and of a file that goes by its own path.** An image goes under its name. A file of the Project
  goes by its path there, its name included, when it is not text or nothing in its text is hidden.
- **The Assistant's chat that may do everything.** With "What the chat may do" on "Everything" Masking does not work in
  the [Assistant's](assistant.md) chat, a Session of no Project: what the person writes there and what the chat reads goes
  to the model as it is.
- **The chat of one Assistant for two machines.** The other machine of the pair
  ([Assistant](assistant.md#one-assistant-for-two-machines)) gets the chat, the text of Summary and the rules of the
  Assistant as they are: they are of no Project, so its categories and own words do not work in them. Only a value that looks like a
  secret shows as "[redacted]". The items, the Journal, the cards and the system notification have placeholders there.
- **What the agent reads itself.** A file it opens with a tool, a file named with `@`, a database it queries, the output
  of a command it runs: Masking sees only the text worfy gives the agent.
- **What the Assistant's chat reads in worfy.** The answers of worfy's functions to it pass only the filter of secrets:
  contacts and the Project's own words in them go to the model as they are.
- **Images.** Text on a screenshot or a photo is not read.
- **The Terminal view.** What is typed into a Terminal goes to the shell as it is.
- **What it misses.** Detectors work by formats and keywords and can miss a value of an unusual form. Preview for the
  model, the review sheet and «Mask» on a selection are the way to check and to hide a piece by hand; «Always mask» keeps
  a missed word masked from then on.
- **«Send as is».** The value opened so goes to the model, and the agent's own transcript holds it.

### How it works

- **The values never leave the Machine.** The table "placeholder → value" of each Session lies in worfy's data folder,
  in one file with access for the owner only (0600 in a 0700 folder), as ssh keeps its keys. The table is read through
  `local` channels only, which the link never opens. A Linked machine gets with placeholders the history, the live
  events, the open requests, the queue, the MCP servers, the side answers, the errors and the notifications of a
  Session, what became of a chat command for Autopilot, the list of what waits for the person, the Assistant's items with
  the title of the rule each came by, and the texts of Autopilot, of Schedules and of
  the Flight Recorder; what still goes there as it is stands under "What Masking does not cover".
- **A long history is masked in steps.** The Subagents of a long Session may hold tens of MB of text. For a Linked machine they are
  masked a few milliseconds at a time, and nothing of the answer leaves before all of it is masked. When the table gets new
  values meanwhile, the masking goes on, and what was masked before is looked at again for them. When values come faster than that, the
  answer leaves after five such looks, with every value the table had when the last look began; the next answer is masked with the rest. Changed settings, or a table
  that lost a value, start the masking anew. A masked Subagent is kept by its content for as long as somebody asks about
  the Session, and 15 minutes more. It is masked again when it may hold a value the table got since.
- **One value, one placeholder.** Within a Session a value keeps its placeholder, and a placeholder is never masked
  again: a repeated text reaches the model byte for byte the same, so the prompt cache holds. A word hidden with «Mask»
  and then put on the own word list, with «Always mask» or in Project settings, keeps the placeholder of «Mask» in any
  letter case; «Mask» on a value that has a placeholder already gives that one. In the input field two spellings of a
  value, such as `Acme` and `ACME` of the own word list, an email in two letter cases or a card number with other
  separators, have a placeholder each, so «Insert as is» and «Send as is» give the model the very text that was pasted.
  What stays masked goes to the model under the first placeholder of the value, and the shield counts the value once. Values the detectors find by different
  categories stay apart: a password that is an own word too has a placeholder of each. The one exception is a value
  found as `‹SECRET_N›`, the type of a piece hidden by hand: an own word shares it.
- **A table the disk refuses waits in memory.** When a new Session gets its id from Claude Code or Codex, or `/clear` begins
  a conversation, its table is saved under that id. If the write fails, the Session goes on: the table stays in memory,
  a Linked machine reads it there, and each placeholder keeps its value. The same holds for the values found in a text
  for a Linked machine. worfy writes what waits right after anything else it saves in that file, before each message to
  the agent, when the table is read again (at most one try in five seconds), and when it quits. What the disk refuses
  then too is lost, and so is what waits when worfy crashes: a number the agent has seen may then stand for another
  value. Until worfy quits, the Session that comes next to the Node takes the table over as it does a written one; after a
  restart it does so only when the table was written.
- **A table lives as long as its history.** A Session's table goes once Claude Code or Codex no longer keeps the
  Session's transcript; a table saved within the last hour is kept whatever its history says, and so is each table while a
  folder its history may lie in is on a disk that is not there (an unmounted volume, a link that leads nowhere). That is the
  folder of Claude Code or `projects` in it, and the folder of Codex or `sessions` and `archived_sessions` in it. A link
  that leads nowhere counts in any folder below these too, so while one is there, the tables of that Vendor stay. The table of a fork is
  saved anew and goes with the transcript of the fork, not with that of its source. The table of the last Session on a
  Node stays without a transcript as well, while the Node is on the Canvas: a draft there may need it. As each new Session
  takes the table over, a value masked on the Orchestrator's Node stays on this Machine as long as the Project does. Once
  the Node is deleted or archived, which drops its drafts, the first rule holds again. A Project taken off the list
  keeps such tables, for when it comes back.
- **The masked copy of an attached file goes with its table.** A copy lies in `attachments/masked/<id>/` of worfy's data
  folder, and the table of each Session whose agent got its path notes it, a fork's too: the agent may read the file
  again as long as its conversation can go on. At a start of worfy, once the last of these tables has gone, the copy is
  deleted. The next Session of a Node takes over the values, but only the copies of the queued messages it gets itself.
  A copy no table notes, such as one an earlier version made or one whose note was lost with a damaged table file, goes
  once it is 30 days old, the time Claude Code keeps a transcript by default. A copy that a message still waiting for
  its Session names always stays, and when worfy cannot read these messages or does not know every folder of the
  history, it deletes none. Only what worfy made is deleted: a folder with an id for its name and one file in it, right
  in the place of the copies. The person's own file is never touched, a link is not followed, and a folder with anything
  else in it stays whole.
- **The default is read, not written.** The Project's settings file holds the `masking` field only once the person
  changes Masking; without it the Project goes by «Secrets». So a Project
  connected before the default changed gets it with nothing rewritten on disk. After a choice was
  lost, with a damaged file or one this version cannot read, a Save in Project settings writes the default out: that tells a
  choice from a lost one.
- **Forms of a command line.** Beside the detectors, a few patterns shared with Terminal AI find the password in a URL,
  with a user or without (`redis://:…@host`), in `curl -uuser:…`, `curl -su user:…` and in quotes after `curl -u user:`
  or `mysql -p`, after `sshpass -p`, `redis-cli -a` and `redis-cli --pass`, with quotes or without, the word after a
  scheme such as `Authorization: ApiKey …`, and a value with an escaped character (`NAME=$'…'`, `NAME="a\"b"`,
  `NAME=ab\&c`). A find of theirs that overlaps one of a detector is joined with it.
- **No entropy measure.** Secrets are found by known formats and names, never by how random a string looks: randomness
  is the main source of false finds in code and logs. The quality bar: on made-up developer texts, «Secrets» hides every
  key of a known format and nothing in code, a diff, or a log of git SHAs, UUIDs and paths.

### Implementation

| Part | Where |
|---|---|
| Categories, levels and the engine, shared by main and the renderer | `src/shared/masking/categories.ts`, `src/shared/masking/engine.ts`, `src/shared/masking/detectors.ts`, `src/shared/masking/pairs.ts`, `src/shared/masking/command-forms.ts`, `src/shared/masking/dumps.ts`, `src/shared/masking/names.ts`, `src/shared/masking/words.ts`, `src/shared/masking/encoded.ts`, `src/shared/masking/placeholders.ts` |
| Masking of a Session's message and its attachments, the field's channels | `src/main/agent/session/masking.ts`, `src/main/ipc/agent.ts` |
| Settings and own words that cannot be read: the refusal, and a file set aside | `src/shared/masking/unreadable.ts`, `src/main/agent/session/masking.ts` (`settingsNow`, `settingsToShow`, `wordsMissing`), `src/main/masking/store.ts` (`lostWords`), `src/main/projects/settings.ts` (`projectMaskingSettings`, `savedByHand`), `src/main/storage/json-file.ts` (`readAgain`, `setAsidesOf`) |
| The line for the model and its cut from the history the chat reads | `src/shared/masking/model-line.ts`, `src/shared/transcript/parse.ts`, `src/main/vendors/codex/history.ts`, `src/shared/chat/session-log.ts`, `src/shared/flight-recorder/from-transcript.ts` |
| The live events, side answers, open requests, errors and other texts of a Session for a Linked machine, and the answers from there | `src/main/agent/client-events.ts` |
| What a Linked machine reads of the history: the values of the table, the finds around them, the keys of an object | `src/main/agent/session/masking.ts` (`HistoryMasker`, `maskedData`) |
| The Subagents of a Session for a Linked machine: masked in steps, kept by their content | `src/main/agent/session/masked-records.ts` (`MaskedRecords`) |
| The list of what waits for the person and the notifications for a Linked machine | `src/main/asks/linked.ts`, `src/main/notify.ts` |
| The Assistant's items, Autopilot, Schedules and the live Sessions of a terminal for a Linked machine | `src/main/ipc/assistant.ts`, `src/shared/assistant/linked.ts`, `src/main/agent/app-orchestrators.ts`, `src/main/ipc/autopilot.ts`, `src/main/ipc/schedules.ts`, `src/main/ipc/claude-home.ts` |
| The list of Projects, the Work track and the Start Autopilot window for a Linked machine | `src/main/ipc/project-pulse.ts`, `src/main/ipc/work-track.ts`, `src/main/ipc/autopilot-prepare.ts` |
| The names of Sessions in the Layout for a Linked machine, and a Node that comes back from there | `src/main/layout/linked.ts`, `src/main/ipc/layout.ts` |
| A run of the Flight Recorder for a Linked machine | `src/main/flight-recorder/linked.ts`, `src/main/ipc/runs.ts` |
| The errors of a Linked machine's calls | `src/main/link/caller.ts`, `src/main/link/ipc-adapter.ts`, `src/main/push/handlers.ts` |
| The app's Masking of Sessions: the Project of a folder, its settings and word list | `src/main/agent/app-registry.ts`, `src/main/projects/project-of-folder.ts` |
| The store of tables and word lists | `src/main/masking/store.ts` |
| The masked copies of attached files, and when they go | `src/main/masking/copies.ts`, `src/main/agent/session/masking.ts` (`maskedFile`, `noteCopies`), `src/main/agent/app-registry.ts` (`pruneMaskingTables`) |
| A table the disk refuses | `src/main/agent/session/masking.ts` (`saveOrHold`), `src/main/masking/store.ts` (`holdTable`, `saveHeld`), `src/main/agent/app-registry.ts` (`sharedRegistry`, at the quit) |
| The table of a fork | `src/main/masking/store.ts` (`copyTable`), `src/main/agent/node-sessions.ts` (`fork`) |
| The table of a Node's next Session, and which Session was the last | `src/main/agent/session/masking.ts` (`takeOver`), `src/main/masking/store.ts` (`sessionOfNode`, `noteNode`), `src/main/agent/app-registry.ts` (`pruneMaskingTables`) |
| The Masking of a Code story and of a question about its lines | `src/main/stories/build-masking.ts`, `src/main/stories/ask-masking.ts`, `src/main/stories/linked.ts`, `src/main/jira/masking.ts` |
| The Project's settings and the default | `src/shared/projects/action-templates.ts`, `src/main/projects/settings.ts` |
| The shield, a masked piece's menu, the boundary hints | `src/renderer/session/composer/Masking.tsx`, `src/renderer/session/composer/masking-input.ts`, `src/renderer/session/MessageInput.tsx` |
| The choice kept with the draft, and a side question masked by it | `src/renderer/session/drafts.ts`, `src/renderer/session/side-questions.ts`, `src/main/agent/session.ts` |
| The review sheet of a long paste | `src/renderer/session/MaskingSheet.tsx` |
| Real values in the chat | `src/renderer/session/transcript-view.ts`, `src/renderer/session/Transcript.tsx`, `src/renderer/session/QuestionCard.tsx` |
| Real values in Needs you and in the toast of a question | `src/renderer/project-panel/NeedsYou.tsx`, `src/renderer/session/question-toast.ts`, `src/renderer/toast/ToastRegion.tsx` |
| Masking in Project settings | `src/renderer/shell/ProjectSettings.tsx` |

Main tests: the quality bar on the fixtures of `test/fixtures/masking/` in `test/contract/masking-engine.test.ts`; the
detectors in `test/unit/masking-engine.test.ts`; the names of secrets in other languages and of two words in
`test/unit/masking-names.test.ts`; passwords of URLs, phones, document numbers and birth dates in `test/unit/masking-url-phone.test.ts`; own words in every
Unicode form and of any length in `test/unit/masking-own-words.test.ts`; a Code story in
`test/contract/story-masking.test.ts`, a question about one in `test/contract/story-ask.test.ts`; the pairs of YAML, JSON and code that are hidden and that stay in
`test/unit/masking-pairs.test.ts`, with their table in `test/masking-pairs.ts`; that `pairs.ts` only adds to what `detectors.ts` hid before
it, and that a masked text stays as it is, in `test/unit/masking-frozen.test.ts`; the forms of a command line in `test/unit/secret-command-forms.test.ts`; values with encoded characters, `sshpass` and `redis-cli` in
`test/unit/masking-encoded.test.ts`; the life of a masked copy in `test/contract/masking-copies.test.ts`; what reaches the driver of Claude Code and Codex in
`test/contract/masking-send.test.ts`; a Project that leaves the list and Resume in a folder of no Project in
`test/contract/masking-project-gone.test.ts`; the table of a fork in `test/contract/session-fork-masking.test.ts`;
the table of a Node's next Session in `test/contract/masking-next-session.test.ts`;
settings that cannot be read in `test/contract/masking-unreadable.test.ts`;
the words that are no secret, plain words and what a person hid in `test/unit/masking-plain-words.test.ts`;
the history as a Linked machine reads it in `test/unit/masking-history.test.ts`, with the values of `.env` lines in
`test/unit/masking-history-env.test.ts`, and a long one masked in steps in `test/contract/masked-records.test.ts`; the store in `test/contract/masking-store.test.ts`; the settings and the default
in `test/contract/masking-settings.test.ts`; a Linked machine in `test/contract/masking-link.test.ts`,
the three senders of live events and the views of Sessions in `test/contract/client-events-senders.test.ts`, the list of
what waits and the notifications in `test/contract/linked-texts.test.ts`, the other lists, runs and errors in
`test/contract/linked-answers.test.ts`, the names of Sessions in the Layout in
`test/contract/layout-linked-names.test.ts`, the Assistant's items in `test/unit/assistant-window.test.ts`; the field, the
choice kept with the draft and the boundary hints in `test/unit/masking-input-field.test.tsx`; a side question by the
choice in `test/contract/agent-side-question.test.ts`; the review sheet in `test/unit/masking-sheet.test.tsx`; the
chat in `test/unit/masking-chat.test.tsx`, a question card and the toast of a question in `test/unit/question-card.test.tsx`, Needs you in
`test/unit/project-panel-needs-you.test.tsx` and `test/unit/project-panel-resume.test.tsx`; the built app in `test/e2e/masking.spec.ts`.
