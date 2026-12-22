# 302 — Очередь человека, отложенная Start now, переживает выход из приложения

Type: task
Status: done 2026-12-22T21:15Z
PR: #3293
Branch: worfy-polish/302
Blocked by: 298
Source: review PR #3286 (worfy-polish/298), сосед вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

Start now откладывает очередь Orchestrator-а на время Run-а, чтобы вернуть её после (`entry.kept`,
`src/main/agent/orchestrator.ts`). Отложенная очередь живёт только в памяти main: в `live-sessions.json` её нет.
Выход из приложения или Update посреди такого Run-а теряет сообщения человека без следа. Найдено чтением кода,
запуском не воспроизведено.

Очередь, которая стояла в самой Session, 298 уже сохраняет: она ждёт конца Run-а и возвращается придержанной.

## Что делаем

Отложенная очередь попадает в запись живых Session-ов так же, как очередь под Run-ом, и после перезапуска возвращается
той же дорогой: на hold, в прежнем порядке, один раз. Если есть обе, порядок тот, в котором человек писал.

## Готово, когда

- [ ] Contract test сначала воспроизводит потерю: Start now при непустой очереди, выход, запуск, конец Run-а.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts test/unit/live-sessions.test.ts test/contract/continuity.test.ts --repeats 9` exit 0 · mac - · 9312ed3f20a3480e5b447951f8d0b3e6734f909b
- [ ] Contract test: очередь вернулась на hold один раз, в прежнем порядке, также после второго перезапуска.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts test/unit/live-sessions.test.ts test/contract/continuity.test.ts --repeats 9` exit 0 · mac - · 9312ed3f20a3480e5b447951f8d0b3e6734f909b
- [ ] Contract test: без выхода поведение прежнее; Run, который закончился до выхода, вторую копию не оставляет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts test/unit/live-sessions.test.ts test/contract/continuity.test.ts --repeats 9` exit 0 · mac - · 9312ed3f20a3480e5b447951f8d0b3e6734f909b
- [ ] Mutant-ы (не пишется; возвращается дважды; порядок обратный) — test-ы красные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/app-orchestrators-set-aside.test.ts test/unit/live-sessions.test.ts test/contract/continuity.test.ts --repeats 9` exit 0 · mac - · 9312ed3f20a3480e5b447951f8d0b3e6734f909b
- [ ] `docs/features/sessions.md` говорит об этом случае.
  - evidence: commit pass · fix: the queue Start now puts aside survives a quit of worfy · - - · 9312ed3f20a3480e5b447951f8d0b3e6734f909b
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3291 · - - · 46af43f177b675a45fd91136cdcf6d025939be43

## Где в коде

- `src/main/agent/orchestrator.ts` — `entry.kept`
- `src/main/agent/live-sessions.ts`
- `src/main/agent/continuity.ts` — `runQueuesApart`

## Итог

Потеря подтверждена: до правки contract test показал пустую очередь после выхода в Run-е (7 из 8 первых test-ов красные, восьмой
проверяет поведение без выхода и был зелёным).

- Orchestrator сообщает об отложенной очереди (`setAside`, `src/main/agent/orchestrator.ts`), а `src/main/agent/live-sessions.ts`
  пишет её отдельной ждущей записью на hold: без Run-а, `idle`, `paused`. `src/main/agent/continuity.ts` такую запись уже понимает, в нём
  изменён только комментарий. Соединяет их одна строка в `src/main/agent/app-orchestrators.ts`, файле вне «Где в коде» (разрешил
  Orchestrator); без неё test-ы красные.
- **Прежняя и новая версии.** Формат `live-sessions.json` не менялся. Такую запись пишет и читает уже и прежняя версия (очередь
  Orchestrator-а, в котором человек работал на паузе), поэтому она вернёт очередь так же, один раз. На Node такая запись всегда
  одна: из двух чтение взяло бы первую. Файл прежней версии читается как раньше.
- **Момент выхода.** До первого prompt-а Run-а, в его turn-е, после его конца до возврата Session: очередь возвращается один раз.
  Запись меняется в том же синхронном шаге, что и очередь Session, поэтому ни одна записанная версия файла не содержит сообщение
  дважды и ни одна его не теряет (test смотрит каждую). Второй выход в том же Run-е тоже покрыт.
- **Обе очереди.** Порядок такой, в каком человек писал: ждавшая с прежнего перезапуска, отложенная Start now, набранная во время Run-а.
- **Вложения, Masking, «Send as is».** Без выхода возвращается само сообщение со всем этим. После выхода — как у любой очереди: текст и
  файлы уже замаскированы при отправке и такими остаются, от картинок остаётся notice с их числом, значение «Send as is» остаётся
  placeholder-ом. Хранить его в файле нельзя: это секрет.
- **Собственные сообщения worfy** («continue» после Update, Auto-continue) из отложенной очереди в запись не идут: после перезапуска
  они выглядели бы как сообщения человека. Прочие отправители таких сообщений в очередь их не оставляют.
- Отложенная очередь теперь хранится по Project-у, а не в записи об открытом Orchestrator-е. Если Session Run-а закрылась сама или
  не запустилась для человека или отказалась от очереди, очередь получает следующая Session, один раз; раньше она пропадала и без
  выхода. Project, убранный из списка, свою отложенную очередь теряет, как и очередь Session, даже если Session Run-а уже закрылась.

Известные ограничения:

- В очереди самой Session собственные сообщения worfy без id Run-а по-прежнему пишутся как обычные (ограничение из `audit-2026-12-21` 14).
- Start now, нажатый, пока Session прошлого Run-а ещё ждёт возврата, оставляет очередь человека на hold в Session нового Run-а. На main
  так же, проверено пробой; ничего не теряется и не удваивается, в том числе при выходе.
- Project убран из списка посреди Run-а: его папка данных к этому моменту недоступна (`dirOf` бросает), поэтому файл остаётся. Если
  Project добавлен снова и открыт в том же запуске worfy, файл очищается и очередь не возвращается. Если worfy вышел раньше, а Project
  потом снова в списке, следующий старт вернёт очередь на hold. Так же на main с обычной очередью Session.

gate fast не запускался: полный run делает CI.
