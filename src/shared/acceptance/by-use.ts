// "Accept by use" (worfy-guided-acceptance ticket 08): which Epic of worfy's own repository is offered to the owner for
// one click, because it ran in their Stable copy for two weeks and nobody complained, and which of its checks that click
// may close. worfy closes nothing by itself, and the line it asks for says "not checked".
//
// Pure functions over the workflow model: no Node, no DOM, and the day is given. Which builds had the Epic and on which
// days worfy was used is found by src/main/acceptance/by-use.ts; the service (src/main/acceptance/service.ts) puts the
// two together for the card, and once more when the owner clicks.
import type { ByUseItem, StayReason } from '../ipc/acceptance'
import type { EvidenceItem, Ticket } from '../workflow/types'
import { doneOnlyInBranch } from '../workflow/waves'
import { isEpicLine } from './epic-line'
import { asksQuestion, blockedOnOwner, itemWaitsForOwner } from './queue'

/** The build with the whole Epic is this many days old at least. */
export const BY_USE_DAYS = 14
/** worfy was used on this many of those days at least. */
export const BY_USE_USED_DAYS = 7
/** How far back the builds are read: a longer run reads "30 days or more". */
export const BY_USE_MAX_DAYS = 30
/** "Not yet" hides the card for this many days. */
export const NOT_YET_DAYS = 14

// ── days ─────────────────────────────────────────────────────────────────────

const DAY_MS = 24 * 60 * 60 * 1000
const two = (value: number): string => String(value).padStart(2, '0')

/** The local day of a time, `YYYY-MM-DD`. */
export function dayOf(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

/** The day `count` days after `day` (before it, when negative). */
export const addDays = (day: string, count: number): string => new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10)

/** Whole days from one day to another. */
export const daysBetween = (from: string, to: string): number => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS)

// ── what the builds say ──────────────────────────────────────────────────────

/** The unbroken run of builds, up to today's, that have the whole Epic. */
export interface EpicUse {
  /** The first day of the run; BY_USE_MAX_DAYS ago when it began then or earlier. */
  since: string
  /** The days after `since` worfy was used on: counted as the days that have passed are, so never more of them. */
  used: number
}

/** `16 days`, `30 days or more`. */
export function daysText(days: number): string {
  return days >= BY_USE_MAX_DAYS ? `${BY_USE_MAX_DAYS} days or more` : `${days} day${days === 1 ? '' : 's'}`
}

/**
 * The owner's words of every line written by this click. Always these, and always English: "not checked" is what tells
 * such a line from a check somebody made.
 */
export const byUseWords = (days: number, used: number): string => `accepted by use, not checked: ${daysText(days)} in the Stable copy, worfy used on ${used} of them`

// ── what stays with the owner ────────────────────────────────────────────────

/** Why a check is not closed by use, as the card says it. */
export const STAY_TEXT: Readonly<Record<StayReason, string>> = {
  machine: 'needs another machine or another build',
  decision: 'asks for your decision',
  security: 'is about security or access',
  money: 'is about money',
  setup: 'needs a set-up by hand',
  loss: 'may lose data or cannot be undone',
  copy: 'does not name the Stable copy',
  unread: 'has a line worfy cannot read',
}

/**
 * The beginnings of words that keep a check with the owner. The list errs on the safe side: a word too many leaves one
 * check more to the owner, a word too few closes what nobody looked at. A space stands for any white space.
 */
// shortcut: accepts the old Russian token of the Tickets of this repository, remove once their documents are English
const STAY_WORDS: Readonly<Record<Exclude<StayReason, 'unread' | 'copy'>, readonly string[]>> = {
  machine: [
    'windows', 'linux', 'пк', 'pc', 'linked machine', 'dev[ -]?(?:build|copy|сборк)', 'pnpm dev', 'пользовател\\p{L}* macos', 'macos user', 'уч[её]тн\\p{L}* запис\\p{L}* macos',
    '(?:друг|втор)\\p{L}* (?:машин|компьютер|machine|mac)', '(?:another|other|second) (?:machine|computer|mac)',
  ],
  decision: [
    'подтверд', 'подтвержд', 'утверд', 'утвержд', 'реш\\p{L}* (?:без|за) владельц', 'решил', 'решит', 'решени\\p{L}* по', 'выб(?:ра|ер|ир|ор)\\p{L}* (?:\\p{L}+ ){0,4}вариант',
    'adr', 'approv', 'confirm', 'decid', 'decision', '(?:choos|chose|pick)\\p{L}* (?:\\p{L}+ )?(?:variant|option)',
  ],
  security: [
    'парол', 'секрет', 'токен', 'ключ', 'masking', 'маскир', 'доступ', 'разреш', 'приватн', 'вход', 'войти', 'войд', 'аккаунт',
    'password', 'secret', 'token', 'permission', 'allow', 'private', 'access', 'account', 'credential', 'keychain', 'api[ -]?key', 'oauth', 'sign(?:s|ed|ing)?[ -]?in', 'log(?:s|ged|ging)?[ -]?in',
  ],
  money: ['расход', 'стоимост', 'цен[аыуе]', 'деньг', 'денег', 'оплат', 'платн', 'бюджет', 'usd', 'cost', 'price', 'pricing', 'bill', 'money', 'spend', 'paid', 'budget', 'console'],
  setup: [
    'подлож', 'слома', 'руками', 'убей', 'в терминале', 'усып', 'без сети', 'песочниц', 'тестов\\p{L}* (?:project|проект|репозитори)', 'трет\\p{L}* (?:старт|запуск)',
    'sandbox', 'test (?:project|repositor)', 'broken', 'by hand', 'kill', 'in (?:a|the) terminal', 'wi-?fi', 'offline', 'asleep', 'sleep', 'third start',
  ],
  loss: [
    'удал', 'потер', 'теря', 'восстан', 'перен[оеё]с', 'откат', 'откач', 'миграц', 'ст[её]р', 'стира', 'очист', 'очищ', 'перезапис', 'смерж', 'влей', 'влит', 'закр\\p{L}* pr',
    'merg', 'push', 'delet', 'remov', 'restor', 'migrat', 'roll(?:s|ed|ing)?[ -]?back', 'los[et]', 'losing', 'loss', 'eras', 'overwrit', 'discard',
  ],
}

/** A command to type, in a code span: `ps -p 71`, `bin/ticket block …`. Whoever reads its answer looks outside worfy. */
const COMMAND = /`(?:[^\s`]*\/)?(?:sudo|p?kill|killall|pgrep|ps|ticket|git|gh|profile(?:-set)?|node|npm|npx|pnpm|bash|zsh|sh|curl|python3?|rm|ssh|gate|claude|codex)(?![\p{L}\p{N}_.-])/iu

/** `\b` knows no Cyrillic letter: a word begins where no letter or digit stands before it. */
const wordStart = (words: readonly string[]): RegExp => new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.join('|').replaceAll(' ', '\\s+')})`, 'iu')

const STAY: Readonly<Record<keyof typeof STAY_WORDS, RegExp>> = {
  machine: wordStart(STAY_WORDS.machine),
  decision: wordStart(STAY_WORDS.decision),
  security: wordStart(STAY_WORDS.security),
  money: wordStart(STAY_WORDS.money),
  setup: wordStart(STAY_WORDS.setup),
  loss: wordStart(STAY_WORDS.loss),
}
const MAC = wordStart(['mac'])
// The comments of a review are looked at where they stand, on GitHub or in a draft made for the check.
// shortcut: accepts the old Russian token of the Tickets of this repository, remove once their documents are English
const COMMENTS = wordStart(['комментари', 'comment'])
// shortcut: accepts the old Russian token of the Tickets of this repository, remove once their documents are English
const REVIEW_PLACE = wordStart(['github', 'submit', 'черновик', 'draft'])
const byHand = (text: string): boolean => STAY.setup.test(text) || COMMAND.test(text) || (COMMENTS.test(text) && REVIEW_PLACE.test(text))

/** The kind of machine this worfy runs on, as `needs:` names it. */
export type ByUsePlatform = 'mac' | 'windows' | 'linux'

/**
 * Whether a check must be made somewhere else than in the Stable copy of this machine. The words count beside a `needs:`
 * line too: a check that needs this machine may need a second one as well ("on the Mac, while the PC sleeps").
 */
function elsewhere({ needs, text }: Pick<EvidenceItem, 'needs' | 'text'>, platform: ByUsePlatform): boolean {
  if (needs !== null && (needs.platform !== platform || needs.copy === 'dev' || needs.copy === 'ci')) return true
  return STAY.machine.test(text) || (platform !== 'mac' && needs === null && MAC.test(text))
}

/** Why the check stays with the owner; null when a click by use may close it. The manual mark is read too: `(manual, on the PC)`. */
export function stayReason(item: Pick<EvidenceItem, 'text' | 'needs' | 'errors'>, title: string, platform: ByUsePlatform): StayReason | null {
  const { text } = item
  // A `needs:` or an Evidence line that does not read may name another machine, or a Fail.
  if (item.errors.length > 0) return 'unread'
  if (elsewhere(item, platform)) return 'machine'
  if (STAY.decision.test(text)) return 'decision'
  // The title counts here only: a check of a Ticket about secrets may not name them itself.
  if (STAY.security.test(text) || STAY.security.test(title)) return 'security'
  if (STAY.money.test(text)) return 'money'
  if (byHand(text)) return 'setup'
  if (STAY.loss.test(text)) return 'loss'
  // `needs: mac` alone may be a bill, a report or another app: only the Stable copy is what the owner used.
  return item.needs !== null && item.needs.copy !== 'stable' ? 'copy' : null
}

// ── which Epic is offered ────────────────────────────────────────────────────

/** Done in main: a Ticket done only in its worktree branch is not. */
const done = (ticket: Ticket): boolean => ticket.state === 'done' && !doneOnlyInBranch(ticket)

/** A rework Ticket, by the name the skill owner-check gives it, or an author's own. */
const REWORK = wordStart(['rework'])

/**
 * An acceptance Ticket: nothing but the owner's checks is left of it. No PR, no branch, not claimed, its blockers done,
 * what the agents prepared ticked. An open rework Ticket has the same shape, and is work still to do. One that asks a
 * `Question:` waits for more than checks: closing them by use would close the Ticket with its question unanswered.
 */
function isAcceptance(ticket: Ticket, tickets: readonly Ticket[]): boolean {
  if (ticket.pr || (ticket.prs ?? []).length > 0 || ticket.branch || ticket.unreadBranch !== undefined) return false
  if ((ticket.state !== 'open' && !blockedOnOwner(ticket)) || asksQuestion(ticket)) return false
  if (REWORK.test(ticket.title) || REWORK.test(ticket.slug)) return false
  if (!ticket.blockedNums.every((num) => tickets.some((each) => each.num === num && done(each)))) return false
  const items = ticket.evidence ?? []
  return items.every((item) => item.manual || item.checked) && items.some(itemWaitsForOwner)
}

/** The numbers of the Epic's Tickets done in main, in order: another set is another state of the Epic. */
export const doneNums = (tickets: readonly Ticket[]): number[] => tickets.filter(done).map((ticket) => ticket.num).sort((a, b) => a - b)

/**
 * A Fail that speaks against the Epic: a manual item whose last line is `fail`, a `fail` dated `since` or
 * later, even when a `pass` followed, and one without a date that no `pass` followed.
 */
function failed(tickets: readonly Ticket[], since: string | null): boolean {
  return tickets.some((ticket) =>
    (ticket.evidence ?? []).some(
      (item) =>
        item.manual &&
        (item.state === 'failed' ||
          item.evidence.some((line, at) => {
            if (line.verdict !== 'fail') return false
            const dates = line.ref.match(/\d{4}-\d{2}-\d{2}/gu) ?? []
            if (dates.length === 0) return !item.evidence.slice(at + 1).some((later) => later.verdict === 'pass')
            return since !== null && dates.some((date) => date >= since)
          })),
    ),
  )
}

/** Why an Epic is not offered, as main says it when the owner clicks a card that is out of date. */
export type ByUseBlock = 'not-worfy' | 'open-tickets' | 'failed' | 'days' | 'no-checks' | 'sent' | 'not-yet'

export const BLOCK_TEXT: Readonly<Record<ByUseBlock, string>> = {
  'not-worfy': 'only worfy itself has a Stable copy',
  'open-tickets': 'it has a Ticket that is not done',
  failed: 'one of its checks has a Fail',
  days: 'it has not been in your Stable copy long enough',
  'no-checks': 'it has no check left that may be closed by use',
  sent: 'a decision on one of its checks is on its way',
  'not-yet': 'you answered Not yet',
}

export interface ByUseOffer {
  /** Days from the first build with the whole Epic to today, at most BY_USE_MAX_DAYS. */
  days: number
  used: number
  /** The checks the click may close, by Ticket and item. */
  items: ByUseItem[]
  /** The line that the owner accepted the Epic, closed last; null without one, and while a check stays. */
  epicLine: ByUseItem | null
  stay: (ByUseItem & { reason: StayReason })[]
}

export interface ByUseInput {
  /** The Tickets of the one Epic. */
  tickets: readonly Ticket[]
  /** The Project's repository is worfy's own. */
  worfy: boolean
  platform: ByUsePlatform
  today: string
  /** The decision sent on an item and not recorded yet; `fail` counts whatever became of it. */
  sent: (ticket: Ticket, item: EvidenceItem) => { verdict: 'pass' | 'fail'; state: 'sent' | 'not-recorded' } | null
  /** The day "Not yet" ends; null without one in force. */
  notYet: string | null
}

/** Why the Epic is not offered whatever the builds say; null when only the days are left to ask. */
export function blockOf({ tickets, worfy, platform, today, sent, notYet }: ByUseInput): ByUseBlock | null {
  if (!worfy) return 'not-worfy'
  if (doneNums(tickets).length === 0 || !tickets.every((ticket) => done(ticket) || isAcceptance(ticket, tickets))) return 'open-tickets'
  if (failed(tickets, null)) return 'failed'
  const waiting = tickets.flatMap((ticket) => (ticket.evidence ?? []).filter(itemWaitsForOwner).map((item) => ({ ticket, item })))
  for (const { ticket, item } of waiting) {
    const mark = sent(ticket, item)
    if (mark?.verdict === 'fail') return 'failed'
    if (mark?.state === 'sent') return 'sent'
  }
  const { items, epicLine } = checksOf(tickets, platform)
  if (items.length === 0 && epicLine === null) return 'no-checks'
  return notYet !== null && today < notYet ? 'not-yet' : null
}

/** The Epic's checks that wait, apart: what a click may close, the Epic's own line, and what stays. */
function checksOf(tickets: readonly Ticket[], platform: ByUsePlatform): Pick<ByUseOffer, 'items' | 'epicLine' | 'stay'> {
  const items: ByUseItem[] = []
  const stay: ByUseOffer['stay'] = []
  let epicLine: ByUseItem | null = null
  for (const ticket of [...tickets].sort((a, b) => a.num - b.num)) {
    for (const item of (ticket.evidence ?? []).filter(itemWaitsForOwner)) {
      const check: ByUseItem = { num: ticket.num, item: item.index, text: item.text }
      const reason = stayReason(item, ticket.title, platform)
      if (reason !== null) stay.push({ ...check, reason })
      // A second such line is a check like any other: only one can go last.
      else if (epicLine === null && isEpicLine(item.text)) epicLine = check
      else items.push(check)
    }
  }
  return { items, epicLine: stay.length === 0 ? epicLine : null, stay }
}

/** The card of an Epic, or why there is none. `use`: what the builds say of it; null when no run of them has the Epic. */
export function offerOf(input: ByUseInput, use: EpicUse | null): ByUseOffer | ByUseBlock {
  const block = blockOf(input)
  if (block !== null) return block
  if (use === null) return 'days'
  if (failed(input.tickets, use.since)) return 'failed'
  const days = Math.min(daysBetween(use.since, input.today), BY_USE_MAX_DAYS)
  if (days < BY_USE_DAYS || use.used < BY_USE_USED_DAYS) return 'days'
  return { days, used: use.used, ...checksOf(input.tickets, input.platform) }
}
