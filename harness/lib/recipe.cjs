// Check recipes: the file beside a ticket that says what the worfy app opens for one manual item and where to look.
// `<tickets root>/<epic>/checks/<NN>-<item>.json`, named by the line `- check: ../checks/<NN>-<item>.json` under the
// item (lib/evidence.cjs). bin/check-recipe reads them with these rules; bin/TICKETS.md, "Check recipe", is the
// description for people. The worfy app keeps a copy of the rules and is held to this one, word for word, by the shared
// cases bin/tests/fixtures/recipe/cases.json: a change of a rule goes into both.
//
//   readRecipe(text)            {ok: true, recipe} | {ok: false, problems: [{kind, field, text}]}, sorted by field; kind is
//                               "form" (the file is broken) or "not-supported" (a name or a version kept for later);
//                               field is `look[0].see`, or "" for the file as a whole
//   readRecipeSessions(text)    `sessions.json` of the folder of `data`: {ok: true, data} or {ok: false, problems}
//   readRecipeTalk(text)        a file of its `talks/`: {ok: true, lines} or {ok: false, problems}, one problem, field "line 3"
//   readRecipeScript(text)      a script of its `agent/`: null, or what is wrong with it, {kind, field: "line 3", text}
//   recipeFileAllowed(name)     whether a file of the folder may have this path below it, on every system
//   readRecipeData(open, read)  the folder of `data` as a whole, by a reader of its files: {ok: true, data} or {ok: false, problems}
//   recipeNameOf(name)          {ticket, item} of a file name `<NN>-<item>.json`, or null
//   recipePictureOf(epic, path) `<epic>/evidence/…` below the tickets root a path of `open.files` leads to, or null
//   recipeDataOf(epic, path)    `<epic>/checks/…` below the tickets root `data` leads to, or null
//   recipeIsStale(recipe, {hash, checked})  the recipe was written for other words than the item has now
//   findSection(text, heading)  {ok: true, from, to} — the lines of the section, `to` exclusive — or {ok: false, reason}:
//                               "no-section" or "ambiguous"
//
// Pure functions, no fs: what needs the disk is bin/check-recipe's. CommonJS, like evidence.cjs.
"use strict"

const RECIPE_PLACES = ["text", "pictures", "app"]
// Names kept for later: a recipe with one of them is not broken, it is not supported yet.
const RECIPE_PLACES_LATER = ["page", "terminal"]
const RECIPE_CANNOT = ["machine", "account", "time", "system", "live"]
// The views of the app but those of one epic, which the made-up project does not have.
const RECIPE_VIEWS = ["canvas", "session", "pipeline", "history", "pull-requests", "jira", "acceptance", "schedules", "week", "settings"]
const RECIPE_THEMES = ["light", "dark"]
const RECIPE_FILE_BYTES = 64 * 1024
// The limits of the folder of `data`, all its files together.
const RECIPE_DATA_FILES = 50
const RECIPE_DATA_BYTES = 2 * 1024 * 1024
const SOURCES = ["spec", "ticket", "adr", "epic"]
const TITLE_MAX = 120
const LINE_MAX = 200

const ITEM = /^[0-9a-f]{16}$/u
const COMMIT = /^[0-9a-f]{7,40}$/iu
const HEADING_LINE = /^ {0,3}#{1,6}[ \t]+\S/u
const NOT_ONE_LINE = /[\p{Cc}\u2028\u2029]/u
const PICTURE = /[^/]\.(?:png|jpe?g|webp|gif)$/iu

const MISSING = "is missing"
const NOT_OBJECT = "expected an object"

// --- the rules: a rule takes a value and its field and gives the problems, [[field, text], …] --------------------
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v)
const why = (test) => (value, field) => {
    const text = value === undefined ? MISSING : test(value)
    return text === null ? [] : [[field, text]]
}
const line = (most) =>
    why((v) => {
        if (typeof v !== "string") return "expected text"
        if (v.trim() === "") return "is empty"
        if (NOT_ONE_LINE.test(v)) return "expected one line"
        return v.length > most ? `is longer than ${most} characters` : null
    })
const matching = (pattern, wanted) => why((v) => (typeof v === "string" && pattern.test(v) ? null : `expected ${wanted}`))
const oneOf = (list) => why((v) => (typeof v === "string" && list.includes(v) ? null : `expected one of ${list.join(", ")}`))
const number = why((v) => (Number.isSafeInteger(v) && v >= 1 ? null : "expected a whole number from 1"))
const heading = (value, field) => {
    const found = line(Infinity)(value, field)
    return found.length || HEADING_LINE.test(value) ? found : [[field, 'expected the whole heading line, marks included: "## …"']]
}
// The folder of the epic does not matter for the form: the path leads out of checks/ to its own evidence/ whatever its name.
const picture = why((v) =>
    typeof v === "string" && recipePictureOf("epic", v) !== null
        ? null
        : 'expected a picture of the evidence folder of this epic: "../evidence/<name>.png", also jpg, jpeg, webp, gif',
)
const dataFolder = why((v) => (typeof v === "string" && recipeDataOf("epic", v) !== null ? null : 'expected a folder inside checks/: "data/<name>"'))
const optional = (rule) => (value, field) => (value === undefined ? [] : rule(value, field))
const list = (entry, least, most) => (value, field) => {
    if (value === undefined) return [[field, MISSING]]
    if (!Array.isArray(value)) return [[field, "expected a list"]]
    const size = value.length < least || value.length > most ? [[field, `expected ${least} to ${most} entries, got ${value.length}`]] : []
    return [...size, ...value.flatMap((each, i) => entry(each, `${field}[${i}]`))]
}
const own = (value, key) => (Object.hasOwn(value, key) ? value[key] : undefined)
// An object with the fields of `shape` and, unless it is `loose`, no other: a misspelt `not_real` must not pass in silence.
const object = (shape, loose = false) => (value, field) => {
    if (value === undefined) return [[field, MISSING]]
    if (!isObject(value)) return [[field, NOT_OBJECT]]
    const at = (key) => (field === "" ? key : `${field}.${key}`)
    const extra = loose ? [] : Object.keys(value).filter((key) => !Object.hasOwn(shape, key))
    return [...Object.keys(shape).flatMap((key) => shape[key](own(value, key), at(key))), ...extra.map((key) => [at(key), "no such field here"])]
}
// One of several shapes, told apart by the value of `key`, which is one of `names`.
const oneShapeOf = (key, names, shapeOf) => (value, field) => {
    if (!isObject(value)) return [[field, value === undefined ? MISSING : NOT_OBJECT]]
    const wrong = oneOf(names)(own(value, key), `${field}.${key}`)
    return wrong.length ? wrong : object({ [key]: () => [], ...shapeOf(value[key]) })(value, field)
}

// --- the shape of a recipe ------------------------------------------------------------------------------------------
const known = () => [] // looked at before the shape is chosen
const common = {
    version: known,
    item: matching(ITEM, "the hash of the item's text: 16 hex digits"),
    title: line(TITLE_MAX),
    written_for: matching(COMMIT, "a commit: 7 to 40 hex digits"),
}
const look = list(object({ do: line(LINE_MAX), see: line(LINE_MAX) }), 1, 3)
const prepared = optional(list(line(LINE_MAX), 0, 5))
const notReal = line(LINE_MAX)
const TEXT_OPEN = {
    spec: { section: heading },
    ticket: { ticket: number, section: heading },
    adr: { adr: number, section: heading },
    epic: {},
}
const SHAPES = {
    text: { open: oneShapeOf("from", SOURCES, (from) => TEXT_OPEN[from]), not_real: optional(notReal) },
    pictures: { open: object({ files: list(object({ path: picture, theme: oneOf(RECIPE_THEMES) }), 1, 4) }), not_real: notReal },
    app: {
        open: oneShapeOf("view", RECIPE_VIEWS, (view) => (view === "session" ? { session: line(LINE_MAX) } : {})),
        data: optional(dataFolder),
        not_real: notReal,
    },
}
const CANNOT_SHAPE = { ...common, cannot: oneOf(RECIPE_CANNOT), why: line(LINE_MAX) }

const byField = (a, b) => (a.field === b.field ? 0 : a.field < b.field ? -1 : 1)
const form = ([field, text]) => ({ kind: "form", field, text })
const broken = (...problems) => ({ ok: false, problems: problems.sort(byField) })
const later = (field, what) => broken({ kind: "not-supported", field, text: `${what} is not supported yet` })

/** The recipe of the file `text`, or everything that is wrong with it, by field. */
function readRecipe(text) {
    if (Buffer.byteLength(text, "utf8") > RECIPE_FILE_BYTES) return broken(form(["", "is larger than 64 KB"]))
    let raw
    try {
        raw = JSON.parse(text.replace(/^\uFEFF/u, ""))
    } catch {
        // Not the parser's own reason: it quotes the text of the file.
        return broken(form(["", "is not JSON"]))
    }
    if (!isObject(raw)) return broken(form(["", NOT_OBJECT]))
    const has = (key) => Object.hasOwn(raw, key)
    if (!has("version")) return broken(form(["version", MISSING]))
    if (typeof raw.version !== "number") return broken(form(["version", "expected the number 1"]))
    // Another version has other fields: nothing more can be said of it.
    if (raw.version !== 1) return later("version", raw.version)
    if (has("cannot") && has("place")) return broken(form(["cannot", "a recipe has place or cannot, not both"]))
    const place = own(raw, "place")
    if (RECIPE_PLACES_LATER.includes(place)) return later("place", place)
    let problems
    if (has("cannot")) problems = object(CANNOT_SHAPE)(raw, "")
    else if (RECIPE_PLACES.includes(place)) problems = object({ ...common, place: known, look, prepared, ...SHAPES[place] })(raw, "")
    else {
        // The place is not known: only the fields every recipe has are judged.
        const wrong = has("place") ? oneOf(RECIPE_PLACES)(place, "place") : [["place", `${MISSING}: a recipe has place or cannot`]]
        problems = [...wrong, ...object({ ...common, look: optional(look), prepared }, true)(raw, "")]
    }
    return problems.length ? broken(...problems.map(form)) : { ok: true, recipe: raw }
}

// --- the folder of `data`: what the made-up copy of the app shows ----------------------------------------------------
const SESSION_KINDS = ["orchestrator", "session", "product"]
const NAME = "[A-Za-z0-9][A-Za-z0-9_-]{0,63}"
const DATA_NAME = new RegExp(`^${NAME}$`, "u")
const TALK_FILE = new RegExp(`^talks/${NAME}\\.jsonl$`, "u")
const whole = (most) => why((v) => (Number.isSafeInteger(v) && v >= 1 && v <= most ? null : `expected a whole number from 1 to ${most}`))
const SESSIONS_SHAPE = {
    version: known,
    script: optional(matching(DATA_NAME, "the name of a file of agent/, without .jsonl")),
    sessions: list(
        object({
            title: line(TITLE_MAX),
            kind: oneOf(SESSION_KINDS),
            talk: optional(matching(TALK_FILE, 'a file of talks/: "talks/<name>.jsonl"')),
            repeat: optional(whole(500)),
            // The app takes a Session idle for a day off its canvas.
            minutes_ago: optional(whole(23 * 60)),
        }),
        0,
        12,
    ),
}

/** `sessions.json` of the folder of `data`: the Sessions the copy has, or everything that is wrong with the file. */
function readRecipeSessions(text) {
    let raw
    try {
        raw = JSON.parse(text.replace(/^\uFEFF/u, ""))
    } catch {
        return broken(form(["", "is not JSON"]))
    }
    if (!isObject(raw)) return broken(form(["", NOT_OBJECT]))
    if (!Object.hasOwn(raw, "version")) return broken(form(["version", MISSING]))
    if (raw.version !== 1) return later("version", raw.version)
    const problems = object(SESSIONS_SHAPE)(raw, "")
    if (problems.length) return broken(...problems.map(form))
    const twice = raw.sessions.flatMap(({ title, kind }, i) => {
        const before = raw.sessions.slice(0, i)
        return [
            ...(before.some((each) => each.title === title) ? [[`sessions[${i}].title`, "another Session has this title"]] : []),
            ...(kind === "orchestrator" && before.some((each) => each.kind === kind) ? [[`sessions[${i}].kind`, "there is one orchestrator at most"]] : []),
        ]
    })
    return twice.length ? broken(...twice.map(form)) : { ok: true, data: raw }
}

const TALK_FIELDS = {
    type: (v) => (v === "user" || v === "assistant" ? null : "expected one of user, assistant"),
    at: (v) => (Number.isFinite(v) && v >= 0 ? null : "expected the seconds from the start of the talk"),
    content: (v) => ((typeof v === "string" || Array.isArray(v)) && v.length > 0 ? null : "expected text or a list of blocks"),
    agent: (v) => (v === undefined || (typeof v === "string" && DATA_NAME.test(v)) ? null : "expected letters, digits, - and _"),
    result: (v) => (v === undefined || isObject(v) ? null : NOT_OBJECT),
}

/** A talk of the folder of `data`, one message in a line, or its first line that is wrong. */
function readRecipeTalk(text) {
    const lines = []
    for (const [i, each] of text.replace(/^\uFEFF/u, "").split(/\r?\n/u).entries()) {
        if (each.trim() === "") continue
        const wrong = (reason) => broken(form([`line ${i + 1}`, reason]))
        let value
        try {
            value = JSON.parse(each)
        } catch {
            return wrong("is not JSON")
        }
        if (!isObject(value)) return wrong(NOT_OBJECT)
        for (const [field, rule] of Object.entries(TALK_FIELDS)) {
            const reason = rule(own(value, field))
            if (reason !== null) return wrong(`${field}: ${reason}`)
        }
        const extra = Object.keys(value).find((key) => !Object.hasOwn(TALK_FIELDS, key))
        if (extra !== undefined) return wrong(`${extra}: no such field here`)
        lines.push(value)
    }
    return lines.length ? { ok: true, lines } : broken(form(["", "holds no line"]))
}

// What a line {"fake": …} of a script of the stand-in agent may say, with the fields of each. The app's own tests know more
// lines and fields; those name a path of the computer, and the data of a recipe comes from a repository.
const SCRIPT_LINES = {
    wait_message: [],
    wait_interrupt: [],
    wait_release: ["name"],
    exit: [],
    crash: ["error"],
    stderr: ["text"],
    context: ["usage", "error"],
    mcp: ["servers", "error"],
    permission: ["toolName", "toolUseId", "messageId", "input", "suggestions", "keepSignal", "crash", "bypassImmune", "decisionReason", "agentID"],
    question: ["toolUseId", "questions", "agentID"],
    account: ["info", "error"],
    models: ["models"],
    commands: ["commands"],
}
// A script starts over after its last line: one of these keeps it from running in a circle.
const SCRIPT_STOPS = ["wait_message", "exit", "crash"]

/** What is wrong with a script of the stand-in agent, a file of `agent/`: its first line that is; null when it may be played. */
function readRecipeScript(text) {
    let stops = false
    for (const [i, each] of text.split(/\r?\n/u).entries()) {
        if (each.trim() === "") continue
        const wrong = (reason) => form([`line ${i + 1}`, reason])
        let value
        try {
            value = JSON.parse(each)
        } catch {
            return wrong("is not JSON")
        }
        if (!isObject(value)) return wrong(NOT_OBJECT)
        // A message of the agent, shown as it stands.
        if (!Object.hasOwn(value, "fake")) continue
        const { fake, ...fields } = value
        const allowed = typeof fake === "string" && Object.hasOwn(SCRIPT_LINES, fake) ? SCRIPT_LINES[fake] : null
        if (allowed === null) return wrong(`fake: expected one of ${Object.keys(SCRIPT_LINES).join(", ")}`)
        const extra = Object.keys(fields).find((key) => !allowed.includes(key))
        if (extra !== undefined) return wrong(`${extra}: no such field here`)
        stops ||= SCRIPT_STOPS.includes(fake)
    }
    return stops ? null : form(["", 'never waits and never ends: one line has to be {"fake": "wait_message"}, or {"fake": "exit"}'])
}

// A part of a path no system reads another way: no `..`, no separator or drive of Windows, no device name, no `.git`.
// eslint-disable-next-line no-control-regex
const badPart = (part) => /^\.{0,2}$|[\\:*?"<>|\u0000-\u001f\u007f]|[. ]$/u.test(part) || /^(?:\.git|git~\d+|con|prn|aux|nul|com\d|lpt\d)(?:\..*)?$/iu.test(part)
const harmlessPart = (part) => /^\.git(?:ignore|attributes|keep)$/u.test(part)

/** Whether a file of the folder of `data` may have this path below it, `/` between the parts: the copy writes it on either system. */
const recipeFileAllowed = (name) => name.split("/").every((part) => !badPart(part) || harmlessPart(part))

/**
 * What the folder of `data` says for a recipe that opens `open`: its Sessions, each with the lines of its talk, or everything
 * that is wrong. `read(name)` gives the text of a file by its path below the folder, null when there is none.
 */
function readRecipeData(open, read) {
    const problems = []
    const at = (kind, field, text) => void problems.push({ kind, field, text })
    const fileProblems = (name, found) => found.forEach((p) => at(p.kind, "data", `${name}: ${p.field === "" ? "" : `${p.field} `}${p.text}`))
    const file = read("sessions.json")
    const said = file === null ? { ok: true, data: { version: 1, sessions: [] } } : readRecipeSessions(file)
    if (!said.ok) {
        fileProblems("sessions.json", said.problems)
        return { ok: false, problems }
    }
    const { script, sessions } = said.data
    if (script !== undefined) {
        const name = `agent/${script}.jsonl`
        const text = read(name)
        const wrong = text === null ? null : readRecipeScript(text)
        if (text === null) at("missing", "data", `there is no ${name}`)
        else if (wrong !== null) fileProblems(name, [wrong])
    }
    const talks = sessions.map((session) => {
        if (session.talk === undefined) return { ...session, lines: [] }
        const text = read(session.talk)
        const talk = text === null ? null : readRecipeTalk(text)
        if (talk === null) at("missing", "data", `there is no ${session.talk}`)
        else if (!talk.ok) fileProblems(session.talk, talk.problems)
        return { ...session, lines: talk !== null && talk.ok ? talk.lines : [] }
    })
    if (open.view === "session") {
        const opened = sessions.find((each) => each.title === open.session)
        if (opened === undefined) at("form", "open.session", "no Session of the data has this title")
        else if (opened.kind !== "orchestrator" && opened.talk === undefined) at("form", "open.session", "this Session has no talk to show")
    }
    return problems.length ? { ok: false, problems } : { ok: true, data: { ...said.data, sessions: talks } }
}

/** The ticket and the item a recipe's file name says, `<NN>-<item>.json`; null for another name. */
function recipeNameOf(name) {
    const m = /^(\d{2,})-([1-9]\d*)\.json$/u.exec(name)
    return m ? { ticket: Number(m[1]), item: Number(m[2]) } : null
}

// `path` from the folder `from` of `epic`, as the parts of a path below the tickets root; null for one that is absolute, has
// a `\`, a `:`, a space or a backtick, or leaves the tickets root.
function resolved(epic, from, path) {
    if (NOT_ONE_LINE.test(path) || /^\/|[\\:\s`]/u.test(path)) return null
    const parts = [epic, from]
    for (const part of path.split("/")) {
        if (part === "" || part === ".") continue
        if (part !== "..") parts.push(part)
        else if (parts.pop() === undefined) return null
    }
    return parts
}
const below = (parts, epic, folder) => (parts !== null && parts.length >= 3 && parts[0] === epic && parts[1] === folder ? parts.join("/") : null)

/** The picture a path of `open.files` names, `<epic>/evidence/…` below the tickets root; null when it is none there. */
function recipePictureOf(epic, path) {
    return PICTURE.test(path) ? below(resolved(epic, "checks", path), epic, "evidence") : null
}

/** The folder `data` names, `<epic>/checks/…` below the tickets root; null when it is not below the epic's checks/. */
function recipeDataOf(epic, path) {
    return below(resolved(epic, "checks", path), epic, "checks")
}

/** Whether the recipe was written for other words than the item has now; the recipe of a ticked item is not opened again. */
function recipeIsStale(recipe, { hash, checked }) {
    return !checked && recipe.item !== hash
}

// --- a section of a document: the rule the worfy app cuts a section out by ----------------------------------------------
const FENCE = /^ {0,3}(`{3,}(?=[^`]*$)|~{3,})/u
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/u

/**
 * Where the section of `heading` — the whole heading line — lies in `text`, by line index (end exclusive): up to the next
 * heading of its level or above. A `#` line inside a fenced code block is no heading; spaces at the end of the line do not
 * count. This fence rule is the one of the app's reader of sections, which takes at most three spaces before a fence, so it
 * is not lib/code-fence.cjs.
 */
function findSection(text, heading) {
    const lines = text.replace(/^\uFEFF/u, "").split(/\r\n|\n|\r/u)
    // The end of the last line starts no line of its own.
    if (lines.at(-1) === "") lines.pop()
    let open = null
    const levels = lines.map((each) => {
        const fence = FENCE.exec(each)?.[1]
        if (open !== null) {
            if (fence !== undefined && fence[0] === open[0] && fence.length >= open.length && each.trim() === fence) open = null
            return 0
        }
        if (fence !== undefined) open = fence
        return fence !== undefined ? 0 : (HEADING.exec(each)?.[1].length ?? 0)
    })
    const wanted = heading.trimEnd()
    const at = lines.flatMap((each, i) => (levels[i] > 0 && each.trimEnd() === wanted ? [i] : []))
    if (at.length !== 1) return { ok: false, reason: at.length ? "ambiguous" : "no-section" }
    const from = at[0]
    const next = levels.findIndex((level, i) => i > from && level > 0 && level <= levels[from])
    return { ok: true, from, to: next < 0 ? lines.length : next }
}

module.exports = {
    RECIPE_PLACES,
    RECIPE_PLACES_LATER,
    RECIPE_CANNOT,
    RECIPE_VIEWS,
    RECIPE_THEMES,
    RECIPE_FILE_BYTES,
    RECIPE_DATA_FILES,
    RECIPE_DATA_BYTES,
    readRecipe,
    readRecipeSessions,
    readRecipeTalk,
    readRecipeScript,
    recipeFileAllowed,
    readRecipeData,
    recipeNameOf,
    recipePictureOf,
    recipeDataOf,
    recipeIsStale,
    findSection,
}
