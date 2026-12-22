/** Gelesen-Status der Kommentare (Welle 13.3): vom Server laden, offenen Faden als gelesen melden, alle als gelesen markieren. */
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type CommentReads } from "./api.ts";
import { unreadIds, type ThreadLike } from "./commentfilter.ts";

export function useCommentReads(fileId: string, threads: ThreadLike[], me: string | undefined, activeThread: string | undefined) {
  const [reads, setReads] = useState<CommentReads>();
  useEffect(() => {
    setReads(undefined);
    if (me) api.commentReads(fileId).then(setReads).catch(() => {});
  }, [fileId, me]);
  const unread = useMemo(() => unreadIds(threads, me, reads), [threads, me, reads]);
  const mark = useCallback((threadIds?: string[]) => {
    void api.markCommentsRead(fileId, threadIds ? { threadIds } : { all: true })
      .then((r) => setReads((cur) => cur && { ...cur, reads: { ...cur.reads, ...r.reads } }), () => {});
  }, [fileId]);
  // der offene Faden gilt als gelesen – auch wenn darin neue Antworten eintreffen
  useEffect(() => { if (activeThread && unread.has(activeThread)) mark([activeThread]); }, [activeThread, unread, mark]);
  const markAllRead = useCallback(() => mark(), [mark]);
  return { unread, markAllRead };
}
