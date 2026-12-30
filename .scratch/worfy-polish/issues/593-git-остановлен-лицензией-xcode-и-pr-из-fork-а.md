# 593: git остановлен лицензией Xcode, и PR из fork-а не принимается за свой

Type: task
Status: open
Blocked by: None — can start immediately
Source: случай 2026-12-30 (Xcode обновился сам, git перестал отвечать); остатки review 549 и 522 (строки перечитать перед правкой)

Кто: агент. Глубина review — `medium` (git запускают все).

## Что случилось

- Xcode обновился сам, и каждый вызов git на этом Mac отвечал кодом 69: «You have not agreed to the Xcode license agreements. Please run 'sudo xcodebuild -license' …». Settings → Setup check в `src/main/first-run/checks.ts` (`NO_COMMAND_LINE_TOOLS`) этого
  ответа не знает и советует «Reinstall it». Остальные экраны показывают вместо причины пустые данные или общую ошибку.
- git получает всё окружение worfy: `src/main/autopilot/origin.ts` (`git`, `runGit`), `src/main/harness/migrate/restore.ts` (`git`), `src/main/harness/migrate/profiles.ts` (`gitTopLevel`), `src/main/assistant/session/facts-app.ts` (`originOf`),
  `src/main/work-track/ticket-status.ts`. `GIT_DIR` или `GIT_WORK_TREE` из shell-а человека направит вызов в чужой репозиторий. Как это сделано в других местах — ticket 549.
- PR ищут по имени ветки, а ветка с таким же именем в чужом fork-е тоже подходит: `src/main/github/prs.ts`, `src/main/acceptance/stable-line.ts`, `src/main/flight-recorder/github.ts`, `src/main/work-track/github.ts`, `src/main/schedules/run.ts`.

## Что получает человек

git остановлен лицензией — worfy говорит это прямо и даёт команду, которую надо выполнить в терминале. Сам worfy лицензию не принимает и `sudo` не запускает. Чужой PR с тем же именем ветки не становится PR-ом Ticket-а.

## Решения

- Команда для человека — `sudo xcodebuild -license accept`; рядом сказано, что она принимает лицензию Apple. Setup check и одно сообщение на окно, а не по одному на каждый экран. Прошло — сообщение уходит само.
- PR считается своим, если он не из fork-а (`isCrossRepository: false`). Человек сам работает из своего fork-а — его PR остаётся своим, когда владелец fork-а — аккаунт этого Project-а. Поля, которого старый gh не отдал, не хватает — прежнее поведение.

## Готово, когда

- [ ] Test на каждый пункт, красный без исправления; ответ git взят дословно из «Что случилось».
- [ ] Проверено поиском, что других вызовов git с окружением worfy целиком не осталось, или они названы в «Итог» с причиной.
- [ ] Страницы `docs/features` и русские верны.
- [ ] CI PR-а зелёный.
