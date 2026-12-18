function evaluateGroupAttentionStatus(group, allCourses, groupAllocations) {
  // Gom các khóa theo NGÀY KHAI GIẢNG (opening_date) — không tính tách riêng từng hạng B1/B2/C1 cùng ngày.
  // Nếu nhóm tham gia bất kỳ khóa nào trong ngày khai giảng đó thì ngày đó được tính là ĐÃ THAM GIA.
  const coursesByDateMap = new Map();
  for (const c of allCourses || []) {
    if (!c.opening_date) continue;
    const dateKey = String(c.opening_date).slice(0, 10);
    if (!coursesByDateMap.has(dateKey)) {
      coursesByDateMap.set(dateKey, []);
    }
    coursesByDateMap.get(dateKey).push(c);
  }

  const sortedDates = Array.from(coursesByDateMap.keys()).sort((a, b) => a.localeCompare(b));

  const participatedCourseIds = new Set(
    (groupAllocations || [])
      .filter((a) => Number(a.student_count) > 0)
      .map((a) => Number(a.course_id))
  );

  let consecutiveMissed = 0;
  const missedCourses = [];
  let lastParticipatedDate = null;

  for (const openDate of sortedDates) {
    const coursesOnDate = coursesByDateMap.get(openDate) || [];
    const participatedOnDate = coursesOnDate.some((c) => participatedCourseIds.has(Number(c.id)));

    if (participatedOnDate) {
      consecutiveMissed = 0;
      missedCourses.length = 0;
      lastParticipatedDate = openDate;
    } else {
      consecutiveMissed += 1;
      missedCourses.push({
        course_id: coursesOnDate[0]?.id || openDate,
        course_name: coursesOnDate.map((c) => c.course_name).join(', '),
        opening_date: openDate,
      });
    }
  }

  const needsAttention = consecutiveMissed >= 3;

  return {
    group_id: group.id,
    group_name: group.name,
    has_business_household: Boolean(group.has_business_household),
    business_household_info: group.business_household_info || '',
    consecutive_missed_courses: consecutiveMissed,
    needs_attention: needsAttention,
    missed_courses: missedCourses,
    missed_course_dates: missedCourses.map((c) => c.opening_date),
    last_participated_date: lastParticipatedDate,
  };
}

async function getAttentionGroups(db) {
  const groups = await db.prepare('SELECT * FROM teacher_groups ORDER BY id ASC').all();
  const courses = await db.prepare('SELECT * FROM opening_courses ORDER BY opening_date ASC').all();
  const allocations = await db
    .prepare(
      `SELECT ca.*, COALESCE(ca.allocating_group_id, t.group_id) AS effective_group_id, t.group_id AS teacher_group_id
       FROM course_allocations ca
       JOIN teachers t ON t.id = ca.teacher_id`
    )
    .all();

  const evaluatedGroups = groups.map((group) => {
    const groupAllocs = allocations.filter(
      (a) =>
        Number(a.effective_group_id) === Number(group.id) ||
        Number(a.teacher_group_id) === Number(group.id)
    );
    return evaluateGroupAttentionStatus(group, courses, groupAllocs);
  });

  return {
    total_courses: courses.length,
    all_groups_status: evaluatedGroups,
    attention_groups: evaluatedGroups.filter((g) => g.needs_attention),
  };
}

module.exports = {
  evaluateGroupAttentionStatus,
  getAttentionGroups,
};
