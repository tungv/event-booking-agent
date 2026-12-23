"use client";

import {
  Toast,
  ToastClose,
  ToastRegion,
  ToastTitle,
} from "@ui-sdk/react/toast";

export function Toaster() {
  return (
    <ToastRegion side="bottom" align="center">
      {() => (
        <Toast>
          <ToastTitle />
          <ToastClose aria-label="Dismiss" />
        </Toast>
      )}
    </ToastRegion>
  );
}
