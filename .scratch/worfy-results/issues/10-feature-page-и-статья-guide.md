# 10: Feature page EN и RU, статья Guide

Type: task
Status: done 2026-12-07T15:13Z
PR: #2782
Branch: worfy-results/10
Blocked by: 04, 06, 07, 08, 09, 12, 13
Source: [spec.md](../spec.md), «Ticket-ы», 10; «Решение»; «Решено советником»; «Волны», Wave 6

Кто: агент. Глубина ревью — `medium`.

## Что происходит

- Английские страницы Feature правят Ticket-ы своего поведения (ADR-0088); перевод в `docs/features/ru/` в PR с
  поведением не считается и отстаёт.
- Страницы о Results и Library нет. Evidence из commit-а меняет `docs/features/evidence.md`; Pinned Card —
  `docs/features/cards.md`.
- Guide — Topic-и в `src/renderer/guide/topics/<id>/`, реестр — `src/shared/guide/registry.ts`.
- Если Ticket 08 отпал (spike не подтвердил способ), страница говорит, что у прототипов рисованная плитка.

## Что строить

1. Feature page `docs/features/results.md` (имя — предложение) и перевод в `docs/features/ru/`: Results в панели,
   какие результаты плитками, строка Code stories, 7 дней тишины, Library (фильтр, поиск, дни, «Show older»), картинки
   Card-ов и прототипов и права страницы при снимке, Pinned Card и «+», Linked machine.
2. Поправить `docs/features/evidence.md` (файл из commit-а), `docs/features/cards.md` (картинка и Pinned Card), страницу
   панели Project-а Epic-а `worfy-project-panel` и их переводы; оглавление — `docs/features/README.md`.
3. Статья Guide о Results и Library: новый Topic или раздел Topic-а `cards` или `projects` — выбор в «Итог».

## Где в коде

- `docs/features/results.md`, `docs/features/ru/results.md` (новые)
- `docs/features/README.md`, `docs/features/evidence.md`, `docs/features/cards.md`, `docs/features/code-stories.md`,
  страница панели Project-а (Ticket 12 Epic-а `worfy-project-panel`) и их пары в `docs/features/ru/`
- `src/shared/guide/registry.ts`, `src/renderer/guide/topics/` (`cards`, `projects` или новый Topic)

## Готово, когда

- [ ] Страницы en и ru говорят одно и то же и называют права страницы при снимке; `node scripts/check-feature-docs.mjs`
      — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · b75200852c5905caf9ea5b07331e1a768548c592
  - evidence: review pass · PR #2782 · - - · c07f674c4ea2672cae23d3eb4b41d9a9135e6aac
- [ ] Страницы Evidence и Cards описывают новое поведение.
  - evidence: commit pass · worfy-results/10: the feature page of Results and Library, and its Guide part in the Topic Projects · - - · b75200852c5905caf9ea5b07331e1a768548c592
  - evidence: review pass · PR #2782 · - - · c07f674c4ea2672cae23d3eb4b41d9a9135e6aac
- [ ] Статья Guide есть в en и ru; test текстов Guide зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx test/unit/guide-map.test.tsx test/unit/guide-window.test.tsx test/unit/guide.test.tsx test/unit/guide-lag.test.ts` exit 0 · mac - · b75200852c5905caf9ea5b07331e1a768548c592
  - evidence: review pass · PR #2782 · - - · c07f674c4ea2672cae23d3eb4b41d9a9135e6aac
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47847240326/job/146739028335 · ci - · c07f674c4ea2672cae23d3eb4b41d9a9135e6aac

## Итог

Feature page Results и Library написана по коду main, а не по spec-у: где они расходятся, страница говорит, что делает
код (Linked machine видит картинки и прототип — Ticket 13; прототип открывается в просмотрщике — Ticket 12).

- **`docs/features/results.md`** (новая) и перевод `docs/features/ru/results.md` (`same-pr`). Разделы: Results (плитки,
  сетка 2×2 или ряд из двух, «+N», две темы одного экрана, рисованная плитка, 7 дней тишины, строка Code stories, чем
  открывается каждый вид, картинка строки In work), Library (входы, дни, фильтр, поиск, 300 и «Show older», картинки
  рядом с видом), картинки Card-ов и прототипов (когда снимаются, повтор через 30 s, две неудачи, где лежат) с таблицей
  прав страницы снимка рядом с правами Card на Canvas и ограничением DNS из Amendment ADR-0121, просмотрщик прототипа
  (свой partition в памяти, CSP с `connect-src https:`, «Open in the default program», кэш на Linked machine), файлы
  Results Linked machine (`results.file`, отказы, 8 MB, куски по 4 MB), Pinned Card и «+».
- **Сверено с кодом:** числа и правила — `RESULTS_QUIET_MS`, `TILES_OF`, `resultsLayoutOf`
  (`src/renderer/project-panel/results-tiles.ts`), `resultTiles`, `themeOf`, `assembleResults`
  (`src/shared/results/rules.ts`), `LIBRARY_PAGE`, фильтры и поиск (`src/shared/results/library.ts`), `KEEP_MARGIN` и
  `MOUNT_PER_FRAME` (`src/renderer/results/Library.tsx`), `SNAPSHOT_SETTLE_MS`, `SNAPSHOT_LIMIT_MS`, `PICTURE_RETAKE_MS`,
  `SNAPSHOT_FAILURES`, `CARD_PAGE_SIZE` (`src/main/results/card-pictures.ts`), `SNAPSHOT_CARD_CSP` и ответы
  `snapshotCardRuntime` (`src/main/cards/protocol.ts`), `PROTOTYPE_CSP`, `PROTOTYPE_VIEWER_CSP`, `PROTOTYPE_PAGE_SIZE`,
  `PROTOTYPE_FILE_LIMIT_BYTES` (`src/main/results/prototype-pages.ts`), `SNAPSHOT_PARTITION` и `VIEWER_PARTITION`
  (`src/main/browser/attach-policy.ts`), `RESULTS_TIMING` (`src/main/results/hub.ts`), `TOPICS_POLL_MS`
  (`src/main/results/sources.ts`), `FILE_CHUNK_BYTES`, `PIN_ON_OWN_MACHINE`, `PINNED_CARD_FILE`, тексты «+» и вкладки
  (`PanelPlus.tsx`, `PinnedCardTab.tsx`), `TILE_PICTURE_WIDTH`, `PICTURE_COPY_TIME_LIMIT_MS`, View ▸ Library
  (`src/main/menu.ts`).
- **`sessions.md` больше не держит копию.** Абзацы о Results, Library, картинках, просмотрщике, Linked machine и о «+» с
  Pinned Card заменены ссылками на новую страницу, семь строк таблицы файлов ушли туда же; In work остался. Так одно
  поведение описывает одна страница. `link.md` ссылается на новую страницу вместо Sessions.
- **Остальные страницы:** `project-panel.md` (вкладка Pinned Card, «+», картинка строки In work, Linked machine, ссылка
  на Results), `cards.md` (картинка Card-а, Pinned Card, Card API на странице снимка, строки таблицы файлов),
  `evidence.md` (абзац «In Results», Linked machine видит скриншоты и клипы в Results), `code-stories.md` (строка Code
  stories и строки Library в таблице входов), оглавление `README.md`.
- **Переводы.** `ru/project-panel.md` — те же правки. `ru/cards.md`, `ru/evidence.md` и `ru/README.md` догнаны целиком
  (отставали на 1, 3 и 9 commit-ов) и получили `same-pr`. `ru/code-stories.md` отстаёт на 6 commit-ов: в нём переведена
  только новая строка, а в шапке `same-pr` заменён на `f21b3ad7`, чтобы отставание оставалось видно в
  `feature-docs-lag`. `ru/sessions.md` и `ru/link.md` не правились: они отстают на десятки commit-ов, абзаца о Results в
  них нет (ADR-0088, пакетное обновление).
- **Guide — раздел Topic-а Projects, не новый Topic.** Новый Topic потребовал бы блок на Map of worfy
  (`test/unit/guide-map.test.tsx` требует его для каждого Topic-а реестра) и две новые схемы; а Results — работа
  Project-а всех видов (Card-ы, прототипы, Evidence, Code stories), не только Card-ы, поэтому Projects, а не Cards. В
  `en.json` и `ru.json` добавлены абзац summary, абзац Under the hood, три файла (`hub.ts`, `card-pictures.ts`,
  `Library.tsx`) и два предела; `topic.json` называет `docs/features/results.md` вторым источником. Схема Topic-а не
  менялась: новых картинок и анимаций нет.
- **Известное:** `guide-lag` покажет `results.md` на 1 commit впереди Topic-а Projects: Topic сверен на `dce0e649`
  (последний commit main до PR), а commit, который добавит страницу, появится только при squash. Отставание Topic-а от
  `projects.md` (49 commit-ов) было и раньше.
- **Проверки:** `node scripts/check-feature-docs.mjs` — exit 0; test-ы Guide и feature pages по имени (16 файлов, 301
  test; и `worfy-app-tools`, `ci-workflow`, `palette-commands`) — exit 0; `pnpm typecheck`, `pnpm lint` — exit 0;
  `story-check` — exit 0. `pnpm test` целиком и gate по брифу не запускались — `pnpm test` и `ci-ok` на CI PR.
- **Раунд 2** (ревью PR #2782, r1 REJECTED): в «How it works» Results вернулся абзац о копии скриншота вне main process
  (Quick Look на macOS для PNG, скрытая страница worfy для остального, 2 s — `PICTURE_COPY_TIME_LIMIT_MS`, затем main и
  запись в log), en и ru; `ru/cards.md` догнан по-настоящему (два пункта о Codex по HTTP, строка `autopilot_start`, строки
  `src/main/vendors/…` и `http-server.ts` вместо несуществующего `src/main/agent/options.ts`), в `ru/evidence.md`
  переведён `--repo R` / `Repo:` — у обоих `same-pr` теперь верен (сверено по code span-ам и числу пунктов и строк в
  каждом разделе); низкие: прототип больше 8 MB — `missing`, не `too-large` (`src/main/results/result-files.ts`), и
  первый кадр клипа — не позже чем через полсекунды (`CLIP_IDLE_DEADLINE_MS`), картинки его не ждут; комментарии о
  Linked machine в `Results.tsx`, `Library.tsx`, `results-tiles.ts` говорят, что делает код после Ticket-а 13.
