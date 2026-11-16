import "../../../../packages/assistant-ui/src/assets/styles.css";
import "./avatar-lab.css";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AssistantAvatar } from "../../../../packages/assistant-ui/src/ui/assistant-avatar/index.js";
import { AppLanguageProvider } from "../../../../packages/assistant-ui/src/i18n/provider.js";
import { ASSISTANT_AVATAR_IDS } from "../../../assistant/src/assistants.js";

const sizes = [20, 24, 32, 40, 56, 72] as const;
function Lab() {
  const [motion, setMotion] = useState("full");
  Object.assign(window, { __avatarMotion: setMotion });
  return <AppLanguageProvider locale="zh-CN"><main data-ui-assistant-shell data-palette="moon" data-theme={new URLSearchParams(location.search).get("mode") ?? "light"} data-motion={motion}>
    <div className="avatar-lab">
      {sizes.map(size => <section key={size} data-size={size}><h2>{size}px</h2><div className="avatar-lab-row">
        {ASSISTANT_AVATAR_IDS.map(id => <button key={id} data-character={id} type="button" aria-label={`${id} ${size}`}><AssistantAvatar identity={`${id}-${size}`} avatarId={id} size={size}/></button>)}
      </div></section>)}
      <section><h2>Playback owners</h2><div className="avatar-lab-row">
        <div data-lab="member" data-ui-avatar-greets><AssistantAvatar identity="member" avatarId="pearl" size={40}/><span>Member</span></div>
        <div data-lab="row" role="button" tabIndex={0}><AssistantAvatar identity="row" avatarId="mona" size={40}/><span>Group</span></div>
        <button data-lab="working" type="button"><AssistantAvatar identity="working" avatarId="ada" size={40} motion="working"/></button>
        <button data-lab="static" type="button"><AssistantAvatar identity="history" avatarId="pearl" size={40} motion="static"/></button>
        <button data-lab="disabled" type="button" disabled><AssistantAvatar identity="disabled" avatarId="pearl" size={40}/></button>
      </div></section>
    </div>
  </main></AppLanguageProvider>;
}
createRoot(document.getElementById("app")!).render(<Lab/>);
