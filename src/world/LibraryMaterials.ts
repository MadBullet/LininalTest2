import * as THREE from 'three';

/** Набор материалов библиотеки, созданных из сгенерированных PNG текстур (512×512, seamless). */
export interface LibraryMaterialSet {
  // Бетонные поверхности
  concreteBrutalistMat: THREE.MeshStandardMaterial;
  concreteCrackedMat: THREE.MeshStandardMaterial;
  concreteFloorMat: THREE.MeshStandardMaterial;
  concretePillarMat: THREE.MeshStandardMaterial;
  concreteStairTreadMat: THREE.MeshStandardMaterial;
  concreteCeilingPanelMat: THREE.MeshStandardMaterial;
  concreteAbyssDarkMat: THREE.MeshStandardMaterial;
  // Деревянные поверхности
  bookshelfWoodMat: THREE.MeshStandardMaterial;
  bookSpinesCloseupMat: THREE.MeshStandardMaterial;
  libraryBookPagesMat: THREE.MeshStandardMaterial;
  libraryReadingTableMat: THREE.MeshStandardMaterial;
  woodenCrateMat: THREE.MeshStandardMaterial;
  woodenDeskMat: THREE.MeshStandardMaterial;
  woodenFloorPlanksMat: THREE.MeshStandardMaterial;
  // Металлические поверхности
  metalHandrailMat: THREE.MeshStandardMaterial;
  metalShelvingFrameMat: THREE.MeshStandardMaterial;
  metalStairRailingMat: THREE.MeshStandardMaterial;
  industrialPipeConduitMat: THREE.MeshStandardMaterial;
  // Стекло, туман, ковёр
  glassSkylightMat: THREE.MeshStandardMaterial;
  fogMistMat: THREE.MeshStandardMaterial;
  libraryCarpetMat: THREE.MeshStandardMaterial;
  libraryCarpetPatternMat: THREE.MeshStandardMaterial;
}

/** Базовый путь к текстурам библиотеки. */
const LIB_TEX_PATH = 'textures/library/';

/** Список всех текстур с соответствующими именами файлов. */
const LIBRARY_TEXTURE_FILES: Record<string, string> = {
  // Бетон
  concreteBrutalist: 'concrete_brutalist_512.png',
  concreteCracked: 'concrete_cracked_512.png',
  concreteFloor: 'concrete_floor_512.png',
  concretePillar: 'concrete_pillar_512.png',
  concreteStairTread: 'concrete_stair_tread_512.png',
  concreteCeilingPanel: 'concrete_ceiling_panel_512.png',
  concreteAbyssDark: 'concrete_abyss_dark_512.png',
  // Дерево
  bookshelfWood: 'bookshelf_wood_512.png',
  bookSpinesCloseup: 'book_spines_closeup_512.png',
  libraryBookPages: 'library_book_pages_512.png',
  libraryReadingTable: 'library_reading_table_512.png',
  woodenCrate: 'wooden_crate_512.png',
  woodenDesk: 'wooden_desk_512.png',
  woodenFloorPlanks: 'wooden_floor_planks_512.png',
  // Металл
  metalHandrail: 'metal_handrail_512.png',
  metalShelvingFrame: 'metal_shelving_frame_512.png',
  metalStairRailing: 'metal_stair_railing_512.png',
  industrialPipeConduit: 'industrial_pipe_conduit_512.png',
  // Стекло/туман/ковёр
  glassSkylight: 'glass_skylight_512.png',
  fogMist: 'fog_mist_512.png',
  libraryCarpet: 'library_carpet_512.png',
  libraryCarpetPattern: 'library_carpet_pattern_512.png',
};

/** Загружает все PNG текстуры библиотеки и создаёт из них материалы. */
export async function loadLibraryMaterials(
  baseUrl: string = ''
): Promise<LibraryMaterialSet> {
  const loader = new THREE.TextureLoader();
  const mats: Record<string, THREE.MeshStandardMaterial> = {};

  for (const [key, fileName] of Object.entries(LIBRARY_TEXTURE_FILES)) {
    const url = `${baseUrl}${LIB_TEX_PATH}${fileName}`;
    const texture = await loader.loadAsync(url);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.anisotropy = Math.min(16, Math.max(4, 8));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;

    const mat = new THREE.MeshStandardMaterial({
      map: texture,
      roughness: 0.95,
      metalness: 0.0,
      color: new THREE.Color('#ffffff'),
    });
    mats[key] = mat;
  }

  return {
    // Бетон
    concreteBrutalistMat: mats.concreteBrutalist,
    concreteCrackedMat: mats.concreteCracked,
    concreteFloorMat: mats.concreteFloor,
    concretePillarMat: mats.concretePillar,
    concreteStairTreadMat: mats.concreteStairTread,
    concreteCeilingPanelMat: mats.concreteCeilingPanel,
    concreteAbyssDarkMat: mats.concreteAbyssDark,
    // Дерево
    bookshelfWoodMat: mats.bookshelfWood,
    bookSpinesCloseupMat: mats.bookSpinesCloseup,
    libraryBookPagesMat: mats.libraryBookPages,
    libraryReadingTableMat: mats.libraryReadingTable,
    woodenCrateMat: mats.woodenCrate,
    woodenDeskMat: mats.woodenDesk,
    woodenFloorPlanksMat: mats.woodenFloorPlanks,
    // Металл
    metalHandrailMat: mats.metalHandrail,
    metalShelvingFrameMat: mats.metalShelvingFrame,
    metalStairRailingMat: mats.metalStairRailing,
    industrialPipeConduitMat: mats.industrialPipeConduit,
    // Стекло/туман/ковёр
    glassSkylightMat: mats.glassSkylight,
    fogMistMat: mats.fogMist,
    libraryCarpetMat: mats.libraryCarpet,
    libraryCarpetPatternMat: mats.libraryCarpetPattern,
  };
}
