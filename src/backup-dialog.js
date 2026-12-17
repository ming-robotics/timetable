function setupBackupDialog({ store, schedule, withTimetableWrite, onRestore }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('course-backup-dialog');
  const input = byId('import-courses');
  const picker = byId('pick-backup');
  const review = byId('backup-review');
  const summary = byId('backup-summary');
  const status = byId('backup-status');
  const errorOutput = byId('backup-error');
  let pendingBackup;
  let readSequence = 0;

  function showFeedback(element, message) {
    element.textContent = message;
    element.hidden = !message;
  }

  function showError(error) {
    showFeedback(errorOutput, error.message);
    errorOutput.focus();
  }

  function clearPreview() {
    readSequence++;
    pendingBackup = null;
    review.hidden = true;
  }

  function exportBackup() {
    showFeedback(errorOutput, '');
    showFeedback(status, '');
    try {
      const exportedAt = new Date();
      const json = createCourseBackup(store.loadBackupSnapshot(), schedule, exportedAt);
      const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `课表备份-${exportedAt.toISOString().slice(0, 10)}.json`;
      dialog.append(link);
      try {
        link.click();
      } finally {
        link.remove();
        // Let the browser start reading the download before releasing the object URL.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      showFeedback(status, '已发起 JSON 备份下载。');
    } catch (error) {
      showError(error);
    }
  }

  async function previewBackup() {
    const file = input.files[0];
    input.value = '';
    clearPreview();
    showFeedback(errorOutput, '');
    showFeedback(status, '');
    if (!file) return;

    const sequence = readSequence;
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('备份文件超过 5 MB，请选择课表导出的 JSON 文件。');
      const json = await file.text().catch(() => { throw new Error('无法读取备份文件，请重新选择。'); });
      if (!dialog.open || sequence !== readSequence) return;
      const backup = parseCourseBackup(json, schedule);
      const checkpoint = store.prepareRestore();
      pendingBackup = { backup, checkpoint };
      const current = checkpoint.courseCount === null
        ? '本地课表无法读取。确认后将用备份替换现有本地数据。'
        : `恢复后将替换当前的 ${checkpoint.courseCount} 门课程。`;
      const effect = backup.courses.length === 0 ? '恢复后的课表为空。' : '';
      let semesterEffect = '此备份仅包含课程，将保留当前学期设置。';
      if (backup.semesterMonday === '') {
        semesterEffect = '备份中的学期日期未设置，恢复时将清除当前学期日期。';
      } else if (backup.semesterMonday !== undefined) {
        semesterEffect = `恢复后，第 1 周的周一为 ${backup.semesterMonday}。`;
      }
      summary.textContent = `「${file.name}」包含 ${backup.courses.length} 门课程。${current}${effect}${semesterEffect}`;
      review.hidden = false;
      summary.focus();
    } catch (error) {
      if (dialog.open && sequence === readSequence) showError(error);
    }
  }

  async function restoreBackup() {
    if (!pendingBackup || dialog.hasAttribute('aria-busy')) return;
    const { backup, checkpoint } = pendingBackup;
    const buttons = dialog.querySelectorAll('button');
    dialog.setAttribute('aria-busy', 'true');
    buttons.forEach(button => { button.disabled = true; });
    showFeedback(errorOutput, '');
    showFeedback(status, '');

    let restored;
    try {
      restored = await withTimetableWrite(() => store.replace(backup.courses, checkpoint, backup.semesterMonday));
    } catch (error) {
      showError(error);
      return;
    } finally {
      buttons.forEach(button => { button.disabled = false; });
      dialog.removeAttribute('aria-busy');
    }
    dialog.close();
    onRestore(restored);
  }

  byId('backup-courses').addEventListener('click', () => {
    showFeedback(errorOutput, '');
    showFeedback(status, '');
    dialog.showModal();
  });
  byId('close-backup').addEventListener('click', () => dialog.close());
  byId('export-courses').addEventListener('click', exportBackup);
  picker.addEventListener('click', () => input.click());
  input.addEventListener('change', previewBackup);
  byId('cancel-restore').addEventListener('click', () => {
    clearPreview();
    showFeedback(errorOutput, '');
    picker.focus();
  });
  byId('confirm-restore').addEventListener('click', restoreBackup);
  dialog.addEventListener('close', clearPreview);
  dialog.addEventListener('cancel', event => {
    if (dialog.hasAttribute('aria-busy')) event.preventDefault();
  });
}
