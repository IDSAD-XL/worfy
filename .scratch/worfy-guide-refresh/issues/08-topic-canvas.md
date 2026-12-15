# 08 — Topic Canvas: двойной клик по рамке, строка агента, Returns, Archive одной Node

Type: task
Status: done 2026-12-15T19:41Z
PR: #3107
Blocked by: —
Source: [spec.md](../spec.md), раздел «Аудит», секция `canvas` (Topic `canvas`); находки `canvas-*` в [map.md](../map.md)

Кто: агент. Глубина review — `medium`.

## Что происходит

Topic `canvas` (`src/renderer/guide/topics/canvas/`) сверен с `canvas.md`, `epic-frames.md` и `focus-mode.md` на
`e3c54550`. С тех пор у них 6, 11 и 3 commit-а. Прямо неверного в Topic-е нет. Topic-и `map-of-worfy` и `skeleton`
этот Ticket не трогает: их sha догоняют Ticket-ы 25 и 23 (spec, «Отступления от плана»).

**Чего в Topic-е нет (high).**

- `canvas-H1`. Двойной клик по рамке Epic-а (шапка, колонки, пустое место, но не кнопки) открывает Epic overview на всю
  основную область; Esc или Back возвращает. То же с Done shelf. Двойной клик по пустому Canvas по-прежнему создаёт
  Note (`epic-frames.md:27-31`).

**Чего нет (med).**

- `canvas-M1`. Строка статуса агента на карточке Ticket-а: `Running pnpm test · 12 s`, `+1` при двух агентах
  (`epic-frames.md:35-38`).
- `canvas-M2`. Действие Returns в шапке рамки: popover `Returns · <epic>` считает возвраты Ticket-ов на более ранний
  Stage парами «from → to» (`epic-frames.md:43-47`).
- `canvas-M3`. Archive на Session Node архивирует её сразу, одним шагом ⌘Z. Node Product Session сама не архивируется
  никогда (`canvas.md:142-145`). Сейчас в limits только «archived after 24 h».

## Что делаем

1. **Простой уровень.** Шаг 2 — двойной клик по рамке и Epic overview; строка агента на карточке.
2. **Under the hood.** Returns; Archive одной Node и исключение Product Session — в limits рядом с 24 h.
3. **Scene** — подпись строки агента на Ticket-е по желанию. `test/unit/guide-canvas.test.tsx` проверяет плашку
   «Ready wave · N» над колонкой Level 1 и отсутствие связи от Ticket-а к Done shelf: это остаётся.
4. **`topic.json`.** Источники `canvas.md`, `epic-frames.md`, `focus-mode.md` — sha базы PR-а.

## Готово, когда

- [ ] Topic не говорит ничего, чему противоречат его страницы: reviewer сверил утверждение за утверждением, подпись за подписью.
- [ ] Каждая находка `high` и `med` этого Ticket-а в [map.md](../map.md) покрыта, или «Итог» говорит, почему нет.
  - evidence: commit pass · worfy-guide-refresh/08: Topic Canvas — Epic overview on double click, agent line, Returns, Archive of one Node · - - · cf642b0fa2e57af9f755e7c56f8e8605f5134127
- [ ] `topic.json` называет три страницы с sha базы PR-а; `node scripts/guide-lag.mjs` не называет `canvas`.
  - evidence: test-run pass · `node scripts/guide-lag.mjs` exit 0, no canvas line · mac - · cf642b0fa2e57af9f755e7c56f8e8605f5134127
- [ ] EN и RU в одном PR, каждая строка в обоих языках.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide-content.test.tsx` exit 0 · mac - · cf642b0fa2e57af9f755e7c56f8e8605f5134127
- [ ] Guide unit test-ы, `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/guide*.test.ts*` (10 files), `pnpm lint`, `pnpm typecheck` exit 0 · mac - · cf642b0fa2e57af9f755e7c56f8e8605f5134127
- [ ] (вручную) Снимки Topic-а Canvas: обе темы, оба языка, reduced motion, Under the hood развёрнут. Как проверить: окно приложения, Help ▸ worfy Guide ▸ Canvas.

## Тесты

Новых нет, если у схемы не появилось своего поведения (spec, решение 6). Каждый файл — `node scripts/vitest-electron.mjs <file>`:
`test/unit/guide-content.test.tsx`, `test/unit/guide.test.tsx`, `test/unit/guide-window.test.tsx`,
`test/unit/guide-scene.test.tsx`, `test/unit/guide-scene-model.test.tsx`, `test/unit/guide-scene-colours.test.tsx`,
`test/unit/guide-map.test.tsx`, `test/unit/guide-lag.test.ts`, `test/unit/guide-autopilot.test.tsx`,
`test/unit/guide-canvas.test.tsx`.

## Где в коде

- `src/renderer/guide/topics/canvas/`

## Итог

Topic `canvas` (`src/renderer/guide/topics/canvas/`) сверен с `canvas.md`, `epic-frames.md` и `focus-mode.md` на базе
PR-а `541566f1`: `topic.json` называет эту sha у всех трёх страниц, `node scripts/guide-lag.mjs` (exit 0) строки
`canvas` больше не печатает. Изменены `en.json`, `ru.json`, `spec.ts`, `topic.json`; `Scene.tsx`, `Flow.tsx` и общие
файлы не тронуты.

Схема: новый блок Epic overview (группа `workflow`, ведёт в Topic `workflow`) стоит в слое над Canvas, рядом с focus
mode; подпись области «A LAYER OVER IT» поднята над обоими блоками. Связь «double-click» идёт от вкладки рамки Epic-а,
а не от Ticket-а (двойной клик по Ticket-у открывает focus mode), и проходит над Session, не пересекая блоков.
Проигрыватель — четыре шага: Canvas; рамка, Ready wave, строка агента и Done shelf; двойной клик и Epic overview;
focus mode. Test `guide-canvas.test.tsx` (плашка Ready wave над Level 1, нет связи к Done shelf) зелёный без правок.
Строку агента на схеме не рисовал (Ticket разрешает): Ticket 01 на схеме «ready now», а Ticket с работающим агентом
уже не ждёт начала работы, и подпись спорила бы с плашкой Ready wave.

| Утверждение Topic-а | Источник |
| --- | --- |
| Пока агент работает над Ticket-ом, карточка показывает его строку, `Running pnpm test · 12 s` | `epic-frames.md:34-36` |
| Строку даёт Session или Subagent, привязанный Binding-ом, в любом режиме (Autopilot, Wave вручную, Ship ticket, привязка вручную) | `epic-frames.md:36-37` |
| Два агента — строка того, чей шаг начат позже, и `+1` | `epic-frames.md:37-38`; `src/renderer/canvas/ticket-agent-line.ts:10` |
| Карточка со строкой выше на 20, рамка раскладывает карточки заново только при появлении или исчезновении строки | `epic-frames.md:39-40` |
| Двойной клик по рамке, кроме её кнопок и Ticket-ов, открывает Epic overview на всю основную область; Esc или Back возвращает | `epic-frames.md:27-30`; `epic-overview.md` (таблица «How it opens»); `src/renderer/canvas/nodes/EpicFrameNode.tsx:89-95` |
| Epic overview показывает spec, Ticket-ы, материалы и работу Epic-а | `epic-frames.md:29-30` |
| Returns в шапке открывает popover `Returns · <epic>`: возвраты на более ранний Stage по парам from → to, самые частые первыми, с причинами и Ticket-ами | `epic-frames.md:43-46` |
| Пути читаются только при открытии popover-а, через `gh` — те, которых ещё нет; не опрашивается, модель не вызывается, ничего не пишется; красный CI — не возврат | `epic-frames.md:50-56` |
| Archive на Session Node — только этот Node, сразу, один шаг ⌘Z; неактивна, пока Session работает | `canvas.md:142-144` |
| Node Product Session сам в архив не уходит, только по своей Archive | `canvas.md:144-146`; `src/main/layout/archive.ts:159` |
| Session — разговор с агентом (было «Claude Code») | `sessions.md:3` (Claude Code или Codex) |

Остальное в Topic-е не менялось и на базе PR-а верно: Note по двойному клику на пустой плоскости (`epic-frames.md:31-32`,
таблица жестов `canvas.md`), zoom 0.2–2.5, Trash 3 дня, архив через 24 ч и час после готового Ticket-а
(`canvas.md:129-135`).

Находки: `canvas-H1` (двойной клик и Epic overview) — простой уровень, шаг 3 и блок схемы; `canvas-M1` (строка агента)
— простой уровень, шаг 2, Under the hood и limits; `canvas-M2` (Returns) — Under the hood; `canvas-M3` (Archive одной
Node, Product Session) — limits рядом с правилом 24 h. Low-находки `canvas-L1`–`L3` не взяты: они необязательные.
Ключи поиска палитры («returns», «epic overview») не добавлены: `src/shared/guide/registry.ts` — общий файл, не в
«Где в коде».

Снимки (пункт «вручную») не снимал: по решению 2 Epic-а это общая приёмка владельцем.

Tokens автора: точного счёта нет.
