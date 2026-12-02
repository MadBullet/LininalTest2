# Liminal Library Dream v1.3.8 — LOD чанков, предсказательная генерация, устранение GC-пауз

## 1. LOD-подход к генерации чанков (Chunk LOD)
- Чанки теперь генерятся в два уровня детализации: **LOD 0** (только коллайдеры + полки — физика готова мгновенно) и **LOD 1** (полная деталь: лампы, плакаты,ランドмарки, секреты)
- При смерти/смене биома (`force=true`): ядерные чанки идут через воркеры с **LOD 0** — игрок получает физику мгновенно, визуальная деталь долетает в фоне без фриза
- При обычном движении: ядро generates синхронно с **LOD 1** (как以前)
- `buildChunkData()` принимает параметр `lod`; `ChunkWorkerPool` и `chunkWorker` передают `lod` в задачах генерации

## 2. Предсказательная генерация чанков (Predictive Streaming)
- Отслеживается вектор движения игрока между кадрами (`_lastPlayerChunkX/Z`)
- Чанки, Located впереди по вектору движения, получают приоритетный boost (`-6.0 * forwardDot`) — они generiruются первыми
- Если игрок стоит на месте, используется `yaw` (направление взгляда) вместо вектора движения
- Снижает вероятность "догнать" генерацию при быстром беге

## 3. Устранение оставшихся GC-пауз в анимационном цикле
- `main.ts`: `recStateScratch` — переиспользуется вместо `new {…}` каждый кадр в `animate()` (была аллокация Recursion state каждый кадр!)
- `CoopManager`: `isolatedScratch` — `Set<string>` переиспользуется вместо `new Set<string>()` каждый кадр в `update()` (кооп)
- `CoopManager`: `identifiedLocationsScratch` — массив переиспользуется вместо `new Array()` в `getIdentifiedPlayerLocations()` (кооп)
- `SovietWakeupRoom`: `scratchAudioMix` + `scratchUpdateResult` — вместо `new {…}` каждый вызов `update()` и `computeAudioMix()`; `computeAudioMix()` → `computeAudioMixInto(out)`
- `RegionMeshBatcher`: `scratchTotals` + `regionTotalsScratch` — вместо `emptyTotals()` в `rebuildDirtyRegions()` и `buildRegionBucket()` (GC паузы при перестройке регионов)

## 4. Аномалия "Рекурсия" удалена из мира
- `RecursionAnomalyController` полностью убран из `main.ts` (импорт, поле, инициализация, все вызовы `resetForNewRealm()`, `spawnNearPlayer()`, `update()`)
- Блок CRT collapse в анимационном цикле заменён на состояние по умолчанию (`playerScale: 1.0`, `inRecursion: false` и т.д.)
- Убран F4-отладочный спавн аномалии рекурсии
- `recursionScale` в `PlayerController` оставлен как визуальное свойство игрока

## Все предыдущие изменения сохранены
- F10 — полноэкранный режим (`document.body.requestFullscreen()` с `exitPointerLock()`)
- F11 — скрытие/показ HUD
- switchRealm без синхронной генерации ~195 чанков (всё через воркеры)
- `MAX_REGIONS_PER_FRAME=2`, `REBUILD_FRAME_BUDGET_MS=4ms`, прекомпиляция шейдеров 1 группа/кадр
- Возрождение в комнате пробуждения без смены биома — после смерти тип мира/сид не меняются
- Звук водопадов потише (0.10 вместо 0.28)
- Мгновенная потеря скорости при отпускании W
