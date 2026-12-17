function setupSemesterDialog({ store, withTimetableWrite, onChange }) {
  const byId = id => document.getElementById(id);
  const dialog = byId('semester-dialog');
  const form = byId('semester-form');
  const date = byId('semester-start');
  const clear = byId('clear-semester');
  const errorOutput = byId('semester-error');

  function showError(message) {
    errorOutput.textContent = message;
    errorOutput.hidden = !message;
  }

  async function save(value) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy', 'true');
    const enabledButtons = dialog.querySelectorAll('button:not(:disabled)');
    enabledButtons.forEach(button => { button.disabled = true; });
    let saved;
    try {
      saved = await withTimetableWrite(() => store.saveSemester(value));
    } catch (error) {
      showError(error.message);
      errorOutput.focus();
      return;
    } finally {
      enabledButtons.forEach(button => { button.disabled = false; });
      dialog.removeAttribute('aria-busy');
    }
    dialog.close();
    onChange(saved);
  }

  byId('semester-settings').addEventListener('click', () => {
    showError('');
    date.value = '';
    clear.disabled = false;
    try {
      date.value = store.loadSemester();
      clear.disabled = !date.value;
    } catch (error) {
      showError(error.message);
    }
    dialog.showModal();
  });
  byId('close-semester').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (dialog.hasAttribute('aria-busy')) event.preventDefault();
  });
  date.addEventListener('input', () => showError(''));
  form.addEventListener('submit', event => {
    event.preventDefault();
    save(date.value);
  });
  clear.addEventListener('click', () => save(''));
}
