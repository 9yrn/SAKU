import type { AppIconId } from "../types";

export interface AppIconOption {
  id: AppIconId;
  label: string;
  src: string;
}

export const APP_ICON_OPTIONS: AppIconOption[] = [
  { id: "default", label: "Default", src: "/app-icons/default.png" },
  { id: "grid-saku", label: "Light", src: "/app-icons/grid-saku.png" },
  { id: "midnight-chat", label: "Chat", src: "/app-icons/midnight-chat.png" },
  { id: "lavender-saku", label: "Lavender", src: "/app-icons/lavender-saku.png" },
  { id: "squad-prism", label: "Prism", src: "/app-icons/squad-prism.png" },
  { id: "glossy-saku", label: "Glossy", src: "/app-icons/glossy-saku.png" },
  { id: "pixel-terminal", label: "Terminal", src: "/app-icons/pixel-terminal.png" },
];
