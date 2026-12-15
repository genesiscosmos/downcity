/** Header actions remain fixed while the explicitly scrollable page body moves. */
import { useState } from "react";
import { Layout, Button } from "@downcity/ui";

export default function layout_main_preview() {
  const [saved, set_saved] = useState(false);
  return <div className="h-64 w-full overflow-hidden rounded-lg border border-border">
    <Layout.Main><Layout.Header title="Documents" right_actions={<Button size="compact" onClick={() => set_saved(value => !value)}>{saved ? "Saved" : "Save"}</Button>} />
      <Layout.Body><div className="overflow-y-auto px-4 text-xs">{Array.from({ length: 16 }, (_, index) => <p key={index} className="py-3">Document {index + 1}</p>)}</div></Layout.Body>
    </Layout.Main>
  </div>;
}
