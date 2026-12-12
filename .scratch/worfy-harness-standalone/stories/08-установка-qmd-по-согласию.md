# Code story — worfy-harness-standalone 08: Установка qmd по согласию без приложения; её шаг в CI job

Kind: pr · Epic: worfy-harness-standalone · Ticket: 08 · PR: - · Language: ru

## 1. Что было не так

qmd (локальный поиск по документам Project-а) ставило только приложение, на экране First run. Человек, который ставит
Harness без приложения, не мог поставить qmd по согласию, а `harness/skills/qmd/SKILL.md` говорил агенту, что qmd
ставит worfy. Ticket добавляет скрипт установки после вопроса о моделях, говорит прямо, что без qmd поиск идёт
grep-ом, и даёт шаг в CI job `harness-standalone`.

- Требование: [Что происходит](../issues/08-установка-qmd-по-согласию.md#что-происходит)

## 2. Без ответа — только вопрос

Code: `harness/bin/qmd-install:77-88` · key lines: 78, 80, 87

```js
if (flags.size === 0) {
    const total = models.reduce((sum, uri) => sum + q.MODEL_BYTES[uri], 0)
    say("qmd is the local search over the documents of your projects. The Harness works without it: its search then goes through grep.")
    say(`Installing it runs: npm install -g ${PINNED} (it needs node 22.14 or newer).`)
    say(`Its models, ${(total / 1e9).toFixed(1)} GB in all, are downloaded into ${path.join(q.cacheDir(), "models")}:`)
    for (const uri of models) say(`  ${uri} (${mb(q.MODEL_BYTES[uri])})`)
    say("Answer with one of:")
    say(`  ${SELF} --yes [<profile>...]               install qmd, download the models, add the collections of the profiles`)
    say(`  ${SELF} --yes --no-models [<profile>...]   install qmd without the models: search by words only`)
    say(`  ${SELF} --no                               no qmd: the Harness searches with grep`)
    process.exit(3)
}
```

- Что делает: запуск без ключа печатает закреплённую версию, модели с размером каждой и суммой и три ответа; ничего не
  запускает и не пишет, exit 3.
- Почему здесь: Ticket требует установку «только после вопроса о скачивании моделей». Ответ — ключ, а не ввод с
  клавиатуры: агент передаёт ответ человека, и shell test проверяет оба пути; почему вопрос не интерактивный, в
  Ticket-е не записано — это выбор, названный в «Итог».
- Без него: запуск без ключа поставил бы qmd без согласия.
- Требование: [Что строить](../issues/08-установка-qmd-по-согласию.md#что-строить), пункт 1
- Риски и пробелы test-ов: размеры моделей — снимок файлов приложения (`QMD_MODELS`); contract test держит их
  равными, но не сверяет с настоящими файлами моделей.

## 3. «Нет» — ничего не ставится, поиск назван grep-ом

Code: `harness/bin/qmd-install:90-97` · key lines: 91, 96, 97

```js
if (flags.has("--no")) {
    say(`qmd-install: nothing installed, no model downloaded. The Harness works without qmd: the search of the Harness goes through grep (${q.GREP_FALLBACK}).`)
    process.exit(0)
}

// --- 1. node ------------------------------------------------------------------------------
const tooOld = q.nodeTooOld()
if (tooOld) die(1, `${tooOld}; nothing installed: install a newer node and run this again`)
```

- Что делает: `--no` выходит с 0, ничего не ставя и не записывая, и прямо говорит, что поиск идёт grep-ом. Для
  `--yes` первым идёт node: на node ниже 22.14 qmd падает молча, поэтому npm не запускается.
- Почему здесь: пункт 2 Ticket-а — «без согласия Harness работает на grep и прямо говорит» об этом. `--no` не пишет
  файл согласия: без ответа `downloaded` `qmd-mcp` и так не стартует, а `skipped` затёр бы прежнее согласие.
- Без него: человек, который отказался, не узнал бы, чем Harness ищет.
- Требование: [Что строить](../issues/08-установка-qmd-по-согласию.md#что-строить), пункт 2
- Риски и пробелы test-ов: shell test проверяет текст и что ни npm, ни qmd не запускались.

## 4. Закреплённая версия через npm

Code: `harness/bin/qmd-install:104-119` · key lines: 107, 108, 110, 114, 115

```js
let qmd = q.findQmd()
if (qmd) {
    const version = qmdVersion(qmd)
    if (version === q.QMD_VERSION) say(`qmd ${version} is installed already: ${qmd}`)
    else say(`warning: qmd ${version ?? "(unknown version)"} is installed (${qmd}); the Harness is checked with ${q.QMD_VERSION} and does not reinstall it by itself`)
} else {
    const npmArgs = ["install", "-g", PINNED]
    // npm on Windows is a .cmd, which only a shell starts; the arguments are constant words.
    const run = process.env.QMD_INSTALL_NPM
        ? q.runScript(process.env.QMD_INSTALL_NPM, npmArgs, { stdio: "inherit" })
        : spawnSync("npm", npmArgs, { stdio: "inherit", shell: q.WINDOWS, windowsHide: true })
    if (run.error || run.status !== 0) die(1, `npm install -g ${PINNED} exited ${run.error ? run.error.message : run.status ?? run.signal}`)
    qmd = q.findQmd()
    if (!qmd) die(1, `npm install -g ${PINNED} ended, and qmd is not on the PATH or in the global folder of npm`)
    say(`qmd ${qmdVersion(qmd) ?? "(unknown version)"} installed: ${qmd}`)
}
```

- Что делает: qmd уже есть — версия сверяется с закреплённой, другая даёт предупреждение без переустановки. qmd нет —
  `npm install -g @tobilu/qmd@2.8.3`; неудача npm — exit 1 с его кодом.
- Почему здесь: Ticket требует закреплённую версию, «ту же, что в приложении»; приложение так же не переустанавливает
  чужую версию (`installQmd` в `src/main/harness/qmd.ts`). `QMD_INSTALL_NPM` — подстановка для test-ов, как
  `QMD_NPM_PREFIX` в `qmd-common.cjs`.
- Без него: Harness без приложения остался бы без qmd или с непроверенной версией.
- Требование: [Что строить](../issues/08-установка-qmd-по-согласию.md#что-строить), пункт 1
- Риски и пробелы test-ов: настоящий `npm` не запускается в test-ах; его проверяет только шаг CI.

## 5. Один источник версии для приложения и скрипта

Code: `harness/lib/qmd-common.cjs:46-50` · key lines: 49, 50

```js
})
// The qmd the scripts are checked with: bin/qmd-install installs this one, as the worfy app does
// (the same package and version; a contract test checks they agree).
const QMD_PACKAGE = "@tobilu/qmd"
const QMD_VERSION = "2.8.3"
```

- Что делает: версия и пакет, которые ставит скрипт, лежат в общем коде скриптов qmd, рядом с URI моделей и их
  размерами (`MODEL_BYTES`).
- Почему здесь: plugin ставится без приложения и не может читать `src/main`, а приложение не тянет файлы plugin-а при
  сборке (довод Ticket-а 07); `qmd-common.cjs` назван в trail-е Ticket-а как «общий код qmd».
- Без него: скрипту негде было бы взять закреплённую версию, кроме своего числа.
- Требование: [Что строить](../issues/08-установка-qmd-по-согласию.md#что-строить), пункт 1 («та же, что в приложении»)
- Риски и пробелы test-ов: сами числа ничем не защищены, пока их не сверит contract test следующего шага.

## 6. Contract test держит обе копии равными

Code: `test/contract/harness-qmd.test.ts:302-310` · key lines: 308, 309

```ts
  it('the pinned qmd version, its package and the model sizes are the ones bin/qmd-install uses', () => {
    const shared = createRequire(import.meta.url)(join(REPO, 'harness', 'lib', 'qmd-common.cjs')) as {
      QMD_PACKAGE: string
      QMD_VERSION: string
      MODEL_BYTES: Record<string, number>
    }
    expect([shared.QMD_PACKAGE, shared.QMD_VERSION]).toEqual([QMD_PACKAGE, QMD_VERSION])
    expect(shared.MODEL_BYTES).toEqual(Object.fromEntries(Object.values(QMD_MODELS).map((model) => [model.uri, model.bytes])))
  })
```

- Что делает: падает, если пакет, версия или размер какой-либо модели в `qmd-common.cjs` разошлись с
  `src/main/harness/qmd.ts`.
- Почему здесь: в этом файле уже сверяются URI моделей и граница node между приложением и скриптами; бриф разрешил
  test, который держит обе копии версии равными.
- Без него: обновление qmd в приложении оставило бы скрипт на старой версии.
- Требование: [Что строить](../issues/08-установка-qmd-по-согласию.md#что-строить), пункт 1 («та же, что в приложении»)
- Риски и пробелы test-ов: mutant «2.8.4 в `qmd-common.cjs`» красный.

## 7. Модели и файл согласия

Code: `harness/bin/qmd-install:129-144` · key lines: 130, 134, 138, 142

```js
if (flags.has("--no-models")) {
    writeAnswer(["skipped"])
    say(`no models: ${q.answerFile()} says skipped; qmd searches by words only, and the qmd MCP server does not start`)
} else {
    const env = q.qmdEnv({ QMD_EMBED_MODEL: q.EMBED_MODEL })
    if (russian) env.QMD_GENERATE_MODEL = q.RU_GENERATE_MODEL
    else delete env.QMD_GENERATE_MODEL
    const pull = spawnSync(...q.qmdCommand(qmd, ["pull"]), { cwd: q.home(), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], env, windowsHide: true, maxBuffer: 16 * 1024 * 1024 })
    process.stdout.write(pull.stdout || "")
    if (pull.error || pull.status !== 0) die(1, `qmd pull exited ${pull.error ? pull.error.message : pull.status ?? pull.signal}: no model answer written`)
    // `- <uri> -> <file> (<size>, …)` per model (qmd 2.8.3), as pulledModels of the app reads it.
    const plain = pull.stdout.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g"), "")
    const pulled = [...plain.matchAll(/^- (hf:\S+) -> /gm)].map((match) => match[1])
    writeAnswer(["downloaded", ...(pulled.length > 0 ? pulled : models)])
    say(`models downloaded: ${q.answerFile()} says downloaded`)
}
```

- Что делает: `--no-models` пишет ответ `skipped` и ничего не качает. Иначе `qmd pull` с моделями `qmd-mcp` (русская
  модель, когда у какого-то Profile-а `language.docs: ru`); после exit 0 файл согласия — `downloaded` и модели из
  вывода `qmd pull`. Неудачный pull не пишет ничего.
- Почему здесь: Ticket требует «файл согласия»; формат файла — тот, что пишет приложение (`answerModels`) и читает
  `qmd-mcp`. `--no-models` нужен шагу CI: «установка без скачивания моделей».
- Без него: `qmd-mcp` не стартовал бы и после согласия, или qmd сам скачал бы модели на первом запросе.
- Требование: [Что строить](../issues/08-установка-qmd-по-согласию.md#что-строить), пункты 1 и 3
- Риски и пробелы test-ов: вывод `qmd pull` в test-е — подставной, в формате qmd 2.8.3; настоящий не проверен.

## 8. Шаг в CI job

Code: `.github/workflows/ci.yml:746-760` · key lines: 746, 752, 753, 760

```yaml
          node harness/bin/qmd-install --no >"$QMD_WORK/no.txt"
          cat "$QMD_WORK/no.txt"
          grep -qF 'the search of the Harness goes through grep' "$QMD_WORK/no.txt" || { echo "qmd-install --no does not say grep"; exit 1; }
          printf 'downloaded\n' >"$HARNESS_HOME/qmd-models"
          code=0; node harness/bin/qmd-mcp </dev/null 2>"$QMD_WORK/mcp.err" || code=$?
          cat "$QMD_WORK/mcp.err"
          [ "$code" = 127 ] && grep -qF 'qmd.fallback_grep' "$QMD_WORK/mcp.err" || { echo "qmd-mcp without qmd: exit $code, not 127 with the grep fallback"; exit 1; }
          node harness/bin/qmd-install --yes --no-models >"$QMD_WORK/install.txt"
          cat "$QMD_WORK/install.txt"
          pinned="$(node -p 'require("./harness/lib/qmd-common.cjs").QMD_VERSION')"
          grep -qF "qmd $pinned installed" "$QMD_WORK/install.txt" || { echo "qmd $pinned is not installed"; exit 1; }
          [ "$(cat "$HARNESS_HOME/qmd-models")" = skipped ] || { echo "the answer is not skipped"; exit 1; }
          code=0; node harness/bin/qmd-mcp </dev/null 2>"$QMD_WORK/mcp.err" || code=$?
          cat "$QMD_WORK/mcp.err"
          [ "$code" = 3 ] && grep -qF 'qmd.fallback_grep' "$QMD_WORK/mcp.err" || { echo "qmd-mcp without the models: exit $code, not 3 with the grep fallback"; exit 1; }
```

- Что делает: до установки `qmd-install --no` и `qmd-mcp` (с ответом `downloaded`, но без qmd — exit 127) называют
  grep. Потом настоящий qmd ставится из npm в глобальную папку под `runner.temp`, без моделей, и `qmd-mcp` снова
  называет grep (exit 3: нет согласия на модели). Версия берётся из `qmd-common.cjs`.
- Почему здесь: пункт 3 Ticket-а и «Решения по test-ам» spec-а: Ticket-ы 01, 07 и 08 добавляют свои шаги в CI job
  Ticket-а 02.
- Без него: установку настоящим npm на трёх ОС не проверял бы никто.
- Требование: [Готово, когда](../issues/08-установка-qmd-по-согласию.md#готово-когда), пункт 3
- Риски и пробелы test-ов: шаг ставит настоящий qmd из npm и локально не запускался; `ci-workflow.test.ts` проверяет
  его текст, а работу — только CI на head PR. Сколько времени шаг добавит к лимиту job-а в 15 минут, не измерено.

## 9. Что сознательно не меняли

- `GREP_FALLBACK` и строки `qmd-mcp`: они уже называли grep, и contract test-ы держат этот текст.
- `machine-check` только читает; установка — отдельный скрипт рядом.
- Заголовок `harness/bin/qmd-mcp` («файл согласия пишет приложение»): файла нет в trail-е.

## 10. Как проверено

- До кода: `bash harness/bin/tests/qmd.test.sh` — exit 1 (13 красных), `bash harness/bin/tests/qmd-collections.test.sh` —
  exit 1 (3 красных), `node scripts/vitest-electron.mjs test/contract/harness-qmd.test.ts` — exit 1 (1 красный).
  После — все exit 0 (123, 52 и 30 проверок).
- `test/contract/ci-workflow.test.ts` и 18 contract test-ов Harness, `skill-blocks.test.sh`, `harness-home.test.sh`,
  `pnpm typecheck`, `pnpm lint` — exit 0.
- Mutant-ы, все красные: без ответа ставит; `--no-models` игнорируется; русская модель не выбирается; collections
  первого Profile-а не добавляются; версия 2.8.4 в `qmd-common.cjs`.

## Проверить себя

1. Почему `--no` не пишет `skipped` в файл согласия?
   - Ответ: без `downloaded` сервер и так не стартует, а запись `skipped` затёрла бы согласие, данное раньше.
   - Строки: `harness/bin/qmd-install:90-93`
2. Почему в CI шаг ждёт от второго `qmd-mcp` exit 3, а не 127?
   - Ответ: qmd уже стоит, но моделей нет — ответ `skipped`, и `qmd-mcp` останавливается раньше поиска qmd.
   - Строки: `.github/workflows/ci.yml:757-760`
3. Что сломается, если в приложении поднять `QMD_VERSION`, а `qmd-common.cjs` не тронуть?
   - Ответ: contract test сравнивает пакет и версию двух мест и падает.
   - Строки: `test/contract/harness-qmd.test.ts:308-308`

## 11. Что нашёл review и что осталось

> VERIFIED (narrow, round 3): Code story fragment follows the reworded comment, e58414b3b
>
> land on 44e4111f4 stopped on story-check: the fragment harness/lib/qmd-common.cjs:46-50 in .scratch/worfy-harness-standalone/stories/08-установка-qmd-по-согласию.md still quoted the old comment line 48 changed in round 2. The delta 44e4111f4..e58414b3b changes that one story line only; no code moves.
>
> Check on e58414b3b: story-check on the story → ok, 7 fragments.
>
> Review depth: medium — ticket header (round 3 narrow, by the orchestrator)
> Review tokens: not measured

Code: `harness/lib/qmd-common.cjs:46-50` · key lines: 46

```cjs
})
// The qmd the scripts are checked with: bin/qmd-install installs this one, as the worfy app does
// (the same package and version; a contract test checks they agree).
const QMD_PACKAGE = "@tobilu/qmd"
const QMD_VERSION = "2.8.3"
```
