# 77 — Кнопки Health check показывают, что проверка идёт

Type: task
Status: done 2026-11-29T05:28Z
PR: #1739
Blocked by: —
Source: решение владельца 2026-11-09 (отзыв тестера): после клика по кнопке в Health check не видно, идёт проверка
или всё зависло. Строки перечитаны по main `964061f9a`.

## Что происходит

Health check — один компонент `FirstRunChecks` (`src/renderer/shell/FirstRunChecks.tsx`) в двух местах: диалог First run
(`src/renderer/shell/FirstRun.tsx`) и Settings → Health (`src/renderer/settings/HealthSection.tsx:26`). Main — `src/main/first-run/checks.ts` (строки) и `src/main/first-run/actions.ts` (действия строк).

Кнопки и что они запускают:

| Кнопка | Где | Что запускает | Сколько идёт |
|---|---|---|---|
| Check again | `FirstRunChecks.tsx:472` | `firstRun.checks` → все строки разом (`checks.ts:815`, `Promise.all`): `--version` git/gh/node/jq/qmd, `claude plugin list --json`, `gh auth status`, вход Claude Code | по самой медленной строке: обычно секунды; инструмент — до 15 s (`TOOL_TIMEOUT_MS`, `checks.ts:160`), вход Claude Code — до 60 s (`ACCOUNT_TIMEOUT_MS`, :162) |
| Set up… (limits) | `checks.ts:496` | confirm, затем запись `statusLine` в settings.json | меньше секунды |
| Sign in… (gh) | `checks.ts:511` | confirm, затем Terminal Node с `gh auth login` | секунда; дальше пользователь отвечает gh сам |
| Show log | `checks.ts:551` | `update.showLog`, открывает build.log | мгновенно |
| Install… / Update (Harness) | `checks.ts:569`, :614 | confirm, затем `installHarness`: копия из сборки и команды зависимостей | секунды, с зависимостями — минуты |
| Move… | `checks.ts:675` | форма переноса в renderer (`FirstRunChecks.tsx`), без запуска | мгновенно |
| Install… (qmd) | `checks.ts:700`, :701 | confirm, затем `npm install -g` | десятки секунд — минуты, предел 10 min (`NPM_TIMEOUT_MS`, `src/main/harness/qmd.ts:243`) |
| Download… (модели qmd) | `checks.ts:704` | confirm, затем `qmd pull`, сотни MB | минуты, предел 2 h (`PULL_TIMEOUT_MS`, `qmd.ts:244`) |
| Skip… (модели qmd) | `checks.ts:714` | confirm, затем файл ответа | меньше секунды |
| Set up… (коллекции qmd) | `checks.ts:733` | confirm, затем `qmd-collections` по Project-ам, может клонировать main из origin | минуты, предел 30 min (`COLLECTIONS_TIMEOUT_MS`, `qmd.ts:245`) |
| копирование команды | `FirstRunChecks.tsx:78` (`CopyButton`) | буфер обмена | мгновенно |

Что видно сейчас. «Check again»: сводка пишет «Checking…» (`FirstRunChecks.tsx:427`), строки при этом не меняются.
Действие строки: chip строки — «Running…» (`CHIP_LABEL`, :34; `running` — :110, :177, :402). Все кнопки получают
только `aria-disabled` (`locked`, :428; :121, :472): выглядят так же, текст тот же, spinner-а нет, а клик молча
игнорируется (`if (!locked)`, :124). Для `qmd pull` на несколько минут это одна надпись «Running…» без хода.

## Что делаем

- Нажатая кнопка: `disabled` (не только `aria-disabled`), текст хода вместо подписи и spinner перед ним. «Check again» →
  «Checking…»; действие → «<глагол>ing…»: «Installing…», «Downloading…», «Setting up…», «Signing in…». Остальные
  кнопки — `disabled` с причиной в tooltip «Another check is running».
- Образец в приложении: `src/renderer/machines/ChangeAddressDialog.tsx:162–163` (`disabled={saving || …}`,
  `{saving ? 'Checking…' : 'Save'}`) и `src/renderer/projects/ConnectProject.tsx:764–766` (`Connecting…`). Spinner —
  тот, что уже есть в `src/renderer/session/Transcript.tsx` (вынести в общий компонент, если он там локальный).
- Строки при «Check again»: каждая строка показывает chip «Checking…», пока её проверка не вернулась. Сейчас main
  отдаёт все строки одним ответом (`Promise.all`, `checks.ts:815`); строки-по-готовности — только если это не
  требует нового канала IPC; иначе все строки «Checking…» до ответа.
- Долгие действия (`npm install -g`, `qmd pull`, `qmd-collections`, Harness с зависимостями): строка под кнопкой
  называет шаг и прошедшее время — «Downloading models… 1:20». Если main уже получает строки вывода процесса, показать
  последнюю; если нет — только шаг и время, без нового потока вывода.
- Отказ или timeout: кнопка возвращает подпись, причина — в строке, как сейчас.

## Готово, когда

- [ ] Клик «Check again»: кнопка `disabled`, текст «Checking…», spinner; chip-ы строк «Checking…»; после ответа —
  прежний вид.
  - evidence: test-run pass · `pnpm test test/unit/settings-health.test.tsx` exit 0 · mac - · cd7f42c2f51e550da85edf8ad990014368e18e0b
- [ ] Клик по действию строки: эта кнопка «…ing…» со spinner-ом, остальные `disabled` с tooltip-ом; chip строки
  «Running…».
  - evidence: test-run pass · `pnpm test:e2e test/e2e/settings-health.spec.ts test/e2e/first-run.spec.ts test/e2e/getting-started-highlight.spec.ts` exit 0 · mac - · cd7f42c2f51e550da85edf8ad990014368e18e0b
- [ ] Долгое действие показывает шаг и прошедшее время.
  - evidence: test-run pass · `pnpm test test/unit/settings-health.test.tsx` exit 0 · mac - · cd7f42c2f51e550da85edf8ad990014368e18e0b
- [ ] Строка «Health» в `docs/features/app-shell.md:278` (и перевод в `docs/features/ru/`) говорит, что нажатая
  кнопка показывает ход проверки.

Шаги приёмки владельца — из `.scratch/owner-acceptance-guides.md` (перенесены 2026-11-24, `worfy-acceptance` 08): подготовка Orchestrator-а — пункты без метки, шаги владельца — пункты с меткой, по одному на шаг.

- [ ] Orchestrator: через CDP сверит то же в окне First run (один компонент).
- [ ] Orchestrator: отложит файл ответа о моделях qmd (`~/.claude/worfy-harness/qmd-models`), чтобы у строки qmd models
  появилась кнопка «Download…», и нажмёт «Check again».
- [x] (вручную) Сделай: открой Settings → Health (кнопка с сердцем на rail над Machines или Command palette → «Health
  check») и сразу нажми «Check again» → Должно быть: на кнопке крутится spinner и «Checking…»; chip сводки слева —
  «Checking…» в Stable `5d1efe69`, а после обновления Stable с `worfy-polish` 134 его во время проверки нет (это
  верно); chip каждой строки — «Checking…»; остальные кнопки приглушены, tooltip «Another check is running». Через
  секунды (вход Claude Code — до минуты) всё как было.
  - needs: mac
  - evidence: screenshot pass · `../evidence/acc1124-77-7-1.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: screenshot pass · `../evidence/acc1124-77-7-2.jpg` · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763 · scrub: 2026-11-24
  - evidence: owner-check pass · 2026-11-24: Delegated by the owner 2026-11-24 («Проведи приемку всего что можешь сам»); checked by the Orchestrator on a dev build of 2e96e91ac: Same run: during check button "Checking…" with spinner, all 15 row chips "Checking…", other buttons disabled with title "Another check is running", no summary chip (post-134 behaviour). Afterwards results and buttons returned. · mac dev · 2e96e91ac62a3c679526aaa613a069ed60803763
- [ ] (вручную) Сделай: у строки qmd models нажми «Download…» и посмотри на окно, пока открыт вопрос «Download the qmd
  models (<размер>)?» → Должно быть: на кнопке spinner и «Downloading…», chip строки «Running…», под строкой
  «Downloading models… 0:05», секунды идут; остальные кнопки приглушены.
  - needs: mac stable
- [ ] (вручную) Сделай: нажми «Confirm» (модели уже в кэше qmd — недолго; если нет, сотни MB) → Должно быть: время под
  строкой идёт до конца; потом кнопка ушла, строка `ok`. Отказ показывает причину в строке, кнопка возвращает подпись.
  - needs: mac stable
- [ ] Orchestrator: после шага с «Confirm» сверит, что файл ответа о моделях qmd на месте.
- [x] (вручную) Сделай: подтверди решение без владельца — Ticket 77 («Итог», «Отступления от тикета»): «Кнопки
  выключены через `aria-disabled` … а не атрибутом `disabled`». Выключенная кнопка приглушена и молча игнорирует
  щелчок; так фокус клавиатуры не теряется → Должно быть: Pass — «подтверждаю», Fail — «в Ticket».
  - needs: mac
  - evidence: owner-check pass · 2026-11-26: все да (decisions list 2026-11-25, item 16) · mac stable · eba77845a211c80d99160cc69be975917d3d29f9

## Тесты

- unit (jsdom): `test/unit/settings-health.test.tsx` или новый рядом — busy state «Check again» и действия строки при
  `invoke`, который не отвечает, пока test не отпустит; после ответа — прежние подписи.
- e2e есть для этого экрана: `test/e2e/settings-health.spec.ts`, `test/e2e/first-run.spec.ts`
  (`test/e2e/first-run-sandbox.ts`). Прогнать оба; новый шаг e2e — только если busy state там проверяется без
  ожидания по часам.

## Где в коде

- `src/renderer/shell/FirstRunChecks.tsx:34` — `CHIP_LABEL`; :78 — `CopyButton`; :102–130 — `CheckRow` и кнопки
  действий (:117, `aria-disabled` :121, :124); :177 — `useAction`; :398–407 — запуск действия; :427 — сводка
  «Checking…»; :428 — `locked`; :472 — «Check again».
- `src/renderer/shell/first-run-store.ts:19`, :33 — флаг `checking`.
- `src/renderer/settings/HealthSection.tsx:26`, `src/renderer/shell/FirstRun.tsx` — только читаются.
- `src/main/first-run/checks.ts:160`, :162 — пределы; :496–733 — действия строк; :815 — `Promise.all`.
- `src/main/first-run/actions.ts:152` — `perform`; `src/main/harness/qmd.ts:243–245` — пределы qmd (только читаются,
  если не нужен шаг хода из main).
- `src/renderer/machines/ChangeAddressDialog.tsx:162–163`, `src/renderer/projects/ConnectProject.tsx:764–766` — образец.
- `test/unit/settings-health.test.tsx`, `test/e2e/settings-health.spec.ts`, `test/e2e/first-run.spec.ts`.

## Вне скоупа

- Новые проверки и новые действия Health check.
- Прогресс в процентах для `qmd pull`: только шаг и время.

## Итог

Нажатая кнопка Health check (First run и Settings → Health, один компонент `src/renderer/shell/FirstRunChecks.tsx`)
показывает ход: spinner (класс `.w-update-spinner` из `src/renderer/shell/shell.css`, при reduced motion стоит) и свой
текст вместо подписи — «Checking…», «Installing…», «Updating…» (Harness с подписью Update), «Downloading…»,
«Setting up…», «Signing in…», «Skipping…», «Opening…» (Show log), «Moving…» (Move…, пока открыта форма переноса),
«Copying…» (Copy, пока буфер обмена не принял). Строка действия — chip «Running…»; при «Check again» chip каждой
строки — «Checking…». Остальные кнопки выключены, tooltip «Another check is running». Долгие действия (Harness,
`npm install -g` qmd, `qmd pull`, `qmd-collections`) пишут под строкой шаг и прошедшее время: «Downloading models… 1:20»
(`elapsedText` и `useTicking` из `src/renderer/update/store.ts`). main строк вывода процесса не шлёт, поэтому — только
шаг и время, новый канал IPC не заводился; main не менялся. Ход показывает только строка, где нажали: у Harness и его
зависимостей одно действие `harness-install`.

Отступления от тикета:

- Кнопки выключены через `aria-disabled` (вид F-SPEC «First run»: приглушённая, без заливки; клик игнорируется), а не
  атрибутом `disabled`. `disabled` сбрасывает фокус на страницу: нажатая с клавиатуры кнопка теряет фокус, а после
  закрытия формы переноса фокус не возвращается на «Move…» (пока идёт новая проверка, «Move…» выключена) — это ловили
  три существующих test-а формы переноса.
- Spinner — уже готовый `.w-update-spinner` из `shell.css`, а не вынесенный `Spinner` из `src/renderer/session/Transcript.tsx`:
  не трогать файлы Product Session, которые правят параллельно.
- Перевод `docs/features/ru/` не правился: в PR с поведением правится только английская страница (ADR-0088).
- Chip строки стал шире (64 → 72 px, отступ подсказки 72 → 80 px), чтобы влезало «Checking…».

Test-ы: `test/unit/settings-health.test.tsx`, блок «a pressed button shows the work under way» — «Check again», каждое
действие main (8 случаев), время долгого действия на fake timers, Show log, Move…, Copy; e2e
`test/e2e/settings-health.spec.ts` — шаг с Install, пока диалог main ждёт ответа test-а (без ожидания по часам), и снимок
обеих тем `test-results/e2e/snapshots/settings-health-running/` (в репозиторий не кладётся).

- Пункт 4 «Готово, когда» — pending evidence, PR #1739 merged: исполнительский пункт без строки Evidence, взгляда владельца не требует (worfy-dev-speed 08, 2026-11-29).
