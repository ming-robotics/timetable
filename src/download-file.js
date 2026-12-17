function downloadFile(content, { filename, type, container = document.body }) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  container.append(link);
  try {
    link.click();
  } finally {
    link.remove();
    // Let the browser start reading the file before releasing the object URL.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
