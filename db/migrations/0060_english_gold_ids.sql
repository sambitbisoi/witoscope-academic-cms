-- Q46 (Sambit, 30 Nov 2026): English gold questions get IDs GE<class>-NNN (english-gold-set-v0.3.json; Math gold keeps
-- G<class>-NNN, Science gold GS<class>-NNN; the three never clash). Schema cms only; changes no data.
-- The question-ID CHECK is replaced by a wider one (as 0043 did for Science gold).
alter table cms.cms_questions drop constraint cms_questions_check;
alter table cms.cms_questions add constraint cms_questions_check check (
  case bank
    when 'gold' then question_id ~ '^G[1-6]-[0-9]{3}(-[a-z])?$' or (subject = 'science' and question_id ~ '^GS[1-6]-[0-9]{3}$')
                     or (subject = 'grammar' and question_id ~ '^GE[1-6]-[0-9]{3}$')
    else question_id ~ '^(MQ|SQ|GQ)[0-9]{6}$' end);
