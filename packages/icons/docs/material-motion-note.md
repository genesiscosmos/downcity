# 本轮修订依据

此页只保留参考与范围，不是另一套规范。当前规则以`design-language.md`为准。

2026-12-01用户明确否定上一轮近乎轮廓的材质和七个静态样例，要求恢复六种currentColor派生材质，并让全部12个样例点击可动画。该要求取代旧报告中“删除highlight、七静态”的设计决定。

本轮只读参考：
- https://www.kubai.design/ ：作者公开介绍图标设计/产品作品。
- https://icons.kubai.design/ ：“Every icon knows its move”、交互触发动画、从单一强调色衍生所有色调、区分Layered与Line。
- 工作区历史研究`reports/kubai-icons-architecture.md`：参数化定义与共享渲染，非本轮新源码实测。

设计解释：学习单色衍生材质、物体自身动作和同源绘制的方法；本包路径、数值与动作独立设计。没有复制图稿/网页/Skill规则，未安装工具或依赖。当前使用不透明色面与短亮边，不引入渐变/defs/filter：已有六角色足以表达首批层次，避免新增ID、安全、SSR复杂度。
