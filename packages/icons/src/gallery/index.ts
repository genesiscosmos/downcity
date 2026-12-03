/** 独立图形生成入口。种子目录与图形数据不加载 React、Next 或浏览器 API。 */
export {Gallery, GalleryError, gallery, icon_gallery, gallery_for, default_shapes, icon_shapes, default_marks, default_palettes, chamber_composer, icon_composer} from "./gallery";
export type {GalleryShape, GalleryMark, GalleryPalette, GalleryParams, Composer, Composition, FigureDraw, MarkDraw, Rng} from "../types/gallery";
export type {Shape, Tune, Role} from "../types/shapes";
export type {Mode, Pt} from "../types/geometry";
