# 497 — Auto-approval: четвёртый режим All отвечает «да» на каждый запрос разрешения

Type: task
Status: done 2026-12-26T18:29Z
PR: #3514
Branch: worfy-polish/497
Blocked by: None — can start immediately
Source: решение владельца 2026-12-26: «давай добавим для auto-approve 4 режим который бы аппрувил прям вообще все реквесты, для юзеров которые понимают ответственность»; жалоба тестера в тот же день: в обычной Session worfy часто показывает карточку Allow на bash-команды и ждёт; [ADR-0098](../../../docs/adr/0098-approval-policy.md)

## Что происходит и что делаем

Сейчас у Auto-approval три положения: Off, Shadow, On. Все три действуют только в Session без человека (Autopilot, Schedules). В обычной Session каждый запрос разрешения ждёт карточки. Делаем четвёртое положение, **All**: worfy отвечает «да» на каждый запрос разрешения.

1. **Где действует.** Во всех Session-ах Project-а на этой Machine: ручных, их Subagent-ах, Run-е Autopilot-а, Schedules; Claude Code и Codex. Режим читается при каждом запросе. Не прочитался — отвечаем как при Off.
2. **Что получает «да».** Каждый запрос разрешения Vendor-а: `canUseTool` Claude Code (в том числе `ask` от Harness guard в ручной Session и вызов MCP tool-а Integration), approval и MCP elicitation Codex-а, вопрос scheduled run-а о push (`judgePush` → `ask`). Approval policy в All не решает: её hard deny и park здесь не действуют. Ответ — на один запрос: ни `updatedPermissions`, ни `acceptForSession`, список «Always allow» не меняется.
3. **Что остаётся человеку.** Вопросы с вариантами (AskUserQuestion), подтверждение плана (ExitPlanMode), карточка `profile_propose`, вопрос Card-а (`session.ask`), ввод, который MCP server просит у человека. Это выбор, а не разрешение. В Session без человека они отвечаются как при On сегодня.
4. **Что остаётся отказом.** Отказ hook-а (Harness guard с `deny`, `judgePush` → `refuse`) — не запрос, All его не снимает. Merge только через `land` остаётся.
5. **Включение.** All — четвёртая позиция той же группы в меню Modes. Выбор открывает одно подтверждение своими компонентами worfy: что будет разрешено без вопроса (команды, запись вне Project-а, push, вызовы Integration-ов), в каких Session-ах, и что отменить сделанное worfy не сможет. Cancel оставляет прежний режим. Переход с All на другую позицию — без вопроса. Off остаётся режимом по умолчанию. Debugging port и Node inspector держат Off, как для On; окно на Linked machine меняет режим той Machine по прежним правилам доступа.
6. **Уже открытые карточки.** Включение All отвечает «да» на открытые карточки разрешений этого Project-а (и на park Run-а); вопросы и планы остаются открытыми.
7. **Видно, что разрешено.** В Run-е и Schedule — строка Journal `auto-approval` с режимом `all` и исходом `allow`; сводка Run history и строка в чате считают её. В ручной Session разрешённый запрос виден в transcript-е у своего вызова. Пока режим All, кнопка Modes показывает это отличимо от On.
8. **Старые копии.** Прежняя версия worfy, которая встретила `all` в `app-settings.json`, действует как Off для этого Project-а и не теряет остальных настроек. Проверить, как читает сегодняшний код; если он отбрасывает весь файл, хранить режим All так, чтобы этого не было. То же для строки Journal с новым режимом и для Linked machine со старой версией.

ADR-0098 получает Amendment с датой 2026-12-26: решение владельца, что именно меняется (пункты «Attended Session-ы не меняются», «ослабить hard deny нельзя никаким режимом», отклонённый вариант «одобрять всё»), и чего All не снимает.

## Готово, когда

- [x] Test-ы на пункты 1–8, красные без новой ветки кода: Claude Code и Codex; ручная Session, её Subagent, Run, Schedule.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/approve-all.test.ts test/contract/auto-approve-claude.test.ts test/contract/auto-approve-codex.test.ts test/contract/auto-approve-setting.test.ts test/contract/schedule-claude-push.test.ts test/unit/transcript-approved.test.tsx test/unit/modes-menu.test.tsx` exit 0, 33 mutants red · mac - · 18395d924c8470f3d6af5b60cc7afaa0c42d7496
- [x] Test-ы, что вопрос, план, `profile_propose`, `session.ask` и отказ hook-а в All ведут себя как раньше.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9 test/contract/approve-all.test.ts test/contract/profile-propose-session.test.ts test/contract/card-api.test.ts test/contract/schedule-claude-push.test.ts` exit 0 · mac - · 18395d924c8470f3d6af5b60cc7afaa0c42d7496
- [x] Off, Shadow и On ведут себя как раньше: прежние test-ы зелёные без правки их ожиданий.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` over 340 test files of the touched modules and their callers exit 0; the changed expectations are listed in «Итог», item 2 · mac - · 6fe6ad67776cc8362f7c4efacbcb678c2411adc8
- [x] Агент не может включить All сам: ни Profile, ни Card API, ни tool-ы worfy его не меняют (test).
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/approve-all.test.ts` exit 0 · mac - · 18395d924c8470f3d6af5b60cc7afaa0c42d7496
- [x] Подтверждение и группа собраны из `src/renderer/theme/`; снимки меню и подтверждения приложены к отчёту, если их можно снять без Electron.
  - evidence: commit pass · feat(modes): All in the Modes menu, one question before it, a mark in the transcript (worfy-polish 497) · - - · 763feca30bd7daf6f5be95751c043045e14f9be8
- [x] Amendment в ADR-0098; страницы `docs/features/` (auto-approval, orchestrator-modes, sessions, schedules, vendors) и `docs/guide/` говорят то же, что код; `node scripts/check-feature-docs.mjs` exit 0.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 18395d924c8470f3d6af5b60cc7afaa0c42d7496
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3512 · - - · 702a7b82944f80dc6bf6b0b93ad413ff8efa87e4

## Где в коде

- `src/shared/settings/app-settings.ts` (`AUTO_APPROVAL_MODES`, `autoApprovalOf`), `src/main/settings/store.ts`, `src/main/ipc/auto-approve.ts`
- `src/main/agent/auto-approve/mode.ts`
- `src/main/vendors/claude/session.ts` (`claudeCanUseTool`, `unattendedCanUseTool`), `src/main/vendors/claude/push-guard.ts`
- `src/main/vendors/codex/session.ts` (`judged` и ветка ручной Session)
- `src/main/schedules/approval.ts`, `src/main/autopilot/run.ts` (`approvalMode`)
- `src/shared/agent/auto-approval.ts`, `src/shared/autopilot/` (journal, checkpoint, auto-approval-summary)
- `src/renderer/session/composer/Modes.tsx`, `src/renderer/session/modes/auto-approval.ts`, `src/renderer/flight-recorder/DetailPanel.tsx`

## Чего не делаем

Режим для всей Machine или по умолчанию для новых Project-ов, поле в Profile, правка правил Harness guard, изменение политики в On, показ `decisionReason` на карточке.

## Итог

Место одно: `PermissionGate.approveAll` в `src/main/agent/permissions.ts`. Через gate Session-а идёт каждый запрос обоих Vendor-ов; `ask()` начинает с него, а driver-ы спрашивают его первым в Session без человека. Режим Session получает снаружи (`sessionApprovesAll` в `src/main/agent/app-registry.ts`), при каждом запросе; ошибка чтения — как Off.

Где ticket и код расходятся:

1. **Schedule не пишет строк Journal `auto-approval`** ни в одном режиме, такого Journal у него нет. В All разрешённое видно только отметкой `auto-approved` в transcript-е Session-а этого run-а, и только в окне, которое было открыто.
2. **Пункт 3 «Готово, когда»: прежние ожидания поправлены только там, где перечислены позиции меню или стоят его слова.** Ожидания об ответах в Off, Shadow и On, о Journal и о счётчиках этих трёх режимов не менялись. Что изменилось и почему:
   - `test/unit/modes-menu.test.tsx`: список позиций стал из четырёх, и сочетаний состояний кнопки стало 45 вместо 36, потому что позиций четыре;
   - там же слова у позиций: «Refuse every request», «Refuse, and log what would pass», «Answer by the Approval policy» стали «In runs: refuse every request», «In runs: refuse, log what would pass», «In runs: answer by the Approval policy»: рядом с All надо видеть, где режим действует;
   - там же и в `test/e2e/auto-approve.spec.ts`: «to choose Shadow or On.» стало «to choose Shadow, On or All.»; в e2e ещё и список недоступных позиций.
3. **Запрос Codex-а на дополнительные права sandbox** (`item/permissions/requestApproval`) worfy всегда отклонял ошибкой. В All он получает то, что просил, до конца хода; в других режимах ошибка осталась. На живом Codex не проверено.
4. **`fileChange` Codex-а с `grantRoot`** в All принимается, и по смыслу Codex-а это действует до конца Session-а: другого «да» на него нет. Уже открытая park-карточка такого запроса при включении All остаётся, на ней нет Accept.
5. **`docs/guide/` нет**, текст поправлен в Topic-е Guide (`src/renderer/guide/topics/autopilot/`).
6. Отметка в transcript-е живёт только в открытом окне. Закрытое и открытое снова окно её теряет, Schedule без окна её не оставляет, в истории из файла её нет. Хранилище для неё не делали.
7. Прежняя worfy: `all` в `app-settings.json` — Off для этого Project-а, остальное цело; строку Journal она пропускает. В Run history решения All едут в отдельном поле `all`, иначе старое окно Linked machine отказалось бы от всего run-а. Окно со старой worfy показывает режим как недоступный, а включить All на Machine со старой worfy нельзя: toast говорит, что её надо обновить.
8. **Счётчики All** в чате и в Run history считают и ответы политики: вопрос и план в Run-е идут к ней и в All. Отказы и park названы, только если были: «Auto-approval All: allowed 1, denied 2».
9. **Product Session**: запись вне её папки в All получает «да», один раз, список папок не растёт. В её чате об этом отдельная строка: tool, путь и `auto-approved`.
10. Разрешения не занимают место в истории: store держит id разрешённых вызовов рядом с лентой из 5000 событий, а не в ней (`src/renderer/session/approved-calls.ts`).

Проверено без Electron: меню, подтверждение, строка в чате Product Session и удержанный Enter в headless Chromium, обе темы. Не проверено: живые Claude Code и Codex, e2e, Windows и Linux, gate fast.
