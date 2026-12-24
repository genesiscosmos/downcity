/** 可提交给 blocks.preview 的库存示例。只导出源码与样例，不安装、不连接真实数据。 */
const source = `/** 工作区库存。每个变更读取目标键后提交单条候选记录。 */
export const title = "Inventory"
export const description = "Workspace inventory and minimum levels"
export const events = { adjusted: { action: "adjust", description: "Inventory adjustment committed" } }
export const views = {
  main: { kind: "collection", query: "list", key: "sku", columns: ["sku", "quantity", "minimum"],
    open: "item", create: "new_item", filter: "low_stock" },
  item: { kind: "resource", query: "get", key: "sku", forms: [
    { action: "adjust", fields: ["delta"] }, { action: "set_minimum", fields: ["minimum"] }
  ] },
  new_item: { kind: "form", action: "create", fields: ["sku", "quantity", "minimum"] }
}
export const actions = {
  create: {
    access: "write", description: "Create one SKU", uses: ["items.get", "items.put"],
    input: { sku: "string", quantity: "nonnegative_integer", minimum: "nonnegative_integer" },
    async execute({ input, context }) {
      const items = context.records.items
      if (await items.get(input.sku)) return { success: false, error: "Duplicate SKU" }
      return { success: true, data: await items.put(input) }
    }
  },
  get: {
    access: "read", description: "Get one item", uses: ["items.get"], input: { sku: "string" },
    async execute({ input, context }) {
      return { success: true, data: await context.records.items.get(input.sku) }
    }
  },
  adjust: {
    access: "write", description: "Receive (+) or issue (-) units", uses: ["items.get", "items.put"],
    input: { sku: "string", delta: "integer" },
    output: { sku: "string", quantity: "nonnegative_integer", minimum: "nonnegative_integer" },
    async execute({ input, context }) {
      const items = context.records.items
      const item = await items.get(input.sku)
      if (!item || !input.delta) return { success: false, error: "Missing SKU or zero adjustment" }
      const quantity = item.quantity + input.delta
      if (quantity < 0 || !Number.isSafeInteger(quantity)) return { success: false, error: "Invalid stock" }
      return { success: true, data: await items.put({ ...item, quantity }) }
    }
  },
  set_minimum: {
    access: "write", description: "Set a SKU minimum", uses: ["items.get", "items.put"],
    input: { sku: "string", minimum: "nonnegative_integer" },
    async execute({ input, context }) {
      const items = context.records.items
      const item = await items.get(input.sku)
      if (!item) return { success: false, error: "Missing SKU" }
      return { success: true, data: await items.put({ ...item, minimum: input.minimum }) }
    }
  },
  list: {
    access: "read", description: "Page through stock; after is empty for first page", uses: ["items.list"],
    input: { after: "string" },
    async execute({ input, context }) {
      return { success: true, data: await context.records.items.list(input.after ? { after: input.after } : {}) }
    }
  },
  low_stock: {
    access: "read", description: "Low stock on one page; follow next even when items is empty", uses: ["items.list"],
    input: { after: "string" },
    async execute({ input, context }) {
      const page = await context.records.items.list(input.after ? { after: input.after } : {})
      return { success: true, data: { next: page.next, items: page.items.filter(item => item.quantity < item.minimum) } }
    }
  }
}`;

export const project = {
  name: "inventory", files: { "index.ts": source },
  resources: { records: { items: { key: "sku", schema: 1,
    fields: { sku: "string", quantity: "nonnegative_integer", minimum: "nonnegative_integer" } } } },
};
export const fixtures = { items: [{ sku: "A", quantity: 12, minimum: 10 }] };
export const inputs = {
  create: { sku: "B", quantity: 5, minimum: 3 }, get: { sku: "A" }, adjust: { sku: "A", delta: -3 },
  set_minimum: { sku: "A", minimum: 8 }, list: { after: "" }, low_stock: { after: "" },
};
