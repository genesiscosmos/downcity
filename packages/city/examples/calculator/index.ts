/** 可通过 City 构建或作为单文件工程预览。 */
import { Block, action } from "@downcity/city/block";

export default class Calculator extends Block {
  /** 两数相加。 */
  @action()
  add(a: number, b: number) {
    return a + b;
  }
}
