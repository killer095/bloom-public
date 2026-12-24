import { AnnotationMode, GlobalWorkerOptions, getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';

GlobalWorkerOptions.workerSrc = worker;

export async function renderReceiptPdf(content, file, status, signal) {
  const data = new Uint8Array(await file.arrayBuffer());
  if (signal.aborted) return;
  const loading = getDocument({ data, enableXfa: false, disableFontFace: true, useWasm: false, maxImageSize: 12_000_000 });
  let task;
  const stop = () => {
    task?.cancel();
    loading.destroy().catch(() => {});
  };
  signal.addEventListener('abort', stop, { once: true });
  const pdf = await loading.promise;
  if (signal.aborted) return;
  const canvas = document.createElement('canvas');
  canvas.setAttribute('role', 'img');
  const nav = document.createElement('nav');
  nav.className = 'receipt-pages';
  nav.setAttribute('aria-label', 'Receipt pages');
  const previous = document.createElement('button');
  previous.type = 'button';
  previous.className = 'button';
  previous.textContent = 'Previous page';
  const next = previous.cloneNode();
  next.textContent = 'Next page';
  nav.append(previous, next);
  content.append(canvas);
  if (pdf.numPages > 1) content.append(nav);

  let number = 1;
  async function show(pageNumber) {
    previous.disabled = next.disabled = true;
    const page = await pdf.getPage(pageNumber);
    if (signal.aborted) return;
    const original = page.getViewport({ scale: 1 });
    const scale = Math.min((content.clientWidth || 480) * Math.min(window.devicePixelRatio || 1, 2) / original.width,
      2400 / Math.max(original.width, original.height));
    const viewport = page.getViewport({ scale });
    canvas.width = Math.max(1, Math.ceil(viewport.width));
    canvas.height = Math.max(1, Math.ceil(viewport.height));
    task = page.render({ canvas, viewport, annotationMode: AnnotationMode.DISABLE });
    await task.promise;
    if (signal.aborted) return;
    page.cleanup();
    number = pageNumber;
    status.textContent = `Page ${number} of ${pdf.numPages}`;
    canvas.setAttribute('aria-label', status.textContent);
    previous.disabled = number === 1;
    next.disabled = number === pdf.numPages;
  }

  const turn = (offset) => show(number + offset).catch(() => {
    if (!signal.aborted) status.textContent = 'This page could not be displayed here. Use Download to open it on your phone.';
  });
  previous.addEventListener('click', () => turn(-1));
  next.addEventListener('click', () => turn(1));
  await show(number);
}
