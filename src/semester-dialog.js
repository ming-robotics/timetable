function setupSemesterDialog({ store, onChange }) {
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

  function save(value) {
    let saved;
    try {
      saved = store.save(value);
    } catch (error) {
      showError(error.message);
      errorOutput.focus();
      return;
    }
    dialog.close();
    onChange(saved);
  }

  byId('semester-settings').addEventListener('click', () => {
    showError('');
    date.value = '';
    clear.disabled = false;
    try {
      date.value = store.load();
      clear.disabled = !date.value;
    } catch (error) {
      showError(error.message);
    }
    dialog.showModal();
  });
  byId('close-semester').addEventListener('click', () => dialog.close());
  date.addEventListener('input', () => showError(''));
  form.addEventListener('submit', event => {
    event.preventDefault();
    save(date.value);
  });
  clear.addEventListener('click', () => save(''));
}
