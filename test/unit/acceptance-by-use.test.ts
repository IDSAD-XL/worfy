// The rule of "Accept by use" (worfy-guided-acceptance ticket 08, src/shared/acceptance/by-use.ts): which Epic of worfy
// itself is offered for one click after two weeks in the Stable copy, and which of its checks stay with the owner.
// Each condition is broken alone in an Epic that is offered without it, and each row of the table of what stays is asked
// in Russian and in English. The days are given; no clock is read. Every Epic and text is invented.
import { describe, expect, it } from 'vitest'
import { STAY_TEXT, addDays, blockOf, byUseWords, dayOf, daysText, daysBetween, offerOf, stayReason, type ByUseInput, type ByUseOffer, type EpicUse } from '../../src/shared/acceptance/by-use'
import { isEpicLine } from '../../src/shared/acceptance/epic-line'
import type { EvidenceItem, EvidenceLine, Ticket } from '../../src/shared/workflow/types'

const TODAY = '2026-12-28'

const line = (verdict: 'pass' | 'fail', ref: string): EvidenceLine => ({ kind: 'owner-check', verdict, ref, platform: 'mac', copy: 'stable', sha: 'abc1234', scrub: null, line: 20 })

const item = (index: number, text: string, extra: Partial<EvidenceItem> = {}): EvidenceItem => ({
  index,
  text,
  checked: false,
  manual: true,
  needs: { platform: 'mac', copy: 'stable' },
  evidence: [],
  errors: [],
  line: index,
  state: 'not-verified',
  reason: 'no evidence',
  ...extra,
})

const ticket = (num: number, state: Ticket['state'], evidence: EvidenceItem[], extra: Partial<Ticket> = {}): Ticket => ({
  epic: 'shop',
  num,
  slug: `t${num}`,
  title: `Ticket ${num}`,
  statusRaw: state,
  state,
  statusAt: '2026-12-10T10:00Z',
  waits: null,
  blockedReason: null,
  pr: null,
  blockedRaw: null,
  blockedNums: [],
  blockedParsed: true,
  files: [],
  filesListed: true,
  fromBranch: null,
  evidence,
  ...extra,
})

const PREPARED = item(1, 'Contract test of the list', { manual: false, checked: true, needs: null, state: 'verified', reason: null })
const built = (extra: Partial<Ticket> = {}, items: EvidenceItem[] = [item(1, '(manual) The panel shows the list')]): Ticket => ticket(1, 'done', items, { pr: 41, ...extra })
const acceptance = (extra: Partial<Ticket> = {}, items: EvidenceItem[] = [PREPARED, item(2, '(manual) The list keeps its place'), item(3, '(manual) The owner accepted the Epic')]): Ticket => ticket(2, 'open', items, { blockedNums: [1], ...extra })

const input = (over: Partial<ByUseInput> = {}): ByUseInput => ({ tickets: [built(), acceptance()], worfy: true, platform: 'mac', today: TODAY, sent: () => null, notYet: null, ...over })
const use = (days = 16, used = 12): EpicUse => ({ since: addDays(TODAY, -days), used })
const offered = (over: Partial<ByUseInput> = {}, of: EpicUse | null = use()): ByUseOffer => {
  const offer = offerOf(input(over), of)
  if (typeof offer === 'string') throw new Error(`not offered: ${offer}`)
  return offer
}
const refs = (items: readonly { num: number; item: number }[]): string[] => items.map(({ num, item: at }) => `${num}.${at}`)

describe('days', () => {
  it('a day is the local one, and days are counted whole over a month and a change of the clock', () => {
    expect(dayOf(new Date(2026, 11, 28, 0, 5).getTime())).toBe('2026-12-28')
    expect(dayOf(new Date(2026, 11, 28, 23, 55).getTime())).toBe('2026-12-28')
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28')
    expect(daysBetween('2026-10-20', '2026-11-03')).toBe(14)
  })
})

describe('which Epic is offered', () => {
  it('an Epic whose build is 16 days old, used on 12 of them, with every Ticket done but its acceptance Ticket', () => {
    const offer = offered()
    expect(offer).toMatchObject({ days: 16, used: 12, stay: [] })
    expect(offer.items).toEqual([
      { num: 1, item: 1, text: '(manual) The panel shows the list' },
      { num: 2, item: 2, text: '(manual) The list keeps its place' },
    ])
    expect(offer.epicLine).toEqual({ num: 2, item: 3, text: '(manual) The owner accepted the Epic' })
  })

  it('1: not in a Project that is not worfy itself', () => {
    expect(offerOf(input({ worfy: false }), use())).toBe('not-worfy')
  })

  it.each<[string, Ticket[]]>([
    ['a Ticket in work', [built(), acceptance(), ticket(3, 'work', [])]],
    ['an open Ticket with agent work left', [built(), acceptance({}, [{ ...PREPARED, checked: false }, item(2, '(manual) The list keeps its place')])]],
    ['an acceptance Ticket with a PR', [built(), acceptance({ pr: 50 })]],
    ['an acceptance Ticket with a branch', [built(), acceptance({ branch: 'shop/02' })]],
    ['an acceptance Ticket somebody claimed', [built(), acceptance({ state: 'work' })]],
    ['an acceptance Ticket blocked on a team', [built(), acceptance({ state: 'blocked', waits: 'team' })]],
    ['an acceptance Ticket that asks the owner a question', [built(), acceptance({ state: 'blocked', waits: 'owner', question: 'Does the Epic go on?' })]],
    ['an acceptance Ticket whose blocker is not done', [built(), acceptance({ blockedNums: [1, 3] }), ticket(3, 'open', [item(1, '(manual) The badge counts')], { blockedNums: [1] })]],
    ['a Ticket done only in its worktree branch', [built({ fromBranch: 'shop/01', mainState: 'open' } as Partial<Ticket>), acceptance()]],
    ['an open rework Ticket', [built(), acceptance(), ticket(3, 'open', [item(1, '(manual) The panel shows the list')], { slug: 'rework-01-item-1', title: 'Rework of shop 01, item 1' })]],
    ['no Ticket done at all', [acceptance({ blockedNums: [] })]],
  ])('2: not with %s', (_what, tickets) => {
    expect(offerOf(input({ tickets }), use())).toBe('open-tickets')
  })

  it('2: an acceptance Ticket blocked on the owner is still one', () => {
    expect(refs(offered({ tickets: [built(), acceptance({ state: 'blocked', waits: 'owner' })] }).items)).toEqual(['1.1', '2.2'])
  })

  it.each<[string, EvidenceItem, boolean]>([
    ['a last line fail', item(1, 'a', { state: 'failed', evidence: [line('fail', '2026-11-01: empty')] }), true],
    ['a fail in these days that a pass followed', item(1, 'a', { checked: true, state: 'verified', evidence: [line('fail', '2026-12-20: empty'), line('pass', '2026-12-21: ok')] }), true],
    ['a fail before these days that a pass followed', item(1, 'a', { checked: true, state: 'verified', evidence: [line('fail', '2026-12-01: empty'), line('pass', '2026-12-21: ok')] }), false],
    ['a fail without a date and no later pass', item(1, 'a', { checked: true, state: 'verified', evidence: [line('pass', '2026-12-01: ok'), line('fail', 'empty')] }), true],
    ['a fail without a date that a pass followed', item(1, 'a', { checked: true, state: 'verified', evidence: [line('fail', 'empty'), line('pass', '2026-12-21: ok')] }), false],
    ['a fail on the first of these days', item(1, 'a', { checked: true, state: 'verified', evidence: [line('fail', `${addDays(TODAY, -16)}: empty`), line('pass', 'ok')] }), true],
  ])('3: %s', (_what, checked, fails) => {
    const offer = offerOf(input({ tickets: [built({}, [checked]), acceptance()] }), use())
    if (fails) expect(offer).toBe('failed')
    else expect(offer).toMatchObject({ days: 16 })
  })

  it('4: 13 days are not enough and 14 are; worfy used on 6 of them is not enough and on 7 is', () => {
    expect(offerOf(input(), use(13, 13))).toBe('days')
    expect(offerOf(input(), use(14, 14))).toMatchObject({ days: 14, used: 14 })
    expect(offerOf(input(), use(16, 6))).toBe('days')
    expect(offerOf(input(), use(16, 7))).toMatchObject({ used: 7 })
    expect(offerOf(input(), null)).toBe('days')
  })

  it('5: not when every check stays with the owner', () => {
    const tickets = [built({}, [item(1, '(manual) The panel on Windows')]), acceptance({}, [item(1, '(manual) The owner accepted the Epic')])]
    expect(offerOf(input({ tickets }), use())).toBe('no-checks')
  })

  it('6: not while a decision on a check is on its way, nor after a Fail that was sent, nor before "Not yet" is over', () => {
    const mark = (verdict: 'pass' | 'fail', state: 'sent' | 'not-recorded'): ByUseInput['sent'] => (of, { index }) => (of.num === 2 && index === 2 ? { verdict, state } : null)
    expect(offerOf(input({ sent: mark('pass', 'sent') }), use())).toBe('sent')
    // A Pass that was not recorded in a day is lost: the check waits again.
    expect(offerOf(input({ sent: mark('pass', 'not-recorded') }), use())).toMatchObject({ days: 16 })
    expect(offerOf(input({ sent: mark('fail', 'not-recorded') }), use())).toBe('failed')
    expect(offerOf(input({ notYet: addDays(TODAY, 1) }), use())).toBe('not-yet')
    expect(offerOf(input({ notYet: TODAY }), use())).toMatchObject({ days: 16 })
  })

  it('what the builds are asked about is every Epic that lacks only the days', () => {
    expect(blockOf(input())).toBeNull()
    expect(blockOf(input({ worfy: false }))).toBe('not-worfy')
  })
})

describe('what stays with the owner', () => {
  const NONE = { needs: null, errors: [] }
  const reason = (text: string, over: Partial<Pick<EvidenceItem, 'needs' | 'errors'>> = {}, title = 'The list', platform: 'mac' | 'windows' = 'mac') => stayReason({ ...NONE, text, ...over }, title, platform)

  it.each([
    ['(вручную) Панель на Windows показывает список', 'machine'],
    ['(вручную, на ПК) Панель показывает список', 'machine'],
    ['(manual) The panel on the PC shows the list', 'machine'],
    ['(manual) The Linked machine shows the list', 'machine'],
    ['(вручную) Список в dev-сборке', 'machine'],
    ['(вручную) Открой Project другой машины', 'machine'],
    ['(вручную) Список на втором Mac', 'machine'],
    ['(manual) Open the list on another machine', 'machine'],
    ['(manual) The second Mac shows the list', 'machine'],
    ['(вручную) Владелец подтвердил названия', 'decision'],
    ['(вручную) Выбрать вариант карточки', 'decision'],
    ['(вручную) Выбери один вариант', 'decision'],
    ['(manual) Choose a variant of the card', 'decision'],
    ['(вручную) Утвердить цвета', 'decision'],
    ['(вручную) Это решение без владельца не принять', 'decision'],
    ['(вручную) Prompt-ов нет, решение за владельцем', 'decision'],
    ['(вручную) Прочитать ADR-0099', 'decision'],
    ['(вручную) Ты решил, что с этим делать', 'decision'],
    ['(вручную) Записано решение по таблице', 'decision'],
    ['(вручную) Выбран один из трёх вариантов', 'decision'],
    ['(вручную) Нажми Allow', 'security'],
    ['(вручную) Запись видна в приватном репозитории', 'security'],
    ['(manual) The report is in the private repository', 'security'],
    ['(вручную) Смержи PR', 'loss'],
    ['(вручную) Закрой PR на GitHub', 'loss'],
    ['(manual) Approve the names', 'decision'],
    ['(manual) Decide on the colour', 'decision'],
    ['(вручную) Поле пароля пустое', 'security'],
    ['(вручную) Секретов на экране нет', 'security'],
    ['(вручную) Токен не виден', 'security'],
    ['(вручную) Ключ принят', 'security'],
    ['(вручную) Masking включён', 'security'],
    ['(вручную) Доступ на чтение', 'security'],
    ['(вручную) Запрос разрешения', 'security'],
    ['(вручную) Вход в аккаунт', 'security'],
    ['(manual) The password field is empty', 'security'],
    ['(manual) No secret on the screen', 'security'],
    ['(manual) The token is hidden', 'security'],
    ['(manual) A permission request', 'security'],
    ['(manual) Sign in with a code', 'security'],
    ['(manual) The API key is accepted', 'security'],
    ['(manual) OAuth ends in the browser', 'security'],
    ['(вручную) Расход за месяц', 'money'],
    ['(вручную) Стоимость и цена запуска', 'money'],
    ['(manual) The cost of the month in USD', 'money'],
    ['(manual) The price is shown', 'money'],
    ['(manual) Open the Console', 'money'],
    ['(вручную) Платный запуск прошёл', 'money'],
    ['(вручную) Бюджет запуска виден', 'money'],
    ['(manual) The budget of the run', 'money'],
    ['(manual) A paid run ends', 'money'],
    ['(вручную) Убей процесс и открой список', 'setup'],
    ['(вручную) Обнови программу в терминале', 'setup'],
    ['(manual) Kill the process', 'setup'],
    ['(manual) Update it in a terminal', 'setup'],
    ['(manual) Update it in the terminal', 'setup'],
    ['(manual) Run `ssh host`', 'setup'],
    ['(manual) Run `gate fast`', 'setup'],
    ['(вручную) Открой sandbox Project', 'setup'],
    ['(вручную) Список тестового Project-а', 'setup'],
    ['(вручную) Подложи пустой файл', 'setup'],
    ['(вручную) Сломанный файл назван', 'setup'],
    ['(вручную) Поставь старую версию руками', 'setup'],
    ['(вручную) Усыпи Mac на час', 'setup'],
    ['(вручную) Вопрос на третьем старте', 'setup'],
    ['(manual) Open a test project', 'setup'],
    ['(manual) Install the old one by hand', 'setup'],
    ['(manual) Turn the Wi-Fi off', 'setup'],
    ['(manual) The Mac was asleep for an hour', 'setup'],
    ['(manual) Look with `ps -p 71`', 'setup'],
    ['(manual) Look with `pgrep -lP 71`', 'setup'],
    ['(manual) Type `bin/ticket block shop 01`', 'setup'],
    ['(manual) `git status` is empty', 'setup'],
    ['(manual) `kill 71` ends it', 'setup'],
    ['(вручную) На GitHub до Submit нет комментариев', 'setup'],
    ['(manual) Add comments to your draft', 'setup'],
    ['(вручную) Стереть заметку', 'loss'],
    ['(вручную) Очистить список', 'loss'],
    ['(вручную) Файл перезаписан', 'loss'],
    ['(manual) Erase the note', 'loss'],
    ['(manual) Overwrite the file', 'loss'],
    ['(manual) Discard the note', 'loss'],
    ['(вручную) Удалить заметку', 'loss'],
    ['(вручную) Ничего не потеряно', 'loss'],
    ['(вручную) Восстановить Canvas', 'loss'],
    ['(вручную) Перенос заметок', 'loss'],
    ['(вручную) Откат сборки', 'loss'],
    ['(manual) Merge the PR', 'loss'],
    ['(manual) Push the branch', 'loss'],
    ['(manual) Delete the note', 'loss'],
    ['(manual) Remove the note', 'loss'],
    ['(manual) Restore the Canvas', 'loss'],
    ['(manual) Migrate the notes', 'loss'],
    ['(manual) Roll back the build', 'loss'],
  ])('%s — %s', (text, expected) => {
    expect(reason(text)).toBe(expected)
    // Without regard to the case, and beside a `needs:` line that names this very copy.
    expect(reason(text.toUpperCase(), { needs: { platform: 'mac', copy: 'stable' } })).toBe(expected)
  })

  it.each(['(вручную) Панель показывает три строки', '(manual) The panel shows three rows', '(вручную) Настройка включена', '(manual) Zoom in and out', '(manual) The epic opens', '(manual) `shop` and `ticket-list` are shown', '(вручную) Комментарий под строкой', '(manual) The GitHub tab opens', '(вручную) Список по центру', '(вручную) Список в Terminal Node'])('%s may be closed', (text) => {
    expect(reason(text)).toBeNull()
  })

  // Checks written in Tickets of this repository that two weeks of use say nothing about: each was offered once.
  const STABLE = { platform: 'mac', copy: 'stable' } as const
  const MAC = { platform: 'mac', copy: null } as const
  it.each<[string, EvidenceItem['needs'], string]>([
    ['(вручную) Сделай: открой Console → Usage за каждый месяц → Должно быть: расход кредитов за месяц не больше N USD.', MAC, 'money'],
    ['(вручную) Сделай: открой сводки двух полных прогонов подряд в истории прогонов → Должно быть: та же модель и тот же judge, видно изменение по каждому case-у, «k из n» с интервалом.', MAC, 'copy'],
    ['(вручную) Сделай: открой отчёт пилота как внешний человек → Должно быть: четыре метрики заголовка с интервалами, доля решённых, цена и минуты на решённую задачу по веткам, рабочие ссылки на задачи, grader-ы и сырые результаты.', MAC, 'money'],
    ['(вручную) Сделай: в приложении Claude открой список запланированных задач → Должно быть: в описании — запуск `node scripts/guide-lag.mjs`.', MAC, 'setup'],
    ['(вручную) Сделай: подложи сломанный `hooks.json` в копию Harness и открой Session → Должно быть: notice «Harness did not load»; Autopilot на Claude Code не стартует и называет причину.', STABLE, 'setup'],
    ['(вручную) На Mac владельца, в sandbox Project-е: вызов handler-а с настоящим `profile-set` пишет поле; `profile --field workflow.ci_check` печатает предложенное значение.', null, 'setup'],
    ['(вручную) На Mac владельца Session предлагает `workflow.ci_check`, карточка появляется в Session view и в Needs you, Accept пишет поле, и `profile --field workflow.ci_check` печатает значение.', null, 'setup'],
    ['(вручную) На Mac владельца после обновления Harness: агент в Session делает `profile-set --field workflow.ci_check --set …`, guard отказывает и советует `profile_propose`.', null, 'setup'],
    ['(вручную) На стабильной копии Autopilot проводит одну Wave тестового Project. Агент-наблюдатель через computer use снимает экран раз в 10 минут.', null, 'setup'],
    ['(вручную) Сделай: оставь Stable worfy открытым на час, потом посмотри PR inbox и `gh api rate_limit` → Должно быть: PR inbox и CI обновляются, остаток REST-квоты не у нуля.', STABLE, 'setup'],
    ['(вручную, после влития) На Stable copy идёт долгий ход настоящего Claude Code. До Force stop записан pid процесса: `pgrep -lP <pid worfy>`. После ответа Force stop `ps -p <старый pid>` его не находит.', null, 'setup'],
    ['(вручную) Stable copy: `ticket block <epic> <NN> "приёмка" --waits owner` на Ticket-е тестового Project-а — уведомление приходит, клик открывает доску.', null, 'setup'],
    ['(вручную) При старте Stable copy: точка на version chip-е, Settings → Health — красная строка «worfy version»; без сети (Wi-Fi выключен) — ни ошибок, ни toast-ов.', null, 'setup'],
    ['(вручную) Отстаёт только Harness (поставить Harness старше руками): акцентная кнопка Harness с точкой, toast «Harness out of date», «Update Harness» с диалогом согласия.', null, 'setup'],
    ['(вручную) Сделай: Start review ▾ → Agent review на другом PR → Должно быть: комментарии агента на строках с «Written by the agent», «The agent suggests: …»; переключатель диалога на Comment; на GitHub до Submit — ничего.', STABLE, 'setup'],
    ['(вручную) Сделай: Ask the agent to add comments к своему черновику, затем Take over → Должно быть: свои комментарии не тронуты, Session остановлена, записи агента остались.', STABLE, 'setup'],
    ['(вручную) Сделай: прерви Run перезапуском worfy → Должно быть: после одного перезапуска Run продолжается сам, просьбы Resume нет. Просьба Resume приходит в Needs you только на третьем старте за час.', STABLE, 'setup'],
    ['(вручную) Сделай: усыпи Mac через время run-а на 1–2 часа и разбуди → Должно быть: один catch-up run с пометкой «Catch-up for …».', STABLE, 'setup'],
    ['(вручную) Сделай: в Stable worfy открой Project другой машины, в Code story задай вопрос к строке, ответ на который идёт дольше 30 секунд → Должно быть: ответ показан под строкой.', STABLE, 'machine'],
  ])('not by use: %s', (text, needs, expected) => {
    expect(reason(text, { needs })).toBe(expected)
  })

  it('pictures of a page in both themes and languages may be closed: the owner asked not to be asked about small old checks', () => {
    expect(reason('(вручную) Снимки Topic-а Sessions: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Sessions.')).toBeNull()
  })

  it('a needs line of another platform or another copy stays; one of this machine and the Stable copy does not', () => {
    const text = '(manual) The panel shows the list'
    expect(reason(text, { needs: { platform: 'windows', copy: 'stable' } })).toBe('machine')
    expect(reason(text, { needs: { platform: 'mac', copy: 'dev' } })).toBe('machine')
    expect(reason(text, { needs: { platform: 'mac', copy: 'ci' } })).toBe('machine')
    expect(reason(text, { needs: { platform: 'mac', copy: 'stable' } })).toBeNull()
    expect(reason(text, { needs: { platform: 'mac', copy: null } })).toBe('copy')
    expect(reason(text, { needs: { platform: 'mac', copy: 'installed' } })).toBe('copy')
    expect(reason(text, { needs: { platform: 'windows', copy: null } })).toBe('machine')
    expect(reason(text, { needs: { platform: 'windows', copy: 'stable' } }, 'The list', 'windows')).toBeNull()
    expect(reason('(manual) The panel on the Mac shows the list', {}, 'The list', 'windows')).toBe('machine')
  })

  it('the title of the Ticket counts for security, and a line worfy cannot read keeps the check', () => {
    expect(reason('(manual) The panel shows the list', {}, 'Пароли в журнале')).toBe('security')
    expect(reason('(manual) The panel shows the list', {}, 'Secrets in the journal')).toBe('security')
    expect(reason('(manual) The panel shows the list', {}, 'Delete a note')).toBeNull()
    expect(reason('(manual) The panel shows the list', { errors: [{ line: 3, text: 'needs: ???', reason: 'no platform' }] as unknown as EvidenceItem['errors'] })).toBe('unread')
  })

  it('every reason has its words on the card', () => {
    for (const text of Object.values(STAY_TEXT)) expect(text).not.toBe('')
  })

  it('a text of 100,000 equal characters is read in no time', () => {
    const started = performance.now()
    for (const each of ['а', 'a', ' ', 'dev ', 'реш', 'выбрать ', '`', '`a/', 'a/', 'pick a ']) reason(each.repeat(100_000))
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

describe('the line that the owner accepted the Epic', () => {
  it.each(['(вручную) Владелец принял Epic', '(вручную) Владелец принял Epic: можно закрыть', '(manual) The owner accepted the Epic', 'Owner accepts the Epic'])('%s', (text) => {
    expect(isEpicLine(text)).toBe(true)
  })
  it.each(['(вручную) Владелец принял Epics', '(manual) The Epic is accepted on the card', '(manual) Open the list, then the owner accepted the Epic'])('not %s', (text) => {
    expect(isEpicLine(text)).toBe(false)
  })

  it('is not closed while one check stays with the owner', () => {
    const offer = offered({ tickets: [built({}, [item(1, '(manual) The panel shows the list'), item(2, '(вручную, на ПК) Панель показывает список')]), acceptance()] })
    expect(refs(offer.items)).toEqual(['1.1', '2.2'])
    expect(offer.stay).toEqual([{ num: 1, item: 2, text: '(вручную, на ПК) Панель показывает список', reason: 'machine' }])
    expect(offer.epicLine).toBeNull()
  })
})

describe('the words', () => {
  it('say that nobody checked, with the days and the days of use', () => {
    expect(byUseWords(16, 12)).toBe('accepted by use, not checked: 16 days in the Stable copy, worfy used on 12 of them')
    expect(byUseWords(30, 20)).toBe('accepted by use, not checked: 30 days or more in the Stable copy, worfy used on 20 of them')
    expect(byUseWords(16, 12).replace('not checked', '')).not.toMatch(/checked|works|verified/u)
    expect([daysText(1), daysText(29), daysText(31)]).toEqual(['1 day', '29 days', '30 days or more'])
  })

  it('a run of 40 days counts as 30', () => {
    expect(offered({}, use(40, 25)).days).toBe(30)
  })
})
