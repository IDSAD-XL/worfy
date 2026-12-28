# 206 — Иконки Copy и Fork под сообщением, как в Claude Code

Type: feature
Status: done 2026-12-03T10:25Z
PR: #2574
Branch: worfy-polish/206
Blocked by: None — can start immediately
Source: владелец 2026-12-03 (screenshot строки действий Claude Code под сообщением), переделка worfy-polish 180.

Кто: агент. Глубина review — `medium`.

## Что происходит

- «Fork from here» — текстовая кнопка поверх строки сообщения, в верхнем углу (`.w-tr__fork`, `session.css`; `Transcript.tsx`).
- Копирования целого сообщения нет.

## Что строить

1. Под сообщением (prompt и text) в чате Session и Orchestrator-а — строка иконок, как в приложении Claude Code: Copy и Fork from here. Других кнопок
   нет. У каждой tooltip и имя для screen reader; прежняя текстовая кнопка уходит.
2. Место под строку зарезервировано всегда: при наведении ничего не сдвигается, высота строки не меняется. Отступ между
   сообщениями от этого почти не растёт: строка занимает нынешний промежуток, где он есть.
3. Показ — только CSS: `:hover` строки сообщения и `:focus-within`, `opacity` без сдвига; на `@media (hover: none)` видна всегда. Ни одного
   listener-а mouseenter/mouseleave и ни одного state на наведение. Клик — один обработчик на список (delegation по `data-*`), а
   не функция на каждую строку. Строк в длинном транскрипте тысячи: окно отрисовки (`rowWindow`) и `ROW_ESTIMATE` учитывают
   новую высоту, бюджет worfy-perf (50 ms) держится.
4. Copy кладёт в буфер исходный Markdown сообщения (у prompt — текст без служебных строк); иконка на 1,5 s становится галочкой, для
   screen reader — «Copied». У сообщения с идущим streaming-ом — текст на момент клика.
5. Fork виден там же, где сейчас (своя Session Claude Code); где его нет — внешняя Session, Subagent, Codex — только Copy.
   В чате Product Session под сообщением — только Copy.

## Где в коде

- `src/renderer/session/Transcript.tsx`, `src/renderer/session/session.css`, `src/renderer/session/fork.ts`, `src/renderer/session/transcript-view.ts`,
  `src/renderer/session/fold.ts`
- `test/unit/session-fork.test.tsx` и unit test-ы транскрипта
- `docs/features/sessions.md`
- `.scratch/worfy-polish/issues/206-иконки-copy-и-fork-под-сообщением.md`
- `.scratch/worfy-polish/stories/206-иконки-copy-и-fork-под-сообщением.md`

## Готово, когда

- [ ] Copy и Fork иконками под сообщением; Fork ведёт туда же, что раньше; Copy — исходный текст: test-ы.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx test/unit/session-fork.test.tsx` exit 0 (red before the change: 22 failed) · mac - · 5f32eca58136c30e8222a8cc8769a72d5e02da61
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx test/unit/session-fork.test.tsx` exit 0 (round 1, red before the change: 8 failed) · mac - · de972ed51958915ef7ef32addaec82389d599634
  - evidence: review pass · PR #2574 · - - · 601e53342ee119128dc09bc59808c2535844c2a3
- [ ] Нет listener-ов и state на наведение, один обработчик клика: test; высота строки с наведением и без одинакова (правила CSS).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx` exit 0 · mac - · 5f32eca58136c30e8222a8cc8769a72d5e02da61
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx` exit 0 (round 1) · mac - · de972ed51958915ef7ef32addaec82389d599634
  - evidence: review pass · PR #2574 · - - · 601e53342ee119128dc09bc59808c2535844c2a3
- [ ] Внешняя Session, Subagent, Codex, Product Session: нужный набор иконок — test-ы. Клавиатура: иконки достижимы Tab-ом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx test/unit/session-fork.test.tsx` exit 0 · mac - · 5f32eca58136c30e8222a8cc8769a72d5e02da61
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx test/unit/session-fork.test.tsx` exit 0 (round 1) · mac - · de972ed51958915ef7ef32addaec82389d599634
  - evidence: review pass · PR #2574 · - - · 601e53342ee119128dc09bc59808c2535844c2a3
- [ ] Feature page; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: ci-check pass · https://github.com/IDSAD-XL/worfy/actions/runs/47072777810/job/144142397621 · ci - · 601e53342ee119128dc09bc59808c2535844c2a3
- [x] (вручную) Сделай: в Stable worfy открой чат Orchestrator-а и проведи мышью по сообщениям → Должно быть: под сообщением появляются две
  иконки, текст не дёргается, Copy копирует, Fork открывает новую Session.
  - needs: mac
  - evidence: owner-check pass · 2026-12-28: Delegated by the owner 2026-12-09 (Q4: keep only what needs the owner); checked by an agent (worfy-guided-acceptance 01), not by the owner, on 17d054100: test/unit/transcript-actions.test.tsx:72,360 (two icons under the message), :328,368 (nothing moves), :127 (Copy); test/unit/session-fork.test.tsx:322 (Fork shows the new Session); vitest of the cited files EXIT=0 · mac dev · 17d05410052bbe5f0bfd700a0b338d8c65f0fafe

## Итог

Под prompt-ом и под ответом в Transcript — строка иконок: Copy и, где Session можно продолжить копией, Fork from here. Текстовой
кнопки больше нет. Строка высотой 20 px есть всегда; 8 px из них — прежний промежуток после сообщения, поэтому сообщение выше на
12 px. Показ — `opacity` по `:hover` и `:focus-within` строки, на `@media (hover: none)` — всегда. Обработчик клика один, на списке
(`data-message-action`); на строках нет ни listener-ов, ни state. Copy кладёт Markdown ответа, у prompt — его текст без строк о
вложениях, которые добавил worfy; 1,5 s стоит галочка, live region говорит «Copied». Fork идёт тем же путём, что раньше.

Выбор там, где ticket молчит:
- `ROW_ESTIMATE` 60 → 72 (те же 12 px). Остальное окно отрисовки меряет строки само.
- Галочка и «Copied» ставятся прямо в document (атрибут и текст), не через state: иначе React заново рисовал бы все строки на экране.
- Имя кнопки Copy не меняется, пока стоит галочка: «Copied» говорит live region, вне `role="log"`.
- У prompt-а без своего текста (одни вложения) Copy нет, место под иконки остаётся.
- Сообщение с комментариями к цитатам копируется целиком, с цитатами и комментариями: это слова человека, без них осталась бы
  одна общая часть.
- Строки `Attached files:` и `Attached images:` убираются только у prompt-а из истории Codex: она хранит их в тексте. У Claude
  Code их уже убрало чтение файла (`parse.ts`), поэтому такой абзац — слова человека и копируется. Какая это Session, говорят
  Transcript-у `SessionView.tsx` и `ExternalSessionPanel.tsx` (по строке в каждом; в «Где в коде» их нет): только они знают
  Vendor, в том числе у Orchestrator-а. Предел: что ушло с prompt-ом истории Codex, знает один main, поэтому набранный человеком
  последний абзац того же вида в истории Codex уйдёт; живой prompt без вложений в Session Codex — так же.
- Текст самого Claude Code (synthetic) — тоже сообщение: у него Copy. Строка slash-команды, очередь и чат Assistant-а — без иконок.
- Отказ буфера — в console, как у остальных Copy в чате; галочки тогда нет.
- Screen read-only (Linked machine) — только Copy.
- После нажатия мышью иконки видны, пока фокус в сообщении: так работает `:focus-within` из пункта 3.
- У Product Session блок ссылок на Mind map под сообщением опущен на те же 8 px, чтобы не лечь на иконку.
- `fork.ts` и `transcript-view.ts` правки не потребовали. Русская страница `sessions.md` — по общему правилу, не в этом PR.

Проверки (commit 5f32eca58):
- красный test сначала: `node scripts/vitest-electron.mjs test/unit/transcript-actions.test.tsx` — exit 1, 22 failed из 23; после
  правки вместе с `test/unit/session-fork.test.tsx` — exit 0, 51 passed. Test про `pointer-events` текстовой кнопки удалён вместе с ней.
- 92 файла unit- и contract-test-ов, которые называют модуль session (renderer), — exit 0, 2330 passed; 7 файлов, которые читают
  CSS (contrast и другие), — exit 0, 268 passed.
- `pnpm typecheck` — exit 0; `pnpm lint` (с `evidence-check --changed`) — exit 0. gate fast и весь `pnpm test` не запускались (слово
  брифа): полный набор — CI.
- 20 мутантов `Transcript.tsx`, `fold.ts`, `session.css` — красные; один («отметка после размонтирования») сначала был зелёным,
  test дополнен.

Круг 1 после review (commit de972ed51):
- Copy терял у Claude Code последний абзац человека вида `Attached images: …`: `copyText` резал текст второй раз. Red до правки:
  8 failed из 68; после — 69 passed. Test показал и другое: остановленная Session Codex worfy узнаётся по своей Node.
- Правила CSS проверяются точно: набор свойств `.w-tr__actions`, все правила строки и кнопки (ни `visibility`, ни `pointer-events`, ни
  `display: none`), оба правила замены иконки на галочку.
- Добавлены test-ы: клик доходит до document и не отменён; Copy не рисует список заново. Абзац Fork в `sessions.md` перенесён по строкам.
- 92 файла модуля session (renderer) — exit 0, 2348 passed; `pnpm typecheck`, `pnpm lint`, `check-feature-docs`, `story-check`,
  `evidence-check --changed` — exit 0.
- 25 мутантов (12 — copyText и Vendor, 6 — видимость, 4 — замена иконки, 3 — клик и отрисовка) — красные; один («поток Codex из
  terminal») сначала был зелёным, test дополнен.
- Не проверено: вид и высота в настоящем окне, бюджет 50 ms в нём; пункт «вручную» — за владельцем.
