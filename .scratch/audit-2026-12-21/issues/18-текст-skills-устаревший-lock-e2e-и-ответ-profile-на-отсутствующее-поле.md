# 18 — Текст skills: устаревший lock e2e оставлен библиотеке; ответ `profile` на отсутствующее поле назван верно

Type: task
Status: done 2026-12-22T04:39Z
PR: #3248
Branch: audit-2026-12-21-18
Blocked by: —
Source: [spec.md](../spec.md), раздел «Текст skills и агентов», находки skills-4, skills-5

Кто: агент. Глубина review — `low`. Важность: LOW (обе перечитаны, перекрёстной проверки не было).

## Что происходит

- `harness/skills/ship-ticket/implementer-e2e.md:22` — цикл ожидания lock-а e2e: `[ $(( $(date +%s) - m )) -gt 1800 ] &&
  rmdir "$L"`. Lock, который пишет gate, содержит `holder.json` (`harness/lib/e2e-lock.cjs:11`, `:136`), так что
  `rmdir` всегда падает, и implementer уходит с exit 75 (безопасный исход). Поправить через `rm holder.json` нельзя:
  это отобрало бы lock у живого `gate full`, который идёт дольше 30 минут; `e2e-lock.cjs:156` перед удалением проверяет,
  жив ли держатель, а этот цикл — нет.
- `harness/skills/epic-wave/step-4-land.md:110` — «the field missing, or `null`: `profile --field` prints `null` with
  exit 0». На деле отсутствующее поле — exit 4 и пустой вывод (`harness/bin/profile:539`); `null` с exit 0 — только у
  поля со значением null (`:541`).

## Что делаем

1. `implementer-e2e.md`: цикл с `rmdir` убрать; lock берёт и отпускает `e2e-lock.cjs` — одной командой, с пределом
   ожидания 2 min; он же забирает устаревший lock (поправлено после review, причина — в «Итог»).
2. `step-4-land.md:110`: «missing → exit 4, empty output; `null` → `null`, exit 0; both mean no ci_check».

## Готово, когда

- [ ] Test текста: `implementer-e2e.md` не содержит `rmdir` lock-а и берёт lock через `e2e-lock.cjs`; живой держатель
  сохраняет lock, lock мёртвого pid и старую пустую папку забирает ровно один ждущий, свежую пустую папку ждут.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/e2e-lock.test.ts --repeats 9` exit 0 · mac - · edccd192efd637074e9b6ded31e070fba6f7a409
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · edccd192efd637074e9b6ded31e070fba6f7a409
  - evidence: review pass · PR #3221 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] Test текста: `step-4-land.md` называет exit 4 для отсутствующего поля.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · edccd192efd637074e9b6ded31e070fba6f7a409
  - evidence: review pass · PR #3221 · - - · fa1c0f942c29b69dd6bd1955cfc3b05ecf07b5f3
- [ ] gate fast зелёный.

## Тесты

- `harness/bin/tests/epic-wave-ship-ticket.test.sh` — пункты 1, 2 (extend).
- `test/contract/e2e-lock.test.ts` — пункт 1, поведение lock-а (новый); `harness/bin/tests/agents-text.test.sh` — команда
  из текста, выполненная в bash и zsh (extend).

## Где в коде

- `harness/skills/ship-ticket/implementer-e2e.md` — ожидание lock-а e2e
- `harness/lib/e2e-lock.cjs` — lock как команда `run`, предел ожидания, снятие старого lock-а под token-ом
- `harness/skills/epic-wave/step-4-land.md` — чтение `ci_check`
- `harness/bin/tests/epic-wave-ship-ticket.test.sh` — test-ы текста

## Итог

- **Поправка к постановке.** «`rmdir` всегда падает» верно только для lock-а с `holder.json`. Прерванный implementer
  оставлял пустую папку, и её цикл снимал. Первый вариант правки (убрать `rmdir`, старый lock снимет `wave-gate`)
  review отклонил: при `workflow.merge_gate: null` `wave-gate` не запускается, и пустая папка останавливала бы e2e всех
  следующих implementer-ов без конца, а ADR-0050 и ADR-0108 обещают, что lock старше 30 минут забирает следующий запуск.
- `harness/skills/ship-ticket/implementer-e2e.md` — вместо shell-цикла одна команда:
  `node …/lib/e2e-lock.cjs run <lock> --wait 120 -- <команда>`. Она заменяет всю команду lock-а из `rules.md` (цикл,
  фоновый `touch`, `trap`).
- `harness/lib/e2e-lock.cjs` — вызов `run`: берёт lock, гоняет команду, отпускает lock, выходит с её кодом; не дождался —
  строка `e2e: deferred to gate full: …` и exit 75. У `lock()` появился предел ожидания `wait`; `wave-gate` и
  `gate-failures rerun` его не задают и ждут, как раньше.
- **Два держателя сразу** (нашёл review): старый lock снимался по возрасту без takeover token-а, и второй ждущий мог
  снять lock, который первый только что взял. Теперь старый lock снимается под тем же token-ом, что и lock мёртвого
  pid, и только если mtime папки тот же, что был при проверке. Папка, которую удалить нельзя, теперь ждётся, а не
  проверяется по кругу.
- `harness/skills/epic-wave/step-4-land.md` — отсутствующее поле: exit 4 и пустой stdout; `null`: печать `null`, exit 0.
- `docs/features/autopilot-faults.md` — lock прерванного implementer-а забирает следующий, кто берёт lock: e2e другого
  implementer-а или `wave-gate`, если он есть у Project-а.
- **Осталось:** `rules-local-e2e.md` Profile-а worfy (вне репозитория) описывает прежний цикл «шесть `sleep 20`» и
  «остальная команда та же»; его `trap` с `rmdir` вокруг новой команды мог бы снять чужой lock.
