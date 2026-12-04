# 01: ADR — Results, Library, времена результатов, Evidence из commit-а; термины глоссария

Type: task
Status: done 2026-12-04T21:05Z
PR: #2621
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 01; «Решение», 1, 2, 4; «Решено советником» («Results», «Время результата»,
«Откуда результат», «Открыть», «Library», «Linked machine»); «Решения по реализации» («Два ADR», «Глоссарий», «Где
живёт состояние»); решения владельца Q26, Q28, Q30, Q48, Q56; «Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Общего списка того, что сделала работа Project-а, нет: Card-ы на Canvas, скриншоты Evidence внутри Ticket-а,
  прототипы — файлами в папках тем, Code stories — у Ticket-а.
- Строки Evidence worfy читает из commit-а main (`src/main/workflow/reader.ts:488-506`, ADR-0107), а файлы — с диска
  (`src/main/images/stores.ts:40-47`).
- Последний занятый номер ADR на `25e426465` — 0118; Epic `worfy-project-panel` берёт следующий. Номер этого ADR —
  свободный при заведении. Второй ADR Epic-а (картинка Card-а и прототипа) пишет spike, Ticket 02.

## Что строить

1. ADR по-русски, вторая строка «Дата: … Статус: принят.»:
   - что считается результатом (Card, прототип темы Product Session, скриншот и клип Evidence, Code story), плитки только
     с картинкой, Code stories — строкой (Q56);
   - Results в панели и Library: где, порядок, один ряд или сетка 2×2 (Q30), 7 дней тишины;
   - время результата по видам (Card — последнее изменение файлов; прототип — диск или commit; скриншот, клип и Code
     story — commit на main; Code story кнопкой — когда сохранена) и `git log` отдельным процессом;
   - происхождение результата (Ticket, PR, Session, тема);
   - файл Evidence из того же commit-а main, что и его строка (Q48);
   - Linked machine: список виден, вместо картинок — placeholder (Q28).
2. Amendment ADR-0107 (файлы Evidence из commit-а) и ADR-0005 (закреплённая Card и картинки — папка данных Project-а) —
   датированные строки.
3. `CONTEXT.md`: Result, Library, Pinned Card.

## Где в коде

- `docs/adr/` — новый ADR (номер проверить при заведении)
- `docs/adr/0107-workflow-read-from-main-branch.md`, `docs/adr/0005-worfy-own-state-inventory.md`
- `CONTEXT.md`

## Готово, когда

- [ ] ADR принят по форме проекта и называет все решения из «Что строить», 1, со ссылками на spec.
  - evidence: commit pass · worfy-results/01: ADR-0120 Results and Library, ADR-0107 and ADR-0005 amendments, glossary terms · - - · 99410510139cdab918aac374b119331dd7b27436
  - evidence: commit pass · worfy-results/01: review r1 fixes in ADR-0120, the ADR-0107 and ADR-0005 amendments and CONTEXT.md · - - · 2b10586c148359d8cf6b612517cbbcbc10abef08
  - evidence: commit pass · worfy-results/01: review r2 fix, Pin is a project channel that refuses every call over Link · - - · b3914b735ffcd2ee71233042201db90d6fac6ecd
  - evidence: review pass · PR #2621 · - - · 5d923634562ba30800311178c2718fcbef7f03a5
- [ ] ADR-0107 и ADR-0005 несут датированные Amendment-ы.
  - evidence: commit pass · worfy-results/01: ADR-0120 Results and Library, ADR-0107 and ADR-0005 amendments, glossary terms · - - · 99410510139cdab918aac374b119331dd7b27436
  - evidence: commit pass · worfy-results/01: review r1 fixes in ADR-0120, the ADR-0107 and ADR-0005 amendments and CONTEXT.md · - - · 2b10586c148359d8cf6b612517cbbcbc10abef08
  - evidence: commit pass · worfy-results/01: review r2 fix, Pin is a project channel that refuses every call over Link · - - · b3914b735ffcd2ee71233042201db90d6fac6ecd
  - evidence: review pass · PR #2621 · - - · 5d923634562ba30800311178c2718fcbef7f03a5
- [ ] В `CONTEXT.md` есть Result, Library и Pinned Card.
  - evidence: commit pass · worfy-results/01: ADR-0120 Results and Library, ADR-0107 and ADR-0005 amendments, glossary terms · - - · 99410510139cdab918aac374b119331dd7b27436
  - evidence: commit pass · worfy-results/01: Result time in CONTEXT.md names only the kinds with one rule · - - · ec46922d653fc3748f2584f50898d542f4f3cd5d
  - evidence: commit pass · worfy-results/01: review r1 fixes in ADR-0120, the ADR-0107 and ADR-0005 amendments and CONTEXT.md · - - · 2b10586c148359d8cf6b612517cbbcbc10abef08
  - evidence: commit pass · worfy-results/01: review r2 fix, Pin is a project channel that refuses every call over Link · - - · b3914b735ffcd2ee71233042201db90d6fac6ecd
  - evidence: review pass · PR #2621 · - - · 5d923634562ba30800311178c2718fcbef7f03a5
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47413511783/job/145325726206 · ci - · 5d923634562ba30800311178c2718fcbef7f03a5

## Итог

Только документы, кода нет: красного test-а и mutant-ов нет, проверять нечего, кроме ссылок и формы документов.
Номер 0120 на `597093879` был свободен: preflight — «next free 0120», в открытых PR файлов в `docs/adr/` нет.

- **ADR-0120** — `docs/adr/0120-results-and-library.md`: семь решений — что считается Result-ом и что плитки только с
  картинкой (Q56); Results во вкладке Work и Library (Q26, Q30), 7 дней тишины и строка Code stories; время по видам и
  `git log` отдельным процессом; происхождение и чем открывается; файл Evidence из того же commit-а main (Q48); Linked
  machine с placeholder-ами (Q28); где живёт состояние. Ссылки — на разделы spec-а и номера Q.
- **Amendment ADR-0107 от 2026-12-04** — пункт 2: файлы Evidence из git objects commit-а своей строки; там, где ADR-0107
  оставляет рабочее дерево, — с диска, как сейчас.
- **Amendment ADR-0005 от 2026-12-04** — две записи в `<Project data folder>`: Pinned Card и картинки Card-ов и
  прототипов.
- **`CONTEXT.md`, раздел App** — Result, Library и Pinned Card, рядом с Project panel и Ask; у Library сказано, чем она
  не Archive.

Решено по ходу, где Ticket и spec молчат:

- На Linked machine placeholder стоит вместо любой картинки, в том числе Evidence: spec говорит «вместо картинок» без
  исключений, а contract test Seam 2 — «видит список и не видит картинок».
- Store Evidence отдаёт те же имена файлов и тот же предел 8 MB; меняется только, откуда берутся байты.
- Список результатов на диск не пишется: spec называет в папке данных только Pinned Card и картинки.
- Имена файлов двух записей ADR-0005 не названы: их выберут Ticket-ы 07–09 вместе с кодом записи.
- Три рассмотренных варианта, которые spec не разбирает (Library видом, время с диска, приводить папку к main), помечены
  в ADR как довод этого ADR, а не spec-а.
- Права страницы на время снимка и способ снимка в ADR-0120 не записаны: это второй ADR Epic-а, его пишет spike
  (Ticket 02).
- Feature pages не правились: поведение пока не изменилось, страницы — Ticket 10.

Ревью r1 (REJECTED) исправлено:

- **Ни одна Linked machine Card не закрепляет, даже с Full access** (решение Orchestrator-а). Spec противоречил сам
  себе: «Закрепить Card из окна Linked machine нельзя» (`spec.md:182-183`) против «Закрепить Card — запись»
  (`spec.md:239-240`), а `write` ADR-0066 отказывает только при Read only. Взято прямое «нельзя». Так теперь говорят
  ADR-0120 (пункт 6 и «чего не меняет»), Amendment ADR-0005 и `CONTEXT.md`.
- Amendment ADR-0107 ссылается на пункты 1, 4 и «Последствия»: неразрешимая main-ветка — пункт 4.
- В ADR-0120 записана вторая половина Q26: «+» — Scheduled tasks и Pin a Card.
- «Других мест у раздела нет» помечено как довод самого ADR, а не spec-а.

Ревью r2 (REJECTED) исправлено: механизм r1 — Pin как канал `local` — был неверен. Окно Linked machine шлёт `local` в
main своей Machine (`routeOf`, `src/renderer/ipc.ts:60-62`), и Pin прошёл бы не на той Machine, без отказа. Теперь Pin —
канал `project`; его handler отказывает с причиной каждому вызову через Link при любом уровне доступа и узнаёт такой вызов
по `isRemoteCall` (`src/main/link/caller.ts:20`), как уже делает `src/main/ipc/projects.ts:334`; окно Linked machine Pin
не предлагает. Оба строит Ticket 09. Решение «ни одна Linked machine» осталось прежним.
