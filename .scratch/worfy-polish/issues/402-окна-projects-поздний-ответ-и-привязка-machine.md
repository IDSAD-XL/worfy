# 402 — Поздний ответ не меняет открытое окно Add project, а «Link a machine…» не теряет набранное

Type: task
Status: claimed 2026-12-24T18:53Z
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

- [ ] Test-ы на шесть пунктов, красные без исправления.
- [ ] Прежние test-ы этих окон зелёные, mutant-ы красные; e2e, которые закрывают Add project или «Link a machine…», прочитаны и поправлены. `docs/features/projects.md` и `link.md` говорят то же, что код.
- [ ] Screenshot нового вопроса и toast-а проверен Orchestrator-ом (светлая и тёмная тема).
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/shell/sidebar/ProjectsSection.tsx`
- `src/renderer/shell/sidebar/MachinesSection.tsx`
- `src/renderer/shell/ProjectSettings.tsx`
- `src/renderer/projects/ConnectProject.tsx`
- `src/renderer/machines/LinkMachineDialog.tsx`
