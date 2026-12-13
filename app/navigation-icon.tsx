const icons = {
  library: "/icons/library.svg",
  transfer: "/icons/arrow-up-down.svg",
  chat: "/icons/message.svg",
  personas: "/icons/user-circle.svg",
  settings: "/icons/settings.svg",
} as const;

export function NavigationIcon({ name }: { name: "brand" | keyof typeof icons }) {
  if (name === "brand") return <img alt="" className="brand-mark" width="38" height="38" src="/icons/dragon-d.svg" />;
  return <span className="navigation-icon" aria-hidden="true" style={{ maskImage: `url("${icons[name]}")` }} />;
}
