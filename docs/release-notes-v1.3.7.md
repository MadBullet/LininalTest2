# Liminal Library Dream v1.3.7 — Комплексная оптимизация производительности и устранение фризов

## 1. switchRealm — синхронная генерация чанков убрана, всё через воркеры
- Убрана `force=true` синхронная генерация ~195 чанков при смерти/переходе биома, которая вызывала фриз 2-3 секунды на главном потоке
- Теперь все чанки (включая ядро вокруг игрока) при смене мира идут через Web Worker пул (`chunkPool.enqueue`) вместо синхронной `generateChunk()`
- `force` теперь только сбрасывает `chunkPool.resetGeneration()` для нового сида/мира — больше не вызывает синхронной генерации
- Плеер не зависает при смерти или переходе между биомами

## 2. GC паузы — устранены все аллокации в анимационном цикле
- `main.ts`: scratch-объекты для `anomaly`, `chamberAnomaly`, `hazardEffects`, `avatarState`, `crtCollapse` — вместо `new {…}` каждый кадр
- `main.ts`: `nearbySpatialFields` теперь использует `out`-параметр (`frameSpatialFields`) — нет аллокации массива каждый кадр
- `main.ts`: `getAnomalyChamberDistortion` в `WorldGenerator` пишет в scratch-объект вместо `return {…}`
- `WorldGenerator`: `getChunkBuildParams()` переиспользует `chunkBuildParamsScratch` — нет `new {…}` каждый кадр в `updateAroundPlayer`
- `RecursionAnomaly`: `crtCollapse` использует `crtCollapseScratch` вместо нового объекта каждый кадр в `update()`
- `SpatialAnomalyField`: `SpatialFieldWarnings.update()` переиспользует `warningsScratch` массив вместо `new []` каждый кадр
- `SpatialAnomalyField`: `spatialFieldEffect` уже принимает output-параметр (из v1.3.6)

## 3. Прочие узкие 곳을 проанализированы
- `ChunkBuilder`: `buildChunkData` работает в воркере или в пуле с бюджетом времени — не блокирует главный поток
- `PresenceSystem`: уже используется scratch-векторы (`tmpForward`, `tmpUp`, `tmpToTarget`) — аллокаций нет
- `AudioEngine`: `update()` и `updateListener()` используют Web Audio API без объектных аллокаций за кадр
- `WorldGenerator.updatePerFrame`: уже allocation-free (повторное использование `nearestLampSlots`, `frameDummy`)
- `RegionMeshBatcher`: сохранены `MAX_REGIONS_PER_FRAME=2`, `REBUILD_FRAME_BUDGET_MS=4ms`, прекомпиляция шейдеров 1 группа/кадр

## Все предыдущие изменения сохранены
- F10 — полноэкранный режим (`document.body.requestFullscreen()` с `exitPointerLock()`)
- F11 — скрытие/показ HUD
- Откат `MAX_REGIONS_PER_FRAME` к 2 и `REBUILD_FRAME_BUDGET_MS` к 4 мс (v1.3.5 с 1/2мс ухудшил фризы)
- Авто-раскрутка бега, ходьба по Alt, плавный кивок при прыжке, сохранение импульса при прыжке из бега
- Возрождение в комнате пробуждения без смены биома — после смерти тип мира/сид не меняются, выход через дверь генерирует тот же тип локации
- Звук водопадов потише (0.10 вместо 0.28)
- Мгновенная потеря скорости при отпускании W
