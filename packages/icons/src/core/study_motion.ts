/** 三物体的大展开共用360ms单程；几何负责部件行程，预览负责短停留与返回。 */
import { default_motion, cubic_bezier_progress } from "./motion";
export const study_motion = Object.freeze({ ...default_motion, duration: 360 });
/** 封口/前板先开，纸张后跟；无随机弹簧和整图缩放。 */
export function study_phase(time: number, start = 0, end = 1): number {
  return cubic_bezier_progress((time - start) / (end - start), study_motion.cubic_bezier);
}
