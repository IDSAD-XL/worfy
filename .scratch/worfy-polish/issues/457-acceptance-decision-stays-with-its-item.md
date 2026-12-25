# 457 — Acceptance: решение владельца остаётся за своим пунктом, после Fail строка не застревает

Type: task
Status: claimed 2026-12-25T06:00Z
Blocked by: —
Source: глубокий review Changes и Acceptance, 2026-12-25 (оба пункта нашли обе модели, Opus и Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Владелец жмёт Pass на пункте 2, Orchestrator занят, сообщение ждёт. За это время в «Готово, когда» выше добавили или убрали ручной пункт. Skill берёт свежую базу и пишет `owner-check pass` и `[x]` пункту, который теперь второй: непроверенный пункт уходит как принятый; при Fail rework Ticket получает чужой текст. Текст пункта main сверяет один раз, до отправки (`src/main/actions/launch.ts:520-524`, `src/main/acceptance/service.ts:196-202`), в сообщении только номер (`src/shared/projects/action-templates.ts:125`), skill проверяет только, что пункт ручной (`harness/skills/owner-check/SKILL.md:103-113`). Команда несёт короткий hash текста пункта (main его уже считает, `itemTextHash`), skill при несовпадении отвечает `refused: …` и не пишет ничего. Hash — необязательное последнее слово: команда, набранная рукой или из старого шаблона, работает как прежде. Нормализация текста одна в приложении и в Harness, на неё общий test. Человек видит отказ: строка в Acceptance перестаёт быть «Sent» и говорит, что пункт изменился. Harness не называет ticket-ов и путей worfy.
2. То же в окне: слова владельца держатся на номере пункта (`src/renderer/acceptance/useAcceptance.ts:45-48`, `AcceptanceView.tsx:302`), а отправляется текущий текст строки (`useAcceptance.ts:197`). Если пункт под набранными словами сменился, слова остаются видны со словом, к какому пункту они были, и на новый пункт не уходят.
3. После Fail строка остаётся «Sent · waits for the line (fail)», Pass и Fail неактивны до перезагрузки окна: событие main с отметкой приходит раньше ответа на вызов, и окно ставит свою отметку `sentHere` после него (`src/main/actions/launch.ts:526`, `src/main/acceptance/service.ts:175-190`, `useAcceptance.ts:93-97`, `:204`). Окно не ставит свою отметку, если main уже прислал свою для этой строки, и снимает её, когда main отметку снял.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления: для 1 блок skill-а с пунктом, вставленным выше после решения (отказ, файл не изменён) и без hash (прежнее поведение); для 3 событие `sent`, ответ вызова, затем пункт в Failed с `sent: null`: Pass активен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 <6 changed test files>` exit 0 · mac - · 3fa2ff780f55307fe7a5804d1f6aa6eeb545095e
  - evidence: test-run pass · `bash harness/bin/tests/owner-check.test.sh` exit 0 · mac - · 3fa2ff780f55307fe7a5804d1f6aa6eeb545095e
- [x] Прежние test-ы Acceptance и skill-а `owner-check` зелёные, mutant-ы красные. `docs/features/acceptance.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <46 test files of the touched modules>` exit 0 · mac - · 3fa2ff780f55307fe7a5804d1f6aa6eeb545095e
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/projects/action-templates.ts`, `src/main/actions/launch.ts`, `src/main/acceptance/service.ts`, `src/renderer/acceptance/`, `harness/skills/owner-check/SKILL.md`

## Итог

Все три пункта подтверждены red test-ами на базе ee1f15a52.

1. **Команда несёт hash.** Команда по умолчанию кончается восьмым словом: 16 hex-цифр SHA-256 текста пункта, который видел владелец. Skill сверяет его с текстом пункта под этим номером и при несовпадении отвечает `refused: item N of … is not the item the owner decided on …`, код выхода 1: ни строки Evidence, ни галочки, ни rework Ticket-а. Без hash всё по-прежнему решает номер. `itemTextHash` есть в приложении и в `harness/lib/evidence.cjs`; общий test держит их одинаковыми, в том числе для переносов строк и CRLF.
2. **Строка говорит, что пункт изменился.** main видит это по файлу Ticket-а, а не по ответу skill-а: пункт переехал, либо под номером стоит другой текст. Вместо «Sent» строка пишет «This item changed or moved after you sent pass, so that decision may not be recorded: look again and decide», Pass и Fail активны, Send again нет. Раньше отметка переписанного пункта молча пропадала, а переехавшего оставалась «Sent» на сутки.
3. **Слова держатся своего пункта.** Набранное хранится по тексту пункта. Сменился пункт под номером: поле пустеет, слова стоят под ним с текстом прежнего пункта, их можно прочитать и скопировать. Вернулся прежний пункт: слова снова в поле.
4. **После Fail строка не застревает.** Окно ставит свою отметку, только если main своей не прислал, и снимает её, когда пришла строка `owner-check`, main отметил строку или номер занял другой пункт.

Решения, принятые без владельца:

- Hash не стал placeholder-ом шаблона, его дописывает приложение. worfy прежней сборки на Linked machine не читает настройки Project-а с незнакомым placeholder-ом: у него пропали бы и диалог, и кнопки действий.
- К своему шаблону владельца hash не дописывается: лишнее слово знает только skill `owner-check`. С таким шаблоном сдвиг пункта skill не заметит, но строка в Acceptance о нём скажет.
- Сдвиг, который main увидел уже после записи skill-а, но до merge PR-а документов, тоже даёт «may not be recorded»: main строки ещё не видит. Повторное решение до merge skill может отклонить по hash: в ветке документов пункт ещё под старым номером.

Не исправлено: второй Fail в тот же день на другой пункт, занявший тот же номер, не создаёт rework Ticket (`rework ticket already there`): строка `Source:` различает пункты только по номеру и дате.

Проверено: 46 test-файлов затронутых модулей, 6 изменённых файлов с `--repeats 9`, 10 shell test-ов Harness, `pnpm typecheck`, lint: exit 0. 19 mutant-ов, все красные. gate fast не запускался: полный run делает CI.

Не проверено: настоящие Claude Code и Codex, e2e, окно приложения, Windows.
