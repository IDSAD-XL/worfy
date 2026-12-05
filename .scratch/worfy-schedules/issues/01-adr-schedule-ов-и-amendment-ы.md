# 01: ADR Schedule-ов, Amendment-ы ADR-0114 и ADR-0098, исключение ADR-0005

Type: task
Status: done 2026-12-03T06:23Z
PR: #2531
Branch: worfy-schedules/01
Blocked by: None — can start immediately
Source: [spec.md](../spec.md), «Ticket-ы», 01; «Решения по реализации» («Согласие», «Scheduled run», «Предложение
Amendment ADR-0114», «ADR»); «Модель данных» («Где лежит»); решения владельца Q3, Q15 grilling-а и Q1, Q4 spec-а; разбор
critic-а, возражение 1; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`. Только документы, кода нет.

## Что происходит

- Граница 3 ADR-0114 (`docs/adr/0114-assistant-app-session.md`, решение 5): Session с текстом Assistant-а стартует только
  по щелчку пользователя, который видел текст. Scheduled run стартует без щелчка; Q3 grilling-а решил, что щелчок
  Accept на карточке Schedule — согласие на все run-ы, пока текст, Project, Vendor и модель те же.
- ADR-0098, пункт 3 (`docs/adr/0098-approval-policy.md`): корни Approval policy — только корни Run-а Autopilot-а.
  У scheduled run-а свои корни.
- ADR-0005 (`docs/adr/0005-worfy-own-state-inventory.md`): worfy ничего не пишет в репозиторий Project-а; каждое
  исключение записано своим Amendment-ом (пример — ADR-0101). Scheduled run заставляет main worfy делать `git fetch`,
  `git worktree add` на ветке `schedule/*` и удалять чистые worktree-ы с их веткой.
- Решения Epic-а нигде, кроме spec-а, не записаны.

## Что строить

- **Новый ADR** (следующий свободный номер в момент Ticket-а): Schedule — сущность в папке данных Machine
  (`<WORFY_DATA_DIR>/schedules/`); планировщик в main без планировщиков ОС; согласие с отпечатком (SHA-256 текста, id
  Project-а, Vendor-а и точного id модели); worktree и ветка на каждый run; уведомления только об Error, Timed out и
  Needs you; без Autopilot-а; только локально. Considered Options — из spec-а и исследования (launchd / Task Scheduler,
  облачные routines, cron).
- **Amendment ADR-0114**, граница 3 — текст из spec-а, раздел «Предложение Amendment ADR-0114», с датой; плюс Q4 spec-а:
  псевдоним модели, который теперь ведёт к другому id, снимает согласие.
- **Amendment ADR-0098**, пункт 3 — корни scheduled run-а: его worktree, `<WORFY_DATA_DIR>/schedule-tmp/<run>` (TMPDIR) и
  scratchpad Session-а; рабочая копия Project-а и `.scratch` — не корни; push по-прежнему никогда не allow, самое
  большее park (Q1 spec-а).
- **Amendment ADR-0005** — исключение: текст из spec-а, раздел «ADR», пункт «Исключение ADR-0005».
- **Запись в инвентарь ADR-0005** — два файла: `schedules/schedules.json` и `schedules/runs/<id>.json`.
- ADR-0100, ADR-0091, ADR-0066, ADR-0108 не меняются — так и написать в новом ADR.
- Тексты Amendment-ов — предложение владельцу; он принимает их на PR этого Ticket-а.

## Где в коде

- `docs/adr/<NNNN>-schedules.md` (новый, имя — предложение)
- `docs/adr/0114-assistant-app-session.md`, `docs/adr/0098-approval-policy.md`, `docs/adr/0005-worfy-own-state-inventory.md` —
  раздел `## Amendments` каждого

## Test-ы

- Кода нет. `pnpm lint` проверяет Markdown и ссылки.

## Готово, когда

- [ ] Новый ADR записывает решения Epic-а с номерами Q grilling-а и spec-а.
  - evidence: commit pass · worfy-schedules/01: ADR-0118 and the Amendments of ADR-0114, ADR-0098 and ADR-0005 · - - · beb017ec0badd7fb85f44ad3949707b4047e7be4
  - evidence: review pass · PR #2531 · - - · 5d3bedc5ea6655f59bf04c5da2c6ddd83b09dc08
- [ ] Amendment-ы ADR-0114 (граница 3), ADR-0098 (пункт 3) и ADR-0005 (worktree-ы и ветки `schedule/*`) и строка
      инвентаря ADR-0005 — в `main`.
  - evidence: review pass · PR #2531 · - - · 5d3bedc5ea6655f59bf04c5da2c6ddd83b09dc08
- [x] (вручную) Владелец принял тексты трёх Amendment-ов и новый ADR на PR этого Ticket-а.
  - evidence: owner-check pass · 2026-12-03: Q1 (принять ADR-0118 и три Amendment-а с таблицей уведомлений) и Q2 (вариант г) — «1-7 да» · mac stable · 0b03cf854c107880ff057d1520beebed6ea0cf35
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47048796721/job/144057245611 · ci - · 5d3bedc5ea6655f59bf04c5da2c6ddd83b09dc08

## Итог

Только документы. До 2026-12-03 всё было предложено владельцу: статус ADR-0118 был «предложен», каждый Amendment
«действует с его принятием владельцем».

- **ADR-0118** — `docs/adr/0118-schedules.md`: решения с номерами Q grilling-а и spec-а, решения владельца 2026-12-02 по
  Ticket-у 02, что не меняется (ADR-0100, 0091, 0066, 0108 и ещё пять), открытое, варианты.
- **Amendment-ы 2026-12-02**, последними: ADR-0114 (граница 3 — текст spec-а и Q4 spec-а), ADR-0098 (пункт 3, корни),
  ADR-0005 (исключение — текст spec-а; инвентарь — два файла).
- **`CONTEXT.md`, Schedule:** «любая правка ждёт нового Accept» стало «правка любого из них»: имя, правило и порог согласия
  не снимают. Страницы Feature не правились: ни одна их фраза не стала неверной.

**Владелец 2026-12-03 принял ADR-0118 и три Amendment-а и выбрал вариант (г); таблицу уведомлений подтвердил.** Тексты
после принятия: статус ADR-0118, «принято владельцем 2026-12-03» у трёх Amendment-ов, раздел «Как держится Q1 spec-а»
вместо открытого пункта 1, строка инвентаря `pause.json` (worfy-polish 183) и правки Ticket-ов 05, 06 и 13.

**Что было вопросом владельцу, кроме текстов** (теперь ADR-0118, «Как держится Q1 spec-а»). Q1 spec-а «push всегда ждёт
владельца» одной Approval policy не держится. unattended Session Claude Code идёт в `bypassPermissions`
(`src/main/vendors/claude/options.ts:932`), и простой `git push` до политики по умолчанию не доходит; unattended Codex
идёт в Full access и не спрашивает вовсе (ADR-0098, «Codex»). park политики бывает только при On. Нужно было выбрать до
Ticket-ов 13 и 06: (а) hook отказывает — меняет Q1; (б) известная граница; (в) другой режим — меняет ADR-0022; (г) hook
ждёт человека — рекомендация, держит Q1 дословно на Claude Code, на Codex — отказ.

Решено по ходу, где spec молчит или спорит с собой:

- «Чистый» worktree: `git status` пуст (untracked — правка), коммитов нет ни на ветке, ни на HEAD; не ясно — остаётся.
- Remove worktree — в исключении ADR-0005: в тексте spec-а его там не было, а в решении о run-е он есть; ветка с
  коммитами остаётся.
- Off и Shadow: park-а нет, запрос получает отказ, как у Run-а (ADR-0098, пункт 1).
- Правило git пункта 4 ADR-0098 действует в worktree run-а, и только на Claude Code: на Codex git не одобряется никогда.
- Исключение ADR-0005 покрывает и fetch Project-а, которого не показывает ни одно окно: ADR-0107 его не делает.
- Уведомления: три исхода называют spec («Scheduled run», «Готово, когда») и Ticket-ы 01 и 06, таблица сбоев — ещё
  Interrupted и остановки, после которых Schedule ждёт человека. В ADR — таблица.
- Отпечаток не ловит процесс, который перепишет файл вместе с ним: записано в ADR.

Открытое для Ticket-а 06: `--no-track` и hooks репозитория у `git worktree add`; пункт Schedule-а без Project-а (ядро уже
держит пункты всей Machine, `assistant/items.json`); исход при cap 2 ADR-0108.

Где сверено: `src/main/agent/auto-approve/policy.ts` (порядок, push), `roots.ts`, `run-approval.ts`,
`src/main/workflow/fetch.ts` и ADR-0107, пункты 3 и 6 (fetch уже есть у показанного Project-а),
`src/main/vendors/claude/options.ts:466-494` и `session.ts:292-307` (hook ждёт человека, unattended — нет),
`src/main/agent/product-guard.ts:22-27`, `harness/hooks/guard.mjs:2119`, `src/main/changes/git.ts` (`EXACT_FORMS`),
`src/main/autopilot/chat-confirm.ts` (`UNATTENDED_MESSAGE`), `src/main/vendors/claude/query.ts:499` (hook памяти в любой
unattended Session), `harness/lib/protected-areas.cjs` (`openPlaces`: TMPDIR открыт).

Проверки: `pnpm lint` (в нём `check-feature-docs` и `evidence-check`) — exit 0; `pnpm typecheck` — exit 0; семь файлов
test-ов о документах и правиле повтора — exit 0; `story-check` — exit 0; gate fast — exit 0 с «nothing ran» (в diff только
документы, это не зелёный). Полный `pnpm test` не гонялся: его гонит CI.
