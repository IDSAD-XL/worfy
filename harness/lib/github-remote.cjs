// The GitHub repository a git remote names (bin/ticket mark, bin/review-history).
//
//   githubRepository(url)   {owner, name}, or null: not on GitHub
//
// The addresses: https://github.com/<owner>/<repo>, git@github.com:<owner>/<repo>, ssh://git@github.com/<owner>/<repo>.
// A person with two GitHub accounts names the second one in the ssh config (`Host github.com-work`, `HostName github.com`),
// and the remote is git@github.com-work:<owner>/<repo>: `ssh -G -- <name>` prints the host such a name stands for and
// connects to nothing. It runs only for an ssh address whose own host is not GitHub's; a name that starts with "-" is
// refused before it. ssh.github.com is github.com on port 443. An https address has no such names.
//
// $GITHUB_REMOTE_SSH, when set, names the program run instead of ssh from PATH (a test's stand-in; .mjs, .cjs and .js run
// with this node).
//
// CommonJS: the scripts of bin/ are CommonJS.
"use strict"

const { spawnSync } = require("node:child_process")

const SSH_TIMEOUT_MS = 10000
const HTTPS = /^https?:\/\/(?:[^@/]+@)?github\.com\/(.+)$/i
const SSH_URL = /^ssh:\/\/(?:[^@/\s]+@)?([^/:@\s]+)(?::\d+)?\/(.+)$/i
const SCP = /^(?:[^@/:\s]+@)?([^/:@\s]+):(?!\/\/)(.+)$/
// one letter before ":" is a drive of Windows, no host
const DRIVE = /^[A-Za-z]:/

const onGithub = (host) => /^(?:ssh\.)?github\.com\.?$/i.test(host)

/** The host ssh connects to for `name`, or "" when ssh gives none. */
function sshHost(name) {
    const over = process.env.GITHUB_REMOTE_SSH
    const [file, before] = !over ? ["ssh", []] : /\.[cm]?js$/.test(over) ? [process.execPath, [over]] : [over, []]
    const r = spawnSync(file, [...before, "-G", "--", name], { encoding: "utf8", timeout: SSH_TIMEOUT_MS, windowsHide: true, stdio: ["ignore", "pipe", "ignore"] })
    return r.status === 0 ? (/^hostname (\S+)/m.exec(r.stdout)?.[1] ?? "") : ""
}

function githubRepository(url) {
    const written = String(url ?? "").trim()
    const https = HTTPS.exec(written)
    const ssh = https || DRIVE.test(written) ? null : (SSH_URL.exec(written) ?? SCP.exec(written))
    const place = https ? https[1] : ssh?.[2]
    const repository = place === undefined ? null : /^\/?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(place)
    if (!repository) return null
    if (ssh && !onGithub(ssh[1]) && (ssh[1].startsWith("-") || !onGithub(sshHost(ssh[1])))) return null
    return { owner: repository[1], name: repository[2] }
}

module.exports = { githubRepository }
