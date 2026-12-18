# 05: Правила основной Session — ответ, Scout, `qmd`, Quota, review по риску; файл классов риска

Type: task
Status: done 2026-12-18T04:20Z
PR: #3145
Blocked by: —
Source: [spec.md](../spec.md), «Таблица решений», A1, A2, A3, A4 (сторона Orchestrator-а), A5; «Решено при нарезке»
(Quota смягчается; классы риска)

Кто: агент. Глубина review — `high` (правила, которые получает каждая основная Session).

## Что происходит

Номера строк — по main `7d0ffa795`.

- **A1.** `harness/hooks/rules/orchestrator.md:34-38` и `orchestrator-no-profile.md:12-16`: «A question is not a
  ticket. Answer it first … and only then go looking». Ищет модель подтверждение, а не опровержение.
- **A3, A4.** Phase 0 (`orchestrator.md:40-50`): в незнакомом коде первым всегда идёт `worfy:scout`, а перед ним —
  поиск `qmd`, на любой вопрос. Шаг 2 Default loop (`:28`) повторяет «Map first (Phase 0)».
- **A2.** Закрытый список (`orchestrator.md:63-73`) владелец оставил. Quota (`harness/skills/orchestrator-rules/SKILL.md:12-23`):
  перед фазой назвать исполнителя каждого куска; на пятом своём файле остановиться и раздать остаток; остаться одному —
  отдельное объявление с причиной.
- **A5.** Phase 2 (`orchestrator.md:96-115`) решает по размеру: один файл и меньше ~20 строк — без Reviewer-а;
  больше — Reviewer. Однострочная правка прав доступа идёт без review, переименование в 30 файлах — с ним. Работа,
  прошедшая `/worfy:ship-ticket` или Wave, где review уже был, по тексту правила получает Reviewer ещё раз.
- Текст держит `harness/hooks/tests/rules-hooks.test.sh`: темы `ORCH_TOPICS` (`:710-722`), Quota в `SKILL_TOPICS`
  (`:727`), короткая форма слово в слово (`:344-367`), Phase 2 (`:848-892`).

## Что делаем

1. **A1** в обеих формах: заголовок и правило — про вопросы, не про правки кода. «Сначала ответ с уверенностью и
   слабым местом» остаётся. Добавляется: проверяя ответ, ищи факты, которые его опровергнут; гипотеза отделена от
   проверенного.
2. **A3.** Phase 0: Scout — по выбору. Локальный вопрос (один модуль, известный путь) — прямое чтение. Scout — для
   нового репозитория, нескольких подсистем или параллельной проверки гипотез. Бриф Scout-а по-прежнему называет путь
   проекта или worktree, цель, границы и формат ответа (`:91-94`). Шаг 2 Default loop — «Map unfamiliar code before
   editing it: read it yourself when the question is local, a `worfy:scout` otherwise».
3. **A4.** Поиск `qmd` — перед работой по Ticket-у (claim, бриф Implementer-а, план Wave), не перед вопросом. Начинать
   с коллекций Profile-я, расширять при нужде.
4. **A2 — Quota мягче** (`SKILL.md:12-23`). Оба счётчика остаются. Перед фазой исполнителей называют, только если у
   фазы есть независимые куски. На пятом файле дробится то, что не связано с текущей цепочкой; связанная цепочка идёт
   дальше. Остаться одному — одна строка в отчёте хода, а не отдельное объявление.
5. **A5.** Новый файл `harness/skills/ship-ticket/risk-classes.md`: классы риска — права доступа и permissions; guard,
   gate, land и условия merge; целостность и удаление данных, остановка процессов, замена копии; деньги и секреты;
   состояние и конкурентность. Для каждого — один пример из истории проекта (`path`). Phase 2: правка в классе риска
   — Reviewer при любом размере; правка вне классов — без Reviewer-а, если она маленькая или механическая (одно
   переименование по многим файлам). Размер — подсказка, не правило. Глубина, названная Ticket-ом, по-прежнему
   сильнее. Работа, которую уже проверил skill (`ship-ticket`, шаг 7; gate Wave), второго Reviewer-а не получает.
6. **Contract test** — `rules-hooks.test.sh`: темы и пины под новый текст (критерии ниже).

## Готово, когда

- [ ] Shell test `rules-hooks.test.sh`: обе формы называют правило вопросом, держат «confidence» и «lead with the
      number» и требуют искать опровергающие факты; одинаковый абзац в двух формах сверяется дословно.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f59aca8e07ff721f4ecc9de29b88d6fd59aa79a6
- [ ] Shell test: Phase 0 не требует Scout-а для локального вопроса и называет случаи, где он нужен; бриф Scout-а
      по-прежнему требует путь проекта.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f59aca8e07ff721f4ecc9de29b88d6fd59aa79a6
- [ ] Shell test: `qmd` в Phase 0 привязан к работе по Ticket-у; в короткой форме — «no qmd query», как сейчас.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f59aca8e07ff721f4ecc9de29b88d6fd59aa79a6
- [ ] Shell test: Quota держит оба счётчика и правило «связанная цепочка идёт дальше одной строкой в отчёте»;
      закрытый список не тронут (`ORCH_TOPICS`, строка «Your own hands»).
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f59aca8e07ff721f4ecc9de29b88d6fd59aa79a6
- [ ] Shell test: Phase 2 ссылается на `risk-classes.md`; правка класса риска получает Reviewer при любом размере;
      глубина Ticket-а сильнее; исключение «без профиля — без Reviewer-а» стоит первым и дословно (`:883-892`);
      повторного Reviewer-а после skill-а нет.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f59aca8e07ff721f4ecc9de29b88d6fd59aa79a6
- [ ] Mutant: вернуть «one file and under ~20 lines» как единственное условие — test красный.
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 1 on the mutant with only the old one-file-and-20-lines rule in Phase 2 (5 Phase 2 checks red) · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
- [ ] Короткая форма — не больше 1 500 знаков (`SHORT_MAX`, `rules-hooks.test.sh:271`), полная — меньше 10 000
      (`LIMIT`, `harness/hooks/inject-rules.mjs:52`: дальше Claude Code режет текст).
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · 41c112509a59c9c16570d6ccc55926cc7903d6f4
  - evidence: test-run pass · `bash harness/hooks/tests/rules-hooks.test.sh` exit 0 · mac - · f59aca8e07ff721f4ecc9de29b88d6fd59aa79a6
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.

## Тесты

- `harness/hooks/tests/rules-hooks.test.sh` — критерии 1–7 (extend: `:344-367`, `:710-727`, `:848-892`).
- Брифу — `harness/hooks/tests/rules-hooks.test.sh`, `harness/hooks/tests/session-hooks.test.sh`,
  `harness/bin/tests/skill-blocks.test.sh`, `test/contract/codex-parity.test.ts`, `test/contract/harness-plugin.test.ts`.
- Eval-ы `harness/evals/scout-answer`, `harness/evals/trigger-orchestrator-rules-1` — платные; запуск решает
  Orchestrator по `rules-merge.md`.

## Где в коде

- `harness/hooks/rules/orchestrator.md` — Default loop (`:25-32`), Answering (`:34-38`), Phase 0 (`:40-50`), Phase 2
  (`:96-115`)
- `harness/hooks/rules/orchestrator-no-profile.md` — Answering (`:12-16`)
- `harness/skills/orchestrator-rules/SKILL.md` — Quota (`:12-23`)
- `harness/skills/ship-ticket/risk-classes.md` (новый)
- `harness/hooks/tests/rules-hooks.test.sh`

## Итог

- **A1.** Раздел «Answering, not exploring» в обеих формах — один и тот же абзац: правило про вопрос, не про правку
  кода; сначала ответ с уверенностью и слабым местом, затем поиск фактов, которые его опровергнут, гипотеза отдельно от
  проверенного; число первым. Заголовок оставлен прежним: `src/main/harness/migrate/plan.ts`
  (`IMPORTED_CLAUDE_MD_HEADINGS`) сверяет заголовки старого CLAUDE.md с заголовками plugin-а, и новый заголовок
  оставил бы старую секцию пользователя на месте при переезде. Про вопрос говорит первая фраза.
- **A3, A4.** Phase 0: локальный вопрос читается напрямую, `worfy:scout` — для нового репозитория, нескольких
  подсистем или параллельных гипотез. Один поиск `qmd` — перед работой по Ticket-у (claim, бриф Implementer-а, план
  Wave), с коллекций Profile-я и шире при промахе; вопрос его не получает. Шаг 2 Default loop — текстом Ticket-а.
- **A2.** Quota: исполнителей называют, только если у фазы есть независимые куски; на пятом файле раздаётся то, что не
  связано с текущей цепочкой, связанная цепочка идёт дальше; остаться одному — одна строка в отчёте хода. Шаг 3
  Default loop — «independent slices». Закрытый список не тронут, test сверяет его дословно.
- **A5.** Новый `harness/skills/ship-ticket/risk-classes.md`: пять классов, у каждого пример из истории plugin-а с путём
  от корня plugin-а (`hooks/guard.mjs`, `bin/land`, `bin/worktree-lock`, `hooks/gh-token-env.mjs`, `bin/wave-gate`) —
  пути проекта-пользователя в общий текст plugin-а не попадают. Phase 2: исключение «без профиля» первым и дословно,
  затем класс риска — Reviewer при любом размере, вне классов размер — подсказка (около одного файла и 20 строк, без
  новых test case-ов) или механическая правка; глубина Ticket-а сильнее; после `ship-ticket` шаг 7 и gate Wave второго
  Reviewer-а нет. Ссылка на файл — без `${CLAUDE_PLUGIN_ROOT}`: с длинным корнем plugin-а полная форма вышла бы за
  10 000 знаков.
- **Размеры.** Полная форма 9 536 знаков, с длинным корнем plugin-а 9 956 (предел 10 000); короткая — 1 475 (предел
  1 500): ради места из неё ушла фраза «Plain language, evidence before "green" and context hygiene are in the common
  rules» — часть `common` приходит в той же Session.
- **Файлы вне «Где в коде».** `harness/evals/lib/coverage.json` — новый файл правил обязан иметь в карте eval-ов case
  или причину (`test/contract/harness-evals-run.test.ts`); добавлена причина «No case yet».
  `docs/features/skills-agents-and-hooks.md` — абзац «Rules» описывает часть `orchestrator`, добавлено новое поведение.
- **Проверки.** `rules-hooks.test.sh` на старых текстах — 22 красных, на новых — 468 зелёных. Mutant-ы: Phase 2 с
  одним прежним правилом «one file and under ~20 lines» — 5 красных; короткая форма с прежним «and only then go
  looking» — красный; Quota с прежним «say out loud» — 2 красных; Phase 0 с «first move is always» scout-ом — 4
  красных.
- **Круг 2 (REJECTED, 3 замечания).** В `risk-classes.md` добавлен абзац: правка test-а считается как код, а удалить,
  пропустить или ослабить test — никогда не механическая правка (правило Ticket-а 238 о test-ах, которое ушло из полной
  формы ради места). Test сверяет целиком три абзаца файла: определение класса, правку test-ов, другой проект. Четыре
  mutant-а красные: размер в определении, без «When unsure…», без фразы о другом проекте, ослабление test-а —
  механическая правка. Комментарий test-а о правиле «без профиля» переписан под новый порядок Phase 2. Ещё один файл
  вне «Где в коде» — `harness/skills/ship-ticket/SKILL.md`, шаг 7: `start-context.test.sh` требует, чтобы каждый файл
  рядом с SKILL.md был назван SKILL.md или агентом, иначе часть потеряна; в первом круге этот test не запускался и был
  красным. Строка «Read … risk-classes.md when you decide whether a change needs a reviewer» его чинит.
- Eval-ы `scout-answer` и `trigger-orchestrator-rules-1` не запускались: платные, решение Orchestrator-а.
