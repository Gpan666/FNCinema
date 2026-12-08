export type Route =
  | { name: "home" }
  | { name: "library"; guid?: string; title?: string }
  | { name: "detail"; guid: string }
  | { name: "search" }
  | { name: "favorites" }
  | { name: "settings"; tab?: string };
