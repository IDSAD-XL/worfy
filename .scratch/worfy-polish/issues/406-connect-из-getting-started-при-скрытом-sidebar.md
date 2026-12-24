# 406 — «Connect…» из Getting started работает и при скрытом Sidebar

Type: task
Status: done 2026-12-24T23:29Z
PR: #3415
Branch: worfy-polish/406
Blocked by: 402
Source: review 402 (2026-12-24), вне diff-а; прочитано в коде

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Кнопка ничего не делает.** «Connect…» в Getting started и на его последнем экране зовёт `requestAddProject()` (`src/renderer/getting-started/GettingStartedPanel.tsx`, около 595; `DoneScreen.tsx:82`). Запрос слушает только раздел Projects. Sidebar скрыт — раздела нет, запрос никто не слышит, `false` в ответе никто не читает. Человек нажимает первую кнопку в worfy, и ничего не происходит.
2. **Старая ошибка остаётся.** В Project settings при открытом «Edit profile…» текст прошлой ошибки стоит и после удачного Save: человек думает, что сохранить не вышло.

## Что делаем

- **1.** Add project открывается из Getting started при любом состоянии Sidebar. Образец — «Link a machine…», который 402 отдал shell-у. Если Add project при скрытом Sidebar показать нельзя, запрос открывает Sidebar и потом Add project. Найди и другие места, которые зовут `requestAddProject`.
- **2.** Удачный Save убирает текст прошлой ошибки.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-windows.test.tsx test/unit/project-settings-masking.test.tsx test/unit/getting-started-panel.test.tsx --repeats 9` exit 0; без исправления 6 красных · mac - · bf397851a859c915faa5ef0143a79e929d19851e
- [x] Прежние test-ы Projects, Getting started и shell зелёные, mutant-ы красные. Страницы docs/features говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` на 140 соседних файлах exit 0; 9 mutant-ов из 9 красные · mac - · bf397851a859c915faa5ef0143a79e929d19851e
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3410 · - - · a313efc1c7dc413e8049f4417165126ff1740670

## Где в коде

- `src/renderer/projects/add-project.ts`
- `src/renderer/shell/`
- `src/renderer/getting-started/`
- Добавлено Implementer-ом: `docs/features/projects.md`, `onboarding.md` — свои абзацы; test-ы `test/unit/project-windows.test.tsx`,
  `project-settings-masking.test.tsx`, `getting-started-panel.test.tsx`

## Итог

Оба пункта подтвердились: шесть новых test-ов красные без исправления.

1. **«Connect…»** и «Connect your own project» последнего экрана открывают Add project и при скрытом Sidebar. Запрос слушают окна секции Projects
   (`ProjectWindows`), которые рисует shell, а не сама секция. Sidebar остаётся скрытым: показать Add project можно и без него. С Linked machine
   сначала спрашивается Machine, папка, которая не подошла, называется toast-ом, Esc возвращает focus на нажатую кнопку.
2. **Удачный Save** в Project settings убирает текст прошлой ошибки. Если настройки записаны, а свой список слов отказан, стоит причина списка.

Что стоит знать:

- `requestAddProject` зовут только эти две кнопки, других мест нет.
- Прежний test «the Projects section answers the request…» теперь рисует и `ProjectWindows`: запрос слушают они.
- Сообщение о добавленном Project при скрытом Sidebar по-прежнему ждёт его возврата, как решено в 402.
- Девять mutant-ов, все красные. Вид не менялся, screenshots не нужны. e2e с «Connect…» прочитаны, менять нечего; локально не запускались.
