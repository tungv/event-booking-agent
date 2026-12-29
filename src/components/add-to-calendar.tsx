"use client";

import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { buttonStyles } from "@/components/button";

export function AddToCalendar({
  google,
  outlook,
  file,
}: {
  google: string;
  outlook: string;
  file: string;
}) {
  return (
    <Menu>
      <MenuTrigger className={buttonStyles()}>Add to calendar</MenuTrigger>
      <MenuContent align="start" sideOffset={6}>
        <MenuItem
          render={
            // biome-ignore lint/a11y/useAnchorContent: MenuItem fills it in
            <a href={google} target="_blank" rel="noreferrer" />
          }
        >
          Google Calendar
        </MenuItem>
        <MenuItem
          render={
            // biome-ignore lint/a11y/useAnchorContent: MenuItem fills it in
            <a href={outlook} target="_blank" rel="noreferrer" />
          }
        >
          Outlook
        </MenuItem>
        <MenuItem
          render={
            // biome-ignore lint/a11y/useAnchorContent: MenuItem fills it in
            <a href={file} download />
          }
        >
          Apple Calendar, or a file
        </MenuItem>
      </MenuContent>
    </Menu>
  );
}
