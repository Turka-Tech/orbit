# Known bugs

## Typing in a dropdown menu triggers page shortcuts

- **Impact:** with a dropdown menu open, a letter meant to jump to a menu item also runs the
  matching page shortcut. For example, `c` opens the Create issue dialog on top of the menu.
- **Evidence:** open the actions menu on any issue page and press `c`. The hotkey provider listens
  for `keydown` on `window` (`apps/web/src/lib/keyboard/provider.tsx`), and `DropdownMenuContent`
  (`apps/web/src/components/ui/dropdown-menu.tsx`) lets the event through. The reminder menu stops
  the event itself, so it is not affected.
- **Next step:** stop `keydown` propagation in the shared `DropdownMenuContent` and
  `DropdownMenuSubContent`, then remove the handler from
  `apps/web/src/features/issues/issue-reminder.tsx`.
