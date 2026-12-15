/** 顶部导航只负责选择页面，页面内容由应用提供。 */
import { useState } from "react";
import { Layout, Selector, SelectorItem } from "@downcity/ui";

export default function layout_top_preview() {
  const [page, set_page] = useState("Inbox");
  return (
    <div className="h-48 w-full overflow-hidden rounded-lg border border-line">
      <Layout mode="top" navigation={
        <Selector value={page} on_value_change={set_page} aria_label="Page">
          <SelectorItem value="Inbox">Inbox</SelectorItem>
          <SelectorItem value="Archive">Archive</SelectorItem>
        </Selector>
      }>
        <Layout.Main>
          <Layout.Header title={page} />
          <Layout.Body><p className="px-4 text-sm">{page === "Inbox" ? "2 unread messages" : "No archived messages"}</p></Layout.Body>
        </Layout.Main>
      </Layout>
    </div>
  );
}
