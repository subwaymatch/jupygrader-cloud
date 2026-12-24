import { first } from "./db";

// A course always keeps a Teacher who can sign in. A deactivated account keeps its course roles, so
// reactivating it restores them, but it doesn't count here.

/** How many Teachers with an active account a course has besides this person. */
export async function otherTeachers(courseId: string, userId: string): Promise<number> {
  const r = await first<{ n: number }>(
    `select count(*) n from enrollment e join "user" u on u.id = e.user_id
      where e.course_id = ? and e.role = 'Teacher' and u.status = 'active' and e.user_id != ?`,
    courseId,
    userId,
  );
  return r?.n ?? 0;
}

/** The name of a course that would be left without a Teacher if this person went, or null. */
export async function onlyTeacherIn(userId: string): Promise<string | null> {
  const r = await first<{ name: string }>(
    `select c.name from enrollment e join course c on c.id = e.course_id
      where e.user_id = ?1 and e.role = 'Teacher'
        and not exists (select 1 from enrollment x join "user" u on u.id = x.user_id
                         where x.course_id = e.course_id and x.role = 'Teacher' and x.user_id != ?1 and u.status = 'active')
      order by c.name limit 1`,
    userId,
  );
  return r?.name ?? null;
}
