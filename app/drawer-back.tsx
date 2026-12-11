"use client";
// Inside a drawer's close button: an X on a computer, "‹ Back" on a phone
// (phone.css swaps them). It also gives the drawer a history entry, so the
// phone's back swipe closes the drawer instead of leaving the screen.
import { Icon } from "./theme/icons";
import { useSubpage } from "./nav-stack";

export default function DrawerBack({ close }: { close: () => void }) {
  useSubpage("Back", close, { overlay: true });
  return (
    <>
      <span className="ds-drawer-x">
        <Icon name="close" size={18} />
      </span>
      <span className="ds-drawer-back">
        <Icon name="back" size={20} />
        Back
      </span>
    </>
  );
}
