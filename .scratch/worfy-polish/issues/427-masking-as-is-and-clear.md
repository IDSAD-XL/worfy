# 427 — Masking: «as is» отдаёт модели то написание, что показано, а после /clear модель знает, что такое placeholder

Type: task
Status: done 2026-12-25T16:08Z
PR: #3468
Branch: worfy-polish/427
Blocked by: —
Source: scan masking, 2026-12-25; пункты 1 и 2 показаны красными test-ами на ee1f15a52; пункт 3 — решение owner-а 2026-12-25 (grill, Q1)

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

1. «Insert as is» и «Send as is»: в own words есть `zorblax`, в тексте `Zorblax`, `zorblax` и `ZORBLAX`. Review sheet показывает исходный текст (`src/renderer/session/MaskingSheet.tsx:133`), а модель получает везде первое написание: у всех один placeholder (`src/shared/masking/placeholders.ts:81`), и `revealIn` (`src/main/agent/session/masking.ts:161`) подставляет его. Модель получает ровно то, что показано. Проверь test-ом то же для регистра email и для разделителей номера карты и телефона.
   Правило «одно значение — один placeholder в любом регистре» остаётся: модель должна узнавать одно значение. Выбери простое: открывать исходный текст по его местам, а не по таблице, или отдельный placeholder другому написанию, если первое не выходит.
2. После `/clear` новая беседа не получает строку о placeholder-ах: `rekey` (`session/masking.ts:872`, вызов в `src/main/agent/session.ts:1583`) переносит таблицу, а строка остаётся отмеченной как данная, и после перезапуска тоже. Когда `init` называет другую беседу, строка снова нужна; отметка сохраняется с таблицей. Проверь: первая смена id новой Session (ещё не `/clear`) не даёт строку дважды; Fork; Codex с другим thread.
3. Настройки Masking Project-а не читаются (повреждённый файл): сейчас `settingsNow` (`src/main/agent/session/masking.ts`, около 889) отдаёт null, и сообщение уходит модели как есть, вместе с секретами. Решение owner-а: сообщение не уходит, человек видит ошибку с причиной и кнопку «Send as is»; текст остаётся в поле. То же для сообщения из очереди и для хода, который worfy отправляет сам (Autopilot, продолжение после Limits, Schedule): кнопку там никто не нажмёт, поэтому такой ход не идёт, а причина названа там же, где другие отказы. На Linked machine текст, который нельзя замаскировать по настройкам, не показан: «Not shown here…», а не уровень `secrets` без слов Project-а (`historyMaskers`, `src/main/agent/client-events.ts`, `src/main/layout/linked.ts`). Свои окна показывают историю как сейчас.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления; пункт 2 — на настоящей Session с fake agent, с перезапуском после `/clear`; пункт 3 — повреждённый файл для сообщения человека, очереди, хода Autopilot-а и Linked machine.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` over the 11 test files with new cases exit 0; 17 mutants of the new rules red · mac - · b891e677efe3755b0eed51374f169f618b82615d
  - evidence: test-run pass · node scripts/vitest-electron.mjs --repeats 9 over the 117 cases of this ticket in the 5 test files changed after the review exit 0; 16 more mutants red · mac - · 39afee6faae790e0eba1d75725c7258773671d97
- [x] Прежние test-ы Masking, очереди и Session зелёные, mutant-ы красные. `docs/features/masking.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 71 test files of the touched modules exit 0; `pnpm lint` exit 0, the pages read against the code · mac - · b891e677efe3755b0eed51374f169f618b82615d
  - evidence: test-run pass · node scripts/vitest-electron.mjs over 59 test files of the touched modules exit 0; pnpm lint and pnpm typecheck exit 0 · mac - · 39afee6faae790e0eba1d75725c7258773671d97
  - evidence: test-run pass · node scripts/vitest-electron.mjs over 20 Masking test files exit 0, the 3 changed ones with --repeats 9 exit 0; 7 more mutants red · mac - · 04a00e9a12886728351e8e3c5665a8a08e608851
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3438 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/shared/masking/placeholders.ts`, `src/main/agent/session/masking.ts`, `src/main/agent/session.ts`, `src/renderer/session/MaskingSheet.tsx`
- test-ы scan-а: `scans/masking/scan-masking.test.ts`, `scan-masking-clear.test.ts`

## Итог

- **«Insert as is» и «Send as is».** В поле каждое написание значения получает свой placeholder, поэтому модель получает ровно тот текст, что показан: own word в трёх регистрах, email в двух, номер карты и телефона с другими разделителями. «Send as is» на одном написании открывает все написания значения в этом сообщении. Открыть текст «по местам» не вышло: в поле лежат placeholder-ы, мест исходного текста там уже нет.
- **Одно значение — один placeholder для модели.** При отправке каждый закрытый placeholder заменяется первым placeholder-ом значения. Shield считает значение один раз.
- **`/clear`.** Новая беседа получает строку о placeholder-ах с первым сообщением, где он есть, и после перезапуска тоже. Первая смена id новой Session второй строки не даёт. Если строка ушла вместе с началом новой беседы, прежней она не засчитана.
- **Настройки не читаются.** Сообщение не уходит; текст возвращается в поле, под ним причина и кнопка «Send as is». Она отправляет без Masking только это сообщение, а закрытые placeholder-ы остаются закрытыми. Очередь держится, причина в chat. Autopilot останавливается с `send-failed` и причиной, продолжение после Limits не уходит, run Schedule-а завершается ошибкой: его Session закрывается, и worktree убирается только после конца её процесса.
- **Файл занят на мгновение** (EBUSY, EPERM, EMFILE) — ещё не отказ: worfy читает его до пяти раз, в сумме не дольше 150 ms. Настройки, прочитанные раньше, не берутся: они могут быть слабее тех, что на диске. Текст Wave Autopilot берёт из самого `send`, второго чтения для него нет.
- **Linked machine** читает «Not shown here: worfy could not mask this text» вместо текста, а о своём отказанном сообщении — только первые слова, без причины: в ней имя файла этой машины. Кнопки там нет, main отказал бы. События и открытые запросы доходят: ключи из schema остаются, а свободные (во `input` tool-а на любой глубине и в `answers`, где ключ — текст вопроса) заменены на `Not shown 1`, `Not shown 2`.

Что стоит знать:

- **Повреждённый файл вёл себя не так, как написано в ticket-е.** Повреждённый `settings.json` чтение откладывает как `settings.json.unreadable-<time>`, и Project молча переходил на «Secrets». Как есть сообщение уходило только при ошибке открытия файла. Теперь отказ в обоих случаях, и держится он, пока человек не нажмёт Save в Project settings.
- Отложенный файл останавливает сообщения, только если выбор мог пропасть с ним: в нём не JSON-объект или есть поле `masking`, а в самом `settings.json` выбора нет. Файл, отложенный по другой причине, ничего не останавливает.
- Пока файл занят, main стоит до 150 ms на одно чтение. Для событий Linked machine и preview в поле после такой неудачи 5 секунд ждать не будут: файл перечитывается сразу. Счёт свой у каждой папки, и повреждённый файл его не начинает.
- «No settings saved» — не отказ: Project без сохранённого выбора идёт по «Secrets», как раньше.
- Ответ в «Other» вопроса тоже не уходит, причину показывает карточка вопроса; кнопки «Send as is» на ней нет.
- Не менялось: поле `masking` с уровнем, которого эта версия не знает, читается как «Secrets»; повреждённый `masking/store.json` откладывается, и own words после этого пусты. Второе ближе всего к решению owner-а, но в ticket не входит.

Проверено: 71 test-файл изменённых модулей, изменённые test-ы с `--repeats 9`, `pnpm typecheck`, `pnpm lint` — exit 0; 40 mutant-ов красные. После правок по review: 59 test-файлов, exit 0; событие каждого типа проверено с настройками, которые не читаются. gate fast не запускался: полный run делает CI.

Не проверено: e2e, окно приложения, настоящие Claude Code и Codex, Windows. У Codex id thread-а в живой Session не меняется, поэтому смена беседы проверена на Claude Code и на самом masker-е.
