/**
 * アプリから変更・削除してよい予定かどうかを返します。
 * 他の人に通知が届いたり、他の人の予定を変えてしまったりしないよう、
 * 「自分が作り、自分だけが参加している予定」に限っています。
 */
export function canEdit(event, selfEmail) {
  const isSelf = (email) => email?.toLowerCase() === selfEmail?.toLowerCase();

  // 祝日カレンダーなどは organizer.self が true になるため、書き込み権限も確かめます。
  const canWrite = !event.accessRole || ['owner', 'writer'].includes(event.accessRole);
  const isNormalType = !event.eventType || event.eventType === 'default';
  const isOrganizer = event.organizer?.self === true;
  const isCreator = !event.creator?.email || isSelf(event.creator.email);
  const isAlone = (event.attendees ?? []).every((attendee) => isSelf(attendee.email));
  return canWrite && isNormalType && isOrganizer && isCreator && isAlone;
}
