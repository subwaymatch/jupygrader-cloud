-- Student names come only from Canvas now. Names guessed from file names or typed in are cleared,
-- along with the history lines that repeat them. Files imported from Canvas keep theirs.
-- submission.student_set is no longer used.
update submission set student = '', student_set = 0 where canvas_user_id is null;
update submission
   set history = (select json_group_array(json(h.value)) from json_each(submission.history) h
                   where json_extract(h.value, '$.text') not like 'Set the student to %'
                     and json_extract(h.value, '$.text') <> 'Cleared the student name')
 where canvas_user_id is null
   and (history like '%Set the student to %' or history like '%Cleared the student name%');

-- Who asked for the file to be graded again. The "Grading finished" email goes to them instead of
-- the person who uploaded it.
alter table submission add column queued_by text references "user" ("id") on delete set null;
