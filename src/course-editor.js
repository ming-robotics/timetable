function setupCourseEditor({ schedule, store, getWeek, onChange }) {
  const byId = id => document.getElementById(id);
  const detail = byId('course-detail');
  const editor = byId('course-editor');
  const form = byId('course-form');
  const fields = form.elements;
  const formError = byId('course-form-error');
  const deletion = byId('course-delete');
  const deletionError = byId('course-delete-error');
  let selectedCourse;
  let editingCourse;

  schedule.weekdays.forEach((weekday, index) => fields.day.add(new Option(weekday, index)));
  schedule.periods.forEach(([start, end], index) => {
    fields.start.add(new Option(`${index + 1} 节 · ${start}`, index + 1));
    fields.end.add(new Option(`${index + 1} 节 · ${end}`, index + 1));
  });
  for (const session of schedule.evening) {
    fields.evening.add(new Option(
      `${formatPeriodRange(session.start, session.end)} · ${formatTimeRange(...session.time)}`,
      session.end,
    ));
  }
  fields.firstWeek.max = fields.lastWeek.max = schedule.weekCount;

  function updateTimeFields() {
    const evening = fields.timeBlock.value === 'evening';
    byId('daytime-fields').hidden = evening;
    byId('evening-fields').hidden = !evening;
  }

  function openEditor(course = null) {
    editingCourse = course;
    form.reset();
    formError.hidden = true;
    byId('editor-title').textContent = course ? '编辑课程' : '新增课程';
    for (const field of ['name', 'group', 'teacher', 'room']) {
      fields[field].value = course?.[field] ?? '';
    }
    const selectedWeek = getWeek();
    const isEvening = course && !isDaytimeRange(schedule.periods, course);
    fields.day.value = course?.day ?? 0;
    fields.start.value = !isEvening && course ? course.start : 1;
    fields.end.value = !isEvening && course ? course.end : 1;
    fields.evening.value = isEvening ? course.end : schedule.evening[0].end;
    fields.timeBlock.value = isEvening ? 'evening' : 'daytime';
    fields.firstWeek.value = course?.firstWeek ?? (selectedWeek || 1);
    fields.lastWeek.value = course?.lastWeek ?? (selectedWeek || schedule.weekCount);
    fields.arranged.checked = course?.arranged ?? false;
    updateTimeFields();
    editor.showModal();
  }

  async function commit(dialog, errorOutput, action, message, focusId) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy', 'true');
    const actions = dialog.querySelectorAll('button');
    actions.forEach(button => { button.disabled = true; });
    errorOutput.hidden = true;

    let courses;
    try {
      // Serialize read/validate/write across tabs when the browser offers origin-scoped locks.
      courses = navigator.locks ? await navigator.locks.request(COURSE_STORAGE_KEY, action) : action();
    } catch (error) {
      errorOutput.textContent = error.message;
      errorOutput.hidden = false;
      errorOutput.focus();
      return;
    } finally {
      actions.forEach(button => { button.disabled = false; });
      dialog.removeAttribute('aria-busy');
    }
    dialog.close();
    if (detail.open) detail.close();
    onChange(courses, message, focusId);
  }

  fields.timeBlock.addEventListener('change', updateTimeFields);
  form.addEventListener('input', () => { formError.hidden = true; });
  form.addEventListener('submit', event => {
    event.preventDefault();
    const evening = fields.timeBlock.value === 'evening'
      ? schedule.evening.find(session => session.end === Number(fields.evening.value))
      : null;
    const course = {
      id: editingCourse?.id ?? `local-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`,
      name: fields.name.value.trim(),
      group: fields.group.value.trim(),
      teacher: fields.teacher.value.trim(),
      room: fields.room.value.trim(),
      day: Number(fields.day.value),
      start: evening?.start ?? Number(fields.start.value),
      end: evening?.end ?? Number(fields.end.value),
      firstWeek: fields.firstWeek.valueAsNumber,
      lastWeek: fields.lastWeek.valueAsNumber,
      theme: editingCourse?.theme ?? 'custom',
      arranged: fields.arranged.checked,
    };
    const original = editingCourse;
    const message = original ? `已更新「${course.name}」。` : `已新增「${course.name}」。`;
    commit(editor, formError, () => store.save(course, original), message, course.id);
  });

  byId('new-course').addEventListener('click', () => openEditor());
  byId('edit-course').addEventListener('click', () => openEditor(selectedCourse));
  byId('close-editor').addEventListener('click', () => editor.close());
  byId('cancel-editor').addEventListener('click', () => editor.close());
  byId('delete-course').addEventListener('click', () => {
    deletionError.hidden = true;
    byId('course-delete-description').textContent = `确定删除「${selectedCourse.name}」？删除后会从本地课表移除。`;
    deletion.showModal();
  });
  byId('cancel-delete').addEventListener('click', () => deletion.close());
  byId('confirm-delete').addEventListener('click', () => {
    const course = selectedCourse;
    commit(deletion, deletionError, () => store.remove(course), `已删除「${course.name}」。`);
  });
  for (const dialog of [editor, deletion]) {
    dialog.addEventListener('cancel', event => {
      if (dialog.hasAttribute('aria-busy')) event.preventDefault();
    });
  }

  return course => { selectedCourse = course; };
}
