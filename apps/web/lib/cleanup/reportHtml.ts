export type CleanupReportVideo = {
  userId: string;
  publicVideoId: string;
  title: string;
  createdAt: string;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildCleanupReportHtml(deleted: CleanupReportVideo[]): string {
  const rows = deleted
    .map(
      (video) => `
        <tr>
          <td style="padding: 8px;">${escapeHtml(video.userId)}</td>
          <td style="padding: 8px;">${escapeHtml(video.publicVideoId)}</td>
          <td style="padding: 8px;">${escapeHtml(video.title)}</td>
          <td style="padding: 8px;">${escapeHtml(video.createdAt)}</td>
        </tr>`,
    )
    .join("");

  return `<p>The following assets have been successfully deleted from S3 and the database:</p>
<table border="1" style="width:100%; border-collapse: collapse; font-family: sans-serif;">
  <thead>
    <tr style="background-color: #f2f2f2; text-align: left;">
      <th style="padding: 8px;">User ID</th>
      <th style="padding: 8px;">Public Video ID</th>
      <th style="padding: 8px;">Title</th>
      <th style="padding: 8px;">Created At</th>
    </tr>
  </thead>
  <tbody>
    ${rows}
  </tbody>
</table>`;
}
