# 308 — Черновик и очередь, попавшие в другую Session, не теряют значения Masking

Type: task
Status: claimed 2026-12-23T01:38Z
Branch: worfy-polish/308
Blocked by: 306
Source: чтение Masking на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `medium`.

## Что происходит

Черновик хранится по Node (`src/renderer/session/drafts.ts`), таблица Masking — по id Session. Когда на Node приходит
другая Session, placeholder из черновика ничего не значит, а новая Session выдаёт тот же номер другому значению.

1. Вставить в поле Orchestrator-а текст с `alice@example.com` (уровень с Contacts), не отправлять. Нажать «New Orchestrator
   Session» или дождаться новой Session под следующую Wave. Вставить `bob@example.com`: он тоже `‹EMAIL_1›`. С «Send as is»
   модель получает bob вместо alice.
2. То же у новой Session, где ещё не было хода, после перезапуска worfy: Node запоминает id только на `init`.
3. Очередь (`adoptQueue`): сообщение прежней Session с `‹EMAIL_1›` (alice) уходит в новую, и следующее сообщение с
   `‹EMAIL_1›` там значит bob. Модель считает их одним человеком.

Путь 3 и таблица показаны test-ом на уровне Session, путь через Node и поле прочитан по коду: начать с красных test-ов.

## Что делаем

Новая Session того же Node начинает с копии таблицы прежней, как fork в 304 (`copyTable`). Для Session без хода Node
должен найти её таблицу после перезапуска. Чистка таблиц (`pruneWithoutHistory`) не удаляет таблицу, пока на неё
ссылается черновик Node. Если выбран другой путь, причина — в «Итоге».

## Готово, когда

- [ ] Contract test-ы на пути 1, 2 и 3, на Claude Code и на Codex: значение черновика и очереди прежнее, у нового значения новый номер.
- [ ] «Send as is» отдаёт модели то значение, которое человек видел в поле.
- [ ] Новая Session, у которой не было ни черновика, ни очереди с placeholder-ами, начинает как сейчас, или в «Итоге» сказано, почему иначе.
- [ ] Mutant-ы красные: таблица не копируется; чистка удаляет таблицу живого черновика.
- [ ] `docs/features/masking.md` говорит, что происходит с черновиком и очередью при смене Session.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/agent/orchestrator.ts`, `src/main/agent/session.ts` — `adoptQueue`
- `src/main/agent/node-sessions.ts` — id Session на Node
- `src/main/masking/store.ts` — `copyTable`, `pruneWithoutHistory`
- `src/renderer/session/drafts.ts`
