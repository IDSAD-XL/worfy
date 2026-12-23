# 311 — Masking: «Mask» и «Always mask» дают один placeholder; имя вложенного файла

Type: task
Status: done 2026-12-23T05:39Z
PR: #3318
Branch: worfy-polish/310
Blocked by: 308
Source: чтение Masking на main `8bd2248ac` агентом Orchestrator-а, 2026-12-23; test, который это показывает, красный

Кто: агент. Глубина review — `low`.

## Что происходит

1. Слово скрыто вручную («Mask», `‹SECRET_1›`), затем для него выбрано «Always mask». Дальше оно маскируется как
   `‹WORD_1›`: модель видит два имени одного значения. `docs/features/masking.md` обещает «One value, one placeholder».
2. Копия вложенного файла сохраняет его имя: слово из own words уходит модели в пути `…/masked/<uuid>/Zorblax report.txt`.

## Что делаем

1. Значение, у которого уже есть placeholder, скрытый вручную, получает его и от детектора own words.
2. В имени копии значения own words и найденные детекторами заменены так же, как в тексте; расширение остаётся. Имя из
   символов, которые нельзя ставить в имя файла Windows (`‹›` можно), проверить.

## Готово, когда

- [ ] Test-ы на оба пути, красные до правки; строки в чате и в истории по-прежнему открываются в настоящее значение.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-chat.test.tsx test/contract/masking-send.test.ts --repeats 9` exit 0 · mac - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] Значения разных видов, как раньше, не сливаются там, где story ticket-а worfy-prompt-privacy/01 решила иначе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-chat.test.tsx test/contract/masking-send.test.ts --repeats 9` exit 0 · mac - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] Имя вложения в чате у человека — настоящее.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/masking-input.test.ts test/unit/masking-chat.test.tsx test/contract/masking-send.test.ts --repeats 9` exit 0 · mac - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] `docs/features/masking.md` обновлена.
  - evidence: commit pass · worfy-polish/311: one placeholder for a value masked by hand and by the own words; the name of a masked copy is masked · - - · 5bb2b5a4484a3592185533880629d5ad8228ffda
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3312 · - - · 7d33bc17c8a06006a8f8edc7f2920287b2b67f70

## Где в коде

- `src/shared/masking/placeholders.ts` — `placeholderFor`
- `src/main/agent/session/masking.ts` — `maskedFile`, `alwaysMask`

## Итог

**Один placeholder.** Слово, скрытое через «Mask», после «Always mask» или добавления в own words в настройках остаётся
`‹SECRET_1›`: в любом регистре, после перезапуска и в следующей Session Node. Обратный порядок тоже закрыт: «Mask» на значении,
у которого placeholder уже есть (`‹WORD_1›`, `‹EMAIL_1›`), отдаёт его. Другой регистр при «Mask» — новый placeholder: секрет
возвращается буква в букву.

- **Что не сливается.** Story worfy-prompt-privacy/01 решила: одна запись в пределах категории. Пароль, ключ или email, который
  стоит и в own words, как раньше, имеет placeholder каждого вида.
- **Одно исключение.** Таблица не отличает `‹SECRET_N›` от «Mask» и от детектора (`client_secret=…`): оба одного типа. Поэтому и
  секрет, найденный как `SECRET`, делит placeholder с таким же словом из own words. Отличать их значит хранить новое поле в
  `src/main/masking/store.ts`; значение то же самое, и два имени ему не нужны.
- Таблица, где у слова уже есть и `‹SECRET_1›`, и `‹WORD_1›`, не меняется: модель видела оба, own words дают прежний `‹WORD_1›`.

**Имя вложения.** Имя копии маскируется как текст, расширение остаётся: `‹WORD_1› report.txt`. Значение, которое заканчивает
имя (`for bob@example.com`), скрыто целиком.

- **Имя есть, а в тексте ничего.** Файл не из Project-а worfy и так копирует к себе, и имя уходило в пути этой копии. Теперь
  он идёт копией с замаскированным именем, PDF и другие не текстовые файлы тоже, байт в байт. Файл Project-а с чистым текстом
  идёт своим путём: агент может его править.
- **Windows.** Placeholder состоит из `‹›`, латинских букв, цифр и `_`, всё это в имени можно. Остальное взято из имени, которое
  на этой Machine уже есть.
- **Длина.** Placeholder длиннее слова. Имя больше 255 байт обрезается перед расширением, не внутри placeholder-а.
- **В чате** имя настоящее и сразу, и после чтения истории. «As the model saw it» показывает placeholder в прочитанном из истории.

Own word — целое слово, как в тексте: `Zorblax_report.txt` со словом `Zorblax` не скрывается, `_` считается частью слова.

Вне «Где в коде»: `src/renderer/session/Transcript.tsx` и `MessageAttachments.tsx` (без них имя из истории показывало бы
placeholder), одна фраза в `docs/features/transcripts-and-usage.md`.

Осталось: картинка уходит модели под своим именем (`Attached images: …`); в `masking.md` это названо в «What Masking does not cover».

gate fast не запускался: полный run делает CI. Собранное приложение, настоящие Claude Code и Codex и Windows локально не проверялись.
