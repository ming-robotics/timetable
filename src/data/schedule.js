const scheduleData = {
  school: '江西师范大学',
  program: '研究生',
  weekCount: 16,
  selectedCredits: 15,
  weekdays: ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'],
  afternoonStart: 6,
  periods: [
    ['08:00', '08:40'],
    ['08:50', '09:30'],
    ['09:40', '10:20'],
    ['10:30', '11:10'],
    ['11:20', '12:00'],
    ['14:00', '14:40'],
    ['14:50', '15:30'],
    ['15:40', '16:20'],
    ['16:30', '17:10'],
  ],
  evening: [
    { start: 10, end: 11, time: ['19:00', '20:30'] },
    { start: 10, end: 12, time: ['19:00', '21:20'] },
  ],
  courses: [
    {
      id: 'digital', name: '数字集成电路设计', group: '1班', teacher: '袁文', room: '实验大楼中405',
      day: 0, start: 3, end: 4, firstWeek: 1, lastWeek: 16, theme: 'digital',
    },
    {
      id: 'analog', name: '模拟集成电路设计', group: '1班', teacher: '张国平', room: '实验大楼中403',
      day: 0, start: 6, end: 7, firstWeek: 1, lastWeek: 16, theme: 'analog',
    },
    {
      id: 'machine', name: '机器学习', group: '1班', teacher: '刘刚', room: '实验大楼中414',
      day: 1, start: 1, end: 2, firstWeek: 1, lastWeek: 16, theme: 'machine',
    },
    {
      id: 'terahertz', name: '太赫兹研究前沿', group: '1班', teacher: '饶志明', room: '实验大楼中414',
      day: 2, start: 1, end: 2, firstWeek: 1, lastWeek: 16, theme: 'terahertz',
    },
    {
      id: 'math', name: '数学物理方法', group: '1班', teacher: '李钦亮', room: '实验大楼中223',
      day: 3, start: 4, end: 5, firstWeek: 1, lastWeek: 16, theme: 'math',
    },
    {
      id: 'politics', name: '硕士研究生思政课（必修）', group: '16班（专硕）', teacher: '黄铭', room: '惟义楼W7402',
      day: 3, start: 6, end: 7, firstWeek: 1, lastWeek: 16, theme: 'politics',
    },
    {
      id: 'english', name: '工程英语', group: '3班', teacher: '杨希珍', room: '惟义楼W4502', arranged: true,
      day: 4, start: 1, end: 2, firstWeek: 1, lastWeek: 16, theme: 'english',
    },
    {
      id: 'ethics', name: '工程伦理', group: '1班', teacher: '胡蕾', room: '实验大楼中208',
      day: 4, start: 6, end: 7, firstWeek: 1, lastWeek: 8, theme: 'ethics',
    },
  ],
};
