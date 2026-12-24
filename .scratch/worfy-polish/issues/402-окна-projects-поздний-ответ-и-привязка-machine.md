# 402 — Поздний ответ не меняет открытое окно Add project, а «Link a machine…» не теряет набранное

Type: task
Status: done 2026-12-24T22:05Z
PR: #3408
Branch: worfy-polish/402
Blocked by: 400
Source: review 400 (2026-12-24): остатки доработки и находки вне diff-а; пункты 1, 3, 4, 5 воспроизведены probe-ами reviewer-а

Кто: агент. Глубина review — `medium`.

## Что происходит

1. **Ответы попадают не в тот репозиторий.** Человек выбрал папку на медленной Linked machine, закрыл шаг и начал Add project для другой папки. Поздний ответ первой (`inspect` в
   `src/renderer/shell/sidebar/ProjectsSection.tsx`) меняет папку у открытого окна, а введённые ответы и черновик остаются от второй. Connect запишет их в чужой репозиторий.
2. **«Link a machine…» теряет адрес и код.** Окно рисует секция Machines внутри Sidebar, поэтому ⌘B убирает его вместе с набранным. То же, что 400 исправил для окон Project-ов.
3. Человек изменил свои слова Masking, нажал Save и сразу открыл «Edit profile…». Всё записано, но Project settings считает слова несохранёнными и спрашивает (`ProjectSettings.tsx`, `loadedWords` не обновлён).
4. Sidebar скрыт, выбранная папка не подошла: окно закрылось, причины на экране нет, она ждёт возврата Sidebar.
5. Нажат Build у team reviewer-а, потом открыта вкладка Integrations: строки о начатой Session нет ни там, ни после возврата на General.
6. **Add project закрывается без вопроса, хотя есть что терять:** нетронутый черновик, который написала Session (её работа пропадает от одного нажатия), и переходы «Choose another folder…» и «First-run checks…» при
   набранных правках.

## Что делаем

- **1.** Ответ устаревшего шага отбрасывается: у каждого Add project свой номер, поздний ответ другого номера окно не открывает и не меняет. Новая папка всегда даёт форму с начала.
- **2.** Окно рисует shell, как `ProjectWindows` тикета 400. Если его зовёт и First run, место одно.
- **3.** Записанные слова становятся загруженными.
- **4.** При скрытом Sidebar причина показывается toast-ом.
- **5.** Строка о Session хранится в окне и видна после возврата на General; на другой вкладке о ней говорит toast.
- **6.** Тот же вопрос 400 (`useDiscardQuestion`). Для черновика Session слова вопроса называют черновик, а не правки.

## Готово, когда

- [x] Test-ы на шесть пунктов, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-windows.test.tsx test/unit/add-project-machine.test.tsx test/unit/connect-project.test.tsx test/unit/project-settings-masking.test.tsx test/unit/project-settings-shell.test.tsx test/unit/settings-health.test.tsx --repeats 9` exit 0; без исправления 30 красных · mac - · 0f0de13b112b8b6ae2f5e726eb2ed7045c1ef311
- [x] Прежние test-ы этих окон зелёные, mutant-ы красные; e2e, которые закрывают Add project или «Link a machine…», прочитаны и поправлены. `docs/features/projects.md` и `link.md` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` на 453 соседних файлах exit 0; 44 mutant-а из 45 красные · mac - · 0f0de13b112b8b6ae2f5e726eb2ed7045c1ef311
  - evidence: gate pass · `gate fast` exit 0 · mac - · 0f0de13b112b8b6ae2f5e726eb2ed7045c1ef311
- [x] Screenshot нового вопроса и toast-а проверен Orchestrator-ом (светлая и тёмная тема).
  - evidence: screenshot pass · the question before the draft is lost and the toast of a refused folder, light and dark, looked at by the Orchestrator; owner accepted an agent check (owner decision 2026-11-11 Q3) · mac dev · e1733676bd7daf2430c6e038ed825410b5e07739
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3404 · - - · 90d9433a912ffdc84c58ad0f83fc24d2e3e7deb8

## Где в коде

- `src/renderer/shell/sidebar/ProjectsSection.tsx`
- `src/renderer/shell/sidebar/MachinesSection.tsx`
- `src/renderer/shell/ProjectSettings.tsx`
- `src/renderer/projects/ConnectProject.tsx`
- `src/renderer/machines/LinkMachineDialog.tsx`
- Добавлено Implementer-ом, всё в папках этого ticket-а: `src/renderer/machines/MachineDialogs.tsx`, `machine-dialogs.ts`, `src/renderer/shell/AppShell.tsx`,
  `FirstRunChecks.tsx`, `sidebar-visibility.ts`, `src/renderer/projects/DiscardQuestion.tsx`, `useDiscardQuestion.ts`. `LinkMachineDialog.tsx` менять не пришлось
- `docs/features/projects.md`, `link.md`, `human-review.md` — свои абзацы
- Test-ы в `test/unit/`: `project-windows`, `add-project-machine`, `connect-project`, `project-settings-masking`, `project-settings-shell`, `settings-health`

## Итог

Все шесть пунктов подтвердились: без исправления новые test-ы красные (30 штук).

1. **Поздний ответ.** Закрытие, новый Add project и выбор Machine берут новый номер; ответ с прежним номером окно не открывает, не меняет и ничего не сообщает.
   Project, который main всё же добавил, появляется в списке. Другая папка всегда начинает форму с первого шага.
2. **«Link a machine…»** рисует shell, в том же месте, что «Remove» и «Change address…» привязанной Machine. ⌘B оставляет окно с набранным. Его же открывают First run и
   Settings → Health. Focus возвращается на кнопку, а если её уже нет — на окно под ним или на «Show sidebar».
3. **Слова Masking** после принятого Save больше не считаются правкой; отказанные — считаются.
4. **Папка не подошла, а секции Projects не видно** (Sidebar скрыт или в нём другая секция): причину говорит toast. Следующий Add project его убирает.
5. **Team reviewer.** Если к ответу открыта вкладка Integrations, окно остаётся, toast говорит, что Session началась или почему нет, и та же строка стоит на General.
   Раньше окно без правок закрывалось и с Integrations.
6. **Add project.** Над нетронутым черновиком вопрос «Close without connecting? The draft Claude wrote will be lost.» с «Keep draft» и «Discard draft». «Choose another
   folder…» и «First-run checks…» спрашивают так же и после «Discard» ведут туда, куда нажали.

Что стоит знать:

- Черновик, который Session ещё пишет, по Esc закрывается сразу, если ответы не меняли: ticket говорит о написанном.
- Прочие сообщения секции («Project добавлен») при скрытом Sidebar по-прежнему ждут его возврата.
- Пока медленная Machine отвечает о папке, на экране ничего нет, как и раньше.
- e2e, которые закрывают эти окна, прочитаны: нового вопроса ни один не вызывает, менять нечего. Локально e2e не запускались.
- 45 mutant-ов, 44 красных. Живой — `migrating || linking` в `FirstRunChecks.tsx`, строка прежняя: Esc под верхним окном не пускает и само окно из kit.
