# Ролик «Свой кейс» (09.12.2026)

Готовый файл: `promo-video/output/author-cases-15s.mp4` (1920×1080, 30 к/с, ~15 с, без звука и текста; в git не входит).

Как переснять:
1. `git apply promo-video/author-film/studio-hook.patch` — временное управление камерой в js/author-studio.js (после съёмки `git checkout -- js/author-studio.js`).
2. Стенд: `node tools/author-stand.cjs 5197`.
3. `node promo-video/author-film/film.cjs` — мастерская 10,2 с (пролёт, падение, смена расцветок, подлёт, выбор оружия) → кадры `frames-ws/`.
4. `node promo-video/author-film/mk-film.cjs` — страница биржи 4,8 с («Токсичный дым», график подменяется: рост → обвал → рост) → `frames-mk/`.
5. Склейка ffmpeg (promo-video/node_modules/ffmpeg-static): переход zoomin 0,3 с, наезд zoompan на график, затемнение в конце — команда в ЖУРНАЛ.md 09.12.
6. Кадры удалить.

Нужны playwright-core (C:/Users/Admin/AppData/Local/Temp/rush-author-verify/node_modules) и Edge; рендер на видеокарте (--use-angle=d3d11).
