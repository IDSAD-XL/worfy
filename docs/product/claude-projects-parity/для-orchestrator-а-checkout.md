# Для Orchestrator-а: основной checkout не переходит на main из-за файлов `docs/product`

Решение владельца 2026-12-02, тема `claude-projects-parity`, вопрос Q36: «принимаю».

## Что случилось

- Основной checkout Project-а стоит на `c66e7215a` (2026-11-28 04:36) и отстаёт от main на 182 коммита
  (`git rev-list --count c66e7215a..origin/main`, main `087d71321`).
- Файлы двух тем Product Session попали в main с PR #2358 (`e2540ae82`, 2026-11-28 07:02). Их копии в checkout остались
  неотслеживаемыми.
- 2026-12-01 18:43 UTC `git checkout --detach origin/main` в основном checkout отказал: «The following untracked working
  tree files would be overwritten by checkout», первым в списке — `docs/product/claude-projects-parity/brief.md`.
- Session, которая стартует в папке Project-а, читает код и документы от 2026-11-28. Список Ticket-ов в worfy это не
  задевает: он читается с main (`docs/features/workflow.md:144-149`, ADR-0107).
- Сохранение просит записать все неотслеживаемые файлы, в том числе равные main. Старая копия может откатить правку,
  которую Orchestrator сделал в main после прошлого сохранения. Так чуть не вышло с пометкой «Moved to» в
  `drafts/worfy-memory.md`; в этом сохранении копия уже приведена к main.

## 1. Сейчас, после docs PR с этой темой

1. Дождаться, пока Product Session-ы, которые пишут в `docs/product`, закончат ход.
2. Каждый неотслеживаемый файл `docs/product` сравнить с main. Равный main — убрать. Отличающийся — это живая работа
   Product Session: отложить копию.
3. Перевести основной checkout на main и вернуть отложенные копии на место. Они станут изменёнными отслеживаемыми
   файлами.

До этого сохранения от main отличались четыре файла темы: `map.md`, `mind-map.json`,
`prototype-панель-project-а.html`, `для-orchestrator-а-roadmap.md`. Остальные копии, включая тему `prompt-privacy` и два
разбора критика, равны main.

## 2. Ticket в `worfy-polish`

Что нужно: после merge docs PR, который пришёл по сигналу сохранения Product Session, основной checkout доходит до main
без ручной работы, а правки Product Session, сделанные после сохранения, не теряются.

Почему это повторится. Сигнал сохранения делает одно чтение, `git status --porcelain=v2 -- docs/product`, и шлёт список
файлов (`src/main/product/save-signal.ts:6-11`). Текст просьбы кончается словом «merge»
(`src/main/product/save-signal.ts`, функция `saveMessage`). Шага после merge нет. После первого сохранения файлы в
checkout неотслеживаемые, после второго — изменённые; git отказывается переходить на main в обоих случаях, даже когда
содержимое уже равно main.

Готово, когда:

- тест на временном репозитории: тема сохранена, PR влит, checkout переходит на main;
- тест: файл, который Product Session изменила после сохранения, остаётся с её правкой;
- просьба о сохранении называет только файлы, которые отличаются от main, а не все неотслеживаемые.

Как именно это сделать, решает исполнитель Ticket-а.
