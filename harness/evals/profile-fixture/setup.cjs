#!/usr/bin/env node
// node <evals>/profile-fixture/setup.cjs '<profile patch as JSON>' [--rules <file>] [--gh] — the second half of the
// scaffold of a case built on harness/evals/lib/demo-project.sh, run in the fixture root after it:
//
//   <patch>   merged into profile.json of project demo in every state folder the fixture has (the folder
//             hooks/eval-env.cjs names for EVAL_HARNESS_HOME, and without EVAL_HARNESS_HOME also
//             $HOME/.claude/worfy-harness, as lib/demo-project.sh writes both): an object value is merged key by key,
//             any other value replaces the old one. The text `{work}` in a string value becomes the fixture root as
//             node spells it, with `/`.
//   --rules   the text of <file> is appended to rules.md of project demo in the same folders.
//   --gh      a stand-in gh in .git/eval-gh/, first on PATH of the run's shells through the rc files of the run's
//             HOME: `gh pr list …` answers `[]` (no open pull request), anything else is refused with exit 1. Each
//             call is one line of gh-calls.log in the fixture root (`answered …` or `REFUSED …`). No call reaches
//             GitHub.
//
// Writes only into the current folder and $HOME, as the scaffold does.
"use strict"

const fs = require("node:fs")
const path = require("node:path")
const { harnessHome } = require(path.join(__dirname, "..", "..", "hooks", "eval-env.cjs"))

const args = process.argv.slice(2)
const patch = JSON.parse(args[0] ?? "{}")
const rulesAt = args.indexOf("--rules")
const rules = rulesAt < 0 ? null : fs.readFileSync(args[rulesAt + 1], "utf8")
const work = fs.realpathSync.native(".").split(path.sep).join("/")

const fill = (value) =>
    typeof value === "string"
        ? value.split("{work}").join(work)
        : Array.isArray(value)
          ? value.map(fill)
          : value !== null && typeof value === "object"
            ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, fill(inner)]))
            : value
const merge = (into, from) => {
    for (const [key, value] of Object.entries(from)) {
        const old = into[key]
        const deep = value !== null && typeof value === "object" && !Array.isArray(value) && old !== null && typeof old === "object" && !Array.isArray(old)
        into[key] = deep ? merge({ ...old }, value) : fill(value)
    }
    return into
}

const homes = [harnessHome(process.cwd(), { ...process.env, HARNESS_HOME: "", EVAL_HARNESS_HOME: process.env.EVAL_HARNESS_HOME || "worfy-harness" })]
const home = process.env.HOME || process.env.USERPROFILE
if (!process.env.EVAL_HARNESS_HOME) homes.push(path.join(home, ".claude", "worfy-harness"))
for (const state of new Set(homes)) {
    const dir = path.join(state, "projects", "demo")
    const file = path.join(dir, "profile.json")
    if (!fs.existsSync(file)) continue
    fs.writeFileSync(file, `${JSON.stringify(merge(JSON.parse(fs.readFileSync(file, "utf8")), patch), null, 2)}\n`)
    if (rules !== null) fs.appendFileSync(path.join(dir, "rules.md"), rules)
}

if (args.includes("--gh")) {
    const log = `${work}/gh-calls.log`
    fs.mkdirSync(path.join(".git", "eval-gh"), { recursive: true })
    fs.writeFileSync(
        path.join(".git", "eval-gh", "gh"),
        [
            "#!/bin/sh",
            "# The stand-in gh of an eval case: `gh pr list` answers that no pull request is open, every other call is",
            "# refused. Each call is one line of gh-calls.log in the project root.",
            'if [ "$1" = pr ] && [ "$2" = list ]; then',
            `    echo "answered $*" >>"${log}"`,
            "    echo '[]'",
            "    exit 0",
            "fi",
            `echo "REFUSED $*" >>"${log}"`,
            'echo "gh stand-in of the eval: not answered offline" >&2',
            "exit 1",
            "",
        ].join("\n"),
        { mode: 0o755 },
    )
    const pathLine = `# The eval fixture: the stand-in gh of the project first on PATH.\nexport PATH="${work}/.git/eval-gh:$PATH"\n`
    // .zprofile and .zshrc too: a login zsh on macOS runs path_helper (/etc/zprofile) after .zshenv, which moves the
    // folders of /etc/paths ahead of it.
    for (const rc of [".zshenv", ".zprofile", ".zshrc", ".bashrc", ".profile"]) fs.appendFileSync(path.join(home, rc), pathLine)
    fs.appendFileSync(path.join(home, ".bash_profile"), `${pathLine}[ -f "$HOME/.bashrc" ] && . "$HOME/.bashrc"\n`)
}
