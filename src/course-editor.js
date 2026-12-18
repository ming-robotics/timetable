function setupCourseEditor({ schedule, store, getWeek, withTimetableWrite, onChange }) {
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
  let adjustment;
  const updatePattern = () => { byId('week-list').hidden = fields.pattern.value !== 'custom'; };
  fields.pattern.onchange = updatePattern;
  fields.firstWeek.onchange = () => {
    if (adjustment) fields.lastWeek.value = fields.firstWeek.value;
  };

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

  function openEditor(course = null, slot = {}, change = null) {
    adjustment = change;
    editingCourse = course;
    form.reset();
    formError.hidden = true;
    byId('editor-title').textContent = course ? '编辑课程' : '新增课程';
    for (const field of ['name', 'group', 'teacher', 'room']) {
      fields[field].value = course?.[field] ?? '';
    }
    const selectedWeek = getWeek();
    fields.color.value = courseColor(course ?? {id:crypto.getRandomValues(new Uint32Array(1)).join('')});
    fields.notes.value = course?.notes ?? '';
    fields.credits.value = change ? '' : course?.credits ?? '';
    fields.credits.disabled = Boolean(change);
    fields.pattern.value = change ? '' : course?.repeat || (course?.weeks ? 'custom' : '');
    fields.pattern.disabled = fields.lastWeek.disabled = Boolean(change);
    fields.weekList.value = course?.weeks?.join(', ') || '';
    updatePattern();
    if (change) byId('editor-title').textContent = (change.extra ? '补课' : '调课') + ' · 修改开课周可跨周安排';
    const { day = 0, start = 1, end = 1 } = course ?? slot;
    const isEvening = !isDaytimeRange(schedule.periods, { start, end });
    fields.day.value = day;
    fields.start.value = isEvening ? 1 : start;
    fields.end.value = isEvening ? 1 : end;
    fields.evening.value = isEvening ? end : schedule.evening[0].end;
    fields.timeBlock.value = isEvening ? 'evening' : 'daytime';
    fields.firstWeek.value = course?.firstWeek ?? (selectedWeek || 1);
    fields.lastWeek.value = course?.lastWeek ?? (selectedWeek || schedule.weekCount);
    fields.arranged.checked = course?.arranged ?? false;
    if (change) fields.firstWeek.value = fields.lastWeek.value = change.week;
    updateTimeFields();
    editor.showModal();
  }

  function openNewCourse(slot) {
    openEditor(null, slot);
  }

  async function commit(dialog, errorOutput, action, message, focusId) {
    if (dialog.hasAttribute('aria-busy')) return;
    dialog.setAttribute('aria-busy', 'true');
    const actions = dialog.querySelectorAll('button');
    actions.forEach(button => { button.disabled = true; });
    errorOutput.hidden = true;

    let courses;
    try {
      courses = await withTimetableWrite(action);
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
      id: (adjustment ? null : editingCourse?.id) ?? `local-${crypto.getRandomValues(new Uint32Array(4)).join('-')}`,
      name: fields.name.value.trim(),
      group: fields.group.value.trim(),
      teacher: fields.teacher.value.trim(),
      room: fields.room.value.trim(),
      day: Number(fields.day.value),
      start: evening?.start ?? Number(fields.start.value),
      end: evening?.end ?? Number(fields.end.value),
      firstWeek: fields.firstWeek.valueAsNumber,
      lastWeek: adjustment ? fields.firstWeek.valueAsNumber : fields.lastWeek.valueAsNumber,
      color: fields.color.value,
      notes: fields.notes.value,
      ...(fields.credits.value && {credits: fields.credits.valueAsNumber}),
      ...(fields.pattern.value === 'custom'
        ? {weeks:fields.weekList.value.trim().split(/[,，、\s]+/).map(Number)}
        : fields.pattern.value && {repeat:fields.pattern.value}),
      theme: editingCourse?.theme ?? 'custom',
      arranged: fields.arranged.checked,
    };
    const original = editingCourse;
    if (adjustment) {
      const {week, extra} = adjustment;
      commit(editor, formError, () => store.adjust(original, week, course, extra), extra ? '已添加补课。' : '已调整单次课程。', course.id);
      return;
    }
    const message = original ? `已更新「${course.name}」。` : `已新增「${course.name}」。`;
    commit(editor, formError, () => store.save(course, original), message, course.id);
  });

  byId('new-course').addEventListener('click', () => openNewCourse());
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

  byId('adjust').onclick = () => {
    const tools = byId('tools');
    byId('tool-title').textContent = '临时调整 · ' + selectedCourse.name;
    byId('tool-error').textContent = '';
    const content = byId('tool-content');
    content.innerHTML = '<label class="editor-field">原上课周<select></select></label><p>调课、补课会生成独立课程记录，可单独编辑。补课保留原安排。</p><button class="primary-button">调课 / 换教室</button><button class="secondary-button">补课</button><button class="danger-outline">停课一次</button>';
    const picker = content.querySelector('select');
    for (const week of courseWeeks(selectedCourse)) picker.add(new Option(formatWeekRange(week),week,false,week === getWeek()));
    const [move, extra, skip] = content.querySelectorAll('button');
    move.onclick = extra.onclick = event => {
      tools.close();
      openEditor(selectedCourse, {}, {week:Number(picker.value), extra:event.target === extra});
    };
    skip.onclick = () => commit(tools,byId('tool-error'),() => store.adjust(selectedCourse,Number(picker.value),null),'已取消该次课程。');
    tools.showModal();
  };
  return {
    setDetailCourse(course) { selectedCourse = course; },
    openNewCourse,
  };
}
