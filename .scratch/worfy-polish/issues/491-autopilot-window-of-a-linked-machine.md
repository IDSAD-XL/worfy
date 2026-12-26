# 491 — Окно Linked machine: Autopilot берёт Run mode, Limits и меню Modes этого компьютера

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
Branch: worfy-polish/491
Blocked by: None — can start immediately
Source: scan окна Linked machine, 2026-12-26, `d6e58642a`, пункты 1, 3 и 4; каждый показан красным test-ом

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. **Start в чужом Run mode.** `src/renderer/autopilot/StartAutopilotModal.tsx:356`: пока факты той Machine не пришли или не прочитались, `defaultMode` — это режим из Settings этого компьютера, он помечен «(default)» и уходит в `autopilot.start`. Run на той Machine идёт в Fastest, хотя там стоит Budget-aware. В окне Linked machine режим, которого человек не выбирал, не посылается и «(default)» не пишется: решает та Machine. Проверить оба случая: факты ещё идут и факты не пришли; то же для окна часов (`windowFrom`, `windowTo`).
2. **Tooltip кнопки Autopilot.** `src/renderer/canvas/actions/AutopilotAction.tsx:687-702`: Mode, reserve, окно часов, «Used now» и рекомендация считаются по Settings и Limits этого компьютера. В окне Linked machine этих строк нет, если та Machine их не прислала; нового канала ради них не заводить.
3. **«change in Modes» в просьбе агента этого компьютера.** `StartAutopilotModal.tsx:399` и `openOrchestratorModes` в `src/renderer/autopilot/start-modal.ts:219`: окно показывает Linked machine, а просьба пришла с этой Machine; ссылка открывает Session view той Machine или, при разных id, отменяет просьбу и не открывает ничего. Для такой просьбы ссылки нет.
4. **«on this machine».** `src/renderer/shell/views.tsx:286` и `:294`, `src/renderer/shell/ProjectSettings.tsx:698` и `:931`: в окне Linked machine речь о той Machine. Если место в таком окне не видно, оставить и сказать это.

## Готово, когда

- [x] Test на каждый подтверждённый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/unit/autopilot-linked-machine.test.tsx test/unit/view-registry.test.tsx test/unit/project-settings-shell.test.tsx` exit 0 · mac - · bd10bdaf129c431999825c00408dab3c3f1b567a
- [x] В окне этой Machine ничего не меняется: прежние test-ы зелёные; страницы `docs/features/` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 73 test files of the touched modules and their callers, exit 0; `node scripts/check-feature-docs.mjs` exit 0 · mac - · bd10bdaf129c431999825c00408dab3c3f1b567a
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3505 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `src/renderer/autopilot/`, `src/renderer/canvas/actions/AutopilotAction.tsx`, `src/renderer/shell/`

## Итог

Все четыре пункта подтвердились. Против кода `aff3e52b1` красных test-ов 15, с исправлением все зелёные.

1. **Run mode** (`StartAutopilotModal.tsx`, `start-modal.ts`). Пока факты той Machine идут или не прочитались, ни один режим не выбран и не помечен «(default)», у Start window нет часов, а под режимами стоит «No mode chosen: the Linked machine starts in the default Run mode of its own Settings.». Start тогда уходит без `mode`, и та Machine берёт свой режим; так же «Run all accepted» и «Start anyway» в этом окне. Режим, который человек выбрал сам, посылается. Когда факты прочитаны, посылается режим той Machine, который окно показывает как «(default)».
2. **Tooltip кнопки** (`linkedHint` в `AutopilotAction.tsx`, `weekNow` в `src/shared/autopilot/forecast-lines.ts`). В окне Linked machine остаётся одна строка прогноза. Samples и неделю та Machine уже присылает в `autopilot.estimate`, поэтому «Used now» стоит по её числу. Mode, reserve, часы окна и рекомендация не присылаются, и этих строк нет.
3. **«change in Modes»**. У просьбы агента этой Machine в окне Linked machine ссылки нет; в окне этой Machine она прежняя.
4. **«on this machine»**. Tooltip и строка Command palette у Schedules и подсказка Team reviewer говорят «the Linked machine». Так же исправлена строка того же файла, которой в ticket-е нет: «not found on this machine» у оболочки Terminal. Подсказка «Own words» оставлена: она видна только у Project-а этой Machine.

### Что нашло review

1. Условие ссылки «change in Modes» держал не каждый test: добавлен test окна от кнопки в окне Linked machine, ссылка там есть и открывает Orchestrator той Machine.
2. `docs/features/run-planning.md` говорит, что до чтения фактов той Machine режим не помечен и не выбран.
3. «Start anyway» обещал Run «here»: и в окне запуска, и на Epic frame теперь «on the Linked machine». Подсказки Integrations (`IntegrationsSection.tsx`: вводная строка, пустой список, «Off here») называют Machine Project-а. Пять test-ов, красные без исправления.

### Цена

- Неделю та Machine присылает, когда кнопка появляется и когда меняется состояние Run. Через 30 минут число устаревает, и «Used now» исчезает до следующего ответа. Живых Limits той Machine в окне нет, канала ради них ticket не разрешает.
- `src/shared/autopilot/forecast-lines.ts` не назван в «Где в коде»: строку прогноза собирает он.
