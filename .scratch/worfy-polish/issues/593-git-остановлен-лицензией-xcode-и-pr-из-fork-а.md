# 593: git остановлен лицензией Xcode, и PR из fork-а не принимается за свой

Type: task
Status: done 2026-12-30T05:32Z
PR: #3666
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
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/health-git-row.test.ts test/unit/xcode-license-toast.test.tsx test/contract/first-run-checks.test.ts test/contract/git-environment.test.ts test/contract/harness-migrate.test.ts test/contract/github-prs.test.ts test/unit/acceptance-stable-line.test.ts test/contract/flight-recorder-github.test.ts test/contract/work-track-github.test.ts test/unit/schedule-run-lines.test.ts test/contract/pr-inbox.test.ts` exit 0 · mac - · a9be5d679703d40366b70cb9723dce8dd3a278b2
  - evidence: test-run pass · `bash harness/bin/tests/machine-check.test.sh` exit 0 · mac - · a9be5d679703d40366b70cb9723dce8dd3a278b2
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <file> --repeats 9`, each alone: test/contract/github-prs.test.ts, flight-recorder-github, flight-recorder-service, health-git-row, ticket-path-reader, work-track-github, test/unit/acceptance-stable-line.test.ts, autopilot-run exit 0 · mac - · 70e4c32dcc16224ca3ec766d2422d57059b28c10
  - evidence: test-run pass · `node scripts/vitest-electron.mjs <file> --repeats 3`, each alone: test/contract/flight-recorder-github.test.ts, flight-recorder-service, ticket-path-reader, github-prs, test/unit/acceptance-stable-line.test.ts exit 0 · mac - · 183034b645e6d101f29737035a81bf67b289140d
  - evidence: review pass · PR #3661 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Проверено поиском, что других вызовов git с окружением worfy целиком не осталось, или они названы в «Итог» с причиной.
  - evidence: commit pass · worfy-polish/593: git of worfy never goes to the repository a GIT_DIR of the shell names · - - · 07ac64059
  - evidence: review pass · PR #3661 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] Страницы `docs/features` и русские верны.
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · a9be5d679703d40366b70cb9723dce8dd3a278b2
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 70e4c32dcc16224ca3ec766d2422d57059b28c10
  - evidence: test-run pass · `node scripts/check-feature-docs.mjs` exit 0 · mac - · 183034b645e6d101f29737035a81bf67b289140d
  - evidence: review pass · PR #3661 · - - · 8dfb921d7353ef90da35be25539f0415c32baa3e
- [ ] CI PR-а зелёный.

## Итог

- **До кода.** Один запрос qmd: ticket 549 (список мест, где git получает окружение worfy), 522 (PR из fork-а у строки PR inbox только по `PR:`), 578 (git под аккаунтом Project-а). ADR или урока, который запрещал бы решение ниже, нет.
- **Лицензия Xcode.** Строка git в Setup check и такая же строка `bin/machine-check` говорят «git is stopped by the Xcode license» и дают `sudo xcodebuild -license accept` с пояснением, что команда принимает лицензию Apple. В каждом окне одно сообщение с «Copy command» и «Open Health». Сам worfy ничего не запускает и не принимает.
  - Отказ узнаётся по словам `xcodebuild -license`, без сравнения кода 69: первая строка ответа у разных версий Xcode своя, команда одна.
  - Сообщение появляется, когда на отказ натолкнулось чтение workflow или fetch, и уходит, когда git снова ответил или окно получило фокус. Таймера нет. Удачный fetch отказа не снимает: он идёт по PATH терминала, где git может быть другой. Закрытое не возвращается, пока git в промежутке не заработал.
  - worfy, открытый из Finder, берёт git из PATH системы, а Setup check спрашивал git из PATH терминала. На macOS строка теперь спрашивает оба, иначе она говорила бы «ok», когда git Xcode стоит.
- **Окружение git.** Пять мест ticket-а переведены на `gitEnv` из `workflow/main-ref.ts`. `restore.ts` — script, который запускает и сам человек, поэтому фильтр стоит в его тексте.
  - Рядом нашлись ещё четыре: `harness/migrate/apply.ts` (с `GIT_DIR` перенос Harness действительно делал commit в чужом репозитории), git запусков Schedules (`schedules/run.ts`), сборка Update (`update/build.ts`: `checkout --force` и `clean -fdx`) и git identity в Setup check. Исправлены здесь же.
  - Оставлены: `terminal-ai/git-branch.ts` — запасной вопрос именно для shell-а с `GIT_DIR`, ему нужен этот репозиторий; `agent/auto-approve/run-approval.ts` — судит команду в окружении самого агента и отдельно проверяет `GIT_DIR`; `git --version` в Setup check — репозиторий не читает. `github/account-git.ts` добавляет к окружению, которое ему дали. Остальные вызовы в `src/main` уже без этих переменных.
- **PR из fork-а.** Одно правило в новом `src/main/github/own-pull.ts`, им пользуются все пять мест ticket-а. Аккаунт Project-а — тот, под которым worfy запускает gh (`gh api user`); его спрашивают, только когда встретился PR из fork-а.
  - PR, который Ticket называет строкой `PR:`, принадлежит ему и из чужого fork-а. Правило то же, что в PR inbox: проверка строки вынесена из `ticketOfRow` в общую `ticketNaming` (`shared/pr-inbox/rows.ts`), ею пользуются badges, Pipeline, снимок для Card, Run history, путь Ticket-а и Work track. Строка Stable copy и раньше сначала брала `PR:`. Поэтому badges такой PR не выбрасывают, а отмечают (`foreignFork`), и имя ветки его ни к чему не привязывает; journal Autopilot-а его комментарии не берёт.
  - Отказ `gh api user` оставляет логин, известный раньше. Вопрос задаётся не больше раза за чтение. Если логин не был известен никогда, причина стоит там, где экран её показывает: на доске Pipeline (`branchErrors`), «GitHub did not answer» в Run history и на пути Ticket-а, gap на Work track, «GitHub did not answer» в строке Stable copy.
  - Чужой PR ничего не отнимает у других. Причину получает только ветка, на которой нет своего PR (и PR, названного строкой `PR:`), а PR остальных веток остаются: так в Run history, на пути Ticket-а, при чтении Epic-а и в строке Stable copy. В Run history у такого Ticket-а стоит прежняя подпись «GitHub did not answer», а причина — в поле «Source note»; новых надписей нет.
  - Счёт влитых строк в Insights ждёт, пока влитый PR из fork-а нельзя отличить: пропущенный один раз PR не посчитался бы никогда. Открытый PR из fork-а счёт не задерживает.
  - Поиск PR по ветке брал один самый новый. Если он из чужого fork-а, поиск повторяется с пределом 10, иначе чужой PR прятал бы свой.
  - Work track оставляет чужой влитый PR и его CI на шкале, но без Ticket-а: PR влит в этот Project. Run history не берёт и CI run-ы тех commit-ов, которые есть только в чужом PR; если посторонний взял в fork нашу ветку и продолжил, CI своего PR остаётся.
  - В строке PR inbox появилось необязательное поле `headOwner`; строка от Linked machine старой сборки читается как прежде.
- **Страницы.** `onboarding.md`, `gate-and-github.md`, `acceptance.md`, `schedules.md`, `flight-recorder.md`, `work-track.md` и русские.
- **Известные границы.** На GitHub Enterprise Server собственный fork не узнаётся: `gh api user` отвечает за github.com. Fork организации своим не считается. Больше десяти чужих PR с тем же именем ветки закрывают свой. Свой влитый PR теряется, если fork потом удалён: gh не говорит, чей он был (строка `PR:` его возвращает). После смены аккаунта Project-а прежний логин держится до 5 минут, а при отказе gh — до первого ответа. Run history ищет PR по ветке Ticket-а: чужой PR с другим именем ветки туда не попадёт и по `PR:`. У запусков Schedules строки `PR:` нет, там решает только fork. Окно старой сборки на Linked machine отметки `foreignFork` не знает и показывает такой PR по ветке, как раньше. Голая строка `PR: #N` у Ticket-а с двумя строками `Repo:` привязывает PR с этим номером из обоих репозиториев. Имя в `Repo:`, которое не совпадает с именем на GitHub, по голой строке `PR:` ничего не привязывает (так же было в PR inbox). Если token никогда не сможет спросить `gh api user`, Project с влитым PR из fork-а останется без влитых строк в Insights, а Ticket с одним только PR из fork-а — с «GitHub did not answer». Кнопки Retry у такого Ticket-а в Run history нет: она есть, когда GitHub не ответил всему Run-у; спросить снова — открыть Run ещё раз.
- **Не проверено.** Настоящая лицензия Xcode, настоящий GitHub с fork-ом, Windows, e2e, окно Electron (снимки сообщения в обеих темах сделаны в браузере), gate fast (весь набор test-ов на этом Mac агентам запрещён).
- **После review.** Исправлены две находки med (отказ `gh api user` стирал логин; PR коллеги из fork-а терялся и при строке `PR:`) и две low (CI своего PR, commit-ы которого взяли в fork; fetch другим git снимал отказ). Каждое правило сломано по одному, 19 раз, и каждый раз краснел его test. Второй review нашёл med, внесённый этой правкой: пока логин не был известен, один чужой PR на одной ветке отнимал GitHub у всего чтения. Исправлено вместе с low о счёте Insights; ещё 12 правил сломаны по одному, test краснел у одиннадцати, для двенадцатого (строка Stable copy спрашивает снова) test дописан и тоже краснеет.
- **Test-ы на этом Mac.** 121 файл test-ов, которые берут изменённые модули, прогнан по одному, все зелёные. Восемь файлов, которые в первом круге были красными, потому что ждут событий файлов, теперь зелёные; один test в `results-list` раз не дождался события за 45 секунд, следующий запуск файла зелёный.
