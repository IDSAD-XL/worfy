# 355 — Обновлённые token-ы OAuth пишутся одной записью: отказ диска не стирает вход

Type: task
Status: claimed 2026-12-23T23:56Z
Branch: worfy-polish/355
Blocked by: None — can start immediately
Source: чтение `src/main/integrations/` на main `1c6ffd717`, 2026-12-24; красный test

Кто: агент. Глубина review — `medium`.

## Что происходит

Access token Integration истёк, worfy обновил его. `saveTokens` (`src/main/integrations/auth/oauth.ts:352`) через `keepOnly` (`:278`) делает
несколько записей `secrets.json` подряд: удаляет все секреты Integration, возвращает client, пишет access, потом refresh. Если одну из записей
посередине система отклонила (файл держит antivirus или indexer, диск полон), вход потерян: старый refresh token сервис уже погасил, новый
не записан. Каждый tool отвечает «Sign-in needed».

## Что делаем

- Набор секретов одной Integration заменяется одной записью файла: либо новый набор целиком, либо прежний.
- Этим путём идут `saveTokens` и `invalidateCredentials`.
- Запись новых token-ов отклонена: текущий вызов и следующие в этом запуске worfy работают с новыми token-ами из памяти, запись повторяется
  при следующем обращении к ним. Sign out, Remove и новый вход стирают и копию в памяти. Token-ы не попадают ни в log, ни в текст ошибки.

## Готово, когда

- [ ] Test: отказ любой записи во время refresh-а: вызов отвечает, следующий вызов отвечает, после удачной записи новый экземпляр store видит новые token-ы.
- [ ] Test: замена набора — одна запись файла; отказ оставляет в файле прежний набор целиком; секреты других Integrations не меняются.
- [ ] Test: Sign out, Remove и новый вход после отклонённой записи не оставляют старых token-ов в памяти.
- [ ] Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/integrations/auth/oauth.ts`, `src/main/integrations/store.ts`, хранилище секретов под ним
