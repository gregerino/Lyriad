/**
 * PUTs a file to `url` and reports upload progress (0–1). Needs XHR — fetch has no upload progress event.
 *
 * `mimeType` is the server's canonical type. R2 stores and replays whatever is
 * sent here, and the browser's own guess varies by system: an .m4a may come out
 * as audio/x-m4a, or as nothing at all.
 */
export function uploadWithProgress(
  url: string,
  file: File,
  mimeType: string,
  onProgress: (fraction: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", mimeType);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
      } else {
        reject(new Error(`Uppladdningen misslyckades (${xhr.status})`));
      }
    };
    xhr.onerror = () => reject(new Error("Nätverksfel under uppladdning"));
    xhr.send(file);
  });
}
