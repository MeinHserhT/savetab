/**
 * Synchronously captures DataTransfer contents before awaiting any async import or parser,
 * since browsers clear DataTransfer payloads once the drop event turn yields.
 */
export function snapshotDataTransfer(dataTransfer: DataTransfer): DataTransfer {
  const types = Array.from(dataTransfer.types ?? []);
  const dataByType = new Map<string, string>();
  const knownTypes = [
    'application/x-tabflow-tabgroup',
    'text/html',
    'text/uri-list',
    'URL',
    'text/plain',
    'text/x-moz-url',
    ...types,
  ];
  for (const mimeType of knownTypes) {
    if (mimeType === 'Files' || dataByType.has(mimeType)) continue;
    try {
      dataByType.set(mimeType, dataTransfer.getData(mimeType));
    } catch {
      // Ignore inaccessible MIME types
    }
  }

  const capturedItems: Array<{
    kind: string;
    webkitGetAsEntry?: () => FileSystemEntry | null;
  }> = [];
  if (dataTransfer.items) {
    for (let i = 0; i < dataTransfer.items.length; i++) {
      const item = dataTransfer.items[i];
      if (
        item &&
        item.kind === 'file' &&
        typeof item.webkitGetAsEntry === 'function'
      ) {
        try {
          const entry = item.webkitGetAsEntry();
          if (entry) {
            capturedItems.push({ kind: 'file', webkitGetAsEntry: () => entry });
          }
        } catch {
          // Ignore entry extraction errors
        }
      }
    }
  }

  const files = Array.from(dataTransfer.files ?? []);
  return {
    types,
    getData: (format: string) => dataByType.get(format) ?? '',
    items: capturedItems as unknown as DataTransferItemList,
    files: files as unknown as FileList,
  } as unknown as DataTransfer;
}
