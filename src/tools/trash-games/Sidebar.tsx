import { MenuList, MenuRow, MenuSection } from "@/shared/ui/menu-list";

/** The games. Which version and level of one is open is picked over its board (Overview). */
export const Sidebar = () => (
  <MenuList name="trash-games">
    <MenuSection title="Games" foldKey="games">
      {/* already open: it's the only one so far */}
      <MenuRow label="XP Platformer" active layoutId="game-marker" onClick={() => {}} />
    </MenuSection>
  </MenuList>
);
