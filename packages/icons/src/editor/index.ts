/** 无框架画布入口：状态、手势、语句编辑与导出。仅浏览器适配函数需要 DOM。 */
export {create_editor_state, commit_scene, undo_scene, begin_gesture, move_gesture, end_gesture, cancel_gesture, visible_shapes} from "./model";
export {parse_prompt, random_scene, scene_from_prompt} from "./generate";
export {scene_to_svg, svg_to_png, save_blob} from "./export";
export {hit_shape, hit_board, top_hit} from "./hit";
export type {EditorState, Gesture, HitTest, Tool} from "../types/editor";
export type {Shape, Tune, Role} from "../types/shapes";
export type {Mode, Pt} from "../types/geometry";
export type {Spec} from "../types/generate";
