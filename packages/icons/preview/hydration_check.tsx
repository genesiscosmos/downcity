/** 仅测试fixture：真正hydrate服务端多实例图标，再改变父状态检查defs不漂移。 */
import { StrictMode } from "react";
import { hydrateRoot } from "react-dom/client";
import { FolderIcon, MailIcon, InboxIcon } from "@downcity/icons/react";
function fixture(active:boolean){
 return <StrictMode><div><button id="hydrate-toggle">toggle</button>{[FolderIcon,MailIcon,InboxIcon,FolderIcon,MailIcon,InboxIcon].map((Component,index)=><Component key={index} variant="layered" motion="off" active={active}/>)}</div></StrictMode>;
}
const root=hydrateRoot(document.getElementById("hydrate-root")!,fixture(false));
let active=false;
document.getElementById("hydrate-toggle")!.onclick=()=>{active=!active;root.render(fixture(active));};
