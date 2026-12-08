export type NoteExportRequest = {
  html: string;
  title: string;
  originUrl?: string;
};

function filenameFromTitle(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return `${slug || "notes"}.pdf`;
}

function errorMessage(status: number, text: string): string {
  try {
    const data = JSON.parse(text) as { detail?: { message?: string } | string; message?: string };
    if (typeof data.detail === "string" && data.detail.trim()) return data.detail;
    if (data.detail && typeof data.detail === "object" && data.detail.message) return data.detail.message;
    if (data.message) return data.message;
  } catch {
    /* keep default */
  }
  return text.trim() || `Export failed (${status})`;
}

export async function downloadNotePdf(body: NoteExportRequest): Promise<void> {
  const res = await fetch("/api/vods/export-note", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      html: body.html,
      title: body.title,
      originUrl: body.originUrl ?? "",
    }),
  });
  if (!res.ok) {
    throw new Error(errorMessage(res.status, await res.text()));
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filenameFromTitle(body.title);
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
