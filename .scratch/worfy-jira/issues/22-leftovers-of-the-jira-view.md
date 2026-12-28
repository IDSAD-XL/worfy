# 22: Мелочи вида Jira, оставшиеся от review

Type: task
Status: open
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
- [ ] Страница `docs/features/` о виде Jira верна (en и ru).

## Где в коде

- `src/renderer/jira/JiraView.tsx`, `src/renderer/jira/Questions.tsx`, `src/renderer/jira/own-words.ts`, `src/main/jira/open-epics.ts`, `src/main/jira/store.ts`
