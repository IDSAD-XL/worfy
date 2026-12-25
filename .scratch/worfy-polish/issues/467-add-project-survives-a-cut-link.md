# 467 — «Add project» в окне Linked machine переживает обрыв связи

Type: task
Status: done 2026-12-25T22:21Z
PR: #3482
Branch: worfy-polish/467
Blocked by: None
Source: остаток ticket-а 435, 2026-12-25 («исправление — отдельный ticket»), перечитан в коде 053d5a4f8

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Человек открыл окно на Linked machine и добавляет там Project. Связь пропала больше чем на 10 секунд, и окно загружается заново (`src/renderer/projects/useProjects.ts:238-253`, `reloadOnceAnswering`). Шаги «Add project» живут только в состоянии компонентов (`src/renderer/shell/sidebar/ProjectsSection.tsx:640-712`, `src/renderer/projects/ConnectProject.tsx`), поэтому диалога больше нет. Черновик Profile, который Session пишет минутами, дописывается на той Machine невидимо, правки человека в форме пропали, а начатая запись могла добавить Project без единого слова. Это описано как предел в `docs/features/link.md:327-335` и `docs/features/projects.md:318-322`.

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Диалог возвращается.** Перед загрузкой хранить в `sessionStorage` окна то, что нужно для продолжения: Machine, папку, режим, Workflow folder, аккаунты Vendor-ов, шаг и `draftId`. После загрузки в окне той же Machine диалог открывается на том же шаге. Хранится только для этого окна и стирается, когда диалог закрыт или Project добавлен.
2. **Черновик тот же.** Шаг «drafting» спрашивает конец того же `draftId` (`projects.connect.draft` с `follow: true`, `ConnectProject.tsx:271`), а не начинает вторую Session. Main его уже не знает (worfy там перезапущен) — сказать это и предложить начать заново.
3. **Правки формы.** Поля, изменённые на шаге Review, на месте после загрузки. Секретов в форме нет; если найдётся поле, где секрет возможен, его не хранить.
4. **Запись, чей конец не известен.** Обрыв во время Connect: после загрузки сначала спросить, чем кончилась та запись (как `lostWrite`, `ConnectProject.tsx:214`), и только потом писать. Project уже добавлен — сказать это и открыть его.

Обычный Reload окна на своей Machine и ошибка страницы (`ErrorBoundary`) идут тем же путём. Другое окно и окно другой Machine чужой диалог не открывают.

## Готово, когда

- [x] Test-ы на пункты 1–4, красные без исправления, через настоящую связь (`test/contract/connect-over-link.test.tsx`): обрыв во время черновика, на форме с правками и во время записи; на каждый `draftId` одна Session.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/connect-over-link.test.tsx` exit 0; 9 of its 10 new tests red without the fix · mac - · 82fb0a778f2f0aef1f9bd6a4abff2239a8fefa31
- [x] Прежние test-ы «Add project» и связи зелёные, mutant-ы красные. `docs/features/link.md` и `docs/features/projects.md` больше не называют это пределом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over the 143 test files of the touched modules: 142 green, add-project-machine.test.tsx green after its storage is cleared between tests (exit 0); 28 mutants red, `pnpm typecheck` and `node scripts/check-feature-docs.mjs` exit 0 · mac - · 82fb0a778f2f0aef1f9bd6a4abff2239a8fefa31
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3474 · - - · 107d5c6e28b7571157e68f3e491dc733311350c6

## Где в коде

- `src/renderer/projects/ConnectProject.tsx`, `src/renderer/projects/useProjects.ts`, `src/renderer/shell/sidebar/ProjectsSection.tsx`
- `src/main/ipc/projects.ts:483-487` и `src/main/projects/connect.ts:530` — только читать: пункт 3 ticket-а 464 меняет `src/main/ipc/projects.ts`. Если без правки этого файла не выходит, ждать 464.

## Итог

- **Диалог возвращается** (пункт 1). `src/renderer/projects/connect-progress.ts` хранит в `sessionStorage` окна Machine, папку, режим, Workflow folder, аккаунты Vendor-ов, шаг, `draftId`, черновик с правками и id записи.
  `ProjectWindows` открывает диалог на том же шаге в окне той же Machine. Запись стирается, когда диалог закрыт, оставлен ради другой папки или Project добавлен. Reload на своей Machine и «Reload window» после ошибки идут тем же путём.
- **Черновик тот же** (пункт 2). Диалог сам спрашивает конец прежнего `draftId`, и если обрыв уже был показан как «Failed». Когда worfy там перезапущен, диалог говорит, что черновика больше нет; новый начинает только «Try again».
- **Правки формы** (пункт 3) на месте, вместе с аккаунтом GitHub и Finish: выбор человека хранится отдельно от черновика, и чтение аккаунтов его не сбрасывает. Если gh не ответил, форма стоит без аккаунта, а следующий ответ возвращает и аккаунт, и Finish. Полей для секрета в форме нет: хранится черновик `profile.json`, `rules.md` и записей gate, который
  Connect и так пишет на диск; терминал входа gh не хранится.
- **Запись** (пункт 4). Диалог спрашивает конец той же записи. Если worfy там её не знает, он спрашивает Harness о папке (`projects.connect.inspect`): папка известна — Project открывается со словами «was connected while this
  window loaded again», не известна — «Nothing was written», и Connect пишет ту же форму. Так же теперь поступает Connect после обрыва без загрузки окна.
- `src/main/` не менялся.

Что стоит знать:

- Шаги до диалога (Machine, аккаунты, папка) после загрузки начинаются сначала.
- Последнее действие Session по новому соединению не приходит: до конца черновика видно «Asking for the draft…».
- «Add project», который сам упал в render, не возвращается: иначе он падал бы после каждого Reload. Для этого у `ErrorBoundary` появился `onError`, а `AppShell.tsx` его передаёт; этих двух файлов в «Где в коде» нет.
- Окно, ушедшее с открытым диалогом на другую Machine, покажет его снова, когда вернётся на прежнюю.

После review закрыты четыре замечания. Выбранный аккаунт и Finish больше не выводятся из черновика: чтение gh без ответа стирало их, и следующая загрузка принимала это за «No account». «Nothing was written» не пропадает, когда приходит
первый ответ аккаунтов. Добавлены test-ы на вопрос Harness-у при Connect после обрыва без загрузки и на аккаунты Vendor-ов в этом вопросе. Заодно «Check again» оставляет Finish, который человек выбрал для того же аккаунта.

Проверено: девять из десяти новых test-ов поверх настоящего соединения красные без исправления, десятый проверяет, что закрытый диалог не возвращается; `--repeats 9` на изменённых файлах зелёный; 143 файла test-ов затронутых модулей
зелёные после очистки `sessionStorage` между test-ами в `add-project-machine.test.tsx`; 28 mutant-ов красные, после review ещё 12. Не проверялись окно Electron, две настоящие машины, настоящий Claude Code и Windows. gate fast не запускался: полный run делает CI.
