/** 三栏文件查看器：侧栏选中项同时驱动正文和右侧详情。 */
import { useState } from "react";
import { Layout, SidebarItem } from "@downcity/ui";

const documents = [
  { title: "Research", text: "Interview six design partners.", owner: "Mina" },
  { title: "Release", text: "Publish the workspace guide.", owner: "Ada" },
];

export default function layout_columns_preview() {
  const [current, set_current] = useState(documents[0]!);
  return (
    <div className="w-full overflow-x-auto rounded-lg border border-line">
      <div className="h-52 min-w-[460px]">
        <Layout mode="hidden"
          sidebar={
            <Layout.Sidebar className="flex-none w-32" header={<div className="p-3 text-xs">Documents</div>}>
              {documents.map((doc) => (
                <SidebarItem key={doc.title} variant="compact" title={doc.title}
                  active={doc === current} on_select={() => set_current(doc)} />
              ))}
            </Layout.Sidebar>
          }
          baybar={
            <Layout.BayBar className="flex-none w-28" tabs="Details" header_end_reserve="0px">
              <div className="p-2 text-xs">Owner: {current.owner}</div>
            </Layout.BayBar>
          }>
          <Layout.Main>
            <Layout.Header title={current.title} />
            <Layout.Body><p className="px-4 text-sm">{current.text}</p></Layout.Body>
          </Layout.Main>
        </Layout>
      </div>
    </div>
  );
}
