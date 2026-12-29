"use client";

import {
  FileInput,
  FileInputDropzone,
  FileInputItem,
  FileInputItemRemove,
  FileInputList,
  FileInputTrigger,
  formatFileSize,
} from "@ui-sdk/react/file-input";
import { useState } from "react";
import { buttonStyles } from "@/components/button";
import { maxUploadBytes, mediaTypes } from "@/lib/media";
import { FieldNote } from "./form";

const reasons: Record<string, string> = {
  "file-type": "isn't a JPEG, PNG, WebP or AVIF image",
  "file-too-large": "is larger than 4 MB",
};

export function MediaInput() {
  const [rejected, setRejected] = useState<string[]>([]);
  return (
    <div className="grid gap-2">
      <FileInput
        name="media"
        className="max-w-none"
        multiple
        accept={mediaTypes}
        maxSize={maxUploadBytes}
        onValueChange={() => setRejected([])}
        onReject={(files) =>
          setRejected(
            files.map(
              ({ file, reasons: [reason] }) =>
                `${file.name} ${reasons[reason] ?? "can't be added"}.`,
            ),
          )
        }
      >
        <FileInputDropzone className="grid justify-items-center gap-2 rounded-lg border border-dashed border-edge p-6 text-center text-sm data-dragging:border-curtain data-dragging:bg-curtain-wash">
          <p className="text-soft">
            Drop images here, up to 4 MB in total. The first one is the cover.
          </p>
          <FileInputTrigger className={buttonStyles({ small: true })}>
            Choose images
          </FileInputTrigger>
        </FileInputDropzone>
        <FileInputList
          aria-label="Images to upload"
          className="mt-2 grid gap-1"
        >
          <FileInputItem className="flex items-center justify-between gap-3 text-sm">
            {({ file }) => (
              <>
                <span className="truncate">{file.name}</span>
                <span className="ml-auto text-soft">
                  {formatFileSize(file.size)}
                </span>
                <FileInputItemRemove />
              </>
            )}
          </FileInputItem>
        </FileInputList>
      </FileInput>
      {rejected.map((message) => (
        <p
          key={message}
          role="alert"
          className="text-sm text-(--ui-destructive)"
        >
          {message}
        </p>
      ))}
      <FieldNote name="media" />
    </div>
  );
}
