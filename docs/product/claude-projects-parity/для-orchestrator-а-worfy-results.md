# Для Orchestrator-а: черновик `worfy-results` — в Epic

Решение владельца 2026-12-04, тема `claude-projects-parity`, вопросы Q56–Q62: «все да». Критик разобрал первую редакцию
([разбор](../critic/worfy-results-2026-12-03.md), вердикт Reorder), владелец принял все три возражения (Q59), правки
внесены в [черновик](drafts/worfy-results.md).

## Что сделать

1. Перенести черновик в `.scratch/worfy-results/spec.md` и нарезать 11 Ticket-ов `issues/01`–`issues/11`, как было с
   `worfy-memory` (2026-11-28). Номера, `Blocked by:` и волны — из разделов «Ticket-ы» и «Волны» черновика. В самом
   черновике — строка «Moved to» под заголовком.
2. Ticket 5 (Results в панели) завести как `Status: blocked` с причиной «ждёт `worfy-project-panel` 3, 5 и 7» (каркас
   панели, In work, Needs you). `Blocked by:` держит только Ticket-ы своего Epic-а (`harness/bin/TICKETS.md`, раздел
   про Unblocked): без этой строки `epic-status` покажет Ticket 5 готовым, как только влиты 3 и 4. Блок снять, когда
   эти три Ticket-а панели влиты.
3. **Место в очереди — слово владельца.** Решён только порядок внутри темы (Q46): `worfy-project-panel`, сразу за ним
   `worfy-results`, потом `worfy-conversation`. Ticket-ы 1–4 от панели не зависят и могут начаться раньше. Когда
   начинать, спросить.
4. Номера двух ADR проверить при заведении: ADR Ticket-а 1 (Results, Library, времена, Evidence из commit-а) и ADR с
   итогом spike-а (Ticket 2). На `d29f0960c` последний занятый — 0118, черновик `worfy-project-panel` берёт 0119.

## Что учесть при нарезке

- **Spike (Ticket 2) начинается с фокуса**, в собранном worfy: Card зовёт `focus()` каждые 100 мс, в неё раньше щёлкали
  на Canvas и не щёлкали, владелец печатает и не теряет ни знака. В worfy Card так уже забирала клавиатуру
  (`.scratch/worfy-browser/issues/17-в-focus-mode-browser-страница-не-видна.md`, PR #831). Пока эта проверка не прошла,
  код картинок Card-ов не пишется.
- **Два способа снимка** (Q57): временный `<webview>` со своим хранилищем в памяти и снимком через CDP, как у Browser-а
  (`src/main/browser/cdp.ts`), и iframe в плитке. `<webview>` сейчас пускают только на partition Browser profile-а
  (`src/main/window.ts`, `will-attach-webview`): spike либо меняет это, либо отказывается от способа. Скрытого окна нет.
- **Код Card-а без щелчка** (Q58) запускается при четырёх условиях; это критерии spike-а и test-ов: страница живёт
  секунды; нет сети, записи и вопросов владельцу; хранилище не общее с Card на Canvas; запуск только после изменения
  файлов или данных.
- **Если spike не подтвердил ни одного способа**, Ticket 7 снимает Card, видимую на Canvas или закреплённую в панели,
  с `Blocked by: 2, 5, 9`, а Ticket 8 (картинки прототипов) отпадает.
- **Не в этом Epic-е**: картинки UI-работы из CI (Q60, решать после недели с Results).
- Прототип — [prototype-панель-project-а.html](prototype-панель-project-а.html), вариант «Three sections»: плитки только
  с картинкой, строка «12 Code stories since yesterday», Library по дням.
