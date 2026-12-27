# 18: Остатки списка открытых epic-ов: отказ списка и список чужого сайта

Type: task
Status: done 2026-12-27T23:55Z
PR: #3549
Branch: worfy-jira/18
Blocked by: 03, 17
Source: [spec.md](../spec.md), «Когда что-то идёт не так»; review Ticket-а 17, 2026-12-27 (PR #3539), head `df342b3f8`

Кто: агент. Глубина review — `medium`.

## Что получает человек

Экран Jira говорит одно и то же слева и справа: если список открытых epic-ов не прочитан, правая сторона это знает, а список другого сайта не остаётся на экране.

## Что делаем

1. **Отказ списка** (`src/renderer/jira/OpenEpics.tsx:82`). Когда чтение списка кончилось отказом (вход истёк, доступ закрыт), правая сторона не обновляется и
   показывает состояние до отказа. Обновлять её и после отказа.
2. **Список чужого сайта** (`src/renderer/jira/OpenEpics.tsx:61`). Список прочитан на сайте A, первый Start work сделан на сайте B: слева остаётся список сайта A.
   После смены сайта Project-а читать список заново.
3. **Четыре выживших mutant-а** второго круга review PR-а #3539. По test-у на каждое правило или строка в «Итоге», почему mutant равнозначен:
   - любое появление сайта считается сменой сайта, и список читается лишний раз;
   - удачное чтение списка само не снимает паузу;
   - перечитан список, у которого уже есть продолжение (следующая страница);
   - список перечитан и после Unlink.

## Готово, когда

- [ ] Test view на пункты 1 и 2, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · 7878abdcfac9579787a10201f558ef19d3b5c36f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · bc4290eb72730abdd08a206c12902f05e4cc578c
  - evidence: review pass · PR #3543 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] Test-ы пункта 3; прежние test-ы Jira зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · 7878abdcfac9579787a10201f558ef19d3b5c36f
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/jira-open-epics.test.ts test/unit/jira-open-epics-view.test.tsx --repeats 9` exit 0 · mac - · bc4290eb72730abdd08a206c12902f05e4cc578c
  - evidence: review pass · PR #3543 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] `docs/features/` говорит то же, что код; `node scripts/check-feature-docs.mjs` — exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 7878abdcfac9579787a10201f558ef19d3b5c36f
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · bc4290eb72730abdd08a206c12902f05e4cc578c
  - evidence: review pass · PR #3543 · - - · 9a47fc5dbb99a8fab51c74bf717c8a1d7ca9026a
- [ ] CI PR-а зелёный.

## Где в коде

- `src/renderer/jira/OpenEpics.tsx`, `src/renderer/jira/JiraView.tsx`, `test/component/`

## Итог

Оба пункта подтвердились красным test-ом. Когда список не прочитан из-за входа, закрытого tool-а или молчания Jira, правая сторона говорит то же, что группа, а после
удачного чтения строка справа уходит. После первого «Start work» на другом сайте строки прежнего сайта исчезают сразу, и список читается заново.

**Решения, которых в Ticket-е не было**

- **Правая сторона обновляется не после каждого отказа,** а после того, который касается не только списка: у него есть причина, или Integration выключена. Отклонённый
  поиск и «вход видит несколько сайтов» остаются в группе. Если справа стояла прежняя пауза, она перечитывается после любого конца чтения.
- **Отказ вызова, сделанного справа,** со своим «Try again» остаётся: отказ списка его не заменяет.
- **Сайт узнаётся по адресу начатого epic-а:** он стоит справа или есть в списке с тем же id и ключом. Ответ main сайта не называет, а менять канал ради этого не нужно.
  Сравнение идёт только при переходе от пустой группы In work к первой строке: пока там что-то есть, другой сайт main не принимает.
- **Строки уходят сразу, только когда сайт точно другой.** Сайт неизвестен (работу начали в другом окне над epic-ом, которого в списке нет) — список читается заново, а
  строки стоят до ответа. Пустой список тоже читается заново: по нему сайт не узнать. Цена — лишнее чтение, два поиска.
- **Epic другого сайта с тем же номером** строку списка не меняет (`withOpened` в `src/shared/jira/open-epics.ts`).

**Четыре mutant-а.** Равнозначных нет, на каждый есть test, все красные. Код для них не менялся.

| Mutant | Где | Красный test |
|---|---|---|
| любое появление сайта — смена сайта | `src/main/jira/link.ts`, `openEpics` | `jira-open-epics.test.ts`, «the first Start work on the site that is being read» |
| удачный список не снимает паузу | `src/main/jira/pace.ts`, `answered` | `jira-open-epics.test.ts`, «the search was closed when an epic was read» |
| перечитан список с продолжением | `src/renderer/jira/OpenEpics.tsx` | `jira-open-epics-view.test.tsx`, «a list with a next page that failed» |
| список перечитан после Unlink | `src/renderer/jira/OpenEpics.tsx` | `jira-open-epics-view.test.tsx`, «Unlink of the last epic reads nothing» |

Второй выжил, потому что паузу «Jira не отвечает» снимает уже первый вызов, список сайтов. Сам поиск нужен для паузы закрытого tool-а, её test и проверяет.
Ещё 16 mutant-ов на новые правила, все красные.

**Известные ограничения**

- Если вход видит несколько сайтов, сайт может выбрать и включение поля до «Start work». Упавший список тогда ждёт «Try again» или «Refresh».
- Вид скрыт, а в другом окне сняли epic сайта A и начали epic сайта B. При возврате список читается заново, но если Jira не ответила, строки сайта A остаются до удачного
  чтения. Сравнение при каждом изменении In work этого не лечит: у строк In work нет адреса, и окно не знает сайта. Нужен сайт в ответе main (`src/shared/ipc/jira.ts`).

**Не проверено.** Полный `pnpm test`, gate fast, e2e и Windows не запускались, их запускает CI. Снимков нет: разметка и слова прежние, строка справа — та же, что при паузе с диска.
