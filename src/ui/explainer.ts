export function setupExplainer(open: HTMLButtonElement, dialog: HTMLDialogElement): void {
  const video = dialog.querySelector('video')!;
  const error = dialog.querySelector<HTMLElement>('[data-testid="explainer-error"]')!;
  const close = dialog.querySelector<HTMLButtonElement>('[data-testid="explainer-close"]')!;

  video.addEventListener('error', () => { error.hidden = false; });
  video.addEventListener('loadedmetadata', () => { error.hidden = true; });
  open.addEventListener('click', () => {
    dialog.showModal();
    if (!video.hasAttribute('src')) video.src = 'explainer.mp4';
    else if (video.error) video.load(); // 上次加载失败（可能只是临时的）：重新打开时再请求一次
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    video.pause();
    open.focus();
  });
}
