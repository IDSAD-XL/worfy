# Code story — worfy-adaptive-rules 05: Правила основной Session — ответ, Scout, `qmd`, Quota, review по риску; файл классов риска

Kind: pr · Epic: worfy-adaptive-rules · Ticket: 05 · PR: - · Language: ru

## 1. Что было не так

Правила основной Session (`harness/hooks/rules/orchestrator.md`) решали по форме задачи, а не по её риску. Вопрос
получал ответ, а потом поиск, который этот ответ подтверждает. В незнакомом коде первым всегда шёл `worfy:scout`, а
перед ним — поиск `qmd`, на любой вопрос. Quota требовала отдельного объявления, если Session осталась одна на пятом
файле. Phase 2 звала Reviewer-а по размеру правки: однострочная правка прав доступа шла без review, переименование в
30 файлах — с ним.

- Требование: [Что происходит](../issues/05-правила-основной-session-и-классы-риска.md#что-происходит)

## 2. Ответ на вопрос и поиск опровержения

Code: `harness/hooks/rules/orchestrator.md:36-39` · key lines: 36, 37, 38

```md
A question, not a code change, is not a ticket. Answer it first — best answer now, with a
confidence level and what is shaky about it — then look for facts that would prove it wrong, and
keep the hypothesis apart from what you verified. Asked how much or how many, lead with the number
and caveat afterwards.
```

- Что делает: правило говорит о вопросе, не о правке кода. Ответ с уверенностью остаётся первым; проверка ищет
  факты, которые его опровергнут, и держит гипотезу отдельно от проверенного. Короткая форма
  `orchestrator-no-profile.md` несёт тот же абзац слово в слово.
- Почему здесь: тикет называет раздел Answering обеих форм. Заголовок «Answering, not exploring» не тронут:
  `src/main/harness/migrate/plan.ts` (`IMPORTED_CLAUDE_MD_HEADINGS`) сверяет по нему секцию старого CLAUDE.md с
  правилами plugin-а.
- Без него: проверка ответа ищет подтверждение, и слабое место ответа остаётся непроверенным.
- Требование: [Что делаем, пункт 1](../issues/05-правила-основной-session-и-классы-риска.md#что-делаем)
- Риски и пробелы test-ов: test сверяет текст, не поведение модели; поведение проверил бы eval, он платный.

## 3. Phase 0: Scout по выбору, `qmd` — перед работой по Ticket-у

Code: `harness/hooks/rules/orchestrator.md:48-51` · key lines: 48, 50

```md
Before work on a ticket — a claim, an implementer's brief, a Wave plan — run one `qmd` search on
its subject, on any model (skill `worfy:qmd`: ADRs, lessons, closed tickets, memory): start with
the profile's `qmd.collections`, widen when they miss. A question gets none. With no collections or
no profile, skip it and say so. What it finds changes the brief.
```

- Что делает: поиск `qmd` привязан к claim, брифу Implementer-а и плану Wave; вопрос его не получает. Поиск
  начинается с коллекций Profile-я. Абзац выше (строки 43-46) отдаёт локальный вопрос прямому чтению, а
  `worfy:scout` — новому репозиторию, нескольким подсистемам или параллельным гипотезам.
- Почему здесь: тикет называет Phase 0 и шаг 2 Default loop; текст шага 2 взят из тикета.
- Без него: Session на каждый вопрос тратит поиск `qmd` и агента Scout, даже когда путь известен.
- Требование: [Что делаем, пункты 2 и 3](../issues/05-правила-основной-session-и-классы-риска.md#что-делаем)
- Риски и пробелы test-ов: граница «локальный вопрос» — суждение модели; test проверяет только слова правила.

## 4. Quota мягче, оба счётчика остаются

Code: `harness/skills/orchestrator-rules/SKILL.md:17-24` · key lines: 17, 20, 21, 23

```md
- **Before a phase** that has independent slices, name them and who runs each. A slice that is not
  on the closed list gets an agent assigned right there, not "later if it grows". A phase that is
  one coupled chain needs no list.
- **Inside a phase**, count the files you edited yourself. At the fifth, re-slice what is left:
  hand out what is not tied to the chain in hand; the coupled chain goes on in your hands.

Going on alone past a counter takes one line in the turn's report, with the reason — not an
announcement of its own.
```

- Что делает: исполнителей называют, только если у фазы есть независимые куски. На пятом файле раздаётся то, что не
  связано с текущей цепочкой; связанная цепочка идёт дальше. Остаться одному — одна строка в отчёте хода.
- Почему здесь: тикет называет раздел Quota этого skill-а; решение «Quota смягчается, не исчезает» записано в
  spec-е, раздел «Решено при нарезке».
- Без него: связанная цепочка правок останавливалась на пятом файле ради объявления, которое ничего не меняло.
- Требование: [Что делаем, пункт 4](../issues/05-правила-основной-session-и-классы-риска.md#что-делаем)
- Риски и пробелы test-ов: закрытый список «Your own hands» не тронут; test сверяет его слово в слово.

## 5. Phase 2: класс риска решает, размер — подсказка

Code: `harness/hooks/rules/orchestrator.md:104-115` · key lines: 104, 105, 110, 114, 115

```md
- **Risk class — a reviewer at any size.** A change in a class of the plugin's
  `skills/ship-ticket/risk-classes.md` gets a `worfy:reviewer` agent over the whole diff, tests
  included, before you report. Give it one lens — from the profile's `review.lenses`; with no
  profile (a review the user asked for), one of correctness, module boundaries, leaked secrets, test
  coverage — and the subagent contract; several lenses in parallel for a large change. Do not
  substitute your own self-check for this.
- **Outside the classes — size is a hint, not the rule.** A small change (about one file and 20
  lines, not counting new test cases) or a mechanical one (one rename across many files) goes
  without a reviewer; a larger one gets one.

A review depth a ticket names wins over both. Work a skill already reviewed (`worfy:ship-ticket`
step 7, a Wave's gate) gets no second reviewer.
```

- Что делает: правка в классе риска получает Reviewer при любом размере. Вне классов маленькая или механическая
  правка идёт без него. Глубина, названная Ticket-ом, сильнее обоих правил. Работа после `ship-ticket` шаг 7 или gate
  Wave второго Reviewer-а не получает. Пункт «без профиля» стоит первым и не изменён.
- Почему здесь: тикет называет Phase 2. Путь к файлу дан от корня plugin-а без `${CLAUDE_PLUGIN_ROOT}`: с длинным
  корнем plugin-а полная форма вышла бы за 10 000 знаков, где Claude Code режет текст.
- Без него: однострочная правка guard-а или прав доступа уходит без review, а механическое переименование его
  получает.
- Требование: [Что делаем, пункт 5](../issues/05-правила-основной-session-и-классы-риска.md#что-делаем)
- Риски и пробелы test-ов: отнести правку к классу решает модель; файл классов говорит «сомневаешься — в классе».

## 6. Файл классов риска

Code: `harness/skills/ship-ticket/risk-classes.md:3-6` · key lines: 3, 5, 6

```md
A risk class names what a mistake in a change costs, not how big the change is. A one-line edit of
a permission rule can open every protected folder; a rename across thirty files breaks nothing the
build does not catch. The main session's Phase 2 reads this file: a change in a class gets a
`worfy:reviewer` agent at any size, a change outside every class goes by size and kind.
```

- Что делает: открывает файл с пятью классами: права доступа; guard, gate, `land` и условия merge; целостность и
  удаление данных, остановка процессов, замена копии; деньги и секреты; состояние и конкурентность. У каждого класса
  один пример с путём от корня plugin-а.
- Почему здесь: путь назван в тикете и в spec-е («Решено при нарезке»); его же прочтут Ticket-ы 06 и 07.
- Без него: Phase 2 ссылалась бы на классы, которых нигде нет.
- Требование: [Что делаем, пункт 5](../issues/05-правила-основной-session-и-классы-риска.md#что-делаем)
- Риски и пробелы test-ов: примеры — пути plugin-а, а не проекта: правила plugin-а не называют чужие проекты. Test
  проверяет, что каждый путь есть в plugin-е, и сверяет целиком три абзаца: что значит «правка в классе» (поведение,
  не размер; сомневаешься — в классе), правку test-ов (считается как код; удалить, пропустить или ослабить test —
  никогда не механическая правка; правило Ticket-а 238, которому в полной форме не хватило места) и как класс
  узнаётся в другом проекте.

## 7. Test: размер не вернётся единственным условием

Code: `harness/hooks/tests/rules-hooks.test.sh:864-880` · key lines: 864, 865, 873, 877

```sh
got_risk="$(bullet "$phase2" '**Risk class — a reviewer at any size.**')"
[ "$got_risk" = "$risk_item" ] \
    && ok "orchestrator.md Phase 2: a change in a risk class (risk-classes.md) gets a reviewer over the whole diff at any size (the item whole)" \
    || bad "orchestrator.md Phase 2: the risk-class item differs or is missing: '$got_risk'"
got_size="$(bullet "$phase2" '**Outside the classes — size is a hint, not the rule.**')"
got_size="${got_size%% A review depth*}"
[ "$got_size" = "$size_item" ] \
    && ok "orchestrator.md Phase 2: outside the classes size is a hint; a small (new test cases not counted) or mechanical change goes without a reviewer (the item whole)" \
    || bad "orchestrator.md Phase 2: the outside-the-classes item differs or is missing: '$got_size'"
risk_at="${phase2%%'**Risk class — a reviewer at any size.**'*}"
size_at="${phase2%%'**Outside the classes'*}"
[ "${#risk_at}" -lt "${#size_at}" ] && [ "${#risk_at}" -lt "${#phase2}" ] \
    && ok "orchestrator.md Phase 2: the risk-class rule stands before the size hint" \
    || bad "orchestrator.md Phase 2: the risk-class rule is missing or comes after the size hint"
[[ "$phase2" != *'one file and under ~20 lines'* && "$phase2" != *'**Small change — no reviewer.**'* && "$phase2" != *'**Anything larger — a reviewer.**'* ]] \
    && ok "orchestrator.md Phase 2: no size threshold as the rule (no 'one file and under ~20 lines', no small/larger bullets)" \
    || bad "orchestrator.md Phase 2: the old size threshold is back as a rule"
```

- Что делает: сверяет оба пункта Phase 2 целиком, их порядок и отсутствие прежнего порога как правила. Рядом новые
  проверки: абзац Answering одинаков в двух формах, Phase 0, шаг 2 Default loop, бриф Scout-а с путём, закрытый
  список слово в слово, Quota без отдельного объявления, файл классов и пути его примеров.
- Почему здесь: тикет называет этот файл; он уже держал текст Phase 2.
- Без него: прежнее правило размера можно вернуть, и ни один test этого не заметит.
- Требование: [Готово, когда](../issues/05-правила-основной-session-и-классы-риска.md#готово-когда)
- Риски и пробелы test-ов: сравнение по точным фразам: другая формулировка того же правила тоже даст FAIL.

## 8. Что сознательно не меняли

- Закрытый список «Your own hands» и разделы, которых тикет не называет.
- Заголовок «Answering, not exploring» — по нему переезд со старого Harness сверяет секции.
- Eval-ы `scout-answer` и `trigger-orchestrator-rules-1` — платные, их запуск решает Orchestrator.

## 9. Как проверено

- `bash harness/hooks/tests/rules-hooks.test.sh` — exit 0, 468 проверок; на старых текстах правил — 22 красных.
- Mutant-ы, каждый красный: Phase 2 только с прежним «one file and under ~20 lines» — 5 FAIL; короткая форма с
  «and only then go looking» — 1 FAIL; Quota с «say out loud» — 2 FAIL; Phase 0 с «first move is always» — 4 FAIL.
  Второй круг, `risk-classes.md`, по одному FAIL на каждый: размер в определении класса, без «When unsure…», без
  фразы о другом проекте, ослабление test-а названо механической правкой.
- `session-hooks.test.sh`, `skill-blocks.test.sh`, `agents-text.test.sh` — exit 0.
- `node scripts/vitest-electron.mjs` на 11 файлах, включая `codex-parity`, `harness-plugin`, `harness-evals-run` и
  `test-timeout-scale` — exit 0.
- `pnpm lint`, `pnpm typecheck` — exit 0.

## Проверить себя

1. Однострочная правка списка разрешённых команд guard-а: нужен ли Reviewer после этого PR?
   Ответ: да. Правка в классе риска получает Reviewer при любом размере; размер решает только вне классов.
   Строки: `harness/hooks/rules/orchestrator.md:104-112`
2. Почему ссылка на файл классов в Phase 2 дана без `${CLAUDE_PLUGIN_ROOT}`?
   Ответ: каждый такой token заменяется корнем plugin-а; с длинным корнем полная форма вышла бы за 10 000 знаков, где
   Claude Code режет текст.
   Строки: `harness/hooks/rules/orchestrator.md:104-105`
3. Session правит пятый файл одной связанной цепочки. Что ей делать по Quota?
   Ответ: продолжать цепочку; раздать то, что с ней не связано, и написать одну строку с причиной в отчёте хода.
   Строки: `harness/skills/orchestrator-rules/SKILL.md:20-24`
