"use client";

import * as React from "react";
import { Trash2, Upload, ZoomIn, ZoomOut } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/primitives";
import { callAction } from "@/lib/action-result";
import { uploadPrivateHrFile } from "@/features/hr/hr-file-helpers";
import { removeEmployeeAvatarAction, updateEmployeeCardProfileAction } from "@/features/hr/hrms-actions";

export function EmployeePhotoUploader(props: {
  employeeId: string;
  currentAvatarFileId?: string | null;
  currentBloodGroup?: string | null;
  onUpdated?: (newFileId: string | null) => void;
}) {
  const [srcUrl, setSrcUrl] = React.useState<string | null>(null);
  const [zoom, setZoom] = React.useState(1.1);
  const [offsetY, setOffsetY] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [bloodGroup, setBloodGroup] = React.useState(props.currentBloodGroup ?? "");
  const imgRef = React.useRef<HTMLImageElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  const onFilePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      toast.error("Please choose a JPG, PNG, or WEBP photo.");
      return;
    }
    const url = URL.createObjectURL(file);
    setSrcUrl(url);
    setZoom(1.1);
    setOffsetY(0);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      let avatarFileId: string | null = props.currentAvatarFileId ?? null;
      if (srcUrl && imgRef.current) {
        const img = imgRef.current;
        const size = 400;
        const canvas = document.createElement("canvas");
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas unavailable");

        const minDim = Math.min(img.naturalWidth, img.naturalHeight);
        const cropDim = minDim / zoom;
        const sx = (img.naturalWidth - cropDim) / 2;
        const sy = Math.max(0, Math.min(img.naturalHeight - cropDim, (img.naturalHeight - cropDim) / 2 + offsetY * 2));

        ctx.fillStyle = "#E5E7EB";
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, sx, sy, cropDim, cropDim, 0, 0, size, size);

        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
        if (!blob) throw new Error("Image crop failed");
        const croppedFile = new File([blob], `emp-photo-${Date.now()}.jpg`, { type: "image/jpeg" });
        const uploaded = await uploadPrivateHrFile(croppedFile, "employee_avatar", props.employeeId);
        if (!uploaded) {
          setSaving(false);
          return;
        }
        avatarFileId = uploaded.fileId;
      }

      const res = await updateEmployeeCardProfileAction(props.employeeId, {
        avatarFileId,
        bloodGroup: bloodGroup || null
      });
      if (!res.ok) {
        toast.error(res.error.message);
        return;
      }
      toast.success("Employee photograph and card metadata saved to Cloudflare R2 & Supabase.");
      setSrcUrl(null);
      props.onUpdated?.(avatarFileId);
    } finally {
      setSaving(false);
    }
  };

  const activePreview =
    srcUrl || (props.currentAvatarFileId ? `/api/files/avatar?fileId=${encodeURIComponent(props.currentAvatarFileId)}` : null);

  return (
    <div className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="relative h-20 w-20 rounded-full overflow-hidden border-2 border-[#A3E635] bg-muted shrink-0 flex items-center justify-center">
          {activePreview ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              ref={imgRef}
              src={activePreview}
              alt="Employee ID photograph"
              className="h-full w-full object-cover"
              style={srcUrl ? { transform: `scale(${zoom}) translateY(${offsetY}%)` } : undefined}
            />
          ) : (
            <span className="text-[10px] font-mono text-muted-foreground text-center px-2">No Photo</span>
          )}
        </div>

        <div className="flex-1 min-w-[200px] space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input ref={inputRef} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={onFilePick} />
            <Button type="button" size="sm" variant="outline" onClick={() => inputRef.current?.click()}>
              <Upload className="h-3.5 w-3.5 mr-1.5" />
              {props.currentAvatarFileId ? "Replace Photo" : "Upload Photo"}
            </Button>

            <select
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value)}
              aria-label="Blood Group"
              className="h-8 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="">Blood Group (Optional)</option>
              {["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"].map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>

            <Button type="button" size="sm" onClick={handleSave} disabled={saving}>
              {saving ? "Saving..." : "Save Photo / Group"}
            </Button>

            {props.currentAvatarFileId ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await callAction(removeEmployeeAvatarAction(props.employeeId, "Photograph removed from profile"));
                    toast.success("Employee photograph removed from profile and R2 storage.");
                    setSrcUrl(null);
                    props.onUpdated?.(null);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : "Unable to remove photograph.");
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                <Trash2 className="h-3.5 w-3.5 text-[var(--danger)]" /> Remove Photo
              </Button>
            ) : null}
          </div>

          {srcUrl ? (
            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1">
                <ZoomOut className="h-3 w-3" />
                <input
                  type="range"
                  min={1}
                  max={2.4}
                  step={0.05}
                  value={zoom}
                  onChange={(e) => setZoom(Number(e.target.value))}
                />
                <ZoomIn className="h-3 w-3" />
              </span>
              <span className="inline-flex items-center gap-1">
                Vertical:
                <input
                  type="range"
                  min={-30}
                  max={30}
                  step={1}
                  value={offsetY}
                  onChange={(e) => setOffsetY(Number(e.target.value))}
                />
              </span>
            </div>
          ) : (
            <p className="text-[11px] text-muted-foreground">
              Stored privately in Cloudflare R2 and automatically embedded on the official CR80 Esperance ID card.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
