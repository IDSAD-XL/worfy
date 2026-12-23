# 311 — Masking: «Mask» и «Always mask» дают один placeholder; имя вложенного файла

Type: task
Status: claimed 2026-12-23T04:40Z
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
- [ ] Значения разных видов, как раньше, не сливаются там, где story ticket-а worfy-prompt-privacy/01 решила иначе.
- [ ] Имя вложения в чате у человека — настоящее.
- [ ] `docs/features/masking.md` обновлена.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/masking/placeholders.ts` — `placeholderFor`
- `src/main/agent/session/masking.ts` — `maskedFile`, `alwaysMask`
