# 410 — Несохранённая правка обзора Epic-а видна и убирается, даже если файла больше нет; второе окно не стирает правку первого

Type: task
Status: done 2026-12-24T23:29Z
PR: #3415
Branch: worfy-polish/410
Blocked by: None — can start immediately
Source: scan удаления и хранения (2026-12-24), красные test-ы

Кто: агент. Глубина review — `medium`.

## Что происходит (Full mode)

1. **Правка застревает.** Человек правит раздел Ticket-а в обзоре Epic-а и жмёт Done. До Save файл Ticket-а на main переименовали или удалили. Набранный текст больше не показать (он лежит только в `epic-edits.json`), «Save 1» не исчезает, Save отвечает «Nothing to save…», Undo невозможен. Причина: `src/main/ipc/epic-edit.ts:94` (`mainOf`, его зовёт `undoFull`) и `src/main/ipc/epic.ts:301` бросают ошибку, если файла нет на main; `unsavedEdits` (`epic.ts:273`) правку при этом считает.
2. **Правка первого окна пропадает.** Обзор открыт в двух окнах (или на Linked machine с Full access), оба открыли Edit одного раздела. Первое нажало Done, потом второе: текст первого заменён без слова. Причина: `epic-edit.ts:116` сравнивает только blob main, а он у обеих правок один. В Silent mode такая запись получает отказ.

Красные test-ы: `epic-edit-scan.test.ts.txt` у Orchestrator-а (`ZZSCAN`, `ZZSCAN2`).

## Что делаем

- **1.** Обзор показывает текст правки, файла которой на main нет, говорит, что файл переименован или удалён, даёт скопировать текст и убрать правку. Undo работает без файла на main. Сам worfy такую правку не удаляет и никуда не переносит.
- **2.** Версия раздела включает и его несохранённую правку. Второе окно получает отказ, набранное остаётся у него на экране, обе версии видны, как в Silent mode.

## Готово, когда

- [x] Test-ы на оба пункта, красные без исправления; правка, записанная прежней версией worfy, читается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts test/contract/epic-read.test.ts test/unit/epic-overview-edit.test.tsx test/unit/link-access.test.ts --repeats 9` exit 0; 21 of the new tests red on the base code · mac - · 521f8d0246ec98b18f6ccc1b556988ff6671c6f9
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/epic-edit.test.ts test/contract/epic-read.test.ts test/contract/epic-save.test.ts test/unit/epic-overview-edit.test.tsx test/unit/link-access.test.ts --repeats 9` exit 0 after the review round · mac - · 84667e303dc6229c6cdc91a098ae123660ff2c51
- [x] Прежние test-ы обзора Epic-а зелёные в обоих режимах, mutant-ы красные. Страница docs/features говорит то же, что код.
  - evidence: gate pass · `gate fast` exit 0; 43 mutants red · mac - · 521f8d0246ec98b18f6ccc1b556988ff6671c6f9
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3413 · - - · a313efc1c7dc413e8049f4417165126ff1740670

## Где в коде

- `src/main/ipc/epic-edit.ts`
- `src/main/ipc/epic.ts`
- `src/main/storage/epic-edits.ts`
- Добавлено Implementer-ом: `src/shared/ipc/epic-edit.ts`, `src/shared/ipc/epic.ts` (форма канала), `src/renderer/epic-overview/GoneEdits.tsx` (новый),
  `SectionEditor.tsx`, `edits-store.ts`, `EpicOverview.tsx`, `section-editor.css`; `docs/features/epic-overview.md`
- Test-ы: `test/contract/epic-edit.test.ts`, `test/unit/epic-overview-edit.test.tsx`, по строке в `epic-read.test.ts` и `link-access.test.ts`

## Итог

Оба дефекта подтвердились: без исправления новые test-ы красные.

1. **Правка, файла которой на main нет.** Она стоит над вкладками обзора любого Epic-а Project-а: какой это файл, «Show text», «Copy text», «Discard edit».
   worfy её не удаляет и не переносит, «Save» не отправляет. «Discard edit» убирает её целиком, сколько бы раз её ни правили; тут же стоит «Undo», пока обзор
   открыт. Undo работает и без файла на main. Если файл исчез, пока раздел правили, Done сохраняет текст так же, а не отказывает.
2. **Два окна.** Версия раздела в Full mode теперь включает hash несохранённой правки. Если другое окно сохранило или убрало правку этого раздела, Done
   ничего не записывает: видны обе версии, «Edit again over that version» и «Discard your text». Правки разных разделов ложатся рядом: раздел
   заменяется, только пока его текст тот, который окно прочитало (новое поле `was` у `epic.edit`).
   Undo поверх чужой новой правки тоже получает отказ, и обзор показывает её: иначе второе окно стирало бы правку первого через Undo.

Что стоит знать:

- Формат `epic-edits.json` прежний. Новый канал — `epic.discard` (запись, на Linked machine нужен Full access).
- worfy прежней версии на Linked machine не говорит, какую правку видел: его Done и Undo работают как раньше, то есть могут заменить чужую правку.
- «Файла нет» — это и файл, выросший больше 1 MB: его обзор тоже не читает. Сбой git теперь ошибка чтения, а не «файла нет».
- Осталось: текст, набранный в открытом редакторе без Done, не показать, если файл исчез (в обоих режимах). Он лежит только в памяти окна. Это не из ticket-а.
- Локально e2e не запускались; `test/e2e/epic-overview.spec.ts` и `silent-project.spec.ts` прочитаны, менять в них нечего.

После review:

- **Два отказа подряд в одном файле.** Второй отказ стирал набранный текст первого, в Silent mode и до этого ticket-а. Теперь у каждого раздела свой отказ, и
  убирает его только свой выбор.
- **Undo при открытом другом разделе** больше не ведёт к отказу на Done, если текст открытого раздела не изменился. Так в обоих режимах.
- **«Save N»** считает только то, что отправит. Если остались только правки без файла на main, кнопка неактивна. Если main изменил файлы после правок, она без
  числа, но работает: Save убирает правку, которую main уже влил и потом изменил файл снова, другого такого места нет.
