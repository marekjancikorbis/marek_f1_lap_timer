import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { addComment, COMMENT_MAX, getSocial, newComment, removeComment, setLike } from '../lib/data';
import { useMe, useSession } from '../lib/session';
import type { Post, Social } from '../lib/types';
import { errorMessage, I, useToast } from './ui';

const NONE: Social = { likes: {}, comments: [] };

/** a, b and c; a, b and 4 others */
function names(l: string[]) {
  const shown = l.length > 3 ? [...l.slice(0, 2), `${l.length - 2} others`] : l;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** A posted lap's like and comment buttons (children sit at the row's end), who liked it, and the comments. */
export function PostSocial({ post, round, children }: { post: Pick<Post, 'id' | 'userId'>; /** Change it to load again. */ round?: number; children?: ReactNode }) {
  const { profile } = useMe();
  const { isAdmin } = useSession();
  const toast = useToast();
  const [social, setSocial] = useState(NONE);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  useEffect(() => {
    let live = true;
    getSocial(post.id).then((s) => live && setSocial(s ?? NONE), () => undefined);
    return () => {
      live = false;
    };
  }, [post.id, round]);
  useEffect(() => {
    if (open) input.current?.focus();
  }, [open]);

  const liked = profile.id in social.likes;
  const { [profile.id]: _me, ...others } = social.likes;
  const likers = [...(liked ? ['you'] : []), ...Object.values(others).sort()];
  const showLike = (on: boolean) => setSocial((s) => {
    const { [profile.id]: _old, ...rest } = s.likes;
    return { ...s, likes: on ? { ...rest, [profile.id]: profile.username } : rest };
  });
  const drop = (id: string) => setSocial((s) => ({ ...s, comments: s.comments.filter((c) => c.id !== id) }));

  // Each change shows at once and is taken back if the server refuses it.
  function like() {
    showLike(!liked);
    setLike(profile, post.id, !liked).catch((e) => {
      showLike(liked);
      toast(errorMessage(e), 'error');
    });
  }
  function send(e: FormEvent) {
    e.preventDefault();
    const said = text.trim();
    if (!said) return;
    const c = newComment(profile, said);
    setSocial((s) => ({ ...s, comments: [...s.comments, c] }));
    setText('');
    addComment(post.id, c).catch((err) => {
      drop(c.id);
      setText(said);
      toast(errorMessage(err), 'error');
    });
  }
  function remove(id: string) {
    if (!confirm('Delete this comment?')) return;
    const before = social;
    drop(id);
    removeComment(post.id, id).catch((e) => {
      setSocial(before);
      toast(errorMessage(e), 'error');
    });
  }
  const mayRemove = (userId: string) => userId === profile.id || post.userId === profile.id || isAdmin;
  const shown = open ? social.comments : social.comments.slice(0, 1);

  return (
    <div className="soc">
      <div className="soc-acts">
        <button className="soc-like" aria-pressed={liked} aria-label={`Like, ${likers.length}`} onClick={like}>
          <I n="heart" />
          {likers.length || ''}
        </button>
        <button aria-expanded={open} aria-controls={listId} aria-label={`Comments, ${social.comments.length}`} onClick={() => setOpen(!open)}>
          <I n="talk" />
          {social.comments.length || ''}
        </button>
        {children}
      </div>
      {likers.length > 0 && <p className="sub">Liked by {names(likers)}</p>}
      <div id={listId} className="soc-talk" hidden={!open && !shown.length}>
        {shown.length > 0 && (
          <ul>
            {shown.map((c) => (
              <li key={c.id}>
                <span>
                  <Link to={`/u/${c.username}`}>
                    <b>{c.userId === profile.id ? 'You' : c.username}</b>
                  </Link>{' '}
                  {c.text}
                </span>
                {open && mayRemove(c.userId) && (
                  <button className="sub" aria-label={`Delete comment by ${c.username}`} onClick={() => remove(c.id)}>
                    Delete
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {open && (
          <form onSubmit={send}>
            <input ref={input} aria-label="Add a comment" placeholder="Add a comment" maxLength={COMMENT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
            <button disabled={!text.trim()}>Post</button>
          </form>
        )}
      </div>
    </div>
  );
}
