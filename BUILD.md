# Сборка MediaForge

## Требования
- Node.js 20+, npm 10+
- Для сборки под Windows с Linux/macOS — Wine (или собирать на Windows); macOS-дистрибутив собирается только на macOS (подпись/нотаризация — сертификаты Apple Developer ID).
- Сеть нужна один раз — для `npm install` (ставит Electron, electron-builder и бинарники FFmpeg/ffprobe под вашу платформу). Само приложение после этого полностью офлайн.

## Разработка
```bash
npm install
npm start            # запуск Electron
npm test             # headless-самопроверка ядра (нужен только ffmpeg: бандл или MEDIAFORGE_FFMPEG)
```

## Дистрибутивы
```bash
npm run dist:win     # Windows 10/11: NSIS-инсталлятор -> release/MediaForge-1.0.0-setup.exe
npm run dist:mac     # macOS 12+: DMG + ZIP -> release/
npm run dist:linux   # Linux: AppImage + .deb -> release/
npm run pack:dir     # распакованная сборка для быстрой проверки
```
Конфигурация electron-builder лежит в поле `build` файла `package.json`:
`appId=app.mediaforge.desktop`; бинарники `ffmpeg-static` и `@ffprobe-installer/ffprobe` перечислены в `asarUnpack`, чтобы запускаться из распакованного вида рядом с ресурсами, а не изнутри `.asar`.

## Размер и офлайн
- В дистрибутив входит статический FFmpeg под целевую платформу (кодеки H.264/H.265/VP9/AV1/loudnorm/libvmaf в типовых сборках) — итоговый установщик укладывается в лимит 150 МБ.
- Приложение не требует прав администратора: пресеты, очередь и кэш лежат в `app.getPath('userData')` (Windows `%APPDATA%/MediaForge`, macOS `~/Library/Application Support/MediaForge`, Linux `~/.config/MediaForge`).
- Никаких сетевых запросов в рантайме: телеметрии нет, обновления не проверяются.

## CI-рецепт (3 платформы)
Матрица `windows-latest / macos-latest / ubuntu-latest`, на каждой: `actions/setup-node@v4 (node 20)` → `npm ci` → `npm test` (на CI для тестов задайте `MEDIAFORGE_FFMPEG` системного ffmpeg или используйте бинарь из `node_modules/ffmpeg-static`) → соответствующий `npm run dist:*` → артефакты из `release/`.

## Если FFmpeg не найден
Порядок поиска (`src/core/binaries.js`): переменные окружения `MEDIAFORGE_FFMPEG`/`MEDIAFORGE_FFPROBE` → бандлированные пакеты → `ffmpeg`/`ffprobe` в PATH. Свой путь можно указать и в UI: Настройки приложения → «Путь к FFmpeg».
