export type Route =
  | { name: "home" }
  | { name: "library"; guid?: string; title?: string }
  | {
      name: "detail";
      guid: string;
      /** 打开详情页后自动弹出的操作弹窗（海报三点菜单使用） */
      dialog?: "match" | "edit" | "delete" | "unscrap";
    }
  | { name: "search" }
  | { name: "favorites" }
  | { name: "settings"; tab?: string };
