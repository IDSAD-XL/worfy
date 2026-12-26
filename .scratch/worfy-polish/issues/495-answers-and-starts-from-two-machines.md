# 495 — Ответ человека и старт Autopilot-а с двух машин не теряются и не называют чужой Epic

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-two-machines.test.ts test/contract/asks-hub.test.ts test/unit/asks.test.ts test/unit/result-file-failed.test.tsx --repeats 9` exit 0 · mac - · a02229eb42f378c52f489f220c0e2d5b76ef801d
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/autopilot-two-machines.test.ts test/contract/asks-hub.test.ts test/unit/asks.test.ts test/unit/result-file-failed.test.tsx --repeats 9` exit 0 · mac - · 4e63533fdb2b4b09cde4d9dae028afec2e999304
  - evidence: review pass · PR #3509 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] Страницы `docs/features/` и `docs/guide/` говорят то же, что код; `node scripts/check-feature-docs.mjs` exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a02229eb42f378c52f489f220c0e2d5b76ef801d
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 4e63533fdb2b4b09cde4d9dae028afec2e999304
  - evidence: review pass · PR #3509 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3509 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `src/main/autopilot/run.ts`
- `src/shared/asks/asks.ts`, `src/main/asks/`
- `src/renderer/project-panel/ResultOverlay.tsx`, `src/renderer/project-panel/ResultPicture.tsx`
- `docs/adr/0119-*.md`

## Чего не делаем

Очередь нажатий между машинами, повтор файла больше 8 MB, preview в Evidence matrix чужой машины.

## Итог

Пункты 1–4 подтвердились красными test-ами на базе aff3e52b1; по одному commit-у на пункт. Для Continue пункты 1 и 3 не
воспроизводятся: код не тронут, доказано test-ами.

1. **«Checked, include» во время старта.** Доходит до нового Run-а: метки у него нет, Ticket идёт в его следующую Wave. Так
   же после перезапуска worfy, во время чтения journal-ов и когда запись в journal закончилась уже после старта. Старт
   другого Epic-а этот Ticket не берёт. Continue: Run держит метки сам, ответ в это время не терялся и раньше.
2. **Новый вопрос.** Запись в `asks.json` хранит вопрос или шаг (`asked`, необязательное); другой вопрос, шаг или
   их отсутствие снимает «Sent». Запись без поля ведёт себя как раньше. Digest Assistant-а читает то же правило.
   Amendment — в ADR-0119.
3. **Отказ второго старта.** Называет Epic, который стартует, и тогда, когда до него был остановлен Run другого Epic-а
   или идёт Resume. В `continueRun` неверного имени не бывает: туда приходит только второе продолжение того же Run-а.
4. **Файл Result-а не пришёл.** Плитка Linked machine и снимок поверх окна говорят причину: «The other Machine is not
   reachable», «File not found», «File over 8 MB», «File cannot be shown». Main спрашивают раз в 30 секунд, десять раз
   подряд, и ещё десять после возвращения в окно. Clip поверх окна — так же. Esc возвращает focus на плитку и после неудачи.

Что стоит знать:

- Вне списка файлов: `src/renderer/project-panel/result-files.ts` (общее правило плитки и окна) и `ClipOverlay`,
  который из `src/renderer/canvas/nodes/EvidencePreview.tsx` ушёл в `ResultOverlay.tsx`: снимок, clip и причина — одно окно.
- Пробел: строка «Checked, include» легла в journal после первой Wave нового Run-а, и его остановили (хватает Force stop)
  раньше следующей Wave — Ticket остаётся claimed без метки.
- Папки `docs/guide/` на базе нет: проверены только страницы `docs/features/`.
- 20 mutant-ов до review и 6 после него, все красные. Скриншотов нет: Electron запускать нельзя. Новый стиль один — белый текст причины на тёмном
  фоне поверх окна.
- Gate fast, e2e и две настоящие машины не запускались.
