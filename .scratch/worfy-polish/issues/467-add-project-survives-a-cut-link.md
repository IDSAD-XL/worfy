# 467 — «Add project» в окне Linked machine переживает обрыв связи

Type: task
Status: claimed 2026-12-25T19:21Z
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

- [ ] Test-ы на пункты 1–4, красные без исправления, через настоящую связь (`test/contract/connect-over-link.test.tsx`): обрыв во время черновика, на форме с правками и во время записи; на каждый `draftId` одна Session.
- [ ] Прежние test-ы «Add project» и связи зелёные, mutant-ы красные. `docs/features/link.md` и `docs/features/projects.md` больше не называют это пределом.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/projects/ConnectProject.tsx`, `src/renderer/projects/useProjects.ts`, `src/renderer/shell/sidebar/ProjectsSection.tsx`
- `src/main/ipc/projects.ts:483-487` и `src/main/projects/connect.ts:530` — только читать: пункт 3 ticket-а 464 меняет `src/main/ipc/projects.ts`. Если без правки этого файла не выходит, ждать 464.
