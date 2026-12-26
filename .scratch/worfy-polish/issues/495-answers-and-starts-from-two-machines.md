# 495 — Ответ человека и старт Autopilot-а с двух машин не теряются и не называют чужой Epic

Type: task
Status: claimed 2026-12-26T14:33Z
Branch: worfy-polish/495
Blocked by: None — can start immediately
Source: чтение main aff3e52b1, 2026-12-26: Evidence и вопросы на Linked machine, нажатия с двух машин. Каждый пункт показан красным test-ом

## Что происходит и что делаем

1. **«Checked, include» во время старта теряется.** `start()` (`src/main/autopilot/run.ts`) копирует метки Unknown side effects до того, как открыт Orchestrator, а в `runs` кладёт новый Run после. `includeChecked` в это время снимает метку с прежнего Run-а; новый Run показывает её снова, отказа нет. Делаем: ответ, данный во время старта, доходит до нового Run-а, или человек сразу читает отказ со словами. Метка не снимается только на вид. То же проверить для Continue.
2. **Новый вопрос Ticket-а показан как «Sent».** `answerSent` (`src/shared/asks/asks.ts`) сравнивает `Status:`, его время и `Blocked reason:`. Вопрос, заданный без причины блокировки, меняет только `Question:`: строка до 24 часов говорит «Sent», не входит в «N need you», поля ответа нет. Делаем: запись об ответе хранит и вопрос (или шаг), другой вопрос снимает «Sent». Поле необязательное: старая запись читается и ведёт себя как раньше. ADR-0119 получает Amendment об этом одном правиле.
3. **Отказ второго старта называет не тот Epic.** `alreadyRunning(live?.epic ?? epic)` не смотрит в `starting`: человек, который запускает `billing`, пока открывается `demo`, читает «already running (Epic billing)». Делаем: назван тот Epic, который стартует, в `start` и в `continueRun`.
4. **Results Linked machine: снимок не пришёл, причины нет.** Снимок, открытый поверх окна (`ResultOverlay.tsx`), не говорит, почему его нет; плитка (`ResultPicture.tsx`) после одной неудачи пишет «Preview on the other Machine», пока её не нарисуют заново. Делаем так же, как Evidence matrix (ticket 485): причина словами и новый запрос файла. Плитка без повтора навсегда не остаётся, но и не спрашивает без конца.

## Готово, когда

- [ ] Test-ы на пункты 1–4 красные на коде до правки, зелёные после; для пункта 2 есть test со старой записью без нового поля.
- [ ] Страницы `docs/features/` и `docs/guide/` говорят то же, что код; `node scripts/check-feature-docs.mjs` exit 0.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/autopilot/run.ts`
- `src/shared/asks/asks.ts`, `src/main/asks/`
- `src/renderer/project-panel/ResultOverlay.tsx`, `src/renderer/project-panel/ResultPicture.tsx`
- `docs/adr/0119-*.md`

## Чего не делаем

Очередь нажатий между машинами, повтор файла больше 8 MB, preview в Evidence matrix чужой машины.
