/** 选区引用与队列开关共用的胶囊操作皮肤：外壳留白与内部 hover 区分层。 */

/** 外层表面：1px 边框与 3px 内边距，内部 24px 按钮组成 32px 胶囊。 */
export const pill_action_surface_class_name = "dc-pill-action-surface rounded-full border p-[3px]";

/** 内部可点击区域：固定高度，hover/focus 保持在胶囊外壳留白之内。 */
export const pill_action_button_class_name = "dc-pill-action-button dc-hover-feedback inline-flex h-(--ui-control-height-24) cursor-pointer items-center justify-center whitespace-nowrap rounded-full px-2.5 text-2xs leading-none outline-none";

/** 胶囊每侧内边距，供无边框队列表面的宽度测量使用。 */
export const pill_action_padding_px = 3;
