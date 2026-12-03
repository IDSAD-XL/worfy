# Code story — worfy-schedules 01: ADR Schedule-ов, Amendment-ы ADR-0114 и ADR-0098, исключение ADR-0005

Kind: pr · Epic: worfy-schedules · Ticket: 01 · PR: - · Language: ru

## 1. Что было не так

Три принятых решения запрещали scheduled run: граница 3 ADR-0114 требует щелчка перед каждой Session с текстом
Assistant-а, корни ADR-0098 — только корни Run-а Autopilot, ADR-0005 не даёт main писать в репозиторий Project-а.
Решения Epic-а жили только в spec-е.

- Требование: [Что происходит](../issues/01-adr-schedule-ов-и-amendment-ы.md#что-происходит)

## 2. Accept — щелчок для каждого run-а, пока четыре поля те же

Code: `docs/adr/0114-assistant-app-session.md:190-197` · key lines: 190, 192, 193, 194

```md
  [ADR-0118](0118-schedules.md); принято владельцем 2026-12-03). Щелчок Accept на карточке Schedule — щелчок
  пользователя для каждого scheduled run-а этого Schedule, пока текст, Project, Vendor и модель те же, что при Accept.
  main хранит отпечаток этих четырёх полей и перед каждым run-ом сверяет его; не совпало — run не стартует, Schedule
  ждёт нового Accept. Session scheduled run-а получает ровно принятый текст. Правка любого из четырёх полей любым путём
  — редактор, карточка «было → станет», файл, поправленный руками, — ждёт нового Accept. Модель в отпечатке — точный id:
  псевдоним, который теперь ведёт к другому id, снимает согласие (Q4 spec-а). Assistant не создаёт, не меняет и не
  удаляет Schedule сам. Правило действует и для Schedule, текст которого написал пользователь в форме. Для остальных
  Session-ов с текстом Assistant-а граница 3 прежняя: щелчок перед каждой.
```

- Что делает: считает один Accept щелчком для всех run-ов и называет, что это согласие снимает.
- Почему здесь: файл назван в тикете; принятый текст ADR не переписывается, меняет его датированный Amendment.
- Без него: run без щелчка нарушал бы границу 3.
- Требование: [Предложение Amendment ADR-0114](../spec.md#предложение-amendment-adr-0114)
- Риски и пробелы test-ов: PR — только документы; отпечаток проверяет test Ticket-а 03. Процесс, который перепишет файл вместе с
  отпечатком, отпечаток не ловит — так сказано в ADR-0118, пункт 3.

## 3. Что main может делать в репозитории, и где это кончается

Code: `docs/adr/0005-worfy-own-state-inventory.md:189-198` · key lines: 189, 191, 192, 194

```md
  [ADR-0118](0118-schedules.md); принято владельцем 2026-12-03). Исключение: для scheduled run-а main worfy сам
  делает `git fetch` основной ветки, `git worktree add` на ветке `schedule/<slug>/<YYYY-MM-DD-HHmm>` в
  `<Project>/.claude/worktrees/schedule-<slug>-<YYYYMMDD-HHmm>` и после run-а удаляет такой worktree вместе с веткой,
  только если в нём нет правок и коммитов сверх базы. Другие ветки и worktree-ы worfy не трогает; ветку с коммитами не
  удаляет никогда; запрет `worktree add` у экрана Changes (`src/main/changes/git.ts`) остаётся.
  - «Нет правок» — `git status` пуст, untracked тоже правка; «нет коммитов» — ни на ветке, ни на HEAD worktree-а.
    Не ясно — worktree остаётся. Оставленный worktree убирает только кнопка Remove worktree в истории, после
    подтверждения пользователя; ветка с коммитами остаётся и тогда.
  - Такой же fetch main уже делает, но только у Project-а, который показывает окно (ADR-0107, пункты 3 и 6). Новое здесь —
    fetch Project-а, которого не показывает ни одно окно, worktree-ы и ветки.
```

- Что делает: первые пять строк — текст spec-а; под ними — что считать чистым worktree и кнопка Remove worktree.
- Почему здесь: файл назван в тикете; отдельный Amendment вместо строки инвентаря — возражение 1 critic-а, принятое
  владельцем.
- Без него: Ticket 06 писал бы в репозиторий против ADR-0005, а Remove worktree осталась бы вне исключения.
- Требование: [ADR](../spec.md#adr)
- Риски и пробелы test-ов: ignored-файлы чистого worktree уходят вместе с ним; проверит `schedule-worktree` Ticket-а 06.

## 4. Одной политикой push не остановить — сказано прямо

Code: `docs/adr/0118-schedules.md:99-127` · key lines: 99, 103, 105, 112, 115, 121

```md
Владелец 2026-12-03 выбрал вариант (г): на Claude Code hook worfy ждёт человека (park и Attention item), на Codex — отказ.
Остальные варианты — рассмотренные. Строят Ticket-ы 13 (судья и правило), 06 (hook, gate и Attention item) и 15 (отказ на
Codex в hook guard Harness-а).

- Политика судит только дошедший запрос. unattended Session Claude Code идёт в `bypassPermissions`
  (`src/main/vendors/claude/options.ts`), где о простом `git push` Claude Code по умолчанию не спрашивает (исключения
  — `ask` от hook-а и правило `permissions.ask` пользователя, которое в bypass не измерено); unattended Codex идёт в Full access, и запросов нет совсем (ADR-0098, «Codex»). park бывает
  только при On; в Off и Shadow дошедший запрос получает отказ. Значит, одной политикой push своей ветки не остановить.
  - **(а) Hook worfy отказывает** push и `gh pr create` scheduled run-а. Меняет Q1: отказ вместо park и Attention
    item-а, которых ждут spec («Решения владельца по вопросам spec-а», Q1; «Путь владельца», 6) и Ticket-ы 06 и 13, — Q1
    пришлось бы сменить владельцу.
  - **(б) Известная граница:** описать, не закрывать. Push в main и force push без lease держит hook guard Harness-а
    там, где Harness подключён. Цена: push своей ветки идёт без владельца, Q1 не держится.
  - **(в) Run не в `bypassPermissions` и не в Full access:** судится запрос, о котором спросил Vendor; без On каждый
    получает отказ. Меняет ADR-0022 и `launchSettings` (`src/main/agent/session-settings.ts`), а правило allow
    пользователя на push минует политику и тут.
  - **(г) Hook worfy ждёт человека — выбран:** Q1 дословно, на Claude Code. PreToolUse hook на `git push` и
    `gh pr create` задаёт вопрос на gate Session-а и ждёт ответа в любом положении Auto-approval, с пределом park-а; из
    этого — park и Attention item (Needs you). Ждать hook умеет и сейчас (`TOOL_USE_HOOK_TIMEOUT_S`,
    `src/main/vendors/claude/options.ts`; `claudeProductWriteAsker`, `src/main/vendors/claude/session.ts`), но в
    unattended Session он отвечает `unattended`: это надо поменять. Обе команды уже узнаёт
    `src/main/agent/product-guard.ts`; он лексический, и скрипт, который зовёт git сам, пройдёт. Ответ hook-а `allow`
    минует `canUseTool` и политику, поэтому hook сначала зовёт `judge`: hard deny — отказ без вопроса.
    - Проще — ответ `ask`: после него в `bypassPermissions` вызывается `canUseTool` (измерено: Epic
      `worfy-harness-guarantees`, Ticket 01, п. 4; ADR-0115), то есть политика. Но тогда park — только при On, и `ask`
      измерен на Write, не на Bash, и внутри Subagent-а не измерен.
    - На Codex — отказ: `ask` он не принимает (ADR-0115). Hook guard Harness-а на Codex работает и знает
      `WORFY_UNATTENDED` (`harness/hooks/guard.mjs`), но эта переменная стоит и у Autopilot-а, так что run-у нужен свой
      признак; без Harness на Codex не держит ничто. Отказ вместо park на Codex — тоже смена Q1, для Codex.
```

- Что делает: называет, почему park не держит Q1 spec-а, и записывает выбор владельца (г) рядом с тремя отклонёнными вариантами.
- Почему здесь: ADR-0098, раздел «Чего политика не закрывает», и код режима unattended Session говорят это о Run-е;
  spec о scheduled run-е этого не говорит.
- Без него: ADR обещал бы «push ждёт владельца» как свойство, которого у кода не будет.
- Требование: [Решения владельца по вопросам spec-а](../spec.md#решения-владельца-по-вопросам-spec-а-2026-11-28-все-да)
- Риски и пробелы test-ов: живой Claude Code не запускался: так велит бриф; сказано по коду и по ADR-0098.

## 5. Что сознательно не меняли

ADR-0100, ADR-0091, ADR-0066 и ADR-0108 — новый ADR говорит, почему. Страницы Feature не тронуты. Термин
Approval policy в `CONTEXT.md` называет корни Run-а: до Ticket-а 13 это верно.

- Требование: [Что строить](../issues/01-adr-schedule-ов-и-amendment-ы.md#что-строить)

## 6. Как проверено

`pnpm lint` — exit 0; `pnpm typecheck` — exit 0; семь файлов test-ов о документах и правиле повтора — exit 0; `gate fast` —
exit 0 с «nothing ran»: в diff только документы.

- Требование: [Test-ы](../issues/01-adr-schedule-ов-и-amendment-ы.md#test-ы)

## Проверить себя

1. Почему правка имени Schedule не ждёт нового Accept, а смена модели ждёт?
   - Ответ: согласие привязано к четырём полям — текст, Project, Vendor, модель; имени среди них нет
   - Строки: `docs/adr/0118-schedules.md:31-34`
2. Почему `git push` своей ветки может пройти без владельца, хотя правила allow для push нет?
   - Ответ: политика судит только запросы, а в bypassPermissions (по умолчанию) и в Full access запроса о таком push-е нет
   - Строки: `docs/adr/0118-schedules.md:103-106`
3. Что остаётся в репозитории после run-а, который сделал один commit?
   - Ответ: worktree и ветка; worktree убирает Remove worktree после подтверждения, ветку с коммитами worfy не удаляет
   - Строки: `docs/adr/0005-worfy-own-state-inventory.md:191-196`

## 7. Что нашёл review и что осталось

> VERIFIED
>
> Head 5d3bedc5e, documents only. The texts were VERIFIED at 0b03cf854. The owner accepted ADR-0118 and the three Amendments on 2026-12-03 and chose how a push of a scheduled run waits (option г: a hook that waits for a person; a refusal on Codex). Round 3 (3d47ef456, the acceptance delta, main merged): REJECTED for two meds in ticket 06 (the tests contradicted the confirmed notification table; the Codex refusal named no place it can be built in). Round 4 (e8e42d661): VERIFIED; its three lows (08 waits for 15, the pages of ticket 15, a wave row) are fixed in this head by the Orchestrator.
>
> Not verified: a live Codex; the CI jobs cover lint and the document tests.
>
> Review depth: medium — the ticket's line
> Review tokens: 144k subagent tokens of rounds 3 and 4 as reported (cumulative)
