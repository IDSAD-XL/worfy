# 22: Мелочи вида Jira, оставшиеся от review

Type: task
Status: done 2026-12-29T20:04Z
PR: #3648
Blocked by: 20
Source: review ticket-ов 19, 20 и 21, 2026-12-28

Кто: агент. Глубина review — `low`.

## Что делаем

1. Поле поиска принимает название технологии за адрес: `Node.js/React` ищется как адрес сайта (`src/renderer/jira/JiraView.tsx:78`). Адрес — это `http(s)://` или host, у которого путь ведёт на issue.
2. Запрос длиннее 40 слов режется молча (`src/main/jira/open-epics.ts:10`). Сказать под полем, что worfy ищет по первым 40 словам.
3. Свои слова в двух окнах (`src/renderer/jira/Questions.tsx:205`): в окне A слова сохранены, потом выбран «Ask the team»; в окне B сохранён другой свой ответ. Окно A показывает старый текст как «Not saved yet», и Save заменит новый ответ старым. Показывать черновик, только пока его пишут или пока сохранённого своего ответа нет.
4. Битый `link.json` (`src/main/jira/store.ts:371`): `startedAt` берётся из времени последнего чтения, и окно один раз забывает несохранённые слова. Не считать такой epic начатым заново.

## Готово, когда

- [ ] По test-у на каждый пункт, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/jira-open-epics-view.test.tsx test/unit/jira-scoping-screen.test.tsx test/unit/jira-view.test.tsx test/contract/jira-link.test.ts --repeats 9` exit 0 · mac - · fb4c5a09066f0e0e7182fc68961cd8958be4ca52
  - evidence: review pass · PR #3639 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f
- [ ] Страница `docs/features/` о виде Jira верна (en и ru).
  - evidence: commit pass · fix(jira): Node.js/React is searched for, saved own words win over an old draft, a damaged link.json forgets no words · - - · 5ffcdefde877eaadfed6dfab09f65ba5f0818564
  - evidence: review pass · PR #3639 · - - · b4dfae37d23a0e1a7c17c5aee98f7b2ea128473f

## Где в коде

- `src/renderer/jira/JiraView.tsx`, `src/renderer/jira/Questions.tsx`, `src/renderer/jira/own-words.ts`, `src/main/jira/open-epics.ts`, `src/main/jira/store.ts`

## Итог

Название технологии в поле поиска ищется как слова. Свой ответ, сохранённый в другом окне, больше не подменяется старым черновиком. Повреждённый `link.json` не стирает
несохранённые слова. Пункты 1, 3 и 4 подтвердились: их test-ы были красными до исправления. Пункт 2 не подтвердился, код для него не менялся.

- **Адрес или слова (1).** Без `https://` адресом считается только текст, путь которого ведёт на issue. Поэтому `example.atlassian.net/wiki/spaces/OPS` и
  `example.atlassian.net/browse/` теперь тоже ищутся как слова; раньше поле отвечало «worfy finds no issue in this address». Адрес с `https://` получает этот ответ, как и прежде.
- **Больше 40 слов (2): молча ничего не режется.** `MAX_SEARCH_WORDS` в `src/shared/jira/open-epics.ts` — предел, при котором `searchWords` отказывает, а не обрезает. Под полем
  появляется «A search takes 40 words and 255 characters at most.», запрос в Jira не уходит. Так было с первого коммита Ticket-а 21. Это держит test «… is no search: the field
  says why, and nothing is asked» со строкой из 41 слова в `test/unit/jira-open-epics-view.test.tsx`. Страница теперь говорит об этом прямо.
- **Свои слова в двух окнах (3).** Черновик стоит в поле, пока его пишут или пока сохранённого своего ответа нет. Иначе в поле сохранённый ответ, и вернуться можно к нему.
- **Повреждённый `link.json` (4).** Строка, составленная заново по снимку, получает в файле отметку `startLost`, а список отдаёт её без `startedAt`. Окно не считает такой epic начатым
  заново. После Unlink и нового Start work время снова известно, и прежние слова забываются. То же верно, когда система временно не даёт прочитать `link.json`.

**Поиск в qmd:** решений против этих правил нет; найдены Ticket 21 и страница `app-shell.md`.

**Вне списка файлов Ticket-а:** `src/shared/ipc/jira.ts` (`startedAt` в списке необязателен), `src/main/jira/link.ts` (не отдаёт `startedAt` с отметкой). `src/main/jira/open-epics.ts` не менялся.

**Mutant-ы:** 9, все красные.

**Flaky test в том же файле.** Под нагрузкой старые test-ы `test/unit/jira-view.test.tsx` иногда не находили поле: helper `view()` ждал заголовок «Jira», а он есть и на экране
«Open a Project». Теперь helper ждёт сам вид. В `test/unit/jira-view-site.test.tsx` ожидание такое же; этот файл не менялся.

**Test-ы, которые называют изменённые файлы** и сканируют репозиторий (241 файл, частями, при load average около 100): шесть файлов были красными. При повторе меньшими частями каждый зелёный: `harness-qmd-copy`,
`harness-script-env`, `jira-context-view`, `e2e-no-spawn-on-load`, `node-kind-header`, `poll-in-transcript`.

**Не проверено:** полный `pnpm test`, gate fast, e2e, Windows и настоящая Jira.
