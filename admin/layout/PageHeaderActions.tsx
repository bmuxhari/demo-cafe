/* Lets a page put its main button (e.g. "+ Add item") in the title row, next to the search box.
   AdminLayout gives the spot; the page fills it with <PageHeaderActions>…</PageHeaderActions>. */
import { createContext, useContext, type ReactNode } from "react";
import { createPortal } from "react-dom";

export const PageHeaderActionsSpot = createContext<HTMLElement | null>(null);

export function PageHeaderActions({ children }: { children: ReactNode }) {
  const spot = useContext(PageHeaderActionsSpot);
  return spot ? createPortal(children, spot) : null;
}
